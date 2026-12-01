import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { AUTH_CONFIG } from './auth.config.js';
import type { AuthConfig } from './auth.config.js';

export type CsrfScope = 'anonymous' | 'session';

interface CsrfPayload {
  v: 1;
  scope: CsrfScope;
  binding: string;
  iat: number;
  exp: number;
  nonce: string;
}

export const CSRF_BOOTSTRAP_COOKIE = 'projexa_csrf_bootstrap';

@Injectable()
export class CsrfService {
  constructor(@Inject(AUTH_CONFIG) private readonly config: AuthConfig) {}

  issue(scope: CsrfScope, binding: string, lifetimeSeconds: number): string {
    const now = Math.floor(Date.now() / 1000);
    const payload: CsrfPayload = {
      v: 1,
      scope,
      binding,
      iat: now,
      exp: now + lifetimeSeconds,
      nonce: randomBytes(16).toString('base64url'),
    };
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = this.sign(encodedPayload);
    return `${encodedPayload}.${signature}`;
  }

  validate(token: string, scope: CsrfScope, binding: string): boolean {
    try {
      if (token.length > 2048) return false;
      const parts = token.split('.');
      if (parts.length !== 2 || !parts[0] || !parts[1]) return false;

      const [encodedPayload, encodedSignature] = parts;
      const expectedSignature = this.sign(encodedPayload);
      const actualSignature = Buffer.from(encodedSignature, 'base64url');
      const expected = Buffer.from(expectedSignature, 'base64url');
      if (
        actualSignature.length !== expected.length ||
        !timingSafeEqual(actualSignature, expected)
      ) {
        return false;
      }

      const payload = JSON.parse(
        Buffer.from(encodedPayload, 'base64url').toString('utf8'),
      ) as Partial<CsrfPayload>;
      const now = Math.floor(Date.now() / 1000);
      return (
        payload.v === 1 &&
        payload.scope === scope &&
        payload.binding === binding &&
        typeof payload.iat === 'number' &&
        typeof payload.exp === 'number' &&
        payload.iat <= now + 5 &&
        payload.exp > now &&
        typeof payload.nonce === 'string' &&
        payload.nonce.length > 0
      );
    } catch {
      return false;
    }
  }

  private sign(encodedPayload: string): string {
    return createHmac('sha256', this.config.csrfSigningKey)
      .update(encodedPayload, 'utf8')
      .digest('base64url');
  }
}
