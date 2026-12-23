import {enrichCatalog} from './catalog-enrichment.js';
import {prepareCatalog} from './workbook-rules.js';
import {collectionLimits} from '../../../packages/contracts/src/collection-limits.js';
import {localCalendarDate} from '../../../packages/contracts/src/catalog-lifecycle.js';
import type {GeocodingReport} from './geocoding.js';
import {auditCatalog} from './catalog-quality.js';
import {appDefaults} from './app-defaults.js';
import {createHash,randomUUID} from 'node:crypto';
import {load} from 'cheerio';
import {checkStructuredValue} from '../../../packages/contracts/src/index.js';
import {createConfigurationSnapshot} from '../../../packages/configuration/src/index.js';
import type {openStorage,openSnapshots} from '../../../packages/storage/src/index.js';
import {buildAutomaticCatalog,proposalFields,skipExpired,type CatalogCapture,type CatalogPlan} from './catalog-autoplan.js';
import {recipeCatalog,recipeType,unreadProgramPages,type LayoutRecipe} from './catalog-recipe.js';
import {aiCatalog,aiReview} from './catalog-ai.js';
import type {ExtractionAdapter} from '../../../packages/extraction/src/index.js';
type Storage=ReturnType<typeof openStorage>;
const norm=(s:string)=>s.replace(/\s+/g,' ').trim();
// Compare-with-last-scan support. Values are kept whole (for "use new value") but
// skipped when very large so reports stay small.
const IGNORED=new Set(['raw_extraction','source_url']);
const sameValue=(a:unknown,b:unknown)=>JSON.stringify(a??null)===JSON.stringify(b??null);
export type FieldChange={field:string;before:unknown;after:unknown};
export function fieldChanges(before:Record<string,unknown>,after:Record<string,unknown>,keys:Iterable<string>):FieldChange[]{
 const out:FieldChange[]=[];
 for(const field of new Set(keys)){
  if(IGNORED.has(field)||sameValue(before[field],after[field]))continue;
  if(JSON.stringify(before[field]??null).length+JSON.stringify(after[field]??null).length>40_000)continue;
  out.push({field,before:before[field]??null,after:after[field]??null});
 }
 return out;
}
export type ScanChanges={compared:boolean;added:{id:string;kind:string;name:string}[];updated:{id:string;kind:string;name:string;fields:FieldChange[]}[];differs:{id:string;kind:string;name:string;version:number;fields:FieldChange[]}[];missing:{id:string;kind:string;name:string}[]};
export async function extractAutomaticCatalog(db:Storage,snapshots:ReturnType<typeof openSnapshots>,providerId:string,signal?:AbortSignal,onStage?:(stage:string)=>void,geocode?:(signal?:AbortSignal)=>Promise<GeocodingReport>,crawlRunId:string|null=null,recipeAdapter?:()=>ExtractionAdapter|undefined){
 const owner=db.listCatalogRecords(providerId).find(r=>r.kind==='provider');
 if(!owner||owner.effectiveDiscarded)throw Error('Restore the provider before extraction');
 db.saveConfiguration(appDefaults);
 const report={scheduleReview:[] as NonNullable<CatalogPlan["scheduleReview"]>,crawlRunId,defaultsHash:appDefaults.hash,type:'automatic-catalog-report-v1',id:randomUUID(),providerId,asOfDate:localCalendarDate(),expiredSessionsSkipped:0,expiredOfferingsSkipped:0,sourcesRead:0,reasonCode:null as string|null,startedAt:Date.now(),finishedAt:null as number|null,stage:'extracting',geocoding:null as GeocodingReport|null,quality:{state:'pending',reportHash:null as string|null,checkedAt:null as number|null,records:0,errors:0,reviewItems:0},state:'running',method:'pending',created:0,reused:0,updated:0,needsReview:0,skipped:0,warnings:[] as string[],records:[] as {id:string;kind:string;created:boolean}[]};
 const earlier=db.listCatalogRecords(providerId,localCalendarDate()).filter(r=>r.kind!=='provider'&&!r.effectiveDiscarded&&!r.expired&&r.fields.raw_extraction);
 const changes:ScanChanges={compared:earlier.length>0,added:[],updated:[],differs:[],missing:[]};
 Object.assign(report,{changes});
 const save=()=>db.saveConfiguration(createConfigurationSnapshot(report));
 save();onStage?.(report.stage);
 try{
  const captures:CatalogCapture[]=[],seen=new Set<string>();let total=0;
  for(const page of db.listPages(providerId,Infinity)){
   signal?.throwIfAborted();
   const u=new URL(String(page.finalUrl));u.hash='';u.pathname=u.pathname.replace(/\/$/,'')||'/';const key=u.href;
   if(seen.has(key))continue;seen.add(key);
   if(total>=collectionLimits.sourceBytes){report.warnings.push('Saved pages total more than 1 GB, so the rest were not read this time to protect memory. They are kept; use Retry with pages already saved after removing pages you do not need.');break;}
   let bytes:Buffer;
   try{bytes=await snapshots.read(String(page.hash),Math.min(5_000_000,collectionLimits.sourceBytes-total));}catch{report.skipped++;report.warnings.push('A saved source exceeded the read budget or failed integrity validation.');continue;}
   total+=bytes.length;
   const html=bytes.toString('utf8');if(!/^\s*(?:<!doctype|<html|<head|<body|<main|<div|<h[1-6]|<script|<article|<section)/i.test(html)||bytes.includes(0)){report.skipped++;continue;}
   captures.push({pageVersionId:String(page.id),sourceUrl:String(page.finalUrl),snapshotHash:String(page.hash),observedAt:Number(page.observedAt),html,document:JSON.parse(String(page.documentJson??'null'))});
  }
  report.sourcesRead=captures.length;
  const host=new URL(String(owner.fields.website_url)).hostname.replace(/^www\./,'');
  captures.sort((a,b)=>Number(new URL(b.sourceUrl).hostname.replace(/^www\./,'')===host)-Number(new URL(a.sourceUrl).hostname.replace(/^www\./,'')===host));
  let base=buildAutomaticCatalog(captures,report.asOfDate);
  // Sites nothing read get a layout recipe. A built-in extractor that reads nothing (and not because
  // every camp has ended) has most likely been broken by a site redesign, so it is reported and the
  // recipe is tried too, instead of silently returning no programs.
  const generic=base.method==='structured-auto-v1'||base.method==='labelled-listings-v1';
  // A built-in reader that recognised nothing at all (no venue either) is treated as broken; one that found its venues is just out of season.
  const unread=captures.length>0&&!base.proposals.some(p=>p.kind==='offering')&&!base.expiredOfferingsSkipped&&(generic||!base.proposals.length);
  if(unread&&!generic)report.warnings.push('The built-in reader for '+host+' ('+base.method+') found no programs; the site layout may have changed. Trying an automatic layout recipe instead.');
  // One AI connection per scan, shared by the layout recipe, the page reader and the final check.
  let adapter:ExtractionAdapter|undefined,started=false;
  const ai=()=>{if(!started){started=true;try{adapter=recipeAdapter?.();}catch(error){report.warnings.push('The AI connection could not start: '+(error instanceof Error?error.message:String(error)));}}return adapter;};
  // The quality rules change records in place, so "would anything survive?" is asked of a copy.
  const survives=(p:CatalogPlan)=>prepareCatalog(enrichCatalog({...p,proposals:p.proposals.map(x=>({...x,fields:structuredClone(x.fields),gaps:[...x.gaps],evidence:[...x.evidence],sources:[...x.sources],...(x.observations?{observations:{...x.observations}}:{})}))}),report.asOfDate).proposals.some(x=>x.kind==='offering');
  if(unread){
   onStage?.('reading layout');
   const store={latestConfiguration:(type:string)=>db.latestConfiguration(type),saveRecipe:(recipe:LayoutRecipe)=>db.saveConfiguration(createConfigurationSnapshot({type:recipeType(host),host,recipe,createdAt:Date.now()}))};
   const learned=await recipeCatalog(captures,host,report.asOfDate,store,ai(),signal??new AbortController().signal);
   report.warnings.push(...learned.warnings);
   if(learned.plan)base=skipExpired(learned.plan,report.asOfDate);
   // Last resort: when nothing survives the quality rules, the AI reads the program pages and
   // quotes every detail; quotes not found on their page are dropped.
   if(ai()&&!survives(base)){
    onStage?.('reading pages');
    const read=await aiCatalog(captures,host,report.asOfDate,ai()!,signal??new AbortController().signal);
    report.warnings.push(...read.warnings);
    if(read.plan)base=skipExpired(read.plan,report.asOfDate);
   }
  }
  // Final AI check on every scan: missed records quoted from the pages are added, and values the
  // pages contradict are flagged on their record for review.
  if(captures.length&&ai()){
   onStage?.('checking with AI');
   const checked=await aiReview(captures,host,report.asOfDate,ai()!,base,signal??new AbortController().signal);
   report.warnings.push(...checked.warnings);
   if(checked.additions.length){
    const merged=skipExpired({...base,proposals:[...base.proposals,...checked.additions]},report.asOfDate);
    merged.expiredSessionsSkipped=(base.expiredSessionsSkipped??0)+(merged.expiredSessionsSkipped??0);
    merged.expiredOfferingsSkipped=(base.expiredOfferingsSkipped??0)+(merged.expiredOfferingsSkipped??0);
    base=merged;
   }
  }
  const plan=prepareCatalog(enrichCatalog(base),report.asOfDate);report.expiredSessionsSkipped=plan.expiredSessionsSkipped??0;report.expiredOfferingsSkipped=plan.expiredOfferingsSkipped??0;report.scheduleReview=plan.scheduleReview??[];report.method=plan.method;report.warnings.push(...plan.warnings);
  const missed=unreadProgramPages(captures,host,plan);
  if(missed.length)report.warnings.push(missed.length+' page'+(missed.length===1?'':'s')+' on '+host+' show prices and dates but nothing was built from '+(missed.length===1?'it':'them')+'; check for missing programs: '+missed.slice(0,10).map(u=>new URL(u).pathname).join(', ')+(missed.length>10?' and '+(missed.length-10)+' more':'')+'.');
  const documents=captures.filter(c=>c.document).length;
  if(documents)report.warnings.push(documents+' PDF/image transcripts remain available for evidence review; this catalog adapter does not automatically map their contents.');
  const keys=new Set<string>(),evidenceBodies=new Map<string,string>();
  for(const p of plan.proposals){
   if(keys.has(p.key)||!p.sources.length||typeof p.fields.name!=='string'||!p.fields.name.trim())throw Error('Invalid automatic proposal');
   if(p.parentLocation&&!keys.has(p.parentLocation)||p.parentOffering&&!keys.has(p.parentOffering))throw Error('Unresolved automatic catalog parent');
   keys.add(p.key);
   if(p.fields.timeslots!=null)checkStructuredValue('timeslots',p.fields.timeslots);
   const pricing=p.fields.pricing as Record<string,unknown>|undefined;
   for(const key of ['fees','discounts'])if(pricing?.[key]!=null)checkStructuredValue('pricing.'+key,pricing[key]);
   for(const e of p.evidence){let body=evidenceBodies.get(e.source.pageVersionId);if(body===undefined){const $=load(e.source.html);$('style,noscript,template').remove();body=norm($.root().text());evidenceBodies.set(e.source.pageVersionId,body);}const attribute=e.field==='provider.logo_url'||e.field.startsWith('pricing.registrationDeposit')&&e.snippet.startsWith('data-');
    if(!norm(e.snippet)||!(attribute?e.source.html.includes(e.snippet):body.includes(norm(e.snippet))))
      throw Error('Missing source evidence for '+e.field+' on '+new URL(e.source.sourceUrl).pathname);}
  }
  // Fill untouched provider drafts only, preserving the name supplied in the form.
  const venue=plan.proposals.find(p=>p.kind==='location');
  const ownerReason=db.catalogHistory(providerId)[0]?.reason;
  const untouched=owner.version===1 && Object.keys(owner.fields).length===2 ||
    ownerReason==='Added published name and contact details from saved provider pages';
  if(plan.providerContact && plan.providerName && venue && untouched && owner.onHold){
   signal?.throwIfAborted();
   const reference=proposalFields(venue,plan.method);
   const fields={...owner.fields,name:owner.fields.name===host?plan.providerName:owner.fields.name,
    contact:plan.providerContact,activities:['camps'],
    ...(plan.providerDescription?{description:plan.providerDescription}:{}),
    ...(plan.providerLogo?{logo_url:plan.providerLogo}:{}),
    source_url:reference.source_url,raw_extraction:reference.raw_extraction};
   if(JSON.stringify(owner.fields)!==JSON.stringify(fields))
    db.saveCatalogRecord({id:providerId,kind:'provider',expectedVersion:owner.version,onHold:true,fields,
      reason:'Added published name and contact details from saved provider pages'});
  }
  report.stage='building_catalog';onStage?.(report.stage);save();
  const parents=new Map<string,string>();
  let written=0;
  for(const p of plan.proposals){
   if(written++%25===0)await new Promise<void>(resolve=>setImmediate(resolve));
   signal?.throwIfAborted();
   const locationId=p.parentLocation?parents.get(p.parentLocation)??null:null,offeringId=p.parentOffering?parents.get(p.parentOffering)??null:null;
   const fields=proposalFields(p,plan.method),candidateKey=createHash('sha256').update(JSON.stringify(['auto-catalog-v1',providerId,p.kind,p.key])).digest('hex');
   const matches=db.listCatalogRecords(providerId).filter(r=>r.kind===p.kind&&r.fields.name===fields.name&&r.locationId===locationId&&r.offeringId===offeringId&&r.fields.source_url===fields.source_url);
   if(matches.length>1)throw Error('Ambiguous existing record; review duplicates before extraction');
   const matched=matches[0];if(matched?.effectiveDiscarded)throw Error('An existing matching record is archived; restore or review it first');
   let result=matched?{record:matched,created:false}:db.createDiscoveredRecord({providerId,candidateKey,kind:p.kind,identityUri:null,fields,locationId,offeringId,reason:'Automatic draft from captured source; review required'});
   // Only refresh drafts written by this extractor. Never overwrite reviewed,
   // manually edited, archived, or independently imported records.
   const previous=result.record;
   const previousDraft=previous.fields.raw_extraction as {method?:string;gaps?:string[]}|undefined;
   const changed=previousDraft?.method!==plan.method ||
     JSON.stringify(previousDraft?.gaps)!==JSON.stringify(p.gaps) ||
     Object.entries(p.fields).some(([key,value])=>JSON.stringify(previous.fields[key])!==JSON.stringify(value));
   if(!result.created && changed && previous.onHold && !previous.discarded &&
      previous.locationId===locationId && previous.offeringId===offeringId && p.kind!=='location' &&
      previous.fields.source_url===fields.source_url &&
      ['Automatic draft from captured source; review required','Updated automatic draft from saved pages'].includes(String(db.catalogHistory(previous.id)[0]?.reason))){
     const saved=db.saveCatalogRecord({id:previous.id,kind:p.kind,providerId,locationId,offeringId,
       satelliteIds:previous.satelliteIds,fields,expectedVersion:previous.version,
       onHold:true,reason:'Updated automatic draft from saved pages'});
     result={record:saved,created:false};
     report.updated++;
     const diff=fieldChanges(previous.fields,saved.fields,[...Object.keys(previous.fields),...Object.keys(saved.fields)]);
     if(diff.length&&changes.updated.length<200)changes.updated.push({id:saved.id,kind:p.kind,name:String(saved.fields.name),fields:diff});
   }
   if(result.created&&changes.compared&&changes.added.length<200)changes.added.push({id:result.record.id,kind:p.kind,name:String(fields.name)});
   if(!result.created&&result.record.version===previous.version){
    const diff=fieldChanges(result.record.fields,fields,Object.keys(p.fields));
    if(diff.length&&changes.differs.length<200)changes.differs.push({id:result.record.id,kind:p.kind,name:String(result.record.fields.name),version:result.record.version,fields:diff});
   }
   parents.set(p.key,result.record.id);report[result.created?'created':'reused']++;report.records.push({id:result.record.id,kind:p.kind,created:result.created});
   if(p.gaps.length)report.needsReview++;
   if(!result.created&&Object.entries(p.fields).some(([key,value])=>JSON.stringify(result.record.fields[key])!==JSON.stringify(value)))report.warnings.push('Existing '+p.kind+' “'+String(p.fields.name)+'” was preserved; compare the current source before editing.');
  }
  const seenNow=new Set(report.records.map(r=>r.id));
  for(const old of earlier)if(!seenNow.has(old.id)&&changes.missing.length<200)changes.missing.push({id:old.id,kind:old.kind,name:String(old.fields.name)});
  if(!plan.proposals.length)changes.missing=[];
  report.warnings=[...new Set(report.warnings)].slice(0,100);
  report.reasonCode=plan.proposals.length?null:captures.length?'mapping_required':'no_readable_sources';
  if(!captures.length)report.warnings.push('Automatic extraction ran, but there were no readable saved pages to map. Check crawl failures or import an authorized saved source.');
  report.state=plan.proposals.length?'review_needed':'needs_configuration';
 }catch(error){report.state=signal?.aborted?'cancelled':'failed';report.warnings.push(error instanceof Error?error.message:'Automatic extraction failed');}
 const extractionOutcome=report.state;
 if(!signal?.aborted){
  try{
   report.state='running';
   if(geocode){report.stage='geocoding';onStage?.(report.stage);save();report.geocoding=await geocode(signal);report.warnings.push(...report.geocoding.warnings);}
   report.stage='checking_quality';report.quality.state='running';onStage?.(report.stage);save();
   await new Promise<void>(resolve=>setImmediate(resolve));signal?.throwIfAborted();
   const records=db.listCatalogRecords(providerId,report.asOfDate),result=auditCatalog(records,report.asOfDate),checkedAt=Date.now();
   const qualitySnapshot=createConfigurationSnapshot({type:'automatic-catalog-quality-v1',providerId,extractionId:report.id,defaultsHash:appDefaults.hash,asOfDate:report.asOfDate,checkedAt,recordVersions:records.map(r=>({id:r.id,version:r.version})),...result});
   db.saveConfiguration(qualitySnapshot);
   report.state=extractionOutcome;
   report.quality={state:'completed',reportHash:qualitySnapshot.hash,checkedAt,records:result.records,errors:result.errors,reviewItems:result.reviewItems};
  }catch(error){report.quality.state=signal?.aborted?'cancelled':'failed';report.state=signal?.aborted?'cancelled':'failed';report.warnings.push('Automatic quality check did not finish: '+(error instanceof Error?error.message:'Unknown error'));}
 }else report.quality.state='cancelled';
 report.stage=signal?.aborted?'cancelled':report.state==='failed'?'failed':'complete';onStage?.(report.stage);
 report.finishedAt=Date.now();
 const reportHash=save();return {...report,reportHash};
}
