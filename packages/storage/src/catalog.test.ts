import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { openStorage } from './index.js';
const provider = (db: ReturnType<typeof openStorage>, name = 'Camp provider') => db.saveCatalogRecord({ kind: 'provider', fields: { name, website_url: 'https://example.com' }, expectedVersion: null });
const update = (record: ReturnType<ReturnType<typeof openStorage>['saveCatalogRecord']>, patch: object) => ({ id: record.id, kind: record.kind, providerId: record.providerId, locationId: record.locationId, offeringId: record.offeringId, satelliteIds: record.satelliteIds, fields: record.fields, onHold: record.onHold, discarded: record.discarded, expectedVersion: record.version, ...patch });
it('enforces catalog relationships, ancestor holds, optimistic history and reversible archives', () => {
    const db = openStorage(':memory:');
    try {
        const p = provider(db), other = provider(db, 'Other provider');
        const venue = db.saveCatalogRecord({ kind: 'location', providerId: p.id, fields: { name: 'Venue', notes: null }, expectedVersion: null, onHold: false });
        const offering = db.saveCatalogRecord({ kind: 'offering', providerId: p.id, locationId: venue.id, fields: { name: 'Camp', activity: 'camps' }, expectedVersion: null, onHold: false });
        const session = db.saveCatalogRecord({ kind: 'session', providerId: p.id, offeringId: offering.id, locationId: venue.id, fields: { name: 'Summer', is_perpetual: false }, expectedVersion: null, onHold: false });
        expect(db.listCatalogRecords(p.id).find(r => r.id === session.id)?.effectiveHold).toBe(true);
        db.saveCatalogRecord(update(p, { onHold: false }));
        expect(db.listCatalogRecords(p.id).find(r => r.id === session.id)?.effectiveHold).toBe(false);
        const archived = db.saveCatalogRecord(update(venue, { discarded: true }));
        expect(db.listCatalogRecords(p.id).find(r => r.id === session.id)?.effectiveDiscarded).toBe(true);
        expect(() => db.saveCatalogRecord(update(venue, { discarded: false }))).toThrow(/refresh/);
        const restored = db.saveCatalogRecord(update(archived, { discarded: false }));
        expect(restored.fields.notes).toBeNull();
        expect(restored.discarded).toBe(false);
        expect(db.catalogHistory(venue.id)).toHaveLength(3);
        expect(() => db.saveCatalogRecord({ kind: 'offering', providerId: other.id, locationId: venue.id, fields: { name: 'Bad', activity: 'camps' }, expectedVersion: null })).toThrow(/cross-provider/);
        expect(() => db.saveCatalogRecord(update(session, { fields: { name: 'Bad', start_date: '2026-02-30' } }))).toThrow(/date/);
    }
    finally {
        db.close();
    }
});
it('imports the supplied illustrative hierarchy atomically and keeps every record on hold', () => {
    const db = openStorage(':memory:');
    try {
        const document = JSON.parse(readFileSync('docs/reference/gaggle_provider_complete_hierarchy.json', 'utf8'));
        const result = db.importCatalogHierarchy(document);
        expect(result.imported).toBeGreaterThan(5);
        expect(db.listCatalogRecords().every(r => r.onHold)).toBe(true);
        expect(() => db.importCatalogHierarchy(document)).toThrow();
        expect(db.listCatalogRecords()).toHaveLength(result.imported);
        const bad = { provider: { id: randomUUID(), name: 'Rollback', website_url: 'https://example.org', locations: [{ id: randomUUID(), name: 'Venue', offerings: [{ id: randomUUID(), name: 'Broken', activity: 'unknown' }] }] } };
        expect(() => db.importCatalogHierarchy(bad)).toThrow();
        expect(db.listProviders().map(p => p.name)).not.toContain('Rollback');
    }
    finally {
        db.close();
    }
});
it('scopes source identities by provider and session identities by offering', () => {
    const db = openStorage(':memory:');
    try {
        const p = provider(db), p2 = provider(db, 'Second');
        const loc = (providerId: string) => db.saveCatalogRecord({ kind: 'location', providerId, fields: { name: 'Venue', source_identity: 'venue' }, expectedVersion: null });
        const l = loc(p.id);
        loc(p2.id);
        expect(() => loc(p.id)).toThrow();
        const off = () => db.saveCatalogRecord({ kind: 'offering', providerId: p.id, locationId: l.id, fields: { name: 'Camp', activity: 'camps' }, expectedVersion: null });
        const a = off(), b = off();
        const session = (offeringId: string) => db.saveCatalogRecord({ kind: 'session', providerId: p.id, offeringId, locationId: l.id, fields: { name: 'Session', source_identity: 'summer' }, expectedVersion: null });
        session(a.id);
        session(b.id);
        expect(() => session(a.id)).toThrow();
    }
    finally {
        db.close();
    }
});
it('freezes recipes and scopes crawl claims and cancellation without touching other runs', () => {
    const db = openStorage(':memory:');
    try {
        const p = provider(db);
        const recipe = { name: 'Names', schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false }, rules: [], context: { entries: [], maxCharacters: 0 } };
        const saved = db.saveRecipe(recipe, randomUUID(), null);
        expect(() => db.saveRecipe(recipe, saved.id, null)).toThrow(/refresh/);
        expect(db.listRecipes()[0]?.name).toBe('Names');
        expect(() => db.saveRecipe({ ...recipe, schema: { type: 'object', properties: { nested: { type: 'object' } } } }, randomUUID(), null)).toThrow(/closed/);
        const run = () => { const id = randomUUID(); db.createRun({ id, providerId: p.id, configurationHash: saved.configurationHash }); db.registerWorkspaceRun(id); db.enqueueJob({ id: randomUUID(), providerId: p.id, runId: id, url: 'https://example.com', maxAttempts: 1, now: 0 }); return id; };
        const a = run(), b = run();
        const lease = db.claimJob(0, 100, a)!;
        expect(lease.run_id).toBe(a);
        db.setWorkspaceRunState(a, 'cancelled');
        expect(db.finishJob(String(lease.id), String(lease.lease_token), 1, true)).toBe(false);
        expect(db.claimJob(1, 100, b)?.run_id).toBe(b);
        db.setWorkspaceRunState(b, 'running');
        db.recoverWorkspaceRuns();
        expect(db.listWorkspaceRuns(p.id).find(r => r.id === b)?.state).toBe('paused');
    }
    finally {
        db.close();
    }
});
