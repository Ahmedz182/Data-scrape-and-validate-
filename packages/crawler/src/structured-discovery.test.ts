import { expect, it } from 'vitest';
import { discoverStructuredData } from './structured-discovery.js';
const page = 'https://example.com/programs';
const html = (data: unknown) =>
  '<script type="application/ld+json">' + JSON.stringify(data) + '</script>';
it('finds typed graph candidates while keeping schedules as observations and activity as an operator choice', () => {
  const result = discoverStructuredData(
    html({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Place',
          '@id': '#venue',
          name: 'Studio',
          address: {
            streetAddress: '10 Main St',
            addressLocality: 'City',
            postalCode: '12345'
          }
        },
        {
          '@type': 'Course',
          '@id': '#course',
          name: 'Art camp',
          description: '<b>Creative</b>'
        },
        {
          '@type': 'Event',
          '@id': '#event',
          name: 'Week one',
          startDate: '2027-06-01T09:00:00-04:00',
          endDate: '2027-06-01T12:00:00-04:00',
          location: { '@id': '#venue', name: 'Studio' }
        }
      ]
    }),
    page
  );
  expect(result.candidates.map((c) => c.kind)).toEqual([
    'location',
    'offering',
    'session'
  ]);
  expect(result.candidates[0]?.identityUri).toBe(page + '#venue');
  expect(result.candidates[0]?.fields.kind).toEqual({
    kind: 'PHYSICAL',
    address: { line1: '10 Main St', city: 'City', zip: '12345' }
  });
  expect(result.candidates[1]?.fields).toEqual({
    name: 'Art camp',
    description: { overview: '<b>Creative</b>' }
  });
  expect(result.candidates[1]?.fields).not.toHaveProperty('activity');
  expect(result.candidates[2]?.fields).toEqual({ name: 'Week one' });
  expect(result.candidates[2]?.observations.startDate).toBe(
    '2027-06-01T09:00:00-04:00'
  );
  expect(result.candidates[0]?.pointer).toBe('/@graph/0');
});
it('supports arrays, nested nodes and full schema.org type URLs without resolving remote contexts or references', () => {
  const data = [
    {
      '@context': 'https://untrusted.invalid/context',
      '@type': 'https://schema.org/CourseInstance',
      '@id': 'https://example.com/id',
      name: 'Morning',
      location: { '@type': 'SportsActivityLocation', name: 'Gym' }
    },
    { '@type': 'Product', name: 'Unrelated item' }
  ];
  const result = discoverStructuredData(html(data), page);
  expect(result.candidates.map((c) => c.name)).toEqual(['Morning', 'Gym']);
  expect(result.candidates[1]?.pointer).toBe('/0/location');
  expect(result.candidates[1]?.identityUri).toBeNull();
  expect(result.candidates[1]?.warnings.join(' ')).toContain('No stable');
});
it('rejects unsafe object keys and ambiguous entity types, and reports malformed JSON', () => {
  const input =
    '<script type="application/ld+json">{ broken</script>' +
    html({ '@type': ['Course', 'Event'], name: 'Ambiguous' }) +
    '<script type="application/ld+json">{"@type":"Course","name":"Unsafe","__proto__":{"polluted":true}}</script>';
  const result = discoverStructuredData(input, page);
  expect(result.candidates).toEqual([]);
  expect(result.warnings.join(' ')).toMatch(/invalid JSON/);
  expect(result.warnings.join(' ')).toMatch(/Ambiguous/);
  expect(result.warnings.join(' ')).toMatch(/Unsafe/);
  expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
});
it('ignores ordinary scripts, missing names and invalid identities; uses URL only as an observation', () => {
  const result = discoverStructuredData(
    '<script>throw Error("never run")</script>' +
      html([
        { '@type': 'Course' },
        { '@type': 'Course', name: '', '@id': 'https://example.com/a' },
        {
          '@type': 'Course',
          name: 'Valid',
          '@id': 'javascript:alert(1)',
          url: '/listing'
        }
      ]),
    page
  );
  expect(result.candidates).toHaveLength(1);
  expect(result.candidates[0]?.identityUri).toBeNull();
  expect(result.candidates[0]?.observations.url).toBe(
    'https://example.com/listing'
  );
  expect(
    discoverStructuredData(
      html({ '@type': 'Course', name: 'Valid', '@id': '' }),
      page
    ).candidates[0]?.identityUri
  ).toBeNull();
});
it('bounds candidate counts, JSON bytes, depth and HTML input without silently claiming completeness', () => {
  const many = discoverStructuredData(
    html(
      Array.from({ length: 60 }, (_, i) => ({
        '@type': 'Course',
        name: 'Course ' + i
      }))
    ),
    page
  );
  expect(many.candidates).toHaveLength(50);
  expect(many.warnings.join(' ')).toContain('limit');
  expect(
    discoverStructuredData(
      html({ '@type': 'Course', name: 'X', description: 'x'.repeat(260000) }),
      page
    ).warnings.join(' ')
  ).toContain('byte limit');
  let nested: unknown = { '@type': 'Course', name: 'Deep' };
  for (let i = 0; i < 20; i++) nested = { nested };
  expect(
    discoverStructuredData(html(nested), page).warnings.join(' ')
  ).toContain('depth');
  expect(() => discoverStructuredData('x'.repeat(5000001), page)).toThrow(
    'budget'
  );
});
it('returns stable captured-node keys and changes the key when source values change', () => {
  const data = { '@type': 'Course', name: 'First' };
  expect(discoverStructuredData(html(data), page).candidates[0]?.key).toBe(
    discoverStructuredData(html(data), page).candidates[0]?.key
  );
  expect(discoverStructuredData(html(data), page).candidates[0]?.key).not.toBe(
    discoverStructuredData(html({ ...data, name: 'Second' }), page)
      .candidates[0]?.key
  );
});
