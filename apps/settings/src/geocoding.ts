import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {z} from 'zod';
import {createConfigurationSnapshot} from '../../../packages/configuration/src/index.js';
import type {openStorage} from '../../../packages/storage/src/index.js';

type Storage=ReturnType<typeof openStorage>;
export type GeocodingFetch=typeof fetch;
export const geocodingConfigSchema=z.strictObject({provider:z.enum(['google_places','opencage']).default('google_places'),enabled:z.boolean().default(false),maxCallsPerRun:z.number().int().min(1).max(100).default(25)});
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
type Match={status:'matched';latitude:number;longitude:number;precision:string;matchedAddress:string;confidence:number;placeId?:string;attributions?:{provider:string;providerUri:string|null}[]}|{status:'needs_review'|'no_match'};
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
function parseGoogleMatch(data:unknown,a:Address):Match{
 const body=object(data);if(body.error)throw Error('provider_rejected');
 if(body.places===undefined)return {status:'no_match'};
 if(!Array.isArray(body.places))throw Error('invalid_response');
 if(body.places.length===0)return {status:'no_match'};
 if(body.places.length!==1||body.nextPageToken)return {status:'needs_review'};
 const p=object(body.places[0]),location=object(p.location),components=Array.isArray(p.addressComponents)?p.addressComponents.map(object):[];
 const values=(type:string)=>components.filter(c=>Array.isArray(c.types)&&c.types.includes(type)).flatMap(c=>[c.longText,c.shortText]);
 const matches=(type:string,value:unknown,format=normalize)=>values(type).some(v=>format(v)===format(value));
 const postal=(value:unknown)=>normalize(value).replace(/^(\d{5})\d{4}$/,'$1');
 const city=['locality','postal_town','administrative_area_level_3'].some(t=>matches(t,a.city));
 if(typeof p.id!=='string'||!/^[A-Za-z0-9_-]{1,255}$/.test(p.id)||!validCoordinates(location.latitude,location.longitude)||!matches('street_number',a.number)||!matches('route',a.road,road)||!city||a.state&&!matches('administrative_area_level_1',a.state)||a.country&&!matches('country',a.country)||!matches('postal_code',a.zip,postal))return {status:'needs_review'};
 const attributions:{provider:string;providerUri:string|null}[]=[];
 if(p.attributions!==undefined&&(!Array.isArray(p.attributions)||p.attributions.length>10))return {status:'needs_review'};
 for(const raw of (Array.isArray(p.attributions)?p.attributions:[]).slice(0,10)){
  const v=object(raw);if(typeof v.provider!=='string'||v.provider.length>200)return {status:'needs_review'};
  let uri:string|null=null;if(v.providerUri){try{const u=new URL(String(v.providerUri));if(u.protocol!=='https:'||u.username||u.password)throw Error();uri=u.href;}catch{return {status:'needs_review'};}}
  attributions.push({provider:v.provider,providerUri:uri});
 }
 return {status:'matched',latitude:location.latitude as number,longitude:location.longitude as number,precision:'address_match',confidence:0,matchedAddress:'',placeId:p.id,attributions};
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
 let active:AbortController|undefined,nextRequestAt=0;
 const sessionKeys=new Map<string,string>();
 db.purgeGooglePlaceCache();const purgeTimer=setInterval(()=>{try{db.purgeGooglePlaceCache();}catch{}},3600000);purgeTimer.unref();
 const current=()=>{const saved=db.latestConfiguration('geocoding-config-v1');return {config:geocodingConfigSchema.parse(saved?JSON.parse(saved.json).config:{}),configurationHash:saved?.hash??null};};
 const envName=(provider:string)=>provider==='google_places'?'GOOGLE_PLACES_API_KEY':'OPENCAGE_API_KEY';
 const credential=(provider:string)=>sessionKeys.get(provider)??environment[envName(provider)];
 const state=()=>{const saved=current(),provider=saved.config.provider;return {...saved,credentialEnv:envName(provider),credentialReady:!!credential(provider),credentialSource:sessionKeys.has(provider)?'session':environment[envName(provider)]?'environment':'missing',active:!!active};};
 return {
  state,
  save(input:unknown){
   const value=z.strictObject({config:geocodingConfigSchema,expectedConfigurationHash:z.string().regex(/^[a-f0-9]{64}$/).nullable(),secret:z.string().trim().min(1).max(256).regex(/^[A-Za-z0-9_-]+$/).optional()}).parse(input);
   if(value.secret&&!(value.config.provider==='opencage'?/^[A-Za-z0-9]{32}$/:/^[A-Za-z0-9_-]{20,256}$/).test(value.secret))throw Error('Invalid geocoding key');
   if(value.expectedConfigurationHash!==current().configurationHash)throw Error('Geocoding settings changed; refresh before saving');
   active?.abort();
   db.saveConfiguration(createConfigurationSnapshot({type:'geocoding-config-v1',revision:randomUUID(),config:value.config}));
   if(value.secret)sessionKeys.set(value.config.provider,value.secret);
   return state();
  },
  forget(input:unknown){
   const value=z.strictObject({expectedConfigurationHash:z.string().nullable()}).parse(input);
   if(value.expectedConfigurationHash!==current().configurationHash)throw Error('Geocoding settings changed; refresh before saving');
   active?.abort();sessionKeys.delete(current().config.provider);return state();
  },
  async close(){active?.abort();sessionKeys.clear();clearInterval(purgeTimer);},
  async run(providerId:string,signal?:AbortSignal):Promise<GeocodingReport>{
   const {config,configurationHash}=current(),key=credential(config.provider);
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
     if(record.googlePlaces||fields.latitude!=null||fields.longitude!=null){report.preserved++;continue;}
     let match:Match,source:string=config.provider;const address=addressOf(fields);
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
       let data:unknown;
       const requestSignal=AbortSignal.any([combined,AbortSignal.timeout(10000)]);
       if(config.provider==='google_places'){
        data=await boundedJson(await transport('https://places.googleapis.com/v1/places:searchText',{method:'POST',redirect:'error',credentials:'omit',signal:requestSignal,headers:{'content-type':'application/json','X-Goog-Api-Key':key,'X-Goog-FieldMask':'places.id,places.location,places.addressComponents,places.types,places.attributions,nextPageToken'},body:JSON.stringify({textQuery:address.query,pageSize:2,languageCode:'en'})}));
       }else{
        const url=new URL('https://api.opencagedata.com/geocode/v1/json');url.search=new URLSearchParams({q:address.query,key,limit:'2',no_annotations:'1',no_record:'1',language:'en'}).toString();
        if(typeof address.country==='string'&&/^[a-z]{2}$/i.test(address.country))url.searchParams.set('countrycode',address.country.toLowerCase());
        data=await boundedJson(await transport(url,{method:'GET',redirect:'error',credentials:'omit',signal:requestSignal}));
       }
       combined.throwIfAborted();match=config.provider==='google_places'?parseGoogleMatch(data,address):parseMatch(data,address);cache.set(normalize(address.query),match);
      }
     }
     combined.throwIfAborted();
     const latest=db.listCatalogRecords(providerId).find(r=>r.id===record.id);
     if(!latest||latest.version!==record.version||latest.effectiveDiscarded){report.preserved++;continue;}
     // Google coordinates remain outside immutable fields/history. Only its exempt place ID is permanent.
     const google=source==='google_places';
     const provenance=google?{provider:source,status:match.status,checkedAt:Date.now(),...(match.status==='matched'?{placeId:match.placeId}:{})}:{provider:source,status:match.status,checkedAt:Date.now(),queriedAddress:address?.query??null,...(match.status==='matched'?{matchedAddress:match.matchedAddress,confidence:match.confidence,precision:match.precision}:{}),...(source==='opencage'?{attribution:geocodingAttribution,attributionUrl:'https://opencagedata.com/credits'}:{})};
     const next={...fields,...(match.status==='matched'?(google?{place_id:match.placeId}:{latitude:match.latitude,longitude:match.longitude,geocode_precision:match.precision}):{}),raw_extraction:{...object(fields.raw_extraction),geocoding:provenance}};
     const saved=db.saveCatalogRecord({id:record.id,kind:record.kind,providerId:record.providerId,locationId:record.locationId,offeringId:record.offeringId,satelliteIds:record.satelliteIds,fields:next,onHold:record.onHold,discarded:record.discarded,expectedVersion:record.version,reason:source==='published_source'?'Preserved published coordinates':match.status==='matched'?'Address lookup; review location before use':'Geocoding match needs investigation'});
     if(google&&match.status==='matched')db.saveGooglePlaceCache({recordId:saved.id,recordVersion:saved.version,placeId:match.placeId!,latitude:match.latitude,longitude:match.longitude,attributions:match.attributions??[]});
     if(match.status==='matched')report.updated++;else report.review++;
    }
   }catch{report.state=combined.aborted?'cancelled':'unavailable';report.warnings.push(combined.aborted?'Coordinate lookup stopped; saved records were retained.':'Coordinate service could not complete the lookup. Check the key, quota and connection. Quality checks will still run.');}
   finally{if(active===controller)active=undefined;}
   return report;
  }
 };
}
