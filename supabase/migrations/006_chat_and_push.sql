-- 2027 Calisthenics Challenge — 006_chat_and_push.sql
-- Group messaging, reactions, read state, Web Push subscriptions, Realtime,
-- and private Storage bucket (chat-media) with strict RLS.

-- ---------------------------------------------------------------------------
-- 1. Profile push preference column
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists chat_push_mode text not null default 'mentions'
    check (chat_push_mode in ('all', 'mentions', 'off'));

-- ---------------------------------------------------------------------------
-- 2. Helper: safe UUID parsing for storage.objects folder names
-- ---------------------------------------------------------------------------
create or replace function private.try_parse_uuid(p_value text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null or p_value = '' then
    return null;
  end if;
  return p_value::uuid;
exception
  when invalid_text_representation then
    return null;
end;
$$;

revoke all on function private.try_parse_uuid(text) from public;
grant execute on function private.try_parse_uuid(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. chat_messages
-- ---------------------------------------------------------------------------
create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  message_type text not null default 'text'
    check (message_type in ('text', 'workout_share', 'achievement_share', 'system_milestone')),
  body text check (body is null or char_length(body) <= 2000),
  reply_to_id uuid references public.chat_messages(id) on delete set null,
  mentioned_user_ids uuid[] not null default '{}'::uuid[],
  attachment_path text check (attachment_path is null or char_length(attachment_path) <= 512),
  metadata jsonb not null default '{}'::jsonb,
  system_event_key text check (system_event_key is null or char_length(system_event_key) <= 120),
  is_pinned boolean not null default false,
  pinned_at timestamptz,
  pinned_by uuid references public.profiles(id) on delete set null,
  edited_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chat_messages_nonempty_check check (
    deleted_at is not null
    or nullif(trim(coalesce(body, '')), '') is not null
    or attachment_path is not null
    or message_type <> 'text'
  )
);

create index if not exists idx_chat_messages_group_created
  on public.chat_messages(group_id, created_at desc);

create index if not exists idx_chat_messages_group_pinned
  on public.chat_messages(group_id, pinned_at desc)
  where is_pinned = true and deleted_at is null;

create index if not exists idx_chat_messages_reply_to
  on public.chat_messages(reply_to_id)
  where reply_to_id is not null;

create index if not exists idx_chat_messages_user_id
  on public.chat_messages(user_id);

create index if not exists idx_chat_messages_deleted_by
  on public.chat_messages(deleted_by)
  where deleted_by is not null;

create index if not exists idx_chat_messages_pinned_by
  on public.chat_messages(pinned_by)
  where pinned_by is not null;

create unique index if not exists uq_chat_messages_group_system_event
  on public.chat_messages(group_id, system_event_key)
  where system_event_key is not null;

drop trigger if exists trg_chat_messages_updated_at on public.chat_messages;
create trigger trg_chat_messages_updated_at
  before update on public.chat_messages
  for each row execute function public.set_updated_at();

-- Permission guard trigger for chat_messages updates (author edit, author/admin soft-delete, admin pin)
create or replace function private.enforce_chat_message_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_is_admin boolean;
  v_is_author boolean;
begin
  -- Allow server/service_role maintenance calls (no auth.uid())
  if v_uid is null then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.group_id is distinct from old.group_id
     or new.user_id is distinct from old.user_id
     or new.message_type is distinct from old.message_type
     or new.reply_to_id is distinct from old.reply_to_id
     or new.created_at is distinct from old.created_at
     or new.system_event_key is distinct from old.system_event_key then
    raise exception 'Immutable chat message fields cannot be modified';
  end if;

  v_is_author := (old.user_id = v_uid);
  v_is_admin := private.is_group_admin(old.group_id);

  -- Soft delete transition
  if new.deleted_at is not null and old.deleted_at is null then
    if not (v_is_author or v_is_admin) then
      raise exception 'Not authorized to delete this message';
    end if;
    new.body := null;
    new.attachment_path := null;
    new.mentioned_user_ids := '{}'::uuid[];
    new.metadata := '{}'::jsonb;
    new.is_pinned := false;
    new.pinned_at := null;
    new.pinned_by := null;
    new.deleted_by := v_uid;
    return new;
  end if;

  -- Prevent modifying already-deleted messages
  if old.deleted_at is not null then
    raise exception 'Deleted messages cannot be modified';
  end if;

  -- Pin / unpin requires admin
  if new.is_pinned is distinct from old.is_pinned
     or new.pinned_at is distinct from old.pinned_at
     or new.pinned_by is distinct from old.pinned_by then
    if not v_is_admin then
      raise exception 'Only group admins can pin or unpin messages';
    end if;
    if new.is_pinned then
      new.pinned_at := coalesce(new.pinned_at, now());
      new.pinned_by := v_uid;
    else
      new.pinned_at := null;
      new.pinned_by := null;
    end if;
  end if;

  -- Content edits require author
  if new.body is distinct from old.body
     or new.mentioned_user_ids is distinct from old.mentioned_user_ids
     or new.attachment_path is distinct from old.attachment_path
     or new.metadata is distinct from old.metadata
     or new.edited_at is distinct from old.edited_at then
    if not v_is_author then
      raise exception 'Only the message author can edit message content';
    end if;
    if new.body is distinct from old.body then
      new.edited_at := coalesce(new.edited_at, now());
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_chat_message_update() from public;

drop trigger if exists trg_chat_messages_guard_update on public.chat_messages;
create trigger trg_chat_messages_guard_update
  before update on public.chat_messages
  for each row execute function private.enforce_chat_message_update();

alter table public.chat_messages replica identity full;

-- ---------------------------------------------------------------------------
-- 4. chat_reactions
-- ---------------------------------------------------------------------------
create table if not exists public.chat_reactions (
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (char_length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, emoji)
);

create index if not exists idx_chat_reactions_group_message
  on public.chat_reactions(group_id, message_id);

create index if not exists idx_chat_reactions_user_id
  on public.chat_reactions(user_id);

alter table public.chat_reactions replica identity full;

-- ---------------------------------------------------------------------------
-- 5. chat_read_state
-- ---------------------------------------------------------------------------
create table if not exists public.chat_read_state (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index if not exists idx_chat_read_state_user_id
  on public.chat_read_state(user_id);

-- ---------------------------------------------------------------------------
-- 6. push_subscriptions
-- ---------------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  endpoint text not null unique check (char_length(endpoint) between 10 and 2048),
  p256dh text not null check (char_length(p256dh) between 10 and 512),
  auth text not null check (char_length(auth) between 10 and 512),
  user_agent text check (user_agent is null or char_length(user_agent) <= 256),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_push_subscriptions_user_id
  on public.push_subscriptions(user_id);

create index if not exists idx_push_subscriptions_group_id
  on public.push_subscriptions(group_id);

drop trigger if exists trg_push_subscriptions_updated_at on public.push_subscriptions;
create trigger trg_push_subscriptions_updated_at
  before update on public.push_subscriptions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 7. private.push_vapid_config (server-only VAPID keypair storage)
-- ---------------------------------------------------------------------------
create table if not exists private.push_vapid_config (
  id boolean primary key default true check (id),
  public_key text not null,
  private_jwk jsonb not null,
  subject text not null default 'mailto:challenge@2027calisthenics.app',
  created_at timestamptz not null default now()
);

alter table private.push_vapid_config enable row level security;
revoke all on table private.push_vapid_config from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Table-level grants (Data API least privilege)
-- ---------------------------------------------------------------------------
revoke all on public.chat_messages from anon;
revoke all on public.chat_reactions from anon;
revoke all on public.chat_read_state from anon;
revoke all on public.push_subscriptions from anon;

grant select, insert, update on public.chat_messages to authenticated;
grant select, insert, delete on public.chat_reactions to authenticated;
grant select, insert, update on public.chat_read_state to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Enable RLS & define strict policies
-- ---------------------------------------------------------------------------
alter table public.chat_messages enable row level security;
alter table public.chat_reactions enable row level security;
alter table public.chat_read_state enable row level security;
alter table public.push_subscriptions enable row level security;

-- chat_messages
drop policy if exists "chat_messages_select_member" on public.chat_messages;
create policy "chat_messages_select_member"
  on public.chat_messages
  for select
  to authenticated
  using (private.is_group_member(group_id));

drop policy if exists "chat_messages_insert_member" on public.chat_messages;
create policy "chat_messages_insert_member"
  on public.chat_messages
  for insert
  to authenticated
  with check (
    private.is_group_member(group_id)
    and user_id = (select auth.uid())
    and is_pinned = false
    and deleted_at is null
  );

drop policy if exists "chat_messages_update_author_or_admin" on public.chat_messages;
create policy "chat_messages_update_author_or_admin"
  on public.chat_messages
  for update
  to authenticated
  using (
    private.is_group_member(group_id)
    and (user_id = (select auth.uid()) or private.is_group_admin(group_id))
  )
  with check (
    private.is_group_member(group_id)
    and (user_id = (select auth.uid()) or private.is_group_admin(group_id))
  );

-- chat_reactions
drop policy if exists "chat_reactions_select_member" on public.chat_reactions;
create policy "chat_reactions_select_member"
  on public.chat_reactions
  for select
  to authenticated
  using (private.is_group_member(group_id));

drop policy if exists "chat_reactions_insert_member" on public.chat_reactions;
create policy "chat_reactions_insert_member"
  on public.chat_reactions
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and private.is_group_member(group_id)
    and exists (
      select 1
      from public.chat_messages m
      where m.id = message_id
        and m.group_id = chat_reactions.group_id
        and m.deleted_at is null
    )
  );

drop policy if exists "chat_reactions_delete_own" on public.chat_reactions;
create policy "chat_reactions_delete_own"
  on public.chat_reactions
  for delete
  to authenticated
  using (
    user_id = (select auth.uid())
    and private.is_group_member(group_id)
  );

-- chat_read_state
drop policy if exists "chat_read_state_select_own" on public.chat_read_state;
create policy "chat_read_state_select_own"
  on public.chat_read_state
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    and private.is_group_member(group_id)
  );

