-- 2027 Calisthenics Challenge — 003_functions.sql
-- SECURITY DEFINER RPCs for invite redemption, admin code management, and
-- privacy-preserving aggregated leaderboards / group summaries.
-- All functions use empty search_path and explicit EXECUTE grants.

-- ---------------------------------------------------------------------------
-- 1. Pre-signup invite validation (safe UX check, leaks no metadata)
-- ---------------------------------------------------------------------------
create or replace function public.check_invite_code(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_normalized text := upper(trim(coalesce(p_code, '')));
  v_group_name text;
begin
  if char_length(v_normalized) < 4 then
    return jsonb_build_object('valid', false, 'group_name', null);
  end if;

  select g.name
    into v_group_name
  from public.invite_codes ic
  join public.groups g on g.id = ic.group_id
  where ic.code = v_normalized
    and ic.is_active = true
    and (ic.expires_at is null or ic.expires_at > now())
    and (ic.max_uses is null or ic.uses_count < ic.max_uses);

  if v_group_name is null then
    return jsonb_build_object('valid', false, 'group_name', null);
  end if;

  return jsonb_build_object('valid', true, 'group_name', v_group_name);
end;
$$;

revoke all on function public.check_invite_code(text) from public;
grant execute on function public.check_invite_code(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Atomic invite redemption & group membership creation
-- ---------------------------------------------------------------------------
create or replace function public.join_group_with_invite(
  p_code text,
  p_display_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_normalized text := upper(trim(coalesce(p_code, '')));
  v_name text := left(trim(coalesce(p_display_name, '')), 32);
  v_invite public.invite_codes%rowtype;
  v_group public.groups%rowtype;
  v_existing_role text;
  v_member_count int;
  v_role text;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if char_length(v_name) < 1 then
    raise exception 'Display name is required';
  end if;

  -- Lock invite row to prevent concurrent over-redemption
  select *
    into v_invite
  from public.invite_codes ic
  where ic.code = v_normalized
  for update;

  if not found or not v_invite.is_active then
    raise exception 'Invalid or inactive invite code';
  end if;

  if v_invite.expires_at is not null and v_invite.expires_at <= now() then
    raise exception 'Invite code has expired';
  end if;

  select * into v_group from public.groups g where g.id = v_invite.group_id;

  -- Ensure profile exists before inserting group_members FK
  insert into public.profiles (id, display_name)
  values (v_uid, v_name)
  on conflict (id) do update
    set display_name = excluded.display_name;

  -- Check if already a member
  select gm.role
    into v_existing_role
  from public.group_members gm
  where gm.group_id = v_invite.group_id
    and gm.user_id = v_uid;

  if v_existing_role is not null then
    return jsonb_build_object(
      'group_id', v_group.id,
      'group_name', v_group.name,
      'role', v_existing_role,
      'already_member', true
    );
  end if;

  if v_invite.max_uses is not null and v_invite.uses_count >= v_invite.max_uses then
    raise exception 'Invite code has reached its maximum uses';
  end if;

  -- First member in the group becomes admin
  select count(*) into v_member_count
  from public.group_members gm
  where gm.group_id = v_invite.group_id;

  v_role := case when v_member_count = 0 then 'admin' else 'member' end;

  insert into public.group_members (group_id, user_id, role)
  values (v_invite.group_id, v_uid, v_role);

  update public.invite_codes
  set uses_count = uses_count + 1
  where id = v_invite.id;

  return jsonb_build_object(
    'group_id', v_group.id,
    'group_name', v_group.name,
    'role', v_role,
    'already_member', false
  );
end;
$$;

revoke all on function public.join_group_with_invite(text, text) from public;
grant execute on function public.join_group_with_invite(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Admin invite-code management RPCs
-- ---------------------------------------------------------------------------
create or replace function public.admin_create_invite_code(
  p_group_id uuid,
  p_code text,
  p_label text default null,
  p_max_uses int default null,
  p_expires_at timestamptz default null
)
returns public.invite_codes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_normalized text := upper(trim(coalesce(p_code, '')));
  v_row public.invite_codes%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if not private.is_group_admin(p_group_id) then
    raise exception 'Admin access required';
  end if;

  if char_length(v_normalized) < 4 or char_length(v_normalized) > 40 then
    raise exception 'Invite code must be between 4 and 40 characters';
  end if;

  if p_max_uses is not null and p_max_uses <= 0 then
    raise exception 'Max uses must be greater than 0';
  end if;

  insert into public.invite_codes (
    group_id, code, label, max_uses, expires_at, created_by
  )
  values (
    p_group_id,
    v_normalized,
    nullif(trim(coalesce(p_label, '')), ''),
    p_max_uses,
    p_expires_at,
    v_uid
  )
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.admin_create_invite_code(uuid, text, text, int, timestamptz) from public;
grant execute on function public.admin_create_invite_code(uuid, text, text, int, timestamptz) to authenticated;

create or replace function public.admin_toggle_invite_code(
  p_code_id uuid,
  p_is_active boolean
)
returns public.invite_codes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_existing public.invite_codes%rowtype;
  v_updated public.invite_codes%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_existing
  from public.invite_codes ic
  where ic.id = p_code_id;

  if not found then
    raise exception 'Invite code not found';
  end if;

  if not private.is_group_admin(v_existing.group_id) then
    raise exception 'Admin access required';
  end if;

  update public.invite_codes
  set is_active = coalesce(p_is_active, false)
  where id = p_code_id
  returning * into v_updated;

  return v_updated;
end;
$$;

revoke all on function public.admin_toggle_invite_code(uuid, boolean) from public;
grant execute on function public.admin_toggle_invite_code(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Privacy-preserving aggregated leaderboard RPC
--    Never exposes raw workout_logs, personal notes, or feel ratings.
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

    -- Volume totals (official 2027 only)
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

    -- Completed strength sessions (unique dates with >=1 completed/reduced strength exercise)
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

    -- Verified improvement % across user's 4 exercises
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
    where ut.user_id = v_member.user_id;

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

revoke all on function public.get_group_leaderboard(uuid, date) from public;
grant execute on function public.get_group_leaderboard(uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Group summary RPC (combined totals + 7d / 30d activity)
-- ---------------------------------------------------------------------------
create or replace function public.get_group_summary(
  p_group_id uuid,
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
  v_member_count int;
  v_tot_push int;
  v_tot_pull int;
  v_tot_dips int;
  v_tot_plank int;
  v_tot_sessions int;
  v_week_push int;
  v_month_push int;
  v_week_sessions int;
  v_month_sessions int;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if not private.is_group_member(p_group_id) then
    raise exception 'Group membership required';
  end if;

  select count(*) into v_member_count
  from public.group_members gm
  where gm.group_id = p_group_id;

  select
    coalesce(sum(wl.total_volume) filter (where wl.exercise_key = 'pushups' and wl.status in ('completed', 'reduced')), 0),
    coalesce(sum(wl.total_volume) filter (where wl.exercise_key = 'pullups' and wl.status in ('completed', 'reduced')), 0),
    coalesce(sum(wl.total_volume) filter (where wl.exercise_key = 'dips' and wl.status in ('completed', 'reduced')), 0),
    coalesce(sum(wl.total_volume) filter (where wl.exercise_key = 'plank' and wl.status in ('completed', 'reduced')), 0),
    coalesce(sum(wl.total_volume) filter (
      where wl.exercise_key = 'pushups'
        and wl.status in ('completed', 'reduced')
        and wl.log_date >= greatest(v_start, v_effective_as_of - 6)
    ), 0),
    coalesce(sum(wl.total_volume) filter (
      where wl.exercise_key = 'pushups'
        and wl.status in ('completed', 'reduced')
        and wl.log_date >= greatest(v_start, v_effective_as_of - 29)
    ), 0)
    into v_tot_push, v_tot_pull, v_tot_dips, v_tot_plank, v_week_push, v_month_push
  from public.workout_logs wl
  join public.group_members gm on gm.user_id = wl.user_id
  where gm.group_id = p_group_id
    and wl.is_practice = false
    and wl.log_date between v_start and v_effective_as_of;

  select
    coalesce(count(distinct (wl.user_id, wl.log_date)), 0),
    coalesce(count(distinct (wl.user_id, wl.log_date)) filter (
      where wl.log_date >= greatest(v_start, v_effective_as_of - 6)
    ), 0),
    coalesce(count(distinct (wl.user_id, wl.log_date)) filter (
      where wl.log_date >= greatest(v_start, v_effective_as_of - 29)
    ), 0)
    into v_tot_sessions, v_week_sessions, v_month_sessions
  from public.workout_logs wl
  join public.group_members gm on gm.user_id = wl.user_id
  where gm.group_id = p_group_id
    and wl.is_practice = false
    and wl.exercise_key in ('pullups', 'dips', 'plank')
    and wl.status in ('completed', 'reduced')
    and wl.log_date between v_start and v_effective_as_of;

  return jsonb_build_object(
    'member_count', v_member_count,
    'total_pushups', v_tot_push,
    'total_pullups', v_tot_pull,
    'total_dips', v_tot_dips,
    'total_plank_seconds', v_tot_plank,
    'completed_strength_sessions', v_tot_sessions,
    'last_7d_pushups', v_week_push,
    'last_30d_pushups', v_month_push,
    'last_7d_sessions', v_week_sessions,
    'last_30d_sessions', v_month_sessions
  );
end;
$$;

revoke all on function public.get_group_summary(uuid, date) from public;
grant execute on function public.get_group_summary(uuid, date) to authenticated;
