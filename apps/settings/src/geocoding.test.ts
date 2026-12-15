import {expect,it} from 'vitest';
import {createGeocodingService} from './geocoding.js';
import {workspaceFixture} from './workspace-fixture.js';
const secret='a'.repeat(32);
const config={provider:'opencage',enabled:true,maxCallsPerRun:2};
const result=()=>({status:{code:200},total_results:1,results:[{geometry:{lat:39.1,lng:-77.2},confidence:10,formatted:'18 Garden Road, Bethesda, MD 20814, USA',components:{_type:'building',house_number:'18',road:'Garden Road',city:'Bethesda',state:'Maryland',state_code:'MD',postcode:'20814',country:'United States',country_code:'us'}}]});
function records(env:Awaited<ReturnType<typeof workspaceFixture>>){
 const p=env.db.saveCatalogRecord({kind:'provider',fields:{name:'Camp',website_url:'https://camp.example'},expectedVersion:null});
 const l=env.db.saveCatalogRecord({kind:'location',providerId:p.id,fields:{name:'Garden venue',kind:{kind:'PHYSICAL',address:{line1:'18 Garden Rd.',city:'Bethesda',state:'MD',zip:'20814',country:'us'}}},onHold:false,expectedVersion:null});return {p,l};
}
it('keeps configuration local, rejects stale edits and never persists or returns the key',async()=>{
 const env=await workspaceFixture();try{
 expect((await env.call('geocoding')).data).toMatchObject({config:{enabled:false},credentialReady:false,configurationHash:null});
 const unauth=await fetch(env.address.origin+'/api/workspace/geocoding');expect(unauth.status).toBe(401);
 const cross=await fetch(env.address.origin+'/api/workspace/geocoding',{method:'PUT',headers:{cookie:env.cookie,origin:'https://elsewhere.example','content-type':'application/json'},body:JSON.stringify({})});expect(cross.status).toBe(403);
 const saved=await env.call('geocoding','PUT',{config,expectedConfigurationHash:null,secret});expect(saved.status).toBe(200);expect(JSON.stringify(saved.data)).not.toContain(secret);expect(saved.data.credentialReady).toBe(true);
 expect(env.db.getConfiguration(saved.data.configurationHash)?.json).not.toContain(secret);
 const conflict=await env.call('geocoding','PUT',{config:{...config,enabled:false},expectedConfigurationHash:null});expect(conflict.status).toBe(409);
 const restarted=createGeocodingService(env.db,{});expect(restarted.state()).toMatchObject({config,credentialReady:false});
 const forgotten=await env.call('geocoding/forget','POST',{expectedConfigurationHash:saved.data.configurationHash});expect(forgotten.data.credentialReady).toBe(false);
 expect((await env.call('geocoding','PUT',{config:{...config,maxCallsPerRun:101},expectedConfigurationHash:saved.data.configurationHash})).status).toBe(400);
 expect((await env.call('geocoding','PUT',{config,expectedConfigurationHash:saved.data.configurationHash,secret:'bad\nkey'})).status).toBe(400);
 }finally{await env.close();}
});
it('fills coordinates before automatic quality, preserves flags and source evidence, and avoids repeat charges',async()=>{
 let calls=0;const env=await workspaceFixture(undefined,undefined,undefined,async(url,init)=>{
  calls++;const u=new URL(String(url));expect(u.origin+u.pathname).toBe('https://api.opencagedata.com/geocode/v1/json');expect(u.searchParams.get('key')).toBe(secret);expect(u.searchParams.get('limit')).toBe('2');expect(u.searchParams.get('no_record')).toBe('1');expect(init?.redirect).toBe('error');expect(init?.signal).toBeDefined();return Response.json(result());
 });try{
 const {p,l}=records(env);await env.call('geocoding','PUT',{config,expectedConfigurationHash:null,secret});
 const report=(await env.call('catalog/extract','POST',{providerId:p.id,consent:true})).data;
 expect(report.geocoding).toMatchObject({state:'completed',calls:1,updated:1});expect(report.quality.state).toBe('completed');
 const updated=env.db.listCatalogRecords(p.id).find(r=>r.id===l.id)!;expect(updated.onHold).toBe(false);expect(updated.fields).toMatchObject({latitude:39.1,longitude:-77.2,geocode_precision:'building',raw_extraction:{geocoding:{provider:'opencage',status:'matched',attributionUrl:'https://opencagedata.com/credits'}}});expect(updated.fields.place_id).toBeUndefined();
 const quality=(await env.call('catalog/quality/latest?providerId='+p.id)).data;expect(quality.stale).toBe(false);expect(quality.recordVersions).toContainEqual({id:l.id,version:2});expect(quality.issues.some((i:any)=>i.code==='investigate_coordinates')).toBe(false);
 await env.call('catalog/extract','POST',{providerId:p.id,consent:true});expect(calls).toBe(1);expect(env.db.listCatalogRecords(p.id).find(r=>r.id===l.id)?.version).toBe(2);expect(JSON.stringify(report)).not.toContain(secret);
 }finally{await env.close();}
});
it.each(['ambiguous','wrong_address','city_only','invalid_coordinates','no_match','large_response','provider_error'])('keeps uncertain or failed geocoding out of coordinates: %s',async kind=>{
 const env=await workspaceFixture();try{
 const {p,l}=records(env);const value=result();
 if(kind==='ambiguous'){value.total_results=2;value.results.push(value.results[0]!);}
 if(kind==='wrong_address')value.results[0]!.components.house_number='19';
 if(kind==='city_only')value.results[0]!.components._type='city';
 if(kind==='invalid_coordinates')value.results[0]!.geometry.lat=91;
 if(kind==='no_match'){value.total_results=0;value.results=[];}
 const service=createGeocodingService(env.db,{},async()=>kind==='provider_error'?new Response(secret,{status:402}):kind==='large_response'?new Response(' '.repeat(256001)):Response.json(value));
 service.save({config,expectedConfigurationHash:null,secret});const report=await service.run(p.id);
 const after=env.db.listCatalogRecords(p.id).find(r=>r.id===l.id)!;expect(after.fields.latitude).toBeUndefined();expect(after.fields.longitude).toBeUndefined();expect(after.onHold).toBe(false);expect(JSON.stringify(report)).not.toContain(secret);expect(report.state).toBe(['large_response','provider_error'].includes(kind)?'unavailable':'completed');
 if(!['large_response','provider_error'].includes(kind))expect(report.review).toBe(1);
 }finally{await env.close();}
});
it('respects disabled configuration, missing credentials, published coordinates and mobile venues',async()=>{
 const env=await workspaceFixture();try{
 const {p,l}=records(env);let calls=0;const service=createGeocodingService(env.db,{},async()=>{calls++;throw Error(secret);});
 expect((await service.run(p.id)).state).toBe('disabled');let saved=service.save({config,expectedConfigurationHash:null});expect((await service.run(p.id)).state).toBe('credential_missing');
 env.db.saveCatalogRecord({id:l.id,kind:'location',providerId:p.id,fields:{...l.fields,kind:{...(l.fields.kind as object),coordinates:{latitude:0,longitude:0}}},expectedVersion:l.version});
 env.db.saveCatalogRecord({kind:'location',providerId:p.id,fields:{name:'Mobile venue',kind:{kind:'MOBILE'}},expectedVersion:null});
 service.save({config,expectedConfigurationHash:saved.configurationHash,secret});const report=await service.run(p.id);expect(report.updated).toBe(1);expect(calls).toBe(0);expect(env.db.listCatalogRecords(p.id).find(r=>r.id===l.id)?.fields).toMatchObject({latitude:0,longitude:0,geocode_precision:'published'});
 }finally{await env.close();}
});
it('preserves operator edits made during an in-flight lookup and stops after credential changes',async()=>{
 const env=await workspaceFixture();try{
 const {p,l}=records(env);const service=createGeocodingService(env.db,{},async()=>{
 env.db.saveCatalogRecord({id:l.id,kind:'location',providerId:p.id,fields:{...l.fields,latitude:40,longitude:-75},onHold:false,expectedVersion:l.version});return Response.json(result());});
 service.save({config,expectedConfigurationHash:null,secret});const report=await service.run(p.id);expect(report.preserved).toBe(1);expect(env.db.listCatalogRecords(p.id).find(r=>r.id===l.id)?.fields.latitude).toBe(40);
 const l2=env.db.saveCatalogRecord({kind:'location',providerId:p.id,fields:{...l.fields,name:'Second'},expectedVersion:null});let started!:()=>void;const ready=new Promise<void>(r=>started=r);
 const cancellable=createGeocodingService(env.db,{},async(_url,init)=>{started();return new Promise((_resolve,reject)=>init!.signal!.addEventListener('abort',()=>reject(Error(secret)),{once:true}));});
 const state=cancellable.state();cancellable.save({config,expectedConfigurationHash:state.configurationHash,secret});const running=cancellable.run(p.id);await ready;cancellable.forget({expectedConfigurationHash:cancellable.state().configurationHash});expect((await running).state).toBe('cancelled');expect(env.db.listCatalogRecords(p.id).find(r=>r.id===l2.id)?.version).toBe(1);
 }finally{await env.close();}
});
it('caps requests, paces them and still finishes quality when the service fails',async()=>{
 const times:number[]=[];const env=await workspaceFixture(undefined,undefined,undefined,async()=>{times.push(Date.now());return new Response('private provider diagnostics',{status:429});});try{
 const {p,l}=records(env);const service=createGeocodingService(env.db,{},async()=>{times.push(Date.now());return Response.json({status:{code:200},total_results:0,results:[]});});
 for(let n=0;n<2;n++)env.db.saveCatalogRecord({kind:'location',providerId:p.id,fields:{name:'Venue '+n,kind:{kind:'PHYSICAL',address:{line1:(19+n)+' Garden Road',city:'Bethesda',state:'MD',zip:'20814'}}},expectedVersion:null});
 service.save({config,expectedConfigurationHash:null,secret});const limited=await service.run(p.id);expect(limited.state).toBe('limited');expect(limited.calls).toBe(2);expect(times[1]!-times[0]!).toBeGreaterThanOrEqual(1000);
 const report=(await env.call('catalog/extract','POST',{providerId:p.id,consent:true})).data;expect(report.geocoding.state).toBe('credential_missing');
 await env.call('geocoding','PUT',{config,expectedConfigurationHash:service.state().configurationHash,secret});const failed=(await env.call('catalog/extract','POST',{providerId:p.id,consent:true})).data;expect(failed.geocoding.state).toBe('unavailable');expect(failed.quality.state).toBe('completed');expect(env.db.listCatalogRecords(p.id).find(r=>r.id===l.id)?.fields.latitude).toBeUndefined();
 }finally{await env.close();}
});
