-- 2027 Calisthenics Challenge — 002_rls.sql
-- Strict Row Level Security policies and private helper functions.
-- Follows Supabase Postgres & RLS best practices:
--   * RLS enabled on every public table
--   * (select auth.uid()) initPlan caching
--   * Explicit TO authenticated (never deprecated auth.role())
--   * USING + WITH CHECK on every UPDATE policy
--   * Private schema helpers with empty search_path

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------------------
-- Internal RLS helper functions (non-exposed schema)
-- ---------------------------------------------------------------------------
create or replace function private.is_group_member(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.group_members gm
    where gm.group_id = p_group_id
      and gm.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_group_admin(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.group_members gm
    where gm.group_id = p_group_id
      and gm.user_id = (select auth.uid())
      and gm.role = 'admin'
  );
$$;

create or replace function private.shares_group_with(p_other_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.group_members me
    join public.group_members other
      on other.group_id = me.group_id
    where me.user_id = (select auth.uid())
      and other.user_id = p_other_user_id
  );
$$;

revoke all on function private.is_group_member(uuid) from public;
revoke all on function private.is_group_admin(uuid) from public;
revoke all on function private.shares_group_with(uuid) from public;

grant execute on function private.is_group_member(uuid) to authenticated;
grant execute on function private.is_group_admin(uuid) to authenticated;
grant execute on function private.shares_group_with(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Table-level privileges (Data API least privilege)
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;

grant select on public.groups to authenticated;
grant select on public.group_members to authenticated;
grant select, insert, update on public.invite_codes to authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.user_targets to authenticated;
grant select, insert on public.target_history to authenticated;
grant select, insert, update, delete on public.progression_suggestions to authenticated;
grant select, insert, update, delete on public.workout_logs to authenticated;
grant select, insert on public.user_achievements to authenticated;

-- ---------------------------------------------------------------------------
-- Enable RLS on EVERY table
-- ---------------------------------------------------------------------------
alter table public.groups enable row level security;
alter table public.profiles enable row level security;
alter table public.group_members enable row level security;
alter table public.invite_codes enable row level security;
alter table public.user_targets enable row level security;
alter table public.target_history enable row level security;
alter table public.progression_suggestions enable row level security;
alter table public.workout_logs enable row level security;
alter table public.user_achievements enable row level security;

-- ---------------------------------------------------------------------------
-- groups policies
-- ---------------------------------------------------------------------------
drop policy if exists "groups_select_member" on public.groups;
create policy "groups_select_member"
  on public.groups
  for select
  to authenticated
  using (private.is_group_member(id));

-- ---------------------------------------------------------------------------
-- group_members policies (mutations strictly via SECURITY DEFINER RPC)
-- ---------------------------------------------------------------------------
drop policy if exists "group_members_select_same_group" on public.group_members;
create policy "group_members_select_same_group"
  on public.group_members
  for select
  to authenticated
  using (private.is_group_member(group_id));

-- ---------------------------------------------------------------------------
-- invite_codes policies (admin only; regular users redeem via RPC)
-- ---------------------------------------------------------------------------
drop policy if exists "invite_codes_select_admin" on public.invite_codes;
create policy "invite_codes_select_admin"
  on public.invite_codes
  for select
  to authenticated
  using (private.is_group_admin(group_id));

drop policy if exists "invite_codes_insert_admin" on public.invite_codes;
create policy "invite_codes_insert_admin"
  on public.invite_codes
  for insert
  to authenticated
  with check (private.is_group_admin(group_id));

drop policy if exists "invite_codes_update_admin" on public.invite_codes;
create policy "invite_codes_update_admin"
  on public.invite_codes
  for update
  to authenticated
  using (private.is_group_admin(group_id))
  with check (private.is_group_admin(group_id));

-- ---------------------------------------------------------------------------
-- profiles policies (own row + fellow group members read)
-- ---------------------------------------------------------------------------
drop policy if exists "profiles_select_self_or_group" on public.profiles;
create policy "profiles_select_self_or_group"
  on public.profiles
  for select
  to authenticated
  using (
    id = (select auth.uid())
    or private.shares_group_with(id)
  );

drop policy if exists "profiles_insert_self" on public.profiles;
create policy "profiles_insert_self"
  on public.profiles
  for insert
  to authenticated
  with check (id = (select auth.uid()));

drop policy if exists "profiles_update_self" on public.profiles;
create policy "profiles_update_self"
  on public.profiles
  for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- user_targets policies (strictly owner-only)
-- ---------------------------------------------------------------------------
drop policy if exists "user_targets_select_own" on public.user_targets;
create policy "user_targets_select_own"
  on public.user_targets
  for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "user_targets_insert_own" on public.user_targets;
create policy "user_targets_insert_own"
  on public.user_targets
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "user_targets_update_own" on public.user_targets;
create policy "user_targets_update_own"
  on public.user_targets
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "user_targets_delete_own" on public.user_targets;
create policy "user_targets_delete_own"
  on public.user_targets
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- target_history policies (strictly owner-only; append-only audit trail)
-- ---------------------------------------------------------------------------
drop policy if exists "target_history_select_own" on public.target_history;
create policy "target_history_select_own"
  on public.target_history
  for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "target_history_insert_own" on public.target_history;
create policy "target_history_insert_own"
  on public.target_history
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- progression_suggestions policies (strictly owner-only)
-- ---------------------------------------------------------------------------
drop policy if exists "progression_suggestions_select_own" on public.progression_suggestions;
create policy "progression_suggestions_select_own"
  on public.progression_suggestions
  for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "progression_suggestions_insert_own" on public.progression_suggestions;
create policy "progression_suggestions_insert_own"
  on public.progression_suggestions
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "progression_suggestions_update_own" on public.progression_suggestions;
create policy "progression_suggestions_update_own"
  on public.progression_suggestions
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "progression_suggestions_delete_own" on public.progression_suggestions;
create policy "progression_suggestions_delete_own"
  on public.progression_suggestions
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- workout_logs policies (strictly owner-only; personal notes stay private)
-- ---------------------------------------------------------------------------
drop policy if exists "workout_logs_select_own" on public.workout_logs;
create policy "workout_logs_select_own"
  on public.workout_logs
  for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "workout_logs_insert_own" on public.workout_logs;
create policy "workout_logs_insert_own"
  on public.workout_logs
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "workout_logs_update_own" on public.workout_logs;
create policy "workout_logs_update_own"
  on public.workout_logs
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "workout_logs_delete_own" on public.workout_logs;
create policy "workout_logs_delete_own"
  on public.workout_logs
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- user_achievements policies (group members can see badges; owner inserts)
-- ---------------------------------------------------------------------------
drop policy if exists "user_achievements_select_self_or_group" on public.user_achievements;
create policy "user_achievements_select_self_or_group"
  on public.user_achievements
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or private.shares_group_with(user_id)
  );

drop policy if exists "user_achievements_insert_own" on public.user_achievements;
create policy "user_achievements_insert_own"
  on public.user_achievements
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));
