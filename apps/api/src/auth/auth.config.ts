export const AUTH_CONFIG = Symbol('AUTH_CONFIG');

export interface AuthConfig {
  webOrigin: string;
  csrfSigningKey: string;
  sessionLifetimeSeconds: number;
}

export function isAllowedOrigin(
  requestOrigin: string | undefined,
  configuredOrigin: string,
): boolean {
  return requestOrigin === configuredOrigin;
}

export class AuthConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthConfigurationError';
  }
}

export function loadAuthConfig(
  env: NodeJS.ProcessEnv = process.env,
): AuthConfig {
  const webOrigin = env.WEB_ORIGIN?.trim();
  if (!webOrigin) {
    throw new AuthConfigurationError('WEB_ORIGIN is required');
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(webOrigin);
  } catch {
    throw new AuthConfigurationError('WEB_ORIGIN must be a valid URL');
  }

  if (
    !['http:', 'https:'].includes(parsedOrigin.protocol) ||
    parsedOrigin.username ||
    parsedOrigin.password ||
    parsedOrigin.pathname !== '/' ||
    parsedOrigin.search ||
    parsedOrigin.hash
  ) {
    throw new AuthConfigurationError(
      'WEB_ORIGIN must be an origin without credentials, path, query, or fragment',
    );
  }

  const csrfSigningKey = env.CSRF_SIGNING_KEY;
  if (!csrfSigningKey || Buffer.byteLength(csrfSigningKey, 'utf8') < 32) {
    throw new AuthConfigurationError(
      'CSRF_SIGNING_KEY must contain at least 32 bytes',
    );
  }

  if (env.NODE_ENV === 'production' && parsedOrigin.protocol !== 'https:') {
    throw new AuthConfigurationError(
      'WEB_ORIGIN must use HTTPS in production',
    );
  }

  return {
    webOrigin: parsedOrigin.origin,
    csrfSigningKey,
    sessionLifetimeSeconds: 30 * 24 * 60 * 60,
  };
}
