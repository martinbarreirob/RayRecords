import { describe, expect, it } from 'vitest';
import { DEFAULT_TRUSTED_PROXIES, loadConfig, parseTrustProxy } from './config';

describe('TRUST_PROXY', () => {
  it('trusts only loopback and private networks by default', () => {
    expect(parseTrustProxy('')).toEqual([...DEFAULT_TRUSTED_PROXIES]);
    expect(loadConfig({}).trustProxy).toEqual([...DEFAULT_TRUSTED_PROXIES]);
  });

  it('accepts true, false or a list of addresses', () => {
    expect(parseTrustProxy('true')).toBe(true);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy(' 10.1.2.3, 172.18.0.0/16 ')).toEqual(['10.1.2.3', '172.18.0.0/16']);
  });
});
