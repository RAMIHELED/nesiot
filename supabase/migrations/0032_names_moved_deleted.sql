-- 0032:
--  1. first name / last name for customers and drivers (name = "first last" is kept in sync for everything else)
--  2. a ride can be "moved" (copied to a new date/time; the old one stays in the diary marked נסיעה הוזזה)
--  3. delete = hidden archive: deleted rides/customers/drivers disappear for users; only the platform admin sees and restores them

-- ---------- 1. first / last name ----------
alter table public.customers add column if not exists first_name text, add column if not exists last_name text;
alter table public.drivers   add column if not exists first_name text, add column if not exists last_name text;

create or replace function public._sync_person_name() returns trigger
language plpgsql as $$
declare v_full text;
begin
  new.first_name := nullif(btrim(coalesce(new.first_name, '')), '');
  new.last_name  := nullif(btrim(coalesce(new.last_name, '')), '');
  if tg_op = 'INSERT' and (new.first_name is not null or new.last_name is not null)
     or tg_op = 'UPDATE' and (new.first_name is distinct from old.first_name or new.last_name is distinct from old.last_name) then
    v_full := btrim(concat_ws(' ', new.first_name, new.last_name));
    if v_full <> '' then new.name := v_full; end if;
  elsif tg_op = 'INSERT' or new.name is distinct from old.name then
    -- only the full name was given (import, voice, older screens): split on the first space
    new.name := btrim(regexp_replace(coalesce(new.name, ''), '\s+', ' ', 'g'));
    new.first_name := nullif(split_part(new.name, ' ', 1), '');
    new.last_name  := nullif(btrim(substr(new.name, length(split_part(new.name, ' ', 1)) + 1)), '');
  end if;
  return new;
end $$;

drop trigger if exists customers_sync_name on public.customers;
create trigger customers_sync_name before insert or update on public.customers
  for each row execute function public._sync_person_name();
drop trigger if exists drivers_sync_name on public.drivers;
create trigger drivers_sync_name before insert or update on public.drivers
  for each row execute function public._sync_person_name();

-- existing rows (a company keeps its whole name as the "first name")
update public.customers set first_name = case when kind = 'company' then name else split_part(btrim(name), ' ', 1) end,
       last_name = case when kind = 'company' then null else nullif(btrim(substr(btrim(name), length(split_part(btrim(name), ' ', 1)) + 1)), '') end
 where first_name is null and last_name is null;
update public.drivers set first_name = split_part(btrim(name), ' ', 1),
       last_name = nullif(btrim(substr(btrim(name), length(split_part(btrim(name), ' ', 1)) + 1)), '')
 where first_name is null and last_name is null;

-- ---------- 2 + 3. ride status: moved / deleted ----------
alter table public.rides drop constraint if exists rides_status_check;
alter table public.rides add constraint rides_status_check check (status in ('active', 'cancelled', 'moved', 'deleted'));
alter table public.rides
  add column if not exists moved_to uuid references public.rides (id) on delete set null,
  add column if not exists moved_from uuid references public.rides (id) on delete set null,
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid;

-- Deleted rides are invisible to everyone but the platform admin (on top of the business policy)
drop policy if exists rides_hide_deleted on public.rides;
create policy rides_hide_deleted on public.rides as restrictive for select
  using (status <> 'deleted' or public.is_platform_admin());

-- Move: a copy on the new date/time becomes the active ride; the old one stays, marked "moved"
create or replace function public.move_ride(p_id uuid, p_date date, p_time time)
returns uuid language plpgsql security definer set search_path = public as $$
declare r public.rides; v_new uuid := gen_random_uuid();
begin
  select * into r from rides where id = p_id for update;
  if r.id is null or not is_org_staff(r.org_id) then raise exception 'forbidden'; end if;
  if r.status <> 'active' then raise exception 'אפשר להזיז רק נסיעה פעילה'; end if;
  if p_date is null or p_time is null then raise exception 'חסר תאריך או שעה'; end if;

  insert into rides
  select (jsonb_populate_record(r, jsonb_build_object(
    'id', v_new, 'ride_date', p_date, 'ride_time', p_time, 'status', 'active',
    'created_by', auth.uid(), 'created_at', now(), 'updated_at', now(),
    'moved_from', r.id, 'moved_to', null, 'recurring_id', null,
    'billed_at', null, 'driver_paid_at', null, 'reminder_sent_at', null, 'customer_reminded_at', null,
    'driver_status', 'none', 'driver_token', null, 'driver_sent_at', null,
    'driver_responded_at', null, 'unconfirmed_alert_at', null, 'declined_driver_ids', '{}'::uuid[],
    'flight_status', null, 'flight_status_he', null, 'flight_direction', null, 'flight_scheduled', null,
    'flight_estimated', null, 'flight_checked_at', null, 'flight_alert_key', null,
    'handed_to', null, 'offer_token', null, 'offer_sent_at', null, 'offer_pushed_at', null,
    'offer_taken_at', null, 'offer_notified_at', null, 'deleted_at', null, 'deleted_by', null
  ))).*;

  update rides set status = 'moved', moved_to = v_new, offer_token = null, offer_sent_at = null where id = r.id;
  return v_new;
