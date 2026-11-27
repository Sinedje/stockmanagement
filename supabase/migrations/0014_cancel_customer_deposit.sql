-- 0014_cancel_customer_deposit.sql
-- Ajout de l'annulation des factures de dépôt client sans suppression
-- Conserve la trace comptable dans customer_transactions tout en déduisant le solde client.

alter table public.customer_transactions
  add column if not exists status text not null default 'validated',
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by text;

create or replace function public.cancel_customer_deposit(p_txn_id uuid, p_cancelled_by text default '')
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_txn record;
  v_balance numeric;
begin
  select id, customer_id, type, amount, status
    into v_txn
    from public.customer_transactions
   where id = p_txn_id;

  if v_txn.id is null then
    raise exception 'Facture de dépôt introuvable';
  end if;

  if v_txn.type <> 'deposit' then
    raise exception 'Seules les factures de dépôt peuvent être annulées ici';
  end if;

  if v_txn.status = 'cancelled' then
    return;
  end if;

  select balance into v_balance from public.customers where id = v_txn.customer_id;
  if coalesce(v_balance, 0) < coalesce(v_txn.amount, 0) then
    raise exception 'Impossible d''annuler ce dépôt : une partie du montant a déjà été utilisée par le client (solde disponible : % FCFA)', coalesce(v_balance, 0);
  end if;

  update public.customers
     set balance = greatest(0, coalesce(balance, 0) - coalesce(v_txn.amount, 0)),
         updated_at = now()
   where id = v_txn.customer_id;

  update public.customer_transactions
     set status = 'cancelled',
         cancelled_at = now(),
         cancelled_by = coalesce(nullif(p_cancelled_by, ''), 'Utilisateur')
   where id = p_txn_id;
end;
$$;

comment on function public.cancel_customer_deposit(uuid, text) is
  'Annule une facture de dépôt client et déduit le montant du solde client sans supprimer la transaction.';
