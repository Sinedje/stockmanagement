/**
 * Texte d'origine des pages légales, livré avec l'application.
 *
 * Il s'affiche tant que le superadmin n'a pas enregistré sa propre version
 * (table `legal_documents`, migration 0021), et y revient quand il choisit
 * « Restaurer le texte d'origine ». Il sert aussi de secours si la base est
 * injoignable : une page légale ne doit jamais s'afficher vide.
 *
 * Syntaxe : voir Markdown.jsx.
 */

// Espace insécable avant « : » et « ; », comme le veut la typographie française.
const NB = ' ';

const MENTIONS = `## Éditeur du service

Le service **Stock Expert** est édité par **DIGIAMG**, agence de marketing numérique et de création${NB}:

- Dénomination : **DIGIAMG** (en cours d'immatriculation)
- Adresse : Odza, Yaoundé, Cameroun
- Responsable de la publication : Silvère Amougou
- Contact : [digiamg2412@gmail.com](mailto:digiamg2412@gmail.com) — [+237 621 166 263](tel:+237621166263)
- Site : [digiamg.netlify.app](https://digiamg.netlify.app)

## Hébergement

Le service repose sur deux hébergeurs${NB}:

- **Netlify, Inc.**, 101 2nd Street, San Francisco, CA 94105, États-Unis, pour l'application (pages et fichiers servis au navigateur)${NB};
- **Supabase Pte. Ltd.**, 65 Chulia Street #38-02/03, OCBC Centre, Singapour 049513, pour la base de données, les comptes et l'authentification. Son infrastructure s'appuie sur Amazon Web Services${NB}; région d'hébergement${NB}: *à compléter*.

## Propriété intellectuelle

Le code, l'interface et les éléments graphiques de Stock Expert sont la propriété de DIGIAMG. Les données saisies par une entreprise cliente — catalogue, ventes, clients, comptes utilisateurs — demeurent **la propriété de cette entreprise**. DIGIAMG n'en acquiert aucun droit d'exploitation.

## Signalement

Toute anomalie, contenu litigieux ou faille de sécurité peut être signalé à [digiamg2412@gmail.com](mailto:digiamg2412@gmail.com). Les signalements de sécurité sont traités en priorité. L'ANTIC est l'autorité de référence en matière de sécurité des systèmes d'information au Cameroun.
`;

const CONFIDENTIALITE = `> **À faire relire par un juriste camerounais.** Au Cameroun, la protection des données relève principalement de la loi n°2010/012 sur la cybersécurité et la cybercriminalité, sous l'autorité de l'ANTIC, et de la loi n°2010/021 sur le commerce électronique. Le pays ne dispose pas encore d'une loi générale unique sur les données personnelles comparable au RGPD${NB}: les obligations exactes doivent être confirmées localement. Ce document décrit fidèlement le fonctionnement technique du service, mais ne vaut pas analyse juridique.

## Deux niveaux de responsabilité

Stock Expert traite deux catégories de données, dont la responsabilité n'incombe pas aux mêmes personnes${NB}:

- **Les comptes utilisateurs** (nom, adresse e-mail, rôle, magasin de rattachement, date de dernière connexion). DIGIAMG, éditeur du service, en est responsable de traitement.
- **Les données saisies par l'entreprise cliente** — dont les noms et téléphones de ses propres clients. L'entreprise en reste responsable${NB}; DIGIAMG n'agit que comme **sous-traitant**, pour son compte et selon ses instructions.

## Données collectées

### Pour faire fonctionner le service

- Nom, adresse e-mail et identifiant de connexion
- Rôle et magasin de rattachement
- Date et heure de dernière connexion
- Traces des actions sensibles (journal d'audit)

### Saisies par l'entreprise

- Catalogue, stocks, mouvements et inventaires
- Ventes, factures, encaissements et bilans de caisse
- Clients de l'entreprise : nom, téléphone, solde de compte

Le service ne dépose **aucun cookie publicitaire** et n'utilise aucun traceur d'audience tiers. Seul le stockage local du navigateur est utilisé, pour maintenir la session ouverte et retenir des préférences d'affichage.

## Lieu d'hébergement

Les données sont stockées par **Supabase Pte. Ltd.** sur l'infrastructure d'Amazon Web Services, **hors du Cameroun** (région${NB}: *à compléter*). L'application elle-même est servie par Netlify, Inc. Le détail des hébergeurs figure dans les [mentions légales](/mentions-legales).

## Cloisonnement entre entreprises

Chaque enregistrement porte l'identifiant de l'entreprise à laquelle il appartient, et l'isolation est appliquée par la base de données elle-même (*Row Level Security*), non par le code de l'application. Une requête qui omettrait le filtre ne renvoie donc rien${NB}: une entreprise ne peut pas accéder aux données d'une autre, y compris en cas d'erreur de programmation.

## Accès de l'éditeur

L'administrateur de la plateforme peut consulter la liste des entreprises, leurs utilisateurs et leur activité, afin d'assurer le support. Chacune de ces interventions est inscrite dans un journal **en ajout seul**, consultable par l'entreprise concernée.

## Conservation

- Données d'une entreprise : conservées tant que le compte est actif, puis *à compléter* après sa résiliation
- Journal d'audit : *à compléter*, pour permettre l'examen d'un incident
- Sauvegardes : *à compléter*

## Vos droits

Le service reconnaît à toute personne un droit d'accès, de rectification, d'opposition et de suppression sur ses données, indépendamment de l'existence d'une obligation légale expresse au Cameroun. Un utilisateur s'adresse d'abord à l'administrateur de son entreprise. L'entreprise elle-même peut demander l'export complet de ses données ou leur suppression en écrivant à [digiamg2412@gmail.com](mailto:digiamg2412@gmail.com).

## Sécurité

- Chiffrement des échanges (HTTPS) et des données au repos
- Mots de passe stockés sous forme d'empreintes, jamais en clair
- Isolation appliquée au niveau de la base de données
- Journal d'audit non modifiable

Aucun dispositif n'est infaillible. En cas de violation de données susceptible d'engendrer un risque, les entreprises concernées seront informées sans délai injustifié.
`;

