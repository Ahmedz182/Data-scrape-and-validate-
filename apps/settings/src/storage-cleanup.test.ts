import {expect,it} from 'vitest';
import {mkdtemp,rm,writeFile,utimes,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openStorage,openSnapshots} from '../../../packages/storage/src/index.js';
import {createConfigurationSnapshot} from '../../../packages/configuration/src/index.js';
import {createWorkspaceService} from './workspace-service.js';

async function setup(){
 const dir=await mkdtemp(join(tmpdir(),'scraper-cleanup-')),db=openStorage(join(dir,'db.sqlite')),snapshots=openSnapshots(join(dir,'sources'));
 const service=createWorkspaceService({storage:db,snapshots,environment:{PATH:''}});
 const p=db.saveCatalogRecord({kind:'provider',fields:{name:'Cleanup test',website_url:'https://example.com'},expectedVersion:null});
 let t=Date.now()-86_400_000;
 const config=db.saveConfiguration(createConfigurationSnapshot({test:'cleanup'}));
 const save=async(id:string,url:string,html:string)=>{const hash=await snapshots.save(Buffer.from(html));t+=1000;const run='run-'+id;db.createRun({id:run,providerId:p.id,configurationHash:config});db.enqueueJob({id,runId:run,providerId:p.id,url,maxAttempts:1,now:t});const lease=db.claimJob(t,10000,run)!;expect(db.publishPage(id,String(lease.lease_token),t,{finalUrl:url,hash,etag:null,lastModified:null})).toBe(true);return hash;};
 const age=async(name:string)=>{const old=new Date(Date.now()-7_200_000);await utimes(join(dir,'sources',name),old,old);};
 return {dir,db,snapshots,service,p,save,age,close:async()=>{await service.close();db.close();await rm(dir,{recursive:true,force:true});}};
}

it('frees older copies, unused and temporary files but keeps the newest copy and anything a record refers to',async()=>{
 const env=await setup();try{
 const old1=await env.save('a1','https://example.com/a','<h1>A first</h1>'+'x'.repeat(5000));
 const new1=await env.save('a2','https://example.com/a','<h1>A second</h1>');
 const keptOld=await env.save('b1','https://example.com/b','<h1>B first</h1>');
 const newB=await env.save('b2','https://example.com/b','<h1>B second</h1>');
 // The first copy of page b was uploaded by hand, so it must stay.
 env.db.markManualSource('b1');
 const orphan=await env.snapshots.save(Buffer.from('nobody uses this'));await env.age(orphan);
 const fresh=await env.snapshots.save(Buffer.from('saved a moment ago'));
 const temp='.'+'0'.repeat(8)+'-0000-0000-0000-'+'0'.repeat(12);await writeFile(join(env.dir,'sources',temp),'partial');await env.age(temp);

 const plan=await env.service.handle('/api/workspace/storage','GET',new URLSearchParams(),undefined);
 expect(plan?.data).toMatchObject({olderCopies:{count:1,pages:1},unused:{count:1},temporary:{count:1},total:{count:3}});
 expect((await readdir(join(env.dir,'sources'))).length).toBe(7);// planning deletes nothing

 await expect(env.service.handle('/api/workspace/storage/clean','POST',new URLSearchParams(),{})).rejects.toThrow();// needs consent
 const done=await env.service.handle('/api/workspace/storage/clean','POST',new URLSearchParams(),{consent:true});
 expect(done?.data).toMatchObject({removed:3,pagesMarked:1});
 const left=new Set(await readdir(join(env.dir,'sources')));
 for(const kept of [new1,keptOld,newB,fresh])expect(left.has(kept)).toBe(true);
 for(const gone of [old1,orphan,temp])expect(left.has(gone)).toBe(false);
 // Every saved page that is still listed can be read; nothing in the database was deleted.
 const pages=env.db.listPages(env.p.id,Infinity);expect(pages.map(p=>p.id).sort()).toEqual(['a2','b1','b2']);
 for(const page of pages)await expect(env.snapshots.read(String(page.hash))).resolves.toBeTruthy();
 expect(env.db.listPageFiles()).toHaveLength(4);
 const again=await env.service.handle('/api/workspace/storage','GET',new URLSearchParams(),undefined);
 expect(again?.data).toMatchObject({total:{count:0}});
 }finally{await env.close();}
});

it('downloads the whole database as one shareable SQLite file without Google coordinates',async()=>{
 const env=await setup();try{
 await env.save('a1','https://example.com/a','<h1>A</h1>');
 const result=await env.service.handle('/api/workspace/database','GET',new URLSearchParams(),undefined) as {status:number;data:Buffer;contentType:string;fileName:string};
 expect(result.status).toBe(200);expect(result.contentType).toBe('application/vnd.sqlite3');expect(result.fileName).toMatch(/^scraper-database-\d{4}-\d{2}-\d{2}\.sqlite$/);
 expect(result.data.subarray(0,15).toString()).toBe('SQLite format 3');
 const file=join(env.dir,'copy.sqlite');await writeFile(file,result.data);
 const copy=new DatabaseSync(file);try{
  expect(copy.prepare('SELECT COUNT(*) AS n FROM catalog_records').get()?.n).toBe(1);
  expect(copy.prepare('SELECT COUNT(*) AS n FROM page_observations').get()?.n).toBe(1);
  expect(copy.prepare('SELECT COUNT(*) AS n FROM google_place_cache').get()?.n).toBe(0);
 }finally{copy.close();}
 }finally{await env.close();}
});
