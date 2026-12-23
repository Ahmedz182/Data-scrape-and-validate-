import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { Worker, MessageChannel, receiveMessageOnPort, type MessagePort } from 'node:worker_threads';

// The storage modules are written against this small synchronous interface. SQLite (the
// local default) implements it directly. Postgres (the cloud option) implements it through a
// worker thread that holds the connection: each call blocks until the worker answers, which
// keeps every storage function synchronous and unchanged.
export type SqlStatement = Pick<StatementSync, 'run' | 'get' | 'all' | 'iterate'>;
export type SqlDialect = 'sqlite' | 'postgres';
export interface SqlDatabase {
  readonly dialect: SqlDialect;
  prepare(sql: string): SqlStatement;
  exec(sql: string): void;
  close(): void;
}

export function openSqlite(path: string): SqlDatabase & { raw: DatabaseSync } {
  const raw = new DatabaseSync(path);
  return { dialect: 'sqlite', raw, prepare: (sql) => raw.prepare(sql), exec: (sql) => raw.exec(sql), close: () => raw.close() };
}

// A JSON value read out of a stored JSON text column, typed the way SQLite's json_extract
// returns it: true/false become 1/0, objects and arrays stay JSON text.
export function jsonValue(json: unknown, path: string[]) {
  let value: unknown;
  try { value = JSON.parse(String(json)); } catch { return null; }
  for (const key of path) value = value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'object') return JSON.stringify(value);
  return value as string | number;
}

// A text value at a path inside a JSON text column, for WHERE and GROUP BY.
export function jsonText(db: SqlDatabase, column: string, ...path: string[]) {
  if (!/^[a-z_.]+$/.test(column) || !path.every((p) => /^[A-Za-z_]+$/.test(p))) throw new Error('Invalid JSON path');
  return db.dialect === 'postgres' ? `(${column}::jsonb #>> '{${path.join(',')}}')` : `json_extract(${column},'$.${path.join('.')}')`;
}
export function jsonNumber(db: SqlDatabase, column: string, ...path: string[]) {
  return db.dialect === 'postgres' ? `(${jsonText(db, column, ...path)})::numeric` : jsonText(db, column, ...path);
}

// SQLite SQL used by the storage modules, rewritten for Postgres. The storage code avoids
// SQLite-only functions in Postgres mode (see the dialect checks), so this only handles
// syntax: positional parameters, camelCase column aliases (Postgres lower-cases unquoted
// names), integer casts and BEGIN IMMEDIATE.
export function toPostgres(sql: string) {
  let out = '', n = 0, quote = '';
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i]!;
    if (quote) { out += c; if (c === quote) quote = ''; continue; }
    if (c === "'" || c === '"') { quote = c; out += c; continue; }
    if (c === '?') { out += '$' + (++n); continue; }
    out += c;
  }
  if (/\bjson_extract\s*\(|\bsqlite_master\b|\bPRAGMA\b/i.test(out)) throw new Error('SQLite-only SQL reached the cloud database: ' + out.slice(0, 120));
  return out
    .replace(/^\s*BEGIN\s+IMMEDIATE\b/i, 'BEGIN')
    .replace(/\bAS\s+INTEGER\b/g, 'AS BIGINT')
    // A bare parameter has no type in `? IS NULL`; any type works for the check.
    .replace(/(\$\d+)(\s+IS\s+(?:NOT\s+)?NULL)/gi, '$1::text$2')
    // SQLite's two-argument MAX/MIN are Postgres's GREATEST/LEAST.
    .replace(/\b(MAX|MIN)\(([^(),]+),([^(),]+)\)/gi, (_, f: string, a: string, b: string) => (f.toUpperCase() === 'MAX' ? 'GREATEST(' : 'LEAST(') + a + ',' + b + ')')
    .replace(/\bAS\s+([a-z][a-z0-9_]*[A-Z][A-Za-z0-9_]*)\b/g, 'AS "$1"');
}

type Reply = { rows?: Record<string, unknown>[]; changes?: number; error?: string; code?: string };

// Plain JavaScript, so it runs from source and the build copies it next to the server bundle.
const workerUrl = () => new URL('./postgres-worker.mjs', import.meta.url);

export function openPostgres(url: string, options: { timeoutMs?: number } = {}): SqlDatabase {
  const signal = new SharedArrayBuffer(4), flag = new Int32Array(signal);
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(workerUrl(), { workerData: { port: port2, signal }, transferList: [port2 as MessagePort] });
  worker.unref();
  const timeout = options.timeoutMs ?? 120_000;
  let closed = false;
  const call = (message: Record<string, unknown>): Reply => {
    if (closed) throw new Error('The cloud database connection is closed');
    Atomics.store(flag, 0, 0);
    port1.postMessage(message);
    const started = Date.now();
    while (Atomics.wait(flag, 0, 0, 1000) === 'timed-out') {
      if (Date.now() - started > timeout) { closed = true; void worker.terminate(); throw new Error('The cloud database did not answer in time. Check the connection and restart Scraper.'); }
    }
    const reply = receiveMessageOnPort(port1)?.message as Reply | undefined;
    if (!reply) throw new Error('The cloud database sent no answer');
    if (reply.error) throw Object.assign(new Error(reply.error), { code: reply.code });
    return reply;
  };
  call({ op: 'open', url });
  const cache = new Map<string, string>();
  const translate = (sql: string) => { let t = cache.get(sql); if (t === undefined) { t = toPostgres(sql); cache.set(sql, t); } return t; };
  const statement = (sql: string): SqlStatement => {
    const text = translate(sql);
    const query = (params: unknown[]) => call({ op: 'query', sql: text, params: params.map((p) => (typeof p === 'bigint' ? p.toString() : p ?? null)) });
    return {
      run: ((...params: unknown[]) => ({ changes: query(params).changes ?? 0, lastInsertRowid: 0 })) as SqlStatement['run'],
      get: ((...params: unknown[]) => query(params).rows?.[0]) as SqlStatement['get'],
      all: ((...params: unknown[]) => query(params).rows ?? []) as SqlStatement['all'],
      iterate: ((...params: unknown[]) => (query(params).rows ?? [])[Symbol.iterator]()) as unknown as SqlStatement['iterate']
    };
  };
  return {
    dialect: 'postgres',
    prepare: statement,
    exec: (sql) => { call({ op: 'exec', sql: translate(sql) }); },
    close: () => { if (closed) return; try { call({ op: 'close' }); } finally { closed = true; void worker.terminate(); } }
  };
}
