-- 0021: בורסת נסיעות (ride exchange) between businesses.
-- A business publishes a future ride with a public route (no customer details) and an optional
-- fee (דמי תיווך). Another business takes it → the publisher approves → if there is a fee and no
-- "instant reveal", the taker pays (Bit / PayBox, outside the app) and the publisher confirms →
-- the full ride is copied into the taker's calendar, and the publisher's ride is marked handed over.
-- The table is reached only through the functions below (RLS on, no policies).

create table if not exists public.exchange_offers (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organizations(id) on delete cascade,  -- publisher
  ride_id         uuid not null references public.rides(id) on delete cascade,
  public_pickup   text not null,
  public_dropoff  text not null,
  public_note     text,
  fee             numeric(10,2) not null default 0 check (fee >= 0),   -- paid by the taker to the publisher
  instant         boolean not null default false,  -- reveal on approval, pay later
  pay_phone       text,                            -- publisher's Bit / PayBox number
  status          text not null default 'open'
                  check (status in ('open', 'requested', 'approved', 'paid', 'done', 'withdrawn')),
  taker_org       uuid references public.organizations(id) on delete set null,
  taker_user      uuid references auth.users(id) on delete set null,
  taker_ride_id   uuid references public.rides(id) on delete set null,
  requested_at    timestamptz,
  paid_at         timestamptz,
  done_at         timestamptz,
  created_by      uuid references auth.users(id) default auth.uid(),
  created_at      timestamptz not null default now()
);
alter table public.exchange_offers enable row level security;
create index if not exists exchange_offers_status_idx on public.exchange_offers (status, created_at);
-- One live offer per ride
create unique index if not exists exchange_offers_ride_live_uq on public.exchange_offers (ride_id)
  where status not in ('withdrawn');

-- The publisher's ride after a handover: kept for history, out of his month end
alter table public.rides add column if not exists handed_to text;

-- Contact of a business: its own driver (the owner), else nothing
create or replace function public._org_contact(p_org uuid)
returns text language sql stable security definer set search_path = public as $$
  select d.phone from public.drivers d where d.org_id = p_org and d.is_self order by d.created_at limit 1;
$$;
revoke all on function public._org_contact(uuid) from public, anon, authenticated;

-- ---------- Publish / withdraw (publisher) ----------
create or replace function public.exchange_publish(
  p_ride uuid, p_pickup text, p_dropoff text, p_note text, p_fee numeric, p_instant boolean, p_pay_phone text)
returns uuid language plpgsql security definer set search_path = public as $$
declare r public.rides; v_id uuid;
begin
  select * into r from public.rides where id = p_ride;
  if r.id is null or not public.is_org_staff(r.org_id) then raise exception 'forbidden'; end if;
  if r.status <> 'active' or r.ride_date < (now() at time zone 'Asia/Jerusalem')::date then
    raise exception 'אפשר לפרסם רק נסיעה פעילה מהיום והלאה';
  end if;
  if r.recurring_id is not null then raise exception 'נסיעה קבועה לא עוברת לבורסה'; end if;
  if coalesce(trim(p_pickup), '') = '' or coalesce(trim(p_dropoff), '') = '' then
    raise exception 'חסר מאיפה או לאן';
  end if;
  insert into public.exchange_offers (org_id, ride_id, public_pickup, public_dropoff, public_note, fee, instant, pay_phone)
  values (r.org_id, r.id, trim(p_pickup), trim(p_dropoff), nullif(trim(coalesce(p_note, '')), ''),
          greatest(coalesce(p_fee, 0), 0), coalesce(p_instant, false),
          coalesce(nullif(trim(coalesce(p_pay_phone, '')), ''), public._org_contact(r.org_id)))
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'הנסיעה כבר בבורסה';
end;
$$;

