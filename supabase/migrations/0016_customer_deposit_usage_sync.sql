-- ============================================================================
--  0016 — Synchronisation automatique de l'état des dépôts clients
--
--  1. Lorsqu'une vente utilise le dépôt d'un client (`account_payment` ou
--     règlement avec `method = 'Compte Client'`), `create_sale` déduit
--     atomiquement le montant utilisé de `public.customers.balance`, incrémente
--     `total_spent`, et enregistre la trace dans `public.customer_transactions`
--     (`type = 'sale'`), ce qui déclenche la mise à jour temps réel sur tous
--     les dashboards (Caissier, Manager, Comptable, Admin, CEO).
--  2. Lorsqu'une vente est annulée (`cancel_sale`), tout montant qui avait été
--     prélevé sur le dépôt du client lui est automatiquement recrédité.
-- ============================================================================

create or replace function public.create_sale(p_sale jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_company      uuid;
  v_sale_id      uuid;
  v_customer_id  uuid;
  v_store_id     uuid;
  v_invoice_num  text;
  v_cashier      text;
  v_sale_date    timestamptz;
  v_total        numeric(14,2);
  v_deposit_used numeric(14,2) := 0;
  v_item         jsonb;
begin
  select company_id into v_company from public.profiles where id = auth.uid();
  if v_company is null then
    raise exception 'Aucune entreprise associée à ce compte';
  end if;

  v_store_id    := (p_sale->>'store_id')::uuid;
  v_customer_id := nullif(p_sale->>'customer_id', '')::uuid;
  v_invoice_num := coalesce(p_sale->>'invoice_number', '');
  v_cashier     := coalesce(p_sale->>'cashier', '');
  v_sale_date   := coalesce((p_sale->>'date')::timestamptz, now());
  v_total       := coalesce((p_sale->>'total')::numeric, 0);

  insert into public.sales (
    company_id, store_id, customer_id, invoice_number, date, total, items_total,
    payment_method, cashier, customer_name, customer_phone, amount_paid,
    amount_due, payment_status, delivery_status, status, type, original_invoice_number
  )
  values (
    v_company,
    v_store_id,
    v_customer_id,
    v_invoice_num,
    v_sale_date,
    v_total,
    coalesce((p_sale->>'items_total')::numeric, 0),
    coalesce(p_sale->>'payment_method', 'cash'),
    v_cashier,
    coalesce(p_sale->>'customer_name', ''),
    coalesce(p_sale->>'customer_phone', ''),
    coalesce((p_sale->>'amount_paid')::numeric, 0),
    coalesce((p_sale->>'amount_due')::numeric, 0),
    coalesce(p_sale->>'payment_status', 'fully_paid'),
    coalesce(p_sale->>'delivery_status', 'pending'),
    coalesce(p_sale->>'status', 'completed'),
    coalesce(p_sale->>'type', 'sale'),
    coalesce(p_sale->>'original_invoice_number', '')
  )
  returning id into v_sale_id;

  for v_item in select * from jsonb_array_elements(coalesce(p_sale->'items', '[]'::jsonb))
  loop
    insert into public.sale_items (sale_id, product_id, store_id, name, price, quantity)
    values (
      v_sale_id,
      nullif(v_item->>'product_id', '')::uuid,
      coalesce(nullif(v_item->>'store_id', '')::uuid, v_store_id),
      coalesce(v_item->>'name', ''),
      coalesce((v_item->>'price')::numeric, 0),
      coalesce((v_item->>'quantity')::integer, 0)
    );

    if nullif(v_item->>'product_id', '') is not null then
      update public.products
         set stock = stock - coalesce((v_item->>'quantity')::integer, 0),
             physical_stock = physical_stock - coalesce((v_item->>'quantity')::integer, 0),
             updated_at = now()
       where id = (v_item->>'product_id')::uuid
         and is_non_inventory = false;
    end if;
  end loop;

  for v_item in select * from jsonb_array_elements(coalesce(p_sale->'payments', '[]'::jsonb))
  loop
    insert into public.sale_payments (sale_id, date, amount, method, cashier, reference)
    values (
      v_sale_id,
      coalesce((v_item->>'date')::timestamptz, now()),
      coalesce((v_item->>'amount')::numeric, 0),
      coalesce(v_item->>'method', 'cash'),
      coalesce(v_item->>'cashier', ''),
      coalesce(v_item->>'reference', '')
    );

    if coalesce(v_item->>'method', '') = 'Compte Client' then
      v_deposit_used := v_deposit_used + coalesce((v_item->>'amount')::numeric, 0);
    end if;
  end loop;

  if v_deposit_used <= 0 and coalesce((p_sale->>'account_payment')::numeric, 0) > 0 then
    v_deposit_used := least(coalesce((p_sale->>'account_payment')::numeric, 0), v_total);
  elsif v_deposit_used <= 0 and coalesce(p_sale->>'payment_method', '') = 'Compte Client' then
    v_deposit_used := least(coalesce((p_sale->>'amount_paid')::numeric, v_total), v_total);
  end if;

  if v_customer_id is not null then
    if v_deposit_used > 0 then
      insert into public.customer_transactions (
        company_id, customer_id, store_id, type, amount, method, reference, cashier, date
      )
      values (
        v_company,
        v_customer_id,
        v_store_id,
        'sale',
        -abs(v_deposit_used),
        'Compte Client',
        case when v_invoice_num <> '' then v_invoice_num else 'VENTE-' || v_sale_id::text end,
        v_cashier,
        v_sale_date
      );
    end if;

    update public.customers
       set balance = greatest(0, balance - greatest(0, v_deposit_used)),
           total_spent = total_spent + greatest(0, v_total),
           updated_at = now()
     where id = v_customer_id;
  end if;

  return v_sale_id;
end;
$$;

create or replace function public.cancel_sale(p_sale_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_sale         record;
  v_deposit_used numeric(14,2) := 0;
begin
  select * into v_sale from public.sales where id = p_sale_id;
  if v_sale.id is null then raise exception 'Vente introuvable'; end if;
  if v_sale.status = 'cancelled' then return; end if;

  -- Restaurer uniquement le stock théorique + ce qui avait été physiquement livré
  update public.products p
     set stock = p.stock + si.quantity,
         physical_stock = p.physical_stock + coalesce(
           case when si.is_delivered then si.quantity else si.quantity_delivered end,
           0
         ),
         updated_at = now()
    from public.sale_items si
   where si.sale_id = p_sale_id
     and p.id = si.product_id
     and p.is_non_inventory = false;

  -- Si un dépôt client avait été utilisé sur cette facture, le recréditer
  if v_sale.customer_id is not null then
    select coalesce(sum(abs(amount)), 0)
      into v_deposit_used
      from public.customer_transactions
     where customer_id = v_sale.customer_id
       and reference = v_sale.invoice_number
       and type = 'sale';

    if v_deposit_used <= 0 then
      select coalesce(sum(amount), 0)
        into v_deposit_used
        from public.sale_payments
       where sale_id = p_sale_id
         and method = 'Compte Client';
    end if;

    delete from public.customer_transactions
     where customer_id = v_sale.customer_id
       and reference = v_sale.invoice_number
       and type = 'sale';

    update public.customers
       set balance = balance + greatest(0, v_deposit_used),
           total_spent = greatest(0, total_spent - greatest(0, v_sale.total)),
           updated_at = now()
     where id = v_sale.customer_id;
  end if;

  update public.sales set status = 'cancelled', updated_at = now() where id = p_sale_id;
end;
$$;

