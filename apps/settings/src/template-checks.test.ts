import { describe, expect, it } from 'vitest';
import { planTemplate } from './template-checks.js';
import { workspaceFixture } from './workspace-fixture.js';
import { page, scan } from './scan-compare-fixture.js';

const template = (name: string, fields: Record<string, string>, extra: Record<string, unknown> = {}) => ({
  name,
  schema: { type: 'object', properties: Object.fromEntries(Object.keys(fields).map((f) => [f, { type: ['string', 'null'] }])), required: Object.keys(fields), additionalProperties: false },
  rules: Object.entries(fields).map(([f, instruction]) => ({ id: 'rule-' + f, fieldPath: f, instruction, mandatory: true, allowInference: false })),
  context: { entries: [], maxCharacters: 0 },
  ...extra
});

describe('planning template checks', () => {
  it('matches rule names to catalog fields, follows mappings and lists what it cannot check', () => {
    const plan = planTemplate({ id: 't', configurationHash: 'h', ...template('Camp rules', { ages: 'Ages served', booking_url: 'Link to sign up', parking: 'Where to park' }) } as never, true);
    expect(plan.checks.map((c) => [c.field, c.kind, c.path])).toEqual([['ages', 'offering', 'age_range'], ['booking_url', 'offering', 'booking_url']]);
    expect(plan.unchecked).toEqual(['parking']);
    const mapped = planTemplate({ id: 'm', configurationHash: 'h', ...template('Venue', { spot: 'Venue name' }, { catalogMapping: { version: 1, targetKind: 'location', fields: [{ sourceField: 'spot', targetPath: 'name' }] } }) } as never, false);
    expect(mapped.checks).toEqual([expect.objectContaining({ field: 'spot', kind: 'location', path: 'name' })]);
  });
});

it('checks scans against turned-on templates, shows findings and keeps those records on hold', async () => {
  const env = await workspaceFixture(async (url) => url.endsWith('/robots.txt') ? new Response('User-agent: *\nAllow: /') : new Response(page([{ name: 'Drawing day', price: 105 }]), { headers: { 'content-type': 'text/html' } }));
  try {
    const providerId = (await scan(env)).providers[0].id;
    const saved = (await env.call('recipes', 'PUT', { expectedHash: null, recipe: template('Camp rules', { grades: 'School grades served', ages: 'Ages served', instructor: 'Who teaches it', parking: 'Where to park' }) })).data;
    let checks = (await env.call('rule-checks?providerId=' + providerId)).data;
    expect(checks.templates).toEqual([expect.objectContaining({ id: saved.id, enabled: false, unchecked: ['parking'] })]);
    expect(checks.issues).toEqual([]);
    const before = (await env.call('home')).data.providers[0];

    expect((await env.call('rule-checks', 'PUT', { recipeId: saved.id, enabled: true })).data.templates[0].enabled).toBe(true);
    checks = (await env.call('rule-checks?providerId=' + providerId)).data;
    const offering = env.db.listCatalogRecords(providerId).find((r) => r.kind === 'offering')!;
    const session = env.db.listCatalogRecords(providerId).find((r) => r.kind === 'session')!;
    // The program has ages but no grades, and the session has no instructor.
    expect(checks.issues).toEqual([
      expect.objectContaining({ recordId: offering.id, field: 'grades', message: '“Camp rules” needs grades for each program: School grades served' }),
      expect.objectContaining({ recordId: session.id, field: 'instructor', message: '“Camp rules” needs instructor for each session: Who teaches it' })
    ]);
    const after = (await env.call('home')).data.providers[0];
    expect(after.scan.toCheck).toBe(before.scan.toCheck + 2);
    // The session was ready to approve; now it needs an instructor first.
    expect(before.readyToApprove).toBeGreaterThan(0);
    expect(after.readyToApprove).toBe(before.readyToApprove - 1);
    await env.call('catalog/approve-ready', 'POST', { providerId, consent: true });
    expect(env.db.listCatalogRecords(providerId).find((r) => r.id === session.id)!.onHold).toBe(true);

    expect((await env.call('rule-checks', 'PUT', { recipeId: '00000000-0000-4000-8000-000000000000', enabled: true })).data.message).toMatch(/no longer exists/);
    await env.call('rule-checks', 'PUT', { recipeId: saved.id, enabled: false });
    expect((await env.call('rule-checks?providerId=' + providerId)).data.issues).toEqual([]);
  } finally {
    await env.close();
  }
});
