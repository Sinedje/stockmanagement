-- 0024 — Sécurité : interdiction d'annuler une facture, un bon d'entrée ou un dépôt client
-- plus de 24 h après sa création. Contrôle appliqué côté base (triggers), donc valable
-- même si les fonctions RPC (cancel_sale, cancel_stock_entry, cancel_customer_deposit)
-- ou l'application sont contournées.

create or replace function public.enforce_cancel_window()
returns trigger
language plpgsql
as $$
declare
  v_hours constant integer := 24;
begin
  if NEW.status = 'cancelled'
     and coalesce(OLD.status, '') <> 'cancelled'
     and now() - OLD.created_at > make_interval(hours => v_hours) then
    raise exception 'Annulation impossible : le délai de % h après la création est dépassé. Utilisez un retour / avoir ou une écriture corrective.', v_hours
      using errcode = 'P0001';
  end if;
  return NEW;
end;
$$;

drop trigger if exists trg_sales_cancel_window on public.sales;
create trigger trg_sales_cancel_window
  before update of status on public.sales
  for each row execute function public.enforce_cancel_window();

drop trigger if exists trg_stock_entries_cancel_window on public.stock_entries;
create trigger trg_stock_entries_cancel_window
  before update of status on public.stock_entries
  for each row execute function public.enforce_cancel_window();

drop trigger if exists trg_customer_transactions_cancel_window on public.customer_transactions;
create trigger trg_customer_transactions_cancel_window
  before update of status on public.customer_transactions
  for each row execute function public.enforce_cancel_window();
