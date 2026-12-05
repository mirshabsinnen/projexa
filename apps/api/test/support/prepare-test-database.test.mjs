import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import {
  buildTestDatabaseEnvironment,
  launchPrismaMigrations,
  prepareTestDatabase,
} from './prepare-test-database.mjs';

const testUrl = 'postgresql://projexa_test:encoded%40password@127.0.0.1:55433/projexa_test';

void test('launches the Prisma JavaScript entry point with only the validated test URL', async () => {
  const child = new EventEmitter();
  let invocation;

  const resultPromise = launchPrismaMigrations(testUrl, {
    cwd: 'offline-test-cwd',
    parentEnv: {
      DATABASE_URL: 'development-url',
      DATABASE_URL_TEST: 'test-url-with-credentials',
      KEEP_ME: 'yes',
    },
    spawnImpl: (...args) => {
      invocation = args;
      return child;
    },
  });

  child.emit('exit', 0, null);
  assert.deepEqual(await resultPromise, { code: 0, signal: null });
  assert.equal(invocation[0], process.execPath);
  assert.match(invocation[1][0], /[\\/]node_modules[\\/]prisma[\\/]build[\\/]index\.js$/);
  assert.deepEqual(invocation[1].slice(1), [
    'migrate',
    'deploy',
    '--schema',
    'prisma/schema.prisma',
  ]);
  assert.equal(invocation[2].cwd, 'offline-test-cwd');
  assert.equal(invocation[2].env.DATABASE_URL, testUrl);
  assert.equal(invocation[2].env.KEEP_ME, 'yes');
  assert.equal('DATABASE_URL_TEST' in invocation[2].env, false);
});

void test('does not launch Prisma when test-database validation fails', async () => {
  let spawnCalled = false;
  await assert.rejects(
    prepareTestDatabase({
      validate: async () => {
        throw new Error('offline validation failure');
      },
      spawnImpl: () => {
        spawnCalled = true;
        return new EventEmitter();
      },
    }),
    /offline validation failure/,
  );
  assert.equal(spawnCalled, false);
});

void test('propagates child-process errors', async () => {
  const child = new EventEmitter();
  const resultPromise = launchPrismaMigrations(testUrl, {
    spawnImpl: () => child,
  });
  const spawnError = new Error('spawn failed');
  child.emit('error', spawnError);
  await assert.rejects(resultPromise, (error) => error === spawnError);
});

void test('removes the development URL before constructing the child environment', () => {
  const environment = buildTestDatabaseEnvironment(testUrl, {
    DATABASE_URL: 'development-url',
    OTHER_VALUE: 'preserved',
  });
  assert.deepEqual(environment, {
    DATABASE_URL: testUrl,
    OTHER_VALUE: 'preserved',
  });
});
