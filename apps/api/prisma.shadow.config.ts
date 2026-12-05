import { defineConfig } from 'prisma/config';
import { getValidatedMigrationDiffUrls } from './prisma-shadow-validation.js';

const { databaseUrl, shadowDatabaseUrl } = getValidatedMigrationDiffUrls();

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: databaseUrl,
    shadowDatabaseUrl,
  },
});