drop policy if exists "chat_read_state_insert_own" on public.chat_read_state;
create policy "chat_read_state_insert_own"
  on public.chat_read_state
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and private.is_group_member(group_id)
  );

drop policy if exists "chat_read_state_update_own" on public.chat_read_state;
create policy "chat_read_state_update_own"
  on public.chat_read_state
  for update
  to authenticated
  using (
    user_id = (select auth.uid())
    and private.is_group_member(group_id)
  )
  with check (
    user_id = (select auth.uid())
    and private.is_group_member(group_id)
  );

-- push_subscriptions
drop policy if exists "push_subscriptions_select_own" on public.push_subscriptions;
create policy "push_subscriptions_select_own"
  on public.push_subscriptions
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    and private.is_group_member(group_id)
  );

drop policy if exists "push_subscriptions_insert_own" on public.push_subscriptions;
create policy "push_subscriptions_insert_own"
  on public.push_subscriptions
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and private.is_group_member(group_id)
  );

drop policy if exists "push_subscriptions_update_own" on public.push_subscriptions;
create policy "push_subscriptions_update_own"
  on public.push_subscriptions
  for update
  to authenticated
  using (
    user_id = (select auth.uid())
    and private.is_group_member(group_id)
  )
  with check (
    user_id = (select auth.uid())
    and private.is_group_member(group_id)
  );

