-- 2027 Calisthenics Challenge — 005_security_perf_hardening.sql
-- Explicitly revoke anon EXECUTE on authenticated-only SECURITY DEFINER RPCs
-- (Supabase default privileges grant EXECUTE directly to anon/authenticated in public),
-- and add covering index on invite_codes.created_by FK.

revoke execute on function public.join_group_with_invite(text, text) from anon;
revoke execute on function public.admin_create_invite_code(uuid, text, text, int, timestamptz) from anon;
revoke execute on function public.admin_toggle_invite_code(uuid, boolean) from anon;
revoke execute on function public.get_group_leaderboard(uuid, date) from anon;
revoke execute on function public.get_group_summary(uuid, date) from anon;

create index if not exists idx_invite_codes_created_by
  on public.invite_codes(created_by);
