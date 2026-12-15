import {expect,it} from 'vitest';
import {createGeocodingService} from './geocoding.js';
import {workspaceFixture} from './workspace-fixture.js';
const secret='AIza'+'x'.repeat(35),config={provider:'google_places',enabled:true,maxCallsPerRun:2};
import {googlePlaceResult} from './google-places-fixture.js';
function seed(env:Awaited<ReturnType<typeof workspaceFixture>>){const p=env.db.saveCatalogRecord({kind:'provider',fields:{name:'Google lookup camp',website_url:'https://example.com'},expectedVersion:null});const l=env.db.saveCatalogRecord({kind:'location',providerId:p.id,fields:{name:'Garden venue',kind:{kind:'PHYSICAL',address:{line1:'18 Garden Rd.',city:'Bethesda',state:'MD',zip:'20814',country:'US'}}},onHold:false,expectedVersion:null});return {p,l};}
it('uses GOOGLE_PLACES_API_KEY, fixed POST/field mask and a separate expiring cache with only the place ID in history/exports',async()=>{
 let calls=0;const env=await workspaceFixture(undefined,undefined,undefined,async(url,init)=>{calls++;expect(String(url)).toBe('https://places.googleapis.com/v1/places:searchText');expect(String(url)).not.toContain(secret);expect(init?.method).toBe('POST');expect(init?.redirect).toBe('error');expect(new Headers(init?.headers).get('X-Goog-Api-Key')).toBe(secret);expect(new Headers(init?.headers).get('X-Goog-FieldMask')).toContain('places.addressComponents');expect(JSON.parse(String(init?.body))).toMatchObject({pageSize:2,textQuery:'18 Garden Rd., Bethesda, MD, 20814, US'});return Response.json(googlePlaceResult());});
 try{
 expect((await env.call('geocoding')).data).toMatchObject({config:{provider:'google_places',enabled:false},credentialEnv:'GOOGLE_PLACES_API_KEY'});
 const {p,l}=seed(env);await env.call('geocoding','PUT',{config,expectedConfigurationHash:null,secret});
 const report=(await env.call('catalog/extract','POST',{providerId:p.id,consent:true})).data;expect(report.geocoding).toMatchObject({state:'completed',updated:1,calls:1});expect(report.quality.state).toBe('completed');
 const updated=env.db.listCatalogRecords(p.id).find(r=>r.id===l.id)!;expect(updated.onHold).toBe(false);expect(updated.fields.place_id).toBe('ChIJ_test_place');expect(updated.fields.latitude).toBeUndefined();expect(updated.fields.longitude).toBeUndefined();expect(updated.googlePlaces).toMatchObject({latitude:39.123456,longitude:-77.234567,placeId:'ChIJ_test_place',attributions:[{provider:'Example data',providerUri:'https://example.com/credits'}]});expect(updated.googlePlaces!.expiresAt-updated.googlePlaces!.checkedAt).toBe(29*86400000);
 const history=JSON.stringify(env.db.catalogHistory(l.id)),exported=(await env.call('export?providerId='+p.id+'&kind=catalog')).data.json;
 for(const text of [history,exported,JSON.stringify(report),env.db.getConfiguration(report.quality.reportHash)!.json]){expect(text).not.toContain('39.123456');expect(text).not.toContain('-77.234567');expect(text).not.toContain(secret);}
 expect(exported).toContain('ChIJ_test_place');const q=(await env.call('catalog/quality/latest?providerId='+p.id)).data;expect(q.issues.some((i:any)=>i.recordId===l.id&&i.code==='investigate_coordinates')).toBe(false);
 await env.call('catalog/extract','POST',{providerId:p.id,consent:true});expect(calls).toBe(1);
 const restarted=createGeocodingService(env.db,{GOOGLE_PLACES_API_KEY:secret},async()=>{throw Error('Cached coordinates should be reused');});expect(restarted.state()).toMatchObject({credentialReady:true,credentialSource:'environment'});expect((await restarted.run(p.id)).preserved).toBe(1);await restarted.close();
 expect(env.db.purgeGooglePlaceCache(updated.googlePlaces!.expiresAt).changes).toBe(1);expect(env.db.listCatalogRecords(p.id).find(r=>r.id===l.id)?.googlePlaces).toBeNull();expect(env.db.listCatalogRecords(p.id).find(r=>r.id===l.id)?.fields.place_id).toBe('ChIJ_test_place');expect(JSON.stringify(env.db.catalogHistory(l.id))).toBe(history);
 }finally{await env.close();}
});
it.each(['ambiguous','wrong_number','wrong_city','wrong_country','invalid_coordinates','unsafe_attribution','no_match'])('reviews Google results without accepted coordinates: %s',async kind=>{
 const env=await workspaceFixture();try{
 const {p,l}=seed(env),value=googlePlaceResult();if(kind==='ambiguous')value.places.push(value.places[0]!);if(kind==='wrong_number')value.places[0]!.addressComponents[0]!.longText=value.places[0]!.addressComponents[0]!.shortText='19';if(kind==='wrong_city')value.places[0]!.addressComponents[2]!.longText=value.places[0]!.addressComponents[2]!.shortText='Other city';if(kind==='wrong_country')value.places[0]!.addressComponents[5]!.longText=value.places[0]!.addressComponents[5]!.shortText='CA';if(kind==='invalid_coordinates')value.places[0]!.location.latitude=91;if(kind==='unsafe_attribution')value.places[0]!.attributions[0]!.providerUri='javascript:alert(1)';if(kind==='no_match')value.places=[];
 const service=createGeocodingService(env.db,{GOOGLE_PLACES_API_KEY:secret},async()=>Response.json(value));service.save({config,expectedConfigurationHash:null});expect((await service.run(p.id)).review).toBe(1);const after=env.db.listCatalogRecords(p.id).find(r=>r.id===l.id)!;expect(after.googlePlaces).toBeNull();expect(after.fields.place_id).toBeUndefined();await service.close();
 }finally{await env.close();}
});
it('keeps provider keys separate and cancels Google lookups when credentials change',async()=>{
 const env=await workspaceFixture();try{
 const {p,l}=seed(env);let started!:()=>void;const ready=new Promise<void>(resolve=>started=resolve);
 const service=createGeocodingService(env.db,{},async(_url,init)=>{started();return new Promise((_resolve,reject)=>init!.signal!.addEventListener('abort',()=>reject(Error(secret)),{once:true}));});
 let state=service.save({config:{...config,provider:'opencage'},expectedConfigurationHash:null,secret:'a'.repeat(32)});state=service.save({config,expectedConfigurationHash:state.configurationHash});expect(state.credentialReady).toBe(false);
 state=service.save({config,expectedConfigurationHash:state.configurationHash,secret});const running=service.run(p.id);await ready;service.forget({expectedConfigurationHash:state.configurationHash});const report=await running;expect(report.state).toBe('cancelled');expect(JSON.stringify(report)).not.toContain(secret);expect(env.db.listCatalogRecords(p.id).find(r=>r.id===l.id)?.version).toBe(1);
 state=service.save({config:{...config,provider:'opencage'},expectedConfigurationHash:state.configurationHash});expect(state.credentialReady).toBe(true);await service.close();
 }finally{await env.close();}
});
it('discards a cache after an operator edit and removes expired cached coordinates on read',async()=>{
 const env=await workspaceFixture();try{
 const {p,l}=seed(env);const saved=env.db.saveCatalogRecord({id:l.id,kind:l.kind,providerId:p.id,fields:{...l.fields,place_id:'ChIJ_test_place'},expectedVersion:l.version});
 const cache={recordId:l.id,recordVersion:saved.version,placeId:'ChIJ_test_place',latitude:39.123456,longitude:-77.234567,attributions:[]};env.db.saveGooglePlaceCache(cache);expect(env.db.listCatalogRecords(p.id).find(r=>r.id===l.id)?.googlePlaces).not.toBeNull();
 const edited=env.db.saveCatalogRecord({id:l.id,kind:l.kind,providerId:p.id,fields:{...saved.fields,notes:'Operator changed address context'},expectedVersion:saved.version});expect(env.db.listCatalogRecords(p.id).find(r=>r.id===l.id)?.googlePlaces).toBeNull();expect(()=>env.db.saveGooglePlaceCache(cache)).toThrow('refresh');
 env.db.saveGooglePlaceCache({...cache,recordVersion:edited.version},Date.now()-30*86400000);expect(env.db.listCatalogRecords(p.id).find(r=>r.id===l.id)?.googlePlaces).toBeNull();
 }finally{await env.close();}
});
