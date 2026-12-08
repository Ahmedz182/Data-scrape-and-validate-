import { expect,it } from 'vitest';
import { createPlaywrightRenderer } from './playwright.js';
it.skipIf(process.env.RUN_BROWSER_TESTS!=='1')('renders JavaScript in a real Chromium process with intercepted network',async()=>{
  const requests:string[]=[];
  const renderer=createPlaywrightRenderer(async url=>{
    requests.push(url);
    return new Response('<div id="root"></div><script>document.querySelector("#root").textContent="Rendered camp";fetch("https://outside.example/secret").catch(()=>{});</script>',{headers:{'content-type':'text/html'}});
  });
  const result=await renderer.render('https://example.com/',{signal:AbortSignal.timeout(20000),maxBytes:100000,allowedOrigins:['https://example.com']});
  expect(result.html).toContain('Rendered camp</div>');
  expect(requests).toEqual(['https://example.com/']);
},30000);
