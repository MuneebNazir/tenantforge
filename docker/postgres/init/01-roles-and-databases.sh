#!/bin/sh
# Runs once, as the superuser, when the data volume is empty.
#
#   tf_migrator  owns both databases and every table; runs migrations and seeds.
#   tf_app       what the API and the tests connect as. Owns nothing, cannot bypass RLS.
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v migrator_password="$TF_MIGRATOR_PASSWORD" \
  -v app_password="$TF_APP_PASSWORD" <<'SQL'
CREATE ROLE tf_migrator LOGIN PASSWORD :'migrator_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE tf_app LOGIN PASSWORD :'app_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

CREATE DATABASE tenantforge OWNER tf_migrator;
CREATE DATABASE tenantforge_test OWNER tf_migrator;
SQL

for database in tenantforge tenantforge_test; do
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$database" \
    -v database="$database" <<'SQL'
-- Only the two roles may connect, and tf_app cannot create anything (not even temp tables).
REVOKE ALL ON DATABASE :"database" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"database" TO tf_app;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO tf_app;

-- Tables that tf_migrator creates in "public" from now on are readable and writable by tf_app.
-- Drizzle's migrations table lives in the "drizzle" schema, so it is not covered.
ALTER DEFAULT PRIVILEGES FOR ROLE tf_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tf_app;
SQL
done
