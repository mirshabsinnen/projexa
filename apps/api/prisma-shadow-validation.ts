type ExpectedDatabase = {
  name: string;
  label: string;
};

const EXPECTED = Object.freeze({
  host: '127.0.0.1',
  port: '55433',
  role: 'projexa_test',
  integration: { name: 'projexa_test', label: 'integration' } satisfies ExpectedDatabase,
  shadow: { name: 'projexa_shadow', label: 'shadow' } satisfies ExpectedDatabase,
});

export interface MigrationDiffDatabaseUrls {
  databaseUrl: string;
  shadowDatabaseUrl: string;
}

function validateUrl(
  rawUrl: string | undefined,
  expected: ExpectedDatabase,
): string {
  if (!rawUrl) {
    throw new Error(
      `${expected.label === 'integration' ? 'DATABASE_URL_TEST' : 'SHADOW_DATABASE_URL'} is required; refusing to configure migration diff`,
    );
  }

  let parsed: URL;
  let databaseName: string;
  try {
    parsed = new URL(rawUrl);
    databaseName = decodeURIComponent(parsed.pathname.slice(1));
  } catch {
    throw new Error(`${expected.label} database URL is not valid`);
  }

  if (
    !['postgresql:', 'postgres:'].includes(parsed.protocol) ||
    parsed.hostname !== EXPECTED.host ||
    parsed.port !== EXPECTED.port ||
    parsed.username !== EXPECTED.role ||
    databaseName !== expected.name ||
    !parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error(
      `${expected.label} database URL must target ${expected.name} at ${EXPECTED.host}:${EXPECTED.port} as ${EXPECTED.role} without connection parameters`,
    );
  }

  return rawUrl;
}

export function getValidatedMigrationDiffUrls(
  env: NodeJS.ProcessEnv = process.env,
): MigrationDiffDatabaseUrls {
  const databaseUrl = env.DATABASE_URL_TEST;
  const shadowDatabaseUrl = env.SHADOW_DATABASE_URL;

  if (databaseUrl && shadowDatabaseUrl && databaseUrl === shadowDatabaseUrl) {
    throw new Error(
      'DATABASE_URL_TEST and SHADOW_DATABASE_URL must target different databases',
    );
  }

  return {
    databaseUrl: validateUrl(databaseUrl, EXPECTED.integration),
    shadowDatabaseUrl: validateUrl(shadowDatabaseUrl, EXPECTED.shadow),
  };
}

