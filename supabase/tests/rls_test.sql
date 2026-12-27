-- ============================================================================
-- CafeRide RLS / RPC regression suite
--
-- Plain SQL (no pgTAP dependency). Run against a migrated database as the
-- `postgres` role:
--
--   psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f supabase/tests/rls_test.sql
--
-- With the local Supabase CLI stack (DB port 54322 by default):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" \
--        -X -v ON_ERROR_STOP=1 -f supabase/tests/rls_test.sql
--
-- Everything runs inside ONE transaction that ends with ROLLBACK, so the
-- script leaves no data behind and is safe to run against a local dev DB.
-- Each check is exercised as the real `authenticated` / `anon` / `service_role`
-- role with a simulated JWT (`request.jwt.claims.sub`) — exactly how PostgREST
-- and RLS see the desktop client. Any failed expectation raises and, with
-- ON_ERROR_STOP=1, psql exits non-zero.
--
-- Coverage: auto-profile trigger, owner CRUD, anon denial, non-friend denial,
-- per-activity privacy, profile privacy, friend request lifecycle and
-- anti-spoofing, pair uniqueness, leaderboard visibility + opt-out, blocks,
-- stream/gear ownership, token columns hidden from API roles, service_role
-- worker paths and cascades.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- Test helpers (session-local pg_temp schema)
-- ----------------------------------------------------------------------------

create temp table _vars (name text primary key, val uuid);

create or replace function pg_temp.set_var(p_name text, p_val uuid)
returns void language sql security definer as $$
  insert into pg_temp._vars (name, val) values (p_name, p_val)
  on conflict (name) do update set val = excluded.val;
$$;

create or replace function pg_temp.get_var(p_name text)
returns uuid language sql stable security definer as $$
  select val from pg_temp._vars where name = p_name;
$$;

-- Deterministic ids for fixtures.
create or replace function pg_temp.alice() returns uuid language sql immutable as $$ select '11111111-1111-4111-8111-111111111111'::uuid $$;
create or replace function pg_temp.bob()   returns uuid language sql immutable as $$ select '22222222-2222-4222-8222-222222222222'::uuid $$;
create or replace function pg_temp.carol() returns uuid language sql immutable as $$ select '33333333-3333-4333-8333-333333333333'::uuid $$;
create or replace function pg_temp.dave()  returns uuid language sql immutable as $$ select '44444444-4444-4444-8444-444444444444'::uuid $$;
create or replace function pg_temp.erin()  returns uuid language sql immutable as $$ select '55555555-5555-4555-8555-555555555555'::uuid $$;

create or replace function pg_temp.gear_a1() returns uuid language sql immutable as $$ select 'a0000000-0000-4000-8000-000000000001'::uuid $$;
create or replace function pg_temp.gear_a2() returns uuid language sql immutable as $$ select 'a0000000-0000-4000-8000-000000000002'::uuid $$;
create or replace function pg_temp.gear_a_tt() returns uuid language sql immutable as $$ select 'a0000000-0000-4000-8000-000000000003'::uuid $$;
create or replace function pg_temp.gear_b1() returns uuid language sql immutable as $$ select 'b0000000-0000-4000-8000-000000000001'::uuid $$;

create or replace function pg_temp.a_pub()     returns uuid language sql immutable as $$ select 'a1000000-0000-4000-8000-000000000001'::uuid $$;
create or replace function pg_temp.a_friends() returns uuid language sql immutable as $$ select 'a1000000-0000-4000-8000-000000000002'::uuid $$;
create or replace function pg_temp.a_private() returns uuid language sql immutable as $$ select 'a1000000-0000-4000-8000-000000000003'::uuid $$;
create or replace function pg_temp.a_old()     returns uuid language sql immutable as $$ select 'a1000000-0000-4000-8000-000000000004'::uuid $$;
create or replace function pg_temp.b_pub()     returns uuid language sql immutable as $$ select 'b1000000-0000-4000-8000-000000000001'::uuid $$;
create or replace function pg_temp.b_friends() returns uuid language sql immutable as $$ select 'b1000000-0000-4000-8000-000000000002'::uuid $$;
create or replace function pg_temp.b_private() returns uuid language sql immutable as $$ select 'b1000000-0000-4000-8000-000000000003'::uuid $$;
create or replace function pg_temp.c_pub()     returns uuid language sql immutable as $$ select 'c1000000-0000-4000-8000-000000000001'::uuid $$;
create or replace function pg_temp.c_private() returns uuid language sql immutable as $$ select 'c1000000-0000-4000-8000-000000000002'::uuid $$;
create or replace function pg_temp.e_pub()     returns uuid language sql immutable as $$ select 'e1000000-0000-4000-8000-000000000001'::uuid $$;

create or replace function pg_temp.expect(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then
    raise exception 'FAIL: %', p_label using errcode = 'P0001';
  end if;
  raise notice 'ok - %', p_label;
end;
$$;

create or replace function pg_temp.expect_count(p_actual bigint, p_expected bigint, p_label text)
returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected count %, got %)', p_label, p_expected, p_actual using errcode = 'P0001';
  end if;
  raise notice 'ok - %', p_label;
end;
$$;

create or replace function pg_temp.expect_text(p_actual text, p_expected text, p_label text)
returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual using errcode = 'P0001';
  end if;
  raise notice 'ok - %', p_label;
end;
$$;

create or replace function pg_temp.expect_bool(p_actual boolean, p_expected boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual using errcode = 'P0001';
  end if;
  raise notice 'ok - %', p_label;
end;
$$;

-- Run p_sql under the CURRENT role and require it to fail with p_sqlstate.
-- (The failing statement rolls back its own subtransaction only.)
create or replace function pg_temp.expect_error(p_sql text, p_sqlstate text, p_label text)
returns void language plpgsql as $$
declare
  v_state text;
  v_msg text;
begin
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
    v_msg := sqlerrm;
  end;

  if v_state is null then
    raise exception 'FAIL: % (expected sqlstate %, but statement succeeded)', p_label, p_sqlstate
      using errcode = 'P0001';
  end if;
  if v_state <> p_sqlstate then
    raise exception 'FAIL: % (expected sqlstate %, got % - %)', p_label, p_sqlstate, v_state, v_msg
      using errcode = 'P0001';
  end if;
  raise notice 'ok - % (sqlstate %)', p_label, v_state;
end;
$$;

-- Simulate a PostgREST request: switch to the API role and set the JWT claims
-- that auth.uid() reads. All settings are transaction-local.
create or replace function pg_temp.login(p_uid uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated', 'aud', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create or replace function pg_temp.logout()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'postgres', true);
end;
$$;

create or replace function pg_temp.login_anon()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'anon', true);
end;
$$;

create or replace function pg_temp.login_service()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'service_role', true);
end;
$$;

-- ============================================================================
-- 0. Fixtures (as postgres / migration owner)
-- ============================================================================

