-- ============================================================================
-- CafeRide self-hosted Supabase — database bootstrap: closed-by-default grants.
-- Adapted from supabase/supabase docker/volumes/db/privileges.sql (stricter:
-- every table/sequence/function privilege is revoked, not only DML).
--
-- This file is mounted under /docker-entrypoint-initdb.d/migrations/, so the
-- image's migrate.sh runs it as `supabase_admin` (superuser) AFTER the stock
-- Supabase migrations and BEFORE the database starts serving.
--
-- Why both roles:
--   * postgres       — creates objects in public via supabase/migrations/.
--   * supabase_admin — pg_restore connects as supabase_admin (superuser, see
--     scripts/restore.sh) and creates restored tables before running
--     `ALTER TABLE ... OWNER TO postgres`. If supabase_admin's defaults still
--     granted anon/authenticated/service_role, every restored table would
--     silently come back with API-role privileges that the dump's ACL section
--     does not revoke. Closing both makes create + restore behave the same.
--
-- New objects in `public` therefore stay unreachable for anon/authenticated/
-- service_role until supabase/migrations/ (0002_rls.sql, 0003_rpcs.sql) grants
-- exactly what each role needs. Local Supabase CLI databases auto-grant, but
-- the explicit grants/revokes in the migrations make both environments equal.
-- Note: Postgres still grants EXECUTE on new functions to PUBLIC implicitly;
-- every function in supabase/migrations/ revokes PUBLIC/anon explicitly.
-- ============================================================================

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
  REVOKE ALL ON TABLES FROM postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM postgres, anon, authenticated, service_role;
