-- 0030: the name customers see in messages ("תזכורת מגדי"). Empty = the business name.
alter table public.organizations add column if not exists sender_name text
  check (sender_name is null or length(sender_name) <= 40);
