import { z } from 'zod';
import { createConfigurationSnapshot } from '../../configuration/src/index.js';

const common = {
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  provider: z.enum(['openai', 'anthropic', 'gemini']),
  enabled: z.boolean().default(false),
  model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/),
  maxInputBytes: z.number().int().min(256).max(1_000_000).default(250_000),
  maxResponseBytes: z.number().int().min(256).max(5_000_000).default(1_000_000),
  maxOutputTokens: z.number().int().min(128).max(16_384).default(4096),
  timeoutMs: z.number().int().min(1).max(120_000).default(60_000),
  maxCalls: z.number().int().min(1).max(1000).default(1)
};
const schema = z.discriminatedUnion('kind', [
  z.strictObject({ ...common, kind: z.literal('api'), credentialEnv: z.string().regex(/^[A-Z_][A-Z0-9_]{0,127}$/) }),
  z.strictObject({ ...common, kind: z.literal('cli'), executable: z.string().min(1).max(8192).refine(value => value.startsWith('/') && !/[\x00-\x1f]/.test(value), 'Absolute executable path required') })
]);
export type ProviderProfile = z.infer<typeof schema>;
export function parseProviderProfile(input: unknown) { return schema.parse(input); }
export function providerProfileSnapshot(input: unknown) {
  const profile = parseProviderProfile(input);
  const snapshot = createConfigurationSnapshot(profile);
  return { profile, snapshot, adapterId: profile.id + ':' + snapshot.hash.slice(0, 24) };
}
