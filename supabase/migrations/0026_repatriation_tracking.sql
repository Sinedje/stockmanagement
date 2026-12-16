-- 0026_repatriation_tracking.sql
-- Suivi du déplacement interne (rapatriement) d'articles facturés dans une boutique
-- mais stockés dans un autre magasin, en attendant le retrait réel par le client.

alter table public.sale_items
  add column if not exists origin_store_id uuid references public.stores(id) on delete set null,
  add column if not exists repatriated_at  timestamptz,
  add column if not exists repatriated_by  text,
  add column if not exists repatriated_qty integer not null default 0;

create index if not exists sale_items_repatriated_idx
  on public.sale_items (store_id, is_delivered)
  where repatriated_at is not null;
