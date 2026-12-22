// Small persisted settings stored as append-only configuration snapshots, so no
// schema migration is needed. Each save gets a fresh nonce so the newest row is
// always the latest value, even when the content repeats.
import { randomUUID } from 'node:crypto';
import { createConfigurationSnapshot } from '../../../packages/configuration/src/index.js';
import type { openStorage } from '../../../packages/storage/src/index.js';
type Storage = ReturnType<typeof openStorage>;

export function workspaceSettings<T extends object>(db: Storage, type: string, initial: T) {
  return {
    read(): T {
      const row = db.latestConfiguration(type);
      if (!row) return structuredClone(initial);
      const { type: _t, savedAt: _s, nonce: _n, ...value } = JSON.parse(row.json) as Record<string, unknown>;
      return { ...structuredClone(initial), ...value } as T;
    },
    write(value: T) {
      db.saveConfiguration(createConfigurationSnapshot({ ...value, type, savedAt: Date.now(), nonce: randomUUID() }));
      return value;
    }
  };
}
