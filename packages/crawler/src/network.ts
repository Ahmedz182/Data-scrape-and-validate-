import { lookup } from 'node:dns/promises';
import { isIP, BlockList } from 'node:net';
import { request } from 'node:https';
import { Readable } from 'node:stream';
import type { GuardedTransport } from './http.js';

const blocked = new BlockList();
for (const [address, prefix] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]] as const) blocked.addSubnet(address,prefix,'ipv4');

export function isPublicAddress(address: string) {
  return isIP(address) === 4 && !blocked.check(address,'ipv4');
}

export const guardedTransport: GuardedTransport = async (input, init) => {
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || init.method !== 'GET' || init.redirect !== 'manual') throw new Error('Unsupported network request');
  const signal = init.signal;
  signal?.throwIfAborted();
  const addresses = await lookup(url.hostname, { all: true, family: 4 });
  signal?.throwIfAborted();
  if (!addresses.length || addresses.some(item => !isPublicAddress(item.address))) throw new Error('Non-public destination');
  const address = addresses[0]!.address;
  const headers = new Headers(init.headers);
  const outgoing: Record<string,string> = { 'accept-encoding': 'identity', 'user-agent': 'DataScrapeValidate/0.1' };
  for (const name of ['if-none-match','if-modified-since']) {
    const value = headers.get(name);
    if (value !== null) outgoing[name] = value;
  }
  return new Promise<Response>((resolve,reject) => {
    const req = request(url, {
      method: 'GET', agent: false, family: 4, autoSelectFamily: false,
      headers: outgoing, ...(signal ? { signal } : {}),
      lookup: (_hostname, _options, callback) => callback(null,address,4)
    }, res => {
      const status = res.statusCode ?? 500;
      const responseHeaders = new Headers();
      for (const [name,value] of Object.entries(res.headers)) {
        if (typeof value === 'string') responseHeaders.set(name,value);
        else if (Array.isArray(value)) for (const item of value) responseHeaders.append(name,item);
      }
      if (status < 200 || status > 599 || (responseHeaders.get('content-encoding') ?? 'identity').toLowerCase() !== 'identity') {
        res.destroy();
        reject(new Error('Unsupported response'));
        return;
      }
      if ([204,205,304].includes(status)) {
        res.resume();
        resolve(new Response(null,{status,headers:responseHeaders}));
      } else {
        const body = Readable.toWeb(res) as ReadableStream<Uint8Array>;
        resolve(new Response(body,{status,headers:responseHeaders}));
      }
    });
    req.on('error',reject);
    req.end();
  });
};
