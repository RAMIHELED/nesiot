-- 0028: a driver's (subcontractor's) usual pay, filled into a ride when the driver is chosen.
-- Either a fixed amount per ride, or a percentage of the ride price.
alter table public.drivers
  add column if not exists default_cost numeric(10,2) check (default_cost is null or default_cost >= 0),
  add column if not exists cost_percent numeric(5,2) check (cost_percent is null or (cost_percent > 0 and cost_percent <= 100));

-- A driver who takes a ride sent to everyone gets his usual pay filled in (if the ride has no driver cost yet)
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
    update public.rides x
       set driver_status = 'confirmed', driver_responded_at = now(),
           driver_cost = coalesce(x.driver_cost, d.default_cost,
                                  case when d.cost_percent is not null and x.price is not null
                                       then round(x.price * d.cost_percent / 100) end)
      from public.drivers d
     where x.id = r.id and d.id = v_driver;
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

