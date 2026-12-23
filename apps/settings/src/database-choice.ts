import { existsSync, readFileSync, writeFileSync, chmodSync, renameSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { openStorage, openPostgresStorage } from '../../../packages/storage/src/index.js';

// Where Scraper keeps its database: on this computer (the default) or in a cloud Postgres
// database such as Supabase or Neon. The choice is saved in the private data folder and
// takes effect the next time Scraper starts. SCRAPER_DATABASE_URL overrides it.
// Tests may also use pglite: (an in-process Postgres); real use needs a postgres:// address.
const urlPattern = process.env.VITEST ? /^(postgres(ql)?:\/\/[^\s]+|pglite:[^\s]*)$/ : /^postgres(ql)?:\/\/[^\s]+$/;
export const postgresUrl = z.string().trim().max(2000).regex(urlPattern, 'Paste a Postgres connection string that starts with postgres:// or postgresql://');
const choiceSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('local') }),
  z.strictObject({ kind: z.literal('cloud'), url: postgresUrl })
]);
export type DatabaseChoice = z.infer<typeof choiceSchema>;

export type DatabaseStatus = {
  active: 'local' | 'cloud';
  chosen: 'local' | 'cloud';
  host: string | null;
  fromEnvironment: boolean;
  error: string | null;
  configPath: string;
};

// Show where the data lives without revealing the password.
export function describeUrl(url: string) {
  try { const u = new URL(url); return u.hostname + (u.pathname && u.pathname !== '/' ? u.pathname : ''); } catch { return 'cloud database'; }
}

export function readChoice(configPath: string, environment: Record<string, string | undefined>): { choice: DatabaseChoice; fromEnvironment: boolean } {
  const fromEnv = environment.SCRAPER_DATABASE_URL?.trim();
  if (fromEnv) return { choice: { kind: 'cloud', url: postgresUrl.parse(fromEnv) }, fromEnvironment: true };
  if (!existsSync(configPath)) return { choice: { kind: 'local' }, fromEnvironment: false };
  try { return { choice: choiceSchema.parse(JSON.parse(readFileSync(configPath, 'utf8'))), fromEnvironment: false }; }
  catch { return { choice: { kind: 'local' }, fromEnvironment: false }; }
}

export function writeChoice(configPath: string, choice: DatabaseChoice) {
  const parsed = choiceSchema.parse(choice), temp = configPath + '.tmp';
  writeFileSync(temp, JSON.stringify(parsed, null, 2), { mode: 0o600 });
  chmodSync(temp, 0o600);
  renameSync(temp, configPath);
}

// Open the chosen database. If the cloud database cannot be reached, fall back to the local
// one so Scraper still starts, and report why in Settings.
export function openChosenStorage(dataDirectory: string, environment: Record<string, string | undefined>) {
  const configPath = resolve(dataDirectory, 'database.json');
  const localPath = resolve(dataDirectory, 'settings.sqlite');
  let read: ReturnType<typeof readChoice>;
  try { read = readChoice(configPath, environment); }
  catch { read = { choice: { kind: 'local' }, fromEnvironment: true }; }
  const { choice, fromEnvironment } = read;
  const status: DatabaseStatus = { active: 'local', chosen: choice.kind, host: choice.kind === 'cloud' ? describeUrl(choice.url) : null, fromEnvironment, error: null, configPath };
  if (choice.kind === 'cloud') {
    try {
      const storage = openPostgresStorage(choice.url, { timeoutMs: 30_000 });
      status.active = 'cloud';
      return { storage, status, localPath };
    } catch (error) {
      status.error = 'Could not open the cloud database, so this computer\'s database is in use. ' + (error instanceof Error ? error.message : String(error));
      console.warn(status.error);
    }
  }
  return { storage: openStorage(localPath), status, localPath };
}
