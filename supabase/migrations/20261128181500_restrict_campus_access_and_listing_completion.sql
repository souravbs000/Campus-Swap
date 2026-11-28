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
      and lower(u.email) ~ '^[^@]+@bmsce[.]ac[.]in$'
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
      and lower(u.email) ~ '^[^@]+@bmsce[.]ac[.]in$'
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
  if normalized_email !~ '^[^@]+@bmsce[.]ac[.]in$' then
    raise exception 'Use a @bmsce.ac.in email address.';
  end if;

  select exists (
    select 1
    from private.admin_email_seeds s
    where s.email = normalized_email
  ) into seeded_admin;

  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    normalized_email,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), 'Student'),
    case when seeded_admin then 'admin' else 'user' end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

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
         where c.listing_id = new.id
           and (
             (c.participant1_id = new.owner_id and c.participant2_id = new.partner_id)
             or (c.participant2_id = new.owner_id and c.participant1_id = new.partner_id)
           )
       ) then
      raise exception 'A listing can only be completed with a conversation participant.';
    end if;
  elsif new.status <> 'done' and new.partner_id is not null then
    raise exception 'A partner can only be assigned to a completed listing.';
  end if;
  return new;
end;
$$;
