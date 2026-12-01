import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AUTH_CONFIG, loadAuthConfig } from './auth.config.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { CsrfService } from './csrf.service.js';
import { PasswordHashService } from './password-hash.service.js';
import { SessionTokenService } from './session-token.service.js';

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
  ],
  exports: [AUTH_CONFIG, PasswordHashService, SessionTokenService],
})
export class AuthModule {}
