import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * Balises de référencement selon la page affichée.
 *
 * Seules les pages publiques sont proposées aux moteurs de recherche : la
 * connexion et les documents légaux. Tout le reste — l'application elle-même
 * et les pages de connexion propres à chaque entreprise (/<lien>), qui
 * afficheraient le nom d'un client dans les résultats — reçoit `noindex`.
 * robots.txt en interdit déjà l'exploration ; cette balise couvre le cas
 * d'une adresse découverte autrement (lien partagé).
 *
 * Le noindex n'est PAS dans index.html : Google n'exécute pas toujours le
 * JavaScript d'une page marquée noindex, et ne verrait donc jamais qu'une
 * page publique l'a retiré.
 */

export const SITE_URL = 'https://www.stock-expart.com';

const DESCRIPTION =
  'Logiciel de gestion de stock et de caisse multi-magasins : facturation, ' +
  'livraisons, transferts entre magasins, inventaire physique, comptes clients ' +
  'et clôtures de caisse, même hors connexion.';

const PUBLIC_PAGES = {
  '/': {
    title: 'Stock Expert — Gestion de stock et de caisse multi-magasins',
    description: DESCRIPTION,
    canonical: '/login',
  },
  '/login': {
    title: 'Stock Expert — Gestion de stock et de caisse multi-magasins',
    description: DESCRIPTION,
  },
  '/mentions-legales': {
    title: 'Mentions légales — Stock Expert',
    description: 'Éditeur, hébergement, propriété intellectuelle et signalement : les mentions légales du service Stock Expert.',
  },
  '/confidentialite': {
    title: 'Politique de confidentialité — Stock Expert',
    description: 'Données traitées par Stock Expert, lieu d’hébergement, cloisonnement entre entreprises, conservation, sécurité et droits des utilisateurs.',
  },
  '/conditions': {
    title: "Conditions générales d'utilisation — Stock Expert",
    description: "Comptes et accès, propriété des données, disponibilité, sauvegardes, suspension et résiliation : les conditions d'utilisation de Stock Expert.",
  },
};

const PRIVATE_TITLE = 'Stock Expert';

const setMeta = (attr, key, content) => {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (content == null) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
};

const setCanonical = (href) => {
  let el = document.head.querySelector('link[rel="canonical"]');
  if (!href) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
};

const RouteMeta = () => {
  const { pathname } = useLocation();

  useEffect(() => {
    const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
    const page = PUBLIC_PAGES[path];

    if (page) {
      const url = SITE_URL + (page.canonical || path);
      document.title = page.title;
      setMeta('name', 'description', page.description);
      setMeta('name', 'robots', 'index, follow');
      setMeta('property', 'og:title', page.title);
      setMeta('property', 'og:description', page.description);
      setMeta('property', 'og:url', url);
      setCanonical(url);
    } else {
      document.title = PRIVATE_TITLE;
      setMeta('name', 'robots', 'noindex, nofollow');
      setMeta('property', 'og:url', null);
      setCanonical(null);
    }
  }, [pathname]);

  return null;
};

export default RouteMeta;
