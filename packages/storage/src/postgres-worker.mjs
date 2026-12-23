// Runs in a worker thread and holds the one Postgres connection. The main thread posts a
// query and waits on a shared flag; this worker answers and raises the flag. Written in
// plain JavaScript so Node runs it from source and the build copies it beside the server.
import { workerData } from 'node:worker_threads';

const port = workerData.port;
const flag = new Int32Array(workerData.signal);
let client = null;
let inTransaction = false;
let savepoint = 0;

// Postgres returns 64-bit integers and numerics as text and booleans as true/false; SQLite
// returns numbers and 1/0. Match SQLite so the storage code behaves the same on both.
const toNumber = (value) => (value === null ? null : Number(value));
const toFlag = (value) => (value === null ? null : value === true || value === 't' || value === 'true' ? 1 : 0);

async function connect(url) {
  if (url.startsWith('pglite:')) {
    const { PGlite } = await import('@electric-sql/pglite');
    const path = url.slice('pglite:'.length);
    const db = new PGlite(path || undefined, { parsers: { 20: toNumber, 1700: toNumber, 16: toFlag } });
    await db.waitReady;
    return {
      query: async (sql, params) => { const r = await db.query(sql, params); return { rows: r.rows, changes: r.affectedRows ?? 0 }; },
      exec: async (sql) => { await db.exec(sql); },
      close: () => db.close()
    };
  }
  const pg = (await import('pg')).default;
  const local = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);
  const c = new pg.Client({
    connectionString: url,
    ...(local || /[?&]sslmode=/.test(url) ? {} : { ssl: true }),
    types: { getTypeParser: (oid, format) => (oid === 20 || oid === 1700 ? toNumber : oid === 16 ? toFlag : pg.types.getTypeParser(oid, format)) },
    connectionTimeoutMillis: 20000,
    application_name: 'scraper'
  });
  await c.connect();
  return {
    query: async (sql, params) => { const r = await c.query(sql, params); return { rows: r.rows, changes: r.rowCount ?? 0 }; },
    exec: async (sql) => { await c.query(sql); },
    close: () => c.end()
  };
}

// Inside a transaction, Postgres aborts the whole transaction on the first error, while
// SQLite only fails the statement. A savepoint around each statement keeps SQLite's behaviour.
async function query(sql, params) {
  if (!inTransaction) return client.query(sql, params);
  const name = 'scraper_' + (++savepoint);
  await client.exec('SAVEPOINT ' + name);
  try { const result = await client.query(sql, params); await client.exec('RELEASE SAVEPOINT ' + name); return result; }
  catch (error) { await client.exec('ROLLBACK TO SAVEPOINT ' + name); throw error; }
}

async function handle(message) {
  if (message.op === 'open') { client = await connect(message.url); return {}; }
  if (!client) throw new Error('The cloud database is not connected');
  if (message.op === 'close') { await client.close(); client = null; return {}; }
  if (message.op === 'exec') {
    const sql = message.sql.trim();
    await client.exec(sql);
    if (/^BEGIN\b/i.test(sql)) inTransaction = true;
    else if (/^(COMMIT|ROLLBACK|END)\b/i.test(sql) && !/\bTO\b/i.test(sql)) inTransaction = false;
    return {};
  }
  if (message.op === 'query') return query(message.sql, message.params);
  throw new Error('Unknown database request');
}

function reply(value) {
  port.postMessage(value);
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
}

port.on('message', (message) => {
  handle(message).then(
    (result) => reply(result),
    (error) => reply({ error: String(error && error.message ? error.message : error) + (process.env.SCRAPER_SQL_DEBUG ? ' | SQL: ' + message.sql : ''), code: error && error.code ? String(error.code) : undefined })
  );
});
process.on('uncaughtException', (error) => reply({ error: 'Cloud database error: ' + error.message }));
