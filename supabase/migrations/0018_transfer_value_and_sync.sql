-- ============================================================================
--  0018 — Montants sur bons de transfert/réception + synchronisation stock
--         casses & reconditionnement
-- ============================================================================

alter table public.transfer_items
  add column if not exists unit_price numeric(14,2) not null default 0,
  add column if not exists unit_cost  numeric(14,2) not null default 0;

create or replace function public.create_transfer(p_transfer jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_company uuid;
  v_id uuid;
  v_item jsonb;
  v_from uuid;
  v_pid uuid;
  v_qty integer;
  v_price numeric(14,2);
  v_cost numeric(14,2);
begin
  select company_id into v_company from public.profiles where id = auth.uid();
  if v_company is null then raise exception 'Aucune entreprise associée à ce compte'; end if;
  v_from := (p_transfer->>'from_store_id')::uuid;

  insert into public.transfers (company_id, reference, from_store_id, to_store_id,
                                status, initiated_by, notes, date)
  values (
    v_company,
    coalesce(p_transfer->>'reference', ''),
    v_from,
    (p_transfer->>'to_store_id')::uuid,
    'in_transit',
    coalesce(p_transfer->>'initiated_by', ''),
    coalesce(p_transfer->>'notes', ''),
    coalesce((p_transfer->>'date')::timestamptz, now())
  )
  returning id into v_id;

  for v_item in select * from jsonb_array_elements(coalesce(p_transfer->'items', '[]'::jsonb))
  loop
    v_pid := nullif(v_item->>'product_id', '')::uuid;
    v_qty := coalesce((v_item->>'quantity')::integer, 0);
    v_price := coalesce((v_item->>'unit_price')::numeric, 0);
    v_cost  := coalesce((v_item->>'unit_cost')::numeric, 0);

    if v_pid is not null and (v_price = 0 or v_cost = 0) then
      select coalesce(nullif(v_price, 0), price, 0),
             coalesce(nullif(v_cost, 0), cost, 0)
        into v_price, v_cost
        from public.products
       where id = v_pid;
    end if;

    insert into public.transfer_items (transfer_id, product_id, name, quantity, unit_price, unit_cost)
    values (v_id, v_pid, coalesce(v_item->>'name', ''), v_qty, coalesce(v_price, 0), coalesce(v_cost, 0));

    if v_pid is not null then
      update public.products
         set stock = greatest(0, stock - v_qty),
             physical_stock = greatest(0, physical_stock - v_qty),
             updated_at = now()
       where id = v_pid and store_id = v_from;
    end if;
  end loop;

  return v_id;
end;
$$;

create or replace function public.receive_transfer(p_transfer_id uuid, p_received_by text)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_to uuid;
  v_status text;
  v_item record;
  v_target uuid;
begin
  select to_store_id, status into v_to, v_status
    from public.transfers where id = p_transfer_id;
  if v_to is null then raise exception 'Transfert introuvable'; end if;
  if v_status = 'completed' then return; end if;

  for v_item in
    select ti.product_id, ti.name, ti.quantity
      from public.transfer_items ti where ti.transfer_id = p_transfer_id
  loop
    select id into v_target
      from public.products
     where store_id = v_to
       and lower(trim(name)) = lower(trim(v_item.name))
     limit 1;

    if v_target is null and v_item.product_id is not null then
      insert into public.products (company_id, store_id, name, designation, category,
                                   price, cost, stock, physical_stock, min_stock, supplier, is_non_inventory)
      select company_id, v_to, name, designation, category,
             price, cost, v_item.quantity, v_item.quantity, min_stock, supplier, is_non_inventory
        from public.products where id = v_item.product_id
      returning id into v_target;
    elsif v_target is not null then
      update public.products
         set stock = stock + v_item.quantity,
             physical_stock = physical_stock + v_item.quantity,
             updated_at = now()
       where id = v_target;
    end if;
  end loop;

  update public.transfers
     set status = 'completed', received_by = coalesce(p_received_by, ''), received_date = now()
   where id = p_transfer_id;
end;
$$;

