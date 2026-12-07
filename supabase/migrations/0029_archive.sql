-- 0029: "delete" a customer or driver who has rides = move to archive.
-- Archived ones disappear from lists and pickers, but rides, payments, debts and reports stay intact,
-- and they can be restored.
alter table public.customers add column if not exists archived_at timestamptz;
alter table public.drivers   add column if not exists archived_at timestamptz;

-- What archiving would leave behind, to warn before doing it
create or replace function public.archive_preview(p_kind text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_org uuid; v jsonb;
begin
  if p_kind = 'customer' then
    select org_id into v_org from customers where id = p_id;
    if v_org is null or not is_org_staff(v_org) then raise exception 'forbidden'; end if;
    select jsonb_build_object(
      'future_rides', (select count(*) from rides where customer_id = p_id and status = 'active' and ride_date >= current_date),
      'recurring',    (select count(*) from recurring_rides where customer_id = p_id and active),
      'balance',      coalesce((select balance from customer_balances where customer_id = p_id), 0)
    ) into v;
  elsif p_kind = 'driver' then
    select org_id into v_org from drivers where id = p_id;
    if v_org is null or not is_org_staff(v_org) then raise exception 'forbidden'; end if;
    select jsonb_build_object(
      'future_rides', (select count(*) from rides where driver_id = p_id and status = 'active' and ride_date >= current_date),
      'recurring',    (select count(*) from recurring_rides where driver_id = p_id and active),
      'held',         coalesce((select sum(amount) from customer_payments where collected_by = p_id and settled_at is null), 0),
      'app_users',    (select count(*) from memberships where driver_id = p_id)
    ) into v;
  else
    raise exception 'bad kind';
  end if;
  return v;
end $$;

-- Customer: hidden; their fixed (recurring) rides stop being created. Existing rides stay as they are.
-- Driver: hidden and disabled; app access removed; fixed rides stay but without this driver.
create or replace function public.archive_set(p_kind text, p_id uuid, p_archive boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_org uuid;
begin
  if p_kind = 'customer' then
    select org_id into v_org from customers where id = p_id;
    if v_org is null or not is_org_staff(v_org) then raise exception 'forbidden'; end if;
    update customers set archived_at = case when p_archive then now() end where id = p_id;
    if p_archive then
      update recurring_rides set active = false where customer_id = p_id and active;
    end if;
  elsif p_kind = 'driver' then
    select org_id into v_org from drivers where id = p_id;
    if v_org is null or not is_org_staff(v_org) then raise exception 'forbidden'; end if;
    if p_archive then
      update drivers set archived_at = now(), active = false where id = p_id;
      update recurring_rides set driver_id = null where driver_id = p_id;
      delete from memberships where driver_id = p_id and org_id = v_org;
    else
      update drivers set archived_at = null, active = true where id = p_id;
    end if;
  else
    raise exception 'bad kind';
  end if;
end $$;

revoke all on function public.archive_preview(text, uuid) from public, anon;
revoke all on function public.archive_set(text, uuid, boolean) from public, anon;
grant execute on function public.archive_preview(text, uuid) to authenticated;
grant execute on function public.archive_set(text, uuid, boolean) to authenticated;
