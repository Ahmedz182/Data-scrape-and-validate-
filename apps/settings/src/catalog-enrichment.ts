import {load} from 'cheerio';
import type {CatalogCapture, CatalogPlan, CatalogProposal} from './catalog-autoplan.js';
import {ageFromText, object} from './workbook-rules.js';

export const tidyText=(s:string)=>s.replace(/\s+/g,' ').trim();

export function cite(p:CatalogProposal,source:CatalogCapture,field:string,snippet:string){
  if(!p.sources.includes(source))p.sources.push(source);
  if(!p.evidence.some(e=>e.source===source&&e.field===field&&e.snippet===snippet))
    p.evidence.push({field,source,snippet});
}

export function siblingDiscount(text:string){
  const match=text.match(/(?:Families with more than one child|Siblings?|Sibling discount)[^.!?\n]{0,115}?(\d{1,2})\s*%[^.!?\n]{0,100}/i);
  if(!match || !Number(match[1]) || /\b(no|not|without|unavailable)\b/i.test(match[0]))return;
  return {type:'SIBLINGS',amount:null,other:null,title:'Sibling discount',fraction:Number(match[1])/100,description:match[0].trim()};
}

// Restrict fallback extraction to one record's description, or one named program
// in a single section. Never use a page-wide minimum across unrelated programs.
export function enrichCatalog(plan:CatalogPlan){
  const offerings=plan.proposals.filter(p=>p.kind==='offering');
  const sections=new Map<CatalogCapture,string[]>();
  const recovered=new Set<string>();
  for(const p of plan.proposals){
    if(p.kind==='location')continue;
    const page=p.sources[0];
    if(!page)continue;
    const f=p.fields;
    const description=typeof f.description==='string'?f.description:object(f.description).overview;
    const segments:string[]=[];
    if(typeof description==='string' && description.length<=10000)segments.push(description);
    if(plan.method!=='labelled-listings-v1' && p.kind==='offering' && (!f.age_range||object(f.pricing).baseCost==null)){
      if(!sections.has(page)){
        const $=load(page.html);
        $('script,style,template,noscript,form,nav,footer').remove();
        const blocks=$('article,section,tr,[itemtype$="/Course"],[itemtype$="/Event"]').slice(0,250)
          .toArray().map(el=>tidyText($(el).text())).filter(s=>s.length<=2500);
        sections.set(page,blocks);
      }
      const matches=sections.get(page)!.filter(s=>s.startsWith(String(f.name)) &&
        !offerings.some(other=>other!==p && other.sources.includes(page)&&s.includes(String(other.fields.name))));
      if(matches.length===1)segments.push(matches[0]!);
    }
    for(const text of segments){
      const source=tidyText(text);
      // Supplementary matches must remain literal evidence, even for JSON-escaped descriptions.
      const verified=(snippet:string)=>page.html.includes(snippet) || tidyText(load(page.html).root().text()).includes(snippet);
      const age=source.match(/\bages?\s+\d{1,2}\s*(?:-|–|to|through)\s*\d{1,2}\b/gi);
      if(!f.age_range && age?.length===1 && verified(age[0]!) && ageFromText(age[0]!)){
        f.age_range=ageFromText(age[0]!);
        cite(p,page,'age_range',age[0]!);
        recovered.add('ages');
      }
      const pricing=object(f.pricing);
      const amounts=[...source.matchAll(/\b(?:tuition|price|cost|rate)\s*:?\s*\$(\d{1,5}(?:\.\d{2})?)\s*(?:per\s+|\/)(day|week|class|session|month)\b/gi)];
      if(pricing.baseCost==null && amounts.length===1 && verified(amounts[0]![0]) && !/\b(?:from|starting at|early bird|member price|discounted price|deposit)\b/i.test(source)){
        const amount=amounts[0]!;
        f.pricing={...pricing,baseCost:Number(amount[1]),unit:'PER_'+amount[2]!.toUpperCase(),currency:'USD'};
        cite(p,page,'pricing.baseCost',amount[0]);
        recovered.add('prices');
      }
      const discount=siblingDiscount(source);
      if(p.kind==='offering'&&discount&&verified(discount.description)&&!object(f.pricing).discounts){
        f.pricing={...object(f.pricing),discounts:[discount]};
        cite(p,page,'pricing.discounts',discount.description);
        recovered.add('discounts');
      }
    }
  }
  if(recovered.size)plan.warnings.push('Additional source review recovered '+[...recovered].join(', ')+'. Verify the quoted evidence.');
  return plan;
}