create or replace function public.exchange_withdraw(p_offer uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o public.exchange_offers;
begin
  select * into o from public.exchange_offers where id = p_offer for update;
  if o.id is null or not public.is_org_staff(o.org_id) then raise exception 'forbidden'; end if;
  if o.status in ('paid', 'done') then raise exception 'אי אפשר להוריד: כבר שולם או הועבר'; end if;
  update public.exchange_offers set status = 'withdrawn' where id = p_offer;
end;
$$;

-- ---------- Lists ----------
-- Open offers of other businesses, for the current business (p_org)
create or replace function public.exchange_open(p_org uuid)
returns table (id uuid, org_name text, ride_date date, ride_time time, public_pickup text, public_dropoff text,
               public_note text, passengers int, flight_number text, price numeric, fee numeric,
               instant boolean, status text, mine_request boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_staff(p_org) then raise exception 'forbidden'; end if;
  return query
    select o.id, g.name, r.ride_date, r.ride_time, o.public_pickup, o.public_dropoff, o.public_note,
           r.passengers, r.flight_number, r.price, o.fee, o.instant, o.status,
           (o.taker_org = p_org), o.created_at
    from public.exchange_offers o
    join public.rides r on r.id = o.ride_id
    join public.organizations g on g.id = o.org_id
    where o.org_id <> p_org
      and o.status = 'open'
      and r.status = 'active'
      and r.ride_date >= (now() at time zone 'Asia/Jerusalem')::date
      and public.org_is_open(o.org_id)
    order by r.ride_date, r.ride_time nulls last;
end;
$$;

-- My published offers, with the taker's details
create or replace function public.exchange_mine(p_org uuid)
returns table (id uuid, ride_id uuid, ride_date date, ride_time time, public_pickup text, public_dropoff text,
               price numeric, fee numeric, instant boolean, status text, taker_name text, taker_phone text,
               requested_at timestamptz, paid_at timestamptz, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_reader(p_org) then raise exception 'forbidden'; end if;
  return query
    select o.id, o.ride_id, r.ride_date, r.ride_time, o.public_pickup, o.public_dropoff, r.price, o.fee,
           o.instant, o.status, t.name, public._org_contact(o.taker_org), o.requested_at, o.paid_at, o.created_at
    from public.exchange_offers o
    join public.rides r on r.id = o.ride_id
    left join public.organizations t on t.id = o.taker_org
    where o.org_id = p_org and o.status <> 'withdrawn'
      and (o.status <> 'done' or r.ride_date >= (now() at time zone 'Asia/Jerusalem')::date - 30)
    order by r.ride_date desc, r.ride_time desc nulls last;
end;
$$;

-- Offers I asked for / took. Full details only after the handover.
create or replace function public.exchange_taken(p_org uuid)
returns table (id uuid, org_name text, org_phone text, ride_date date, ride_time time,
               public_pickup text, public_dropoff text, price numeric, fee numeric, instant boolean,
               pay_phone text, status text, taker_ride_id uuid, requested_at timestamptz, paid_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_reader(p_org) then raise exception 'forbidden'; end if;
  return query
    select o.id, g.name, public._org_contact(o.org_id), r.ride_date, r.ride_time, o.public_pickup, o.public_dropoff,
           r.price, o.fee, o.instant,
           case when o.status in ('approved', 'paid', 'done') then o.pay_phone end,
           o.status, o.taker_ride_id, o.requested_at, o.paid_at
    from public.exchange_offers o
    join public.rides r on r.id = o.ride_id
    join public.organizations g on g.id = o.org_id
    where o.taker_org = p_org and o.status in ('requested', 'approved', 'paid', 'done')
      and (o.status <> 'done' or r.ride_date >= (now() at time zone 'Asia/Jerusalem')::date - 30)
    order by r.ride_date, r.ride_time nulls last;
end;
$$;

-- For the top banner: open offers of others published after p_since
create or replace function public.exchange_new_count(p_org uuid, p_since timestamptz)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int
  from public.exchange_offers o join public.rides r on r.id = o.ride_id
  where public.is_org_staff(p_org) and o.org_id <> p_org and o.status = 'open'
    and o.created_at > coalesce(p_since, '-infinity') and r.status = 'active'
    and r.ride_date >= (now() at time zone 'Asia/Jerusalem')::date
    and public.org_is_open(o.org_id);
$$;

-- ---------- Taker ----------
create or replace function public.exchange_take(p_offer uuid, p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o public.exchange_offers;
begin
  if not public.is_org_staff(p_org) then raise exception 'forbidden'; end if;
  select * into o from public.exchange_offers where id = p_offer for update;
  if o.id is null or o.org_id = p_org then raise exception 'forbidden'; end if;
  if o.status <> 'open' then raise exception 'מישהו אחר כבר ביקש את הנסיעה'; end if;
  update public.exchange_offers
     set status = 'requested', taker_org = p_org, taker_user = auth.uid(), requested_at = now()
   where id = p_offer;
end;
$$;

-- Taker gives up before paying
create or replace function public.exchange_release(p_offer uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o public.exchange_offers;
begin
  select * into o from public.exchange_offers where id = p_offer for update;
  if o.id is null or o.taker_org is null or not public.is_org_staff(o.taker_org) then raise exception 'forbidden'; end if;
  if o.status not in ('requested', 'approved') then raise exception 'אי אפשר לבטל בשלב הזה. דברו עם המפרסם'; end if;
  update public.exchange_offers
     set status = 'open', taker_org = null, taker_user = null, requested_at = null
   where id = p_offer;
end;
$$;

create or replace function public.exchange_mark_paid(p_offer uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o public.exchange_offers;
begin
  select * into o from public.exchange_offers where id = p_offer for update;
  if o.id is null or o.taker_org is null or not public.is_org_staff(o.taker_org) then raise exception 'forbidden'; end if;
  if o.status = 'approved' then
    update public.exchange_offers set status = 'paid', paid_at = now() where id = p_offer;
  elsif o.status = 'done' and o.fee > 0 and o.paid_at is null then
    -- instant reveal: paid after the handover
    update public.exchange_offers set paid_at = now() where id = p_offer;
  else
    raise exception 'אין תשלום פתוח';
  end if;
end;
$$;

-- ---------- Handover: copy the ride to the taker ----------
create or replace function public._exchange_finish(p_offer uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o public.exchange_offers; r public.rides; c public.customers; v_cust uuid; v_ride uuid;
        v_from text; v_to text;
begin
  select * into o from public.exchange_offers where id = p_offer;
  select * into r from public.rides where id = o.ride_id;
  select name into v_from from public.organizations where id = o.org_id;
  select name into v_to from public.organizations where id = o.taker_org;
  if r.customer_id is not null then
    select * into c from public.customers where id = r.customer_id;
    -- The same customer in the taker's business (by phone), or a new one
    if c.phone is not null then
      select id into v_cust from public.customers
       where org_id = o.taker_org and regexp_replace(phone, '\D', '', 'g') = regexp_replace(c.phone, '\D', '', 'g')
       limit 1;
    end if;
    if v_cust is null then
      insert into public.customers (org_id, name, phone, email, kind)
      values (o.taker_org, c.name, c.phone, c.email, coalesce(c.kind, 'private'))
      returning id into v_cust;
    end if;
  end if;
  insert into public.rides (org_id, customer_id, ride_date, ride_time, pickup, dropoff, flight_number,
                            passengers, price, distance_km, duration_min, notes, source_text, created_by)
  values (o.taker_org, v_cust, r.ride_date, r.ride_time, r.pickup, r.dropoff, r.flight_number,
          r.passengers, r.price, r.distance_km, r.duration_min,
          -- The publisher's own notes and original message stay with him: only the public note passes
          concat_ws(E'\n', o.public_note, '📈 מהבורסה: ' || v_from ||
                    case when o.fee > 0 then ', דמי תיווך ' || o.fee::int || ' ₪' else '' end),
          null, o.taker_user)
  returning id into v_ride;
  update public.rides
     set status = 'cancelled', handed_to = v_to,
         notes = concat_ws(E'\n', notes, '📈 הועבר בבורסה ל' || v_to ||
                           case when o.fee > 0 then ', דמי תיווך ' || o.fee::int || ' ₪' else '' end)
   where id = r.id;
  update public.exchange_offers set status = 'done', done_at = now(), taker_ride_id = v_ride where id = o.id;
end;
$$;
revoke all on function public._exchange_finish(uuid) from public, anon, authenticated;

-- Publisher: approve / reject the taker
create or replace function public.exchange_decide(p_offer uuid, p_approve boolean)
returns text language plpgsql security definer set search_path = public as $$
declare o public.exchange_offers;
begin
  select * into o from public.exchange_offers where id = p_offer for update;
  if o.id is null or not public.is_org_staff(o.org_id) then raise exception 'forbidden'; end if;
  if o.status <> 'requested' then raise exception 'אין בקשה שמחכה לאישור'; end if;
  if not p_approve then
    update public.exchange_offers
       set status = 'open', taker_org = null, taker_user = null, requested_at = null where id = p_offer;
    return 'open';
  end if;
  if o.fee > 0 and not o.instant then
    update public.exchange_offers set status = 'approved' where id = p_offer;
    return 'approved';
  end if;
  perform public._exchange_finish(p_offer);
  return 'done';
end;
$$;

-- Publisher: the money arrived (or: hand over without waiting)
create or replace function public.exchange_confirm_paid(p_offer uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o public.exchange_offers;
begin
  select * into o from public.exchange_offers where id = p_offer for update;
  if o.id is null or not public.is_org_staff(o.org_id) then raise exception 'forbidden'; end if;
  if o.status not in ('approved', 'paid') then raise exception 'אין תשלום לאשר'; end if;
  update public.exchange_offers set paid_at = coalesce(paid_at, now()) where id = p_offer;
  perform public._exchange_finish(p_offer);
end;
$$;

grant execute on function
  public.exchange_publish(uuid, text, text, text, numeric, boolean, text),
  public.exchange_withdraw(uuid), public.exchange_open(uuid), public.exchange_mine(uuid),
  public.exchange_taken(uuid), public.exchange_new_count(uuid, timestamptz),
  public.exchange_take(uuid, uuid), public.exchange_release(uuid), public.exchange_mark_paid(uuid),
  public.exchange_decide(uuid, boolean), public.exchange_confirm_paid(uuid)
to authenticated;
