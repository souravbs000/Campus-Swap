create table if not exists private.listing_assistance_rate_limits (
  user_id uuid not null references auth.users (id) on delete cascade,
  action text not null check (action in ('price', 'safety')),
  hour_started_at timestamptz not null,
  request_count integer not null check (request_count > 0),
  primary key (user_id, action)
);

alter table private.listing_assistance_rate_limits enable row level security;
revoke all on table private.listing_assistance_rate_limits from public, anon, authenticated;

create or replace function public.consume_listing_assistance_rate_limit(p_action text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  current_hour timestamptz := date_trunc('hour', now());
  request_limit integer;
begin
  if p_action = 'price' then
    request_limit := 20;
  elsif p_action = 'safety' then
    request_limit := 8;
  else
    raise exception 'Unsupported listing assistance action.';
  end if;

  if current_user_id is null or not public.is_verified_campus_user() then
    return false;
  end if;

  insert into private.listing_assistance_rate_limits (
    user_id,
    action,
    hour_started_at,
    request_count
  )
  values (current_user_id, p_action, current_hour, 1)
  on conflict (user_id, action) do update
    set hour_started_at = excluded.hour_started_at,
        request_count = case
          when private.listing_assistance_rate_limits.hour_started_at = excluded.hour_started_at
            then private.listing_assistance_rate_limits.request_count + 1
          else 1
        end
    where private.listing_assistance_rate_limits.hour_started_at <> excluded.hour_started_at
       or private.listing_assistance_rate_limits.request_count < request_limit;

  return found;
end;
$$;

revoke all on function public.consume_listing_assistance_rate_limit(text) from public, anon;
grant execute on function public.consume_listing_assistance_rate_limit(text) to authenticated;