-- Inserting into auth.users fires handle_new_user(), which must create the
-- matching public.profiles row with a safe generated handle and display name.
insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  (pg_temp.alice(), 'authenticated', 'authenticated', 'alice@example.test', now(),
   '{"provider":"email","providers":["email"]}', '{"display_name":"Alice A"}', now(), now()),
  (pg_temp.bob(), 'authenticated', 'authenticated', 'bob@example.test', now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  (pg_temp.carol(), 'authenticated', 'authenticated', 'carol@example.test', now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  (pg_temp.dave(), 'authenticated', 'authenticated', 'dave@example.test', now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  (pg_temp.erin(), 'authenticated', 'authenticated', 'erin@example.test', now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now());

select pg_temp.expect_count(
  (select count(*) from public.profiles where id in (pg_temp.alice(), pg_temp.bob(), pg_temp.carol(), pg_temp.dave(), pg_temp.erin())),
  5, 'trigger creates one profile per auth user');

select pg_temp.expect_bool(
  (select bool_and(handle ~ '^[a-z0-9_]{3,24}$' and handle like split_part(email, '@', 1) || '_%')
   from public.profiles p join auth.users u on u.id = p.id
   where p.id in (pg_temp.alice(), pg_temp.bob(), pg_temp.carol(), pg_temp.dave(), pg_temp.erin())),
  true, 'generated handles are lowercase and prefixed from the email local part');

select pg_temp.expect_text((select display_name from public.profiles where id = pg_temp.alice()),
  'Alice A', 'display_name comes from signup metadata when present');
select pg_temp.expect_text((select display_name from public.profiles where id = pg_temp.bob()),
  'bob', 'display_name falls back to the email local part');
select pg_temp.expect_text((select visibility from public.profiles where id = pg_temp.alice()),
  'friends', 'new profiles default to friends visibility');
select pg_temp.expect_bool((select not leaderboard_opt_out from public.profiles where id = pg_temp.alice()),
  true, 'new profiles default to leaderboard participation');

-- Deterministic fixture state.
update public.profiles set handle = 'alice', display_name = 'Alice', weight_kg = 62.5, ftp_w = 250, visibility = 'friends' where id = pg_temp.alice();
update public.profiles set handle = 'bob',   display_name = 'Bob',   weight_kg = 80.0, ftp_w = 300, visibility = 'friends' where id = pg_temp.bob();
update public.profiles set handle = 'carol', display_name = 'Carol', weight_kg = 58.0, ftp_w = 190, visibility = 'public'  where id = pg_temp.carol();
update public.profiles set handle = 'dave',  display_name = 'Dave',  visibility = 'friends' where id = pg_temp.dave();
update public.profiles set handle = 'erin',  display_name = 'Erin',  visibility = 'friends', leaderboard_opt_out = true where id = pg_temp.erin();

insert into public.gear (id, user_id, name, kind, brand, model, color, is_default, mileage_m) values
  (pg_temp.gear_a1(), pg_temp.alice(), 'Gravel Bike', 'bike', 'Cafe', 'Ridge', '#60a5fa', true, 1500),
  (pg_temp.gear_a2(), pg_temp.alice(), 'TT Rig', 'bike', null, null, '#fb7185', false, 0),
  (pg_temp.gear_b1(), pg_temp.bob(), 'Bob Road Bike', 'bike', null, null, null, true, 0);

-- started_at = now() (the transaction timestamp) guarantees the ride falls in
-- the current UTC week and month regardless of when the suite runs. "Old"
-- rides are 40 days back, always outside the current week and month.
insert into public.activities
  (id, user_id, started_at, ended_at, duration_s, distance_m, elevation_gain_m,
   avg_power_w, max_power_w, normalized_power_w, avg_hr_bpm, max_hr_bpm,
   avg_cadence_rpm, max_cadence_rpm, calories, tss_load,
   workout_id, workout_name, route_id, route_name, gear_id, visibility, is_historic)
values
  (pg_temp.a_pub(), pg_temp.alice(), now(), now(), 3600, 30000, 300,
   210.5, 520, 225, 142, 171, 88, 112, 720.5, 50,
   'workout-1', 'Sweet Spot 3x12', 'city-trail', 'London Trail', pg_temp.gear_a1(), 'public', false),
  (pg_temp.a_friends(), pg_temp.alice(), now(), now(), 1800, 15000, 200,
   null, null, null, null, null, null, null, null, 30,
   null, null, null, null, pg_temp.gear_a2(), null, false),
  (pg_temp.a_private(), pg_temp.alice(), now(), now(), 1200, 10000, 100,
   null, null, null, null, null, null, null, null, 20,
   null, null, null, null, null, 'private', false),
  (pg_temp.a_old(), pg_temp.alice(), now() - interval '40 days', now() - interval '40 days', 600, 5000, 50,
   null, null, null, null, null, null, null, null, 10,
   null, null, null, null, null, null, true),

  (pg_temp.b_pub(), pg_temp.bob(), now(), now(), 2400, 20000, 150,
   null, null, null, null, null, null, null, null, 40,
   null, null, null, null, pg_temp.gear_b1(), 'public', false),
  (pg_temp.b_friends(), pg_temp.bob(), now(), now(), 3600, 25000, 400,
   null, null, null, null, null, null, null, null, 60,
   null, null, null, null, null, null, false),
  (pg_temp.b_private(), pg_temp.bob(), now(), now(), 3000, 40000, 500,
   null, null, null, null, null, null, null, null, 70,
   null, null, null, null, null, 'private', false),

  (pg_temp.c_pub(), pg_temp.carol(), now(), now(), 1800, 10000, 100,
   null, null, null, null, null, null, null, null, 10,
   null, null, null, null, null, null, false),
  (pg_temp.c_private(), pg_temp.carol(), now(), now(), 900, 5000, 50,
   null, null, null, null, null, null, null, null, 5,
   null, null, null, null, null, 'private', false),

  (pg_temp.e_pub(), pg_temp.erin(), now(), now(), 1200, 12000, 120,
   null, null, null, null, null, null, null, null, 15,
   null, null, null, null, null, null, false);

-- Service-role-only fixtures: an encrypted-token connection and an upload link.
insert into public.external_connections
  (user_id, provider, provider_user_id, access_token_encrypted, refresh_token_encrypted, scopes, status)
values
  (pg_temp.alice(), 'strava', 'strava-alice', 'ciphertext-alice-access', 'ciphertext-alice-refresh', '{activity:write}', 'active');

insert into public.external_activity_links
  (user_id, activity_id, provider, external_activity_id, uploaded_at, status)
values
  (pg_temp.alice(), pg_temp.a_pub(), 'strava', 'strava-a1', now(), 'uploaded');

-- ============================================================================
-- 1. anon: no access to anything
-- ============================================================================

select pg_temp.login_anon();

select pg_temp.expect_error($sql$ select count(*) from public.profiles $sql$, '42501', 'anon cannot read profiles');
select pg_temp.expect_error($sql$ select count(*) from public.gear $sql$, '42501', 'anon cannot read gear');
select pg_temp.expect_error($sql$ select count(*) from public.activities $sql$, '42501', 'anon cannot read activities');
select pg_temp.expect_error($sql$ select count(*) from public.activity_streams $sql$, '42501', 'anon cannot read activity_streams');
select pg_temp.expect_error($sql$ select count(*) from public.friendships $sql$, '42501', 'anon cannot read friendships');
select pg_temp.expect_error($sql$ select count(*) from public.blocks $sql$, '42501', 'anon cannot read blocks');
select pg_temp.expect_error($sql$ select count(*) from public.external_connections $sql$, '42501', 'anon cannot read external_connections');
select pg_temp.expect_error($sql$ select count(*) from public.external_activity_links $sql$, '42501', 'anon cannot read external_activity_links');
select pg_temp.expect_error($sql$ select count(*) from public.external_sync_jobs $sql$, '42501', 'anon cannot read external_sync_jobs');
select pg_temp.expect_error($sql$ select count(*) from public.leaderboard_snapshots $sql$, '42501', 'anon cannot read leaderboard_snapshots');
select pg_temp.expect_error($sql$ select * from public.get_profile(pg_temp.alice()) $sql$, '42501', 'anon cannot execute get_profile');
select pg_temp.expect_error($sql$ select * from public.friend_leaderboard() $sql$, '42501', 'anon cannot execute friend_leaderboard');
select pg_temp.expect_error($sql$ select * from public.list_external_connections() $sql$, '42501', 'anon cannot execute list_external_connections');
select pg_temp.expect_error($sql$ select * from public.send_friend_request('alice') $sql$, '42501', 'anon cannot execute send_friend_request');
select pg_temp.expect_error($sql$ select * from public.list_blocked_users() $sql$, '42501', 'anon cannot execute list_blocked_users');
select pg_temp.expect_error($sql$ select public.are_friends(pg_temp.alice(), pg_temp.bob()) $sql$, '42501', 'anon cannot execute visibility helpers');

select pg_temp.logout();

-- ============================================================================
-- 2. Owner CRUD + constraints (as alice)
-- ============================================================================

select pg_temp.login(pg_temp.alice());

-- profiles: owner sees own full row, cannot see other riders' rows directly.
select pg_temp.expect_count((select count(*) from public.profiles where id = pg_temp.alice()), 1, 'alice reads her own full profile');
select pg_temp.expect_bool((select weight_kg = 62.5 from public.profiles where id = pg_temp.alice()), true, 'owner sees her own weight');
select pg_temp.expect_count((select count(*) from public.profiles where id = pg_temp.bob()), 0, 'alice cannot read bob''s profile row directly');

select pg_temp.expect_error($sql$ update public.profiles set handle = 'ALICE' where id = pg_temp.alice() $sql$, '23514', 'handle must be lowercase [a-z0-9_]{3,24}');
select pg_temp.expect_error($sql$ update public.profiles set handle = 'ab' where id = pg_temp.alice() $sql$, '23514', 'handle shorter than 3 characters rejected');
select pg_temp.expect_error($sql$ update public.profiles set handle = 'bob' where id = pg_temp.alice() $sql$, '23505', 'duplicate handle rejected case-insensitively');
select pg_temp.expect_error($sql$ update public.profiles set display_name = repeat('x', 61) where id = pg_temp.alice() $sql$, '23514', 'display_name length limit enforced');
select pg_temp.expect_error($sql$ update public.profiles set visibility = 'everyone' where id = pg_temp.alice() $sql$, '23514', 'invalid profile visibility rejected');
select pg_temp.expect_error($sql$ update public.profiles set weight_kg = -1 where id = pg_temp.alice() $sql$, '23514', 'negative weight rejected');
select pg_temp.expect_error($sql$ update public.profiles set appearance = '[]'::jsonb where id = pg_temp.alice() $sql$, '23514', 'appearance must be a JSON object');
select pg_temp.expect_error($sql$ update public.profiles set id = pg_temp.bob() where id = pg_temp.alice() $sql$, '22023', 'profiles.id is immutable');
select pg_temp.expect_error($sql$ delete from public.profiles where id = pg_temp.alice() $sql$, '42501', 'owner cannot delete the profile directly (account deletion cascades from auth.users)');

-- gear: owner CRUD, validity checks, single default, default switching.
select pg_temp.expect_count((select count(*) from public.gear where user_id = pg_temp.alice()), 2, 'alice sees her own gear rows');
select pg_temp.expect_count((select count(*) from public.gear where user_id = pg_temp.bob()), 0, 'alice cannot see bob''s gear');

insert into public.gear (id, user_id, name, kind, color) values (pg_temp.gear_a_tt(), pg_temp.alice(), 'TT Rig 2', 'bike', '#22c55e');
update public.gear set model = 'Speed' where id = pg_temp.gear_a_tt();
select pg_temp.expect_text((select model from public.gear where id = pg_temp.gear_a_tt()), 'Speed', 'owner can insert and update own gear');

select pg_temp.expect_error($sql$ insert into public.gear (user_id, name, is_default) values (pg_temp.alice(), 'Second Default', true) $sql$, '23505', 'only one default gear per rider (partial unique index)');
select pg_temp.expect_error($sql$ insert into public.gear (user_id, name, color) values (pg_temp.alice(), 'Bad Color', 'blue') $sql$, '23514', 'gear color must be a hex code');
select pg_temp.expect_error($sql$ insert into public.gear (user_id, name, kind) values (pg_temp.alice(), 'Bad Kind', 'car') $sql$, '23514', 'invalid gear kind rejected');
select pg_temp.expect_error($sql$ insert into public.gear (user_id, name) values (pg_temp.bob(), 'Spoofed') $sql$, '42501', 'cannot create gear for another rider');
select pg_temp.expect_error($sql$ update public.gear set user_id = pg_temp.bob() where id = pg_temp.gear_a_tt() $sql$, '22023', 'gear.user_id is immutable');
select pg_temp.expect_error($sql$ update public.gear set id = gen_random_uuid() where id = pg_temp.gear_a_tt() $sql$, '22023', 'gear.id is immutable');

-- set_default_gear: atomic switch, only own non-retired gear.
select pg_temp.expect_bool((select is_default from public.set_default_gear(pg_temp.gear_a2())), true, 'set_default_gear returns the new default');
select pg_temp.expect_count((select count(*) from public.gear where user_id = pg_temp.alice() and is_default), 1, 'exactly one default gear after switching');
select pg_temp.expect_text((select id::text from public.gear where user_id = pg_temp.alice() and is_default), pg_temp.gear_a2()::text, 'the requested gear is the default');
select pg_temp.expect_error($sql$ select public.set_default_gear(pg_temp.gear_b1()) $sql$, 'P0001', 'cannot make someone else''s gear the default');
select pg_temp.expect_bool((select is_default from public.set_default_gear(pg_temp.gear_a1())), true, 'switch default back to the first bike');

update public.gear set retired_at = now() where id = pg_temp.gear_a2();
select pg_temp.expect_error($sql$ select public.set_default_gear(pg_temp.gear_a2()) $sql$, '22023', 'retired gear cannot become the default');
select pg_temp.expect_error($sql$ update public.gear set is_default = true where id = pg_temp.gear_a2() $sql$, '23514', 'retired gear cannot be flagged default');
update public.gear set retired_at = null where id = pg_temp.gear_a2();

delete from public.gear where id = pg_temp.gear_a_tt();
select pg_temp.expect_count((select count(*) from public.gear where id = pg_temp.gear_a_tt()), 0, 'owner can delete own gear');
delete from public.gear where id = pg_temp.gear_b1();
select pg_temp.expect_count((select count(*) from public.gear where id = pg_temp.gear_b1()), 0, 'bob''s gear is invisible to alice before and after her delete attempt');

-- gear_components: owner-only through gear ownership.
insert into public.gear_components (gear_id, kind, name, mileage_m, service_interval_m)
values (pg_temp.gear_a1(), 'chain', 'Waxed chain', 100, 3000);
select pg_temp.expect_count((select count(*) from public.gear_components where gear_id = pg_temp.gear_a1()), 1, 'owner can add components to own gear');
select pg_temp.expect_error($sql$ insert into public.gear_components (gear_id, kind, name) values (pg_temp.gear_b1(), 'chain', 'Not mine') $sql$, '42501', 'cannot add components to another rider''s gear');

-- activities: owner CRUD, plausibility checks, gear ownership, immutability.
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.alice()), 4, 'alice sees all of her rides, including private ones');
select pg_temp.expect_error($sql$ insert into public.activities (user_id, started_at, ended_at, distance_m) values (pg_temp.bob(), now(), now(), 1000) $sql$, '42501', 'cannot upload an activity for another rider');
select pg_temp.expect_error($sql$ insert into public.activities (user_id, started_at, ended_at, distance_m) values (pg_temp.alice(), now(), now(), -5) $sql$, '23514', 'negative distance rejected');
select pg_temp.expect_error($sql$ insert into public.activities (user_id, started_at, ended_at) values (pg_temp.alice(), now(), now() - interval '1 minute') $sql$, '23514', 'ended_at before started_at rejected');
select pg_temp.expect_error($sql$ insert into public.activities (user_id, started_at, ended_at, avg_hr_bpm) values (pg_temp.alice(), now(), now(), 400) $sql$, '23514', 'implausible heart rate rejected');
select pg_temp.expect_error($sql$ insert into public.activities (user_id, started_at, ended_at, source) values (pg_temp.alice(), now(), now(), 'garmin') $sql$, '23514', 'invalid activity source rejected');
select pg_temp.expect_error($sql$ insert into public.activities (user_id, started_at, ended_at, visibility) values (pg_temp.alice(), now(), now(), 'followers') $sql$, '23514', 'invalid activity visibility rejected');
select pg_temp.expect_error($sql$ insert into public.activities (user_id, started_at, ended_at, gear_id) values (pg_temp.alice(), now(), now(), pg_temp.gear_b1()) $sql$, '23503', 'cannot attach another rider''s gear to a ride');
select pg_temp.expect_error($sql$ insert into public.activities (user_id, started_at, ended_at, summary_json) values (pg_temp.alice(), now(), now(), '[]'::jsonb) $sql$, '23514', 'summary_json must be an object');

insert into public.activities (id, user_id, started_at, ended_at, duration_s, distance_m, elevation_gain_m, tss_load, workout_id, route_id, gear_id, visibility)
values ('a1000000-0000-4000-8000-0000000000ff', pg_temp.alice(), now(), now(), 900, 8000, 80, 12, 'workout-1', 'city-trail', pg_temp.gear_a1(), 'friends');
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.alice()), 5, 'owner can insert an activity with a client-generated id');
update public.activities set distance_m = 8500 where id = 'a1000000-0000-4000-8000-0000000000ff';
select pg_temp.expect_bool((select distance_m = 8500 from public.activities where id = 'a1000000-0000-4000-8000-0000000000ff'), true, 'owner can update own activity');
select pg_temp.expect_error($sql$ update public.activities set user_id = pg_temp.bob() where id = pg_temp.a_private() $sql$, '22023', 'activity.user_id is immutable');
select pg_temp.expect_error($sql$ update public.activities set id = gen_random_uuid() where id = 'a1000000-0000-4000-8000-0000000000ff' $sql$, '22023', 'activity.id is immutable');
select pg_temp.expect_error($sql$ update public.activities set gear_id = pg_temp.gear_b1() where id = 'a1000000-0000-4000-8000-0000000000ff' $sql$, '23503', 'cannot re-point an activity at another rider''s gear');
delete from public.activities where id = 'a1000000-0000-4000-8000-0000000000ff';
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.alice()), 4, 'owner can delete own activity');

