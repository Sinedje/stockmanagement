-- 0028_sale_items_min_price_and_price_history.sql
-- 1) Fige le prix minimum de vente (min_price) sur chaque ligne de facture (sale_items)
--    au moment exact de la vente.
-- 2) Historise automatiquement chaque modification de prix catalogue (products.price)
--    dans product_price_history grâce à un trigger PostgreSQL, afin que Surveillance Prix Bas
--    ne signale jamais à tort les anciennes factures après une hausse des prix du marché.

alter table public.sale_items
  add column if not exists min_price numeric;

create table if not exists public.product_price_history (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_name text not null,
  store_id uuid references public.stores(id) on delete set null,
  old_price numeric not null,
  new_price numeric not null,
  changed_at timestamptz not null default now(),
  changed_by text default ''
);

create index if not exists idx_product_price_history_company_date
  on public.product_price_history (company_id, changed_at desc);

create index if not exists idx_product_price_history_product
  on public.product_price_history (product_id, changed_at asc);

alter table public.product_price_history enable row level security;

drop policy if exists product_price_history_tenant on public.product_price_history;
create policy product_price_history_tenant on public.product_price_history
  for all
  using (company_id = public.current_company_id())
  with check (company_id = public.current_company_id());

drop policy if exists product_price_history_superadmin_read on public.product_price_history;
create policy product_price_history_superadmin_read on public.product_price_history
  for select using (public.is_superadmin());

create or replace function public.log_product_price_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.price is distinct from new.price then
    insert into public.product_price_history (
      company_id, product_id, product_name, store_id, old_price, new_price, changed_at
    ) values (
      new.company_id, new.id, coalesce(new.name, ''), new.store_id,
      coalesce(old.price, 0), coalesce(new.price, 0), now()
    );
  end if;
  return new;
end;
$$;

drop trigger if exists trg_products_price_history on public.products;
create trigger trg_products_price_history
  after update of price on public.products
  for each row
  execute function public.log_product_price_change();
