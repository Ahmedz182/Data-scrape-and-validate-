import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {z} from 'zod';
import {createConfigurationSnapshot} from '../../../packages/configuration/src/index.js';
import type {openStorage} from '../../../packages/storage/src/index.js';

type Storage=ReturnType<typeof openStorage>;
export type GeocodingFetch=typeof fetch;
export const geocodingConfigSchema=z.strictObject({provider:z.literal('opencage').default('opencage'),enabled:z.boolean().default(false),maxCallsPerRun:z.number().int().min(1).max(100).default(25)});
export const geocodingAttribution='Geocoding by OpenCage · © OpenStreetMap contributors';
const object=(value:unknown):Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
export const validCoordinates=(lat:unknown,lng:unknown)=>typeof lat==='number'&&Number.isFinite(lat)&&Math.abs(lat)<=90&&typeof lng==='number'&&Number.isFinite(lng)&&Math.abs(lng)<=180;
const normalize=(v:unknown)=>String(v??'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const road=(v:unknown)=>normalize(String(v??'').toLowerCase().replace(/\b(street|road|avenue|drive|lane|boulevard|court|north|south|east|west)\b/g,s=>({street:'st',road:'rd',avenue:'ave',drive:'dr',lane:'ln',boulevard:'blvd',court:'ct',north:'n',south:'s',east:'e',west:'w'}[s]!)));
function addressOf(fields:Record<string,unknown>){
 const kind=object(fields.kind),a=object(kind.address);
 if(kind.kind!=='PHYSICAL'||typeof a.line1!=='string'||typeof a.city!=='string'||(!a.state&&!a.country)||!a.zip)return null;
 const line=a.line1.trim().match(/^(\d+[A-Za-z]?(?:-\d+)?)\s+(.+)$/);if(!line)return null;
 const query=[a.line1,a.line2,a.city,a.state,a.zip,a.country].filter(v=>typeof v==='string'&&v.trim()).join(', ');
 if(query.length>500||/[\x00-\x1f]/.test(query))return null;
 return {query,number:line[1]!,road:line[2]!,city:a.city,state:a.state,zip:String(a.zip),country:a.country};
}
type Address=NonNullable<ReturnType<typeof addressOf>>;
type Match={status:'matched';latitude:number;longitude:number;precision:string;matchedAddress:string;confidence:number}|{status:'needs_review'|'no_match'};
function parseMatch(data:unknown,a:Address):Match{
 const body=object(data);if(object(body.status).code!==200)throw Error('provider_rejected');
 if(body.total_results===0)return {status:'no_match'};
 const results=body.results;if(body.total_results!==1||!Array.isArray(results)||results.length!==1)return {status:'needs_review'};
 const r=object(results[0]),c=object(r.components),g=object(r.geometry);
 const city=[c.city,c.town,c.village,c.municipality].some(v=>normalize(v)===normalize(a.city));
 const state=!a.state||[c.state,c.state_code,...(Array.isArray(c['ISO_3166-2'])?c['ISO_3166-2']:[])].some(v=>normalize(v)===normalize(a.state)||normalize(v)===normalize(String(c.country_code)+'-'+String(a.state)));
 const country=!a.country||[c.country,c.country_code].some(v=>normalize(v)===normalize(a.country));
 const postal=(v:unknown)=>normalize(v).replace(/^(\d{5})\d{4}$/,'$1');
 if(c._type!=='building'||typeof r.confidence!=='number'||r.confidence<9||r.confidence>10||!validCoordinates(g.lat,g.lng)||normalize(c.house_number)!==normalize(a.number)||road(c.road)!==road(a.road)||!city||!state||!country||postal(c.postcode)!==postal(a.zip))return {status:'needs_review'};
 if(typeof r.formatted!=='string'||r.formatted.length>1000)return {status:'needs_review'};
 return {status:'matched',latitude:g.lat as number,longitude:g.lng as number,precision:'building',matchedAddress:r.formatted,confidence:r.confidence};
}
async function boundedJson(response:Response){
 if(!response.ok){await response.body?.cancel();throw Error([401,402,403,429].includes(response.status)?'account_or_quota':'provider_unavailable');}
 const reader=response.body?.getReader();if(!reader)throw Error('invalid_response');
 const chunks:Uint8Array[]=[];let size=0;
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>256_000)throw Error('response_limit');chunks.push(value);}return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export type GeocodingReport={state:string;calls:number;updated:number;preserved:number;review:number;warnings:string[];configurationHash:string|null;}
export function createGeocodingService(db:Storage,environment:Record<string,string|undefined>,transport:GeocodingFetch=fetch){
 let sessionKey:string|undefined,active:AbortController|undefined,nextRequestAt=0;
 const current=()=>{const saved=db.latestConfiguration('geocoding-config-v1');return {config:geocodingConfigSchema.parse(saved?JSON.parse(saved.json).config:{}),configurationHash:saved?.hash??null};};
 const credential=()=>sessionKey??environment.OPENCAGE_API_KEY;
 const state=()=>({...current(),credentialReady:!!credential(),credentialSource:sessionKey?'session':environment.OPENCAGE_API_KEY?'environment':'missing',active:!!active});
 return {
  state,
  save(input:unknown){
   const value=z.strictObject({config:geocodingConfigSchema,expectedConfigurationHash:z.string().regex(/^[a-f0-9]{64}$/).nullable(),secret:z.string().trim().regex(/^[A-Za-z0-9]{32}$/).optional()}).parse(input);
   if(value.expectedConfigurationHash!==current().configurationHash)throw Error('Geocoding settings changed; refresh before saving');
   active?.abort();
   db.saveConfiguration(createConfigurationSnapshot({type:'geocoding-config-v1',revision:randomUUID(),config:value.config}));
   if(value.secret)sessionKey=value.secret;
   return state();
  },
  forget(input:unknown){
   const value=z.strictObject({expectedConfigurationHash:z.string().nullable()}).parse(input);
   if(value.expectedConfigurationHash!==current().configurationHash)throw Error('Geocoding settings changed; refresh before saving');
   active?.abort();sessionKey=undefined;return state();
  },
  async close(){active?.abort();},
  async run(providerId:string,signal?:AbortSignal):Promise<GeocodingReport>{
   const {config,configurationHash}=current(),key=credential();
   const report:GeocodingReport={state:!config.enabled?'disabled':!key?'credential_missing':'completed',calls:0,updated:0,preserved:0,review:0,warnings:[],configurationHash};
   if(!config.enabled||!key)return report;
   if(active)return {...report,state:'busy',warnings:['Another coordinate lookup is running. Reprocess these saved sources later.']};
   const controller=new AbortController();active=controller;
   const combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
   const cache=new Map<string,Match>();
   try{
    const locations=db.listCatalogRecords(providerId).filter(r=>r.kind==='location'&&!r.effectiveDiscarded);
    if(locations.length>250)report.warnings.push('Coordinate lookup limited to 250 locations.');
    for(const record of locations.slice(0,250)){
     combined.throwIfAborted();
     const fields=record.fields,kind=object(fields.kind),published=object(kind.coordinates);
     // Any existing coordinate value is operator/source-owned, even if incomplete or invalid.
     if(fields.latitude!=null||fields.longitude!=null){report.preserved++;continue;}
     let match:Match,source='opencage';const address=addressOf(fields);
     if(published.latitude!=null||published.longitude!=null){
      if(!validCoordinates(published.latitude,published.longitude)){report.review++;continue;}
      source='published_source';match={status:'matched',latitude:published.latitude as number,longitude:published.longitude as number,precision:'published',matchedAddress:address?.query??'',confidence:0};
     }else{
      if(!address){if(kind.kind==='PHYSICAL')report.review++;continue;}
      const cached=cache.get(normalize(address.query));
      if(cached)match=cached;else{
       if(report.calls>=config.maxCallsPerRun){report.state='limited';report.warnings.push('Coordinate request limit reached; remaining locations need review.');break;}
       await delay(Math.max(0,nextRequestAt-Date.now()),undefined,{signal:combined});combined.throwIfAborted();
       nextRequestAt=Date.now()+1100;report.calls++;
       const url=new URL('https://api.opencagedata.com/geocode/v1/json');
       url.search=new URLSearchParams({q:address.query,key,limit:'2',no_annotations:'1',no_record:'1',language:'en'}).toString();
       if(typeof address.country==='string'&&/^[a-z]{2}$/i.test(address.country))url.searchParams.set('countrycode',address.country.toLowerCase());
       // Endpoint and TLS are fixed. Neither credentials nor raw provider errors enter reports.
       const data=await boundedJson(await transport(url,{method:'GET',redirect:'error',credentials:'omit',signal:AbortSignal.any([combined,AbortSignal.timeout(10000)])}));
       combined.throwIfAborted();match=parseMatch(data,address);cache.set(normalize(address.query),match);
      }
     }
     combined.throwIfAborted();
     const latest=db.listCatalogRecords(providerId).find(r=>r.id===record.id);
     if(!latest||latest.version!==record.version||latest.effectiveDiscarded){report.preserved++;continue;}
     const provenance={provider:source,status:match.status,checkedAt:Date.now(),queriedAddress:address?.query??null,...(match.status==='matched'?{matchedAddress:match.matchedAddress,confidence:match.confidence,precision:match.precision}:{}),...(source==='opencage'?{attribution:geocodingAttribution,attributionUrl:'https://opencagedata.com/credits'}:{})};
     const next={...fields,...(match.status==='matched'?{latitude:match.latitude,longitude:match.longitude,geocode_precision:match.precision}:{}),raw_extraction:{...object(fields.raw_extraction),geocoding:provenance}};
     db.saveCatalogRecord({id:record.id,kind:record.kind,providerId:record.providerId,locationId:record.locationId,offeringId:record.offeringId,satelliteIds:record.satelliteIds,fields:next,onHold:record.onHold,discarded:record.discarded,expectedVersion:record.version,reason:source==='published_source'?'Preserved published coordinates':match.status==='matched'?'Address geocoding; review location before use':'Geocoding match needs investigation'});
     if(match.status==='matched')report.updated++;else report.review++;
    }
   }catch{report.state=combined.aborted?'cancelled':'unavailable';report.warnings.push(combined.aborted?'Coordinate lookup stopped; saved records were retained.':'Coordinate service could not complete the lookup. Check the key, quota and connection. Quality checks will still run.');}
   finally{if(active===controller)active=undefined;}
   return report;
  }
 };
}
