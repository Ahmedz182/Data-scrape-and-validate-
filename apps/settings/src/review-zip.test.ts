import {createHash} from 'node:crypto';
import {unzipSync} from 'fflate';
import {expect,it} from 'vitest';
import {workspaceFixture} from './workspace-fixture.js';

it('downloads a scoped, checksummed review archive with safe text, CSV and HTML',async()=>{
  const env=await workspaceFixture(async url=>url.endsWith('robots.txt')?new Response('User-agent: *\nAllow: /'):
    new Response('<html><body>Public page<input value="private-input"><script>private-script</script></body></html>',{headers:{'content-type':'text/html'}}));
  try{
    const {providerId}=(await env.call('collect','POST',{name:'<img src=x>',url:'cedar.example',consent:true})).data;
    await expect.poll(()=>env.db.latestCatalogExtraction(providerId)?.quality.state,{timeout:6000}).toBe('completed');
    const loc=env.db.saveCatalogRecord({kind:'location',providerId,fields:{name:'Cedar'},expectedVersion:null});
    const off=env.db.saveCatalogRecord({kind:'offering',providerId,locationId:loc.id,fields:{name:'=danger',activity:'camps'},expectedVersion:null});
    env.db.saveCatalogRecord({kind:'session',providerId,locationId:loc.id,offeringId:off.id,
      fields:{name:'Week 1',pricing:{baseCost:125,unit:'PER_DAY'},start_date:'2099-06-01',end_date:'2099-06-01'},expectedVersion:null});
    env.db.saveCatalogRecord({kind:'provider',fields:{name:'Other tenant',website_url:'https://other.example'},expectedVersion:null});
    await env.call('sources','POST',{providerId,url:'https://cedar.example/import',html:'<p>private-upload</p>'});
    const url=env.address.origin+'/api/workspace/export?kind=review&providerId='+providerId;
    expect((await fetch(url)).status).toBe(401);
    const response=await fetch(url,{headers:{cookie:env.cookie,origin:env.address.origin}});
    expect(response.headers.get('content-type')).toBe('application/zip');
    const files=unzipSync(new Uint8Array(await response.arrayBuffer()));
    const read=(name:string)=>Buffer.from(files[name]!).toString();
    expect(read('Review.html')).toContain('&lt;img src=x&gt;');
    expect(read('tables/offerings.csv')).toContain("'=danger");
    expect(read('tables/sessions.csv')).toContain('125');
    expect(JSON.parse(read('reports/quality.json')).records).toBe(4);
    expect(JSON.parse(read('catalog.json')).provider.locations[0].offerings[0].sessions).toHaveLength(1);
    const contents=Object.keys(files).map(read).join('');
    expect(contents).toContain('Public page');
    expect(contents).not.toMatch(/private-input|private-script|private-upload|Other tenant|fixture-key|scraper_session/);
    for(const line of read('SHA256SUMS').trim().split('\n')){
      const [hash,name]=line.split('  ');
      expect(createHash('sha256').update(files[name!]!).digest('hex')).toBe(hash);
    }
  }finally{await env.close();}
},10000);
