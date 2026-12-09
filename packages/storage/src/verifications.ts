import type { DatabaseSync } from 'node:sqlite';
import type { VerificationResult } from '../../providers/src/verification.js';

const codes = ['authenticated', 'credential_missing', 'executable_missing', 'authentication_failed', 'model_unavailable', 'request_blocked', 'auth_check_unavailable', 'live_passed', 'live_failed', 'disabled', 'cancelled', 'cli_incompatible', 'network_unavailable', 'sandbox_blocked'];
export function verificationStorage(db: DatabaseSync) {
  return {
    saveProviderVerification(input: VerificationResult & { id: string; configurationHash: string; kind: 'authentication' | 'live'; checkedAt: number }) {
      if (!/^[a-zA-Z0-9_-]{1,200}$/.test(input.id) || !/^[a-f0-9]{64}$/.test(input.configurationHash) ||
          !['authentication', 'live'].includes(input.kind) || !['passed', 'failed', 'blocked'].includes(input.status) || !codes.includes(input.code) ||
          (input.status === 'passed' && input.code !== (input.kind === 'live' ? 'live_passed' : 'authenticated')) ||
          !Number.isSafeInteger(input.checkedAt) || input.checkedAt < 0) throw new Error('Invalid verification result');
      db.prepare('INSERT INTO provider_verifications(id,configuration_hash,kind,status,code,checked_at) VALUES (?,?,?,?,?,?)')
        .run(input.id, input.configurationHash, input.kind, input.status, input.code, input.checkedAt);
    },
    listProviderVerifications(configurationHash: string) {
      return db.prepare('SELECT id,kind,status,code,checked_at AS checkedAt FROM provider_verifications WHERE configuration_hash=? ORDER BY sequence DESC LIMIT 20')
        .all(configurationHash).map(row => ({ id: String(row.id), kind: row.kind as 'authentication' | 'live', status: row.status as VerificationResult['status'], code: row.code as VerificationResult['code'], checkedAt: Number(row.checkedAt) }));
    }
  };
}
