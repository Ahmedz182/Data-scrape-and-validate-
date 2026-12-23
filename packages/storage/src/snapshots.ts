import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, link, unlink, open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

export function openSnapshots(directory: string) {
  const pathFor = (hash: string) => {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid snapshot hash');
    return join(directory,hash);
  };
  return {
    async save(body: Uint8Array) {
      const bytes = Buffer.from(body);
      const hash = createHash('sha256').update(bytes).digest('hex');
      await mkdir(directory,{recursive:true,mode:0o700});
      const temp = join(directory,'.'+randomUUID());
      await writeFile(temp,bytes,{flag:'wx',mode:0o600});
      try {
        try { await link(temp,pathFor(hash)); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          const existing = await readFile(pathFor(hash));
          if (!existing.equals(bytes)) throw new Error('Snapshot integrity failure');
        }
      } finally { await unlink(temp); }
      return hash;
    },
    async read(hash: string, maxBytes?: number) {
      let body: Buffer;
      if (maxBytes === undefined) body = await readFile(pathFor(hash));
      else {
        if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 5_000_000) throw new Error('Invalid snapshot read budget');
        const file = await open(pathFor(hash), 'r');
        try {
          if ((await file.stat()).size > maxBytes) throw new Error('Snapshot read budget exceeded');
          const buffer = Buffer.alloc(maxBytes + 1);
          let used = 0;
          while (used < buffer.length) {
            const { bytesRead } = await file.read(buffer, used, buffer.length - used, null);
            if (!bytesRead) break;
            used += bytesRead;
            if (used > maxBytes) throw new Error('Snapshot read budget exceeded');
          }
          body = buffer.subarray(0, used);
        } finally { await file.close(); }
      }
      if (createHash('sha256').update(body).digest('hex') !== hash) throw new Error('Snapshot integrity failure');
      return body;
    },
    // Saved page files and unfinished temporary saves, for the storage cleanup.
    async list() {
      let names: string[];
      try { names = await readdir(directory); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
      const files: { name: string; hash: string | null; bytes: number; modifiedAt: number }[] = [];
      for (const name of names) {
        const hash = /^[a-f0-9]{64}$/.test(name) ? name : null;
        if (!hash && !/^\.[0-9a-f-]{36}$/.test(name)) continue;
        try { const info = await stat(join(directory, name)); if (info.isFile()) files.push({ name, hash, bytes: info.size, modifiedAt: info.mtimeMs }); } catch { /* removed meanwhile */ }
      }
      return files;
    },
    async remove(name: string) {
      if (!/^[a-f0-9]{64}$/.test(name) && !/^\.[0-9a-f-]{36}$/.test(name)) throw new Error('Invalid snapshot file');
      try { await unlink(join(directory, name)); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
    }
  };
}
