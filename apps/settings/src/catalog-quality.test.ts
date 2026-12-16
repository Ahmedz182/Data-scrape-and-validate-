import { expect, it } from 'vitest';
import { auditCatalog, type CatalogRecord } from './catalog-quality.js';
import { workspaceFixture } from './workspace-fixture.js';
const record = (id: string, kind: string, fields: Record<string, unknown>, parents: Partial<CatalogRecord> = {}): CatalogRecord => ({ id, kind, providerId: 'p', locationId: null, offeringId: null, version: 1, fields, onHold: true, discarded: false, satelliteIds: [], ...parents });
it('checks inherited values and flags uncertainty without manufacturing completeness defects', () => {
    const records = [record('p', 'provider', { name: 'Provider', website_url: 'https://camp.example' }), record('l', 'location', { name: 'Venue' }), record('o', 'offering', { name: 'Camp', activity: 'camps', category: 'camp_arts', age_range: { minMonths: 200, maxMonths: 100 } }, { locationId: 'l' }), record('s', 'session', { name: 'Week', start_date: '2027-06-14', end_date: '2027-06-18' }, { locationId: 'l', offeringId: 'o' })];
    const result = auditCatalog(records);
    expect(result.completeConformance).toBe(false);
    expect(result.issues).toContainEqual(expect.objectContaining({ recordId: 's', code: 'reversed_age', severity: 'error' }));
    expect(result.issues).toContainEqual(expect.objectContaining({ recordId: 's', code: 'investigate_schedule', severity: 'review' }));
    expect(result.issues.some(i => i.code === 'investigate_sessions')).toBe(false);
});
it('exposes a read-only provider-scoped quality report and reviews saved HTML candidates on hold', async () => {
    const env = await workspaceFixture();
    try {
        const p = env.db.saveCatalogRecord({ kind: 'provider', fields: { name: 'Camp', website_url: 'https://camp.example' }, expectedVersion: null });
        const l = env.db.saveCatalogRecord({ kind: 'location', providerId: p.id, fields: { name: 'Venue' }, expectedVersion: null });
        const page = (await env.call('sources', 'POST', { providerId: p.id, url: 'https://camp.example/camps', html: '<article><h2>Creative Camp</h2><p>Art and play.</p></article>' })).data;
        const scan = await env.call('discovery/scan', 'POST', { providerId: p.id, pageIds: [page.id], html: { kind: 'offering', container: 'article', name: 'h2', description: 'p' } });
        expect(scan.status).toBe(201);
        expect(scan.data.candidates).toHaveLength(1);
        const created = await env.call('discovery/create', 'POST', { providerId: p.id, scanHash: scan.data.scanHash, candidateKey: scan.data.candidates[0].key, locationId: l.id, activity: 'camps', reason: 'Reviewed source listing' });
        expect(created.status).toBe(201);
        expect(created.data.record).toMatchObject({ onHold: true, fields: { raw_extraction: { method: 'html-review-v1' } } });
        const before = env.db.listCatalogRecords(p.id);
        const quality = await env.call('catalog/quality?providerId=' + p.id);
        expect(quality.status).toBe(200);
        expect(quality.data.records).toBe(3);
        expect(env.db.listCatalogRecords(p.id)).toEqual(before);
        expect(env.calls()).toBe(0);
        expect(env.crawls()).toBe(0);
    }
    finally {
        await env.close();
    }
});
it('keeps captured-source gaps in the review queue even when domain shapes pass',()=>{
 const records=[record('p','provider',{name:'Provider',website_url:'https://camp.example',raw_extraction:{gaps:['Public price needs confirmation.','Public price needs confirmation.']}})];
 const report=auditCatalog(records);
 expect(report.issues.filter(i=>i.code==='confirmation_required')).toEqual([expect.objectContaining({recordId:'p',severity:'review',message:'Public price needs confirmation.'})]);
});
it('reviews missing or uncertain location coordinates and rejects incomplete or out-of-range pairs',()=>{
 const physical={kind:'PHYSICAL',address:{line1:'18 Garden Road'}};
 const records=[record('p','provider',{name:'P',website_url:'https://camp.example'}),record('l','location',{name:'Venue',kind:physical,latitude:91,longitude:0}),record('m','location',{name:'Missing',kind:physical}),record('n','location',{name:'Nested',type:'PRIMARY',kind:{...physical,address:{...physical.address,city:'Washington',state:'DC',zip:'20001'},coordinates:{latitude:0,longitude:0}}}),record('q','location',{name:'Partial',latitude:1}),record('u','location',{name:'Uncertain',latitude:1,longitude:2,geocode_precision:'city'})];
 const issues=auditCatalog(records).issues;
 expect(issues).toContainEqual(expect.objectContaining({recordId:'l',code:'invalid_coordinates',severity:'error'}));expect(issues).toContainEqual(expect.objectContaining({recordId:'q',code:'invalid_coordinates'}));expect(issues).toContainEqual(expect.objectContaining({recordId:'m',code:'investigate_coordinates',severity:'review'}));expect(issues.some(i=>i.recordId==='n')).toBe(false);expect(issues).toContainEqual(expect.objectContaining({recordId:'u',code:'coordinate_precision'}));
});
