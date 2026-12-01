#!/usr/bin/env bash
set -Eeuo pipefail

test_role='projexa_test'
test_database='projexa_test'

psql \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  --set=ON_ERROR_STOP=1 \
  --set=test_password="$PROJEXA_TEST_PASSWORD" \
  <<'SQL'
SELECT format('CREATE ROLE projexa_test LOGIN PASSWORD %L', :'test_password')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'projexa_test')\gexec

ALTER ROLE projexa_test
  WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
SQL

if ! psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --tuples-only --no-align --command \
  "SELECT 1 FROM pg_database WHERE datname = '$test_database'" | grep -qx '1'; then
  createdb --username "$POSTGRES_USER" --owner="$test_role" "$test_database"
fi

psql \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  --set=ON_ERROR_STOP=1 \
  --command "ALTER DATABASE $test_database OWNER TO $test_role"
