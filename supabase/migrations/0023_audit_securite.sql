-- ===========================================================================
--  0023 — Audit de sécurité du 2026-12-02
--
--  Quatre ouvertures restaient exploitables par un appel direct à l'API, avec
--  la clé publique et la session d'un employé :
--
--  1. Un compte désactivé, ou une entreprise suspendue, gardait tout son accès.
--     `is_active` et `status` n'étaient vérifiés que par l'écran de connexion :
--     un ancien employé dont la session restait ouverte (jeton de
--     rafraîchissement) continuait de lire et d'écrire ventes, clients, caisse.
--  2. Le CEO d'une entreprise cliente pouvait modifier, sur la fiche de SON
--     entreprise, les colonnes qui appartiennent à l'exploitant : statut
--     (se réactiver), formule, facturation, quotas de magasins et
--     d'utilisateurs, modules activés, notes internes.
--  3. Le journal d'audit acceptait une ligne pour N'IMPORTE QUELLE entreprise,
--     avec un nom et un rôle d'auteur choisis librement : n'importe quel
--     inscrit pouvait salir ou falsifier le journal d'une autre entreprise.
--  4. Tout employé (caissier compris) pouvait SUPPRIMER ventes, règlements,
--     clôtures de caisse, bons d'entrée, transferts, inventaires et clients.
--     L'application n'efface jamais ces lignes (elle annule) : seul un
--     fraudeur avait l'usage de ce droit, pour effacer ses traces.
--
--  Indépendante de 0016 et des ventes : s'applique quelle que soit la version
--  de l'application en ligne.
--
--  À exécuter dans le SQL Editor, en une fois. Réexécutable.
-- ===========================================================================

begin;

-- ── 1. Comptes désactivés et entreprises suspendues ─────────────────────────
-- Toutes les politiques métier reposent sur current_company_id() : si elle
-- renvoie NULL, plus aucune ligne n'est lisible ni modifiable. C'est donc ici
-- que l'on coupe l'accès, en un seul endroit.
create or replace function public.current_company_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select p.company_id
  from public.profiles p
  join public.companies c on c.id = p.company_id
  where p.id = auth.uid()
    and p.is_active
    and c.status = 'active'
$$;

-- Entreprise de rattachement, sans condition : sert uniquement à ce qu'un
-- membre d'une entreprise suspendue puisse lire la fiche de celle-ci, et que
-- l'application lui affiche « entreprise suspendue » plutôt qu'un écran vide.
create or replace function public.own_company_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select company_id from public.profiles where id = auth.uid()
$$;

create or replace function public.is_superadmin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'superadmin' and is_active
  )
$$;

