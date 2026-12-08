import { readlink } from 'node:fs/promises';
import { chromium } from 'playwright';
import { verifyChromium } from './provisioning.js';
import type { BrowserRenderer } from './browser.js';
import type { GuardedTransport } from './http.js';

export function createPlaywrightRenderer(transport: GuardedTransport, expectedSha256?: string): BrowserRenderer {
  return {
    async render(url, options) {
      options.signal.throwIfAborted();
      const allowed = new Set(options.allowedOrigins.map(value=>new URL(value).origin));
      const executablePath = expectedSha256 ? await verifyChromium(expectedSha256) : undefined;
      if (expectedSha256) {
        if (process.platform !== 'linux') throw new Error('Verified browser isolation is not supported on this platform');
        if (await readlink('/proc/self/ns/net') === await readlink('/proc/1/ns/net')) throw new Error('Dedicated network namespace required');
        throw new Error('Verified browser egress broker not yet available');
      }
      const browser = await chromium.launch({headless:true,chromiumSandbox:true,...(executablePath ? {executablePath} : {}),args:['--disable-background-networking','--disable-quic','--force-webrtc-ip-handling-policy=disable_non_proxied_udp']});
      const abort = () => { void browser.close().catch(()=>{}); };
      options.signal.addEventListener('abort',abort,{once:true});
      try {
        options.signal.throwIfAborted();
        const context = await browser.newContext({serviceWorkers:'block',acceptDownloads:false,permissions:[]});
        await context.routeWebSocket('**/*',socket=>socket.close());
        let remaining = options.maxBytes;
        let requests = 0;
        await context.route('**/*',async route=>{
          try {
            const req = route.request();
            const target = new URL(req.url());
            if (++requests>100 || remaining<=0 || req.method()!=='GET' || target.protocol!=='https:' || !allowed.has(target.origin) || ['image','media','font'].includes(req.resourceType())) { await route.abort(); return; }
            const response = await transport(target.href,{method:'GET',redirect:'manual',signal:options.signal});
            if (!response.ok || response.redirected) { await response.body?.cancel(); await route.abort(); return; }
            const reader = response.body?.getReader();
            const chunks: Uint8Array[] = [];
            try {
              if (reader) while (true) {
                options.signal.throwIfAborted();
                const next = await reader.read();
                if (next.done) break;
                remaining -= next.value.byteLength;
                if (remaining<0) throw new Error('Browser network budget exceeded');
                chunks.push(next.value);
              }
            } finally { if (reader) { await reader.cancel(); reader.releaseLock(); } }
            const headers: Record<string,string> = {};
            for (const name of ['content-type','content-security-policy','x-content-type-options']) {
              const value = response.headers.get(name);
              if (value) headers[name]=value;
            }
            await route.fulfill({status:response.status,headers,body:Buffer.concat(chunks)});
          } catch { await route.abort().catch(()=>{}); }
        });
        const page = await context.newPage();
        await page.goto(url,{waitUntil:'domcontentloaded',timeout:10000});
        await page.waitForLoadState('networkidle',{timeout:5000}).catch(()=>{});
        options.signal.throwIfAborted();
        const html = await page.content();
        if (Buffer.byteLength(html)>options.maxBytes || !allowed.has(new URL(page.url()).origin)) throw new Error('Browser output rejected');
        return {url:page.url(),html};
      } finally {
        options.signal.removeEventListener('abort',abort);
        await browser.close();
      }
    }
  };
}
