-- 0027_preorder_backorder.sql
-- Support des précommandes (ventes d'articles en rupture de stock en attente de réapprovisionnement).
-- Une ligne précommandée porte `is_preorder = true` (et `product_id / store_id` NULL tant qu'elle
-- n'est pas affectée au magasin qui reçoit le conteneur).

alter table public.sale_items
  add column if not exists is_preorder boolean not null default false;

create index if not exists sale_items_preorder_idx
  on public.sale_items (sale_id)
  where is_preorder = true;
