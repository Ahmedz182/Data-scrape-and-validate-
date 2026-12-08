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
