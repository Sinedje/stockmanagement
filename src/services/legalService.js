/**
 * legalService.js
 * Texte des pages légales, modifiable par le superadmin (migration 0021).
 *
 * La lecture est publique : les pages légales s'ouvrent sans être connecté.
 * L'écriture est réservée au superadmin par la RLS, pas par ce fichier.
 */
import { supabase, requireSupabase } from '../lib/supabase';

const MIGRATION_HINT = 'La migration 0021_legal_documents.sql doit d\'abord être exécutée sur la base.';

/** Table inconnue de l'API : la migration n'est pas appliquée. */
const isMissingTable = (error) =>
  error?.code === 'PGRST205' || error?.code === '42P01' || /legal_documents/i.test(error?.message || '');

/**
 * Version enregistrée d'un document, ou null s'il n'y en a pas — ou si la base
 * ne répond pas : la page affiche alors le texte d'origine plutôt qu'une erreur.
 */
export const fetchLegalDocument = async (slug) => {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase
      .from('legal_documents').select('slug, body, updated_at').eq('slug', slug).maybeSingle();
    return error ? null : data;
  } catch {
    return null;
  }
};

/** Toutes les versions enregistrées, indexées par slug — pour l'éditeur. */
export const fetchLegalDocuments = async () => {
  const sb = requireSupabase();
  const { data, error } = await sb.from('legal_documents').select('slug, body, updated_at, updated_by');
  if (error) throw new Error(isMissingTable(error) ? MIGRATION_HINT : error.message);
  return Object.fromEntries((data || []).map(d => [d.slug, d]));
};

export const saveLegalDocument = async (slug, body) => {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('legal_documents').upsert({ slug, body }, { onConflict: 'slug' }).select().single();
  if (error) throw new Error(isMissingTable(error) ? MIGRATION_HINT : error.message);
  return data;
};

/** Supprime la version enregistrée : la page revient au texte d'origine. */
export const resetLegalDocument = async (slug) => {
  const sb = requireSupabase();
  const { error } = await sb.from('legal_documents').delete().eq('slug', slug);
  if (error) throw new Error(isMissingTable(error) ? MIGRATION_HINT : error.message);
};
