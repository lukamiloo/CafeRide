-- ============================================================================
-- CafeRide cloud schema — 0004_social_blocks
--
-- Additive social helpers for the Friends UI:
--   * list_friends() is redefined with the friendship id included (an
--     additive column, so existing RPC callers keep working) so the UI can
--     cancel/remove a specific friendship via remove_friend(id).
--   * list_blocked_users() exposes only the caller's own block list with the
--     same safe, reduced profile projection used by list_friends() /
--     list_friend_requests() (id, handle, display_name, avatar_key,
--     blocked_at). It never leaks who blocked whom in the other direction:
--     the blocked rider still cannot read the block row or this list.
-- Writes remain RPC-only via block_user()/unblock_user()/remove_friend() from
-- 0003_rpcs.sql. Visibility and leaderboard filtering is unchanged.
-- ============================================================================

drop function if exists public.list_friends();

create function public.list_friends()
returns table (
  friendship_id uuid,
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
    f.id as friendship_id,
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
  'Caller''s accepted friends (friendship_id, user_id, handle, display_name, avatar_key, friends_since). Private/blocked riders are omitted.';

revoke all on function public.list_friends() from public, anon;
grant execute on function public.list_friends() to authenticated;

create or replace function public.list_blocked_users()
returns table (
  user_id uuid,
  handle text,
  display_name text,
  avatar_key text,
  blocked_at timestamptz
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
    b.created_at as blocked_at
  from public.blocks b
  join public.profiles p on p.id = b.blocked_id
  where auth.uid() is not null
    and b.blocker_id = auth.uid()
  order by b.created_at desc, p.handle asc;
$$;

comment on function public.list_blocked_users() is
  'Caller''s own blocked riders with safe profile projection (no private fields). Unblock via unblock_user().';

revoke all on function public.list_blocked_users() from public, anon;
grant execute on function public.list_blocked_users() to authenticated;
