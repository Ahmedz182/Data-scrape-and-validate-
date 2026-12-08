import { describe, expect, it } from 'vitest';
import { createConfigurationSnapshot } from './index.js';

describe('configuration snapshot', () => {
  it('is independent of object key order', () => {
    expect(createConfigurationSnapshot({ a: 1, b: 2 })).toEqual(createConfigurationSnapshot({ b: 2, a: 1 }));
  });
  it('preserves the original configuration after mutation', () => {
    const config = { limit: 10 };
    const snapshot = createConfigurationSnapshot(config);
    config.limit = 20;
    expect(snapshot.json).toBe('{"limit":10}');
    expect(snapshot.hash).not.toBe(createConfigurationSnapshot(config).hash);
  });
});
