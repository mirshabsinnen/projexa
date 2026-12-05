import { describe, expect, it } from 'vitest';
import {
  configureAuthTestEnvironment,
  TEST_CSRF_SIGNING_KEY,
  TEST_WEB_ORIGIN,
} from './e2e-config.js';
import { loadAuthConfig } from '../../src/auth/auth.config.js';

describe('e2e test auth configuration', () => {
  it('configures deterministic isolated auth values before application startup', () => {
    const env: NodeJS.ProcessEnv = {};
    configureAuthTestEnvironment(env);

    expect(env.WEB_ORIGIN).toBe(TEST_WEB_ORIGIN);
    expect(env.CSRF_SIGNING_KEY).toBe(TEST_CSRF_SIGNING_KEY);
    expect(loadAuthConfig(env)).toEqual({
      webOrigin: TEST_WEB_ORIGIN,
      csrfSigningKey: TEST_CSRF_SIGNING_KEY,
      sessionLifetimeSeconds: 30 * 24 * 60 * 60,
      isProduction: false,
      secureCookies: false,
      oauth: { enabled: false },
    });
  });
});
