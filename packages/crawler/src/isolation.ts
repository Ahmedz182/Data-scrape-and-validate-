import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function createIsolatedLauncher(executable: string) {
  if (process.platform !== 'linux') throw new Error('Linux network isolation required');
  if (!executable.startsWith('/') || executable.includes('\n') || executable.includes('\0')) throw new Error('Invalid executable path');
  const directory = await mkdtemp(join(tmpdir(),'crawler-browser-'));
  const path = join(directory,'launch');
  // Chromium refuses uid 0 with its sandbox enabled. Preserve the caller's uid
  // inside the new user namespace while retaining the isolated network namespace.
  const quoted = "'" + executable.replaceAll("'", "'\\''") + "'";
  try {
    await writeFile(path,'#!/bin/sh\nexec /usr/bin/unshare --user --map-current-user --net -- '+quoted+' "$@"\n',{mode:0o700,flag:'wx'});
    return {path,close:()=>rm(directory,{recursive:true,force:true})};
  } catch (error) {
    await rm(directory,{recursive:true,force:true});
    throw error;
  }
}
