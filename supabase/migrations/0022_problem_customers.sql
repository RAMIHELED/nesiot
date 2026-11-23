-- 0022: לקוחות בעייתיים – a warning on a customer, inside the business only (not shared).
-- Owners / managers write it on the customer card; a driver can report from his ride.
-- The warning shows when the customer is picked or recognized in a new ride, in the calendar,
-- the customers list, and in the driver's ride.

alter table public.customers
  add column if not exists warning    text,          -- free text, newest line last
  add column if not exists warning_at timestamptz,
  add column if not exists warning_by text;          -- who wrote the last line (name)

-- Driver: add a line about the customer of one of his own rides
create or replace function public.driver_flag_customer(p_ride uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare v_cust uuid; v_driver text;
begin
  if coalesce(trim(p_note), '') = '' then raise exception 'חסר תיאור'; end if;
  select r.customer_id, d.name into v_cust, v_driver
  from public.rides r
  join public.memberships m on m.org_id = r.org_id and m.driver_id = r.driver_id
  join public.drivers d on d.id = r.driver_id
  where r.id = p_ride and m.user_id = auth.uid() and m.role = 'driver' and public.org_is_open(r.org_id);
  if v_driver is null then raise exception 'forbidden'; end if;
  if v_cust is null then raise exception 'אין לקוח בנסיעה הזו'; end if;
  update public.customers
     set warning = concat_ws(E'\n', warning,
                   to_char(now() at time zone 'Asia/Jerusalem', 'DD/MM') || ' ' || v_driver || ': ' || trim(p_note)),
         warning_at = now(), warning_by = v_driver
   where id = v_cust;
end;
$$;
grant execute on function public.driver_flag_customer(uuid, text) to authenticated;

-- The driver sees the warning on his rides (adds customer_warning)
drop function if exists public.my_rides_all(date, date);
create function public.my_rides_all(p_from date, p_to date)
returns table (
  id uuid, org_id uuid, org_name text,
  ride_date date, ride_time time, pickup text, dropoff text,
  flight_number text, passengers int, notes text, driver_cost numeric,
  distance_km numeric, duration_min int, status text, driver_status text,
  driver_token text, driver_paid_at timestamptz, customer_name text, customer_phone text,
  collect_amount numeric, collected_amount numeric, collected_method text, collected_settled boolean,
  customer_warning text
)
language sql stable security definer set search_path = public as $$
  select r.id, r.org_id, o.name,
         r.ride_date, r.ride_time, r.pickup, r.dropoff,
         r.flight_number, r.passengers, r.notes, r.driver_cost,
         r.distance_km, r.duration_min, r.status, r.driver_status,
         r.driver_token, r.driver_paid_at, c.name, c.phone,
         case when r.driver_collects then r.price end,
         p.amount, p.method, p.settled_at is not null,
         c.warning
  from public.memberships m
  join public.rides r on r.org_id = m.org_id and r.driver_id = m.driver_id
  join public.organizations o on o.id = r.org_id
  left join public.customers c on c.id = r.customer_id
  left join public.customer_payments p on p.ride_id = r.id and p.collected_by = m.driver_id
  where m.user_id = auth.uid()
    and m.role = 'driver'
    and public.org_is_open(m.org_id)
    and r.ride_date between p_from and p_to
  order by r.ride_date, r.ride_time nulls first;
$$;
grant execute on function public.my_rides_all(date, date) to authenticated;
