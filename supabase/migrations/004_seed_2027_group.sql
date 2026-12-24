-- 2027 Calisthenics Challenge — 004_seed_2027_group.sql
-- Idempotently seeds the private 2027 challenge group and an initial invite code.
-- IMPORTANT: After you create your admin account (first person to join becomes admin),
-- rotate or deactivate 'CALI-2027-START' from Profile -> Admin Group Controls
-- and create your real private invite code to share with friends.

insert into public.groups (slug, name, start_date, end_date)
values (
  '2027-calisthenics',
  '2027 Calisthenics Challenge',
  date '2027-01-01',
  date '2027-12-31'
)
on conflict (slug) do nothing;

insert into public.invite_codes (group_id, code, label, is_active, max_uses, expires_at)
select
  g.id,
  'CALI-2027-START',
  'Initial founder invite (rotate after setup)',
  true,
  null,
  null
from public.groups g
where g.slug = '2027-calisthenics'
on conflict (code) do nothing;
