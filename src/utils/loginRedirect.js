/**
 * Mémorise le lien de connexion de l'entreprise (ex. `grand-zao`) afin qu'après
 * déconnexion ou expiration de session, l'utilisateur soit renvoyé vers la page
 * de connexion de son entreprise (`/grand-zao`) au lieu de `/login`.
 */

const STORAGE_KEY = 'last_company_login_slug';

const cleanSlug = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^\/+/, '');

export const isInternalEmployeeEmail = (email) =>
  /@[^@\s]+\.local$/i.test(String(email || '').trim());

export const extractSlugFromInternalEmail = (email) => {
  const m = String(email || '').trim().match(/@([^@\s]+)\.local$/i);
  return m ? cleanSlug(m[1]) : '';
};

export const saveCompanyLoginSlug = (slug) => {
  try {
    const cleaned = cleanSlug(slug);
    if (cleaned) {
      localStorage.setItem(STORAGE_KEY, cleaned);
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // stockage local indisponible
  }
};

export const getSavedCompanyLoginSlug = () => {
  try {
    return cleanSlug(localStorage.getItem(STORAGE_KEY));
  } catch {
    return '';
  }
};

export const getSavedLoginPath = () => {
  const slug = getSavedCompanyLoginSlug();
  return slug ? `/${slug}` : '/login';
};

/**
 * S'assure que le lien de retour est mémorisé avant une déconnexion
 * (couvre aussi les sessions déjà ouvertes avant cette mise à jour).
 */
export const rememberCompanyBeforeLogout = (user, companyLinkOrSlug = '') => {
  if (!user) return getSavedLoginPath();
  if (user.role === 'superadmin') {
    saveCompanyLoginSlug(null);
    return '/login';
  }
  const saved = getSavedCompanyLoginSlug();
  if (saved) return `/${saved}`;

  if (isInternalEmployeeEmail(user.email)) {
    const slug = cleanSlug(companyLinkOrSlug) || extractSlugFromInternalEmail(user.email);
    if (slug) {
      saveCompanyLoginSlug(slug);
      return `/${slug}`;
    }
  }
  return '/login';
};
