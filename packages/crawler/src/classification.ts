import { load } from 'cheerio';
export type PageClassification = { kind: 'static' | 'dynamic_candidate' | 'blocked'; reason: string };
export function classifyPage(html: string): PageClassification {
  const $ = load(html);
  const title = $('title').text().trim();
  const scripts = $('script[src],script[type="module"]').length;
  const shell = $('#root,#app,#__next').length > 0;
  $('script,style,template,noscript').remove();
  const text = $('body').text().replace(/\s+/g,' ').trim();
  if (/^(access denied|just a moment|verify you are human|captcha|attention required)/i.test(title) || $('iframe[src*="captcha"],#challenge-form').length) return {kind:'blocked',reason:'Access challenge'};
  if (scripts && $('[ng-app="embeds.book"]').length &&
      !$('[data-test-id="flow-node-tile-heading"],[data-test-id="item-details-title"]').length)
    return {kind:'dynamic_candidate',reason:'FareHarbor booking directory needs rendering'};
  if (scripts>0 && shell && text.length<200) return {kind:'dynamic_candidate',reason:'Sparse application shell'};
  return {kind:'static',reason:'No strong dynamic-shell signal'};
}
