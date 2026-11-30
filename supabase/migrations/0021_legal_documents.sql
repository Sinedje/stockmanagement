-- ===========================================================================
--  0021 — Documents légaux modifiables par le superadmin
--
--  Mentions légales, politique de confidentialité et conditions d'utilisation
--  étaient écrites dans le code : la moindre correction (une adresse, une
--  durée de conservation) demandait un développeur et un déploiement.
--
--  Le texte vit désormais ici, en Markdown, une ligne par document. Tant
--  qu'une ligne n'existe pas, l'application affiche le texte d'origine livré
--  avec le code ; supprimer la ligne y ramène.
--
--  À exécuter dans le SQL Editor, en une fois. Réexécutable.
-- ===========================================================================

create table if not exists public.legal_documents (
  slug        text primary key
              check (slug in ('mentions-legales', 'confidentialite', 'conditions')),
  body        text not null check (length(body) between 1 and 100000),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id) on delete set null
);

comment on table public.legal_documents is
  'Texte (Markdown) des pages légales publiques. Absent = texte d''origine livré avec l''application.';

alter table public.legal_documents enable row level security;

-- Les pages légales se lisent sans être connecté : avant d'ouvrir un compte,
-- et après l'avoir quitté.
drop policy if exists legal_documents_public_read on public.legal_documents;
create policy legal_documents_public_read on public.legal_documents
  for select to anon, authenticated using (true);

drop policy if exists legal_documents_superadmin_write on public.legal_documents;
create policy legal_documents_superadmin_write on public.legal_documents
  for all to authenticated
  using (public.is_superadmin()) with check (public.is_superadmin());

-- L'auteur et la date viennent de la base, pas du navigateur : ils datent la
-- version que les clients ont acceptée.
create or replace function public.legal_documents_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

drop trigger if exists legal_documents_stamp on public.legal_documents;
create trigger legal_documents_stamp
  before insert or update on public.legal_documents
  for each row execute function public.legal_documents_stamp();
