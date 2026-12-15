import { workspaceFixture } from './workspace-fixture.js';
import { expect, it } from 'vitest';
import { buildAutomaticCatalog } from './catalog-autoplan.js';
import { parseHtml } from '../../../packages/crawler/src/html.js';

const origin = 'https://www.nps-dc.org';
const page = (path: string, html: string) => ({
  pageVersionId: path,
  sourceUrl: origin + '/summer/' + path,
  snapshotHash: path,
  observedAt: 1,
  html
});
const home = page(
  'npssummer',
  '<main>NPS Summer. Registration for Summer 2027 will open on January 22 at 10am. npssummer@nps-dc.org (202) 537-7579</main><footer>National Presbyterian School 4121 Nebraska Avenue NW Washington, DC 20016</footer>'
);
const fees = page(
  'camp-information/fees',
  `<main><table>
<tr><td>Session 1: June 28-July 2 8:30 am - 3:00 pm</td><td>NPS Day Camp: Outdoors</td><td>$595</td></tr>
<tr><td>Session 2: July 6-July 9 (No camp on July 5) 8:30 am - 3:00 pm</td><td>NPS Day Camp: Movement</td><td>$480</td></tr>
<tr><td>Session 7: August 9-August 13 8:30 am - 3:00 pm</td><td>Science (Grades 3-6)<br>Sports (Ages 4-6)</td><td>$630<br>$650</td></tr>
<tr><td>After Care (After 3 Club) Sessions 1-7 (No A3C on August 6 or 13)</td><td>Per 1-week Session (Prorated for Session 2, 6, &amp; 7 $168) 3:00-6:00 pm</td><td>$210</td></tr>
</table></main>`
);
const plan = (pages = [home, fees], date = '2026-12-15') =>
  buildAutomaticCatalog(pages, date);
it('prioritizes only linked, in-scope NPS season pages', () => {
  const html =
    '<a href="/summer/our-programs/instructional-swimming"></a><a href="/other"></a><a href="https://other.org/summer/policies"></a><a href="/summer/camp-information/fees"></a>';
  expect(parseHtml(html, origin, [origin]).accepted).toEqual([
    fees.sourceUrl,
    origin + '/summer/our-programs/instructional-swimming',
    origin + '/other'
  ]);
});
it('maps the fee table by row, with one day camp and separate specialty programs', () => {
  const { proposals } = plan();
  expect(proposals.filter((p) => p.kind === 'offering')).toHaveLength(4);
  expect(proposals[0]?.fields.contact_override).toEqual({
    email: 'npssummer@nps-dc.org',
    phone: '(202) 537-7579'
  });
  const sessions = proposals.filter((p) => p.kind === 'session');
  expect(sessions[0]?.fields).toMatchObject({
    start_date: '2027-06-28',
    end_date: '2027-07-02'
  });
  expect(sessions[1]?.fields).toMatchObject({
    name: 'Session 2 · Movement',
    pricing: { baseCost: 480 },
    timeslots: {
      slots: expect.arrayContaining([
        expect.objectContaining({ dayOfWeek: 'TUESDAY' })
      ])
    }
  });
  expect(JSON.stringify(sessions[1]?.fields.timeslots)).not.toContain('MONDAY');
  expect(sessions[3]?.fields.pricing).toMatchObject({ baseCost: 650 });
  expect(sessions.at(-1)?.fields.pricing).toMatchObject({ baseCost: 168 });
  expect(JSON.stringify(sessions.at(-1)?.fields.timeslots)).not.toContain(
    'FRIDAY'
  );
  expect(plan([home, fees], '2027-09-01').proposals.map((p) => p.kind)).toEqual(
    ['location']
  );
});
it('does not use registration as a session, guess prices, mix hosts or merge conflicting seasons', () => {
  for (const pages of [
    [home],
    [
      home,
      { ...fees, sourceUrl: 'https://other.org/summer/camp-information/fees' }
    ],
    [home, fees, page('policies', '<main>camp sessions for 2026</main>')]
  ]) {
    expect(plan(pages).proposals.some((p) => p.kind === 'session')).toBe(false);
  }
  const bad = plan([
    home,
    { ...fees, html: fees.html.replace('<br>$650', '') }
  ]);
  expect(bad.warnings.join()).toContain('alignment');
  expect(bad.proposals.some((p) => p.fields.name === 'Sports')).toBe(false);
});
it('automatically builds and audits the linked fee table on a two-page crawl', async () => {
  const env = await workspaceFixture(async (url) => {
    if (url.endsWith('/robots.txt'))
      return new Response('User-agent: *\nDisallow: /summer/schedule');
    const html =
      url === home.sourceUrl
        ? home.html.replace('2027', '2083') +
          '<a href="/news">News</a><a href="/summer/camp-information/fees">Fees</a>'
        : url === fees.sourceUrl
          ? fees.html
          : '';
    return new Response('<html>' + html + '</html>', {
      headers: { 'content-type': 'text/html' }
    });
  });
  try {
    const started = await env.call('collect', 'POST', {
      url: home.sourceUrl,
      maxPages: 2,
      maxDepth: 1,
      consent: true
    });
    expect(started.status).toBe(202);
    const providerId = started.data.providerId;
    for (let n = 0; n < 250; n++) {
      const state = (await env.call('state?providerId=' + providerId)).data;
      if (
        state.automaticCatalog &&
        !state.automaticCatalogActive &&
        state.runs.every((r: { active: boolean }) => !r.active)
      )
        break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(env.db.latestCatalogExtraction(providerId)).toMatchObject({
      method: 'nps-summer-v1',
      created: 12,
      quality: { state: 'completed', errors: 0 }
    });
    const repeat = await env.call('catalog/extract', 'POST', {
      providerId,
      consent: true
    });
    expect(repeat.data).toMatchObject({ created: 0, reused: 12 });
  } finally {
    await env.close();
  }
}, 10000);
it('maps only confirmed swim weeks and keeps Jr. Counselors separate from CIT', () => {
  const linked = {
    ...home,
    html:
      home.html +
      '<a href="/summer/our-programs/jrcounselor">Jr. Counselors</a>'
  };
  const swim = page(
    'our-programs/instructional-swimming',
    '<main><h1>Instructional Swimming</h1> NPS offers optional lessons during sessions one through seven. Swimming is not offered during Session 7. Swim is a 4 day program. The cost is $150, except for Session 2, which is prorated at $115.</main>'
  );
  const captures = [linked, fees, swim];
  const { proposals } = plan(captures);
  const lessons = proposals.filter((p) =>
    p.parentOffering?.endsWith(':Instructional Swimming')
  );
  expect(lessons.map((p) => p.fields.pricing)).toEqual([
    { baseCost: 150, unit: 'PER_SESSION' },
    { baseCost: 115, unit: 'PER_SESSION' }
  ]);
  expect(lessons.every((p) => p.fields.timeslots === null)).toBe(true);
  expect(proposals.some((p) => p.fields.name === 'Jr. Counselors')).toBe(true);
  expect(
    proposals.some((p) => p.parentOffering?.endsWith(':Jr. Counselors'))
  ).toBe(false);
  expect(plan(captures, '2027-09-01').proposals.map((p) => p.kind)).toEqual([
    'location'
  ]);
});
