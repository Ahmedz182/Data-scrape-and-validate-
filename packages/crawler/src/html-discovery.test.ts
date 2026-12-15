import { expect, it } from 'vitest';
import { discoverHtmlRecords } from './html-discovery.js';
const config = { kind: 'offering', container: '.camp', name: 'h2', description: 'p', link: 'a' };
it('finds ordinary HTML listings, strips executable content and keeps URLs as observations', () => {
    const html = '<script><div class="camp"><h2>Injected</h2></div></script><article class="camp"><h2>Creative Camp</h2><p>Build and play.</p><a href="/register">Book</a></article>';
    const first = discoverHtmlRecords(html, 'https://camp.example/', config);
    expect(first.candidates).toHaveLength(1);
    expect(first.candidates[0]).toMatchObject({ method: 'html', identityUri: null, fields: { name: 'Creative Camp', description: { overview: 'Build and play.' } }, observations: { url: 'https://camp.example/register' } });
    expect(discoverHtmlRecords(html, 'https://camp.example/', config)).toEqual(first);
    expect(first.candidates[0]?.fields).not.toHaveProperty('timeslots');
});
it('bounds candidates and rejects unsafe selectors and unsupported record kinds', () => {
    expect(discoverHtmlRecords('<article class="camp"><h2>Camp</h2></article>'.repeat(60), 'https://camp.example', config).candidates).toHaveLength(50);
    expect(() => discoverHtmlRecords('', 'https://camp.example', { ...config, container: ':has(*)' })).toThrow();
    expect(() => discoverHtmlRecords('', 'https://camp.example', { ...config, kind: 'provider' })).toThrow();
});
