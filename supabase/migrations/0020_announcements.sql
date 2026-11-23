-- 0020: Announcements from the platform admin to the businesses' users
-- (price change, outage, new feature). Shown as a popup inside the app.
-- "ראיתי" hides it until tomorrow; "אל תציג שוב" hides it for good.
-- Both tables are reached only through the functions below (RLS on, no policies).

create table if not exists public.announcements (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  body       text not null default '',
  kind       text not null default 'info' check (kind in ('info', 'warning', 'error')),
  -- managers = owners / managers / viewers; all = also drivers
  audience   text not null default 'managers' check (audience in ('managers', 'all')),
  -- null = every business
  org_id     uuid references public.organizations(id) on delete cascade,
  ends_at    date,                       -- last day to show (null = until switched off)
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.announcements enable row level security;

create table if not exists public.announcement_reads (
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  seen_at         timestamptz not null default now(),
  dismissed       boolean not null default false,
  primary key (announcement_id, user_id)
);
alter table public.announcement_reads enable row level security;

-- ---------- For every signed-in user ----------
-- Works also for closed businesses (trial ended), so a price notice still reaches them.
create or replace function public.my_announcements()
returns table (id uuid, title text, body text, kind text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select a.id, a.title, a.body, a.kind, a.created_at
  from public.announcements a
  where a.active
    and (a.ends_at is null or a.ends_at >= (now() at time zone 'Asia/Jerusalem')::date)
    and exists (
      select 1 from public.memberships m
      where m.user_id = auth.uid()
        and (a.org_id is null or m.org_id = a.org_id)
        and (a.audience = 'all' or m.role <> 'driver'))
    and not exists (
      select 1 from public.announcement_reads r
      where r.announcement_id = a.id and r.user_id = auth.uid()
        and (r.dismissed
             or (r.seen_at at time zone 'Asia/Jerusalem')::date = (now() at time zone 'Asia/Jerusalem')::date))
  order by a.created_at;
$$;
grant execute on function public.my_announcements() to authenticated;

create or replace function public.mark_announcement(p_id uuid, p_dismiss boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if not exists (select 1 from public.announcements where id = p_id) then return; end if;
  insert into public.announcement_reads (announcement_id, user_id, seen_at, dismissed)
  values (p_id, auth.uid(), now(), coalesce(p_dismiss, false))
  on conflict (announcement_id, user_id)
  do update set seen_at = now(),
                dismissed = public.announcement_reads.dismissed or excluded.dismissed;
end;
$$;
grant execute on function public.mark_announcement(uuid, boolean) to authenticated;

-- ---------- Platform admin ----------
create or replace function public.admin_announcements()
returns table (id uuid, title text, body text, kind text, audience text, org_id uuid, org_name text,
               ends_at date, active boolean, created_at timestamptz, seen_count int, dismissed_count int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'forbidden'; end if;
  return query
    select a.id, a.title, a.body, a.kind, a.audience, a.org_id, o.name, a.ends_at, a.active, a.created_at,
           (select count(*)::int from public.announcement_reads r where r.announcement_id = a.id),
           (select count(*)::int from public.announcement_reads r where r.announcement_id = a.id and r.dismissed)
    from public.announcements a
    left join public.organizations o on o.id = a.org_id
    order by a.created_at desc;
end;
$$;
grant execute on function public.admin_announcements() to authenticated;

-- p_id null = new announcement
create or replace function public.admin_save_announcement(
  p_id uuid, p_title text, p_body text, p_kind text, p_audience text, p_org uuid, p_ends_at date, p_active boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_platform_admin() then raise exception 'forbidden'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'חסרה כותרת'; end if;
  if p_id is null then
    insert into public.announcements (title, body, kind, audience, org_id, ends_at, active)
    values (trim(p_title), coalesce(p_body, ''), p_kind, p_audience, p_org, p_ends_at, coalesce(p_active, true))
    returning id into v_id;
  else
    update public.announcements
       set title = trim(p_title), body = coalesce(p_body, ''), kind = p_kind, audience = p_audience,
           org_id = p_org, ends_at = p_ends_at, active = coalesce(p_active, true)
     where id = p_id
    returning id into v_id;
  end if;
  return v_id;
end;
$$;
grant execute on function public.admin_save_announcement(uuid, text, text, text, text, uuid, date, boolean) to authenticated;

-- Show it again to everyone (after editing an important message)
create or replace function public.admin_reset_announcement(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'forbidden'; end if;
  delete from public.announcement_reads where announcement_id = p_id;
end;
$$;
grant execute on function public.admin_reset_announcement(uuid) to authenticated;

create or replace function public.admin_delete_announcement(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'forbidden'; end if;
  delete from public.announcements where id = p_id;
end;
$$;
grant execute on function public.admin_delete_announcement(uuid) to authenticated;
