-- 0025_stock_entry_preserve_catalog_prices.sql
-- Lors d'une entrée de marchandise, les prix d'achat et de vente saisis sont
-- enregistrés uniquement sur le bon d'entrée (stock_entry_items) :
-- le catalogue produit (products.cost et products.price) n'est plus écrasé
-- automatiquement (cas d'un achat promotionnel fournisseur).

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
             updated_at = now()
       where id = (v_item->>'product_id')::uuid;
    end if;
  end loop;

  return v_entry_id;
end;
$$;

comment on function public.create_stock_entry(jsonb) is
  'Entrée de stock enregistrant les quantités sur le stock produit et les prix sur le bon d''entrée, sans modifier les prix du catalogue.';
