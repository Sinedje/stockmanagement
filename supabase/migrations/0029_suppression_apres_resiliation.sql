-- ===========================================================================
--  0029 — Suppression automatique des données après résiliation
-- ===========================================================================
-- Les pages légales promettent (CGU art. 8, politique de confidentialité) :
--   - les données d'une entreprise sont supprimées 30 jours après sa
--     résiliation, délai pendant lequel elle peut les exporter ;
--   - son journal d'audit est conservé un an après la résiliation.
--
-- La résiliation, c'est billing_status = 'cancelled' (« Résilié » dans la
-- console du superadmin). Cette migration date la résiliation, et confie les
-- deux suppressions à une tâche quotidienne (pg_cron) :
--   public.purge_expired_data(), chaque nuit à 02:30 UTC (03:30 à Yaoundé).
--
-- Repasser l'entreprise à un autre statut avant les 30 jours annule tout.
--
-- À exécuter dans le SQL Editor (rôle postgres). Ré-exécutable sans effet de
-- bord. AVANT de l'appliquer, vérifier quelles entreprises sont déjà
-- « Résilié » : leur délai de 30 jours commence à l'application (section 4).

-- ── 1. Date de résiliation ──────────────────────────────────────────────────
alter table public.companies
  add column if not exists cancelled_at timestamptz;

comment on column public.companies.cancelled_at is
  'Passage en « Résilié ». Les données sont supprimées 30 jours après (purge_expired_data).';

-- Posée par la base au passage en « Résilié », effacée quand l'entreprise en
-- sort. Le navigateur ne peut pas la choisir ; le SQL Editor peut la corriger.
-- Le nom du déclencheur le fait passer après companies_guard_privileged
-- (ordre alphabétique) : un non-superadmin a déjà vu son billing_status
-- rétabli quand celui-ci s'exécute.
create or replace function public.companies_stamp_cancelled()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_from_api boolean := current_user in ('anon', 'authenticated');
begin
  if new.billing_status is distinct from 'cancelled' then
    new.cancelled_at := null;
  elsif tg_op = 'UPDATE' and old.billing_status = 'cancelled' then
    -- Toujours résiliée : la date d'origine ne bouge pas.
    if v_from_api or new.cancelled_at is null then
      new.cancelled_at := coalesce(old.cancelled_at, now());
    end if;
  else
    -- Elle vient d'être résiliée.
    if v_from_api or new.cancelled_at is null then
      new.cancelled_at := now();
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists companies_stamp_cancelled on public.companies;
create trigger companies_stamp_cancelled
  before insert or update on public.companies
  for each row execute function public.companies_stamp_cancelled();

-- ── 2. Ce qui survit à la suppression d'une entreprise ──────────────────────
-- Ses lignes d'audit restent (company_id passe à NULL), avec désormais une
-- échéance : un an après la résiliation, ou un an après la suppression si
-- l'entreprise est supprimée à la main sans avoir été résiliée.
alter table public.audit_log
  add column if not exists purge_after timestamptz;

create index if not exists audit_log_purge_idx
  on public.audit_log (purge_after) where purge_after is not null;

-- Ses comptes de connexion : le profil part en cascade, pas le compte
-- auth.users. Ils sont mis en file et effacés par la tâche quotidienne.
create table if not exists public.purge_auth_queue (
  user_id   uuid primary key,
  queued_at timestamptz not null default now()
);
alter table public.purge_auth_queue enable row level security;
-- Aucune politique : la file n'est pas visible depuis l'API.

-- Vaut pour les deux chemins : la tâche quotidienne et le bouton
-- « Supprimer définitivement » de la console.
create or replace function public.companies_before_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.audit_log
     set purge_after = coalesce(old.cancelled_at, now()) + interval '1 year'
   where company_id = old.id
     and purge_after is null;

  insert into public.purge_auth_queue (user_id)
  select p.id
    from public.profiles p
   where p.company_id = old.id
     and p.role <> 'superadmin'
  on conflict (user_id) do nothing;

  return old;
end;
$$;

drop trigger if exists companies_before_delete on public.companies;
create trigger companies_before_delete
  before delete on public.companies
  for each row execute function public.companies_before_delete();

-- ── 3. La purge quotidienne ─────────────────────────────────────────────────
create or replace function public.purge_expired_data()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company   record;
  v_companies int := 0;
  v_accounts  int := 0;
  v_audit     int := 0;
begin
  -- a. Entreprises résiliées depuis 30 jours ou plus : tout part en cascade
  --    (magasins, produits, ventes, clients, profils…). Une ligne d'audit
  --    garde la trace de la suppression, avec la même échéance d'un an.
  for v_company in
    select id, name, slug, cancelled_at
      from public.companies
     where billing_status = 'cancelled'
       and cancelled_at is not null
       and cancelled_at <= now() - interval '30 days'
  loop
    insert into public.audit_log
      (actor_name, actor_role, company_name, action, target, details, purge_after)
    values
      ('Suppression automatique', 'system', v_company.name, 'company.purged', v_company.name,
       jsonb_build_object('slug', v_company.slug, 'cancelled_at', v_company.cancelled_at),
       v_company.cancelled_at + interval '1 year');

    delete from public.companies where id = v_company.id;
    v_companies := v_companies + 1;
  end loop;

  -- b. Comptes de connexion des entreprises supprimées. Un compte qui a
  --    encore un profil appartient toujours à quelqu'un : on n'y touche pas.
  delete from auth.users u
   using public.purge_auth_queue q
   where u.id = q.user_id
     and not exists (select 1 from public.profiles p where p.id = u.id);
  get diagnostics v_accounts = row_count;

  delete from public.purge_auth_queue;

  -- c. Lignes d'audit arrivées à échéance.
  delete from public.audit_log
   where purge_after is not null
     and purge_after <= now();
  get diagnostics v_audit = row_count;

  return jsonb_build_object(
    'companies', v_companies, 'accounts', v_accounts, 'audit_rows', v_audit);
end;
$$;

revoke all on function public.purge_expired_data() from public, anon, authenticated;

-- ── 4. Entreprises déjà « Résilié » ─────────────────────────────────────────
-- Leur délai de 30 jours commence aujourd'hui.
update public.companies
   set cancelled_at = now()
 where billing_status = 'cancelled'
   and cancelled_at is null;

-- ── 5. Planification ────────────────────────────────────────────────────────
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;

-- Même nom : une ré-exécution remplace la tâche au lieu d'en créer une autre.
select cron.schedule(
  'purge-resiliations',
  '30 2 * * *',
  $$select public.purge_expired_data()$$
);
