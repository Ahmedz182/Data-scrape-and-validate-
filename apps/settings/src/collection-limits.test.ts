import {expect,it} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStorage,openSnapshots} from '../../../packages/storage/src/index.js';
import {createConfigurationSnapshot} from '../../../packages/configuration/src/index.js';
import {createWorkspaceService} from './workspace-service.js';
import {workspaceFixture} from './workspace-fixture.js';
it('defaults to 500 pages, accepts 1000 and rejects a larger unbounded crawl',async()=>{
 const env=await workspaceFixture();try{
 const collected=await env.call('collect','POST',{url:'https://example.com/',maxDepth:0,consent:true});expect(collected.status).toBe(202);const root=env.db.listWorkspaceRuns(collected.data.providerId).find(r=>env.db.getCollection(r.id))!;expect(env.db.getCollection(root.id)?.maxPages).toBe(500);
 for(let n=0;n<100;n++){if(env.db.getWorkspaceRunState(root.id)!=='running')break;await new Promise(r=>setTimeout(r,10));}
 const accepted=await env.call('runs','POST',{providerId:collected.data.providerId,seedUrl:'https://example.com/next',maxPages:1000,maxDepth:1,consent:true});expect(accepted.status).toBe(201);const policy=JSON.parse(String(env.db.getRun(accepted.data.id)!.json));expect(policy.discovery.maxPages).toBe(1000);
 expect((await env.call('runs','POST',{providerId:collected.data.providerId,seedUrl:'https://example.com/next',maxPages:1001,maxDepth:1,consent:true})).status).toBe(400);
 }finally{await env.close();}
});
it('keeps more than 500 saved pages and jobs visible and reads them during automatic extraction',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'scraper-source-capacity-')),db=openStorage(':memory:'),snapshots=openSnapshots(join(dir,'sources'));
 const service=createWorkspaceService({storage:db,snapshots,environment:{PATH:''}});
 try{
 const p=db.saveCatalogRecord({kind:'provider',fields:{name:'Saved pages test',website_url:'https://example.com'},expectedVersion:null});const hash=db.saveConfiguration(createConfigurationSnapshot({test:'source-capacity'}));db.createRun({id:'saved-source-run',providerId:p.id,configurationHash:hash});const body=await snapshots.save(Buffer.from('<html><body><h1>Saved summer page</h1></body></html>'));
 const now=Date.now();for(let n=0;n<520;n++){const id='source-'+n,url='https://example.com/page/'+n;db.enqueueJob({id,runId:'saved-source-run',providerId:p.id,url,maxAttempts:1,now:now+n});const lease=db.claimJob(now+n,10000,'saved-source-run')!;expect(db.publishPage(id,String(lease.lease_token),now+n,{finalUrl:url,hash:body,etag:null,lastModified:null})).toBe(true);}
 expect(db.listCrawlJobs('saved-source-run')).toHaveLength(520);expect(db.listPages(p.id)).toHaveLength(520);
 const result=await service.handle('/api/workspace/catalog/extract','POST',new URLSearchParams(),{providerId:p.id,consent:true});expect(result?.status).toBe(201);expect(result?.data).toMatchObject({sourcesRead:520,reasonCode:'mapping_required',stage:'complete',quality:{state:'completed'}});expect(JSON.stringify(result?.data)).not.toContain('Source limit reached');
 }finally{await service.close();db.close();await rm(dir,{recursive:true,force:true});}
},30000);
