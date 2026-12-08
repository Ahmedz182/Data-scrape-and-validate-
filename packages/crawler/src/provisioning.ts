import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chromium } from 'playwright';

export async function verifyChromium(expectedSha256: string) {
  if (!/^[a-f0-9]{64}$/.test(expectedSha256)) throw new Error('Trusted Chromium digest required');
  const path = chromium.executablePath();
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest('hex') !== expectedSha256) throw new Error('Chromium checksum mismatch');
  return path;
}
