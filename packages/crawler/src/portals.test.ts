import { expect, it } from 'vitest';
import { discoverPortals, portalAllows, portalScope } from './portals.js';
it('discovers linked and embedded booking portals without allowing unrelated external links', () => {
  const html =
    '<a href="https://app.iclasspro.com/portal/cedar/classes">Book</a><iframe src="https://app.iclasspro.com/portal/cedar/camps"></iframe><a href="https://other.example/booking/cedar">Register</a><a href="https://ads.example/ad">Sponsor</a><a href="https://facebook.com/register">Register</a><a href="javascript:alert(1)">Book</a><a href="https://user:secret@portal.example/register">Register</a>';
  const found = discoverPortals(html, 'https://cedar.example');
  expect(found.map((p) => p.vendor)).toEqual([
    'iClassPro',
    'Linked booking portal'
  ]);
  expect(found).toHaveLength(2);
  const scope = found[0]!.scope;
  expect(
    portalAllows(scope, 'https://app.iclasspro.com/portal/cedar/camps')
  ).toBe(true);
  expect(
    portalAllows(scope, 'https://app.iclasspro.com/portal/other/classes')
  ).toBe(false);
  expect(
    portalAllows(scope, 'https://app.iclasspro.com/portal/cedar/account')
  ).toBe(false);
  expect(
    portalAllows(scope, 'https://app.iclasspro.com.evil.test/portal/cedar')
  ).toBe(false);
});
it('preserves tenant query parameters and never widens a portal to another account', () => {
  const scope = portalScope(
    'https://app.jackrabbitclass.com/regv2.asp?id=1234'
  );
  expect(
    portalAllows(
      scope,
      'https://app.jackrabbitclass.com/regv2.asp?id=1234&page=2'
    )
  ).toBe(true);
  expect(
    portalAllows(scope, 'https://app.jackrabbitclass.com/regv2.asp?id=9999')
  ).toBe(false);
  expect(
    portalAllows(scope, 'https://app.jackrabbitclass.com/other.asp?id=1234')
  ).toBe(false);
});

it('permits only public shared script/style paths beyond the linked portal tenant', async () => {
  const { portalAllowsResource } = await import('./portals.js');
  const scope = portalScope('https://app.iclasspro.com/portal/cedar/classes');
  expect(
    portalAllowsResource(
      scope,
      'https://app.iclasspro.com/assets/app.js',
      'script'
    )
  ).toBe(true);
  expect(
    portalAllowsResource(
      scope,
      'https://app.iclasspro.com/static/app.css?v=2',
      'stylesheet'
    )
  ).toBe(true);
  for (const url of [
    'https://app.iclasspro.com/portal/other/classes',
    'https://app.iclasspro.com/portal/other/classes.js',
    'https://app.iclasspro.com/api/other/data.js',
    'https://app.iclasspro.com/assets/app.js?tenant=other',
    'https://other.example/assets/app.js'
  ])
    expect(portalAllowsResource(scope, url, 'script')).toBe(false);
  expect(
    portalAllowsResource(
      scope,
      'https://app.iclasspro.com/assets/app.js',
      'fetch'
    )
  ).toBe(false);
});

it('chooses a public FareHarbor directory and follows only its tenant’s listing pages', () => {
  const root = 'https://fareharbor.com/embeds/book/cedar/';
  const html = [
    '<a href="'+root+'?full-items=yes%27%20target=%27_blank">Register</a>',
    '<a href="'+root+'items/123/?flow=no">Merch Store</a>',
    '<a href="'+root+'items/238/">Adventure Camp</a>',
    '<a href="'+root+'?full-items=yes">Camps &amp; Programs Registration</a>'
  ].join('');
  const [portal, ...others] = discoverPortals(html, 'https://cedar.example/');
  expect(others).toHaveLength(0);
  expect(portal).toMatchObject({vendor:'FareHarbor',url:root+'?full-items=yes'});
  for (const url of [root+'items/?flow=666934',root+'items/238/']) expect(portalAllows(portal!.scope,url)).toBe(true);
  for (const url of [root+'items/238/checkout',root+'?token=secret',root+'?flow=other',root.replace('cedar','neighbor')+'items/238/'])
    expect(portalAllows(portal!.scope,url)).toBe(false);
});

it('follows known BWRC tile destinations only for a visible matching title and tenant',async()=>{
  const {parseHtml}=await import('./html.js');
  const url='https://fareharbor.com/embeds/book/brettonwoodsreccenter/items/?flow=833377';
  const html='<div role="gridcell"><div role="button" aria-label="Experience: Raccoons (Day Camp), Select date"><p data-test-id="flow-node-tile-heading">Raccoons (Day Camp)</p></div></div>';
  const links=(source:string,page=html)=>parseHtml(page,source,['https://fareharbor.com']).accepted;
  const [expected]=links(url);
  expect(expected).toContain('/items/414839/calendar/?flow=833377&full-items=yes');
  expect(portalAllows(portalScope(url),expected!)).toBe(true);
  expect(portalAllows(portalScope(url),expected!.replace('/calendar/','/availability/123/book/'))).toBe(false);
  expect(links(url.replace('brettonwoodsreccenter','other'))).toEqual([]);
  expect(links(url,html.replace('Experience: Raccoons','Experience: Different'))).toEqual([]);
});
