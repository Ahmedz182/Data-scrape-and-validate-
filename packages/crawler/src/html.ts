import { bwrcBookingLinks } from './bwrc-booking.js';
import { load } from 'cheerio';
import { collectUrls } from './index.js';
export function parseHtml(html: string, url: string, allowedOrigins: readonly string[],includeImages=false) {
  const $ = load(html);
  $('script,style,noscript,template').remove();
  const links = $('a[href]').map((_,element) => $(element).attr('href') ?? '').get().filter(Boolean);
  links.unshift(...bwrcBookingLinks($,new URL(url)));
  if(includeImages)links.push(...$('img[src]').map((_,element)=>$(element).attr('src')??'').get());
  const scoped=collectUrls(links,url,allowedOrigins);
  // Keep the linked season and fee table together even on navigation-heavy school pages.
  if (/^(www\.)?nps-dc\.org$/.test(new URL(url).hostname)) {
    const priority = ['/summer/policies','/summer/our-programs/instructional-swimming','/summer/camp-information/fees','/summer/npssummer'];
    const rank = (href:string) => priority.indexOf(new URL(href).pathname.replace(/\/$/,''));
    scoped.accepted.sort((a,b)=>rank(b)-rank(a));
  }
  // Media links must not consume the document crawl budget or become HTML evidence.
  const asset=(href:string)=>{try{return /\.(?:jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|mp4|mov|webm|mp3|wav|ogg|woff2?|ttf|css|js|zip)$/i.test(decodeURIComponent(new URL(href).pathname));}catch{return false;}};
  const skip=(href:string)=>asset(href)&&!(includeImages&&/\.(?:jpe?g|png|webp|gif|bmp|tiff?)(?:$)/i.test(new URL(href).pathname));
  const media=scoped.accepted.filter(skip);
  const text=$('meta[name=source-document]').length?'Document transcription; verify OCR against the original.\n\n'+$('section[data-page]').map((_,page)=>'Page '+$(page).attr('data-page')+'\n'+$(page).find('pre').text()).get().join('\n\n'):$('body').text().replace(/\s+/g,' ').trim();
  return { title: $('title').first().text().trim(), text, accepted:scoped.accepted.filter(link=>!skip(link)),rejected:[...scoped.rejected,...media] };
}
