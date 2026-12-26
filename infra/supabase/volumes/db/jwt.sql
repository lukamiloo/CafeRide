-- ============================================================================
-- CafeRide self-hosted Supabase — database bootstrap: JWT settings.
-- Mirrors the Supabase CLI local bootstrap and supabase/docker jwt.sql: the
-- secret/expiry live as database settings so PostgREST and SQL helpers can
-- read them. Values come from the db container environment (JWT_SECRET,
-- JWT_EXP, PGDATABASE), i.e. from infra/supabase/.env.
-- ============================================================================

\set jwt_secret `echo "$JWT_SECRET"`
\set jwt_exp `echo "$JWT_EXP"`
\set pgdb `echo "$PGDATABASE"`

ALTER DATABASE :"pgdb" SET "app.settings.jwt_secret" TO :'jwt_secret';
ALTER DATABASE :"pgdb" SET "app.settings.jwt_exp" TO :'jwt_exp';
