-- 2027 Calisthenics Challenge — 008_custom_exercises.sql
-- Per-member custom exercises, relaxed exercise_key CHECK constraints,
-- core-only leaderboard isolation, and privacy-preserving member progress RPC.

-- ---------------------------------------------------------------------------
-- 1. custom_exercises table
-- ---------------------------------------------------------------------------
create table if not exists public.custom_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  exercise_key text not null check (exercise_key ~ '^custom_[a-z0-9_]{4,48}$'),
  label text not null check (char_length(trim(label)) between 1 and 40),
  unit text not null default 'reps' check (unit in ('reps', 'seconds')),
  schedule text not null default 'strength' check (schedule in ('daily', 'strength', 'anytime')),
  icon text not null default '★' check (char_length(icon) between 1 and 8),
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, exercise_key)
);

create index if not exists idx_custom_exercises_user_active
  on public.custom_exercises(user_id, is_archived, created_at);

drop trigger if exists trg_custom_exercises_updated_at on public.custom_exercises;
create trigger trg_custom_exercises_updated_at
  before update on public.custom_exercises
  for each row execute function public.set_updated_at();

-- Grants & RLS
revoke all on public.custom_exercises from anon;
grant select, insert, update, delete on public.custom_exercises to authenticated;

alter table public.custom_exercises enable row level security;

drop policy if exists "custom_exercises_select_self_or_group" on public.custom_exercises;
create policy "custom_exercises_select_self_or_group"
  on public.custom_exercises
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or private.shares_group_with(user_id)
  );

drop policy if exists "custom_exercises_insert_own" on public.custom_exercises;
create policy "custom_exercises_insert_own"
  on public.custom_exercises
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "custom_exercises_update_own" on public.custom_exercises;
create policy "custom_exercises_update_own"
  on public.custom_exercises
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "custom_exercises_delete_own" on public.custom_exercises;
create policy "custom_exercises_delete_own"
  on public.custom_exercises
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 2. Relax exercise_key CHECK constraints to allow custom_* keys
-- ---------------------------------------------------------------------------
alter table public.user_targets
  drop constraint if exists user_targets_exercise_key_check;
alter table public.user_targets
  add constraint user_targets_exercise_key_check
  check (
    exercise_key in ('pushups', 'pullups', 'dips', 'plank')
    or exercise_key ~ '^custom_[a-z0-9_]{4,48}$'
  );

alter table public.target_history
  drop constraint if exists target_history_exercise_key_check;
alter table public.target_history
  add constraint target_history_exercise_key_check
  check (
    exercise_key in ('pushups', 'pullups', 'dips', 'plank')
    or exercise_key ~ '^custom_[a-z0-9_]{4,48}$'
  );

alter table public.progression_suggestions
  drop constraint if exists progression_suggestions_exercise_key_check;
alter table public.progression_suggestions
  add constraint progression_suggestions_exercise_key_check
  check (
    exercise_key in ('pushups', 'pullups', 'dips', 'plank')
    or exercise_key ~ '^custom_[a-z0-9_]{4,48}$'
  );

alter table public.workout_logs
  drop constraint if exists workout_logs_exercise_key_check;
alter table public.workout_logs
  add constraint workout_logs_exercise_key_check
  check (
    exercise_key in ('pushups', 'pullups', 'dips', 'plank')
    or exercise_key ~ '^custom_[a-z0-9_]{4,48}$'
  );