-- activity_streams: owner-only via parent activity ownership.
insert into public.activity_streams (activity_id, storage_key, format, sample_rate_hz, sample_count, size_bytes, checksum)
values (pg_temp.a_pub(), 'streams/alice/a1.json.gz', 'gzip-json-v1', 1, 3600, 20480, repeat('a', 64));
select pg_temp.expect_count((select count(*) from public.activity_streams where activity_id = pg_temp.a_pub()), 1, 'owner can insert a stream row for own activity');
select pg_temp.expect_error($sql$ insert into public.activity_streams (activity_id, storage_key, format, sample_count, size_bytes, checksum) values (pg_temp.b_pub(), 'streams/alice/stolen', 'gzip-json-v1', 1, 1, repeat('b', 64)) $sql$, '42501', 'cannot attach a stream to another rider''s activity');
select pg_temp.expect_error($sql$ update public.activity_streams set checksum = 'not-a-sha256' where activity_id = pg_temp.a_pub() $sql$, '23514', 'stream checksum must be a 64-char sha256 hex string');
select pg_temp.expect_error($sql$ update public.activity_streams set activity_id = pg_temp.a_private() where activity_id = pg_temp.a_pub() $sql$, '22023', 'activity_streams.activity_id is immutable');
delete from public.activity_streams where activity_id = pg_temp.a_pub();
select pg_temp.expect_count((select count(*) from public.activity_streams), 0, 'owner can delete own stream row');

