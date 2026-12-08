import { load } from 'cheerio';
import { collectUrls } from './index.js';
export function parseHtml(html: string, url: string, allowedOrigins: readonly string[]) {
  const $ = load(html);
  $('script,style,noscript,template').remove();
  const links = $('a[href]').map((_,element) => $(element).attr('href') ?? '').get().filter(Boolean);
  return { title: $('title').first().text().trim(), text: $('body').text().replace(/\s+/g,' ').trim(), ...collectUrls(links,url,allowedOrigins) };
}
