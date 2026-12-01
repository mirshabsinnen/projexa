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
    });
  });

  it.each([
    ['missing origin', { ...validEnv, WEB_ORIGIN: undefined }],
    ['invalid origin', { ...validEnv, WEB_ORIGIN: 'localhost:3000' }],
    ['origin with a path', { ...validEnv, WEB_ORIGIN: 'http://localhost:3000/app' }],
    ['short signing key', { ...validEnv, CSRF_SIGNING_KEY: 'too-short' }],
  ])('rejects %s', (_caseName, env) => {
    expect(() => loadAuthConfig(env)).toThrow(AuthConfigurationError);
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
