import { providerProfileSnapshot, parseProviderProfile } from '../../providers/src/profile.js';
import type { DatabaseSync } from 'node:sqlite';

export function providerProfileStorage(db: DatabaseSync) {
  return {
    saveProviderProfile(input: unknown, expectedConfigurationHash: string | null) {
      const { profile, snapshot, adapterId } = providerProfileSnapshot(input);
      db.exec('BEGIN IMMEDIATE');
      try {
        const previous = db.prepare('SELECT configuration_hash FROM provider_profiles WHERE id=?').get(profile.id);
        if ((previous?.configuration_hash ?? null) !== expectedConfigurationHash) throw new Error('Provider profile changed; refresh before saving');
        db.prepare('INSERT INTO configuration_versions(hash,json) VALUES (?,?) ON CONFLICT(hash) DO NOTHING').run(snapshot.hash, snapshot.json);
        db.prepare(`INSERT INTO provider_profiles(id,configuration_hash) VALUES (?,?)
          ON CONFLICT(id) DO UPDATE SET configuration_hash=excluded.configuration_hash`).run(profile.id, snapshot.hash);
        db.exec('COMMIT');
        return { configurationHash: snapshot.hash, adapterId };
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    listProviderProfiles() {
      return db.prepare(`SELECT p.id,p.configuration_hash,c.json FROM provider_profiles p
        JOIN configuration_versions c ON c.hash=p.configuration_hash ORDER BY p.id`).all().map(row => {
        const profile = parseProviderProfile(JSON.parse(String(row.json)));
        const loaded = providerProfileSnapshot(profile);
        if (profile.id !== row.id || loaded.snapshot.hash !== row.configuration_hash) throw new Error('Provider profile integrity failure');
        return { profile, configurationHash: String(row.configuration_hash), adapterId: loaded.adapterId };
      });
    }
  };
}
