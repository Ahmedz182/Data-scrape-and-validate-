import {expect,it} from 'vitest';
import {mkdtemp,rm,readFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStorage} from '../../../packages/storage/src/index.js';
import {createWorkspaceService} from './workspace-service.js';
import {openChosenStorage,readChoice} from './database-choice.js';

it('copies local data to an empty cloud database, saves the choice privately and opens it on the next start',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'scraper-db-choice-'));
 const local=openStorage(join(dir,'settings.sqlite'));
 const status={active:'local' as const,chosen:'local' as const,host:null,fromEnvironment:false,error:null,configPath:join(dir,'database.json')};
 const service=createWorkspaceService({storage:local,database:status,environment:{PATH:''}});
 const cloudUrl='pglite:'+join(dir,'cloud');
 try{
  const p=local.saveCatalogRecord({kind:'provider',fields:{name:'Shared camp',website_url:'https://example.com'},expectedVersion:null});
  const call=(path:string,method:string,body?:unknown)=>service.handle(path,method,new URLSearchParams(),body);
  expect((await call('/api/workspace/database/status','GET'))?.data).toMatchObject({active:'local',chosen:'local',canChange:true,restartNeeded:false});
  expect((await call('/api/workspace/database/test','POST',{url:cloudUrl}))?.data).toMatchObject({ok:true,state:'empty'});
  await expect(call('/api/workspace/database/use','POST',{kind:'cloud',url:cloudUrl,copy:true})).rejects.toThrow();// needs consent
  const used=await call('/api/workspace/database/use','POST',{kind:'cloud',url:cloudUrl,copy:true,consent:true});
  expect(used?.data).toMatchObject({chosen:'cloud',restartNeeded:true});
  expect((used?.data as {copied:{rows:number}}).copied.rows).toBeGreaterThan(0);
  expect((await call('/api/workspace/database/status','GET'))?.data).toMatchObject({active:'local',chosen:'cloud',restartNeeded:true});
  // The connection string is stored only in the private choice file.
  expect(((await stat(status.configPath)).mode&0o777).toString(8)).toBe('600');
  expect(JSON.parse(await readFile(status.configPath,'utf8'))).toEqual({kind:'cloud',url:cloudUrl});
  // Copying again into a database that now has data is refused.
  expect((await call('/api/workspace/database/test','POST',{url:cloudUrl}))?.data).toMatchObject({state:'scraper',records:1});
  await expect(call('/api/workspace/database/use','POST',{kind:'cloud',url:cloudUrl,copy:true,consent:true})).rejects.toThrow('already has Scraper data');
  await service.close();local.close();
  // Next start: the cloud database opens and holds the copied records.
  const next=openChosenStorage(dir,{});
  try{expect(next.status).toMatchObject({active:'cloud',error:null});expect(next.storage.dialect).toBe('postgres');expect(next.storage.listCatalogRecords(p.id)).toHaveLength(1);}
  finally{next.storage.close();}
  // SCRAPER_DATABASE_URL wins over the saved choice; a bad cloud address falls back to local with a reason.
  expect(readChoice(status.configPath,{SCRAPER_DATABASE_URL:'postgres://u:p@db.example.com/app'})).toMatchObject({choice:{kind:'cloud'},fromEnvironment:true});
  const fallback=openChosenStorage(dir,{SCRAPER_DATABASE_URL:'postgres://u:p@127.0.0.1:1/none'});
  try{expect(fallback.status.active).toBe('local');expect(fallback.status.error).toContain('Could not open the cloud database');expect(fallback.storage.dialect).toBe('sqlite');}
  finally{fallback.storage.close();}
 }finally{await rm(dir,{recursive:true,force:true});}
},120000);