-- external connections: tokens are completely unreachable for authenticated.
select pg_temp.expect_error($sql$ select count(*) from public.external_connections $sql$, '42501', 'authenticated cannot select external_connections directly');
select pg_temp.expect_error($sql$ select access_token_encrypted from public.external_connections $sql$, '42501', 'authenticated cannot read token columns');
select pg_temp.expect_error($sql$ select refresh_token_encrypted from public.external_connections $sql$, '42501', 'authenticated cannot read refresh token columns');
select pg_temp.expect_error($sql$ update public.external_connections set status = 'revoked' $sql$, '42501', 'authenticated cannot modify external_connections');

select pg_temp.expect_count((select count(*) from public.list_external_connections()), 1, 'owner reads own connection metadata via list_external_connections()');
select pg_temp.expect_text((select provider from public.list_external_connections()), 'strava', 'metadata RPC returns the provider');
select pg_temp.expect_text((select provider_user_id from public.list_external_connections()), 'strava-alice', 'metadata RPC returns provider_user_id');
select pg_temp.expect_bool(
  position('access_token' in pg_get_function_result('public.list_external_connections()'::regprocedure)) = 0
  and position('refresh_token' in pg_get_function_result('public.list_external_connections()'::regprocedure)) = 0,
  true, 'list_external_connections() return type has no token columns');

-- external links: owner can read own status, never write.
select pg_temp.expect_count((select count(*) from public.external_activity_links), 1, 'owner can read own external activity links');
select pg_temp.expect_error($sql$ insert into public.external_activity_links (user_id, activity_id, provider, external_activity_id, uploaded_at, status) values (pg_temp.alice(), pg_temp.a_friends(), 'strava', 'strava-x', now(), 'uploaded') $sql$, '42501', 'authenticated cannot insert external_activity_links');
select pg_temp.expect_error($sql$ update public.external_activity_links set status = 'failed' $sql$, '42501', 'authenticated cannot update external_activity_links');
select pg_temp.expect_error($sql$ delete from public.external_activity_links $sql$, '42501', 'authenticated cannot delete external_activity_links');

-- queues/snapshots: service_role only.
select pg_temp.expect_error($sql$ select count(*) from public.external_sync_jobs $sql$, '42501', 'authenticated cannot read external_sync_jobs');
select pg_temp.expect_error($sql$ select count(*) from public.leaderboard_snapshots $sql$, '42501', 'authenticated cannot read leaderboard_snapshots');

-- Visibility helpers cannot be used to probe other riders' relationships.
select pg_temp.expect_bool(public.are_friends(pg_temp.carol(), pg_temp.dave()), false, 'helper probe guard: unrelated pair returns false even before carol/dave are friends');
select pg_temp.expect_bool(public.can_view_activity(pg_temp.carol(), pg_temp.c_pub()), false, 'helper probe guard: cannot check visibility for another viewer');
select pg_temp.expect_bool(public.can_view_profile(pg_temp.carol(), pg_temp.dave()), false, 'helper probe guard: cannot check profile visibility for another viewer');

-- Retiring/deleting gear: activity.gear_id becomes NULL on gear delete.
select pg_temp.expect_bool((select gear_id = pg_temp.gear_a1() from public.activities where id = pg_temp.a_pub()), true, 'fixture: activity references its gear');
delete from public.gear where id = pg_temp.gear_a1();
select pg_temp.expect_bool((select gear_id is null from public.activities where id = pg_temp.a_pub()), true, 'deleting gear sets activities.gear_id to NULL (on delete set null)');
-- Restore the gear row for later sections (still as alice, RLS allows).
insert into public.gear (id, user_id, name, kind, color, is_default) values (pg_temp.gear_a1(), pg_temp.alice(), 'Gravel Bike', 'bike', '#60a5fa', true);
update public.activities set gear_id = pg_temp.gear_a1() where id = pg_temp.a_pub();

select pg_temp.logout();

-- ============================================================================
-- 3. Non-friend access (as bob, before any friendship exists)
-- ============================================================================

select pg_temp.login(pg_temp.bob());

select pg_temp.expect_count((select count(*) from public.profiles), 1, 'bob only sees his own profile row');
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.alice()), 1, 'non-friend bob sees only alice''s public ride');
select pg_temp.expect_bool((select count(*) = 1 from public.activities where user_id = pg_temp.alice() and id = pg_temp.a_pub()), true, 'the visible ride is the public one');
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.carol()), 1, 'non-friend bob sees only carol''s public-profile, non-private ride');
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.erin()), 0, 'non-friend bob sees none of erin''s friends-only rides');
select pg_temp.expect_count((select count(*) from public.activities where id = pg_temp.a_private()), 0, 'non-friend and owner both: private ride hidden from bob');
select pg_temp.expect_count((select count(*) from public.activity_streams), 0, 'bob cannot read alice''s stream rows');
select pg_temp.expect_count((select count(*) from public.gear where user_id = pg_temp.alice()), 0, 'friends/non-friends never see another rider''s gear rows');
select pg_temp.expect_count((select count(*) from public.gear), 1, 'bob still sees only his own gear row');
select pg_temp.expect_count((select count(*) from public.gear_components), 0, 'bob cannot read components of alice''s gear');
select pg_temp.expect_count((select count(*) from public.external_activity_links), 0, 'bob cannot read alice''s external links');
select pg_temp.expect_count((select count(*) from public.list_external_connections()), 0, 'bob''s connection metadata RPC returns nothing for alice''s row');

-- get_profile: only self and public profiles.
select pg_temp.expect_count((select count(*) from public.get_profile(pg_temp.bob())), 1, 'get_profile returns the caller''s own projection');
select pg_temp.expect_count((select count(*) from public.get_profile(pg_temp.alice())), 0, 'get_profile hides a friends-only profile from a non-friend');
select pg_temp.expect_count((select count(*) from public.get_profile(pg_temp.carol())), 1, 'get_profile exposes a public profile to a signed-in non-friend');
select pg_temp.expect_text((select handle from public.get_profile(pg_temp.carol())), 'carol', 'public profile projection returns handle');
select pg_temp.expect_bool(
  position('weight' in pg_get_function_result('public.get_profile(uuid)'::regprocedure)) = 0
  and position('ftp' in pg_get_function_result('public.get_profile(uuid)'::regprocedure)) = 0,
  true, 'get_profile projection excludes weight and FTP columns');

