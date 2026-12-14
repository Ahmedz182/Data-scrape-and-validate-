import {createHash,randomUUID} from 'node:crypto';
import {load} from 'cheerio';
import {checkStructuredValue} from '../../../packages/contracts/src/index.js';
import {createConfigurationSnapshot} from '../../../packages/configuration/src/index.js';
import type {openStorage,openSnapshots} from '../../../packages/storage/src/index.js';
import {buildAutomaticCatalog,proposalFields,type CatalogCapture} from './catalog-autoplan.js';
type Storage=ReturnType<typeof openStorage>;
const norm=(s:string)=>s.replace(/\s+/g,' ').trim();
export async function extractAutomaticCatalog(db:Storage,snapshots:ReturnType<typeof openSnapshots>,providerId:string,signal?:AbortSignal){
 const owner=db.listCatalogRecords(providerId).find(r=>r.kind==='provider');
 if(!owner||owner.effectiveDiscarded)throw Error('Restore the provider before extraction');
 const report={type:'automatic-catalog-report-v1',id:randomUUID(),providerId,startedAt:Date.now(),state:'running',method:'pending',created:0,reused:0,needsReview:0,skipped:0,warnings:[] as string[],records:[] as {id:string;kind:string;created:boolean}[]};
 const save=()=>db.saveConfiguration(createConfigurationSnapshot(report));
 save();
 try{
  const captures:CatalogCapture[]=[],seen=new Set<string>();let total=0;
  for(const page of db.listPages(providerId)){
   signal?.throwIfAborted();
   const u=new URL(String(page.finalUrl));u.hash='';u.pathname=u.pathname.replace(/\/$/,'')||'/';const key=u.href;
   if(seen.has(key))continue;seen.add(key);
   if(captures.length>=100){report.warnings.push('Source limit reached (100 pages).');break;}
   let bytes:Buffer;
   try{bytes=await snapshots.read(String(page.hash),Math.min(5_000_000,30_000_000-total));}catch{report.skipped++;report.warnings.push('A saved source exceeded the read budget or failed integrity validation.');continue;}
   total+=bytes.length;if(total>=30_000_000){report.warnings.push('Source byte limit reached.');break;}
   const html=bytes.toString('utf8');if(!/^\s*(?:<!doctype|<html|<head|<body|<main|<div|<h[1-6]|<script|<article|<section)/i.test(html)||bytes.includes(0)){report.skipped++;continue;}
   captures.push({pageVersionId:String(page.id),sourceUrl:String(page.finalUrl),snapshotHash:String(page.hash),observedAt:Number(page.observedAt),html,document:JSON.parse(String(page.documentJson??'null'))});
  }
  const host=new URL(String(owner.fields.website_url)).hostname.replace(/^www\./,'');
  captures.sort((a,b)=>Number(new URL(b.sourceUrl).hostname.replace(/^www\./,'')===host)-Number(new URL(a.sourceUrl).hostname.replace(/^www\./,'')===host));
  const plan=buildAutomaticCatalog(captures);report.method=plan.method;report.warnings.push(...plan.warnings);
  const documents=captures.filter(c=>c.document).length;
  if(documents)report.warnings.push(documents+' PDF/image transcripts remain available for evidence review; this catalog adapter does not automatically map their contents.');
  if(plan.proposals.length>250)throw Error('Automatic catalog record limit exceeded');
  const keys=new Set<string>(),evidenceBodies=new Map<string,string>();
  for(const p of plan.proposals){
   if(keys.has(p.key)||!p.sources.length||typeof p.fields.name!=='string'||!p.fields.name.trim())throw Error('Invalid automatic proposal');
   if(p.parentLocation&&!keys.has(p.parentLocation)||p.parentOffering&&!keys.has(p.parentOffering))throw Error('Unresolved automatic catalog parent');
   keys.add(p.key);
   if(p.fields.timeslots!=null)checkStructuredValue('timeslots',p.fields.timeslots);
   const pricing=p.fields.pricing as Record<string,unknown>|undefined;
   for(const key of ['fees','discounts'])if(pricing?.[key]!=null)checkStructuredValue('pricing.'+key,pricing[key]);
   for(const e of p.evidence){let body=evidenceBodies.get(e.source.pageVersionId);if(body===undefined){const $=load(e.source.html);$('style,noscript,template').remove();body=norm($.root().text());evidenceBodies.set(e.source.pageVersionId,body);}if(!norm(e.snippet)||!body.includes(norm(e.snippet)))throw Error('Automatic proposal evidence was not found in the saved source');}
  }
  const parents=new Map<string,string>();
  for(const p of plan.proposals){
   signal?.throwIfAborted();
   const locationId=p.parentLocation?parents.get(p.parentLocation)??null:null,offeringId=p.parentOffering?parents.get(p.parentOffering)??null:null;
   const fields=proposalFields(p,plan.method),candidateKey=createHash('sha256').update(JSON.stringify(['auto-catalog-v1',providerId,p.kind,p.key])).digest('hex');
   const matches=db.listCatalogRecords(providerId).filter(r=>r.kind===p.kind&&r.fields.name===fields.name&&r.locationId===locationId&&r.offeringId===offeringId&&r.fields.source_url===fields.source_url);
   if(matches.length>1)throw Error('Ambiguous existing record; review duplicates before extraction');
   const matched=matches[0];if(matched?.effectiveDiscarded)throw Error('An existing matching record is archived; restore or review it first');
   const result=matched?{record:matched,created:false}:db.createDiscoveredRecord({providerId,candidateKey,kind:p.kind,identityUri:null,fields,locationId,offeringId,reason:'Automatic draft from captured source; review required'});
   parents.set(p.key,result.record.id);report[result.created?'created':'reused']++;report.records.push({id:result.record.id,kind:p.kind,created:result.created});
   if(p.gaps.length)report.needsReview++;
   if(!result.created&&Object.entries(p.fields).some(([key,value])=>JSON.stringify(result.record.fields[key])!==JSON.stringify(value)))report.warnings.push('Existing '+p.kind+' “'+String(p.fields.name)+'” was preserved; compare the current source before editing.');
  }
  report.warnings=[...new Set(report.warnings)].slice(0,100);
  report.state=plan.proposals.length?'review_needed':'needs_configuration';
 }catch(error){report.state=signal?.aborted?'cancelled':'failed';report.warnings.push(error instanceof Error?error.message:'Automatic extraction failed');}
 const reportHash=save();return {...report,reportHash};
}
