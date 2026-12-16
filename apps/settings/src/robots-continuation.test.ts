import { expect, it } from 'vitest';
import { workspaceFixture } from './workspace-fixture.js';

async function crawl(path:string, rules:string, maxPages=5, maxDepth=2) {
  const origin='https://example.com',requests:string[]=[];
  const env=await workspaceFixture(async url=>{
    requests.push(url);
    if(url.endsWith('/robots.txt'))return new Response('User-agent: *\n'+rules);
    const body=url===origin+'/'?'<a href="/blocked">Skip</a><a href="/allowed">Read</a>':'<h1>Public camp</h1>';
    return new Response('<html>'+body+'</html>',{headers:{'content-type':'text/html'}});
  });
  try {
    const result=await env.call('collect','POST',{url:origin+path,maxPages,maxDepth,consent:true});
    expect(result.status).toBe(202);
    for(let n=0;n<400;n++){
      const state=(await env.call('state?providerId='+result.data.providerId)).data;
      const run=state.runs.find((r:{id:string})=>r.id===result.data.id);
      if(run&&!run.active&&!state.automaticCatalogActive)
        return {requests,run,report:state.automaticCatalog,jobs:env.db.listCrawlJobs(run.id)};
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    throw Error('Collection did not finish');
  } finally {await env.close();}
}

it('continues at the homepage and extracts permitted links without fetching denied pages',async()=>{
  const result=await crawl('/blocked','Disallow: /blocked');
  expect(result.requests).toEqual(['https://example.com/robots.txt','https://example.com/','https://example.com/allowed']);
  expect(result.run).toMatchObject({state:'completed',total:3,done:2,failed:1,failureCodes:['robots_disallowed']});
  expect(result.report).toMatchObject({sourcesRead:2,quality:{state:'completed'}});
},15000);

it('never leaves the page budget or retries the homepage if the whole site is restricted',async()=>{
  for(const [path,maxPages,maxDepth,total] of [['/blocked',1,2,1],['/blocked',5,0,1],['/',5,2,1],['/blocked',2,2,2]] as const){
    const result=await crawl(path,'Disallow: /',maxPages,maxDepth);
    expect(result.requests).toEqual(['https://example.com/robots.txt']);
    expect(result.run).toMatchObject({state:'failed',total,done:0});
    expect(result.report).toMatchObject({crawlRunId:result.run.id,reasonCode:'no_readable_sources',quality:{state:'completed'}});
  }
},20000);
