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
