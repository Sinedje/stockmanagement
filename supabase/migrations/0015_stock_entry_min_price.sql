-- 0015_stock_entry_min_price.sql
-- Ajout du prix minimum de vente sur les lignes de bons d'entrée (stock_entry_items)
-- et mise à jour automatique du prix minimum / catalogue du produit lors de la réception.

alter table public.stock_entries
  add column if not exists created_by text default '',
  add column if not exists total_cost numeric(14,2) not null default 0;

alter table public.stock_entry_items
  add column if not exists min_selling_price numeric(14,2) not null default 0;

create or replace function public.create_stock_entry(p_entry jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_company uuid;
  v_entry_id uuid;
  v_item jsonb;
  v_min_sell numeric;
begin
  select company_id into v_company from public.profiles where id = auth.uid();
  if v_company is null then raise exception 'Aucune entreprise associée à ce compte'; end if;

  insert into public.stock_entries (company_id, store_id, supplier, note_number, created_by, total_cost, date)
  values (
    v_company,
    (p_entry->>'store_id')::uuid,
    coalesce(p_entry->>'supplier', ''),
    coalesce(p_entry->>'note_number', ''),
    coalesce(p_entry->>'created_by', ''),
    coalesce((p_entry->>'total_cost')::numeric, 0),
    coalesce((p_entry->>'date')::timestamptz, now())
  )
  returning id into v_entry_id;

  for v_item in select * from jsonb_array_elements(coalesce(p_entry->'items', '[]'::jsonb))
  loop
    v_min_sell := coalesce((v_item->>'min_selling_price')::numeric, 0);

    insert into public.stock_entry_items (stock_entry_id, product_id, name, quantity, cost, min_selling_price)
    values (
      v_entry_id,
      nullif(v_item->>'product_id', '')::uuid,
      coalesce(v_item->>'name', ''),
      coalesce((v_item->>'quantity')::integer, 0),
      coalesce((v_item->>'cost')::numeric, 0),
      v_min_sell
    );

    if nullif(v_item->>'product_id', '') is not null then
      update public.products
         set stock = stock + coalesce((v_item->>'quantity')::integer, 0),
             physical_stock = physical_stock + coalesce((v_item->>'quantity')::integer, 0),
             cost = coalesce(nullif((v_item->>'cost')::numeric, 0), cost),
             price = case when v_min_sell > 0 then v_min_sell else price end,
             updated_at = now()
       where id = (v_item->>'product_id')::uuid;
    end if;
  end loop;

  return v_entry_id;
end;
$$;

comment on function public.create_stock_entry(jsonb) is
  'Entrée de stock avec coût d''achat et prix minimum de vente, mise à jour du stock et des prix catalogue en une transaction.';