create or replace function public.has_role(roles app_role[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = any(roles) and is_active
  )
$$;

drop policy if exists companies_member_read on public.companies;
create policy companies_member_read on public.companies
  for select using (id = public.own_company_id());

-- admin_update_staff_profile (0022) est SECURITY DEFINER : la RLS ne
-- s'applique pas à elle, elle doit faire le contrôle elle-même. Ajouts par
-- rapport à 0022 : « Appelant toujours habilité », et le magasin assigné doit
-- appartenir à l'entreprise du membre.
create or replace function public.admin_update_staff_profile(
  p_profile_id uuid,
  p_name       text default null,
  p_role       text default null,
  p_store_id   uuid default null,
  p_clear_store boolean default false,
  p_is_active  boolean default null
)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller    public.profiles;
  v_target    public.profiles;
  v_updated   public.profiles;
  v_new_role  app_role;
  v_new_store uuid;
begin
  select * into v_caller from public.profiles where id = auth.uid();
  if v_caller.id is null then
    raise exception 'Session invalide';
  end if;

  -- Appelant toujours habilité : compte actif, entreprise non suspendue.
  if not v_caller.is_active then
    raise exception 'Compte désactivé' using errcode = '42501';
  end if;
  if v_caller.role <> 'superadmin' and public.current_company_id() is null then
    raise exception 'Entreprise suspendue' using errcode = '42501';
  end if;

  if v_caller.role not in ('superadmin', 'ceo', 'manager') then
    raise exception 'Seuls le Directeur Général et le Gérant peuvent modifier le personnel';
  end if;

  select * into v_target from public.profiles where id = p_profile_id;
  if v_target.id is null then
    raise exception 'Profil du personnel introuvable';
  end if;

  if v_caller.role <> 'superadmin'
     and v_target.company_id is distinct from v_caller.company_id then
    raise exception 'Ce membre n''appartient pas à votre entreprise';
  end if;

  v_new_role := case when p_role is not null and p_role <> '' then p_role::app_role
                     else v_target.role end;
  v_new_store := case when p_clear_store then null
                      when p_store_id is not null then p_store_id
                      else v_target.store_id end;

  if v_new_role = 'superadmin' and v_caller.role <> 'superadmin' then
    raise exception 'Rôle non autorisé';
  end if;

  if v_caller.role = 'manager' and (v_target.role = 'ceo' or v_new_role = 'ceo') then
    raise exception 'Un gérant ne peut pas modifier un compte de direction (CEO)';
  end if;

  -- Le magasin assigné doit appartenir à l'entreprise du membre.
  if v_new_store is not null and v_new_store is distinct from v_target.store_id
     and not exists (select 1 from public.stores s
                     where s.id = v_new_store and s.company_id = v_target.company_id) then
    raise exception 'Ce magasin n''appartient pas à votre entreprise';
  end if;

  if v_caller.role <> 'superadmin' and v_target.id = v_caller.id then
    if v_new_role is distinct from v_target.role
       or (p_is_active is not null and p_is_active is distinct from v_target.is_active) then
      raise exception 'Un compte ne peut pas modifier son propre rôle ni son statut';
    end if;
    if v_new_store is distinct from v_target.store_id and v_caller.role <> 'ceo' then
      raise exception 'Un gérant ne peut pas modifier son propre magasin';
    end if;
  end if;

  update public.profiles
     set name = coalesce(nullif(trim(p_name), ''), name),
         role = v_new_role,
         store_id = v_new_store,
         is_active = coalesce(p_is_active, is_active),
         updated_at = now()
   where id = p_profile_id
   returning * into v_updated;

  return v_updated;
end;
$$;

grant execute on function public.admin_update_staff_profile(uuid, text, text, uuid, boolean, boolean) to authenticated;

-- ── 2. Colonnes de la fiche entreprise réservées à l'exploitant ─────────────
-- L'écran « Paramètres » du CEO renvoie la fiche entière, valeurs inchangées
-- comprises : on rétablit donc silencieusement les colonnes protégées plutôt
-- que de refuser, pour ne pas casser son enregistrement.
create or replace function public.companies_guard_privileged()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Clé de service, Edge Functions, SQL Editor : pas de filtrage ici.
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if public.is_superadmin() then
    return new;
  end if;

  new.status         := old.status;
  new.plan           := old.plan;
  new.billing_status := old.billing_status;
  new.renewal_date   := old.renewal_date;
  new.monthly_amount := old.monthly_amount;
  new.max_stores     := old.max_stores;
  new.max_users      := old.max_users;
  new.features       := old.features;
  new.notes          := old.notes;
  new.created_at     := old.created_at;
  return new;
end;
$$;

drop trigger if exists companies_guard_privileged on public.companies;
create trigger companies_guard_privileged
  before update on public.companies
  for each row execute function public.companies_guard_privileged();

-- ── 3. Journal d'audit : sa propre entreprise, sous sa propre identité ──────
drop policy if exists audit_log_insert on public.audit_log;
create policy audit_log_insert on public.audit_log
  for insert to authenticated
  with check (
    actor_id = auth.uid()
    and (public.is_superadmin() or company_id = public.current_company_id())
  );

-- Le nom, le rôle et la date viennent de la base, pas du navigateur.
create or replace function public.audit_log_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.profiles;
begin
  if auth.uid() is null then
    return new;   -- SQL Editor / clé de service : l'appelant renseigne lui-même
  end if;

  select * into v_actor from public.profiles where id = auth.uid();
  new.actor_id   := auth.uid();
  new.actor_name := coalesce(v_actor.name, '');
  new.actor_role := coalesce(v_actor.role::text, '');
  new.created_at := now();
  if new.company_id is not null then
    new.company_name := coalesce(
      (select c.name from public.companies c where c.id = new.company_id),
      new.company_name, '');
  end if;
  return new;
end;
$$;

drop trigger if exists audit_log_stamp on public.audit_log;
create trigger audit_log_stamp
  before insert on public.audit_log
  for each row execute function public.audit_log_stamp();

-- ── 4. Historique comptable : rien ne s'efface par l'API ────────────────────
-- Politique RESTRICTIVE : elle s'ajoute aux politiques existantes et l'emporte
-- sur elles. Les annulations passent par les fonctions dédiées (cancel_sale,
-- cancel_stock_entry…) qui changent un statut sans rien effacer.
-- Les suppressions en cascade (magasin, entreprise) ne sont pas concernées :
-- PostgreSQL les exécute hors RLS. Les dépenses, versements, produits,
-- catégories et magasins restent supprimables, comme aujourd'hui dans l'app.
do $$
declare
  t text;
  ledger text[] := array[
    'sales', 'sale_items', 'sale_payments', 'cash_reports',
    'stock_entries', 'stock_entry_items', 'transfers', 'transfer_items',
    'inventory_adjustments', 'breakages', 'repackagings',
    'customers', 'document_sequences'
  ];
begin
  foreach t in array ledger loop
    execute format('drop policy if exists %1$I_no_delete on public.%1$I', t);
    execute format(
      'create policy %1$I_no_delete on public.%1$I as restrictive for delete to anon, authenticated using (false)',
      t
    );
  end loop;
end;
$$;

commit;

-- Vérification (facultative) : doit renvoyer 13 lignes.
-- select tablename, policyname from pg_policies where policyname like '%_no_delete' order by 1;
