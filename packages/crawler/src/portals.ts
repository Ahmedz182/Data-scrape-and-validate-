import { load } from 'cheerio';
import { collectionLimits } from '../../contracts/src/collection-limits.js';
const maxPortals = collectionLimits.maxPortals;
export interface PortalScope {
  origin: string;
  prefix: string;
  query: Record<string, string>;
}
const vendors: [string, string][] = [
  ['iclasspro.com', 'iClassPro'],
  ['jackrabbitclass.com', 'Jackrabbit'],
  ['jackrabbitregister.com', 'Jackrabbit'],
  ['amilia.com', 'Amilia'],
  ['hisawyer.com', 'Sawyer'],
  ['sawyer.com', 'Sawyer'],
  ['activityhero.com', 'ActivityHero'],
  ['pike13.com', 'Pike13'],
  ['mindbodyonline.com', 'Mindbody'],
  ['active.com', 'ACTIVE']
];
const matches = (host: string, domain: string) =>
  host === domain || host.endsWith('.' + domain);
const isFareHarbor = (url: URL) =>
  ['fareharbor.com', 'www.fareharbor.com'].includes(url.hostname);

// Only the public booking directory and item detail pages belong to this crawl.
function fareHarborDirectory(url: URL) {
  const match = url.pathname.match(/^\/embeds\/book\/([a-z0-9-]+)(?:\/items(?:\/\d+(?:\/calendar(?:\/20\d{2}\/(?:0[1-9]|1[0-2]))?)?)?)?\/?$/i);
  if (!match) return;
  for (const [key, value] of url.searchParams) {
    if (key === 'full-items' || key === 'flow') {
      if (!['yes', 'no'].includes(value) && !(key === 'flow' && /^\d{1,12}$/.test(value))) return;
    } else if (!/^(language|utm_\w+|gclid|fbclid)$/i.test(key)) return;
  }
  return '/embeds/book/' + match[1];
}
export function portalScope(input: string): PortalScope {
  const url = new URL(input);
  if (
    [...url.searchParams.keys()].some((key) =>
      /token|session|password|secret|authorization|api.?key/i.test(key)
    )
  )
    throw new Error('Authenticated portal links are not public crawl sources');
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (url.port && url.port !== '443')
  )
    throw new Error('Public HTTPS portal required');
  if (isFareHarbor(url)) {
    const prefix = fareHarborDirectory(url);
    if (!prefix) throw new Error('Public FareHarbor directory or item required');
    return { origin: url.origin, prefix, query: {} };
  }
  const parts = url.pathname.split('/').filter(Boolean);
  // Shared services put their tenant in the path. Never widen a tenant link to the entire service.
  const tenant =
    ['portal', 'customer-portal', 'customers', 'org', 'organizations'].includes(
      parts[0]?.toLowerCase() ?? ''
    ) && parts[1];
  const prefix = tenant
    ? '/' + parts.slice(0, 2).join('/')
    : url.pathname.replace(/\/$/, '') || '/';
  const query: Record<string, string> = {};
  for (const [key, value] of url.searchParams)
    if (!/^(page|offset|limit|sort|order|utm_.*|gclid|fbclid)$/i.test(key))
      query[key] = value;
  return { origin: url.origin, prefix, query };
}
export function portalAllows(scope: PortalScope, input: string) {
  try {
    const u = new URL(input);
    return (
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      u.origin === scope.origin &&
      (!isFareHarbor(u) || fareHarborDirectory(u) === scope.prefix) &&
      !/%(?:2f|5c|2e|25|00)/i.test(u.pathname) &&
      (u.pathname === scope.prefix ||
        (scope.prefix !== '/' && u.pathname.startsWith(scope.prefix + '/')) ||
        (scope.prefix === '/' && u.pathname === '/')) &&
      Object.entries(scope.query).every(
        ([key, value]) => u.searchParams.get(key) === value
      ) &&
      !/(^|\/)(login|logout|checkout|payment|payments|cart|account|profile|password)(\/|$)/i.test(
        u.pathname
      )
    );
  } catch {
    return false;
  }
}
export function discoverPortals(html: string, base: string) {
  const $ = load(html),
    found = new Map<
      string,
      { url: string; vendor: string; scope: PortalScope }
    >();
  $('a[href],iframe[src]').each((_, element) => {
    try {
      const node = $(element),
        value = node.attr('href') ?? node.attr('src');
      if (!value) return;
      const url = new URL(value, base);
      if (url.origin === new URL(base).origin) return;
      const vendor = isFareHarbor(url) ? 'FareHarbor' : vendors.find(([host]) => matches(url.hostname, host))?.[1];
      const label = [node.text(), node.attr('title'), node.attr('aria-label')]
        .filter(Boolean)
        .join(' ');
      if (
        !vendor &&
        !(
          /\b(book(?:ing)?|register|registration|enroll?|enrolment|enrollment|class schedule|parent portal|customer portal)\b/i.test(
            label
          ) &&
          /book|register|registration|enroll?|portal|schedule/i.test(
            url.hostname + url.pathname
          )
        )
      )
        return;
      if (
        [
          'facebook.com',
          'instagram.com',
          'youtube.com',
          'google.com',
          'twitter.com',
          'x.com'
        ].some((host) => matches(url.hostname, host))
      )
        return;
      if (isFareHarbor(url) && /\bmerch(?:andise)?\b/i.test(label)) return;
      const scope = portalScope(url.href);
      url.hash = '';
      if (!portalAllows(scope, url.href)) return;
      const key = JSON.stringify(scope);
      const previous = found.get(key);
      const preferDirectory = isFareHarbor(url) && previous &&
        /\/items\/\d+/.test(new URL(previous.url).pathname) && !/\/items\/\d+/.test(url.pathname);
      if (!previous || preferDirectory)
        found.set(key, {
          url: url.href,
          vendor: vendor ?? 'Linked booking portal',
          scope
        });
    } catch {
      /* Ignore links that are not public HTTPS booking candidates. */
    }
  });
  return [...found.values()].slice(0, maxPortals);
}

// Shared scripts/styles can live above the tenant path, but other tenants' pages and APIs remain blocked.
export function portalAllowsResource(
  scope: PortalScope,
  input: string,
  type?: string
) {
  try {
    const url = new URL(input);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.origin !== scope.origin ||
      /%(?:2f|5c|2e|25|00)/i.test(url.pathname)
    )
      return false;
    if (!(
      (type === 'script' && /\.m?js$/i.test(url.pathname)) ||
      (type === 'stylesheet' && /\.css$/i.test(url.pathname))
    ))
      return false;
    if (
      !/^(?:\/(?:assets|static|js|css|_next|_nuxt|_hercules)\/|\/[^/]+\.(?:m?js|css)$)/i.test(
        url.pathname
      )
    )
      return false;
    return [...url.searchParams].every(
      ([key, value]) =>
        /^(v|version|hash|t|cache|build)$/i.test(key) ||
        scope.query[key] === value
    );
  } catch {
    return false;
  }
}
