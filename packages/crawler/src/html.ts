import { load } from 'cheerio';
import { collectUrls } from './index.js';
export function parseHtml(html: string, url: string, allowedOrigins: readonly string[]) {
  const $ = load(html);
  $('script,style,noscript,template').remove();
  const links = $('a[href]').map((_,element) => $(element).attr('href') ?? '').get().filter(Boolean);
  const scoped=collectUrls(links,url,allowedOrigins);
  // Media links must not consume the document crawl budget or become HTML evidence.
  const asset=(href:string)=>{try{return /\.(?:jpe?g|png|gif|webp|avif|svg|ico|bmp|mp4|mov|webm|mp3|wav|ogg|woff2?|ttf|css|js|zip)$/i.test(decodeURIComponent(new URL(href).pathname));}catch{return false;}};
  const media=scoped.accepted.filter(asset);
  return { title: $('title').first().text().trim(), text: $('body').text().replace(/\s+/g,' ').trim(), accepted:scoped.accepted.filter(link=>!asset(link)),rejected:[...scoped.rejected,...media] };
}
