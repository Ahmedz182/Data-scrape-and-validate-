import { generateKeyPairSync, sign } from 'node:crypto';
import { expect,it } from 'vitest';
import { resolveBrowserDigest } from './browser-manifest.js';
it('accepts only signed matching platform entries',()=>{
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const key=publicKey.export({type:'spki',format:'pem'}).toString();
  const sha256='a'.repeat(64);
  const payload=JSON.stringify({playwright:'1.58.2',entries:[{platform:process.platform,arch:process.arch,sha256}]});
  const signature=sign(null,Buffer.from(payload),privateKey).toString('base64');
  expect(resolveBrowserDigest(payload,signature,key)).toBe(sha256);
  expect(()=>resolveBrowserDigest(payload.replace(sha256,'b'.repeat(64)),signature,key)).toThrow('Untrusted');
});
