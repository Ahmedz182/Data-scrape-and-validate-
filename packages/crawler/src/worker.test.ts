import { expect,it } from 'vitest';
import { openStorage,openSnapshots } from '../../storage/src/index.js';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { processNextJob } from './worker.js';
it('publishes page history and reuses unchanged snapshots', async () => {
  const dir = await mkdtemp(join(tmpdir(),'worker-'));
  const queue = openStorage(':memory:');
  try {
    const snapshots = openSnapshots(dir);
    const url = 'https://example.com/';
    queue.addProvider({id:'p',name:'Provider',website:url});
    const policy = {allowedOrigins:[url],timeoutMs:1000,maxBytes:1000,maxRedirects:0};
    const options = {leaseMs:2000,retryDelayMs:0,now:()=>100};
    queue.enqueueJob({id:'j1',runId:'r1',providerId:'p',url,maxAttempts:1,now:100});
    expect((await processNextJob(queue,snapshots,policy,async()=>new Response('<a href="/camp">Camp</a>',{headers:{etag:'"v1"'}}),options)).state).toBe('done');
    expect(queue.latestPage('p',url)?.changed).toBe(1);
    queue.enqueueJob({id:'j2',runId:'r2',providerId:'p',url,maxAttempts:1,now:100});
    expect((await processNextJob(queue,snapshots,policy,async(_,init)=>{
      expect(new Headers(init.headers).get('if-none-match')).toBe('"v1"');
      return new Response(null,{status:304});
    },options)).state).toBe('done');
    expect(queue.latestPage('p',url)?.changed).toBe(0);
  } finally { queue.close(); await rm(dir,{recursive:true,force:true}); }
});

it('schedules discovered pages within depth and page budgets', async () => {
  const dir = await mkdtemp(join(tmpdir(),'discovery-'));
  const queue = openStorage(':memory:');
  try {
    const url = 'https://example.com/';
    queue.addProvider({id:'p',name:'Provider',website:url});
    queue.enqueueJob({id:'root',runId:'r',providerId:'p',url,maxAttempts:1,now:100});
    const policy = {allowedOrigins:[url],timeoutMs:1000,maxBytes:1000,maxRedirects:0};
    const options = {leaseMs:2000,retryDelayMs:0,now:()=>100,discovery:{maxDepth:1,maxPages:2,maxAttempts:1}};
    const transport = async () => new Response('<a href="/a">A</a><a href="/b">B</a>');
    const snapshots = openSnapshots(dir);
    expect((await processNextJob(queue,snapshots,policy,transport,options)).state).toBe('done');
    expect((await processNextJob(queue,snapshots,policy,transport,options)).state).toBe('done');
    expect((await processNextJob(queue,snapshots,policy,transport,options)).state).toBe('idle');
  } finally { queue.close(); await rm(dir,{recursive:true,force:true}); }
});

it('publishes rendered content without reusing HTTP validators', async () => {
  const dir = await mkdtemp(join(tmpdir(),'rendered-'));
  const queue = openStorage(':memory:');
  try {
    const url='https://example.com/';
    queue.addProvider({id:'p',name:'Provider',website:url});
    queue.enqueueJob({id:'root',runId:'r',providerId:'p',url,maxAttempts:1,now:100});
    const snapshots=openSnapshots(dir);
    const html='<main>Rendered camp details</main>';
    const result=await processNextJob(queue,snapshots,{allowedOrigins:[url],timeoutMs:1000,maxBytes:1000,maxRedirects:0},async()=>new Response('<div id="root"></div><script src="/app.js"></script>',{headers:{etag:'"shell"'}}),{leaseMs:3000,retryDelayMs:0,now:()=>100,browser:{timeoutMs:1000,maxBytes:1000,renderer:{render:async()=>({url,html})}}});
    expect(result.state).toBe('done');
    const page=queue.latestPage('p',url);
    expect(page?.etag).toBeNull();
    expect(page?.rendered_hash).toBe(page?.hash);
    expect(page?.raw_hash).not.toBe(page?.rendered_hash);
    expect((await snapshots.read(String(page?.raw_hash))).toString()).toContain('app.js');
    expect((await snapshots.read(String(page?.hash))).toString()).toBe(html);
  } finally { queue.close(); await rm(dir,{recursive:true,force:true}); }
});

