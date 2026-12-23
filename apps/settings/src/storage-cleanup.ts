import type {openStorage, openSnapshots} from '../../../packages/storage/src/index.js';

type Storage = ReturnType<typeof openStorage>;
type Snapshots = ReturnType<typeof openSnapshots>;

// Free disk space by deleting saved page files nothing depends on. Database rows are
// never deleted: catalog records, history, approvals and AI results stay exactly as
// they are. Three kinds of file are removed:
//  - unfinished temporary saves older than an hour,
//  - files no saved page or record refers to,
//  - older copies of a page after a newer copy of the same address was saved, unless
//    a catalog record, history entry, AI task or result, manual upload or booking-site
//    link still refers to that copy.
// The newest copy of every page is always kept, so scans and catalog builds still work.
export type CleanupPlan = {
  temporary: {count: number; bytes: number};
  unused: {count: number; bytes: number};
  olderCopies: {count: number; bytes: number; pages: number};
  total: {count: number; bytes: number};
  kept: {count: number; bytes: number};
};

const HOUR = 3_600_000;

async function analyse(db: Storage, snapshots: Snapshots, now: number) {
  const files = await snapshots.list();
  const rows = db.listPageFiles();
  const tokens = db.fileReferences();
  const hashesOf = (row: (typeof rows)[number]) => [row.hash, row.rawHash, row.renderedHash].filter((h): h is string => !!h);
  const keep = new Set<string>(), mentioned = new Set<string>();
  const older: (typeof rows)[number][] = [];
  let previous = '';
  for (const row of rows) {
    for (const hash of hashesOf(row)) mentioned.add(hash);
    const key = row.providerId + '\u0000' + row.url;
    const newest = key !== previous;
    previous = key;
    if (row.removedAt) continue;
    if (newest || tokens.has(row.id.toLowerCase())) hashesOf(row).forEach((h) => keep.add(h));
    else older.push(row);
  }
  for (const token of tokens) if (token.length === 64) keep.add(token);
  const byName = new Map(files.map((f) => [f.name, f]));
  const temporary = files.filter((f) => !f.hash && now - f.modifiedAt > HOUR);
  const unused = files.filter((f) => f.hash && !mentioned.has(f.hash) && !keep.has(f.hash) && now - f.modifiedAt > HOUR);
  const olderHashes = new Set<string>();
  for (const row of older) for (const hash of hashesOf(row)) if (!keep.has(hash) && byName.has(hash)) olderHashes.add(hash);
  const olderFiles = [...olderHashes].map((h) => byName.get(h)!);
  const removable = new Set([...temporary, ...unused, ...olderFiles].map((f) => f.name));
  const sum = (list: {bytes: number}[]) => list.reduce((n, f) => n + f.bytes, 0);
  const keptFiles = files.filter((f) => f.hash && !removable.has(f.name));
  // A page row is marked once none of its files remain on disk after cleaning.
  const pages = older.filter((row) => hashesOf(row).every((h) => olderHashes.has(h) || !byName.has(h)));
  const plan: CleanupPlan = {
    temporary: {count: temporary.length, bytes: sum(temporary)},
    unused: {count: unused.length, bytes: sum(unused)},
    olderCopies: {count: olderFiles.length, bytes: sum(olderFiles), pages: pages.length},
    total: {count: removable.size, bytes: sum([...temporary, ...unused, ...olderFiles])},
    kept: {count: keptFiles.length, bytes: sum(keptFiles)}
  };
  return {plan, remove: [...removable], pages: pages.map((p) => p.id)};
}

export async function planCleanup(db: Storage, snapshots: Snapshots, now = Date.now()) {
  return (await analyse(db, snapshots, now)).plan;
}

export async function runCleanup(db: Storage, snapshots: Snapshots, now = Date.now()) {
  const {plan, remove, pages} = await analyse(db, snapshots, now);
  let removed = 0;
  for (const name of remove) if (await snapshots.remove(name)) removed++;
  const marked = db.markPageFilesRemoved(pages, now);
  return {...plan, removed, pagesMarked: marked};
}