drop policy if exists "push_subscriptions_delete_own" on public.push_subscriptions;
create policy "push_subscriptions_delete_own"
  on public.push_subscriptions
  for delete
  to authenticated
  using (
    user_id = (select auth.uid())
    and private.is_group_member(group_id)
  );

-- ---------------------------------------------------------------------------
-- 10. Realtime publication
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'chat_messages'
  ) then
    alter publication supabase_realtime add table public.chat_messages;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'chat_reactions'
  ) then
    alter publication supabase_realtime add table public.chat_reactions;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 11. Private Storage bucket (chat-media) & storage.objects RLS
--     Path convention: <group_id>/<user_id>/<filename>
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-media',
  'chat-media',
  false,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "chat_media_select_member" on storage.objects;
create policy "chat_media_select_member"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'chat-media'
    and private.is_group_member(private.try_parse_uuid((storage.foldername(name))[1]))
  );

drop policy if exists "chat_media_insert_member" on storage.objects;
create policy "chat_media_insert_member"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'chat-media'
    and private.is_group_member(private.try_parse_uuid((storage.foldername(name))[1]))
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

drop policy if exists "chat_media_update_own" on storage.objects;
create policy "chat_media_update_own"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'chat-media'
    and private.is_group_member(private.try_parse_uuid((storage.foldername(name))[1]))
    and (storage.foldername(name))[2] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'chat-media'
    and private.is_group_member(private.try_parse_uuid((storage.foldername(name))[1]))
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

drop policy if exists "chat_media_delete_own_or_admin" on storage.objects;
create policy "chat_media_delete_own_or_admin"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'chat-media'
    and private.is_group_member(private.try_parse_uuid((storage.foldername(name))[1]))
    and (
      (storage.foldername(name))[2] = (select auth.uid())::text
      or private.is_group_admin(private.try_parse_uuid((storage.foldername(name))[1]))
    )
  );
-- ---------------------------------------------------------------------------
-- 12. Service-role-only RPCs for private.push_vapid_config access from Edge Functions
--     (Keeps private schema unexposed to PostgREST.)
-- ---------------------------------------------------------------------------
create or replace function public.service_get_vapid_config()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row private.push_vapid_config%rowtype;
begin
  select * into v_row from private.push_vapid_config where id = true;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'public_key', v_row.public_key,
    'private_jwk', v_row.private_jwk,
    'subject', v_row.subject
  );
end;
$$;

create or replace function public.service_init_vapid_config(
  p_public_key text,
  p_private_jwk jsonb,
  p_subject text default 'mailto:challenge@2027calisthenics.app'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row private.push_vapid_config%rowtype;
begin
  insert into private.push_vapid_config (id, public_key, private_jwk, subject)
  values (true, p_public_key, p_private_jwk, coalesce(p_subject, 'mailto:challenge@2027calisthenics.app'))
  on conflict (id) do nothing;

  select * into v_row from private.push_vapid_config where id = true;
  return jsonb_build_object(
    'public_key', v_row.public_key,
    'private_jwk', v_row.private_jwk,
    'subject', v_row.subject
  );
end;
$$;

revoke all on function public.service_get_vapid_config() from public, anon, authenticated;
revoke all on function public.service_init_vapid_config(text, jsonb, text) from public, anon, authenticated;
grant execute on function public.service_get_vapid_config() to service_role;
grant execute on function public.service_init_vapid_config(text, jsonb, text) to service_role;
