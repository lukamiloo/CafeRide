-- ============================================================================
-- CafeRide cloud schema — 0002_rls
--
-- Row-Level Security, visibility helper functions, and explicit table/function
-- grants. Every table is default-deny: RLS is enabled everywhere, policies are
-- scoped `to authenticated` (anon has no access at all), and service-only
-- tables have no API-role policies or grants.
--
-- Grants are written out explicitly so the schema behaves the same whether the
-- platform auto-grants new public tables to anon/authenticated (local Supabase
-- CLI default) or keeps them closed until granted (self-hosted privileges.sql).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Visibility helpers (security definer so RLS policies never recurse)
--
-- Each helper takes the acting user id explicitly (always auth.uid() from
-- policies/RPCs). When called directly by a signed-in user through the API the
-- caller must be part of the requested pair, otherwise the helper returns
-- false: authenticated users cannot probe other riders' friendships, blocks or
-- visibility. Internal callers (postgres/service_role, auth.uid() IS NULL) are
-- trusted. All helpers are read-only and use an empty search_path.
-- ----------------------------------------------------------------------------

-- True when a and b have an accepted friendship and neither has blocked the other.
create or replace function public.are_friends(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_a is not null
     and p_b is not null
     and p_a <> p_b
     and (auth.uid() is null or auth.uid() in (p_a, p_b))
     and exists (
       select 1
       from public.friendships f
       where f.status = 'accepted'
         and ((f.requester_id = p_a and f.addressee_id = p_b)
           or (f.requester_id = p_b and f.addressee_id = p_a))
     )
     and not exists (
       select 1
       from public.blocks b
       where (b.blocker_id = p_a and b.blocked_id = p_b)
          or (b.blocker_id = p_b and b.blocked_id = p_a)
     );
$$;

comment on function public.are_friends(uuid, uuid) is
  'True when the two riders are accepted friends and neither blocks the other.';

-- True when either rider has blocked the other (blocks work both ways).
create or replace function public.is_blocked(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_a is not null
     and p_b is not null
     and (auth.uid() is null or auth.uid() in (p_a, p_b))
     and exists (
       select 1
       from public.blocks b
       where (b.blocker_id = p_a and b.blocked_id = p_b)
          or (b.blocker_id = p_b and b.blocked_id = p_a)
     );
$$;

comment on function public.is_blocked(uuid, uuid) is
  'True when either rider has blocked the other (blocks hide visibility both ways).';

-- Can the viewer see the target rider's profile projection?
--   self                                  -> yes
--   blocked either way                    -> no
--   profile.visibility = 'public'         -> yes (signed-in viewers)
--   profile.visibility = 'friends'        -> accepted friends only
--   profile.visibility = 'private'        -> only the owner
create or replace function public.can_view_profile(p_viewer uuid, p_target uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_visibility text;
begin
  if p_viewer is null or p_target is null then
    return false;
  end if;
  if auth.uid() is not null and p_viewer is distinct from auth.uid() then
    return false;
  end if;
  if p_viewer = p_target then
    return true;
  end if;

  select p.visibility into v_visibility
  from public.profiles p
  where p.id = p_target;
  if not found then
    return false;
  end if;

  if exists (
    select 1 from public.blocks b
    where (b.blocker_id = p_viewer and b.blocked_id = p_target)
       or (b.blocker_id = p_target and b.blocked_id = p_viewer)
  ) then
    return false;
  end if;

  if v_visibility = 'public' then
    return true;
  end if;
  if v_visibility = 'friends' then
    return public.are_friends(p_viewer, p_target);
  end if;
  return false;
end;
$$;

comment on function public.can_view_profile(uuid, uuid) is
  'True when the viewer may see the target profile (self, public, or accepted friend of a non-private profile; never across a block).';

-- Can the viewer see this activity row? Mirrors the activities SELECT policy.
--   owner                                  -> yes
--   blocked either way                     -> no
--   effective = public                     -> yes (signed-in viewers)
--   effective = friends                    -> accepted friends, and only while
--                                             the owner profile is not private
--   effective = private                    -> no
-- effective visibility = coalesce(activity.visibility, profile.visibility), so
-- NULL on an activity inherits the rider's default; an explicit per-activity
-- value overrides it (but a private profile still hides its rides from friends).
create or replace function public.can_view_activity(p_viewer uuid, p_activity_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_activity_visibility text;
  v_profile_visibility text;
  v_effective text;
begin
  if p_viewer is null or p_activity_id is null then
    return false;
  end if;
  if auth.uid() is not null and p_viewer is distinct from auth.uid() then
    return false;
  end if;

  select a.user_id, a.visibility, p.visibility
    into v_owner, v_activity_visibility, v_profile_visibility
  from public.activities a
  join public.profiles p on p.id = a.user_id
  where a.id = p_activity_id;
  if not found then
    return false;
  end if;

  if v_owner = p_viewer then
    return true;
  end if;

  if exists (
    select 1 from public.blocks b
    where (b.blocker_id = p_viewer and b.blocked_id = v_owner)
       or (b.blocker_id = v_owner and b.blocked_id = p_viewer)
  ) then
    return false;
  end if;

  v_effective := coalesce(v_activity_visibility, v_profile_visibility);

  if v_effective = 'public' then
    return true;
  end if;
  if v_effective = 'friends' then
    return v_profile_visibility <> 'private'
       and public.are_friends(p_viewer, v_owner);
  end if;
  return false;
end;
$$;

comment on function public.can_view_activity(uuid, uuid) is
  'True when the viewer may read the activity (owner, public, or friend of a non-private rider with a non-private ride).';

-- ----------------------------------------------------------------------------
-- Enable RLS everywhere (default deny)
-- ----------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.gear enable row level security;
alter table public.gear_components enable row level security;
alter table public.activities enable row level security;
alter table public.activity_streams enable row level security;
alter table public.friendships enable row level security;
alter table public.blocks enable row level security;
alter table public.external_connections enable row level security;
alter table public.external_activity_links enable row level security;
alter table public.external_sync_jobs enable row level security;
alter table public.leaderboard_snapshots enable row level security;

-- ----------------------------------------------------------------------------
-- profiles — owner may read/insert/update own row. No DELETE policy: deleting
-- the auth user (service_role / admin API) cascades to the profile. Friends
-- read the reduced projection through public.get_profile().
-- ----------------------------------------------------------------------------

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own
  on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- ----------------------------------------------------------------------------
-- gear & gear_components — owner-only CRUD; friends never read raw gear rows.
-- ----------------------------------------------------------------------------

drop policy if exists gear_select_own on public.gear;
create policy gear_select_own
  on public.gear for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists gear_insert_own on public.gear;
create policy gear_insert_own
  on public.gear for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists gear_update_own on public.gear;
create policy gear_update_own
  on public.gear for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists gear_delete_own on public.gear;
create policy gear_delete_own
  on public.gear for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists gear_components_select_own on public.gear_components;
create policy gear_components_select_own
  on public.gear_components for select to authenticated
  using (exists (
    select 1 from public.gear g
    where g.id = gear_components.gear_id and g.user_id = (select auth.uid())
  ));

drop policy if exists gear_components_insert_own on public.gear_components;
create policy gear_components_insert_own
  on public.gear_components for insert to authenticated
  with check (exists (
    select 1 from public.gear g
    where g.id = gear_components.gear_id and g.user_id = (select auth.uid())
  ));

drop policy if exists gear_components_update_own on public.gear_components;
create policy gear_components_update_own
  on public.gear_components for update to authenticated
  using (exists (
    select 1 from public.gear g
    where g.id = gear_components.gear_id and g.user_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.gear g
    where g.id = gear_components.gear_id and g.user_id = (select auth.uid())
  ));

drop policy if exists gear_components_delete_own on public.gear_components;
create policy gear_components_delete_own
  on public.gear_components for delete to authenticated
  using (exists (
    select 1 from public.gear g
    where g.id = gear_components.gear_id and g.user_id = (select auth.uid())
  ));

-- ----------------------------------------------------------------------------
-- activities — owner CRUD everywhere; friends/public can read only what
-- can_view_activity() allows (server-side, independent of client filters).
-- ----------------------------------------------------------------------------

drop policy if exists activities_select_visible on public.activities;
create policy activities_select_visible
  on public.activities for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.can_view_activity((select auth.uid()), id)
  );

drop policy if exists activities_insert_own on public.activities;
create policy activities_insert_own
  on public.activities for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists activities_update_own on public.activities;
create policy activities_update_own
  on public.activities for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists activities_delete_own on public.activities;
create policy activities_delete_own
  on public.activities for delete to authenticated
  using (user_id = (select auth.uid()));

-- ----------------------------------------------------------------------------
-- activity_streams — owner-only CRUD through ownership of the parent activity.
-- ----------------------------------------------------------------------------

drop policy if exists activity_streams_select_own on public.activity_streams;
create policy activity_streams_select_own
  on public.activity_streams for select to authenticated
  using (exists (
    select 1 from public.activities a
    where a.id = activity_streams.activity_id and a.user_id = (select auth.uid())
  ));

drop policy if exists activity_streams_insert_own on public.activity_streams;
create policy activity_streams_insert_own
  on public.activity_streams for insert to authenticated
  with check (exists (
    select 1 from public.activities a
    where a.id = activity_streams.activity_id and a.user_id = (select auth.uid())
  ));

drop policy if exists activity_streams_update_own on public.activity_streams;
create policy activity_streams_update_own
  on public.activity_streams for update to authenticated
  using (exists (
    select 1 from public.activities a
    where a.id = activity_streams.activity_id and a.user_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.activities a
    where a.id = activity_streams.activity_id and a.user_id = (select auth.uid())
  ));

drop policy if exists activity_streams_delete_own on public.activity_streams;
create policy activity_streams_delete_own
  on public.activity_streams for delete to authenticated
  using (exists (
    select 1 from public.activities a
    where a.id = activity_streams.activity_id and a.user_id = (select auth.uid())
  ));

-- ----------------------------------------------------------------------------
-- friendships — participants can read their own rows (pending, accepted,
-- declined). INSERT/UPDATE/DELETE are intentionally not granted: every write
-- goes through the validated RPCs in 0003_rpcs.sql, which prevents spoofing
-- requester_id/addressee_id/status.
-- ----------------------------------------------------------------------------

drop policy if exists friendships_select_participant on public.friendships;
create policy friendships_select_participant
  on public.friendships for select to authenticated
  using (
    requester_id = (select auth.uid())
    or addressee_id = (select auth.uid())
  );

-- ----------------------------------------------------------------------------
-- blocks — a user can see only their own block list. Writes go through
-- public.block_user() / public.unblock_user() so blocking also removes the
-- friendship; the blocked rider never learns about the block through RLS.
-- ----------------------------------------------------------------------------

drop policy if exists blocks_select_own on public.blocks;
create policy blocks_select_own
  on public.blocks for select to authenticated
  using (blocker_id = (select auth.uid()));

-- ----------------------------------------------------------------------------
-- external_connections — NO policies for anon/authenticated: only service_role
-- touches this table. Owners read non-secret metadata via list_external_connections().
-- external_sync_jobs & leaderboard_snapshots — same, service_role only.
-- ----------------------------------------------------------------------------

-- ----------------------------------------------------------------------------
-- external_activity_links — owners may read their own upload status; the
-- worker (service_role) performs all writes.
-- ----------------------------------------------------------------------------

drop policy if exists external_activity_links_select_own on public.external_activity_links;
create policy external_activity_links_select_own
  on public.external_activity_links for select to authenticated
  using (user_id = (select auth.uid()));

-- ----------------------------------------------------------------------------
-- Table grants
-- ----------------------------------------------------------------------------

grant usage on schema public to anon, authenticated, service_role;

-- Start from a clean slate for API roles on every app table.
revoke all on table
  public.profiles,
  public.gear,
  public.gear_components,
  public.activities,
  public.activity_streams,
  public.friendships,
  public.blocks,
  public.external_connections,
  public.external_activity_links,
  public.external_sync_jobs,
  public.leaderboard_snapshots
from anon, authenticated;

-- Signed-in users: exactly what the policies above allow.
grant select, insert, update on table public.profiles to authenticated;
grant select, insert, update, delete on table public.gear to authenticated;
grant select, insert, update, delete on table public.gear_components to authenticated;
grant select, insert, update, delete on table public.activities to authenticated;
grant select, insert, update, delete on table public.activity_streams to authenticated;
grant select on table public.friendships to authenticated;
grant select on table public.blocks to authenticated;
grant select on table public.external_activity_links to authenticated;
-- service-only tables (tokens, job queue, snapshots): no API-role grants.
revoke all on table public.external_connections from anon, authenticated;
revoke all on table public.external_sync_jobs from anon, authenticated;
revoke all on table public.leaderboard_snapshots from anon, authenticated;

-- service_role is the trusted server role (bypasses RLS) used by workers.
grant all privileges on table
  public.profiles,
  public.gear,
  public.gear_components,
  public.activities,
  public.activity_streams,
  public.friendships,
  public.blocks,
  public.external_connections,
  public.external_activity_links,
  public.external_sync_jobs,
  public.leaderboard_snapshots
to service_role;
grant usage, select on all sequences in schema public to service_role;

-- ----------------------------------------------------------------------------
-- Function grants for trigger helpers (not callable through the API; triggers
-- do not check EXECUTE privileges at runtime).
-- ----------------------------------------------------------------------------

revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.guard_immutable_columns() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.activities_guard_gear_owner() from public, anon, authenticated;
revoke all on function public.guard_activity_owner() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- Visibility helpers: needed by RLS policies (run as authenticated), so
-- authenticated keeps EXECUTE; anon/PUBLIC get nothing.
-- ----------------------------------------------------------------------------

revoke all on function public.are_friends(uuid, uuid) from public, anon;
revoke all on function public.is_blocked(uuid, uuid) from public, anon;
revoke all on function public.can_view_profile(uuid, uuid) from public, anon;
revoke all on function public.can_view_activity(uuid, uuid) from public, anon;

grant execute on function public.are_friends(uuid, uuid) to authenticated;
grant execute on function public.is_blocked(uuid, uuid) to authenticated;
grant execute on function public.can_view_profile(uuid, uuid) to authenticated;
grant execute on function public.can_view_activity(uuid, uuid) to authenticated;
