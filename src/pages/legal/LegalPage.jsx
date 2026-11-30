import React, { useEffect, useState } from 'react';
import LegalLayout from './LegalLayout';
import Markdown from './Markdown';
import { DEFAULT_LEGAL } from './defaults';
import { fetchLegalDocument } from '../../services/legalService';

/**
 * Une page légale publique : la version enregistrée par le superadmin si elle
 * existe, sinon le texte d'origine livré avec l'application.
 */
const LegalPage = ({ slug }) => {
  const fallback = DEFAULT_LEGAL[slug];
  // Le document chargé garde la trace de sa page : tant qu'il ne correspond
  // pas à celle demandée, on est en cours de chargement.
  const [loaded, setLoaded] = useState({ slug: null, doc: null });

  useEffect(() => {
    let cancelled = false;
    fetchLegalDocument(slug).then((doc) => { if (!cancelled) setLoaded({ slug, doc }); });
    return () => { cancelled = true; };
  }, [slug]);

  if (loaded.slug !== slug) return <LegalLayout title={fallback.title} loading />;
  const { doc } = loaded;

  return (
    <LegalLayout title={fallback.title} updatedAt={doc?.updated_at || fallback.updatedAt}>
      <Markdown source={doc?.body || fallback.body} />
    </LegalLayout>
  );
};

export default LegalPage;
