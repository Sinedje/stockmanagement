-- ============================================================================
--  0017 — Numérotation séquentielle globale des factures de remboursement
--
--  Garantit que les références de remboursement (`REM-0001`, `REM-0002`, ...)
--  se suivent strictement au niveau de l'entreprise, même lorsque plusieurs
--  caissiers ou magasins effectuent des remboursements en parallèle.
-- ============================================================================

create table if not exists public.document_sequences (
  company_id uuid not null references public.companies(id) on delete cascade,
  doc_type   text not null,
  last_value integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (company_id, doc_type)
);

alter table public.document_sequences enable row level security;

drop policy if exists document_sequences_tenant on public.document_sequences;
create policy document_sequences_tenant on public.document_sequences
  for all
  using (company_id = public.current_company_id())
  with check (company_id = public.current_company_id());

drop policy if exists document_sequences_superadmin_read on public.document_sequences;
create policy document_sequences_superadmin_read on public.document_sequences
  for select using (public.is_superadmin());

create or replace function public.create_customer_refund(
  p_customer_id uuid,
  p_amount      numeric,
  p_store_id    uuid default null,
  p_cashier     text default '',
  p_reference   text default null
)
returns public.customer_transactions
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_company uuid;
  v_balance numeric(14,2);
  v_amount  numeric(14,2);
  v_seq     integer;
  v_ref     text;
  v_row     public.customer_transactions;
begin
  select company_id into v_company from public.profiles where id = auth.uid();
  if v_company is null then
    raise exception 'Aucune entreprise associée à ce compte';
  end if;

  v_amount := round(abs(coalesce(p_amount, 0)), 2);
  if v_amount <= 0 then
    raise exception 'Le montant du remboursement doit être supérieur à 0';
  end if;

  select balance
    into v_balance
    from public.customers
   where id = p_customer_id
     and company_id = v_company
     for update;

  if not found then
    raise exception 'Client introuvable';
  end if;

  if coalesce(v_balance, 0) < v_amount then
    raise exception 'Solde insuffisant pour ce remboursement (disponible : % FCFA)', coalesce(v_balance, 0);
  end if;

  v_ref := nullif(trim(coalesce(p_reference, '')), '');

  if v_ref is null then
    loop
      insert into public.document_sequences (company_id, doc_type, last_value, updated_at)
      values (v_company, 'refund', 1, now())
      on conflict (company_id, doc_type)
      do update set
        last_value = public.document_sequences.last_value + 1,
        updated_at = now()
      returning last_value into v_seq;

      v_ref := 'REM-' || lpad(v_seq::text, 4, '0');

      exit when not exists (
        select 1
          from public.customer_transactions
         where company_id = v_company
           and type = 'refund'
           and upper(reference) = upper(v_ref)
      );
    end loop;
  end if;

  update public.customers
     set balance = greatest(0, coalesce(balance, 0) - v_amount),
         updated_at = now()
   where id = p_customer_id
     and company_id = v_company;

  insert into public.customer_transactions (
    company_id, customer_id, store_id, cashier, type, amount, method, reference
  )
  values (
    v_company,
    p_customer_id,
    p_store_id,
    coalesce(p_cashier, ''),
    'refund',
    -v_amount,
    'Espèces',
    v_ref
  )
  returning * into v_row;

  return v_row;
end;
$$;

comment on function public.create_customer_refund(uuid, numeric, uuid, text, text) is
  'Enregistre un remboursement client avec numérotation séquentielle globale (REM-0001, REM-0002, ...) partagée entre toutes les caisses.';