it('rejects missing immutable run policy before fetching',async()=>{
  const queue=openStorage(':memory:');
  const url='https://example.com/';
  try {
    queue.addProvider({id:'p',name:'Provider',website:url});
    queue.enqueueJob({id:'j',runId:'r',providerId:'p',url,maxAttempts:1,now:100});
    let calls=0;
    const result=await processNextJob(queue,openSnapshots('unused'),{allowedOrigins:[url],timeoutMs:1000,maxBytes:1000,maxRedirects:0},async()=>{calls++;return new Response('test');},{leaseMs:2000,retryDelayMs:0,now:()=>100,requireRun:true});
    expect(result.state).toBe('attempt_failed');
    expect(calls).toBe(0);
  } finally {queue.close();}
});
it('does not publish an extensionless binary response as HTML evidence',async()=>{
 const queue=openStorage(':memory:');let saved=0;
 try{
  queue.addProvider({id:'p',name:'Provider',website:'https://example.com/'});
  queue.enqueueJob({id:'media',providerId:'p',runId:'r',url:'https://example.com/download',maxAttempts:1,now:100});
  const result=await processNextJob(queue,{save:async()=>{saved++;return 'unused';},read:async()=>new Uint8Array()}, {allowedOrigins:['https://example.com'],timeoutMs:1000,maxBytes:1000,maxRedirects:0},async()=>new Response(new Uint8Array([255,216,255]),{headers:{'content-type':'image/jpeg'}}),{leaseMs:2000,retryDelayMs:0,now:()=>100});
  expect(result.state).toBe('attempt_failed');expect(saved).toBe(0);expect(queue.latestPage('p','https://example.com/download')).toBeUndefined();
 }finally{queue.close();}
});
it('keeps original PDF bytes and a separate escaped, page-aware text snapshot',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'document-source-')),db=openStorage(':memory:');
 try{
  db.addProvider({id:'p',name:'Provider',website:'https://example.com'});db.enqueueJob({id:'doc',providerId:'p',runId:'r',url:'https://example.com/guide.pdf',maxAttempts:1,now:100});
  const snapshots=openSnapshots(dir),result=await processNextJob(db,snapshots,{allowedOrigins:['https://example.com'],timeoutMs:1000,maxBytes:10000,maxRedirects:0},async()=>new Response('%PDF-original-bytes',{headers:{'content-type':'application/pdf'}}),{leaseMs:10000,retryDelayMs:0,now:()=>100,documents:{policy:{runtimeIdentity:'a'.repeat(64),timeoutMs:1000},reader:{read:async()=>({pages:[{page:1,text:'Workshop <script>unsafe()</script>',method:'pdf-text',confidence:null}],warnings:[],needsReview:false})}}});
  expect(result.state).toBe('done');const page=db.latestPage('p','https://example.com/guide.pdf')!;
  expect(page.hash).not.toBe(page.raw_hash);expect((await snapshots.read(String(page.raw_hash))).toString()).toBe('%PDF-original-bytes');expect((await snapshots.read(String(page.hash))).toString()).toContain('&lt;script&gt;');expect(JSON.parse(String(page.document_json))).toMatchObject({kind:'pdf',pages:[{page:1,method:'pdf-text'}]});
 }finally{db.close();await rm(dir,{recursive:true,force:true});}
});

it('retries a blocked page once through the fallback and leaves failures unchanged without one', async () => {
  const dir = await mkdtemp(join(tmpdir(),'fallback-'));
  const queue = openStorage(':memory:');
  try {
    const snapshots = openSnapshots(dir);
    const url = 'https://example.com/';
    queue.addProvider({id:'p',name:'Provider',website:url});
    const policy = {allowedOrigins:[url],timeoutMs:1000,maxBytes:1000,maxRedirects:0};
    const options = {leaseMs:2000,retryDelayMs:0,now:()=>100};
    const challenge = '<html><head><title>Just a moment...</title></head><body></body></html>';
    const calls: string[] = [];
    const fallbackFetch = async (target: string) => { calls.push(target); return Buffer.from('<a href="/camp">Camp</a>'); };
    queue.enqueueJob({id:'j1',runId:'r1',providerId:'p',url,maxAttempts:1,now:100});
    expect((await processNextJob(queue,snapshots,policy,async()=>new Response('blocked',{status:403}),options)).state).toBe('attempt_failed');
    expect(calls).toEqual([]);
    queue.enqueueJob({id:'j2',runId:'r2',providerId:'p',url,maxAttempts:1,now:100});
    expect((await processNextJob(queue,snapshots,policy,async()=>new Response('blocked',{status:403}),{...options,fallbackFetch})).state).toBe('done');
    expect(Buffer.from(await snapshots.read(String(queue.latestPage('p',url)?.hash))).toString()).toContain('Camp');
    queue.enqueueJob({id:'j3',runId:'r3',providerId:'p',url,maxAttempts:1,now:100});
    expect((await processNextJob(queue,snapshots,policy,async()=>new Response(challenge),{...options,fallbackFetch})).state).toBe('done');
    queue.enqueueJob({id:'j4',runId:'r4',providerId:'p',url,maxAttempts:1,now:100});
    expect((await processNextJob(queue,snapshots,policy,async()=>new Response('blocked',{status:403}),{...options,fallbackFetch:async()=>null})).state).toBe('attempt_failed');
    expect(calls).toEqual([url,url]);
  } finally { queue.close(); await rm(dir,{recursive:true,force:true}); }
});
