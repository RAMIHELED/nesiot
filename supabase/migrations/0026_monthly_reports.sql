-- 0026: monthly reports (customer / driver Excel) need:
--  * the passenger's name on a ride (a company customer may send different passengers)
--  * how the business's prices relate to VAT, and the VAT rate
alter table public.rides add column if not exists passenger_name text;

alter table public.organizations
  add column if not exists vat_mode text not null default 'excluded'
    check (vat_mode in ('excluded', 'included', 'exempt')),   -- prices before VAT / including VAT / עוסק פטור
  add column if not exists vat_rate numeric(5,2) not null default 18 check (vat_rate between 0 and 50);
