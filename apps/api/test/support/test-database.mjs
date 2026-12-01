import pg from 'pg';

const EXPECTED = Object.freeze({
  databaseName: 'projexa_test',
  host: '127.0.0.1',
  clientPort: '55433',
  serverPort: 5432,
  role: 'projexa_test',
});

export function getValidatedTestUrl(env = process.env) {
  const rawUrl = env.DATABASE_URL_TEST;
  if (!rawUrl) {
    throw new Error('DATABASE_URL_TEST is required; refusing to use DATABASE_URL');
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('DATABASE_URL_TEST is not a valid PostgreSQL URL');
  }

  const databaseName = decodeURIComponent(parsed.pathname.slice(1));
  if (
    parsed.protocol !== 'postgresql:' &&
    parsed.protocol !== 'postgres:'
  ) {
    throw new Error('DATABASE_URL_TEST must use PostgreSQL');
  }
  if (
    databaseName !== EXPECTED.databaseName ||
    parsed.hostname !== EXPECTED.host ||
    parsed.port !== EXPECTED.clientPort ||
    parsed.username !== EXPECTED.role
  ) {
    throw new Error('DATABASE_URL_TEST does not match the test database allowlist');
  }

  return rawUrl;
}

export async function validateConnectedTestDatabase(rawUrl) {
  const client = new pg.Client({ connectionString: rawUrl });
  await client.connect();
  try {
    const result = await client.query(`
      SELECT current_database() AS database_name,
             current_user AS role,
             inet_server_port() AS server_port,
             r.rolsuper AS is_superuser,
             r.rolcreatedb AS can_create_database,
             r.rolcreaterole AS can_create_role,
             r.rolreplication AS can_replicate,
             r.rolbypassrls AS can_bypass_rls,
             d.datdba = r.oid AS owns_test_database
      FROM pg_roles AS r
      JOIN pg_database AS d ON d.datname = current_database()
      WHERE r.rolname = current_user
    `);
    const identity = result.rows[0];
    if (
      !identity ||
      identity.database_name !== EXPECTED.databaseName ||
      identity.role !== EXPECTED.role ||
      Number(identity.server_port) !== EXPECTED.serverPort ||
      identity.is_superuser ||
      identity.can_create_database ||
      identity.can_create_role ||
      identity.can_replicate ||
      identity.can_bypass_rls ||
      !identity.owns_test_database
    ) {
      throw new Error('Connected PostgreSQL identity does not match the test allowlist');
    }

    const developmentDatabase = await client.query(
      `SELECT oid FROM pg_database WHERE datname = $1`,
      ['projexa_db'],
    );
    if (developmentDatabase.rowCount > 0) {
      const privilege = await client.query(
        `SELECT has_database_privilege(current_user, $1::oid, 'CONNECT') AS can_connect`,
        [developmentDatabase.rows[0].oid],
      );
      if (privilege.rows[0].can_connect) {
        throw new Error('Test role has CONNECT privilege on the development database');
      }
    }

    return identity;
  } finally {
    await client.end();
  }
}

export async function validateTestDatabase(env = process.env) {
  const rawUrl = getValidatedTestUrl(env);
  await validateConnectedTestDatabase(rawUrl);
  return rawUrl;
}

if (process.argv[1] && process.argv[1].endsWith('test-database.mjs')) {
  await validateTestDatabase();
  process.stdout.write('Test database identity validated.\n');
}
