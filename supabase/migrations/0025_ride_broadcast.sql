-- 0025: "שליחה לכל הנהגים" – the dispatcher offers an unassigned ride to all his drivers;
-- the first one who taps "אני לוקח" gets it (atomic), everyone else sees it was taken.
-- Drivers with the app: a push + the ride at the top of "הנסיעות שלי".
-- Drivers without the app: one WhatsApp link (to the drivers' group) → /take/<token> → pick your name.

alter table public.rides
  add column if not exists offer_token        text,
  add column if not exists offer_sent_at      timestamptz,
  add column if not exists offer_pushed_at    timestamptz,
  add column if not exists offer_taken_at     timestamptz,
  add column if not exists offer_notified_at  timestamptz;
create unique index if not exists rides_offer_token_uq on public.rides (offer_token) where offer_token is not null;

-- ---------- Dispatcher ----------
create or replace function public.ride_broadcast(p_ride uuid)
returns text language plpgsql security definer set search_path = public as $$
declare r public.rides; v_token text;
begin
  select * into r from public.rides where id = p_ride for update;
  if r.id is null or not public.is_org_staff(r.org_id) then raise exception 'forbidden'; end if;
  if r.status <> 'active' then raise exception 'הנסיעה לא פעילה'; end if;
  if r.driver_id is not null then raise exception 'כבר משובץ נהג לנסיעה'; end if;
  if r.ride_date < (now() at time zone 'Asia/Jerusalem')::date then raise exception 'הנסיעה כבר עברה'; end if;
  v_token := coalesce(r.offer_token, replace(gen_random_uuid()::text, '-', ''));
  update public.rides
     set offer_token = v_token, offer_sent_at = now(), offer_pushed_at = null,
         offer_taken_at = null, offer_notified_at = null, driver_status = 'none'
   where id = p_ride;
  return v_token;
end;
$$;

create or replace function public.ride_broadcast_cancel(p_ride uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.rides;
begin
  select * into r from public.rides where id = p_ride;
  if r.id is null or not public.is_org_staff(r.org_id) then raise exception 'forbidden'; end if;
  update public.rides set offer_token = null, offer_sent_at = null, offer_pushed_at = null where id = p_ride and driver_id is null;
end;
$$;

-- ---------- Taking (link page and driver app) ----------
-- What the link shows: the ride without customer details, and the drivers to pick from
create or replace function public.offer_view(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.rides; v jsonb; v_me uuid;
begin
  select * into r from public.rides where offer_token = p_token;
  if r.id is null then return jsonb_build_object('state', 'gone'); end if;
  if auth.uid() is not null then
    select m.driver_id into v_me from public.memberships m
     where m.user_id = auth.uid() and m.org_id = r.org_id and m.role = 'driver';
  end if;
  v := jsonb_build_object(
    'business', (select name from public.organizations where id = r.org_id),
    'ride_date', r.ride_date, 'ride_time', r.ride_time, 'pickup', r.pickup, 'dropoff', r.dropoff,
    'flight_number', r.flight_number, 'passengers', r.passengers, 'driver_cost', r.driver_cost,
    'distance_km', r.distance_km, 'notes', r.notes, 'me', v_me,
    'state', case
      when r.status <> 'active' or r.offer_sent_at is null then 'gone'
      when r.driver_id is not null then 'taken'
      when r.ride_date < (now() at time zone 'Asia/Jerusalem')::date then 'gone'
      else 'open' end,
    'taken_by', (select d.name from public.drivers d where d.id = r.driver_id),
    'drivers', case when r.driver_id is null then coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name)
      from public.drivers d
      where d.org_id = r.org_id and d.active and not d.is_self
        and not exists (select 1 from public.driver_absences a
                        where a.org_id = r.org_id and (a.driver_id = d.id or a.driver_id is null)
                          and r.ride_date between a.start_date and a.end_date)), '[]'::jsonb) else '[]'::jsonb end);
  return v;
end;
$$;

