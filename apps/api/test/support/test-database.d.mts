export interface TestDatabaseIdentity {
  database_name: string;
  role: string;
  server_port: number;
  is_superuser: boolean;
  can_create_database: boolean;
  can_create_role: boolean;
  can_replicate: boolean;
  can_bypass_rls: boolean;
  owns_test_database: boolean;
}

export function getValidatedTestUrl(env?: NodeJS.ProcessEnv): string;
export function validateConnectedTestDatabase(
  rawUrl: string,
): Promise<TestDatabaseIdentity>;
export function validateTestDatabase(env?: NodeJS.ProcessEnv): Promise<string>;
