-- ===========================================================================
--  0020 — Un lien d'entreprise que le superadmin peut changer
--
--  Le lien de connexion d'une entreprise (stock-expart.com/<lien>) était son
--  `slug`. Or ce même slug compose l'adresse interne de chaque employé,
--  « pseudo@slug.local » (voir 0009), sous laquelle Supabase Auth range son
--  mot de passe : changer le slug aurait laissé dehors tous les employés de
--  l'entreprise.
--
--  Les deux rôles sont donc séparés :
--    · `slug` reste l'identifiant de connexion interne, figé à la création ;
--    · `link` devient l'adresse publique, que seul le superadmin peut changer.
--
--  Un ancien lien reste attaché à son entreprise et mène au nouveau : les
--  favoris et les applications installées sur les postes continuent de
--  fonctionner, et aucune autre entreprise ne peut le reprendre pour se faire
--  passer pour la première auprès de ses employés.
--
--  À exécuter dans le SQL Editor, en une fois. Réexécutable.
-- ===========================================================================

/* ── Colonne `link` ───────────────────────────────────────────────────────── */

alter table public.companies add column if not exists link text;

-- Chaque entreprise garde l'adresse qu'elle a aujourd'hui.
update public.companies set link = lower(slug) where link is null;

alter table public.companies alter column link set not null;

create unique index if not exists companies_link_key on public.companies (link);

comment on column public.companies.link is
  'Adresse publique de connexion (/lien). Modifiable par le superadmin ; les anciennes restent dans company_link_history.';
comment on column public.companies.slug is
  'Identifiant de connexion interne : compose l''adresse « pseudo@slug.local » des employés. Ne change jamais.';

/* ── Anciens liens ────────────────────────────────────────────────────────── */

create table if not exists public.company_link_history (
  link        text primary key,
  company_id  uuid not null references public.companies(id) on delete cascade,
  retired_at  timestamptz not null default now()
);

create index if not exists company_link_history_company_idx
  on public.company_link_history (company_id);

comment on table public.company_link_history is
  'Liens abandonnés par une entreprise : ils redirigent vers son lien actuel et restent réservés.';

-- Lecture pour le superadmin ; l'écriture ne passe que par le déclencheur
-- ci-dessous, et la page de connexion par company_by_slug.
alter table public.company_link_history enable row level security;

drop policy if exists company_link_history_superadmin_read on public.company_link_history;
create policy company_link_history_superadmin_read on public.company_link_history
  for select using (public.is_superadmin());

/* ── Garde-fous ───────────────────────────────────────────────────────────── */

-- Tout passe par ici, quelle que soit la voie d'écriture (écran, Edge
-- Function, appel direct à l'API) : la règle tient même si l'interface
-- l'oublie.
create or replace function public.companies_guard_link()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Adresses que l'application sert elle-même : une entreprise qui les
  -- prendrait n'aurait jamais de page de connexion.
  reserved constant text[] := array[
    'login', 'setup', 'reset-password', 'mentions-legales', 'confidentialite', 'conditions'
  ];
begin
  -- L'identifiant interne est inscrit dans le compte de chaque employé.
  if tg_op = 'UPDATE' and new.slug is distinct from old.slug then
    raise exception 'L''identifiant interne d''une entreprise ne peut pas changer : il compose les identifiants de connexion de ses employés. Changez plutôt son lien.'
      using errcode = 'check_violation';
  end if;

  if tg_op = 'INSERT' then
    -- À la création, le lien est le slug : rien ne change pour l'assistant
    -- ni pour l'Edge Function create-company.
    new.link := coalesce(nullif(trim(new.link), ''), new.slug);
  elsif new.link is not distinct from old.link then
    return new;
  end if;

  new.link := lower(trim(new.link));

  if tg_op = 'UPDATE' and new.link = old.link then
    return new;
  end if;

  -- Sans session (SQL Editor, clé de service), c'est l'exploitant qui agit.
  if tg_op = 'UPDATE' and not (public.is_superadmin() or auth.uid() is null) then
    raise exception 'Seul le superadmin peut changer le lien d''une entreprise.'
      using errcode = 'insufficient_privilege';
  end if;

  if new.link !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(new.link) > 40 then
    raise exception 'Lien invalide : lettres minuscules, chiffres et tirets uniquement, 40 caractères au plus.'
      using errcode = 'check_violation';
  end if;

  if new.link = any(reserved) then
    raise exception 'Le lien « % » est réservé par l''application.', new.link
      using errcode = 'check_violation';
  end if;

  if exists (select 1 from public.companies c where c.link = new.link and c.id <> new.id) then
    raise exception 'Le lien « % » est déjà utilisé par une autre entreprise.', new.link
      using errcode = 'unique_violation';
  end if;

  if exists (select 1 from public.company_link_history h
             where h.link = new.link and h.company_id <> new.id) then
    raise exception 'Le lien « % » a appartenu à une autre entreprise et lui reste réservé.', new.link
      using errcode = 'unique_violation';
  end if;

  if tg_op = 'UPDATE' then
    insert into public.company_link_history (link, company_id)
    values (old.link, old.id)
    on conflict (link) do nothing;

    -- Revenir à un ancien lien le reprend dans l'historique.
    delete from public.company_link_history
    where link = new.link and company_id = new.id;
  end if;

  return new;
end;
$$;

drop trigger if exists companies_guard_link on public.companies;
create trigger companies_guard_link
  before insert or update on public.companies
  for each row execute function public.companies_guard_link();

/* ── Résolution publique du lien ──────────────────────────────────────────── */

-- Le type de retour change (colonne `link` en plus) : PostgreSQL impose de
-- supprimer la fonction avant de la recréer.
drop function if exists public.company_by_slug(text);

-- Renvoie `slug` pour composer l'adresse interne de l'employé, et `link` pour
-- que la page de connexion redirige un ancien lien vers l'actuel.
create function public.company_by_slug(p_slug text)
returns table (id uuid, name text, slug text, link text)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.name, c.slug, c.link
  from public.companies c
  where c.status = 'active'
    and (
      c.link = lower(trim(p_slug))
      or c.id in (select h.company_id from public.company_link_history h
                  where h.link = lower(trim(p_slug)))
    )
  limit 1
$$;

revoke all on function public.company_by_slug(text) from public;
grant execute on function public.company_by_slug(text) to anon, authenticated;

comment on function public.company_by_slug(text) is
  'Entreprise active derrière un lien, actuel ou ancien, pour la page de connexion. Aucune donnée métier.';
