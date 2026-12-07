-- 0031: a second phone number for customers and drivers
alter table public.customers add column if not exists phone2 text;
alter table public.drivers   add column if not exists phone2 text;
