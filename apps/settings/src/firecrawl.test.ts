import {expect,it} from 'vitest';
import {createFirecrawlService} from './firecrawl.js';

const ok=(rawHtml:string,statusCode=200)=>async()=>Response.json({success:true,data:{rawHtml,metadata:{statusCode}}});

it('uses a session key before the environment key and forgets it',()=>{
  const service=createFirecrawlService({FIRECRAWL_API_KEY:'fc-environmentkey12345'});
  expect(service.state()).toMatchObject({credentialReady:true,credentialSource:'environment'});
  expect(service.save({secret:'fc-sessionkey1234567'})).toMatchObject({credentialSource:'session'});
  expect(service.forget()).toMatchObject({credentialSource:'environment'});
  expect(()=>service.save({secret:'short'})).toThrow();
});

it('fetches with the default proxy and returns null without a key or for blocked results',async()=>{
  let body:Record<string,unknown>={},auth='';
  const service=createFirecrawlService({FIRECRAWL_API_KEY:'fc-environmentkey12345'},async(_url,init)=>{body=JSON.parse(String(init?.body));auth=String(new Headers(init?.headers).get('authorization'));return ok('<a href="/camp">Camp</a>')();});
  expect(Buffer.from((await service.fetchHtml('https://example.com/'))!).toString()).toContain('Camp');
  expect(body).toMatchObject({url:'https://example.com/',proxy:'basic',formats:['rawHtml']});
  expect(auth).toBe('Bearer fc-environmentkey12345');
  expect(await createFirecrawlService({}).fetchHtml('https://example.com/')).toBeNull();
  expect(await createFirecrawlService({FIRECRAWL_API_KEY:'fc-environmentkey12345'},ok('<title>Just a moment...</title>')).fetchHtml('https://example.com/')).toBeNull();
  expect(await createFirecrawlService({FIRECRAWL_API_KEY:'fc-environmentkey12345'},ok('<p>x</p>',403)).fetchHtml('https://example.com/')).toBeNull();
});

it('reports account and availability failures as codes',async()=>{
  const env={FIRECRAWL_API_KEY:'fc-environmentkey12345'};
  await expect(createFirecrawlService(env,async()=>new Response('{}',{status:402})).fetchHtml('https://example.com/')).rejects.toThrow('firecrawl_account_or_quota');
  await expect(createFirecrawlService(env,async()=>new Response('{}',{status:500})).fetchHtml('https://example.com/')).rejects.toThrow('firecrawl_unavailable');
});

it('refuses oversized fallback responses instead of buffering them',async()=>{
  const env={FIRECRAWL_API_KEY:'fc-environmentkey12345'};
  const declared=async()=>new Response('{}',{headers:{'content-length':'50000000'}});
  await expect(createFirecrawlService(env,declared).fetchHtml('https://example.com/')).rejects.toThrow('firecrawl_response_too_large');
  const chunk=new Uint8Array(1_000_000).fill(32);let sent=0;
  const streamed=async()=>new Response(new ReadableStream({pull(controller){if(sent++<20)controller.enqueue(chunk);else controller.close();}}));
  await expect(createFirecrawlService(env,streamed).fetchHtml('https://example.com/')).rejects.toThrow('firecrawl_response_too_large');
  expect(sent).toBeLessThan(15);
});
