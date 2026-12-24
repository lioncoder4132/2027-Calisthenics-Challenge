-- 2027 Calisthenics Challenge — 001_schema.sql
-- Idempotent schema definition for Postgres 15+ / Supabase.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Helper trigger for automatic updated_at timestamps
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Helper to validate 3 unique ISO weekday integers (1=Mon..7=Sun)
create or replace function public.is_valid_strength_days(days smallint[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select
    days is not null
    and cardinality(days) = 3
    and (
      select count(distinct d) = 3 and bool_and(d between 1 and 7)
      from unnest(days) as d
    );
$$;

-- ---------------------------------------------------------------------------
-- groups
-- ---------------------------------------------------------------------------
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (char_length(trim(slug)) between 2 and 64),
  name text not null check (char_length(trim(name)) between 2 and 80),
  start_date date not null default '2027-01-01',
  end_date date not null default '2027-12-31',
  created_at timestamptz not null default now(),
  constraint groups_date_order check (end_date >= start_date)
);

-- ---------------------------------------------------------------------------
-- profiles (1:1 with auth.users)
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 1 and 32),
  strength_days smallint[] not null default '{1,3,5}'::smallint[]
    check (public.is_valid_strength_days(strength_days)),
  deload_enabled boolean not null default true,
  weeks_to_progress smallint not null default 2 check (weeks_to_progress between 1 and 4),
  onboarding_completed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- group_members
-- ---------------------------------------------------------------------------
create table if not exists public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index if not exists idx_group_members_user_id
  on public.group_members(user_id);

-- ---------------------------------------------------------------------------
-- invite_codes
-- ---------------------------------------------------------------------------
create table if not exists public.invite_codes (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  code text not null unique
    check (code = upper(trim(code)) and char_length(code) between 4 and 40),
  label text check (label is null or char_length(label) <= 64),
  is_active boolean not null default true,
  max_uses int check (max_uses is null or max_uses > 0),
  uses_count int not null default 0 check (uses_count >= 0),
  expires_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint invite_uses_within_max check (max_uses is null or uses_count <= max_uses)
);

create index if not exists idx_invite_codes_group_id
  on public.invite_codes(group_id);

-- ---------------------------------------------------------------------------
-- user_targets (decoupled from workout_logs)
-- ---------------------------------------------------------------------------
create table if not exists public.user_targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  exercise_key text not null check (exercise_key in ('pushups', 'pullups', 'dips', 'plank')),
  starting_value int not null check (starting_value > 0),
  starting_sets smallint not null default 1 check (starting_sets between 1 and 5),
  current_value int not null check (current_value > 0),
  current_sets smallint not null default 1 check (current_sets between 1 and 5),
  max_cap int not null check (max_cap > 0),
  consecutive_success_weeks smallint not null default 0 check (consecutive_success_weeks >= 0),
  last_evaluated_week text,
  updated_at timestamptz not null default now(),
  unique (user_id, exercise_key)
);

create index if not exists idx_user_targets_user_id
  on public.user_targets(user_id);

drop trigger if exists trg_user_targets_updated_at on public.user_targets;
create trigger trg_user_targets_updated_at
  before update on public.user_targets
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- target_history (immutable audit trail of target changes)
-- ---------------------------------------------------------------------------
create table if not exists public.target_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  exercise_key text not null check (exercise_key in ('pushups', 'pullups', 'dips', 'plank')),
  previous_value int,
  new_value int not null check (new_value > 0),
  previous_sets smallint,
  new_sets smallint not null check (new_sets between 1 and 5),
  reason text not null check (
    reason in ('initial', 'progression_accepted', 'progression_maintained', 'ease_back', 'manual_edit')
  ),
  effective_date date not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_target_history_user_exercise_date
  on public.target_history(user_id, exercise_key, effective_date desc);

-- ---------------------------------------------------------------------------
-- progression_suggestions (weekly suggest-and-confirm prompts)
-- ---------------------------------------------------------------------------
create table if not exists public.progression_suggestions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  exercise_key text not null check (exercise_key in ('pushups', 'pullups', 'dips', 'plank')),
  week_key text not null check (char_length(week_key) between 6 and 12),
  current_value int not null check (current_value > 0),
  suggested_value int not null check (suggested_value > 0),
  reason text not null check (char_length(reason) <= 240),
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'maintained', 'eased_back', 'dismissed')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (user_id, exercise_key, week_key)
);

create index if not exists idx_progression_suggestions_user_status
  on public.progression_suggestions(user_id, status);

-- ---------------------------------------------------------------------------
-- workout_logs (owner-only; unique per user + local date + exercise)
-- ---------------------------------------------------------------------------
create table if not exists public.workout_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  log_date date not null,
  exercise_key text not null check (exercise_key in ('pushups', 'pullups', 'dips', 'plank')),
  status text not null check (status in ('completed', 'reduced', 'rest', 'skipped')),
  target_value_at_log int not null check (target_value_at_log > 0),
  target_sets_at_log smallint not null default 1 check (target_sets_at_log between 1 and 5),
  set_values int[] not null default '{}'::int[],
  total_volume int not null default 0 check (total_volume >= 0),
  feel text check (feel is null or feel in ('easy', 'comfortable', 'hard', 'pain')),
  is_deload boolean not null default false,
  is_practice boolean not null default false,
  note text check (note is null or char_length(note) <= 280),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, log_date, exercise_key)
);

create index if not exists idx_workout_logs_user_date_desc
  on public.workout_logs(user_id, log_date desc);

create index if not exists idx_workout_logs_official_date
  on public.workout_logs(log_date, user_id)
  where is_practice = false;

drop trigger if exists trg_workout_logs_updated_at on public.workout_logs;
create trigger trg_workout_logs_updated_at
  before update on public.workout_logs
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- user_achievements
-- ---------------------------------------------------------------------------
create table if not exists public.user_achievements (
  user_id uuid not null references public.profiles(id) on delete cascade,
  achievement_key text not null check (char_length(achievement_key) between 2 and 64),
  unlocked_at timestamptz not null default now(),
  primary key (user_id, achievement_key)
);