-- First one wins. A signed-in driver of that business always takes it as himself.
create or replace function public.offer_take(p_token text, p_driver uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.rides; v_driver uuid; v_name text; n int;
begin
  select * into r from public.rides where offer_token = p_token;
  if r.id is null or r.status <> 'active' or r.offer_sent_at is null then
    return jsonb_build_object('ok', false, 'state', 'gone');
  end if;
  if auth.uid() is not null then
    select m.driver_id into v_driver from public.memberships m
     where m.user_id = auth.uid() and m.org_id = r.org_id and m.role = 'driver';
  end if;
  v_driver := coalesce(v_driver, p_driver);
  if v_driver is null or not exists (select 1 from public.drivers d
      where d.id = v_driver and d.org_id = r.org_id and d.active and not d.is_self) then
    return jsonb_build_object('ok', false, 'state', 'bad_driver');
  end if;
  -- The claim (only if still free). The driver trigger resets the status on a new driver,
  -- so "confirmed" is set in a second step.
  update public.rides
     set driver_id = v_driver, offer_taken_at = now(), declined_driver_ids = '{}'
   where id = r.id and driver_id is null and status = 'active';
  get diagnostics n = row_count;
  if n = 1 then
    update public.rides set driver_status = 'confirmed', driver_responded_at = now() where id = r.id;
  end if;
  if n = 0 then
    return jsonb_build_object('ok', false, 'state', 'taken',
      'taken_by', (select d.name from public.drivers d join public.rides x on x.driver_id = d.id where x.id = r.id));
  end if;
  select name into v_name from public.drivers where id = v_driver;
  return jsonb_build_object('ok', true, 'state', 'mine', 'driver', v_name,
    'driver_token', (select driver_token from public.rides where id = r.id));
end;
$$;

-- Open offers for the signed-in driver (all his businesses)
create or replace function public.my_open_offers()
returns table (offer_token text, org_name text, ride_date date, ride_time time, pickup text, dropoff text,
               flight_number text, passengers int, driver_cost numeric, distance_km numeric, notes text)
language sql stable security definer set search_path = public as $$
  select r.offer_token, o.name, r.ride_date, r.ride_time, r.pickup, r.dropoff,
         r.flight_number, r.passengers, r.driver_cost, r.distance_km, r.notes
  from public.memberships m
  join public.rides r on r.org_id = m.org_id
  join public.organizations o on o.id = r.org_id
  where m.user_id = auth.uid() and m.role = 'driver' and public.org_is_open(m.org_id)
    and r.offer_sent_at is not null and r.driver_id is null and r.status = 'active'
    and r.ride_date >= (now() at time zone 'Asia/Jerusalem')::date
    and not exists (select 1 from public.driver_absences a
                    where a.org_id = r.org_id and (a.driver_id = m.driver_id or a.driver_id is null)
                      and r.ride_date between a.start_date and a.end_date)
  order by r.ride_date, r.ride_time nulls first;
$$;

grant execute on function public.ride_broadcast(uuid), public.ride_broadcast_cancel(uuid), public.my_open_offers() to authenticated;
grant execute on function public.offer_view(text), public.offer_take(text, uuid) to anon, authenticated;

-- ---------- Notifications (send-reminders) ----------
-- New offers → devices of the business's drivers who have the app (not on vacation that day)
create or replace function public.due_offer_pushes()
returns table (ride_id uuid, org_id uuid, ride_date date, ride_time time, pickup text, dropoff text, driver_cost numeric,
               sub_id uuid, endpoint text, p256dh text, auth text)
language sql stable security definer set search_path = public as $$
  select r.id, r.org_id, r.ride_date, r.ride_time, r.pickup, r.dropoff, r.driver_cost,
         s.id, s.endpoint, s.p256dh, s.auth
  from public.rides r
  join public.memberships m on m.org_id = r.org_id and m.role = 'driver'
  join public.drivers d on d.id = m.driver_id and d.active
  join public.push_subscriptions s on s.user_id = m.user_id
  where r.offer_sent_at is not null and r.offer_pushed_at is null and r.driver_id is null and r.status = 'active'
    and r.offer_sent_at > now() - interval '1 day'
    and not exists (select 1 from public.driver_absences a
                    where a.org_id = r.org_id and (a.driver_id = d.id or a.driver_id is null)
                      and r.ride_date between a.start_date and a.end_date);
$$;

-- Offers taken since the last run → the dispatcher
create or replace function public.due_offer_taken()
returns table (ride_id uuid, org_id uuid, ride_date date, ride_time time, pickup text, dropoff text, driver_name text)
language sql stable security definer set search_path = public as $$
  select r.id, r.org_id, r.ride_date, r.ride_time, r.pickup, r.dropoff, d.name
  from public.rides r join public.drivers d on d.id = r.driver_id
  where r.offer_taken_at is not null and r.offer_notified_at is null
    and r.offer_taken_at > now() - interval '1 day';
$$;

revoke all on function public.due_offer_pushes(), public.due_offer_taken() from public, anon, authenticated;
grant execute on function public.due_offer_pushes(), public.due_offer_taken() to service_role;
