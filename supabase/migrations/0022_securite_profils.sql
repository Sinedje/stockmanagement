-- ===========================================================================
--  0022 — Verrouiller les rôles : personne ne s'attribue de droits lui-même
--
--  Trois failles permettaient de devenir superadmin, ou CEO d'une autre
--  entreprise, en appelant directement l'API avec la clé publique :
--
--  1. `profiles_self_touch_login` (0007) laissait chacun modifier TOUTE sa
--     ligne de profil, et pas seulement `last_login_at` : un caissier pouvait
--     y écrire `role = 'superadmin'`, ou `role = 'ceo'` avec l'entreprise de
--     son choix.
--  2. `profiles_bootstrap_first_superadmin` (0004) vérifiait l'absence de
--     superadmin avec les droits de l'appelant, qui ne voit justement pas la
--     ligne du superadmin : la porte ne se refermait jamais. N'importe quel
--     inscrit pouvait se créer un profil superadmin.
--  3. `profiles_manager_staff_update` (0019) n'interdisait que le rôle
--     superadmin : un gérant pouvait se nommer CEO, ou nommer un caissier CEO.
--
--  S'y ajoutent deux défauts de `admin_update_staff_profile` : une comparaison
--  d'entreprise qui laissait passer le compte superadmin (company_id NULL), et
--  rien n'empêchait un compte de changer son propre rôle ou statut.
--
--  Le choix ici : garder les écritures légitimes sur son propre profil (nom,
--  identifiant, langue, dernière connexion) et interdire, au niveau de la
--  base, les colonnes qui donnent des droits. Un déclencheur plutôt qu'une
--  politique : une politique RLS ne voit pas l'ancienne valeur d'une colonne,
--  elle ne peut donc pas distinguer « inchangé » de « modifié ».
--
--  Indépendante des ventes : ne touche ni aux dépôts ni au stock, et
--  s'applique quelle que soit la version de l'application en ligne. (Le
--  passage à 0016 côté navigateur se déploie à part, voir 0016.)
--
--  À exécuter dans le SQL Editor, en une fois. Réexécutable.
-- ===========================================================================

-- ── 1. Colonnes qui donnent des droits ──────────────────────────────────────
create or replace function public.profiles_guard_privileged()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Seule l'API directe (PostgREST, rôles anon / authenticated) est filtrée.
  -- Les fonctions SECURITY DEFINER s'exécutent sous leur propriétaire et les
  -- Edge Functions sous service_role : elles font leurs propres contrôles.
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if public.is_superadmin() then
    return new;
  end if;

  if new.company_id is distinct from old.company_id then
    raise exception 'Un compte ne peut pas changer d''entreprise'
      using errcode = '42501';
  end if;

  if old.id = auth.uid() then
    if new.role is distinct from old.role
       or new.is_active is distinct from old.is_active then
      raise exception 'Un compte ne peut pas modifier son propre rôle ni son statut'
        using errcode = '42501';
    end if;

    -- Le magasin assigné décide du stock que l'on vend : seul le CEO peut
    -- changer le sien.
    if new.store_id is distinct from old.store_id
       and not public.has_role(array['ceo']::app_role[]) then
      raise exception 'Seule la direction peut changer le magasin d''un compte'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists profiles_guard_privileged on public.profiles;
create trigger profiles_guard_privileged
  before update on public.profiles
  for each row execute function public.profiles_guard_privileged();

-- ── 2. Amorçage : la porte se referme vraiment ──────────────────────────────
-- needs_bootstrap() est SECURITY DEFINER : elle voit la ligne du superadmin,
-- que l'appelant, lui, ne voit pas.
drop policy if exists profiles_bootstrap_first_superadmin on public.profiles;
create policy profiles_bootstrap_first_superadmin on public.profiles
  for insert
  to authenticated
  with check (
    role = 'superadmin'
    and company_id is null
    and id = auth.uid()
    and public.needs_bootstrap()
  );

-- ── 3. Un gérant ne nomme personne CEO ──────────────────────────────────────
drop policy if exists profiles_manager_staff_update on public.profiles;
create policy profiles_manager_staff_update on public.profiles
  for update
  using (
    company_id = public.current_company_id()
    and public.has_role(array['ceo', 'manager']::app_role[])
    and role in ('cashier', 'storekeeper', 'accountant', 'manager')
  )
  with check (
    company_id = public.current_company_id()
    and public.has_role(array['ceo', 'manager']::app_role[])
    and role in ('cashier', 'storekeeper', 'accountant', 'manager')
  );

-- ── 4. admin_update_staff_profile ───────────────────────────────────────────
-- Les messages d'erreur reprennent les tournures que le client reconnaît
-- (« n'appartient pas », « ne peut pas modifier ») pour les afficher tels quels.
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

  if v_caller.role not in ('superadmin', 'ceo', 'manager') then
    raise exception 'Seuls le Directeur Général et le Gérant peuvent modifier le personnel';
  end if;

  select * into v_target from public.profiles where id = p_profile_id;
  if v_target.id is null then
    raise exception 'Profil du personnel introuvable';
  end if;

  -- `is distinct from` : avec `<>`, un company_id NULL (le superadmin) rendait
  -- la comparaison NULL et laissait passer.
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
