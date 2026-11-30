import { useT } from '../../i18n/I18nContext';
import React, { useCallback, useEffect, useState } from 'react';
import { Tabs, Input as AntInput, Popconfirm, message } from 'antd';
import { SaveOutlined, UndoOutlined, ExportOutlined, FileProtectOutlined } from '@ant-design/icons';
import { Panel, Button } from '../ui';
import Markdown from '../../pages/legal/Markdown';
import { DEFAULT_LEGAL, LEGAL_SLUGS } from '../../pages/legal/defaults';
import {
  fetchLegalDocuments, saveLegalDocument, resetLegalDocument,
} from '../../services/legalService';
import { recordAudit } from '../../services/operationsService';
import { useAuth } from '../../context/AuthContext';

const formatDateTime = (d) =>
  new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * Rédaction des pages légales publiques par le superadmin.
 *
 * Le texte s'écrit en Markdown simple, avec un aperçu rendu exactement comme
 * la page publique. Chaque document garde son brouillon quand on passe à un
 * autre onglet : rien n'est perdu tant que la page n'est pas quittée.
 */
const LegalPagesEditor = () => {
  const t = useT();
  const { currentUser } = useAuth();
  const [active, setActive] = useState(LEGAL_SLUGS[0]);
  const [saved, setSaved] = useState({});   // versions enregistrées, par slug
  const [drafts, setDrafts] = useState({}); // texte en cours, par slug
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await fetchLegalDocuments();
      setSaved(rows);
      setDrafts(Object.fromEntries(LEGAL_SLUGS.map(s => [s, rows[s]?.body ?? DEFAULT_LEGAL[s].body])));
      setLoadError('');
    } catch (err) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const baseOf = (slug) => saved[slug]?.body ?? DEFAULT_LEGAL[slug].body;
  const isDirty = (slug) => drafts[slug] !== undefined && drafts[slug] !== baseOf(slug);
  const draft = drafts[active] ?? '';
  const title = DEFAULT_LEGAL[active].title;
  const custom = saved[active];

  const trace = (action) => recordAudit({ actor: currentUser, action, target: title });

  const save = async () => {
    if (!draft.trim()) return message.error(t('s.texte_vide'));
    setBusy(true);
    try {
      const row = await saveLegalDocument(active, draft);
      setSaved(s => ({ ...s, [active]: row }));
      await trace('legal.updated');
      message.success(t('s.page_enregistree'));
    } catch (err) { message.error(err.message); }
    finally { setBusy(false); }
  };

  const reset = async () => {
    setBusy(true);
    try {
      await resetLegalDocument(active);
      setSaved(s => {
        const next = { ...s };
        delete next[active];
        return next;
      });
      setDrafts(d => ({ ...d, [active]: DEFAULT_LEGAL[active].body }));
      await trace('legal.reset');
      message.success(t('s.texte_restaure'));
    } catch (err) { message.error(err.message); }
    finally { setBusy(false); }
  };

  if (loadError) {
    return (
      <Panel title={t('s.pages_legales')} icon={FileProtectOutlined}>
        <p className="text-[0.82rem] text-text-secondary">{loadError}</p>
        <div className="mt-3"><Button onClick={load}>{t('s.reessayer')}</Button></div>
      </Panel>
    );
  }

  return (
    <div className="animate-fade-in space-y-4">
      <Panel>
        <Tabs
          activeKey={active}
          onChange={setActive}
          items={LEGAL_SLUGS.map(slug => ({
            key: slug,
            label: (
              <span className="flex items-center gap-1.5">
                {DEFAULT_LEGAL[slug].title}
                {isDirty(slug) && (
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500"
                        title={t('s.modifications_non_enregistrees')} />
                )}
              </span>
            ),
          }))}
        />

        <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
          <p className="text-[0.75rem] text-text-muted">
            {loading ? '…'
              : custom ? t('s.modifie_le', { date: formatDateTime(custom.updated_at) })
              : t('s.texte_d_origine')}
            {isDirty(active) && (
              <span className="ml-2 text-amber-600 font-medium">· {t('s.modifications_non_enregistrees')}</span>
            )}
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            <Button icon={<ExportOutlined />}
                    onClick={() => window.open(`/${active}`, '_blank', 'noopener')}>
              {t('s.voir_la_page')}
            </Button>
            <Popconfirm
              title={t('s.restaurer_le_texte_d_origine')}
              description={t('s.restaurer_confirmation')}
              okText={t('s.restaurer_le_texte_d_origine')} cancelText={t('s.annuler')}
              disabled={!custom || busy}
              onConfirm={reset}
            >
              <Button icon={<UndoOutlined />} disabled={!custom || busy}>
                {t('s.restaurer_le_texte_d_origine')}
              </Button>
            </Popconfirm>
            <Button type="primary" icon={<SaveOutlined />} loading={busy}
                    disabled={loading || !isDirty(active)} onClick={save}>
              {t('s.enregistrer')}
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="min-w-0">
            <label className="custom-input-label" htmlFor="legal-editor">{t('s.texte_markdown')}</label>
            <AntInput.TextArea
              id="legal-editor"
              value={draft}
              disabled={loading}
              onChange={e => setDrafts(d => ({ ...d, [active]: e.target.value }))}
              autoSize={{ minRows: 20, maxRows: 40 }}
              spellCheck
              className="font-mono !text-[0.78rem] !leading-relaxed"
            />
            <p className="text-[0.7rem] text-text-muted mt-1.5">{t('s.syntaxe_markdown')}</p>
          </div>
          <div className="min-w-0">
            <span className="custom-input-label">{t('s.apercu')}</span>
            <article className="legal-doc rounded-lg border border-black/10 dark:border-white/10 p-4 sm:p-5
                                max-h-[70vh] overflow-auto bg-bg-primary">
              <h1 className="text-[1.05rem] font-bold text-text-heading mb-3">{title}</h1>
              <Markdown source={draft} />
            </article>
          </div>
        </div>
      </Panel>
    </div>
  );
};

export default LegalPagesEditor;