-- Anti-spoofing: direct writes for other owners or friendship state fail.
select pg_temp.expect_error($sql$ insert into public.activities (user_id, started_at, ended_at, distance_m) values (pg_temp.alice(), now(), now(), 1000) $sql$, '42501', 'bob cannot upload an activity owned by alice');
select pg_temp.expect_error($sql$ insert into public.gear (user_id, name) values (pg_temp.alice(), 'Spoofed') $sql$, '42501', 'bob cannot create gear owned by alice');
select pg_temp.expect_error($sql$ insert into public.friendships (requester_id, addressee_id) values (pg_temp.alice(), pg_temp.bob()) $sql$, '42501', 'cannot insert friendships directly (must use RPCs)');
select pg_temp.expect_error($sql$ insert into public.friendships (requester_id, addressee_id) values (pg_temp.alice(), pg_temp.carol()) $sql$, '42501', 'cannot spoof a friendship between two other riders');
select pg_temp.expect_error($sql$ insert into public.blocks (blocker_id, blocked_id) values (pg_temp.alice(), pg_temp.bob()) $sql$, '42501', 'cannot insert blocks directly (must use RPCs)');
select pg_temp.expect_count((select count(*) from public.friendships), 0, 'bob sees no friendship rows yet');
select pg_temp.expect_count((select count(*) from public.blocks), 0, 'bob sees no block rows yet');
select pg_temp.expect_error($sql$ update public.activities set user_id = pg_temp.alice() where id = pg_temp.b_private() $sql$, '22023', 'bob cannot hand his activity to alice');
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.bob()), 3, 'bob still owns his three activities');
update public.activities set distance_m = 20000 where id = pg_temp.b_pub();
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.alice()), 1, 'bob updating his row cannot touch alice''s rows (RLS filters)');
with deleted as (
  delete from public.activities where id = pg_temp.a_private() returning 1
)
select pg_temp.expect_count((select count(*) from deleted), 0,
  'bob cannot delete alice''s private activity (RLS filters it out, 0 rows affected)');

with updated as (
  update public.activities set distance_m = 1 where id = pg_temp.a_private() returning 1
)
select pg_temp.expect_count((select count(*) from updated), 0,
  'bob cannot update alice''s private activity (RLS filters it out, 0 rows affected)');

-- RPC misuse.
select pg_temp.expect_error($sql$ select * from public.respond_friend_request(gen_random_uuid(), true) $sql$, 'P0001', 'cannot respond to a non-existent request');
select pg_temp.expect_error($sql$ select * from public.send_friend_request('nobody_here') $sql$, 'P0001', 'unknown handle rejected');
select pg_temp.expect_error($sql$ select * from public.send_friend_request('bob') $sql$, '22023', 'cannot send a friend request to yourself');
select pg_temp.expect_bool(public.remove_friend(gen_random_uuid()), false, 'remove_friend on unknown id returns false');

-- Bob is the only participant on his leaderboard until friendships exist.
select pg_temp.expect_count((select count(*) from public.friend_leaderboard()), 1, 'leaderboard without friends lists only the caller');
select pg_temp.expect_text((select user_id::text from public.friend_leaderboard()), pg_temp.bob()::text, 'leaderboard row is bob himself');
select pg_temp.expect_bool((select value = 85000 from public.friend_leaderboard('distance_m', 'weekly')), true, 'solo leaderboard includes own private ride (85000 m weekly)');

select pg_temp.logout();

-- ============================================================================
-- 4. Friend request lifecycle + anti-spoofing (alice <-> bob)
-- ============================================================================

-- alice -> bob request; handle lookup is case-insensitive and trimmed.
select pg_temp.login(pg_temp.alice());
select pg_temp.set_var('friend_ab', (select id from public.send_friend_request('  BoB  ')));
select pg_temp.expect_bool(pg_temp.get_var('friend_ab') is not null, true, 'alice sends a friend request by handle');
select pg_temp.expect_text((select status from public.friendships where id = pg_temp.get_var('friend_ab')), 'pending', 'new request is pending');
select pg_temp.expect_bool((select requester_id = pg_temp.alice() and addressee_id = pg_temp.bob() from public.friendships where id = pg_temp.get_var('friend_ab')), true, 'requester is always auth.uid(), never client-supplied');

-- Idempotent retry of the caller's own pending request returns the same row.
select pg_temp.expect_text((select id::text from public.send_friend_request('bob')), pg_temp.get_var('friend_ab')::text, 're-sending own pending request is idempotent');

-- The requester cannot accept her own request.
select pg_temp.expect_error($sql$ select * from public.respond_friend_request(pg_temp.get_var('friend_ab'), true) $sql$, 'P0001', 'requester cannot respond to her own request');

select pg_temp.logout();

-- carol cannot answer or remove a request she is not part of; dave cannot accept it.
select pg_temp.login(pg_temp.carol());
select pg_temp.expect_error($sql$ select * from public.respond_friend_request(pg_temp.get_var('friend_ab'), true) $sql$, 'P0001', 'third party cannot accept alice''s request to bob');
select pg_temp.expect_bool(public.remove_friend(pg_temp.get_var('friend_ab')), false, 'third party cannot remove alice''s request');
select pg_temp.expect_count((select count(*) from public.friendships), 0, 'carol sees no friendship rows that are not hers');
select pg_temp.logout();

select pg_temp.login(pg_temp.dave());
select pg_temp.expect_error($sql$ select * from public.respond_friend_request(pg_temp.get_var('friend_ab'), false) $sql$, 'P0001', 'another rider cannot decline alice''s request');
select pg_temp.logout();

-- bob (the addressee) accepts.
select pg_temp.login(pg_temp.bob());
select pg_temp.expect_count((select count(*) from public.friendships), 1, 'addressee sees the pending request');
select pg_temp.expect_text((select direction from public.list_friend_requests() where friendship_id = pg_temp.get_var('friend_ab')), 'incoming', 'pending request is listed as incoming for bob');
select pg_temp.expect_text((select handle from public.list_friend_requests() where friendship_id = pg_temp.get_var('friend_ab')), 'alice', 'incoming request exposes the requester handle');
select pg_temp.expect_error($sql$ select * from public.send_friend_request('alice') $sql$, '23505', 'cannot send a reverse request while the other request is pending');
select pg_temp.expect_bool((select status = 'accepted' and responded_at is not null from public.respond_friend_request(pg_temp.get_var('friend_ab'), true)), true, 'addressee accepts the request');
select pg_temp.expect_error($sql$ select * from public.respond_friend_request(pg_temp.get_var('friend_ab'), true) $sql$, 'P0001', 'an already handled request cannot be answered again');
select pg_temp.expect_error($sql$ select * from public.send_friend_request('alice') $sql$, '23505', 'request between existing friends is a conflict');
select pg_temp.expect_count((select count(*) from public.list_friends()), 1, 'bob now lists alice as a friend');
select pg_temp.expect_text((select handle from public.list_friends()), 'alice', 'friend list returns alice');
select pg_temp.expect_count((select count(*) from public.list_friend_requests()), 0, 'accepted requests disappear from list_friend_requests');
select pg_temp.expect_count((select count(*) from public.list_blocked_users()), 0, 'rider with no blocks lists no blocked users');

-- Friend visibility: bob now sees alice's public + friends-default rides, never the private one.
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.alice()), 3, 'friend bob sees alice''s public, friends-inherited and old friends rides, not the private one');
select pg_temp.expect_count((select count(*) from public.activities where id = pg_temp.a_private()), 0, 'per-activity private ride stays hidden from a friend');
select pg_temp.expect_count((select count(*) from public.get_profile(pg_temp.alice())), 1, 'friend bob can read alice''s profile projection');
select pg_temp.expect_text((select display_name from public.get_profile(pg_temp.alice())), 'Alice', 'friend projection has alice''s display name');
select pg_temp.expect_bool(public.can_view_activity(pg_temp.bob(), pg_temp.a_friends()), true, 'can_view_activity true for a friend on a friends-default ride');
select pg_temp.expect_bool(public.can_view_activity(pg_temp.bob(), pg_temp.a_private()), false, 'can_view_activity false for a friend on a private ride');
select pg_temp.expect_count((select count(*) from public.gear where user_id = pg_temp.alice()), 0, 'friends still cannot read raw gear rows');

