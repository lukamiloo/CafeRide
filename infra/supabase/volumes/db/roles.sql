-- ============================================================================
-- CafeRide self-hosted Supabase — database bootstrap: role passwords.
-- Runs once on first database initialisation via /docker-entrypoint-initdb.d.
-- Adapted from supabase/supabase docker/volumes/db/roles.sql.
-- ============================================================================

\set pgpass `echo "$POSTGRES_PASSWORD"`

ALTER USER authenticator WITH PASSWORD :'pgpass';
ALTER USER pgbouncer WITH PASSWORD :'pgpass';
ALTER USER supabase_auth_admin WITH PASSWORD :'pgpass';
ALTER USER supabase_storage_admin WITH PASSWORD :'pgpass';
-- (supabase_functions_admin is only created by the upstream webhooks.sql
-- script, which this minimal stack does not use.)
