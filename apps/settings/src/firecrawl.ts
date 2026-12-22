import {z} from 'zod';
import {classifyPage} from '../../../packages/crawler/src/classification.js';

export type FirecrawlFetch=typeof fetch;
const endpoint='https://api.firecrawl.dev/v2/scrape';
const object=(value:unknown):Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const keySchema=z.strictObject({secret:z.string().trim().regex(/^[A-Za-z0-9_-]{16,256}$/)});

// A crawled page is capped well below this; refuse oversized replies instead of buffering them.
const maxResponseBytes=12_000_000;
async function boundedJson(response:Response):Promise<unknown>{
 const declared=Number(response.headers.get('content-length'));
 if(Number.isFinite(declared)&&declared>maxResponseBytes){await response.body?.cancel();throw Error('firecrawl_response_too_large');}
 const reader=response.body?.getReader();if(!reader)return {};
 const chunks:Uint8Array[]=[];let total=0;
 for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;
  if(total>maxResponseBytes){await reader.cancel();throw Error('firecrawl_response_too_large');}chunks.push(value);}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('firecrawl_unavailable');}
}

/** Fallback page fetcher for sites that block the built-in crawler. The key is held in memory or read from FIRECRAWL_API_KEY. */
export function createFirecrawlService(environment:Record<string,string|undefined>,transport:FirecrawlFetch=fetch){
 let sessionKey:string|undefined;
 const envKey=()=>environment.FIRECRAWL_API_KEY?.trim()||undefined;
 const key=()=>sessionKey??envKey();
 const state=()=>({credentialEnv:'FIRECRAWL_API_KEY',credentialReady:!!key(),credentialSource:sessionKey?'session':envKey()?'environment':'missing'});
 return {
  state,
  save(input:unknown){sessionKey=keySchema.parse(input).secret;return state();},
  forget(){sessionKey=undefined;return state();},
  /** Returns page HTML, or null when there is no key or Firecrawl was blocked too. Uses the default proxy only. */
  async fetchHtml(url:string,signal?:AbortSignal):Promise<Uint8Array|null>{
   const credential=key();if(!credential)return null;
   const timeout=AbortSignal.timeout(45_000);
   const response=await transport(endpoint,{method:'POST',redirect:'error',credentials:'omit',signal:signal?AbortSignal.any([signal,timeout]):timeout,headers:{authorization:`Bearer ${credential}`,'content-type':'application/json'},body:JSON.stringify({url,formats:['rawHtml'],proxy:'basic',maxAge:0,timeout:30_000})});
   if(!response.ok){await response.body?.cancel();throw Error([401,402,403,429].includes(response.status)?'firecrawl_account_or_quota':'firecrawl_unavailable');}
   const data=object(object(await boundedJson(response)).data),status=object(data.metadata).statusCode;
   if(typeof data.rawHtml!=='string'||(typeof status==='number'&&status>=400)||classifyPage(data.rawHtml).kind==='blocked')return null;
   return Buffer.from(data.rawHtml);
  }
 };
}
