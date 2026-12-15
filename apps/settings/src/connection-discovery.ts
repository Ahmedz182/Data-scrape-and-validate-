import {access,open,readdir,stat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,isAbsolute} from 'node:path';
export type ModelChoice={id:string;label:string};
export type ConnectionDiscovery={provider:'openai'|'anthropic'|'gemini';executable:string|null;models:ModelChoice[];apiModels?:ModelChoice[];modelSource:string};
const modelPattern=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const valid=(id:unknown):id is string=>typeof id==='string'&&modelPattern.test(id);
async function jsonFile(path:string){const file=await open(path,'r');try{if((await file.stat()).size>1_000_000)throw Error('Model cache exceeds budget');const buffer=Buffer.alloc(1_000_001);const result=await file.read(buffer,0,buffer.length,0);if(result.bytesRead>1_000_000)throw Error('Model cache exceeds budget');return JSON.parse(buffer.subarray(0,result.bytesRead).toString('utf8'));}finally{await file.close();}}
export async function discoverConnections(environment:Record<string,string|undefined>):Promise<ConnectionDiscovery[]>{
 const home=environment.HOME,dirs=(environment.PATH??'').split(':').filter(p=>isAbsolute(p)&&!/[\x00-\x1f]/.test(p));
 if(home&&isAbsolute(home)){
  dirs.push(join(home,'.local/bin'),join(home,'.npm-global/bin'),join(home,'.volta/bin'),join(home,'.bun/bin'),'/opt/homebrew/bin','/usr/local/bin');
  for(const base of [join(home,'.nvm/versions/node'),join(home,'.local/share/fnm/node-versions')])try{for(const version of (await readdir(base)).filter(v=>/^v\d+\.\d+\.\d+$/.test(v)).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true})).slice(0,20))dirs.push(join(base,version,base.includes('fnm')?'installation/bin':'bin'));}catch{}
 }
 return Promise.all((['openai','anthropic','gemini']as const).map(async provider=>{
  const command={openai:'codex',anthropic:'claude',gemini:'gemini'}[provider];let executable:string|null=null;
  const candidates=[...new Set(dirs)].map(d=>join(d,command));
  if(provider==='openai'&&home)candidates.push('/Applications/Codex.app/Contents/Resources/codex');
  for(const candidate of candidates)try{await access(candidate,constants.X_OK);if(!(await stat(candidate)).isFile())continue;executable=candidate;break;}catch{}
  const choices:ModelChoice[]=[{id:'default',label:'CLI default · use the signed-in account’s default model'}];let modelSource='CLI default';
  if(provider==='anthropic')choices.push(...['sonnet','opus','haiku'].map(id=>({id,label:id[0]!.toUpperCase()+id.slice(1)+' · Claude Code alias'})));
  if(home)try{
   const file=provider==='openai'?join(environment.CODEX_HOME??join(home,'.codex'),'models_cache.json'):provider==='anthropic'?join(home,'.claude/settings.json'):join(home,'.gemini/settings.json');
   const cached=await jsonFile(file);
   if(provider==='openai')for(const model of (Array.isArray(cached.models)?cached.models:[]).slice(0,200)){const id=model.slug??model.id;if(valid(id)&&model.visibility!=='hide'&&model.hidden!==true)choices.push({id,label:typeof model.display_name==='string'?model.display_name.slice(0,200):id});}
   else{const id=provider==='anthropic'?cached.model:cached.model?.name;if(valid(id))choices.push({id,label:id+' · saved CLI setting'});}
   modelSource='Local CLI settings/cache; account access still needs verification';
  }catch{/* Missing or malformed local caches never block connection setup. */}
  return{provider,executable,models:[...new Map(choices.map(m=>[m.id,m])).values()],modelSource};
 }));
}
export async function listAccountModels(provider:ConnectionDiscovery['provider'],key:string,transport:typeof fetch=fetch){
 if(!key||/[\r\n]/.test(key))throw Error('credential_missing');
 const headers:Record<string,string>={};let url:string;
 if(provider==='openai'){url='https://api.openai.com/v1/models';headers.authorization='Bearer '+key;}
 else if(provider==='anthropic'){url='https://api.anthropic.com/v1/models?limit=100';headers['x-api-key']=key;headers['anthropic-version']='2023-06-01';}
 else{url='https://generativelanguage.googleapis.com/v1beta/models?pageSize=100';headers['x-goog-api-key']=key;}
 const response=await transport(url,{method:'GET',headers,redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!response.ok){await response.body?.cancel();throw Error('model_list_unavailable');}
 const reader=response.body?.getReader();if(!reader)throw Error('model_list_unavailable');const chunks:Uint8Array[]=[];let bytes=0;
 try{for(;;){const chunk=await reader.read();if(chunk.done)break;bytes+=chunk.value.byteLength;if(bytes>1_000_000)throw Error('model_list_unavailable');chunks.push(chunk.value);}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 const json=JSON.parse(Buffer.concat(chunks).toString('utf8'));const entries=Array.isArray(json.data)?json.data:Array.isArray(json.models)?json.models:[];
 const models:ModelChoice[]=[];for(const entry of entries.slice(0,500)){const raw=entry.id??entry.name,id=typeof raw==='string'?raw.replace(/^models\//,''):null;if(!valid(id))continue;if(provider==='gemini'&&Array.isArray(entry.supportedGenerationMethods)&&!entry.supportedGenerationMethods.includes('generateContent'))continue;if(provider==='openai'&&!/^(gpt-|o[1-9]|chatgpt-|codex)/.test(id))continue;models.push({id,label:typeof entry.displayName==='string'?entry.displayName.slice(0,200):id});}
 return{models:[...new Map(models.map(m=>[m.id,m])).values()].slice(0,200),truncated:entries.length>200||json.has_more===true||!!json.nextPageToken};
}