-- ---------------------------------------------------------------------------
-- 3. Update get_group_leaderboard to isolate Improvement % to core 4 exercises
-- ---------------------------------------------------------------------------
create or replace function public.get_group_leaderboard(
  p_group_id uuid,
  p_as_of_date date default current_date
)
returns table (
  user_id uuid,
  display_name text,
  joined_at timestamptz,
  consistency_pct numeric,
  improvement_pct numeric,
  pushup_streak int,
  strength_week_streak int,
  total_pushups int,
  total_pullups int,
  total_dips int,
  total_plank_seconds int,
  completed_strength_sessions int,
  badges_count int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_start date := date '2027-01-01';
  v_end date := date '2027-12-31';
  v_effective_as_of date := least(coalesce(p_as_of_date, current_date), v_end);
  v_member record;
  v_eff_start date;
  v_elapsed_days int;
  v_planned_pushups numeric;
  v_planned_strength numeric;
  v_earned_pushups numeric;
  v_earned_strength numeric;
  v_consistency numeric;
  v_improvement numeric;
  v_pushup_streak int;
  v_strength_streak int;
  v_day date;
  v_day_status text;
  v_week_key text;
  v_week_rest_used int;
  v_check_start date;
  v_wk_monday date;
  v_wk_sessions int;
  v_tot_push int;
  v_tot_pull int;
  v_tot_dips int;
  v_tot_plank int;
  v_tot_sessions int;
  v_badges int;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if not private.is_group_member(p_group_id) then
    raise exception 'Group membership required';
  end if;

  for v_member in
    select gm.user_id, p.display_name, gm.joined_at
    from public.group_members gm
    join public.profiles p on p.id = gm.user_id
    where gm.group_id = p_group_id
    order by p.display_name asc
  loop
    v_eff_start := greatest(v_start, (v_member.joined_at at time zone 'UTC')::date);

    -- Volume totals (official 2027 only, core 4 exercises)
    select
      coalesce(sum(wl.total_volume) filter (where wl.exercise_key = 'pushups' and wl.status in ('completed', 'reduced')), 0),
      coalesce(sum(wl.total_volume) filter (where wl.exercise_key = 'pullups' and wl.status in ('completed', 'reduced')), 0),
      coalesce(sum(wl.total_volume) filter (where wl.exercise_key = 'dips' and wl.status in ('completed', 'reduced')), 0),
      coalesce(sum(wl.total_volume) filter (where wl.exercise_key = 'plank' and wl.status in ('completed', 'reduced')), 0)
      into v_tot_push, v_tot_pull, v_tot_dips, v_tot_plank
    from public.workout_logs wl
    where wl.user_id = v_member.user_id
      and wl.is_practice = false
      and wl.log_date between v_start and v_effective_as_of;

    -- Completed strength sessions (unique dates with >=1 completed/reduced core strength exercise)
    select coalesce(count(distinct wl.log_date), 0)
      into v_tot_sessions
    from public.workout_logs wl
    where wl.user_id = v_member.user_id
      and wl.is_practice = false
      and wl.log_date between v_start and v_effective_as_of
      and wl.exercise_key in ('pullups', 'dips', 'plank')
      and wl.status in ('completed', 'reduced');

    -- Badges count
    select coalesce(count(*), 0)
      into v_badges
    from public.user_achievements ua
    where ua.user_id = v_member.user_id;

    -- Verified improvement % across user's CORE 4 exercises only
    select coalesce(round(avg(
      case
        when ut.starting_value > 0 then
          ((greatest(ut.starting_value, coalesce(best.max_completed, ut.starting_value)) - ut.starting_value)::numeric
            / ut.starting_value::numeric) * 100
        else 0
      end
    ), 1), 0)
      into v_improvement
    from public.user_targets ut
    left join lateral (
      select max(wl.target_value_at_log) as max_completed
      from public.workout_logs wl
      where wl.user_id = ut.user_id
        and wl.exercise_key = ut.exercise_key
        and wl.is_practice = false
        and wl.status = 'completed'
        and wl.log_date between v_start and v_effective_as_of
    ) best on true
    where ut.user_id = v_member.user_id
      and ut.exercise_key in ('pushups', 'pullups', 'dips', 'plank');

    -- Consistency & streaks (0 before official 2027 start)
    if v_effective_as_of < v_eff_start then
      v_consistency := 0;
      v_pushup_streak := 0;
      v_strength_streak := 0;
    else
      v_elapsed_days := (v_effective_as_of - v_eff_start) + 1;
      v_planned_pushups := v_elapsed_days;

      -- Planned strength slots: 3 per full week, pro-rated for partial weeks
      select coalesce(sum(least(3, sub.cnt)), 0)
        into v_planned_strength
      from (
        select date_trunc('week', gs.d::timestamp)::date as wk, count(*) as cnt
        from generate_series(v_eff_start, v_effective_as_of, interval '1 day') as gs(d)
        group by wk
      ) sub;

      -- Earned push-up credit (rest capped at 2 per ISO week)
      with ranked_push as (
        select
          wl.log_date,
          wl.status,
          to_char(wl.log_date, 'IYYY-"W"IW') as wk,
          row_number() over (
            partition by to_char(wl.log_date, 'IYYY-"W"IW'), wl.status
            order by wl.log_date
          ) as status_rn
        from public.workout_logs wl
        where wl.user_id = v_member.user_id
          and wl.exercise_key = 'pushups'
          and wl.is_practice = false
          and wl.log_date between v_eff_start and v_effective_as_of
      )
      select coalesce(sum(
        case
          when rp.status = 'completed' then 1.0
          when rp.status = 'reduced' then 0.85
          when rp.status = 'rest' and rp.status_rn <= 2 then 1.0
          else 0.0
        end
      ), 0)
        into v_earned_pushups
      from ranked_push rp;

      -- Earned strength-session credit (capped at 3 per ISO week)
      with day_strength as (
        select
          wl.log_date,
          to_char(wl.log_date, 'IYYY-"W"IW') as wk,
          case
            when bool_or(wl.status = 'completed') then 1.0
            when bool_or(wl.status = 'reduced') then 0.85
            else 0.0
          end as day_credit
        from public.workout_logs wl
        where wl.user_id = v_member.user_id
          and wl.exercise_key in ('pullups', 'dips', 'plank')
          and wl.is_practice = false
          and wl.log_date between v_eff_start and v_effective_as_of
        group by wl.log_date
      ),
      week_strength as (
        select
          ds.wk,
          least(3.0, sum(ds.day_credit)) as wk_credit
        from day_strength ds
        group by ds.wk
      )
      select coalesce(sum(ws.wk_credit), 0)
        into v_earned_strength
      from week_strength ws;

      if (v_planned_pushups + v_planned_strength) > 0 then
        v_consistency := round(
          least(100.0, ((v_earned_pushups + v_earned_strength) / (v_planned_pushups + v_planned_strength)) * 100.0),
          1
        );
      else
        v_consistency := 0;
      end if;

      -- Push-up daily streak (<= 2 rest days per ISO week preserve streak)
      v_pushup_streak := 0;
      select wl.status into v_day_status
      from public.workout_logs wl
      where wl.user_id = v_member.user_id
        and wl.exercise_key = 'pushups'
        and wl.is_practice = false
        and wl.log_date = v_effective_as_of;

      v_check_start := case
        when v_day_status is null and v_effective_as_of > v_eff_start then v_effective_as_of - 1
        else v_effective_as_of
      end;

      v_day := v_check_start;
      while v_day >= v_eff_start loop
        select wl.status into v_day_status
        from public.workout_logs wl
        where wl.user_id = v_member.user_id
          and wl.exercise_key = 'pushups'
          and wl.is_practice = false
          and wl.log_date = v_day;

        exit when v_day_status is null or v_day_status = 'skipped';

        if v_day_status = 'rest' then
          v_week_key := to_char(v_day, 'IYYY-"W"IW');
          select count(*) into v_week_rest_used
          from public.workout_logs wl
          where wl.user_id = v_member.user_id
            and wl.exercise_key = 'pushups'
            and wl.is_practice = false
            and wl.status = 'rest'
            and to_char(wl.log_date, 'IYYY-"W"IW') = v_week_key
            and wl.log_date <= v_day;
          exit when v_week_rest_used > 2;
        end if;

        v_pushup_streak := v_pushup_streak + 1;
        v_day := v_day - 1;
      end loop;

      -- Strength week streak (>=3 sessions in week)
      v_strength_streak := 0;
      v_wk_monday := date_trunc('week', v_effective_as_of::timestamp)::date;

      select count(distinct wl.log_date) into v_wk_sessions
      from public.workout_logs wl
      where wl.user_id = v_member.user_id
        and wl.exercise_key in ('pullups', 'dips', 'plank')
        and wl.is_practice = false
        and wl.status in ('completed', 'reduced')
        and wl.log_date between v_wk_monday and (v_wk_monday + 6);

      if v_wk_sessions >= 3 then
        v_strength_streak := 1;
      end if;

      v_wk_monday := v_wk_monday - 7;
      while v_wk_monday >= date_trunc('week', v_eff_start::timestamp)::date loop
        select count(distinct wl.log_date) into v_wk_sessions
        from public.workout_logs wl
        where wl.user_id = v_member.user_id
          and wl.exercise_key in ('pullups', 'dips', 'plank')
          and wl.is_practice = false
          and wl.status in ('completed', 'reduced')
          and wl.log_date between v_wk_monday and (v_wk_monday + 6);

        exit when v_wk_sessions < 3;
        v_strength_streak := v_strength_streak + 1;
        v_wk_monday := v_wk_monday - 7;
      end loop;
    end if;

    return query select
      v_member.user_id,
      v_member.display_name,
      v_member.joined_at,
      v_consistency,
      v_improvement,
      v_pushup_streak,
      v_strength_streak,
      v_tot_push,
      v_tot_pull,
      v_tot_dips,
      v_tot_plank,
      v_tot_sessions,
      v_badges;
  end loop;
end;
$$;

revoke all on function public.get_group_leaderboard(uuid, date) from public, anon;
grant execute on function public.get_group_leaderboard(uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Privacy-preserving member progress & recent sets RPC
--    Explicitly omits workout_logs.note and workout_logs.feel.
-- ---------------------------------------------------------------------------
create or replace function public.get_member_progress(
  p_group_id uuid,
  p_target_user_id uuid,
  p_as_of_date date default current_date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_start date := date '2027-01-01';
  v_end date := date '2027-12-31';
  v_effective_as_of date := least(coalesce(p_as_of_date, current_date), v_end);
  v_profile jsonb;
  v_core_targets jsonb;
  v_custom_exercises jsonb;
  v_recent_logs jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if not private.is_group_member(p_group_id) then
    raise exception 'Group membership required';
  end if;

  select jsonb_build_object(
    'user_id', gm.user_id,
    'display_name', p.display_name,
    'role', gm.role,
    'joined_at', gm.joined_at,
    'strength_days', p.strength_days
  )
    into v_profile
  from public.group_members gm
  join public.profiles p on p.id = gm.user_id
  where gm.group_id = p_group_id
    and gm.user_id = p_target_user_id;

  if v_profile is null then
    raise exception 'Member not found in group';
  end if;

  -- Core 4 targets + official 2027 stats
  select coalesce(jsonb_agg(row_json order by sort_ord), '[]'::jsonb)
    into v_core_targets
  from (
    select
      array_position(array['pushups', 'pullups', 'dips', 'plank'], ut.exercise_key) as sort_ord,
      jsonb_build_object(
        'exercise_key', ut.exercise_key,
        'starting_value', ut.starting_value,
        'starting_sets', ut.starting_sets,
        'current_value', ut.current_value,
        'current_sets', ut.current_sets,
        'max_cap', ut.max_cap,
        'personal_best', coalesce(stats.personal_best, 0),
        'total_volume', coalesce(stats.total_volume, 0),
        'sessions_logged', coalesce(stats.sessions_logged, 0)
      ) as row_json
    from public.user_targets ut
    left join lateral (
      select
        coalesce(max(
          coalesce(
            (select max(v) from unnest(wl.set_values) as v),
            wl.total_volume
          )
        ), 0) as personal_best,
        coalesce(sum(wl.total_volume), 0) as total_volume,
        count(*) as sessions_logged
      from public.workout_logs wl
      where wl.user_id = ut.user_id
        and wl.exercise_key = ut.exercise_key
        and wl.is_practice = false
        and wl.status in ('completed', 'reduced')
        and wl.log_date between v_start and v_effective_as_of
    ) stats on true
    where ut.user_id = p_target_user_id
      and ut.exercise_key in ('pushups', 'pullups', 'dips', 'plank')
  ) sub;

  -- Custom exercises (active, plus archived that have logs) + targets & stats
  select coalesce(jsonb_agg(row_json order by is_archived asc, created_at asc), '[]'::jsonb)
    into v_custom_exercises
  from (
    select
      ce.is_archived,
      ce.created_at,
      jsonb_build_object(
        'id', ce.id,
        'exercise_key', ce.exercise_key,
        'label', ce.label,
        'unit', ce.unit,
        'schedule', ce.schedule,
        'icon', ce.icon,
        'is_archived', ce.is_archived,
        'starting_value', ut.starting_value,
        'starting_sets', ut.starting_sets,
        'current_value', ut.current_value,
        'current_sets', ut.current_sets,
        'max_cap', ut.max_cap,
        'personal_best', coalesce(stats.personal_best, 0),
        'total_volume', coalesce(stats.total_volume, 0),
        'sessions_logged', coalesce(stats.sessions_logged, 0),
        'practice_sessions', coalesce(pstats.practice_sessions, 0)
      ) as row_json
    from public.custom_exercises ce
    left join public.user_targets ut
      on ut.user_id = ce.user_id
      and ut.exercise_key = ce.exercise_key
    left join lateral (
      select
        coalesce(max(
          coalesce(
            (select max(v) from unnest(wl.set_values) as v),
            wl.total_volume
          )
        ), 0) as personal_best,
        coalesce(sum(wl.total_volume), 0) as total_volume,
        count(*) as sessions_logged
      from public.workout_logs wl
      where wl.user_id = ce.user_id
        and wl.exercise_key = ce.exercise_key
        and wl.is_practice = false
        and wl.status in ('completed', 'reduced')
        and wl.log_date between v_start and v_effective_as_of
    ) stats on true
    left join lateral (
      select count(*) as practice_sessions
      from public.workout_logs wl
      where wl.user_id = ce.user_id
        and wl.exercise_key = ce.exercise_key
        and wl.is_practice = true
        and wl.status in ('completed', 'reduced')
    ) pstats on true
    where ce.user_id = p_target_user_id
      and (
        ce.is_archived = false
        or exists (
          select 1
          from public.workout_logs wl
          where wl.user_id = ce.user_id
            and wl.exercise_key = ce.exercise_key
            and wl.status <> 'skipped'
        )
      )
  ) sub;

  -- Recent logs (STRICTLY omitting note and feel)
  select coalesce(jsonb_agg(row_json order by log_date desc, updated_at desc), '[]'::jsonb)
    into v_recent_logs
  from (
    select
      wl.log_date,
      wl.updated_at,
      jsonb_build_object(
        'id', wl.id,
        'log_date', wl.log_date,
        'exercise_key', wl.exercise_key,
        'status', wl.status,
        'set_values', wl.set_values,
        'total_volume', wl.total_volume,
        'target_value_at_log', wl.target_value_at_log,
        'target_sets_at_log', wl.target_sets_at_log,
        'is_deload', wl.is_deload,
        'is_practice', wl.is_practice
      ) as row_json
    from public.workout_logs wl
    where wl.user_id = p_target_user_id
      and wl.status <> 'skipped'
    order by wl.log_date desc, wl.updated_at desc
    limit 25
  ) sub;

  return jsonb_build_object(
    'profile', v_profile,
    'core_targets', v_core_targets,
    'custom_exercises', v_custom_exercises,
    'recent_logs', v_recent_logs
  );
end;
$$;

revoke all on function public.get_member_progress(uuid, uuid, date) from public, anon;
grant execute on function public.get_member_progress(uuid, uuid, date) to authenticated;
