import { expect,it,vi } from 'vitest';
import { escalatePage } from './browser.js';
const url='https://example.com/';
const policy={allowedOrigins:[url],timeoutMs:1000,maxBytes:1000};
it('escalates sparse application shells only',async()=>{
  const render=vi.fn(async()=>({url,html:'<main>Camp details</main>'}));
  const renderer={render};
  expect((await escalatePage({url,html:'<main>Camp details</main>'},renderer,policy)).rendered).toBe(false);
  expect((await escalatePage({url,html:'<title>Access denied</title>'},renderer,policy)).classification.kind).toBe('blocked');
  expect(render).not.toHaveBeenCalled();
  expect((await escalatePage({url,html:'<div id="root"></div><script src="/app.js"></script>'},renderer,policy)).rendered).toBe(true);
  expect(render).toHaveBeenCalledTimes(1);
});
