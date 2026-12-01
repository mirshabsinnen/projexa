export const TEST_WEB_ORIGIN = 'http://localhost:3000';
export const TEST_CSRF_SIGNING_KEY =
  'projexa-e2e-csrf-signing-key-only-for-tests';

export function configureAuthTestEnvironment(
  env: NodeJS.ProcessEnv = process.env,
) {
  env.WEB_ORIGIN = TEST_WEB_ORIGIN;
  env.CSRF_SIGNING_KEY = TEST_CSRF_SIGNING_KEY;
}
