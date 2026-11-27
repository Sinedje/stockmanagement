-- ============================================================================
--  0019 — Mise à jour des profils du personnel (statut & magasin assigné)
--         pour les rôles dirigeant (ceo) et gérant (manager)
-- ============================================================================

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
    and role <> 'superadmin'
  );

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
  v_caller public.profiles;
  v_target public.profiles;
  v_updated public.profiles;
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

  if v_caller.role <> 'superadmin' and v_target.company_id <> v_caller.company_id then
    raise exception 'Ce membre n''appartient pas à votre entreprise';
  end if;

  if v_caller.role = 'manager' and (v_target.role = 'ceo' or coalesce(p_role, '') = 'ceo') then
    raise exception 'Un gérant ne peut pas modifier un compte de direction (CEO)';
  end if;

  if p_role is not null and p_role = 'superadmin' and v_caller.role <> 'superadmin' then
    raise exception 'Rôle non autorisé';
  end if;

  update public.profiles
     set name = coalesce(nullif(trim(p_name), ''), name),
         role = case when p_role is not null and p_role <> '' then p_role::app_role else role end,
         store_id = case
           when p_clear_store then null
           when p_store_id is not null then p_store_id
           else store_id
         end,
         is_active = coalesce(p_is_active, is_active),
         updated_at = now()
   where id = p_profile_id
   returning * into v_updated;

  return v_updated;
end;
$$;

grant execute on function public.admin_update_staff_profile(uuid, text, text, uuid, boolean, boolean) to authenticated;