end $$;

-- Delete a ride (hidden archive). Not when money was recorded against it.
create or replace function public.delete_ride(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.rides;
begin
  select * into r from rides where id = p_id for update;
  if r.id is null or not is_org_staff(r.org_id) then raise exception 'forbidden'; end if;
  if exists (select 1 from customer_payments where ride_id = p_id) then
    raise exception 'נרשם תשלום על הנסיעה. צריך קודם למחוק את התשלום';
  end if;
  update rides set status = 'deleted', deleted_at = now(), deleted_by = auth.uid(),
                   offer_token = null, offer_sent_at = null
   where id = p_id;
end $$;

-- Customers / drivers: delete = archive (archived_at), always; restoring is for the platform admin only
create or replace function public.archive_set(p_kind text, p_id uuid, p_archive boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_org uuid;
begin
  if not p_archive and not is_platform_admin() then raise exception 'forbidden'; end if;
  if p_kind = 'customer' then
    select org_id into v_org from customers where id = p_id;
    if v_org is null or not is_org_staff(v_org) and not is_platform_admin() then raise exception 'forbidden'; end if;
    update customers set archived_at = case when p_archive then now() end where id = p_id;
    if p_archive then
      update recurring_rides set active = false where customer_id = p_id and active;
    end if;
  elsif p_kind = 'driver' then
    select org_id into v_org from drivers where id = p_id;
    if v_org is null or not is_org_staff(v_org) and not is_platform_admin() then raise exception 'forbidden'; end if;
    if p_archive then
      update drivers set archived_at = now(), active = false where id = p_id;
      update recurring_rides set driver_id = null where driver_id = p_id;
      delete from memberships where driver_id = p_id and org_id = v_org;
    else
      update drivers set archived_at = null, active = true where id = p_id;
    end if;
  elsif p_kind = 'ride' then
    if not p_archive then
      if not is_platform_admin() then raise exception 'forbidden'; end if;
      update rides set status = 'active', deleted_at = null, deleted_by = null where id = p_id and status = 'deleted';
    else
      perform delete_ride(p_id);
    end if;
  else
    raise exception 'bad kind';
  end if;
end $$;

-- Admin: what was deleted in a business
create or replace function public.admin_deleted_items(p_org uuid)
returns table (kind text, id uuid, label text, deleted_at timestamptz)
language sql stable security definer set search_path = public as $$
  select * from (
    select 'customer'::text, c.id, c.name || coalesce(' · ' || c.phone, ''), c.archived_at
      from customers c where c.org_id = p_org and c.archived_at is not null
    union all
    select 'driver', d.id, d.name || coalesce(' · ' || d.phone, ''), d.archived_at
      from drivers d where d.org_id = p_org and d.archived_at is not null
    union all
    select 'ride', r.id,
           to_char(r.ride_date, 'DD/MM/YYYY') || coalesce(' ' || to_char(r.ride_time, 'HH24:MI'), '') || ' · ' ||
           coalesce(r.pickup, '?') || ' ← ' || coalesce(r.dropoff, '?') || coalesce(' · ' || c.name, ''),
           r.deleted_at
      from rides r left join customers c on c.id = r.customer_id
     where r.org_id = p_org and r.status = 'deleted'
  ) x
  where public.is_platform_admin()
  order by 4 desc;
$$;

-- Drivers never see deleted rides
create or replace function public.my_rides_all(p_from date, p_to date)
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
    and r.status <> 'deleted'
  order by r.ride_date, r.ride_time nulls first;
$$;

revoke all on function public.move_ride(uuid, date, time) from public, anon;
revoke all on function public.delete_ride(uuid) from public, anon;
revoke all on function public.admin_deleted_items(uuid) from public, anon;
grant execute on function public.move_ride(uuid, date, time) to authenticated;
grant execute on function public.delete_ride(uuid) to authenticated;
grant execute on function public.admin_deleted_items(uuid) to authenticated;
