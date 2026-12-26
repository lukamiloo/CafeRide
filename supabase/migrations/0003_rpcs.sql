-- ============================================================================
-- CafeRide cloud schema — 0003_rpcs
--
-- Explicit SQL RPCs used by the desktop client instead of direct table access
-- for everything social or secret-adjacent:
--   * profile projection           get_profile
--   * friends                      send_friend_request, respond_friend_request,
--                                  remove_friend, block_user, unblock_user,
--                                  list_friends, list_friend_requests
--   * leaderboards                 friend_leaderboard
--   * Bike Locker convenience      set_default_gear
--   * external connections         list_external_connections (metadata only)
--
-- Security-definer functions run as the migration owner (postgres), pin an
-- empty search_path, take the acting user only from auth.uid(), and are
-- revoked from PUBLIC/anon and granted to authenticated only.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Profile projection
-- ----------------------------------------------------------------------------

-- Reduced, friend-readable profile. Deliberately excludes weight_kg, ftp_w,
-- units, height_cm, birth_year, max_hr, leaderboard_opt_out, appearance and
-- timestamps; the owner also gets this projection from here when looking at
-- other riders (their own full row is readable directly through profiles RLS).
create or replace function public.get_profile(p_user_id uuid)
returns table (
  id uuid,
  handle text,
  display_name text,
  avatar_key text,
  region text,
  visibility text
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.handle, p.display_name, p.avatar_key, p.region, p.visibility
  from public.profiles p
  where p.id = p_user_id
    and (p.id = auth.uid() or public.can_view_profile(auth.uid(), p.id));
$$;

comment on function public.get_profile(uuid) is
  'Caller-visible profile projection (no weight/FTP/HR/birth year/opt-out flag). Returns no row when not visible.';

-- ----------------------------------------------------------------------------
-- Friendships & blocks
-- ----------------------------------------------------------------------------

-- Send a friend request to a rider by handle (case-insensitive).
--   * Idempotent when the caller already has a pending request to that rider.
--   * Declined pairs are re-opened with the caller as requester.
--   * Accepted pairs and reverse-direction pending requests raise 23505.
--   * Blocks in either direction raise 42501 without revealing the block.
create or replace function public.send_friend_request(p_handle text)
returns public.friendships
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_target uuid;
  v_row public.friendships;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select p.id into v_target
  from public.profiles p
  where lower(p.handle) = lower(btrim(coalesce(p_handle, '')));

  if not found then
    raise exception 'No rider with that handle' using errcode = 'P0001';
  end if;

  if v_target = v_uid then
    raise exception 'You cannot send a friend request to yourself' using errcode = '22023';
  end if;

  if public.is_blocked(v_uid, v_target) then
    raise exception 'Friend request not allowed' using errcode = '42501';
  end if;

  select * into v_row
  from public.friendships f
  where (f.requester_id = v_uid and f.addressee_id = v_target)
     or (f.requester_id = v_target and f.addressee_id = v_uid)
  for update;

  if found then
    if v_row.status = 'accepted' then
      raise exception 'You are already friends with this rider' using errcode = '23505';
    elsif v_row.status = 'pending' then
      if v_row.requester_id = v_uid then
        return v_row;
      end if;
      raise exception 'This rider has already sent you a friend request' using errcode = '23505';
    else
      -- Declined earlier: reuse the pair row with the caller as requester.
      update public.friendships f
         set requester_id = v_uid,
             addressee_id = v_target,
             status = 'pending',
             responded_at = null,
             created_at = now()
       where f.id = v_row.id
       returning * into v_row;
      return v_row;
    end if;
  end if;

  begin
    insert into public.friendships (requester_id, addressee_id)
    values (v_uid, v_target)
    returning * into v_row;
  exception
    when unique_violation then
      -- Concurrent request for the same pair won the race.
      raise exception 'A friend request for this rider is already in progress' using errcode = '23505';
  end;

  return v_row;
end;
$$;

comment on function public.send_friend_request(text) is
  'Send a friend request by handle. Idempotent for the caller''s own pending request; cannot spoof requester or self-friend.';

-- Accept or decline a pending request. Only the addressee can respond, and
-- only while the request is pending; everything else raises P0001 ("not found").
create or replace function public.respond_friend_request(p_friendship_id uuid, p_accept boolean)
returns public.friendships
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.friendships;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_accept is null then
    raise exception 'p_accept must be true or false' using errcode = '22023';
  end if;

  select * into v_row
  from public.friendships f
  where f.id = p_friendship_id
  for update;

  if not found or v_row.addressee_id <> v_uid or v_row.status <> 'pending' then
    raise exception 'Friend request not found or already handled' using errcode = 'P0001';
  end if;

  if p_accept and public.is_blocked(v_uid, v_row.requester_id) then
    raise exception 'Friend request not allowed' using errcode = '42501';
  end if;

  update public.friendships f
     set status = case when p_accept then 'accepted' else 'declined' end,
         responded_at = now()
   where f.id = v_row.id
   returning * into v_row;

  return v_row;
end;
$$;

comment on function public.respond_friend_request(uuid, boolean) is
  'Addressee accepts (true) or declines (false) a pending friend request.';

-- Either participant may cancel a pending request, decline it, or unfriend an
-- accepted friendship. Returns true when a row was removed.
create or replace function public.remove_friend(p_friendship_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_deleted integer := 0;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  delete from public.friendships f
   where f.id = p_friendship_id
     and (f.requester_id = v_uid or f.addressee_id = v_uid);

  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

comment on function public.remove_friend(uuid) is
  'Cancel/decline a pending request or remove an accepted friendship (participants only).';

-- Block a rider: hides profiles/activities both ways and removes any pending
-- or accepted friendship between the two in either direction. Idempotent.
create or replace function public.block_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_user_id is null or p_user_id = v_uid then
    raise exception 'You cannot block yourself' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'Rider not found' using errcode = 'P0001';
  end if;

  insert into public.blocks (blocker_id, blocked_id)
  values (v_uid, p_user_id)
  on conflict (blocker_id, blocked_id) do nothing;

  delete from public.friendships f
   where (f.requester_id = v_uid and f.addressee_id = p_user_id)
      or (f.requester_id = p_user_id and f.addressee_id = v_uid);
end;
$$;

comment on function public.block_user(uuid) is
  'Block a rider (idempotent): removes friendships/requests in both directions and denies visibility both ways.';

-- Remove the caller's own block. Does not restore any friendship.
create or replace function public.unblock_user(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_deleted integer := 0;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  delete from public.blocks b
   where b.blocker_id = v_uid and b.blocked_id = p_user_id;

  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

comment on function public.unblock_user(uuid) is
  'Remove the caller''s block on a rider. Returns true when a block was removed.';

-- Accepted friends of the caller, newest ride-relevant profile fields only.
-- Friends whose profile visibility is 'private' (or across a block) are hidden.
create or replace function public.list_friends()
returns table (
  user_id uuid,
  handle text,
  display_name text,
  avatar_key text,
  friends_since timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.id as user_id,
    p.handle,
    p.display_name,
    p.avatar_key,
    coalesce(f.responded_at, f.created_at) as friends_since
  from public.friendships f
  join public.profiles p
    on p.id = case when f.requester_id = auth.uid() then f.addressee_id else f.requester_id end
  where auth.uid() is not null
    and f.status = 'accepted'
    and (f.requester_id = auth.uid() or f.addressee_id = auth.uid())
    and p.visibility <> 'private'
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = p.id)
         or (b.blocker_id = p.id and b.blocked_id = auth.uid())
    )
  order by p.display_name, p.handle;
$$;

comment on function public.list_friends() is
  'Caller''s accepted friends (id, handle, display_name, avatar_key, friends_since). Private/blocked riders are omitted.';

-- Pending friend requests in both directions for the caller: incoming ones can
-- be answered with respond_friend_request(id, ...); outgoing ones cancelled
-- with remove_friend(id).
create or replace function public.list_friend_requests()
returns table (
  friendship_id uuid,
  direction text,
  user_id uuid,
  handle text,
  display_name text,
  avatar_key text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    f.id as friendship_id,
    case when f.addressee_id = auth.uid() then 'incoming' else 'outgoing' end as direction,
    p.id as user_id,
    p.handle,
    p.display_name,
    p.avatar_key,
    f.created_at
  from public.friendships f
  join public.profiles p
    on p.id = case when f.addressee_id = auth.uid() then f.requester_id else f.addressee_id end
  where auth.uid() is not null
    and f.status = 'pending'
    and (f.requester_id = auth.uid() or f.addressee_id = auth.uid())
  order by f.created_at desc;
$$;

comment on function public.list_friend_requests() is
  'Pending friend requests involving the caller (direction = incoming/outgoing) with the other rider''s public profile fields.';

-- ----------------------------------------------------------------------------
-- Leaderboards
-- ----------------------------------------------------------------------------

-- Friends-only leaderboard computed on demand. Participants are the caller and
-- their accepted, non-blocked friends whose profile is not private, excluding
-- anyone with leaderboard_opt_out = true (including the caller). Only
-- activities the caller may see (public.can_view_activity) are summed, so
-- per-activity private overrides and private profiles are respected.
--
-- p_metric: distance_m | duration_s | elevation_gain_m | tss_load | rides
-- p_period: weekly (Monday 00:00 UTC) | monthly (1st 00:00 UTC) | all_time
-- Buckets use activities.started_at. Friends with no qualifying rides are
-- listed with value 0. Ties share a rank (rank(), gaps allowed).
create or replace function public.friend_leaderboard(
  p_metric text default 'distance_m',
  p_period text default 'weekly'
)
returns table (
  rank bigint,
  user_id uuid,
  handle text,
  display_name text,
  avatar_key text,
  value numeric,
  is_self boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_start timestamptz;
  v_end timestamptz;
begin
  if v_uid is null then
    return;
  end if;

  if p_metric is null or p_metric not in ('distance_m', 'duration_s', 'elevation_gain_m', 'tss_load', 'rides') then
    raise exception 'Unsupported leaderboard metric: %', coalesce(p_metric, '<null>')
      using errcode = '22023';
  end if;

  if p_period = 'weekly' then
    -- Truncate in UTC explicitly so the week boundary never depends on the
    -- session time zone: Monday 00:00 UTC through the following Monday.
    v_start := date_trunc('week', now() at time zone 'utc') at time zone 'utc';
    v_end := v_start + interval '7 days';
  elsif p_period = 'monthly' then
    v_start := date_trunc('month', now() at time zone 'utc') at time zone 'utc';
    v_end := v_start + interval '1 month';
  elsif p_period = 'all_time' then
    v_start := null;
    v_end := null;
  else
    raise exception 'Unsupported leaderboard period: %', coalesce(p_period, '<null>')
      using errcode = '22023';
  end if;

  return query
  with participants as (
    select p.id, p.handle, p.display_name, p.avatar_key
    from public.profiles p
    where p.leaderboard_opt_out = false
      and (
        p.id = v_uid
        or (p.visibility <> 'private' and public.are_friends(v_uid, p.id))
      )
  ),
  totals as (
    select
      pt.id,
      pt.handle,
      pt.display_name,
      pt.avatar_key,
      case p_metric
        when 'distance_m' then coalesce(sum(a.distance_m), 0)::numeric
        when 'duration_s' then coalesce(sum(a.duration_s), 0)::numeric
        when 'elevation_gain_m' then coalesce(sum(a.elevation_gain_m), 0)::numeric
        when 'tss_load' then coalesce(sum(a.tss_load), 0)::numeric
        when 'rides' then count(a.id)::numeric
      end as value
    from participants pt
    left join public.activities a
      on a.user_id = pt.id
     and (v_start is null or a.started_at >= v_start)
     and (v_end is null or a.started_at < v_end)
     and public.can_view_activity(v_uid, a.id)
    group by pt.id, pt.handle, pt.display_name, pt.avatar_key
  )
  select
    rank() over (order by t.value desc) as rank,
    t.id as user_id,
    t.handle,
    t.display_name,
    t.avatar_key,
    t.value,
    (t.id = v_uid) as is_self
  from totals t
  order by t.value desc, t.handle asc;
end;
$$;

comment on function public.friend_leaderboard(text, text) is
  'Friends-only leaderboard (caller + accepted non-private friends, excluding leaderboard_opt_out riders) for weekly/monthly/all_time.';

-- ----------------------------------------------------------------------------
-- Bike Locker helper
-- ----------------------------------------------------------------------------

-- Atomically make one of the caller's gear items the default. Runs as the
-- caller (security invoker), so gear RLS restricts every statement to the
-- caller's own rows; a gear id the caller does not own raises P0001.
create or replace function public.set_default_gear(p_gear_id uuid)
returns public.gear
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row public.gear;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select * into v_row
  from public.gear g
  where g.id = p_gear_id
  for update;
  if not found then
    raise exception 'Gear not found' using errcode = 'P0001';
  end if;

  if v_row.retired_at is not null then
    raise exception 'Retired gear cannot be the default' using errcode = '22023';
  end if;

  update public.gear g
     set is_default = false
   where g.user_id = v_row.user_id
     and g.is_default
     and g.id <> v_row.id;

  update public.gear g
     set is_default = true
   where g.id = v_row.id
   returning * into v_row;

  return v_row;
end;
$$;

comment on function public.set_default_gear(uuid) is
  'Make one of the caller''s non-retired gear items the single default (clears the previous default first).';

-- ----------------------------------------------------------------------------
-- External connections (metadata only — tokens never leave the table)
-- ----------------------------------------------------------------------------

-- Owner-visible, non-secret view of the caller's provider connections. The
-- encrypted token columns (access_token_encrypted, refresh_token_encrypted)
-- are not part of the return type, and authenticated/anon have no privileges
-- on public.external_connections itself.
create or replace function public.list_external_connections()
returns table (
  id uuid,
  provider text,
  provider_user_id text,
  status text,
  scopes text[],
  expires_at timestamptz,
  last_sync_at timestamptz,
  metadata jsonb,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.provider, c.provider_user_id, c.status, c.scopes,
         c.expires_at, c.last_sync_at, c.metadata, c.created_at, c.updated_at
  from public.external_connections c
  where auth.uid() is not null
    and c.user_id = auth.uid()
  order by c.provider;
$$;

comment on function public.list_external_connections() is
  'Caller''s external provider connections without token columns. Writes/exchange happen in a service_role worker.';

-- ----------------------------------------------------------------------------
-- Function grants: PUBLIC/anon can never execute RPCs; signed-in users can
-- execute exactly the list below.
-- ----------------------------------------------------------------------------

revoke all on function public.get_profile(uuid) from public, anon;
revoke all on function public.send_friend_request(text) from public, anon;
revoke all on function public.respond_friend_request(uuid, boolean) from public, anon;
revoke all on function public.remove_friend(uuid) from public, anon;
revoke all on function public.block_user(uuid) from public, anon;
revoke all on function public.unblock_user(uuid) from public, anon;
revoke all on function public.list_friends() from public, anon;
revoke all on function public.list_friend_requests() from public, anon;
revoke all on function public.friend_leaderboard(text, text) from public, anon;
revoke all on function public.set_default_gear(uuid) from public, anon;
revoke all on function public.list_external_connections() from public, anon;

grant execute on function public.get_profile(uuid) to authenticated;
grant execute on function public.send_friend_request(text) to authenticated;
grant execute on function public.respond_friend_request(uuid, boolean) to authenticated;
grant execute on function public.remove_friend(uuid) to authenticated;
grant execute on function public.block_user(uuid) to authenticated;
grant execute on function public.unblock_user(uuid) to authenticated;
grant execute on function public.list_friends() to authenticated;
grant execute on function public.list_friend_requests() to authenticated;
grant execute on function public.friend_leaderboard(text, text) to authenticated;
grant execute on function public.set_default_gear(uuid) to authenticated;
grant execute on function public.list_external_connections() to authenticated;
