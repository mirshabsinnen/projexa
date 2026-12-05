import { Inject, Injectable } from '@nestjs/common';
import { stringifySetCookie } from 'cookie';
import { AUTH_CONFIG } from './auth.config.js';
import type { AuthConfig } from './auth.config.js';
import { isCanonicalOAuthRandomToken, OAuthCryptoService } from './oauth-crypto.service.js';

export const OAUTH_BROWSER_BINDING_COOKIE = 'projexa_oauth_browser_binding';
export const OAUTH_BROWSER_BINDING_COOKIE_PATH = '/api/v1/auth/google';

type ParsedBindingCookie =
  | { status: 'missing' }
  | { status: 'invalid' }
  | { status: 'valid'; token: string };

export interface BrowserBindingIssue {
  token: string;
  cookie: string;
  reused: boolean;
}

function parseBindingCookie(header: string | undefined): ParsedBindingCookie {
  if (!header) return { status: 'missing' };

  let token: string | undefined;
  for (const segment of header.split(';')) {
    const part = segment.trim();
    if (!part) continue;
    const separator = part.indexOf('=');
    if (separator <= 0) return { status: 'invalid' };

    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (name !== OAUTH_BROWSER_BINDING_COOKIE) continue;
    if (token !== undefined || !value) return { status: 'invalid' };
    token = value;
  }

  if (token === undefined) return { status: 'missing' };
  return isCanonicalOAuthRandomToken(token)
    ? { status: 'valid', token }
    : { status: 'invalid' };
}

@Injectable()
export class OAuthBrowserBindingService {
  constructor(
    @Inject(AUTH_CONFIG) private readonly config: AuthConfig,
    private readonly crypto: OAuthCryptoService,
  ) {}

  issueOrReuse(cookieHeader: string | undefined): BrowserBindingIssue {
    this.ensureEnabled();
    const parsed = parseBindingCookie(cookieHeader);
    const token = parsed.status === 'valid' ? parsed.token : this.crypto.generateBrowserBindingToken();
    return {
      token,
      cookie: this.serializeCookie(token),
      reused: parsed.status === 'valid',
    };
  }

  verify(cookieHeader: string | undefined, expectedDigest: string): boolean {
    const parsed = parseBindingCookie(cookieHeader);
    return parsed.status === 'valid' && this.crypto.verifyDigest(parsed.token, expectedDigest);
  }

  clearCookie(): string {
    return stringifySetCookie({
      name: OAUTH_BROWSER_BINDING_COOKIE,
      value: '',
      httpOnly: true,
      secure: this.config.secureCookies,
      sameSite: 'lax',
      path: OAUTH_BROWSER_BINDING_COOKIE_PATH,
      maxAge: 0,
    });
  }

  hash(token: string): string {
    this.ensureEnabled();
    if (!isCanonicalOAuthRandomToken(token)) throw new Error('Invalid OAuth browser binding token');
    return this.crypto.hash(token);
  }

  private ensureEnabled(): void {
    if (!this.config.oauth.enabled) throw new Error('OAuth browser binding is disabled');
  }

  private serializeCookie(token: string): string {
    return stringifySetCookie({
      name: OAUTH_BROWSER_BINDING_COOKIE,
      value: token,
      httpOnly: true,
      secure: this.config.secureCookies,
      sameSite: 'lax',
      path: OAUTH_BROWSER_BINDING_COOKIE_PATH,
      maxAge: this.config.oauth.enabled ? this.config.oauth.transactionLifetimeSeconds : 600,
    });
  }
}