const CONDITIONS = `> **À faire relire par un juriste** avant tout engagement commercial, en particulier les articles portant sur la responsabilité, la disponibilité et la résiliation.

## 1. Objet

Les présentes conditions régissent l'accès et l'utilisation de **Stock Expert**, service de gestion de stock, de facturation et de caisse destiné aux commerces et distributeurs, édité par DIGIAMG (voir les [mentions légales](/mentions-legales)). Leur acceptation par l'administrateur d'une entreprise engage l'ensemble des utilisateurs de celle-ci.

## 2. Comptes et accès

Chaque entreprise dispose d'un espace cloisonné. Son administrateur crée les comptes de ses collaborateurs et leur attribue un rôle. Il lui revient de retirer sans délai l'accès d'une personne quittant l'entreprise.

Les identifiants sont personnels. Toute action réalisée depuis un compte est réputée effectuée par son titulaire${NB}; un identifiant partagé rend cette imputation impossible et engage l'entreprise.

## 3. Propriété des données

Les données saisies restent la propriété de l'entreprise. L'éditeur ne les exploite ni ne les cède à des tiers, et n'y accède que pour assurer le support ou répondre à une obligation légale. Chaque accès est inscrit au journal d'audit, consultable par l'entreprise.

L'entreprise peut à tout moment demander l'export complet de ses données dans un format exploitable.

## 4. Disponibilité

Le service est fourni sans garantie de disponibilité ininterrompue. Des interruptions peuvent survenir pour maintenance, mise à jour ou du fait de l'hébergeur. Les interruptions programmées sont annoncées lorsque cela est possible.

> Aucun engagement chiffré de disponibilité n'est pris à ce jour. Si un niveau de service doit être garanti, il fera l'objet d'un contrat distinct.

## 5. Sauvegardes

Des sauvegardes sont réalisées selon la périodicité du plan d'hébergement retenu. Elles visent à faire face à un incident technique et ne constituent pas un service d'archivage${NB}: il appartient à l'entreprise d'exporter régulièrement ses données si elle souhaite en conserver une copie indépendante.

## 6. Usage attendu

Il est interdit de${NB}:

- tenter d'accéder aux données d'une autre entreprise${NB};
- contourner les limitations techniques ou les contrôles d'accès${NB};
- utiliser le service à des fins illicites${NB};
- revendre l'accès au service sans accord écrit de l'éditeur.

## 7. Suspension

L'éditeur peut suspendre l'accès d'une entreprise en cas de manquement aux présentes conditions ou de défaut de paiement. La suspension bloque la connexion mais **ne supprime aucune donnée**${NB}: celles-ci restent récupérables pendant la durée de conservation prévue.

## 8. Résiliation

L'entreprise peut résilier à tout moment. Elle dispose alors de *à compléter* pour exporter ses données, à l'issue de laquelle celles-ci sont supprimées définitivement, y compris des sauvegardes selon leur cycle de rotation.

## 9. Responsabilité

Le service est un outil de gestion${NB}; il ne se substitue pas aux obligations comptables et fiscales de l'entreprise, qui demeure seule responsable de l'exactitude de ses écritures et de ses déclarations, notamment au regard du référentiel comptable OHADA (SYSCOHADA) et de ses obligations envers la Direction Générale des Impôts.

La responsabilité de l'éditeur ne saurait être engagée pour les conséquences indirectes d'une indisponibilité ou d'une perte de données, ni pour l'usage fait du service par l'entreprise.

## 10. Évolution des conditions

Les présentes conditions peuvent être modifiées. Toute modification substantielle est portée à la connaissance des administrateurs d'entreprise, qui devront l'accepter pour continuer à utiliser le service.

## 11. Droit applicable

Les présentes conditions sont régies par le droit camerounais. Les relations commerciales entre entreprises relèvent en outre des actes uniformes OHADA. À défaut de résolution amiable, tout litige relève des juridictions compétentes de Yaoundé.
`;

/** Ordre d'affichage dans l'éditeur du superadmin. */
export const LEGAL_SLUGS = ['mentions-legales', 'confidentialite', 'conditions'];

export const DEFAULT_LEGAL = {
  'mentions-legales': { title: 'Mentions légales', body: MENTIONS, updatedAt: '2026-11-30' },
  confidentialite:    { title: 'Politique de confidentialité', body: CONFIDENTIALITE, updatedAt: '2026-11-30' },
  conditions:         { title: "Conditions générales d'utilisation", body: CONDITIONS, updatedAt: '2026-11-30' },
};