-- Leaderboard numbers as seen by friend bob.
select pg_temp.expect_count((select count(*) from public.friend_leaderboard('distance_m', 'weekly')), 2, 'bob''s weekly leaderboard lists bob + alice');
select pg_temp.expect_bool((select rank = 1 and user_id = pg_temp.bob() and value = 85000 and is_self from public.friend_leaderboard('distance_m', 'weekly') where rank = 1), true, 'bob leads his own weekly distance (85000 m, own private ride included)');
select pg_temp.expect_bool((select rank = 2 and value = 45000 and not is_self from public.friend_leaderboard('distance_m', 'weekly') where user_id = pg_temp.alice()), true, 'bob sees alice''s 45000 m (private ride excluded)');
select pg_temp.expect_bool((select value = 2 from public.friend_leaderboard('rides', 'weekly') where user_id = pg_temp.alice()), true, 'bob sees 2 weekly rides for alice');
select pg_temp.expect_bool((select value = 3 from public.friend_leaderboard('rides', 'weekly') where user_id = pg_temp.bob()), true, 'bob''s own weekly rides count all 3 rides');
select pg_temp.expect_bool((select value = 80 from public.friend_leaderboard('tss_load', 'weekly') where user_id = pg_temp.alice()), true, 'bob sees alice''s visible tss_load only (80)');
select pg_temp.expect_bool((select value = 500 from public.friend_leaderboard('elevation_gain_m', 'weekly') where user_id = pg_temp.alice()), true, 'bob sees alice''s visible elevation only (500 m)');
select pg_temp.expect_bool((select value = 5400 from public.friend_leaderboard('duration_s', 'weekly') where user_id = pg_temp.alice()), true, 'bob sees alice''s visible duration only (5400 s)');
select pg_temp.expect_count((select count(*) from public.friend_leaderboard('distance_m', 'all_time')), 2, 'all_time leaderboard has the same two riders');
select pg_temp.expect_bool((select value = 50000 from public.friend_leaderboard('distance_m', 'all_time') where user_id = pg_temp.alice()), true, 'all_time view includes alice''s 40-day-old friends ride (50000 m)');
select pg_temp.expect_bool((select value = 45000 from public.friend_leaderboard('distance_m', 'monthly') where user_id = pg_temp.alice()), true, 'monthly view excludes the 40-day-old ride (45000 m)');
select pg_temp.expect_error($sql$ select * from public.friend_leaderboard('calories', 'weekly') $sql$, '22023', 'unsupported leaderboard metric rejected');
select pg_temp.expect_error($sql$ select * from public.friend_leaderboard('distance_m', 'daily') $sql$, '22023', 'unsupported leaderboard period rejected');
select pg_temp.logout();

-- Per-activity visibility override, changed by the owner.
select pg_temp.login(pg_temp.alice());
select pg_temp.expect_count((select count(*) from public.list_friends()), 1, 'alice lists bob as a friend');
select pg_temp.expect_count((select count(*) from public.list_friend_requests()), 0, 'alice has no pending requests left');
update public.activities set visibility = 'private' where id = pg_temp.a_friends();
select pg_temp.logout();
select pg_temp.login(pg_temp.bob());
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.alice()), 2, 'owner override to private hides the ride from a friend');
select pg_temp.logout();
select pg_temp.login(pg_temp.alice());
update public.activities set visibility = 'friends' where id = pg_temp.a_friends();
select pg_temp.logout();
select pg_temp.login(pg_temp.bob());
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.alice()), 3, 'explicit friends visibility shows the ride to a friend');
select pg_temp.expect_bool(public.can_view_activity(pg_temp.bob(), pg_temp.a_old()), true, '40-day-old friends-inherited ride is visible to a friend');
select pg_temp.logout();
select pg_temp.login(pg_temp.alice());
update public.activities set visibility = null where id = pg_temp.a_friends();
select pg_temp.logout();
select pg_temp.login(pg_temp.bob());
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.alice()), 3, 'restoring NULL visibility re-inherits friends default');
select pg_temp.logout();

-- ============================================================================
-- 5. More friendships, pair uniqueness, leaderboard visibility + opt-out
-- ============================================================================

-- alice <-> erin (erin has leaderboard_opt_out = true)
select pg_temp.login(pg_temp.alice());
select pg_temp.set_var('friend_ae', (select id from public.send_friend_request('erin')));
select pg_temp.logout();
select pg_temp.login(pg_temp.erin());
select pg_temp.expect_bool((select status = 'accepted' from public.respond_friend_request(pg_temp.get_var('friend_ae'), true)), true, 'erin accepts alice''s friend request');
select pg_temp.logout();

-- carol <-> dave
select pg_temp.login(pg_temp.carol());
select pg_temp.set_var('friend_cd', (select id from public.send_friend_request('dave')));
select pg_temp.logout();
select pg_temp.login(pg_temp.dave());
select pg_temp.expect_bool((select status = 'accepted' from public.respond_friend_request(pg_temp.get_var('friend_cd'), true)), true, 'dave accepts carol''s friend request');
select pg_temp.logout();

-- Pair uniqueness + decline + re-request lifecycle (carol -> alice).
select pg_temp.login(pg_temp.carol());
select pg_temp.set_var('friend_ca', (select id from public.send_friend_request('alice')));
select pg_temp.expect_text((select id::text from public.send_friend_request('alice')), pg_temp.get_var('friend_ca')::text, 'repeating a pending request returns the same row');
select pg_temp.logout();
select pg_temp.login(pg_temp.alice());
select pg_temp.expect_error($sql$ select * from public.send_friend_request('carol') $sql$, '23505', 'reverse request while carol''s request is pending is a conflict');
select pg_temp.expect_text((select direction from public.list_friend_requests() where friendship_id = pg_temp.get_var('friend_ca')), 'incoming', 'alice sees carol''s request as incoming');
select pg_temp.expect_bool((select status = 'declined' and responded_at is not null from public.respond_friend_request(pg_temp.get_var('friend_ca'), false)), true, 'alice declines carol''s request');
select pg_temp.logout();
select pg_temp.login(pg_temp.carol());
select pg_temp.expect_count((select count(*) from public.friendships where least(requester_id, addressee_id) = least(pg_temp.alice(), pg_temp.carol()) and greatest(requester_id, addressee_id) = greatest(pg_temp.alice(), pg_temp.carol())), 1, 'declined request leaves exactly one row for the pair');
select pg_temp.expect_bool((select id = pg_temp.get_var('friend_ca') and status = 'pending' and responded_at is null from public.send_friend_request('alice')), true, 'declined pair can be re-requested by reusing the row');
select pg_temp.expect_count((select count(*) from public.friendships where least(requester_id, addressee_id) = least(pg_temp.alice(), pg_temp.carol()) and greatest(requester_id, addressee_id) = greatest(pg_temp.alice(), pg_temp.carol())), 1, 're-request never creates a second row for the pair');
select pg_temp.logout();
select pg_temp.login(pg_temp.alice());
select pg_temp.expect_bool(public.remove_friend(pg_temp.get_var('friend_ca')), true, 'addressee can remove a pending request');
select pg_temp.logout();
select pg_temp.login(pg_temp.carol());
select pg_temp.expect_count((select count(*) from public.friendships where addressee_id = pg_temp.alice()), 0, 'pending request row is gone after removal');
select pg_temp.logout();

-- Leaderboard: alice excludes opted-out erin, sees only bob's visible rides.
select pg_temp.login(pg_temp.alice());
select pg_temp.expect_count((select count(*) from public.friend_leaderboard('distance_m', 'weekly')), 2, 'alice''s leaderboard excludes opted-out erin');
select pg_temp.expect_bool((select bool_and(user_id <> pg_temp.erin()) from public.friend_leaderboard('distance_m', 'weekly')), true, 'opt-out erin never appears in alice''s leaderboard');
select pg_temp.expect_bool((select rank = 1 and value = 55000 and is_self from public.friend_leaderboard('distance_m', 'weekly') where user_id = pg_temp.alice()), true, 'alice leads her weekly distance with all own rides (55000 m)');
select pg_temp.expect_bool((select rank = 2 and value = 45000 and not is_self from public.friend_leaderboard('distance_m', 'weekly') where user_id = pg_temp.bob()), true, 'alice sees bob''s visible-only weekly distance (45000 m)');
select pg_temp.expect_bool((select rank = 1 and value = 60000 from public.friend_leaderboard('distance_m', 'all_time') where user_id = pg_temp.alice()), true, 'all_time includes alice''s historic ride (60000 m)');
select pg_temp.expect_bool((select rank = 2 and value = 45000 from public.friend_leaderboard('distance_m', 'all_time') where user_id = pg_temp.bob()), true, 'all_time still hides bob''s private ride (45000 m)');
select pg_temp.expect_bool((select count(*) = 2 and bool_and(rank = 1) from public.friend_leaderboard('tss_load', 'weekly')), true, 'tied tss_load (100 each) shares rank 1');
select pg_temp.expect_bool((select rank = 1 and value = 100 from public.friend_leaderboard('tss_load', 'weekly') where user_id = pg_temp.alice()), true, 'alice weekly tss_load = 100');
select pg_temp.expect_bool((select rank = 1 and value = 100 from public.friend_leaderboard('tss_load', 'weekly') where user_id = pg_temp.bob()), true, 'bob visible weekly tss_load = 100');
select pg_temp.expect_bool((select rank = 1 and value = 3 from public.friend_leaderboard('rides', 'weekly') where user_id = pg_temp.alice()), true, 'alice weekly rides = 3 (rank 1)');
select pg_temp.expect_bool((select rank = 2 and value = 2 from public.friend_leaderboard('rides', 'weekly') where user_id = pg_temp.bob()), true, 'bob weekly rides visible to alice = 2 (rank 2)');
select pg_temp.expect_bool((select rank = 2 and value = 6000 from public.friend_leaderboard('duration_s', 'weekly') where user_id = pg_temp.bob()), true, 'bob weekly duration visible to alice = 6000 s');
select pg_temp.expect_bool((select rank = 2 and value = 550 from public.friend_leaderboard('elevation_gain_m', 'weekly') where user_id = pg_temp.bob()), true, 'bob weekly elevation visible to alice = 550 m');
select pg_temp.logout();

