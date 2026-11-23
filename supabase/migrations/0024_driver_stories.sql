-- 0024: "נהגים משתפים" – a small social feed for everyone who uses the app (owners, managers, drivers),
-- across all open businesses. Posts are short (recorded and transcribed in the app), with likes,
-- comments and reports. Privacy guard in the database too: phone numbers and license plates are
-- removed from every post and comment. 3 reports hide an item until the platform admin decides.
-- All tables: RLS on, no policies – reached only through the functions below.

create table if not exists public.stories (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  org_id      uuid references public.organizations(id) on delete set null,
  author_name text not null,
  org_name    text,
  topic       text not null default 'story' check (topic in ('story', 'tip', 'question', 'humor')),
  body        text not null check (char_length(body) between 1 and 1500),
  hidden      boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists stories_created_idx on public.stories (created_at desc);
alter table public.stories enable row level security;

create table if not exists public.story_likes (
  story_id uuid not null references public.stories(id) on delete cascade,
  user_id  uuid not null references auth.users(id) on delete cascade,
  primary key (story_id, user_id)
);
alter table public.story_likes enable row level security;

create table if not exists public.story_comments (
  id          uuid primary key default gen_random_uuid(),
  story_id    uuid not null references public.stories(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  author_name text not null,
  body        text not null check (char_length(body) between 1 and 600),
  hidden      boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists story_comments_story_idx on public.story_comments (story_id, created_at);
alter table public.story_comments enable row level security;

create table if not exists public.story_reports (
  id         uuid primary key default gen_random_uuid(),
  story_id   uuid references public.stories(id) on delete cascade,
  comment_id uuid references public.story_comments(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  reason     text,
  created_at timestamptz not null default now(),
  check ((story_id is null) <> (comment_id is null))
);
create unique index if not exists story_reports_uq on public.story_reports (user_id, coalesce(story_id, comment_id));
alter table public.story_reports enable row level security;

-- ---------- helpers ----------
-- Anyone with a membership in an open business (any role), or the platform admin
create or replace function public._is_app_user()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_platform_admin()
      or exists (select 1 from public.memberships m where m.user_id = auth.uid() and public.org_is_open(m.org_id));
$$;

-- Remove phone numbers and license plates (also when written with spaces / dashes)
create or replace function public._story_clean(p text)
returns text language sql immutable as $$
  select regexp_replace(
           regexp_replace(trim(p),
             '(\+?972[-\s]?|0)5\d([-\s]?\d){7}|0[2-9]([-\s]?\d){7}', '[טלפון הוסר]', 'g'),
           '\m\d{2,3}-\d{2,3}-\d{2,3}\M', '[מספר רכב הוסר]', 'g');
$$;

-- Display name of the user in a business: the driver's name, else the business's own driver (owner), else the business
create or replace function public._story_author(p_org uuid, out author text, out org_name text)
language plpgsql stable security definer set search_path = public as $$
declare m public.memberships;
begin
  select * into m from public.memberships where user_id = auth.uid() and org_id = p_org;
  select o.name into org_name from public.organizations o where o.id = p_org;
  if m.driver_id is not null then
    select d.name into author from public.drivers d where d.id = m.driver_id;
  elsif m.role = 'owner' then
    select d.name into author from public.drivers d where d.org_id = p_org and d.is_self order by d.created_at limit 1;
  end if;
  author := coalesce(nullif(trim(author), ''), org_name, 'משתמש');
end;
$$;

-- ---------- feed ----------
create or replace function public.stories_feed(p_before timestamptz default null, p_limit int default 20)
returns table (id uuid, author_name text, org_name text, topic text, body text, created_at timestamptz,
               likes int, liked boolean, comments int, mine boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._is_app_user() then raise exception 'forbidden'; end if;
  return query
    select s.id, s.author_name, s.org_name, s.topic, s.body, s.created_at,
           (select count(*)::int from public.story_likes l where l.story_id = s.id),
           exists (select 1 from public.story_likes l where l.story_id = s.id and l.user_id = auth.uid()),
           (select count(*)::int from public.story_comments c where c.story_id = s.id and not c.hidden),
           s.user_id = auth.uid()
    from public.stories s
    where (not s.hidden or s.user_id = auth.uid())
      and (p_before is null or s.created_at < p_before)
    order by s.created_at desc
    limit least(greatest(coalesce(p_limit, 20), 1), 50);
end;
$$;

create or replace function public.story_comments_list(p_story uuid)
returns table (id uuid, author_name text, body text, created_at timestamptz, mine boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._is_app_user() then raise exception 'forbidden'; end if;
  return query
    select c.id, c.author_name, c.body, c.created_at, c.user_id = auth.uid()
    from public.story_comments c
    where c.story_id = p_story and (not c.hidden or c.user_id = auth.uid())
    order by c.created_at;
end;
$$;

-- ---------- write ----------
create or replace function public.story_post(p_org uuid, p_topic text, p_body text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_body text := public._story_clean(coalesce(p_body, '')); a record;
begin
  if not exists (select 1 from public.memberships where user_id = auth.uid() and org_id = p_org)
     or not public.org_is_open(p_org) then raise exception 'forbidden'; end if;
  if v_body = '' then raise exception 'הפוסט ריק'; end if;
  if array_length(regexp_split_to_array(v_body, '\s+'), 1) > 200 then raise exception 'ארוך מדי: עד 200 מילים'; end if;
  if (select count(*) from public.stories where user_id = auth.uid() and created_at > now() - interval '1 day') >= 10 then
    raise exception 'אפשר לפרסם עד 10 פוסטים ביום';
  end if;
  select * into a from public._story_author(p_org);
  insert into public.stories (user_id, org_id, author_name, org_name, topic, body)
  values (auth.uid(), p_org, a.author, a.org_name,
          case when p_topic in ('story', 'tip', 'question', 'humor') then p_topic else 'story' end, v_body)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.story_comment(p_story uuid, p_org uuid, p_body text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_body text := public._story_clean(coalesce(p_body, '')); a record;
begin
  if not exists (select 1 from public.memberships where user_id = auth.uid() and org_id = p_org)
     or not public.org_is_open(p_org) then raise exception 'forbidden'; end if;
  if v_body = '' then raise exception 'התגובה ריקה'; end if;
  if char_length(v_body) > 600 then raise exception 'תגובה ארוכה מדי'; end if;
  if not exists (select 1 from public.stories where id = p_story and not hidden) then raise exception 'הפוסט לא קיים'; end if;
  select * into a from public._story_author(p_org);
  insert into public.story_comments (story_id, user_id, author_name, body)
  values (p_story, auth.uid(), a.author, v_body) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.story_like(p_story uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not public._is_app_user() then raise exception 'forbidden'; end if;
  if exists (select 1 from public.story_likes where story_id = p_story and user_id = auth.uid()) then
    delete from public.story_likes where story_id = p_story and user_id = auth.uid();
    return false;
  end if;
  insert into public.story_likes (story_id, user_id) values (p_story, auth.uid());
  return true;
end;
$$;

-- Delete my own post / comment (the platform admin may delete any)
create or replace function public.story_delete(p_story uuid, p_comment uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_comment is not null then
    delete from public.story_comments
     where id = p_comment and (user_id = auth.uid() or public.is_platform_admin());
  else
    delete from public.stories
     where id = p_story and (user_id = auth.uid() or public.is_platform_admin());
  end if;
end;
$$;

-- Report; 3 different users hide the item until the admin decides
create or replace function public.story_report(p_story uuid, p_comment uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public._is_app_user() then raise exception 'forbidden'; end if;
  insert into public.story_reports (story_id, comment_id, user_id, reason)
  values (case when p_comment is null then p_story end, p_comment, auth.uid(), left(p_reason, 300))
  on conflict do nothing;
  if p_comment is not null then
    select count(*) into n from public.story_reports where comment_id = p_comment;
    if n >= 3 then update public.story_comments set hidden = true where id = p_comment; end if;
  else
    select count(*) into n from public.story_reports where story_id = p_story;
    if n >= 3 then update public.stories set hidden = true where id = p_story; end if;
  end if;
end;
$$;

-- ---------- platform admin ----------
create or replace function public.admin_story_reports()
returns table (kind text, id uuid, story_id uuid, author_name text, org_name text, body text, hidden boolean,
               reports int, reasons text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'forbidden'; end if;
  return query
    select 'story', s.id, s.id, s.author_name, s.org_name, s.body, s.hidden,
           count(r.id)::int, string_agg(nullif(r.reason, ''), ' · '), s.created_at
    from public.stories s join public.story_reports r on r.story_id = s.id
    group by s.id
    union all
    select 'comment', c.id, c.story_id, c.author_name, null, c.body, c.hidden,
           count(r.id)::int, string_agg(nullif(r.reason, ''), ' · '), c.created_at
    from public.story_comments c join public.story_reports r on r.comment_id = c.id
    group by c.id
    order by 10 desc;
end;
$$;

-- Hide / show again (showing again clears the reports)
create or replace function public.admin_story_hide(p_story uuid, p_comment uuid, p_hidden boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'forbidden'; end if;
  if p_comment is not null then
    update public.story_comments set hidden = p_hidden where id = p_comment;
    if not p_hidden then delete from public.story_reports where comment_id = p_comment; end if;
  else
    update public.stories set hidden = p_hidden where id = p_story;
    if not p_hidden then delete from public.story_reports where story_id = p_story; end if;
  end if;
end;
$$;

grant execute on function
  public.stories_feed(timestamptz, int), public.story_comments_list(uuid),
  public.story_post(uuid, text, text), public.story_comment(uuid, uuid, text), public.story_like(uuid),
  public.story_delete(uuid, uuid), public.story_report(uuid, uuid, text),
  public.admin_story_reports(), public.admin_story_hide(uuid, uuid, boolean)
to authenticated;
revoke all on function public._story_author(uuid) from public, anon, authenticated;
