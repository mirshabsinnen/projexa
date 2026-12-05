import { AuthConfigurationError, isAllowedOrigin, loadAuthConfig } from './auth.config.js';

describe('loadAuthConfig', () => {
  const validEnv = {
    WEB_ORIGIN: 'http://localhost:3000',
    CSRF_SIGNING_KEY: 'a'.repeat(32),
  };

  it('loads the local configuration and fixed session lifetime', () => {
    expect(loadAuthConfig(validEnv)).toEqual({
      webOrigin: 'http://localhost:3000',
      csrfSigningKey: 'a'.repeat(32),
      sessionLifetimeSeconds: 2_592_000,
      isProduction: false,
      secureCookies: false,
      oauth: { enabled: false },
    });
  });

  it('keeps OAuth disabled when explicitly disabled', () => {
    expect(loadAuthConfig({ ...validEnv, GOOGLE_OAUTH_ENABLED: 'false' }).oauth).toEqual({ enabled: false });
  });

  it('loads a fully validated local OAuth configuration', () => {
    const config = loadAuthConfig({
      ...validEnv,
      GOOGLE_OAUTH_ENABLED: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'synthetic-client-id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'synthetic-client-secret',
      GOOGLE_OAUTH_REDIRECT_URI: 'http://localhost:3001/api/v1/auth/google/callback',
      OAUTH_ENCRYPTION_KEY: Buffer.from(Array.from({ length: 32 }, (_, index) => index + 1)).toString('base64'),
    });

    expect(config.oauth).toMatchObject({
      enabled: true,
      clientId: 'synthetic-client-id',
      clientSecret: 'synthetic-client-secret',
      redirectUri: 'http://localhost:3001/api/v1/auth/google/callback',
      transactionLifetimeSeconds: 600,
      recentAuthenticationWindowSeconds: 600,
      pkceMethod: 'S256',
      scopes: ['openid', 'email', 'profile'],
    });
  });

  it.each([
    ['missing origin', { ...validEnv, WEB_ORIGIN: undefined }],
    ['invalid origin', { ...validEnv, WEB_ORIGIN: 'localhost:3000' }],
    ['origin with a path', { ...validEnv, WEB_ORIGIN: 'http://localhost:3000/app' }],
    ['short signing key', { ...validEnv, CSRF_SIGNING_KEY: 'too-short' }],
    ['invalid feature flag', { ...validEnv, GOOGLE_OAUTH_ENABLED: 'yes' }],
    ['empty feature flag', { ...validEnv, GOOGLE_OAUTH_ENABLED: '' }],
  ])('rejects %s', (_caseName, env) => {
    expect(() => loadAuthConfig(env)).toThrow(AuthConfigurationError);
  });

  it.each([
    ['missing client ID', { GOOGLE_OAUTH_CLIENT_ID: undefined }],
    ['missing client secret', { GOOGLE_OAUTH_CLIENT_SECRET: undefined }],
    ['missing redirect URI', { GOOGLE_OAUTH_REDIRECT_URI: undefined }],
    ['missing encryption key', { OAUTH_ENCRYPTION_KEY: undefined }],
    ['whitespace-only client ID', { GOOGLE_OAUTH_CLIENT_ID: '   ' }],
    ['placeholder client ID', { GOOGLE_OAUTH_CLIENT_ID: 'replace-with-client-id' }],
    ['placeholder client secret', { GOOGLE_OAUTH_CLIENT_SECRET: '<client-secret>' }],
  ])('rejects enabled configuration with %s', (_caseName, overrides) => {
    expect(() => loadAuthConfig({
      ...validEnv,
      GOOGLE_OAUTH_ENABLED: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'synthetic-client-id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'synthetic-client-secret',
      GOOGLE_OAUTH_REDIRECT_URI: 'http://localhost:3001/api/v1/auth/google/callback',
      OAUTH_ENCRYPTION_KEY: Buffer.from(Array.from({ length: 32 }, (_, index) => index + 1)).toString('base64'),
      ...overrides,
    })).toThrow(AuthConfigurationError);
  });

  it.each([
    'http://localhost:3001/wrong/callback',
    'http://localhost:3001/api/v1/auth/google/callback?code=secret',
    'http://localhost:3001/api/v1/auth/google/callback#fragment',
    'http://user:pass@localhost:3001/api/v1/auth/google/callback',
    'http://malicious.example/api/v1/auth/google/callback',
    'https://*.example.com/api/v1/auth/google/callback',
  ])('rejects unsafe redirect URI %s', (redirectUri) => {
    expect(() => loadAuthConfig({
      ...validEnv,
      GOOGLE_OAUTH_ENABLED: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'synthetic-client-id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'synthetic-client-secret',
      GOOGLE_OAUTH_REDIRECT_URI: redirectUri,
      OAUTH_ENCRYPTION_KEY: Buffer.from(Array.from({ length: 32 }, (_, index) => index + 1)).toString('base64'),
    })).toThrow(AuthConfigurationError);
  });

  it('allows a production HTTPS callback and rejects production HTTP', () => {
    const base = {
      ...validEnv,
      NODE_ENV: 'production',
      WEB_ORIGIN: 'https://app.example.com',
      GOOGLE_OAUTH_ENABLED: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'synthetic-client-id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'synthetic-client-secret',
      OAUTH_ENCRYPTION_KEY: Buffer.from(Array.from({ length: 32 }, (_, index) => index + 1)).toString('base64'),
    };
    expect(loadAuthConfig({ ...base, GOOGLE_OAUTH_REDIRECT_URI: 'https://auth.example.com/api/v1/auth/google/callback' }).oauth.enabled).toBe(true);
    expect(loadAuthConfig({
      ...validEnv,
      NODE_ENV: 'staging',
      GOOGLE_OAUTH_ENABLED: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'synthetic-client-id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'synthetic-client-secret',
      GOOGLE_OAUTH_REDIRECT_URI: 'https://auth.example.com/api/v1/auth/google/callback',
      OAUTH_ENCRYPTION_KEY: Buffer.from(Array.from({ length: 32 }, (_, index) => index + 1)).toString('base64'),
    }).secureCookies).toBe(true);
    expect(() => loadAuthConfig({ ...base, GOOGLE_OAUTH_REDIRECT_URI: 'http://localhost:3001/api/v1/auth/google/callback' })).toThrow(AuthConfigurationError);
  });

  it.each([
    'not-base64',
    Buffer.from(Array.from({ length: 31 }, (_, index) => index + 1)).toString('base64'),
    Buffer.from(Array.from({ length: 33 }, (_, index) => index + 1)).toString('base64'),
    Buffer.alloc(32, 1).toString('base64'),
  ])('rejects invalid OAuth encryption key %s', (encryptionKey) => {
    expect(() => loadAuthConfig({
      ...validEnv,
      GOOGLE_OAUTH_ENABLED: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'synthetic-client-id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'synthetic-client-secret',
      GOOGLE_OAUTH_REDIRECT_URI: 'http://localhost:3001/api/v1/auth/google/callback',
      OAUTH_ENCRYPTION_KEY: encryptionKey,
    })).toThrow(AuthConfigurationError);
  });

  it('rejects reuse of the CSRF signing key when it is also canonical Base64', () => {
    const reusedKey = Buffer.from(Array.from({ length: 32 }, (_, index) => index + 1)).toString('base64');
    expect(() => loadAuthConfig({
      ...validEnv,
      CSRF_SIGNING_KEY: reusedKey,
      GOOGLE_OAUTH_ENABLED: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'synthetic-client-id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'synthetic-client-secret',
      GOOGLE_OAUTH_REDIRECT_URI: 'http://localhost:3001/api/v1/auth/google/callback',
      OAUTH_ENCRYPTION_KEY: reusedKey,
    })).toThrow(AuthConfigurationError);
  });

  it('does not disclose OAuth secrets in configuration errors', () => {
    const clientSecret = 'synthetic-client-secret-value';
    try {
      loadAuthConfig({
        ...validEnv,
        GOOGLE_OAUTH_ENABLED: 'true',
        GOOGLE_OAUTH_CLIENT_ID: 'synthetic-client-id',
        GOOGLE_OAUTH_CLIENT_SECRET: clientSecret,
        GOOGLE_OAUTH_REDIRECT_URI: 'http://malicious.example/api/v1/auth/google/callback',
        OAUTH_ENCRYPTION_KEY: Buffer.from(Array.from({ length: 32 }, (_, index) => index + 1)).toString('base64'),
      });
      throw new Error('Expected OAuth configuration validation to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(AuthConfigurationError);
      expect((error as Error).message).not.toContain(clientSecret);
    }
  });

  it('rejects HTTP origins in production', () => {
    expect(() =>
      loadAuthConfig({ ...validEnv, NODE_ENV: 'production' }),
    ).toThrow('WEB_ORIGIN must use HTTPS in production');
  });
});

describe('isAllowedOrigin', () => {
  it('allows only the exact configured origin', () => {
    expect(isAllowedOrigin('http://localhost:3000', 'http://localhost:3000')).toBe(true);
    expect(isAllowedOrigin('http://localhost:3000.evil.example', 'http://localhost:3000')).toBe(false);
    expect(isAllowedOrigin('http://malicious.example', 'http://localhost:3000')).toBe(false);
    expect(isAllowedOrigin(undefined, 'http://localhost:3000')).toBe(false);
  });
});
