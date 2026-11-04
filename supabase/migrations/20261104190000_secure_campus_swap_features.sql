update public.profiles
set role = 'user'
where email = lower('souravbs269@gmail.com');

delete from private.admin_email_seeds
where email = lower('souravbs269@gmail.com');

alter table private.admin_email_seeds enable row level security;

create or replace function public.is_verified_campus_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users u
    where u.id = (select auth.uid())
      and u.email_confirmed_at is not null
      and (
        lower(u.email) like '%@bmsce.ac.in'
        or lower(u.email) like '%@gmail.com'
      )
  );
$$;

create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_email text := lower(coalesce(new.email, ''));
  seeded_admin boolean;
begin
  if normalized_email not like '%@bmsce.ac.in'
     and normalized_email not like '%@gmail.com' then
    raise exception 'Use a @bmsce.ac.in or @gmail.com email address.';
  end if;

  select exists (
    select 1 from private.admin_email_seeds s where s.email = normalized_email
  ) into seeded_admin;

  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    normalized_email,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), 'Student'),
    case when seeded_admin then 'admin' else 'user' end
  );
  return new;
end;
$$;

create table if not exists public.saved_listings (
  user_id uuid not null references public.profiles (id) on delete cascade,
  listing_id uuid not null references public.listings (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, listing_id)
);

create table if not exists public.saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  label text not null check (length(label) between 1 and 200),
  criteria jsonb not null default '{}'::jsonb check (jsonb_typeof(criteria) = 'object'),
  created_at timestamptz not null default now()
);

