import { describe, expect, it } from 'vitest';
import { buildWorkbook } from './xlsx-export.js';
import { readXlsx } from './rule-import.js';
import { workspaceFixture } from './workspace-fixture.js';
import { page, scan } from './scan-compare-fixture.js';

describe('Excel writer', () => {
  it('writes sheets that read back with numbers, true/false, long text and unsafe characters', () => {
    const bytes = buildWorkbook([
      { name: 'Programs', headers: ['Name', 'Price', 'Open'], rows: [['Art & <Clay> "camp"', 125, true], ['=1+1', 99.5, false], ['bad\u0001char', null, undefined]] },
      { name: 'Programs', headers: ['A'], rows: [] },
      { name: 'Bad/name:*?[]', headers: ['A'], rows: [['x'.repeat(40_000)]] }
    ]);
    const sheets = readXlsx(bytes);
    expect(sheets.map((s) => s.name)).toEqual(['Programs', 'Programs 2', 'Bad name']);
    expect(sheets[0]!.rows).toEqual([['Name', 'Price', 'Open'], ['Art & <Clay> "camp"', '125', 'TRUE'], ['=1+1', '99.5', 'FALSE'], ['badchar']]);
    expect(sheets[2]!.rows[1]![0]).toHaveLength(32_000);
  });
});

it('downloads the catalog as Excel and shows a plain summary', async () => {
  const env = await workspaceFixture(async (url) => url.endsWith('/robots.txt') ? new Response('User-agent: *\nAllow: /') : new Response(page([{ name: 'Drawing day', price: 105 }, { name: 'Clay day', price: 110 }]), { headers: { 'content-type': 'text/html' } }));
  try {
    const providerId = (await scan(env)).providers[0].id;
    const response = await fetch(env.address.origin + '/api/workspace/export?kind=xlsx&providerId=' + providerId, { headers: { cookie: env.cookie } });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(response.headers.get('content-disposition')).toMatch(/filename="orchard-example-catalog\.xlsx"/);
    const sheets = readXlsx(Buffer.from(await response.arrayBuffer()));
    expect(sheets.map((s) => s.name)).toEqual(['Summary', 'Locations', 'Programs', 'Sessions', 'Checks']);
    const get = (name: string) => sheets.find((s) => s.name === name)!.rows;
    expect(get('Locations')[1]!.slice(0, 1)).toEqual(['Orchard studio']);
    expect(get('Programs')[0]!.slice(0, 7)).toEqual(['Program', 'Location', 'Activity', 'Category', 'Ages', 'Grades', 'Price']);
    const program = get('Programs')[1]!;
    expect(program[0]).toBe('Drawing camp');
    expect(program[1]).toBe('Orchard studio');
    expect(program[4]).toBe('6–9');
    expect(program[6]).toBe('105');
    expect(get('Sessions').slice(1).map((r) => r[1]).sort()).toEqual(['Clay day', 'Drawing day']);
    expect(get('Sessions')[1]![3]).toBe('2099-06-22');
    expect(get('Checks').length).toBeGreaterThan(1);
    expect(get('Summary').find((r) => r[0] === 'Sessions')?.[1]).toBe('2');
    expect(get('Summary').find((r) => r[0] === 'Made with Scraper')?.[1]).toBe('© 2026 Ahmed Fayyaz · https://ahmedfayyaz.vercel.app · iamahmedfayyaz@gmail.com');

    const summary = (await env.call('summary?providerId=' + providerId)).data.text as string;
    expect(summary).toMatch(/^orchard\.example\nhttps:\/\/orchard\.example/);
    expect(summary).toContain('1 location · 1 program · 2 sessions');
    expect(summary).toContain('• Orchard studio');
    expect(summary).toMatch(/• Drawing camp — ages 6–9, \$105.*2 sessions, 2099-06-22/);
    expect(summary).toMatch(/on hold for review\./);
    expect(summary.split('\n').at(-1)).toBe('Made with Scraper · © 2026 Ahmed Fayyaz · https://ahmedfayyaz.vercel.app · iamahmedfayyaz@gmail.com');
    expect((await env.call('summary?providerId=00000000-0000-4000-8000-000000000000')).status).toBeGreaterThanOrEqual(400);
  } finally {
    await env.close();
  }
});
