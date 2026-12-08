import { createHash } from 'node:crypto';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export function canonicalJson(value: Json): string {
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Non-finite number');
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key]!)).join(',') + '}';
  }
  return JSON.stringify(value);
}

export function createConfigurationSnapshot(configuration: Json) {
  const json = canonicalJson(configuration);
  return Object.freeze({ json, hash: createHash('sha256').update(json).digest('hex') });
}

export { resolveConfiguration } from './resolver.js';
export type { Layer, Scope, MergeMode, PropertyPolicy } from './resolver.js';