-- Opted-out erin still sees friends, but never herself.
select pg_temp.login(pg_temp.erin());
select pg_temp.expect_count((select count(*) from public.friend_leaderboard('distance_m', 'weekly')), 1, 'opted-out erin still sees her friend alice');
select pg_temp.expect_bool((select bool_and(user_id <> pg_temp.erin() and not is_self) from public.friend_leaderboard('distance_m', 'weekly')), true, 'opted-out erin is excluded from her own leaderboard output');
select pg_temp.expect_bool((select value = 45000 and user_id = pg_temp.alice() from public.friend_leaderboard('distance_m', 'weekly')), true, 'erin sees alice''s friends-visible weekly distance (45000 m)');
select pg_temp.expect_count((select count(*) from public.list_friends()), 1, 'erin still lists alice as a friend');

-- Opt back in: erin appears on alice's leaderboard; opt out again removes her.
update public.profiles set leaderboard_opt_out = false where id = pg_temp.erin();
select pg_temp.logout();
select pg_temp.login(pg_temp.alice());
select pg_temp.expect_count((select count(*) from public.friend_leaderboard('distance_m', 'weekly')), 3, 'erin appears on alice''s leaderboard after opting back in');
select pg_temp.expect_bool((select rank = 3 and value = 12000 from public.friend_leaderboard('distance_m', 'weekly') where user_id = pg_temp.erin()), true, 'opt-in erin ranks third with 12000 m');
select pg_temp.logout();
select pg_temp.login(pg_temp.erin());
update public.profiles set leaderboard_opt_out = true where id = pg_temp.erin();
select pg_temp.logout();
select pg_temp.login(pg_temp.alice());
select pg_temp.expect_count((select count(*) from public.friend_leaderboard('distance_m', 'weekly')), 2, 'opting out again removes erin from alice''s leaderboard');
select pg_temp.logout();

-- Private profile: friends lose profile + friends-default rides + leaderboard
-- presence, but an explicitly public ride stays visible.
select pg_temp.login(pg_temp.bob());
update public.profiles set visibility = 'private' where id = pg_temp.bob();
select pg_temp.logout();
select pg_temp.login(pg_temp.alice());
select pg_temp.expect_count((select count(*) from public.get_profile(pg_temp.bob())), 0, 'private profile is hidden from a friend');
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.bob()), 1, 'private profile: friend alice sees only bob''s explicitly public ride');
select pg_temp.expect_count((select count(*) from public.friend_leaderboard('distance_m', 'weekly')), 1, 'private-profile friend is excluded from the leaderboard');
select pg_temp.expect_bool((select bool_and(user_id = pg_temp.alice()) from public.friend_leaderboard('distance_m', 'weekly')), true, 'only alice remains on her leaderboard while bob is private');
select pg_temp.logout();
select pg_temp.login(pg_temp.bob());
update public.profiles set visibility = 'friends' where id = pg_temp.bob();
select pg_temp.logout();
select pg_temp.login(pg_temp.alice());
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.bob()), 2, 'restoring friends visibility restores bob''s friends-default ride');
select pg_temp.expect_count((select count(*) from public.friend_leaderboard('distance_m', 'weekly')), 2, 'restoring friends visibility restores bob on the leaderboard');
select pg_temp.logout();

-- Carol's leaderboard (friend dave has no rides) + helper probe guard.
select pg_temp.login(pg_temp.carol());
select pg_temp.expect_count((select count(*) from public.friend_leaderboard('distance_m', 'weekly')), 2, 'carol''s leaderboard = carol + dave');
select pg_temp.expect_bool((select value = 15000 and is_self and rank = 1 from public.friend_leaderboard('distance_m', 'weekly') where user_id = pg_temp.carol()), true, 'carol''s own private ride counts for carol (15000 m)');
select pg_temp.expect_bool((select value = 0 and rank = 2 from public.friend_leaderboard('distance_m', 'weekly') where user_id = pg_temp.dave()), true, 'friend with no rides is listed with value 0');
select pg_temp.expect_bool(public.are_friends(pg_temp.carol(), pg_temp.dave()), true, 'involved rider can check her own friendship');
select pg_temp.logout();
select pg_temp.login(pg_temp.alice());
select pg_temp.expect_bool(public.are_friends(pg_temp.carol(), pg_temp.dave()), false, 'unrelated rider cannot probe carol/dave friendship');
select pg_temp.expect_bool(public.is_blocked(pg_temp.carol(), pg_temp.dave()), false, 'unrelated rider block probe returns false');
select pg_temp.logout();

-- ============================================================================
-- 6. Blocks, unfriend, re-friend lifecycle (bob blocks alice, then unblocks)
-- ============================================================================

select pg_temp.login(pg_temp.bob());
select public.block_user(pg_temp.alice());
select pg_temp.expect_count((select count(*) from public.blocks), 1, 'blocker sees her own block row');
select pg_temp.expect_count((select count(*) from public.list_blocked_users()), 1, 'blocker lists her own blocked rider');
select pg_temp.expect_text((select handle from public.list_blocked_users() where user_id = pg_temp.alice()), 'alice', 'blocked-user list exposes the safe handle projection');
select pg_temp.expect_count((select count(*) from public.friendships), 0, 'blocking removes the friendship in both directions');
select pg_temp.expect_count((select count(*) from public.list_friends()), 0, 'blocked friend disappears from list_friends');
select pg_temp.expect_count((select count(*) from public.get_profile(pg_temp.alice())), 0, 'block hides alice''s profile from bob');
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.alice()), 0, 'block hides even alice''s public ride from bob');
select pg_temp.expect_count((select count(*) from public.friend_leaderboard('distance_m', 'weekly')), 1, 'blocked friend is excluded from bob''s leaderboard');
select pg_temp.expect_bool(public.is_blocked(pg_temp.bob(), pg_temp.alice()), true, 'involved rider sees the block');
select pg_temp.expect_error($sql$ select * from public.send_friend_request('alice') $sql$, '42501', 'request across a block is rejected');
select public.block_user(pg_temp.alice());
select pg_temp.expect_count((select count(*) from public.blocks), 1, 'block_user is idempotent');
select pg_temp.expect_error($sql$ select public.block_user(pg_temp.bob()) $sql$, '22023', 'cannot block yourself');
select pg_temp.expect_error($sql$ select public.block_user('99999999-9999-4999-8999-999999999999') $sql$, 'P0001', 'blocking an unknown rider rejected');
select pg_temp.logout();

select pg_temp.login(pg_temp.alice());
select pg_temp.expect_count((select count(*) from public.blocks), 0, 'blocked rider cannot see who blocked her');
select pg_temp.expect_count((select count(*) from public.list_blocked_users()), 0, 'blocked rider does not see bob''s block in her blocked list');
select pg_temp.expect_count((select count(*) from public.get_profile(pg_temp.bob())), 0, 'block hides bob''s profile from alice too');
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.bob()), 0, 'block hides bob''s public ride from alice too');
select pg_temp.expect_error($sql$ select * from public.send_friend_request('bob') $sql$, '42501', 'request across a block is rejected in either direction');
select public.block_user(pg_temp.bob());
select pg_temp.expect_count((select count(*) from public.blocks), 1, 'alice can also block bob and sees only her own block row');
select pg_temp.expect_count((select count(*) from public.list_blocked_users()), 1, 'alice lists only bob (her own block)');
select pg_temp.expect_text((select handle from public.list_blocked_users()), 'bob', 'alice blocked-user list shows bob');
select pg_temp.logout();

select pg_temp.login(pg_temp.carol());
select pg_temp.expect_bool(public.is_blocked(pg_temp.alice(), pg_temp.bob()), false, 'unrelated rider cannot probe alice/bob block state');
select pg_temp.logout();

