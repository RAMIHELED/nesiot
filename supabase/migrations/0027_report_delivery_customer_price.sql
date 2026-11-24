-- 0027:
--  * how each customer / driver gets the monthly report: WhatsApp or email
--  * a customer's fixed price (used when there is no price for the specific route)
--  * route matching ignores punctuation (נתב"ג = נתב״ג = נתבג, "הרצל 12, רמת גן" = "הרצל 12 רמת גן")
alter table public.customers
  add column if not exists report_via text not null default 'whatsapp' check (report_via in ('whatsapp', 'email')),
  add column if not exists default_price numeric(10,2) check (default_price is null or default_price >= 0),
  add column if not exists default_driver_cost numeric(10,2) check (default_driver_cost is null or default_driver_cost >= 0);

alter table public.drivers
  add column if not exists email text,
  add column if not exists report_via text not null default 'whatsapp' check (report_via in ('whatsapp', 'email'));

-- A looser match than norm() (which also backs the price_list unique index, so it stays as is)
create or replace function public.norm_route(t text)
returns text language sql immutable as $$
  select btrim(regexp_replace(
           regexp_replace(
             regexp_replace(lower(coalesce(t, '')), '["''״׳`]', '', 'g'),   -- נתב"ג = נתב״ג = נתבג
             '[,.\-–־()/\\]', ' ', 'g'),                                     -- רמת-גן = רמת גן
           '\s+', ' ', 'g'));
$$;

grant execute on function public.norm_route(text) to authenticated;

-- Order: last price this customer paid on this route → customer's price list for the route
--        → the customer's fixed price → the general price list for the route
create or replace function public.suggest_price(
  p_org uuid, p_customer uuid, p_pickup text, p_dropoff text
) returns table (price numeric, driver_cost numeric, source text)
language sql stable security invoker set search_path = public as $$
  (
    select r.price, r.driver_cost, 'last_ride'::text
    from public.rides r
    where r.org_id = p_org and r.status = 'active'
      and p_customer is not null and r.customer_id = p_customer
      and public.norm_route(r.pickup) = public.norm_route(p_pickup)
      and public.norm_route(r.dropoff) = public.norm_route(p_dropoff)
      and r.price is not null
    order by r.ride_date desc, r.created_at desc
    limit 1
  )
  union all
  (
    select p.price, p.driver_cost, 'price_list_customer'::text
    from public.price_list p
    where p.org_id = p_org and p_customer is not null and p.customer_id = p_customer
      and public.norm_route(p.pickup) = public.norm_route(p_pickup)
      and public.norm_route(p.dropoff) = public.norm_route(p_dropoff)
    limit 1
  )
  union all
  (
    select c.default_price, c.default_driver_cost, 'customer_default'::text
    from public.customers c
    where c.org_id = p_org and p_customer is not null and c.id = p_customer
      and (c.default_price is not null or c.default_driver_cost is not null)
  )
  union all
  (
    select p.price, p.driver_cost, 'price_list_general'::text
    from public.price_list p
    where p.org_id = p_org and p.customer_id is null
      and public.norm_route(p.pickup) = public.norm_route(p_pickup)
      and public.norm_route(p.dropoff) = public.norm_route(p_dropoff)
    limit 1
  )
  limit 1;
$$;
