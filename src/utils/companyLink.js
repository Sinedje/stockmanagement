/**
 * Lien de connexion d'une entreprise : stock-expart.com/<lien>.
 *
 * La base vérifie les mêmes règles (migration 0020) ; les reprendre ici sert
 * seulement à prévenir avant l'envoi, avec un message dans la bonne langue.
 */

/** Adresses que l'application sert elle-même : une entreprise ne peut pas les prendre. */
export const RESERVED_LINKS = [
  'login', 'setup', 'reset-password', 'mentions-legales', 'confidentialite', 'conditions',
];

export const MAX_LINK_LENGTH = 40;

/**
 * Normalisation pendant la saisie : minuscules, sans accents, tout caractère
 * interdit devient un tiret. Le tiret final est conservé, sinon il serait
 * impossible d'en taper un entre deux mots.
 */
export const normalizeLinkInput = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, MAX_LINK_LENGTH);

/** Lien définitif, dérivé d'un nom ou d'une saisie. */
export const toSlug = (s) => normalizeLinkInput(s).replace(/-+$/, '');

/** Clé de traduction du problème, ou '' si le lien est acceptable. */
export const linkProblem = (link) => {
  if (!link) return 's.lien_obligatoire';
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(link) || link.length > MAX_LINK_LENGTH) return 's.lien_invalide';
  if (RESERVED_LINKS.includes(link)) return 's.lien_reserve';
  return '';
};

/** Adresse complète, telle que les employés la saisissent. */
export const companyLoginUrl = (link) => `${window.location.origin}/${link}`;
