import {expect,it,vi} from 'vitest';
import {buildAutomaticCatalog,type CatalogCapture} from './catalog-autoplan.js';
import {workspaceFixture} from './workspace-fixture.js';
const capture=(graph:unknown):CatalogCapture=>({pageVersionId:'page',sourceUrl:'https://example.com/',snapshotHash:'a'.repeat(64),observedAt:1,html:'<script type="application/ld+json">'+JSON.stringify({'@graph':graph})+'</script>'});
const graph=[{'@type':'Place','@id':'https://example.com/#venue',name:'Venue'},{'@type':'Course','@id':'https://example.com/#camp',name:'Sports camp',location:{'@id':'https://example.com/#venue'}},{'@type':'Event','@id':'https://example.com/#old',name:'Past tryout',isPartOf:{'@id':'https://example.com/#camp'},startDate:'2026-12-12',endDate:'2026-12-12T16:00:00-05:00'}];
it('does not propose past sessions or past-only offerings, and keeps sessions ending today and blocks unconfirmed past starts',()=>{
 const old=buildAutomaticCatalog([capture(graph)],'2026-12-15');expect(old.expiredSessionsSkipped).toBe(1);expect(old.expiredOfferingsSkipped).toBe(1);expect(old.proposals.map(p=>p.kind)).toEqual(['location']);
 const current=buildAutomaticCatalog([capture([...graph,{'@type':'Event',name:'Today',isPartOf:{'@id':'https://example.com/#camp'},startDate:'2026-12-14',endDate:'2026-12-15'},{'@type':'Event',name:'Unknown end',isPartOf:{'@id':'https://example.com/#camp'},startDate:'2026-01-01'}])],'2026-12-15');
 expect(current.expiredSessionsSkipped).toBe(2);expect(current.expiredOfferingsSkipped).toBe(0);expect(current.proposals.filter(p=>p.kind==='session').map(p=>p.fields.name)).toEqual(['Today']);
});
it('marks saved sessions and past-only offerings expired without editing history, filters exports and makes daily quality reports stale',async()=>{
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(2026,11,15,12));
 const env=await workspaceFixture();try{
 const p=env.db.saveCatalogRecord({kind:'provider',fields:{name:'Camp',website_url:'https://example.com'},expectedVersion:null});
 const l=env.db.saveCatalogRecord({kind:'location',providerId:p.id,fields:{name:'Venue'},expectedVersion:null});
 const o=env.db.saveCatalogRecord({kind:'offering',providerId:p.id,locationId:l.id,fields:{name:'Current program',activity:'sports'},expectedVersion:null});
 const pastOnly=env.db.saveCatalogRecord({kind:'offering',providerId:p.id,locationId:l.id,fields:{name:'Past program',activity:'sports'},expectedVersion:null});
 const session=(offeringId:string,name:string,end_date:string)=>env.db.saveCatalogRecord({kind:'session',providerId:p.id,locationId:l.id,offeringId,fields:{name,start_date:end_date,end_date},expectedVersion:null});
 vi.setSystemTime(new Date(2026,11,11,12));
 const old=session(o.id,'Past tryout','2026-12-12'),today=session(o.id,'Today','2026-12-15');session(pastOnly.id,'Past-only tryout','2026-12-12');
 vi.setSystemTime(new Date(2026,11,15,12));
 const before=env.db.catalogHistory(old.id);const rows=env.db.listCatalogRecords(p.id);expect(rows.find(r=>r.id===old.id)).toMatchObject({expired:true,expiryDate:'2026-12-12',version:1,onHold:true,discarded:false});expect(rows.find(r=>r.id===today.id)?.expired).toBe(false);expect(rows.find(r=>r.id===o.id)?.expired).toBe(false);expect(rows.find(r=>r.id===pastOnly.id)?.expired).toBe(true);expect(env.db.catalogHistory(old.id)).toEqual(before);
 const exported=JSON.parse((await env.call('export?providerId='+p.id+'&kind=catalog')).data.json);expect(exported.provider.locations[0].offerings).toHaveLength(1);expect(exported.provider.locations[0].offerings[0].sessions.map((s:any)=>s.id)).toEqual([today.id]);
 const all=JSON.parse((await env.call('export?providerId='+p.id+'&kind=catalog&includeExpired=true')).data.json);expect(all.provider.locations[0].offerings).toHaveLength(2);expect(all.provider.locations[0].offerings.flatMap((o:any)=>o.sessions).find((s:any)=>s.id===old.id)._system.expired).toBe(true);
 expect(()=>env.db.createDiscoveredRecord({providerId:p.id,kind:'session',candidateKey:'a'.repeat(64),identityUri:null,locationId:l.id,offeringId:o.id,fields:{name:'Old discovered',end_date:'2026-12-12'},reason:'Test'})).toThrow('session_expired');
 const report=(await env.call('catalog/extract','POST',{providerId:p.id,consent:true})).data;expect(report.asOfDate).toBe('2026-12-15');expect((await env.call('catalog/quality/latest?providerId='+p.id)).data.stale).toBe(false);
 vi.setSystemTime(new Date(2026,11,16,12));expect((await env.call('catalog/quality/latest?providerId='+p.id)).data.stale).toBe(true);expect(env.db.listCatalogRecords(p.id).find(r=>r.id===today.id)?.expired).toBe(true);expect(env.db.catalogHistory(old.id)).toEqual(before);
 }finally{await env.close();vi.useRealTimers();}
});
it('excludes directly dated past camps, old season labels and their child rows',()=>{
 for (const extra of [{endDate:'2026-12-14'},{name:'Summer Camp 2025'},{startDate:'2026-08-10'}]){
  const result=buildAutomaticCatalog([capture([graph[0],{...graph[1],...extra}])],'2026-12-15');
  expect(result.expiredOfferingsSkipped).toBe(1);
  expect(result.proposals.map(p=>p.kind)).toEqual(['location']);
 }
 const mixed=buildAutomaticCatalog([capture([graph[0],{...graph[1],name:'Winter Camp 2026-27',startDate:'2026-12-12',endDate:'2027-01-10'}])],'2026-12-15');
 expect(mixed.proposals.map(p=>p.kind)).toEqual(['location','offering']);
});
it('blocks past manual drafts and linked past-only discovery before writing',async()=>{
 const env=await workspaceFixture();
 try{
  const p=env.db.saveCatalogRecord({kind:'provider',fields:{name:'Camp',website_url:'https://example.com'},expectedVersion:null});
  const l=env.db.saveCatalogRecord({kind:'location',providerId:p.id,fields:{name:'Venue'},expectedVersion:null});
  const input={kind:'offering',providerId:p.id,locationId:l.id,fields:{name:'Summer Camp 2001',activity:'camps'},expectedVersion:null};
  expect(()=>env.db.saveCatalogRecord(input)).toThrow('offering_expired');
  const o=env.db.saveCatalogRecord({...input,fields:{name:'Current',activity:'camps'}});
  const session={...input,kind:'session',offeringId:o.id,fields:{name:'Week',end_date:'2001-12-01'}};
  expect(()=>env.db.saveCatalogRecord(session)).toThrow('session_expired');
  expect(()=>env.db.saveCatalogRecord({...session,fields:{name:'Week',start_date:'2001-12-01'}})).toThrow('past_start_unconfirmed');
  const source=await env.call('sources','POST',{providerId:p.id,url:'https://example.com/',html:capture([graph[0],graph[1],{...graph[2],startDate:'2001-01-01',endDate:'2001-01-02'}]).html});
  const scan=await env.call('discovery/scan','POST',{providerId:p.id,pageIds:[source.data.id]});
  const candidate=scan.data.candidates.find((c:{kind:string})=>c.kind==='offering');
  const result=await env.call('discovery/create','POST',{providerId:p.id,scanHash:scan.data.scanHash,candidateKey:candidate.key,locationId:l.id,activity:'camps',reason:'Review'});
  expect(result.status).toBe(400);expect(result.data.error).toBe('offering_expired');
  expect(env.db.listCatalogRecords(p.id)).toHaveLength(3);
 }finally{await env.close();}
});
