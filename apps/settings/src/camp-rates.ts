import type {CheerioAPI} from 'cheerio';
import {tidyText} from './catalog-enrichment.js';

export interface Rate {
  amount:number;
  days:number;
  quote:string;
}
export interface Band {
  label:string;
  minMonths?:number;
  maxMonths?:number;
  rates:Rate[];
}

// Keep each price attached to the preceding day length and age heading.
export function campRates(text:string){
  const byLength=new Map<string,Band[]>();
  let bands:Band[]|undefined, band:Band|undefined;
  const tokens=/\b(Half|Partial|Full) Day\b|\bAfter\s?care\b|Ages\s+(\d{1,2})\s*[-–]\s*(\d{1,2}) years|([1-7])-day week\s*[-–—:]\s*\$(\d+(?:\.\d{1,2})?)/gi;
  for(const token of text.matchAll(tokens)){
    if(token[1]){
      const key=token[1].toLowerCase();
      bands=byLength.get(key)??[];
      byLength.set(key,bands);
      band=undefined;
    }else if(token[2] && bands){
      const min=Number(token[2]),max=Number(token[3]);
      if(min>max)return new Map<string,Band[]>();
      band={label:token[0],minMonths:min*12,maxMonths:(max+1)*12-1,rates:[]};
      bands.push(band);
    }else if(token[4] && bands){
      if(!band){band={label:'All ages',rates:[]};bands.push(band);}
      band.rates.push({days:Number(token[4]),amount:Number(token[5]),quote:token[0]});
    }else if(/^after/i.test(token[0]))break;
  }
  for(const [key,rows] of byLength){
    if(rows.some(b=>b.rates.filter(r=>r.days===1).length!==1 ||
      new Set(b.rates.map(r=>r.days)).size!==b.rates.length))byLength.delete(key);
  }
  return byLength;
}

// Only the explicit quantity × price pattern is supported. Never evaluate site code.
export function formDeposits($:CheerioAPI){
  const prices=new Map<string,{amount:number;formula:string;exception?:string}>();
  $('form').each((_,form)=>{
    if(!/Deposit Amount/i.test($(form).text()))return;
    const formulas=$(form).find('input[data-formula]');
    if(formulas.length!==1)return;
    const formula=formulas.attr('data-formula')??'';
    const m=formula.match(/^\{(checkbox-\d+)\}\s*\*\s*\{(radio-\d+)\}$/);
    if(!m)return;
    const quantities=$(form).find('input[name="'+m[1]+'[]"]');
    const factors=quantities.toArray().map(el=>$(el).attr('data-calculation'));
    if(!factors.length)return;
    const unusual=factors.filter(x=>x!=='1');
    const radios=$(form).find('input[name="'+m[2]+'"]').toArray();
    const rates=radios.map(el=>$(el).attr('data-calculation')??'');
    // A single malformed date must not erase a consistent unit rate. Never
    // use the invalid multiplier to calculate a total or accept arbitrary math.
    const exception=unusual[0];
    if(unusual.length && (unusual.length!==1 || factors.length<3 ||
      !exception || !/^-[1-9]\d{0,3}$/.test(exception) ||
      rates.length<2 || new Set(rates).size!==1 || !(Number(rates[0])>0)))return;
    for(const [index,radio] of radios.entries()){
      const amount=rates[index]!;
      const label=tidyText($(radio).closest('label').text());
      if(label&&/^\d{1,5}(?:\.\d\d)?$/.test(amount))
        prices.set(label,{amount:Number(amount),formula,...(exception?{exception}:{})});
    }
  });
  return prices;
}