create table if not exists public.user_notifications (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid references public.profiles (id) on delete set null,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  listing_id uuid references public.listings (id) on delete cascade,
  text text not null check (length(text) between 1 and 500),
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.campus_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 80),
  description text not null default '' check (length(description) <= 500),
  created_by uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.campus_group_memberships (
  group_id uuid not null references public.campus_groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table if not exists public.campus_group_invites (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.campus_groups (id) on delete cascade,
  invitee_id uuid not null references public.profiles (id) on delete cascade,
  invited_by uuid not null references public.profiles (id) on delete cascade,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.campus_group_posts (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.campus_groups (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete cascade,
  text text not null check (length(trim(text)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists saved_searches_user_idx
  on public.saved_searches (user_id, created_at desc);
create index if not exists user_notifications_recipient_idx
  on public.user_notifications (recipient_id, created_at desc);
create index if not exists campus_group_invites_invitee_idx
  on public.campus_group_invites (invitee_id, accepted_at);
create unique index if not exists campus_group_invites_pending_unique
  on public.campus_group_invites (group_id, invitee_id)
  where accepted_at is null;
create index if not exists campus_group_posts_group_idx
  on public.campus_group_posts (group_id, created_at);
create index if not exists listings_owner_created_at_rate_limit_idx
  on public.listings (owner_id, created_at);
create index if not exists messages_sender_created_at_rate_limit_idx
  on public.messages (sender_id, created_at);
create index if not exists reports_reporter_created_at_rate_limit_idx
  on public.reports (reporter_id, created_at);
create index if not exists campus_group_posts_author_created_at_rate_limit_idx
  on public.campus_group_posts (author_id, created_at);

alter table public.saved_listings enable row level security;
alter table public.saved_searches enable row level security;
alter table public.user_notifications enable row level security;
alter table public.campus_groups enable row level security;
alter table public.campus_group_memberships enable row level security;
alter table public.campus_group_invites enable row level security;
alter table public.campus_group_posts enable row level security;

revoke all on public.saved_listings, public.saved_searches, public.user_notifications,
  public.campus_groups, public.campus_group_memberships, public.campus_group_invites,
  public.campus_group_posts from anon, authenticated;

grant select, insert, delete on public.saved_listings to authenticated;
grant select, insert, delete on public.saved_searches to authenticated;
grant select, insert on public.user_notifications to authenticated;
grant update (read_at) on public.user_notifications to authenticated;
grant select, update (name, description) on public.campus_groups to authenticated;
grant delete on public.campus_groups to authenticated;
grant select, delete on public.campus_group_memberships to authenticated;
grant select, insert on public.campus_group_invites to authenticated;
grant select, insert, delete on public.campus_group_posts to authenticated;

create policy "users manage their own saved listings"
  on public.saved_listings for all to authenticated
  using (public.is_verified_campus_user() and user_id = (select auth.uid()))
  with check (public.is_verified_campus_user() and user_id = (select auth.uid()));

create policy "users manage their own saved searches"
  on public.saved_searches for all to authenticated
  using (public.is_verified_campus_user() and user_id = (select auth.uid()))
  with check (public.is_verified_campus_user() and user_id = (select auth.uid()));

create policy "recipients read their notifications"
  on public.user_notifications for select to authenticated
  using (public.is_verified_campus_user() and recipient_id = (select auth.uid()));
create policy "verified users send notifications"
  on public.user_notifications for insert to authenticated
  with check (
    public.is_verified_campus_user()
    and sender_id = (select auth.uid())
    and recipient_id <> (select auth.uid())
  );
create policy "recipients mark their notifications read"
  on public.user_notifications for update to authenticated
  using (public.is_verified_campus_user() and recipient_id = (select auth.uid()))
  with check (public.is_verified_campus_user() and recipient_id = (select auth.uid()));

create or replace function private.is_private_group_member(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.campus_group_memberships m
    where m.group_id = p_group_id and m.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_private_group_manager(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.campus_group_memberships m
    where m.group_id = p_group_id
      and m.user_id = (select auth.uid())
      and m.role in ('owner', 'admin')
  );
$$;

create or replace function private.is_private_group_member_for_user(
  p_group_id uuid,
  p_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.campus_group_memberships m
    where m.group_id = p_group_id and m.user_id = p_user_id
  );
$$;

create or replace function private.is_verified_campus_profile(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users u
    where u.id = p_user_id
      and u.email_confirmed_at is not null
      and (
        lower(u.email) like '%@bmsce.ac.in'
        or lower(u.email) like '%@gmail.com'
      )
  );
$$;

revoke all on function private.is_private_group_member(uuid) from public, anon;
revoke all on function private.is_private_group_manager(uuid) from public, anon;
revoke all on function private.is_private_group_member_for_user(uuid, uuid) from public, anon;
revoke all on function private.is_verified_campus_profile(uuid) from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.is_private_group_member(uuid) to authenticated;
grant execute on function private.is_private_group_manager(uuid) to authenticated;
grant execute on function private.is_private_group_member_for_user(uuid, uuid) to authenticated;
grant execute on function private.is_verified_campus_profile(uuid) to authenticated;

create policy "members read their private groups"
  on public.campus_groups for select to authenticated
  using (public.is_verified_campus_user() and private.is_private_group_member(id));
create policy "managers update their private groups"
  on public.campus_groups for update to authenticated
  using (public.is_verified_campus_user() and private.is_private_group_manager(id))
  with check (public.is_verified_campus_user() and private.is_private_group_manager(id));
create policy "owners delete their private groups"
  on public.campus_groups for delete to authenticated
  using (
    public.is_verified_campus_user()
    and exists (
      select 1 from public.campus_group_memberships m
      where m.group_id = id and m.user_id = (select auth.uid()) and m.role = 'owner'
    )
  );

create policy "members read group memberships"
  on public.campus_group_memberships for select to authenticated
  using (public.is_verified_campus_user()   and private.is_private_group_member(group_id));
create policy "members or managers leave or remove members"
  on public.campus_group_memberships for delete to authenticated
  using (
    public.is_verified_campus_user()
    and role <> 'owner'
    and (
      user_id = (select auth.uid())
      or private.is_private_group_manager(group_id)
    )
  );

create policy "invitees and managers read group invites"
  on public.campus_group_invites for select to authenticated
  using (
    public.is_verified_campus_user()
    and (
      invitee_id = (select auth.uid())
      or private.is_private_group_manager(group_id)
    )
  );
create policy "invitees can preview their private groups"
  on public.campus_groups for select to authenticated
  using (
    public.is_verified_campus_user()
    and exists (
      select 1
      from public.campus_group_invites i
      where i.group_id = id
        and i.invitee_id = (select auth.uid())
        and i.accepted_at is null
    )
  );
create policy "managers invite verified users"
  on public.campus_group_invites for insert to authenticated
  with check (
    public.is_verified_campus_user()
    and invited_by = (select auth.uid())
    and invitee_id <> (select auth.uid())
    and private.is_verified_campus_profile(invitee_id)
    and not private.is_private_group_member_for_user(group_id, invitee_id)
    and private.is_private_group_manager(group_id)
  );

create policy "members read group posts"
  on public.campus_group_posts for select to authenticated
  using (public.is_verified_campus_user() and private.is_private_group_member(group_id));
create policy "members create their own group posts"
  on public.campus_group_posts for insert to authenticated
  with check (
    public.is_verified_campus_user()
    and author_id = (select auth.uid())
    and private.is_private_group_member(group_id)
  );
create policy "authors or managers delete group posts"
  on public.campus_group_posts for delete to authenticated
  using (
    public.is_verified_campus_user()
    and (
      author_id = (select auth.uid())
      or private.is_private_group_manager(group_id)
    )
  );

create or replace function public.create_private_group(p_name text, p_description text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_group_id uuid;
begin
  if not public.is_verified_campus_user() then
    raise exception 'A verified campus account is required.';
  end if;

  insert into public.campus_groups (name, description, created_by)
  values (trim(p_name), coalesce(trim(p_description), ''), (select auth.uid()))
  returning id into new_group_id;

  insert into public.campus_group_memberships (group_id, user_id, role)
  values (new_group_id, (select auth.uid()), 'owner');

  return new_group_id;
end;
$$;

create or replace function public.accept_private_group_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.campus_group_invites%rowtype;
begin
  if not public.is_verified_campus_user() then
    raise exception 'A verified campus account is required.';
  end if;

  select * into invite_row
  from public.campus_group_invites
  where id = p_invite_id
    and invitee_id = (select auth.uid())
    and accepted_at is null
  for update;

  if not found then
    raise exception 'Invitation not found or already accepted.';
  end if;

  insert into public.campus_group_memberships (group_id, user_id, role)
  values (invite_row.group_id, invite_row.invitee_id, 'member')
  on conflict (group_id, user_id) do nothing;

  update public.campus_group_invites
  set accepted_at = now()
  where id = invite_row.id;
end;
$$;

revoke all on function public.create_private_group(text, text) from public, anon;
revoke all on function public.accept_private_group_invite(uuid) from public, anon;
grant execute on function public.create_private_group(text, text) to authenticated;
grant execute on function public.accept_private_group_invite(uuid) to authenticated;

create or replace function private.enforce_hourly_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  action_name text;
  limit_count integer;
  recent_count integer;
begin
  if actor_id is null then
    return new;
  end if;

  if tg_table_name = 'listings' then
    action_name := 'listing';
    limit_count := 5;
    new.created_at := now();
    perform pg_advisory_xact_lock(hashtext(actor_id::text), hashtext(action_name));
    select count(*) into recent_count
    from public.listings
    where owner_id = actor_id and created_at > now() - interval '1 hour';
  elsif tg_table_name = 'messages' then
    action_name := 'message';
    limit_count := 60;
    new.created_at := now();
    perform pg_advisory_xact_lock(hashtext(actor_id::text), hashtext(action_name));
    select
      (select count(*) from public.messages
       where sender_id = actor_id and created_at > now() - interval '1 hour')
      + (select count(*) from public.campus_group_posts
         where author_id = actor_id and created_at > now() - interval '1 hour')
    into recent_count;
  elsif tg_table_name = 'campus_group_posts' then
    action_name := 'message';
    limit_count := 60;
    new.created_at := now();
    perform pg_advisory_xact_lock(hashtext(actor_id::text), hashtext(action_name));
    select
      (select count(*) from public.messages
       where sender_id = actor_id and created_at > now() - interval '1 hour')
      + (select count(*) from public.campus_group_posts
         where author_id = actor_id and created_at > now() - interval '1 hour')
    into recent_count;
  elsif tg_table_name = 'reports' then
    action_name := 'report';
    limit_count := 5;
    new.created_at := now();
    perform pg_advisory_xact_lock(hashtext(actor_id::text), hashtext(action_name));
    select count(*) into recent_count
    from public.reports
    where reporter_id = actor_id and created_at > now() - interval '1 hour';
  else
    raise exception 'Unsupported rate-limited table.';
  end if;

  if recent_count >= limit_count then
    raise exception 'Rate limit exceeded: maximum % % actions per hour.',
      limit_count, action_name
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists listings_hourly_rate_limit on public.listings;
create trigger listings_hourly_rate_limit
  before insert on public.listings
  for each row execute function private.enforce_hourly_rate_limit();

drop trigger if exists messages_hourly_rate_limit on public.messages;
create trigger messages_hourly_rate_limit
  before insert on public.messages
  for each row execute function private.enforce_hourly_rate_limit();

drop trigger if exists reports_hourly_rate_limit on public.reports;
create trigger reports_hourly_rate_limit
  before insert on public.reports
  for each row execute function private.enforce_hourly_rate_limit();

drop trigger if exists campus_group_posts_hourly_rate_limit on public.campus_group_posts;
create trigger campus_group_posts_hourly_rate_limit
  before insert on public.campus_group_posts
  for each row execute function private.enforce_hourly_rate_limit();

create or replace function private.validate_listing_content()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  content text;
  photo text;
begin
  content := concat_ws(' ', new.title, new.description, new.want);

  if content ~* '\m(guns?|firearms?|ammo|ammunition|explosives?)\M'
     or content ~* '\m(alcohol|beer|vodka|whisky|whiskey|rum|liquor|cigarettes?|vapes?|tobacco|hookah)\M'
     or content ~* '\m(drugs?|weed|ganja|marijuana|cannabis)\M'
     or content ~* '\m(stolen|counterfeit|fake[[:space:]]+id|pirated|cracked[[:space:]]+software)\M'
     or content ~* '\m(leaked|answer[[:space:]]+keys?)\M' then
    raise exception 'This listing contains prohibited content.';
  end if;

  if jsonb_typeof(new.photos) is distinct from 'array' then
    raise exception 'Listing photos must be a JSON array.';
  end if;
  if jsonb_array_length(new.photos) > 4 then
    raise exception 'A listing may include at most four photos.';
  end if;

  for photo in select jsonb_array_elements_text(new.photos)
  loop
    if photo !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$'
       or length(photo) > 14000000 then
      raise exception 'Listing photos must be resized JPEG images under the upload limit.';
    end if;
  end loop;

  if tg_op = 'INSERT' then
    new.created_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists listings_validate_content on public.listings;
create trigger listings_validate_content
  before insert or update of title, description, want, photos on public.listings
  for each row execute function private.validate_listing_content();

create or replace function private.validate_message_photo()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  photo text;
begin
  photo := new.payload ->> 'photo';
  if photo is not null
     and (
       photo !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$'
       or length(photo) > 14000000
     ) then
    raise exception 'Chat photos must be resized JPEG images under the upload limit.';
  end if;
  return new;
end;
$$;

drop trigger if exists messages_validate_photo on public.messages;
create trigger messages_validate_photo
  before insert or update of payload on public.messages
  for each row execute function private.validate_message_photo();

create or replace function private.guard_conversation_state_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
begin
  if actor_id is null then
    raise exception 'A signed-in conversation participant is required.';
  elsif actor_id = old.participant1_id then
    if new.participant2_read_at is distinct from old.participant2_read_at
       or new.participant2_hidden_at is distinct from old.participant2_hidden_at
       or new.participant2_cleared_at is distinct from old.participant2_cleared_at then
      raise exception 'You can only change your own conversation state.';
    end if;
  elsif actor_id = old.participant2_id then
    if new.participant1_read_at is distinct from old.participant1_read_at
       or new.participant1_hidden_at is distinct from old.participant1_hidden_at
       or new.participant1_cleared_at is distinct from old.participant1_cleared_at then
      raise exception 'You can only change your own conversation state.';
    end if;
  else
    raise exception 'Only conversation participants can update conversation state.';
  end if;
  return new;
end;
$$;

drop trigger if exists conversations_guard_state_update on public.conversations;
create trigger conversations_guard_state_update
  before update on public.conversations
  for each row execute function private.guard_conversation_state_update();

create or replace function public.update_my_conversation_state(
  p_conversation_id uuid,
  p_hidden_at timestamptz,
  p_read_at timestamptz,
  p_cleared_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_verified_campus_user() then
    raise exception 'A verified campus account is required.';
  end if;

  update public.conversations
  set participant1_hidden_at = case
        when participant1_id = (select auth.uid()) then p_hidden_at
        else participant1_hidden_at
      end,
      participant2_hidden_at = case
        when participant2_id = (select auth.uid()) then p_hidden_at
        else participant2_hidden_at
      end,
      participant1_read_at = case
        when participant1_id = (select auth.uid()) then p_read_at
        else participant1_read_at
      end,
      participant2_read_at = case
        when participant2_id = (select auth.uid()) then p_read_at
        else participant2_read_at
      end,
      participant1_cleared_at = case
        when participant1_id = (select auth.uid()) then p_cleared_at
        else participant1_cleared_at
      end,
      participant2_cleared_at = case
        when participant2_id = (select auth.uid()) then p_cleared_at
        else participant2_cleared_at
      end
  where id = p_conversation_id
    and ((select auth.uid()) = participant1_id or (select auth.uid()) = participant2_id);

  if not found then
    raise exception 'Conversation not found or access denied.';
  end if;
end;
$$;

revoke update on public.conversations from authenticated;
revoke all on function public.update_my_conversation_state(uuid, timestamptz, timestamptz, timestamptz)
  from public, anon;
grant execute on function public.update_my_conversation_state(uuid, timestamptz, timestamptz, timestamptz)
  to authenticated;

create or replace function private.guard_message_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  is_self_delete boolean;
  is_offer_response boolean;
  is_swap_response boolean;
begin
  if actor_id is null then
    raise exception 'A signed-in conversation participant is required.';
  end if;

  if actor_id = old.sender_id then
    return new;
  end if;

  if new.text is distinct from old.text
     or new.deleted_for_everyone is distinct from old.deleted_for_everyone then
    raise exception 'Only the sender can edit or delete a message for everyone.';
  end if;

  is_self_delete :=
    new.payload = old.payload
    and new.deleted_for_everyone = old.deleted_for_everyone
    and new.text = old.text
    and new.deleted_for @> old.deleted_for
    and new.deleted_for <@ (old.deleted_for || array[actor_id])
    and cardinality(new.deleted_for) = cardinality(old.deleted_for) + 1
    and actor_id = any(new.deleted_for);

  is_offer_response :=
    old.payload ? 'offer'
    and new.payload ? 'offer'
    and (new.payload - 'offer') = (old.payload - 'offer')
    and ((new.payload -> 'offer') - 'status') = ((old.payload -> 'offer') - 'status')
    and (old.payload -> 'offer' ->> 'status') = 'pending'
    and (new.payload -> 'offer' ->> 'status') in ('accepted', 'declined')
    and new.deleted_for = old.deleted_for
    and new.deleted_for_everyone = old.deleted_for_everyone
    and new.text = old.text;

  is_swap_response :=
    old.payload ? 'swap'
    and new.payload ? 'swap'
    and (new.payload - 'swap') = (old.payload - 'swap')
    and ((new.payload -> 'swap') - 'status') = ((old.payload -> 'swap') - 'status')
    and (old.payload -> 'swap' ->> 'status') = 'pending'
    and (new.payload -> 'swap' ->> 'status') in ('accepted', 'declined')
    and new.deleted_for = old.deleted_for
    and new.deleted_for_everyone = old.deleted_for_everyone
    and new.text = old.text;

  if is_self_delete or is_offer_response or is_swap_response then
    return new;
  end if;

  raise exception 'Participants may only delete messages for themselves or respond to a pending offer or swap.';
end;
$$;

drop trigger if exists messages_guard_update on public.messages;
create trigger messages_guard_update
  before update on public.messages
  for each row execute function private.guard_message_update();

create or replace function private.guard_listing_completion()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'done' or new.partner_id is not null then
      raise exception 'A listing cannot be created as completed or assigned to a partner.';
    end if;
    return new;
  end if;

  new.created_at := old.created_at;

  if old.status = 'done'
     and (
       new.status is distinct from old.status
       or new.partner_id is distinct from old.partner_id
     ) then
    raise exception 'Completed listing partner and status cannot be changed.';
  end if;

  if new.status = 'done' and new.partner_id is not null then
    if new.partner_id = new.owner_id
       or not exists (
         select 1
         from public.conversations c
         where (c.participant1_id = new.owner_id and c.participant2_id = new.partner_id)
            or (c.participant2_id = new.owner_id and c.participant1_id = new.partner_id)
       ) then
      raise exception 'A listing can only be completed with a conversation participant.';
    end if;
  elsif new.status <> 'done' and new.partner_id is not null then
    raise exception 'A partner can only be assigned to a completed listing.';
  end if;
  return new;
end;
$$;

drop trigger if exists listings_guard_completion on public.listings;
create trigger listings_guard_completion
  before insert or update on public.listings
  for each row execute function private.guard_listing_completion();

drop policy if exists "participants create conversations" on public.conversations;
create policy "buyers create conversations with listing owners"
  on public.conversations for insert to authenticated
  with check (
    public.is_verified_campus_user()
    and participant1_id = (select auth.uid())
    and exists (
      select 1
      from public.listings l
      where l.id = listing_id
        and l.owner_id = participant2_id
        and l.owner_id <> (select auth.uid())
        and l.status <> 'done'
    )
  );

drop policy if exists "participants rate completed exchanges" on public.ratings;
create policy "participants rate completed exchanges"
  on public.ratings for insert to authenticated
  with check (
    public.is_verified_campus_user()
    and reviewer_id = (select auth.uid())
    and exists (
      select 1
      from public.listings l
      where l.id = listing_id
        and l.status = 'done'
        and (
          (l.owner_id = reviewer_id and l.partner_id = reviewee_id)
          or (l.owner_id = reviewee_id and l.partner_id = reviewer_id)
        )
        and exists (
          select 1
          from public.conversations c
          where (c.participant1_id = reviewer_id and c.participant2_id = reviewee_id)
             or (c.participant2_id = reviewer_id and c.participant1_id = reviewee_id)
        )
    )
  );

create or replace function private.notify_saved_search_matches()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved_search record;
  criteria jsonb;
  searchable text;
  query_text text;
  term text;
  term_count integer;
  matched boolean;
  minimum_price numeric;
  maximum_price numeric;
begin
  searchable := lower(concat_ws(' ', new.title, new.description, new.course, new.want));

  for saved_search in
    select s.user_id, s.label, s.criteria
    from public.saved_searches s
    where s.user_id <> new.owner_id
  loop
    criteria := saved_search.criteria;
    matched := true;

    if coalesce(criteria ->> 'cat', 'All') <> 'All'
       and criteria ->> 'cat' <> new.category then
      matched := false;
    end if;
    if coalesce(criteria ->> 'type', 'all') <> 'all'
       and criteria ->> 'type' <> new.type then
      matched := false;
    end if;
    if coalesce(criteria ->> 'cond', 'all') <> 'all'
       and criteria ->> 'cond' <> new.condition then
      matched := false;
    end if;
    if coalesce(criteria ->> 'place', 'all') <> 'all'
       and criteria ->> 'place' <> new.place then
      matched := false;
    end if;
    if coalesce(criteria ->> 'course', '') <> ''
       and position(lower(trim(criteria ->> 'course')) in lower(coalesce(new.course, ''))) = 0 then
      matched := false;
    end if;
    if (criteria ->> 'free') not in ('true', 'false') and (criteria ? 'free') then
      matched := false;
    elsif coalesce((criteria ->> 'free')::boolean, false)
       and not (new.type = 'donate' or (new.type = 'sell' and coalesce(new.price, 0) = 0)) then
      matched := false;
    end if;

    minimum_price := case
      when coalesce(criteria ->> 'min', '') ~ '^[0-9]+([.][0-9]+)?$'
        then (criteria ->> 'min')::numeric
      else null
    end;
    maximum_price := case
      when coalesce(criteria ->> 'max', '') ~ '^[0-9]+([.][0-9]+)?$'
        then (criteria ->> 'max')::numeric
      else null
    end;
    if coalesce(criteria ->> 'min', '') <> ''
       and coalesce(criteria ->> 'min', '') !~ '^[0-9]+([.][0-9]+)?$' then
      matched := false;
    end if;
    if coalesce(criteria ->> 'max', '') <> ''
       and coalesce(criteria ->> 'max', '') !~ '^[0-9]+([.][0-9]+)?$' then
      matched := false;
    end if;
    if (minimum_price is not null or maximum_price is not null)
       and new.type = 'swap' then
      matched := false;
    elsif minimum_price is not null and coalesce(new.price, 0) < minimum_price then
      matched := false;
    elsif maximum_price is not null and coalesce(new.price, 0) > maximum_price then
      matched := false;
    end if;

    query_text := lower(trim(coalesce(criteria ->> 'q', '')));
    if query_text <> '' then
      if query_text ~ '[^a-z0-9]' then
        select count(*) into term_count
        from regexp_split_to_table(query_text, '[^a-z0-9]+') as terms(term_part)
        where length(term_part) >= 3
          and term_part not in ('the', 'and', 'for', 'with', 'any', 'need', 'want', 'looking', 'buy', 'sell', 'some', 'one', 'new', 'old', 'used');

        if term_count = 0 and position(query_text in searchable) = 0 then
          matched := false;
        end if;

        for term in
          select term_part
          from regexp_split_to_table(query_text, '[^a-z0-9]+') as terms(term_part)
          where length(term_part) >= 3
            and term_part not in ('the', 'and', 'for', 'with', 'any', 'need', 'want', 'looking', 'buy', 'sell', 'some', 'one', 'new', 'old', 'used')
        loop
          if position(term in searchable) = 0 then
            matched := false;
          end if;
        end loop;
      else
        if position(query_text in searchable) = 0 then
          matched := false;
        end if;
      end if;
    end if;

    if matched then
      if exists (
        select 1
        from public.blocks b
        where (b.blocker_id = new.owner_id and b.blocked_id = saved_search.user_id)
           or (b.blocker_id = saved_search.user_id and b.blocked_id = new.owner_id)
      ) then
        continue;
      end if;
      insert into public.user_notifications (sender_id, recipient_id, listing_id, text)
      values (
        new.owner_id,
        saved_search.user_id,
        new.id,
        'New listing for your saved search (' || saved_search.label || '): ' || new.title || '.'
      );
    end if;
  end loop;

  return new;
end;
$$;

drop trigger if exists listings_notify_saved_search_matches on public.listings;
create trigger listings_notify_saved_search_matches
  after insert on public.listings
  for each row execute function private.notify_saved_search_matches();
