-- 0013_cancel_stock_entry.sql
-- Ajout de la gestion de l'annulation des bons d'entrée de stock
-- Permet d'annuler un bon d'entrée et de déduire automatiquement
-- les quantités du stock théorique et physique, sans supprimer le bon d'entrée.

-- 1. Ajout des colonnes de statut sur stock_entries
alter table public.stock_entries
  add column if not exists status text not null default 'validated',
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by text;

-- 2. Fonction RPC atomique pour annuler un bon d'entrée
create or replace function public.cancel_stock_entry(p_entry_id uuid, p_cancelled_by text default '')
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_status text;
  v_item record;
begin
  select status into v_status from public.stock_entries where id = p_entry_id;
  if v_status is null then raise exception 'Bon d''entrée introuvable'; end if;
  
  -- Si déjà annulé, ne rien faire pour éviter une double déduction
  if v_status = 'cancelled' then return; end if;

  -- Déduire les quantités des articles du stock théorique et physique
  for v_item in 
    select product_id, quantity 
    from public.stock_entry_items 
    where stock_entry_id = p_entry_id
  loop
    if v_item.product_id is not null then
      update public.products
         set stock = greatest(0, stock - coalesce(v_item.quantity, 0)),
             physical_stock = greatest(0, physical_stock - coalesce(v_item.quantity, 0)),
             updated_at = now()
       where id = v_item.product_id;
    end if;
  end loop;

  -- Marquer le bon d'entrée comme annulé
  update public.stock_entries
     set status = 'cancelled',
         cancelled_at = now(),
         cancelled_by = coalesce(nullif(p_cancelled_by, ''), 'Utilisateur')
   where id = p_entry_id;
end;
$$;

comment on function public.cancel_stock_entry(uuid, text) is
  'Annule un bon d''entrée et déduit les quantités ajoutées sans supprimer le bon d''entrée.';

