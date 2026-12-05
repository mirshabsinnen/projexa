import { describe, expect, it } from 'vitest';
import { GoogleOAuthService } from './google-oauth.service.js';
import { OAuthCryptoService } from './oauth-crypto.service.js';
import { OAuthTransactionService } from './oauth-transaction.service.js';
import { SessionTokenService } from './session-token.service.js';

const disabledConfig = {
  webOrigin: 'http://localhost:3000',
  csrfSigningKey: 'a'.repeat(32),
  sessionLifetimeSeconds: 30 * 24 * 60 * 60,
  isProduction: false,
  secureCookies: false,
  oauth: { enabled: false as const },
};

describe('GoogleOAuthService', () => {
  it('does not initiate provider work when OAuth is disabled', async () => {
    const service = new GoogleOAuthService(
      {} as never,
      {} as OAuthTransactionService,
      {} as OAuthCryptoService,
      new SessionTokenService(),
      disabledConfig,
    );

    expect(service.isEnabled()).toBe(false);
    await expect(service.initiateSignIn()).rejects.toThrow('Google OAuth is disabled');
  });
});
