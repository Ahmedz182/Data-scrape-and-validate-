import {expect,it} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStorage} from './index.js';
import {createConfigurationSnapshot} from '../../configuration/src/index.js';
function seed(db:ReturnType<typeof openStorage>,id='run',created=100){
 if(!db.getProvider('p'))db.addProvider({id:'p',name:'Timing test',website:'https://example.com'});
 const hash=db.saveConfiguration(createConfigurationSnapshot({timingTest:true}));db.createRun({id,providerId:'p',configurationHash:hash});db.registerWorkspaceRun(id,created);
}
it('records start/end times and active duration across pauses and repeated running updates',()=>{
 const db=openStorage(':memory:');try{
 seed(db);db.setWorkspaceRunState('run','running',1000);db.setWorkspaceRunState('run','running',1500);
 expect(db.listWorkspaceRuns('p',1750)[0]).toMatchObject({createdAt:100,startedAt:1000,finishedAt:null,elapsedMs:750,timingStatus:'recorded'});
 db.setWorkspaceRunState('run','paused',2000);expect(db.listWorkspaceRuns('p',50000)[0]?.elapsedMs).toBe(1000);
 db.setWorkspaceRunState('run','running',52000);db.setWorkspaceRunState('run','failed',54000);
 expect(db.listWorkspaceRuns('p',99999)[0]).toMatchObject({startedAt:1000,finishedAt:54000,elapsedMs:3000,state:'failed'});
 db.setWorkspaceRunState('run','failed',99999);expect(db.listWorkspaceRuns('p',100000)[0]?.finishedAt).toBe(54000);
 }finally{db.close();}
});
it('keeps only known active time after interruption and records cancellation without inventing a start',()=>{
 const db=openStorage(':memory:');try{
 seed(db);db.setWorkspaceRunState('run','running',1000);db.setWorkspaceRunState('run','paused',3000);db.setWorkspaceRunState('run','running',4000);db.recoverWorkspaceRuns();
 expect(db.listWorkspaceRuns('p',86400000)[0]).toMatchObject({state:'paused',elapsedMs:2000,finishedAt:null,timingStatus:'interrupted'});
 seed(db,'cancelled',1000);db.setWorkspaceRunState('cancelled','cancelled',5000);expect(db.listWorkspaceRuns('p',7000).find(r=>r.id==='cancelled')).toMatchObject({startedAt:null,finishedAt:5000,elapsedMs:0});
 }finally{db.close();}
});
it('migrates v17 without inventing timing or changing old failure history',()=>{
 const dir=mkdtempSync(join(tmpdir(),'scraper-run-timing-')),path=join(dir,'db.sqlite');let db=openStorage(path);
 try{
 seed(db);db.enqueueJob({id:'page',runId:'run',providerId:'p',url:'https://example.com/npssummer',maxAttempts:1,now:1000});const lease=db.claimJob(1000,10000,'run')!;db.finishJob('page',String(lease.lease_token),2000,false,0,'robots_disallowed');db.setWorkspaceRunState('run','running',1000);db.setWorkspaceRunState('run','failed',2000);db.close();
 const old=new DatabaseSync(path);old.exec('ALTER TABLE workspace_runs DROP COLUMN created_at; ALTER TABLE workspace_runs DROP COLUMN started_at; ALTER TABLE workspace_runs DROP COLUMN finished_at; ALTER TABLE workspace_runs DROP COLUMN last_started_at; ALTER TABLE workspace_runs DROP COLUMN elapsed_ms; ALTER TABLE workspace_runs DROP COLUMN timing_interrupted; PRAGMA user_version=17;');old.close();db=openStorage(path);
 expect(db.listWorkspaceRuns('p')[0]).toMatchObject({state:'failed',createdAt:null,startedAt:null,finishedAt:null,elapsedMs:null,timingStatus:'legacy'});expect(db.listCrawlJobs('run')[0]).toMatchObject({state:'failed',failureCode:'robots_disallowed'});
 seed(db,'new',10000);expect(db.listWorkspaceRuns('p').find(r=>r.id==='new')).toMatchObject({createdAt:10000,timingStatus:'recorded'});
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
