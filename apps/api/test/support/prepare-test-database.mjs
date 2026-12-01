import { spawn as nodeSpawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { validateTestDatabase } from './test-database.mjs';

const require = createRequire(import.meta.url);
const prismaCliPath = require.resolve('prisma/build/index.js');

export function buildTestDatabaseEnvironment(testDatabaseUrl, parentEnv = process.env) {
  const childEnv = { ...parentEnv };
  delete childEnv.DATABASE_URL;
  delete childEnv.DATABASE_URL_TEST;
  childEnv.DATABASE_URL = testDatabaseUrl;
  return childEnv;
}

export function launchPrismaMigrations(
  testDatabaseUrl,
  {
    spawnImpl = nodeSpawn,
    cwd = process.cwd(),
    parentEnv = process.env,
    prismaPath = prismaCliPath,
  } = {},
) {
  const child = spawnImpl(
    process.execPath,
    [prismaPath, 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'],
    {
      cwd,
      env: buildTestDatabaseEnvironment(testDatabaseUrl, parentEnv),
      stdio: 'inherit',
    },
  );

  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
}

export async function prepareTestDatabase({ validate = validateTestDatabase, ...options } = {}) {
  const testDatabaseUrl = await validate();
  return launchPrismaMigrations(testDatabaseUrl, options);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { code, signal } = await prepareTestDatabase();
    if (signal) process.kill(process.pid, signal);
    process.exitCode = code ?? 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
