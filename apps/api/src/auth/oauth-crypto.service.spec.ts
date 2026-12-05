import { describe, expect, it } from 'vitest';
import {
  buildOAuthAdditionalData,
  calculatePkceChallenge,
  generateOAuthStateAndNonce,
  generatePkceParameters,
  hashOAuthValue,
  OAuthCryptoError,
  OAuthCryptoService,
  verifyOAuthDigest,
} from './oauth-crypto.service.js';
import type { AuthConfig } from './auth.config.js';

const key = Buffer.from(Array.from({ length: 32 }, (_, index) => index + 1)).toString('base64');
const enabledConfig: AuthConfig = {
  webOrigin: 'http://localhost:3000',
  csrfSigningKey: 'synthetic-csrf-signing-key',
  sessionLifetimeSeconds: 2_592_000,
  isProduction: false,
  secureCookies: false,
  oauth: {
    enabled: true,
    clientId: 'synthetic-client-id',
    clientSecret: 'synthetic-client-secret',
    redirectUri: 'http://localhost:3001/api/v1/auth/google/callback',
    encryptionKeyBase64: key,
    transactionLifetimeSeconds: 600,
    recentAuthenticationWindowSeconds: 600,
    pkceMethod: 'S256',
    scopes: ['openid', 'email', 'profile'],
  },
};

const disabledConfig: AuthConfig = {
  ...enabledConfig,
  oauth: { enabled: false },
};

describe('OAuth state, nonce, and digest helpers', () => {
  it('generates independent 43-character Base64URL state and nonce values', () => {
    const values = generateOAuthStateAndNonce();
    expect(values.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(values.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(values.state).not.toBe(values.nonce);
  });

  it('hashes a known UTF-8 value to a lowercase SHA-256 digest', () => {
    expect(hashOAuthValue('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(verifyOAuthDigest('abc', hashOAuthValue('abc'))).toBe(true);
    expect(verifyOAuthDigest('abc', '0'.repeat(64))).toBe(false);
    expect(verifyOAuthDigest('abc', 'not-a-digest')).toBe(false);
  });
});

describe('OAuth PKCE helpers', () => {
  it('generates an RFC 7636-compatible S256 pair', () => {
    const parameters = generatePkceParameters();
    expect(parameters.verifier).toMatch(/^[A-Za-z0-9\-._~]{43}$/);
    expect(parameters.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(parameters.method).toBe('S256');
  });

  it('matches the RFC 7636 Appendix B test vector', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(calculatePkceChallenge(verifier)).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('rejects invalid verifiers rather than falling back to plain', () => {
    expect(() => calculatePkceChallenge('too-short')).toThrow(OAuthCryptoError);
    expect(() => calculatePkceChallenge('!'.repeat(43))).toThrow(OAuthCryptoError);
  });
});

describe('OAuth AES-256-GCM service', () => {
  it('round-trips encrypted verifier data with versioned envelope components', () => {
    const service = new OAuthCryptoService(enabledConfig);
    const envelope = service.encryptCodeVerifier('verifier-value', 'transaction-123');
    const parts = envelope.split('.');
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe('v1');
    expect(Buffer.from(parts[1], 'base64url')).toHaveLength(12);
    expect(Buffer.from(parts[3], 'base64url')).toHaveLength(16);
    expect(service.decryptCodeVerifier(envelope, 'transaction-123')).toBe('verifier-value');
  });

  it('uses a fresh IV for repeated plaintext encryption', () => {
    const service = new OAuthCryptoService(enabledConfig);
    const first = service.encryptCodeVerifier('same-value', 'transaction-123');
    const second = service.encryptCodeVerifier('same-value', 'transaction-123');
    expect(first).not.toBe(second);
    expect(first.split('.')[1]).not.toBe(second.split('.')[1]);
  });

  it.each([
    ['ciphertext', (parts: string[]) => { parts[2] = `${parts[2]}A`; }],
    ['IV', (parts: string[]) => { parts[1] = `${parts[1]}A`; }],
    ['tag', (parts: string[]) => { parts[3] = `${parts[3]}A`; }],
  ])('rejects modified %s', (_label, modify) => {
    const service = new OAuthCryptoService(enabledConfig);
    const parts = service.encryptCodeVerifier('verifier-value', 'transaction-123').split('.');
    modify(parts);
    expect(() => service.decryptCodeVerifier(parts.join('.'), 'transaction-123')).toThrow('could not be authenticated');
  });

  it('rejects incorrect AAD, versions, encodings, lengths, and oversized input', () => {
    const service = new OAuthCryptoService(enabledConfig);
    const envelope = service.encryptCodeVerifier('verifier-value', 'transaction-123');
    expect(() => service.decryptCodeVerifier(envelope, 'transaction-456')).toThrow('could not be authenticated');
    expect(() => service.decryptCodeVerifier(envelope.replace('v1', 'v2'), 'transaction-123')).toThrow('could not be authenticated');
    expect(() => service.decryptCodeVerifier(`${envelope}=`, 'transaction-123')).toThrow('could not be authenticated');
    expect(() => service.encryptCodeVerifier('x'.repeat(4097), 'transaction-123')).toThrow(OAuthCryptoError);
    expect(() => service.decryptCodeVerifier('v1.a.b.c', 'transaction-123')).toThrow('could not be authenticated');
    expect(() => buildOAuthAdditionalData('invalid binding!')).toThrow(OAuthCryptoError);
  });

  it('fails encryption safely when OAuth is disabled', () => {
    const service = new OAuthCryptoService(disabledConfig);
    expect(() => service.encryptCodeVerifier('verifier-value', 'transaction-123')).toThrow('OAuth encryption is disabled');
    expect(() => service.decryptCodeVerifier('v1.a.b.c', 'transaction-123')).toThrow('OAuth encryption is disabled');
  });

  it('rejects an invalid encryption key even if constructed outside the config loader', () => {
    if (!enabledConfig.oauth.enabled) throw new Error('Expected enabled OAuth test configuration');
    const service = new OAuthCryptoService({
      ...enabledConfig,
      oauth: { ...enabledConfig.oauth, encryptionKeyBase64: 'not-a-key' },
    });
    expect(() => service.encryptCodeVerifier('verifier-value', 'transaction-123')).toThrow('OAuth encryption is unavailable');
  });

  it('does not disclose cryptographic inputs in failure messages', () => {
    const service = new OAuthCryptoService(enabledConfig);
    const envelope = service.encryptCodeVerifier('secret-verifier', 'transaction-123');
    let captured: unknown;
    try {
      service.decryptCodeVerifier(envelope, 'wrong-binding');
    } catch (error) {
      captured = error;
    }
    expect(captured).toBeInstanceOf(OAuthCryptoError);
    expect((captured as Error).message).toBe('OAuth ciphertext could not be authenticated');
    expect((captured as Error).message).not.toContain('secret-verifier');
    expect((captured as Error).message).not.toContain(envelope);
    /* istanbul ignore next */
    if (!captured) {
      throw new Error('Expected decryption to fail');
    }
  });
});
