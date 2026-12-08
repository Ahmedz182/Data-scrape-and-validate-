import { expect,it } from 'vitest';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSnapshots } from './snapshots.js';
it('deduplicates snapshots and rejects invalid paths', async () => {
  const dir = await mkdtemp(join(tmpdir(),'snapshots-'));
  try {
    const store = openSnapshots(dir);
    const body = Buffer.from('page');
    const hash = await store.save(body);
    expect(await store.save(body)).toBe(hash);
    expect(await store.read(hash)).toEqual(body);
    await expect(store.read('../secret')).rejects.toThrow();
  } finally { await rm(dir,{recursive:true,force:true}); }
});
