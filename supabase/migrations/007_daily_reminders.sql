-- 2027 Calisthenics Challenge — 007_daily_reminders.sql
-- Optional daily challenge reminder notifications powered by pg_cron + pg_net
-- and delivered through the existing chat-push Edge Function.

-- ---------------------------------------------------------------------------
-- 1. Profile reminder preferences
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists daily_reminder_enabled boolean not null default false,
  add column if not exists daily_reminder_time text not null default '18:00'
    check (daily_reminder_time ~ '^([01][0-9]|2[0-3]):(00|30)$'),
  add column if not exists timezone text not null default 'UTC'
    check (char_length(timezone) between 1 and 64),
  add column if not exists last_reminder_sent_date date;

create index if not exists idx_profiles_daily_reminder_enabled
  on public.profiles(id)
  where daily_reminder_enabled = true;

-- ---------------------------------------------------------------------------
-- 2. Enable pg_cron & pg_net extensions
-- ---------------------------------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ---------------------------------------------------------------------------
-- 3. Server-only cron secret storage & verifier RPC
-- ---------------------------------------------------------------------------
create table if not exists private.cron_secrets (
  id boolean primary key default true check (id),
  daily_reminder_secret text not null,
  created_at timestamptz not null default now()
);

alter table private.cron_secrets enable row level security;
revoke all on table private.cron_secrets from public, anon, authenticated;

do $$
declare
  v_secret text;
begin
  if not exists (select 1 from private.cron_secrets where id = true) then
    v_secret := encode(extensions.gen_random_bytes(32), 'hex');
    insert into private.cron_secrets (id, daily_reminder_secret)
    values (true, v_secret)
    on conflict (id) do nothing;
  end if;
end;
$$;

create or replace function public.service_verify_cron_secret(p_secret text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_expected text;
begin
  if p_secret is null or p_secret = '' then
    return false;
  end if;

  select daily_reminder_secret
    into v_expected
  from private.cron_secrets
  where id = true;

  return v_expected is not null and v_expected = p_secret;
end;
$$;

revoke all on function public.service_verify_cron_secret(text) from public, anon, authenticated;
grant execute on function public.service_verify_cron_secret(text) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Cron trigger function & 15-minute schedule
-- ---------------------------------------------------------------------------
create or replace function private.trigger_daily_reminders()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  select daily_reminder_secret
    into v_secret
  from private.cron_secrets
  where id = true;

  if v_secret is null then
    return;
  end if;

  perform net.http_post(
    url := 'https://erxdhndfapzprvlmprtx.supabase.co/functions/v1/chat-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', v_secret
    ),
    body := jsonb_build_object('action', 'daily-reminders')
  );
end;
$$;

revoke all on function private.trigger_daily_reminders() from public, anon, authenticated;

do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id
  from cron.job
  where jobname = 'daily-challenge-reminders';

  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;

  perform cron.schedule(
    'daily-challenge-reminders',
    '*/15 * * * *',
    'select private.trigger_daily_reminders();'
  );
end;
$$;
