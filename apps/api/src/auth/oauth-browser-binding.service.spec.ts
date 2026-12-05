import { describe, expect, it } from 'vitest';
import type { AuthConfig } from './auth.config.js';
import {
  OAUTH_BROWSER_BINDING_COOKIE,
  OAUTH_BROWSER_BINDING_COOKIE_PATH,
  OAuthBrowserBindingService,
} from './oauth-browser-binding.service.js';
import { OAuthCryptoService } from './oauth-crypto.service.js';

const encryptionKey = Buffer.from(Array.from({ length: 32 }, (_, index) => index + 1)).toString('base64');

function createConfig(isProduction: boolean): AuthConfig {
  return {
    webOrigin: isProduction ? 'https://app.example.com' : 'http://localhost:3000',
    csrfSigningKey: 'synthetic-csrf-signing-key',
    sessionLifetimeSeconds: 2_592_000,
    isProduction,
    secureCookies: isProduction,
    oauth: {
      enabled: true,
      clientId: 'synthetic-client-id',
      clientSecret: 'synthetic-client-secret',
      redirectUri: isProduction
        ? 'https://api.example.com/api/v1/auth/google/callback'
        : 'http://localhost:3001/api/v1/auth/google/callback',
      encryptionKeyBase64: encryptionKey,
      transactionLifetimeSeconds: 600,
      recentAuthenticationWindowSeconds: 600,
      pkceMethod: 'S256',
      scopes: ['openid', 'email', 'profile'],
    },
  };
}

function createService(isProduction = false) {
  const config = createConfig(isProduction);
  return new OAuthBrowserBindingService(config, new OAuthCryptoService(config));
}

function cookieValue(setCookie: string): string {
  return setCookie.slice(setCookie.indexOf('=') + 1).split(';', 1)[0];
}

describe('OAuthBrowserBindingService', () => {
  it('issues an independent canonical 43-character binding token and digest', () => {
    const service = createService();
    const issued = service.issueOrReuse(undefined);
    const token = cookieValue(issued.cookie);

    expect(issued.reused).toBe(false);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(service.hash(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(service.verify(`${OAUTH_BROWSER_BINDING_COOKIE}=${token}`, service.hash(token))).toBe(true);
  });

  it('reuses and renews a valid cookie without changing its token', () => {
    const service = createService();
    const first = service.issueOrReuse(undefined);
    const token = cookieValue(first.cookie);
    const second = service.issueOrReuse(`${OAUTH_BROWSER_BINDING_COOKIE}=${token}`);

    expect(second.reused).toBe(true);
    expect(cookieValue(second.cookie)).toBe(token);
    expect(second.cookie).toContain('Max-Age=600');
  });

  it.each([
    undefined,
    '',
    `${OAUTH_BROWSER_BINDING_COOKIE}=short`,
    `${OAUTH_BROWSER_BINDING_COOKIE}=${'A'.repeat(44)}`,
    `${OAUTH_BROWSER_BINDING_COOKIE}=%41${'A'.repeat(42)}`,
    `${OAUTH_BROWSER_BINDING_COOKIE}=A==`,
  ])('rejects missing or malformed callback cookie values: %s', (header) => {
    const service = createService();
    expect(service.verify(header, 'a'.repeat(64))).toBe(false);
  });

  it('rejects duplicate binding cookies instead of choosing one', () => {
    const service = createService();
    const issued = service.issueOrReuse(undefined);
    const token = cookieValue(issued.cookie);
    expect(service.verify(
      `${OAUTH_BROWSER_BINDING_COOKIE}=${token}; ${OAUTH_BROWSER_BINDING_COOKIE}=${token}`,
      service.hash(token),
    )).toBe(false);
    expect(service.issueOrReuse(`${OAUTH_BROWSER_BINDING_COOKIE}=${token}; ${OAUTH_BROWSER_BINDING_COOKIE}=other`).reused).toBe(false);
  });

  it('uses the localhost cookie policy without a Domain attribute', () => {
    const cookie = createService().issueOrReuse(undefined).cookie;
    expect(cookie).toContain(`${OAUTH_BROWSER_BINDING_COOKIE}=`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain(`Path=${OAUTH_BROWSER_BINDING_COOKIE_PATH}`);
    expect(cookie).toContain('Max-Age=600');
    expect(cookie).not.toContain('Secure');
    expect(cookie).not.toContain('Domain=');
  });

  it('uses Secure in production and matches attributes when clearing', () => {
    const service = createService(true);
    const cookie = service.issueOrReuse(undefined).cookie;
    const cleared = service.clearCookie();
    expect(cookie).toContain('Secure');
    expect(cleared).toContain('Secure');
    expect(cleared).toContain('HttpOnly');
    expect(cleared).toContain('SameSite=Lax');
    expect(cleared).toContain(`Path=${OAUTH_BROWSER_BINDING_COOKIE_PATH}`);
    expect(cleared).toContain('Max-Age=0');
    expect(cleared).not.toContain('Domain=');
  });

  it('supports multiple transactions through stable binding reuse', () => {
    const service = createService();
    const first = service.issueOrReuse(undefined);
    const token = cookieValue(first.cookie);
    const digest = service.hash(token);
    const second = service.issueOrReuse(`${OAUTH_BROWSER_BINDING_COOKIE}=${token}`);
    expect(second.reused).toBe(true);
    expect(service.verify(`${OAUTH_BROWSER_BINDING_COOKIE}=${token}`, digest)).toBe(true);
  });

  it('fails safely when OAuth is disabled and does not require a key', () => {
    const config = { ...createConfig(false), oauth: { enabled: false as const } };
    const service = new OAuthBrowserBindingService(config, new OAuthCryptoService(config));
    expect(() => service.issueOrReuse(undefined)).toThrow('OAuth browser binding is disabled');
    expect(service.verify(undefined, 'a'.repeat(64))).toBe(false);
  });

  it('does not disclose token values in malformed-token errors', () => {
    const service = createService();
    const token = 'secret-browser-binding';
    let captured: unknown;
    try {
      service.hash(token);
    } catch (error) {
      captured = error;
    }
    expect(captured).toBeInstanceOf(Error);
    expect((captured as Error).message).not.toContain(token);
  });
});
