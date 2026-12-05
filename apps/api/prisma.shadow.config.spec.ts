import { describe, expect, it } from 'vitest';
import { getValidatedMigrationDiffUrls } from './prisma-shadow-validation.js';

const password = 'encoded%40password';
const integrationUrl =
  `postgresql://projexa_test:${password}@127.0.0.1:55433/projexa_test`;
const shadowUrl =
  `postgresql://projexa_test:${password}@127.0.0.1:55433/projexa_shadow`;

describe('migration diff database configuration', () => {
  it('accepts distinct isolated integration and shadow URLs', () => {
    expect(
      getValidatedMigrationDiffUrls({
        DATABASE_URL_TEST: integrationUrl,
        SHADOW_DATABASE_URL: shadowUrl,
      }),
    ).toEqual({ databaseUrl: integrationUrl, shadowDatabaseUrl: shadowUrl });
  });

  it('rejects identical main and shadow URLs', () => {
    expect(() =>
      getValidatedMigrationDiffUrls({
        DATABASE_URL_TEST: integrationUrl,
        SHADOW_DATABASE_URL: integrationUrl,
      }),
    ).toThrow('must target different databases');
  });

  it('rejects swapped database URLs', () => {
    expect(() =>
      getValidatedMigrationDiffUrls({
        DATABASE_URL_TEST: shadowUrl,
        SHADOW_DATABASE_URL: integrationUrl,
      }),
    ).toThrow('integration database URL must target projexa_test');
  });

  it.each([
    ['development database', 'postgresql://projexa_test:password@127.0.0.1:5433/projexa_db'],
    ['wrong host', 'postgresql://projexa_test:password@localhost:55433/projexa_test'],
    ['wrong port', 'postgresql://projexa_test:password@127.0.0.1:5433/projexa_test'],
    ['wrong role', 'postgresql://postgres:password@127.0.0.1:55433/projexa_test'],
    ['missing password', 'postgresql://projexa_test@127.0.0.1:55433/projexa_test'],
    ['unsafe query parameter', 'postgresql://projexa_test:password@127.0.0.1:55433/projexa_test?sslmode=require'],
  ])('rejects %s', (_, unsafeUrl) => {
    expect(() =>
      getValidatedMigrationDiffUrls({
        DATABASE_URL_TEST: unsafeUrl,
        SHADOW_DATABASE_URL: shadowUrl,
      }),
    ).toThrow();
  });

  it('rejects missing required variables and never falls back to DATABASE_URL', () => {
    expect(() =>
      getValidatedMigrationDiffUrls({
        DATABASE_URL: integrationUrl,
        SHADOW_DATABASE_URL: shadowUrl,
      }),
    ).toThrow('DATABASE_URL_TEST is required');

    expect(() =>
      getValidatedMigrationDiffUrls({ DATABASE_URL_TEST: integrationUrl }),
    ).toThrow('SHADOW_DATABASE_URL is required');
  });
});
