export const TEST_WEB_ORIGIN = 'http://localhost:3000';
export const TEST_CSRF_SIGNING_KEY =
  'projexa-e2e-csrf-signing-key-only-for-tests';
export const TEST_OAUTH_ENCRYPTION_KEY = Buffer.from(
  Array.from({ length: 32 }, (_, index) => index + 1),
).toString('base64');

export function configureAuthTestEnvironment(
  env: NodeJS.ProcessEnv = process.env,
) {
  env.WEB_ORIGIN = TEST_WEB_ORIGIN;
  env.CSRF_SIGNING_KEY = TEST_CSRF_SIGNING_KEY;
}

export function configureOAuthTestEnvironment(
  env: NodeJS.ProcessEnv = process.env,
) {
  configureAuthTestEnvironment(env);
  env.GOOGLE_OAUTH_ENABLED = 'true';
  env.GOOGLE_OAUTH_CLIENT_ID = 'synthetic-oauth-client-id';
  env.GOOGLE_OAUTH_CLIENT_SECRET = 'synthetic-oauth-client-secret';
  env.GOOGLE_OAUTH_REDIRECT_URI = 'http://localhost:3001/api/v1/auth/google/callback';
  env.OAUTH_ENCRYPTION_KEY = TEST_OAUTH_ENCRYPTION_KEY;
}
