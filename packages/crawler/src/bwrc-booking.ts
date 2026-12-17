import type {CheerioAPI} from 'cheerio';

// These public destinations were verified by opening the corresponding BWRC tiles.
// FareHarbor renders the tiles as buttons without hrefs. Never construct a route
// from a price, age or ordinal. Only follow a known title on this tenant's directory.
const tenant = '/embeds/book/brettonwoodsreccenter/';
const directories = new Map([['Camps','666934'],['Day Camp','833377'],['Adventure Camp','833768']]);
const calendars = new Map([
  ['Bambis (Day Camp)','511801'], ['Chipmunks (Day Camp)','414837'],
  ['Raccoons (Day Camp)','414839'], ['Owls (Day Camp)','414840'],
  ['Skinks (Adventure Camp)','415057'], ['Muskrats (Adventure Camp)','415058'],
  ['Eagles (Adventure Camp)','415059'], ['Herons (Adventure Camp)','415060'],
  ['Turtles (Adventure Camp)','415061']
]);

export function bwrcBookingLinks($:CheerioAPI,url:URL){
  if(url.origin!=='https://fareharbor.com' ||
     ![tenant,tenant+'items/'].includes(url.pathname))return [];
  const links:string[]=[];
  for(const el of $('[role="gridcell"] [role="button"]').toArray()){
    const tile=$(el),label=tile.attr('aria-label')??'';
    const name=tile.find('[data-test-id="flow-node-tile-heading"]').text().trim();
    const directory=directories.get(name),calendar=calendars.get(name);
    if(directory && label.startsWith('Category: '+name+',')){
      links.push(url.origin+tenant+'items/?full-items=yes&flow='+directory);
    }else if(calendar && label.startsWith('Experience: '+name+',')){
      const flow = name.endsWith('(Adventure Camp)') ? '833768' : '833377';
      links.push(url.origin+tenant+'items/'+calendar+'/calendar/?flow='+flow+'&full-items=yes');
    }
  }
  return links;
}
