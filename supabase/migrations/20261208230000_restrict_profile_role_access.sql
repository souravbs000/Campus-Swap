revoke all on table public.profiles from public, anon, authenticated;
revoke select (id, email, full_name, role, created_at)
  on table public.profiles
  from public, anon, authenticated;

grant select (id, email, full_name) on table public.profiles to authenticated;

create or replace function public.get_my_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.role
  from public.profiles p
  where p.id = (select auth.uid())
    and public.is_verified_campus_user();
$$;

revoke all on function public.get_my_role() from public, anon;
grant execute on function public.get_my_role() to authenticated;
