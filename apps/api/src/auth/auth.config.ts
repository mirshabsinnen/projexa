export const AUTH_CONFIG = Symbol('AUTH_CONFIG');

const GOOGLE_CALLBACK_PATH = '/api/v1/auth/google/callback';
const OAUTH_TRANSACTION_LIFETIME_SECONDS = 10 * 60;
const RECENT_AUTHENTICATION_WINDOW_SECONDS = 10 * 60;
const OAUTH_PKCE_METHOD = 'S256';
const OAUTH_SCOPES = ['openid', 'email', 'profile'] as const;

export interface DisabledOAuthConfig {
  enabled: false;
}

export interface EnabledOAuthConfig {
  enabled: true;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  encryptionKeyBase64: string;
  transactionLifetimeSeconds: typeof OAUTH_TRANSACTION_LIFETIME_SECONDS;
  recentAuthenticationWindowSeconds: typeof RECENT_AUTHENTICATION_WINDOW_SECONDS;
  pkceMethod: typeof OAUTH_PKCE_METHOD;
  scopes: typeof OAUTH_SCOPES;
}

export type OAuthConfig = DisabledOAuthConfig | EnabledOAuthConfig;

export interface AuthConfig {
  webOrigin: string;
  csrfSigningKey: string;
  sessionLifetimeSeconds: number;
  isProduction: boolean;
  secureCookies: boolean;
  oauth: OAuthConfig;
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

function isObviousPlaceholder(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return (
    normalized.includes('<') ||
    normalized.includes('>') ||
    normalized.includes('replace-with') ||
    normalized.includes('replace_me') ||
    normalized.includes('replace-me') ||
    normalized.includes('your-') ||
    normalized.includes('your_') ||
    normalized.includes('changeme') ||
    normalized.includes('placeholder')
  );
}

function parseOAuthEnabled(env: NodeJS.ProcessEnv): boolean {
  const rawValue = env.GOOGLE_OAUTH_ENABLED;
  if (rawValue === undefined) return false;
  const raw = rawValue.trim().toLowerCase();
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new AuthConfigurationError(
    'GOOGLE_OAUTH_ENABLED must be exactly true or false when provided',
  );
}

function validateRequiredOAuthValue(name: string, value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new AuthConfigurationError(`${name} is required when Google OAuth is enabled`);
  }
  if (isObviousPlaceholder(trimmed)) {
    throw new AuthConfigurationError(`${name} must not be a placeholder`);
  }
  return trimmed;
}

function validateOAuthRedirectUri(value: string, nodeEnvironment: string | undefined): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new AuthConfigurationError('GOOGLE_OAUTH_REDIRECT_URI must be a valid absolute URL');
  }

  if (
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.hostname.includes('*') ||
    parsed.pathname !== GOOGLE_CALLBACK_PATH
  ) {
    throw new AuthConfigurationError(
      'GOOGLE_OAUTH_REDIRECT_URI must use the approved callback path without credentials, query, or fragment',
    );
  }

  if (nodeEnvironment === 'production' && parsed.protocol !== 'https:') {
    throw new AuthConfigurationError(
      'GOOGLE_OAUTH_REDIRECT_URI must use HTTPS in production',
    );
  }

  if (parsed.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) {
    throw new AuthConfigurationError(
      'HTTP Google OAuth callbacks are allowed only on loopback hosts',
    );
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new AuthConfigurationError(
      'GOOGLE_OAUTH_REDIRECT_URI must use HTTP or HTTPS',
    );
  }

  return parsed.toString();
}

function validateOAuthEncryptionKey(value: string, csrfSigningKey: string): string {
  if (isObviousPlaceholder(value) || value !== value.trim()) {
    throw new AuthConfigurationError(
      'OAUTH_ENCRYPTION_KEY must be canonical Base64 and must not be a placeholder',
    );
  }

  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new AuthConfigurationError('OAUTH_ENCRYPTION_KEY must be canonical Base64');
  }

  const decoded = Buffer.from(value, 'base64');
  if (decoded.length !== 32 || decoded.toString('base64') !== value) {
    throw new AuthConfigurationError(
      'OAUTH_ENCRYPTION_KEY must decode to exactly 32 bytes of canonical Base64',
    );
  }

  if (value === csrfSigningKey || decoded.every((byte) => byte === decoded[0])) {
    throw new AuthConfigurationError(
      'OAUTH_ENCRYPTION_KEY must be independent and non-placeholder key material',
    );
  }

  return value;
}

function loadOAuthConfig(env: NodeJS.ProcessEnv, csrfSigningKey: string): OAuthConfig {
  if (!parseOAuthEnabled(env)) return { enabled: false };

  const clientId = validateRequiredOAuthValue('GOOGLE_OAUTH_CLIENT_ID', env.GOOGLE_OAUTH_CLIENT_ID);
  const clientSecret = validateRequiredOAuthValue('GOOGLE_OAUTH_CLIENT_SECRET', env.GOOGLE_OAUTH_CLIENT_SECRET);
  const redirectUri = validateOAuthRedirectUri(
    validateRequiredOAuthValue('GOOGLE_OAUTH_REDIRECT_URI', env.GOOGLE_OAUTH_REDIRECT_URI),
    env.NODE_ENV,
  );
  const encryptionKeyBase64 = validateOAuthEncryptionKey(
    validateRequiredOAuthValue('OAUTH_ENCRYPTION_KEY', env.OAUTH_ENCRYPTION_KEY),
    csrfSigningKey,
  );

  return {
    enabled: true,
    clientId,
    clientSecret,
    redirectUri,
    encryptionKeyBase64,
    transactionLifetimeSeconds: OAUTH_TRANSACTION_LIFETIME_SECONDS,
    recentAuthenticationWindowSeconds: RECENT_AUTHENTICATION_WINDOW_SECONDS,
    pkceMethod: OAUTH_PKCE_METHOD,
    scopes: OAUTH_SCOPES,
  };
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

  const oauth = loadOAuthConfig(env, csrfSigningKey);
  const secureCookies =
    parsedOrigin.protocol === 'https:' ||
    env.NODE_ENV === 'production' ||
    (oauth.enabled && new URL(oauth.redirectUri).protocol === 'https:');

  return {
    webOrigin: parsedOrigin.origin,
    csrfSigningKey,
    sessionLifetimeSeconds: 30 * 24 * 60 * 60,
    isProduction: env.NODE_ENV === 'production',
    secureCookies,
    oauth,
  };
}
