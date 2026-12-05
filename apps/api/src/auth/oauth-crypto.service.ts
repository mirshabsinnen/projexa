import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AUTH_CONFIG } from './auth.config.js';
import type { AuthConfig } from './auth.config.js';

export const OAUTH_RANDOM_BYTES = 32;
export const OAUTH_RANDOM_TOKEN_LENGTH = 43;
export const OAUTH_HASH_LENGTH = 64;
export const PKCE_METHOD = 'S256' as const;
export const OAUTH_ENVELOPE_VERSION = 'v1' as const;
export const OAUTH_IV_BYTES = 12;
export const OAUTH_AUTH_TAG_BYTES = 16;
export const MAX_OAUTH_PLAINTEXT_BYTES = 4096;
export const MAX_OAUTH_ENVELOPE_LENGTH = 16_384;

// AAD is the UTF-8 bytes of this prefix followed by the immutable transaction
// ID or state hash supplied by the future transaction service.
const OAUTH_AAD_PREFIX = 'projexa-oauth-transaction:v1:';
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const HEX_DIGEST_PATTERN = /^[a-f0-9]{64}$/;
const PKCE_VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/;

export interface OAuthStateAndNonce {
  state: string;
  nonce: string;
}

export interface PkceParameters {
  verifier: string;
  challenge: string;
  method: typeof PKCE_METHOD;
}

export class OAuthCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OAuthCryptoError';
  }
}

function invalidCryptoInput(): OAuthCryptoError {
  return new OAuthCryptoError('Invalid OAuth cryptographic input');
}

function encodeBase64Url(value: Buffer): string {
  return value.toString('base64url');
}

function generateRandomToken(): string {
  return encodeBase64Url(randomBytes(OAUTH_RANDOM_BYTES));
}

export function generateOAuthRandomToken(): string {
  return generateRandomToken();
}

export function isCanonicalOAuthRandomToken(value: string): boolean {
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) return false;
  return Buffer.from(value, 'base64url').toString('base64url') === value;
}

export function generateOAuthStateAndNonce(): OAuthStateAndNonce {
  return {
    state: generateRandomToken(),
    nonce: generateRandomToken(),
  };
}

export function hashOAuthValue(value: string): string {
  if (!value || Buffer.byteLength(value, 'utf8') > 512) throw invalidCryptoInput();
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function verifyOAuthDigest(value: string, expectedDigest: string): boolean {
  if (!value || !HEX_DIGEST_PATTERN.test(expectedDigest)) return false;
  const actual = Buffer.from(hashOAuthValue(value), 'hex');
  const expected = Buffer.from(expectedDigest, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function calculatePkceChallenge(verifier: string): string {
  if (!PKCE_VERIFIER_PATTERN.test(verifier)) throw new OAuthCryptoError('Invalid PKCE verifier');
  return encodeBase64Url(createHash('sha256').update(verifier, 'ascii').digest());
}

export function generatePkceParameters(): PkceParameters {
  const verifier = generateRandomToken();
  return { verifier, challenge: calculatePkceChallenge(verifier), method: PKCE_METHOD };
}

export function buildOAuthAdditionalData(transactionBinding: string): Buffer {
  if (!/^[A-Za-z0-9:_-]{1,128}$/.test(transactionBinding)) throw invalidCryptoInput();
  return Buffer.from(`${OAUTH_AAD_PREFIX}${transactionBinding}`, 'utf8');
}

function decodeEncryptionKey(config: AuthConfig): Buffer {
  if (!config.oauth.enabled) throw new OAuthCryptoError('OAuth encryption is disabled');
  const key = Buffer.from(config.oauth.encryptionKeyBase64, 'base64');
  if (key.length !== 32 || key.toString('base64') !== config.oauth.encryptionKeyBase64) {
    throw new OAuthCryptoError('OAuth encryption is unavailable');
  }
  return key;
}

function decodeEnvelopeComponent(value: string): Buffer {
  if (!value || !BASE64URL_PATTERN.test(value) || value.includes('=')) throw invalidCryptoInput();
  const decoded = Buffer.from(value, 'base64url');
  if (encodeBase64Url(decoded) !== value) throw invalidCryptoInput();
  return decoded;
}

@Injectable()
export class OAuthCryptoService {
  constructor(@Inject(AUTH_CONFIG) private readonly config: AuthConfig) {}

  generateStateAndNonce(): OAuthStateAndNonce {
    return generateOAuthStateAndNonce();
  }

  generateBrowserBindingToken(): string {
    return generateOAuthRandomToken();
  }

  hash(value: string): string {
    return hashOAuthValue(value);
  }

  verifyDigest(value: string, expectedDigest: string): boolean {
    return verifyOAuthDigest(value, expectedDigest);
  }

  generatePkce(): PkceParameters {
    return generatePkceParameters();
  }

  encryptCodeVerifier(plaintext: string, transactionBinding: string): string {
    const key = decodeEncryptionKey(this.config);
    const plaintextBuffer = Buffer.from(plaintext, 'utf8');
    if (!plaintext || plaintextBuffer.length > MAX_OAUTH_PLAINTEXT_BYTES) throw invalidCryptoInput();

    const iv = randomBytes(OAUTH_IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(buildOAuthAdditionalData(transactionBinding));
    const ciphertext = Buffer.concat([cipher.update(plaintextBuffer), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [OAUTH_ENVELOPE_VERSION, encodeBase64Url(iv), encodeBase64Url(ciphertext), encodeBase64Url(tag)].join('.');
  }

  decryptCodeVerifier(envelope: string, transactionBinding: string): string {
    const key = decodeEncryptionKey(this.config);
    try {
      if (envelope.length > MAX_OAUTH_ENVELOPE_LENGTH) throw invalidCryptoInput();
      const parts = envelope.split('.');
      if (parts.length !== 4 || parts[0] !== OAUTH_ENVELOPE_VERSION) throw invalidCryptoInput();

      const iv = decodeEnvelopeComponent(parts[1]);
      const ciphertext = decodeEnvelopeComponent(parts[2]);
      const tag = decodeEnvelopeComponent(parts[3]);
      if (iv.length !== OAUTH_IV_BYTES || tag.length !== OAUTH_AUTH_TAG_BYTES || ciphertext.length === 0) {
        throw invalidCryptoInput();
      }

      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(buildOAuthAdditionalData(transactionBinding));
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      if (plaintext.length === 0 || plaintext.length > MAX_OAUTH_PLAINTEXT_BYTES) throw invalidCryptoInput();
      return plaintext.toString('utf8');
    } catch {
      throw new OAuthCryptoError('OAuth ciphertext could not be authenticated');
    }
  }
}
