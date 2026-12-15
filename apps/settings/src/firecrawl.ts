import {z} from 'zod';
import {classifyPage} from '../../../packages/crawler/src/classification.js';

export type FirecrawlFetch=typeof fetch;
const endpoint='https://api.firecrawl.dev/v2/scrape';
const object=(value:unknown):Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const keySchema=z.strictObject({secret:z.string().trim().regex(/^[A-Za-z0-9_-]{16,256}$/)});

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
   const data=object(object(await response.json()).data),status=object(data.metadata).statusCode;
   if(typeof data.rawHtml!=='string'||(typeof status==='number'&&status>=400)||classifyPage(data.rawHtml).kind==='blocked')return null;
   return Buffer.from(data.rawHtml);
  }
 };
}
