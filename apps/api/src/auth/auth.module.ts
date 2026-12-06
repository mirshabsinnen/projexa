import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AUTH_CONFIG, loadAuthConfig } from './auth.config.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { CsrfService } from './csrf.service.js';
import { PasswordHashService } from './password-hash.service.js';
import { SessionTokenService } from './session-token.service.js';
import { OAuthCryptoService } from './oauth-crypto.service.js';
import { OAuthBrowserBindingService } from './oauth-browser-binding.service.js';
import { OAuthTransactionService } from './oauth-transaction.service.js';
import { GoogleOAuthService } from './google-oauth.service.js';
import { OAuthRateLimitService } from './oauth-rate-limit.service.js';
import { AuthGuard } from './auth.guard.js';

@Module({
  imports: [PrismaModule],
  controllers: [AuthController],
  providers: [
    {
      provide: AUTH_CONFIG,
      useFactory: () => loadAuthConfig(),
    },
    AuthService,
    CsrfService,
    PasswordHashService,
    SessionTokenService,
    OAuthCryptoService,
    OAuthBrowserBindingService,
    OAuthTransactionService,
    GoogleOAuthService,
    OAuthRateLimitService,
    AuthGuard,
  ],
  exports: [AUTH_CONFIG, AuthService, CsrfService, AuthGuard, PasswordHashService, SessionTokenService, OAuthCryptoService, OAuthBrowserBindingService, OAuthTransactionService, GoogleOAuthService],
})
export class AuthModule {}
