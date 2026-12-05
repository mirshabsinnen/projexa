import { validateTestDatabase } from './test-database.mjs';
import { configureAuthTestEnvironment } from './e2e-config.js';

configureAuthTestEnvironment();
const testDatabaseUrl = await validateTestDatabase();
process.env.DATABASE_URL = testDatabaseUrl;
