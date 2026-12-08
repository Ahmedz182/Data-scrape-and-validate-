import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStorage } from './index.js';

it('persists and deduplicates configuration snapshots across restarts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'crawler-storage-'));
  const path = join(dir, 'test.sqlite');
  const json = '{"limit":10}';
  const hash = createHash('sha256').update(json).digest('hex');
  try {
    const first = openStorage(path);
    try {
      expect(first.saveConfiguration({ hash, json })).toBe(hash);
      expect(first.saveConfiguration({ hash, json })).toBe(hash);
      expect(() => first.saveConfiguration({ hash, json: '{}' })).toThrow();
    } finally { first.close(); }
    const second = openStorage(path);
    try {
      expect(second.getConfiguration(hash)).toEqual({ hash, json });
      expect(second.getConfiguration('missing')).toBeUndefined();
    } finally { second.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
