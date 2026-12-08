import { verify, createPublicKey } from 'node:crypto';

export function resolveBrowserDigest(payload: string, signature: string, trustedPublicKey: string, platform = process.platform, arch = process.arch): string {
  const key = createPublicKey(trustedPublicKey);
  if (key.asymmetricKeyType !== 'ed25519' || !verify(null,Buffer.from(payload),key,Buffer.from(signature,'base64'))) throw new Error('Untrusted browser manifest');
  const manifest = JSON.parse(payload);
  if (manifest.playwright !== '1.58.2' || !Array.isArray(manifest.entries)) throw new Error('Unsupported browser manifest');
  const matches = manifest.entries.filter((entry: {platform:string;arch:string})=>entry.platform===platform && entry.arch===arch);
  if (matches.length!==1 || typeof matches[0].sha256!=='string' || !/^[a-f0-9]{64}$/.test(matches[0].sha256)) throw new Error('Missing trusted platform digest');
  return matches[0].sha256;
}
