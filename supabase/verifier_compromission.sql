-- ===========================================================================
--  Recherche de traces d'intrusion — LECTURE SEULE
--
--  Le dépôt GitHub est public et a exposé : la clé service_role (désactivée
--  depuis, comme toutes les clés « legacy »), l'URI MongoDB de production, le
--  mot de passe du compte « admin » de feu-flamenco (final.mjs), et un script
--  qui fixait tous les mots de passe de l'entreprise 0ba12ceb… à une valeur
--  connue (scripts/reset_passwords.js). Avant 0022, n'importe quel inscrit
--  pouvait aussi se déclarer superadmin.
--
--  À exécuter dans le SQL Editor. Aucune requête ne modifie quoi que ce soit.
-- ===========================================================================

-- 1. Superadmins : il ne doit y avoir QUE le vôtre.
select p.id, p.name, u.email, u.created_at, u.last_sign_in_at
from public.profiles p join auth.users u on u.id = p.id
where p.role = 'superadmin';

-- 2. Comptes créés par l'inscription publique (aucun profil rattaché).
--    Inconnus = quelqu'un a utilisé l'inscription ouverte.
select u.id, u.email, u.created_at, u.email_confirmed_at, u.last_sign_in_at
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null
order by u.created_at desc;

-- 3. Comptes CEO : chacun doit être attendu.
select c.name as entreprise, p.name, p.username, u.email, u.created_at, u.last_sign_in_at
from public.profiles p
join auth.users u on u.id = p.id
left join public.companies c on c.id = p.company_id
where p.role = 'ceo'
order by c.name, u.created_at;

-- 4. Comptes de l'entreprise visée par reset_passwords.js : dernière
--    modification (updated_at bouge quand le mot de passe change) et dernière
--    connexion. Tant qu'un mot de passe n'a pas été changé depuis ce script,
--    considérez-le comme public.
select p.username, p.name, p.role, p.is_active, u.updated_at, u.last_sign_in_at
from public.profiles p join auth.users u on u.id = p.id
where p.company_id = '0ba12ceb-6107-40a8-bc2e-f008ce55b9d4'
order by u.last_sign_in_at desc nulls last;

-- 5. Connexions récentes, toutes entreprises : une heure ou un compte
--    inattendus méritent une question.
select u.email, u.last_sign_in_at, p.role, c.name as entreprise
from auth.users u
left join public.profiles p on p.id = u.id
left join public.companies c on c.id = p.company_id
where u.last_sign_in_at > now() - interval '30 days'
order by u.last_sign_in_at desc;

-- 6. Journal d'audit écrit par quelqu'un qui n'est pas superadmin, ou pour une
--    autre entreprise que la sienne (impossible après 0023).
select a.created_at, a.actor_name, a.actor_role, a.company_name, a.action, a.target,
       p.role as role_reel, p.company_id as entreprise_reelle
from public.audit_log a
left join public.profiles p on p.id = a.actor_id
where p.role is distinct from 'superadmin'
   or a.actor_role is distinct from p.role::text
order by a.created_at desc
limit 200;

-- 7. Politiques de stockage du seau product-images : qui peut déposer,
--    écraser ou supprimer une image ? (Rien dans le dépôt ne les définit.)
select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects';
