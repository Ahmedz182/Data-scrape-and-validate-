import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';import {tmpdir} from 'node:os';
import {expect,it} from 'vitest';
import {discoverConnections,listAccountModels} from './connection-discovery.js';
it('detects user-installed CLIs and bounded local model choices without invoking them',async()=>{
 const home=await mkdtemp(join(tmpdir(),'connection-discovery-'));try{
 await mkdir(join(home,'.local/bin'),{recursive:true});await writeFile(join(home,'.local/bin/codex'),'#!/bin/sh\nexit 99\n',{mode:0o700});await mkdir(join(home,'.codex'));
 await writeFile(join(home,'.codex/models_cache.json'),JSON.stringify({models:[{slug:'cached-codex-model',display_name:'Cached model'},{slug:'hidden-model',visibility:'hide'}]}));
 const result=(await discoverConnections({HOME:home,PATH:''})).find(x=>x.provider==='openai')!;
 expect(result.executable).toBe(join(home,'.local/bin/codex'));expect(result.models.map(m=>m.id)).toEqual(['default','cached-codex-model']);
 }finally{await rm(home,{recursive:true,force:true});}
});
it('lists account models only through a bounded GET to the fixed provider endpoint',async()=>{
 let requests=0;
 const result=await listAccountModels('openai','private-key',async(url,init)=>{requests++;expect(String(url)).toBe('https://api.openai.com/v1/models');expect(init?.method).toBe('GET');expect(init?.redirect).toBe('error');return Response.json({data:[{id:'gpt-fixture'},{id:'whisper-fixture'},{id:'unsafe/model'}]});});
 expect(requests).toBe(1);expect(result.models).toEqual([{id:'gpt-fixture',label:'gpt-fixture'}]);expect(JSON.stringify(result)).not.toContain('private-key');
});
it('does not send credentials with newlines or accept over-budget model responses',async()=>{
 await expect(listAccountModels('anthropic','key\nvalue',async()=>{throw Error('Must not call');})).rejects.toThrow('credential_missing');
 await expect(listAccountModels('gemini','key',async()=>new Response('x'.repeat(1_000_001)))).rejects.toThrow('model_list_unavailable');
});