select pg_temp.login(pg_temp.alice());
select pg_temp.expect_bool(public.unblock_user(pg_temp.bob()), true, 'alice removes her own block');
select pg_temp.expect_bool(public.unblock_user(pg_temp.bob()), false, 'unblocking again returns false');
select pg_temp.expect_count((select count(*) from public.get_profile(pg_temp.bob())), 0, 'bob''s block alone still hides his profile from alice');
select pg_temp.logout();

select pg_temp.login(pg_temp.bob());
select pg_temp.expect_bool(public.unblock_user(pg_temp.alice()), true, 'bob removes his block');
select pg_temp.expect_bool(public.is_blocked(pg_temp.bob(), pg_temp.alice()), false, 'after both riders unblock, neither block remains');
select pg_temp.expect_count((select count(*) from public.get_profile(pg_temp.alice())), 0, 'after unblocking they are strangers again (the block removed the friendship)');
select pg_temp.logout();

-- Re-friend after a block: new row, decline, re-open same row, accept, unfriend.
select pg_temp.login(pg_temp.alice());
select pg_temp.set_var('friend_ab2', (select id from public.send_friend_request('bob')));
select pg_temp.expect_bool(pg_temp.get_var('friend_ab2') is not null and pg_temp.get_var('friend_ab2') <> pg_temp.get_var('friend_ab'), true, 'after a block a fresh friend request creates a new row');
select pg_temp.logout();
select pg_temp.login(pg_temp.bob());
select pg_temp.expect_bool((select status = 'declined' and responded_at is not null from public.respond_friend_request(pg_temp.get_var('friend_ab2'), false)), true, 'bob declines the new request');
select pg_temp.logout();
select pg_temp.login(pg_temp.alice());
select pg_temp.expect_bool((select id = pg_temp.get_var('friend_ab2') and status = 'pending' and responded_at is null and requester_id = pg_temp.alice() from public.send_friend_request('bob')), true, 'declined pair is re-opened by reusing the row');
select pg_temp.logout();
select pg_temp.login(pg_temp.bob());
select pg_temp.expect_bool((select id = pg_temp.get_var('friend_ab2') and status = 'accepted' and responded_at is not null from public.respond_friend_request(pg_temp.get_var('friend_ab2'), true)), true, 'bob accepts the re-opened request (same row id)');
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.alice()), 3, 'friendship visibility restored after re-accept');
select pg_temp.expect_bool(public.remove_friend(pg_temp.get_var('friend_ab2')), true, 'bob removes the friendship');
select pg_temp.expect_bool(public.remove_friend(pg_temp.get_var('friend_ab2')), false, 'removing an already removed friendship returns false');
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.alice()), 1, 'after unfriending bob sees only alice''s public ride');
select pg_temp.expect_count((select count(*) from public.get_profile(pg_temp.alice())), 0, 'after unfriending alice''s profile is hidden from bob again');
select pg_temp.expect_count((select count(*) from public.friend_leaderboard('distance_m', 'weekly')), 1, 'after unfriending bob''s leaderboard lists only bob');
select pg_temp.logout();

-- ============================================================================
-- 7. service_role worker paths, constraints, and cascades
-- ============================================================================

select pg_temp.login_service();

select pg_temp.expect_count((select count(*) from public.gear where id = pg_temp.gear_b1()), 1, 'bob''s gear survived alice''s delete attempt');
select pg_temp.expect_count((select count(*) from public.external_connections where user_id = pg_temp.alice()), 1, 'service_role can read external_connections');
select pg_temp.expect_text((select access_token_encrypted from public.external_connections where user_id = pg_temp.alice()), 'ciphertext-alice-access', 'service_role can read encrypted token columns');
select pg_temp.expect_count(
  (select count(*) from public.activities
   where user_id in (pg_temp.alice(), pg_temp.bob(), pg_temp.carol(), pg_temp.dave(), pg_temp.erin())),
  10, 'service_role bypasses RLS on activities (sees all 10 fixture rides)');

insert into public.external_sync_jobs (user_id, activity_id, provider) values (pg_temp.bob(), pg_temp.b_friends(), 'strava');
select pg_temp.expect_error($sql$ insert into public.external_sync_jobs (user_id, activity_id, provider) values (pg_temp.bob(), pg_temp.b_friends(), 'strava') $sql$, '23505', 'one sync job per provider/activity/kind');
select pg_temp.expect_error($sql$ insert into public.external_sync_jobs (user_id, activity_id, provider) values (pg_temp.alice(), pg_temp.b_friends(), 'strava') $sql$, '23503', 'sync job user_id must own activity_id');
select pg_temp.expect_error($sql$ insert into public.external_sync_jobs (user_id, activity_id, provider, kind) values (pg_temp.bob(), pg_temp.b_friends(), 'garmin', 'upload_activity') $sql$, '23514', 'invalid sync job provider rejected');
select pg_temp.expect_error($sql$ insert into public.external_sync_jobs (user_id, activity_id, provider, status) values (pg_temp.bob(), pg_temp.b_pub(), 'strava', 'paused') $sql$, '23514', 'invalid sync job status rejected');

select pg_temp.expect_error($sql$ insert into public.external_activity_links (user_id, activity_id, provider, external_activity_id, uploaded_at, status) values (pg_temp.alice(), pg_temp.a_pub(), 'strava', 'strava-a1-dup', now(), 'uploaded') $sql$, '23505', 'unique (activity_id, provider) on external_activity_links');
select pg_temp.expect_error($sql$ insert into public.external_activity_links (user_id, activity_id, provider, external_activity_id, uploaded_at, status) values (pg_temp.bob(), pg_temp.b_friends(), 'strava', 'strava-a1', now(), 'uploaded') $sql$, '23505', 'unique (provider, external_activity_id) on external_activity_links');
select pg_temp.expect_error($sql$ insert into public.external_activity_links (user_id, activity_id, provider, external_activity_id, uploaded_at, status) values (pg_temp.alice(), pg_temp.b_friends(), 'strava', 'strava-b2', now(), 'uploaded') $sql$, '23503', 'link user_id must own activity_id');
select pg_temp.expect_error($sql$ insert into public.external_activity_links (user_id, activity_id, provider, external_activity_id, uploaded_at, status) values (pg_temp.bob(), pg_temp.b_pub(), 'strava', 'strava-b1', null, 'uploaded') $sql$, '23514', 'uploaded link requires external id and uploaded_at');
insert into public.external_activity_links (user_id, activity_id, provider, external_activity_id, uploaded_at, status) values (pg_temp.bob(), pg_temp.b_friends(), 'strava', 'strava-b2', now(), 'uploaded');

insert into public.leaderboard_snapshots (scope, period_kind, period_start, metric, user_id, value, rank) values ('friends', 'weekly', '2026-12-21', 'distance_m', pg_temp.alice(), 55000, 1);
select pg_temp.expect_count((select count(*) from public.leaderboard_snapshots where user_id = pg_temp.alice()), 1, 'service_role can write leaderboard snapshots');
select pg_temp.expect_error($sql$ insert into public.leaderboard_snapshots (scope, period_kind, period_start, metric, user_id, value, rank) values ('friends', 'weekly', '2026-12-21', 'distance_m', pg_temp.alice(), 1, 1) $sql$, '23505', 'one snapshot row per scope/period/metric/user');

select pg_temp.logout();

select pg_temp.login(pg_temp.bob());
select pg_temp.expect_count((select count(*) from public.external_activity_links), 1, 'bob reads only his own external link row');
select pg_temp.expect_text((select external_activity_id from public.external_activity_links), 'strava-b2', 'bob''s link row is the strava-b2 upload');
select pg_temp.logout();
select pg_temp.login(pg_temp.alice());
select pg_temp.expect_count((select count(*) from public.external_activity_links), 1, 'alice reads only her own external link row');
select pg_temp.logout();

-- Deleting the auth user cascades through profiles to every owned table.
delete from auth.users where id = pg_temp.erin();
select pg_temp.expect_count((select count(*) from public.profiles where id = pg_temp.erin()), 0, 'deleting the auth user cascades to the profile');
select pg_temp.expect_count((select count(*) from public.activities where user_id = pg_temp.erin()), 0, 'deleting the auth user cascades to activities');
select pg_temp.expect_count((select count(*) from public.friendships where requester_id = pg_temp.erin() or addressee_id = pg_temp.erin()), 0, 'deleting the auth user cascades to friendships');

select 'ALL RLS/RPC TESTS PASSED' as rls_test_result;

rollback;
