-- 0023: בורסת נסיעות – "near me", hide an offer, only future rides, nightly cleanup.
-- * Pickup point of an offer (rounded to ~1 km, so the exact address stays hidden)
-- * Each user can hide offers from his list ("לא מעניין")
-- * Open lists show only rides that did not start yet (date + time)
-- * Nightly: expired offers are deleted; finished ones after 60 days

alter table public.exchange_offers
  add column if not exists pickup_lat numeric(6,2),
  add column if not exists pickup_lng numeric(6,2);

create table if not exists public.exchange_hidden (
  offer_id uuid not null references public.exchange_offers(id) on delete cascade,
  user_id  uuid not null references auth.users(id) on delete cascade,
  hidden_at timestamptz not null default now(),
  primary key (offer_id, user_id)
);
alter table public.exchange_hidden enable row level security;

-- Ride has not started yet (Israel time)
create or replace function public._ride_ahead(p_date date, p_time time)
returns boolean language sql stable set search_path = public as $$
  select p_date > (now() at time zone 'Asia/Jerusalem')::date
      or (p_date = (now() at time zone 'Asia/Jerusalem')::date
          and (p_time is null or p_time > (now() at time zone 'Asia/Jerusalem')::time));
$$;

-- ---------- Publish with the pickup point ----------
drop function if exists public.exchange_publish(uuid, text, text, text, numeric, boolean, text);
create function public.exchange_publish(
  p_ride uuid, p_pickup text, p_dropoff text, p_note text, p_fee numeric, p_instant boolean, p_pay_phone text,
  p_lat numeric default null, p_lng numeric default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare r public.rides; v_id uuid;
begin
  select * into r from public.rides where id = p_ride;
  if r.id is null or not public.is_org_staff(r.org_id) then raise exception 'forbidden'; end if;
  if r.status <> 'active' or not public._ride_ahead(r.ride_date, r.ride_time) then
    raise exception 'אפשר לפרסם רק נסיעה פעילה שעוד לא התחילה';
  end if;
  if r.recurring_id is not null then raise exception 'נסיעה קבועה לא עוברת לבורסה'; end if;
  if coalesce(trim(p_pickup), '') = '' or coalesce(trim(p_dropoff), '') = '' then
    raise exception 'חסר מאיפה או לאן';
  end if;
  insert into public.exchange_offers (org_id, ride_id, public_pickup, public_dropoff, public_note, fee, instant, pay_phone,
                                      pickup_lat, pickup_lng)
  values (r.org_id, r.id, trim(p_pickup), trim(p_dropoff), nullif(trim(coalesce(p_note, '')), ''),
          greatest(coalesce(p_fee, 0), 0), coalesce(p_instant, false),
          coalesce(nullif(trim(coalesce(p_pay_phone, '')), ''), public._org_contact(r.org_id)),
          round(p_lat, 2), round(p_lng, 2))
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'הנסיעה כבר בבורסה';
end;
$$;
grant execute on function public.exchange_publish(uuid, text, text, text, numeric, boolean, text, numeric, numeric) to authenticated;

-- ---------- Open list: future only, without what I hid, with the pickup point ----------
drop function if exists public.exchange_open(uuid);
create function public.exchange_open(p_org uuid)
returns table (id uuid, org_name text, ride_date date, ride_time time, public_pickup text, public_dropoff text,
               public_note text, passengers int, flight_number text, price numeric, fee numeric,
               instant boolean, status text, mine_request boolean, created_at timestamptz,
               pickup_lat numeric, pickup_lng numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_staff(p_org) then raise exception 'forbidden'; end if;
  return query
    select o.id, g.name, r.ride_date, r.ride_time, o.public_pickup, o.public_dropoff, o.public_note,
           r.passengers, r.flight_number, r.price, o.fee, o.instant, o.status,
           (o.taker_org = p_org), o.created_at, o.pickup_lat, o.pickup_lng
    from public.exchange_offers o
    join public.rides r on r.id = o.ride_id
    join public.organizations g on g.id = o.org_id
    where o.org_id <> p_org
      and o.status = 'open'
      and r.status = 'active'
      and public._ride_ahead(r.ride_date, r.ride_time)
      and public.org_is_open(o.org_id)
      and not exists (select 1 from public.exchange_hidden h where h.offer_id = o.id and h.user_id = auth.uid())
    order by r.ride_date, r.ride_time nulls last;
end;
$$;
grant execute on function public.exchange_open(uuid) to authenticated;

create or replace function public.exchange_new_count(p_org uuid, p_since timestamptz)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int
  from public.exchange_offers o join public.rides r on r.id = o.ride_id
  where public.is_org_staff(p_org) and o.org_id <> p_org and o.status = 'open'
    and o.created_at > coalesce(p_since, '-infinity') and r.status = 'active'
    and public._ride_ahead(r.ride_date, r.ride_time)
    and public.org_is_open(o.org_id)
    and not exists (select 1 from public.exchange_hidden h where h.offer_id = o.id and h.user_id = auth.uid());
$$;

-- ---------- Hide / show again (per user) ----------
create or replace function public.exchange_hide(p_offer uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into public.exchange_hidden (offer_id, user_id) values (p_offer, auth.uid()) on conflict do nothing;
end;
$$;

create or replace function public.exchange_hidden_count()
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.exchange_hidden h
  join public.exchange_offers o on o.id = h.offer_id
  join public.rides r on r.id = o.ride_id
  where h.user_id = auth.uid() and o.status = 'open' and public._ride_ahead(r.ride_date, r.ride_time);
$$;

create or replace function public.exchange_unhide_all()
returns void language sql security definer set search_path = public as $$
  delete from public.exchange_hidden where user_id = auth.uid();
$$;

grant execute on function public.exchange_hide(uuid), public.exchange_hidden_count(), public.exchange_unhide_all()
  to authenticated;

-- ---------- Nightly cleanup ----------
create or replace function public.exchange_cleanup()
returns int language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Asia/Jerusalem')::date; v int; v2 int;
begin
  -- Offers that never got to a handover, for rides that already passed
  delete from public.exchange_offers o using public.rides r
   where r.id = o.ride_id and r.ride_date < v_today
     and o.status in ('open', 'requested', 'approved', 'withdrawn');
  get diagnostics v = row_count;
  -- Finished handovers (and unconfirmed payments) are kept 60 days for the "mine" / "taken" lists
  delete from public.exchange_offers o using public.rides r
   where r.id = o.ride_id and r.ride_date < v_today - 60 and o.status in ('done', 'paid');
  get diagnostics v2 = row_count;
  return v + v2;
end;
$$;
revoke all on function public.exchange_cleanup() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'nesiot-exchange-cleanup';
    perform cron.schedule('nesiot-exchange-cleanup', '20 1 * * *', 'select public.exchange_cleanup()');
  else
    raise notice 'pg_cron is not enabled: expired offers are still hidden, but not deleted';
  end if;
end $$;
