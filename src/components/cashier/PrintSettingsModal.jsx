import React, { useEffect, useMemo, useRef, useState } from 'react';
import Modal from '../common/Modal';
import InvoicePrintTemplate from './InvoicePrintTemplate';
import useInvoicePrintSettings from '../../hooks/useInvoicePrintSettings';
import { useStores } from '../../hooks';
import { buildInvoicePrintDocument, printInvoiceHtml } from '../../utils/printInvoice';
import {
  DEFAULT_INVOICE_LAYOUT,
  DEFAULT_INVOICE_PRINT_SETTINGS,
  DRIVER_PAGE_MODES,
  FONT_FAMILIES,
  PAPER_PRESETS,
  getPhysicalPageMm,
  getSheetDimensionsMm,
  sanitizeInvoicePrintSettings,
} from '../../utils/printSettings';
import { PrinterOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import { Button, Collapse, Input, InputNumber, Segmented, Select, Slider, Switch, message } from 'antd';

const MM_TO_PX = 3.7795;
const PREVIEW_MAX_WIDTH = 520;

const Field = ({ label, hint, children }) => (
  <div className="space-y-1">
    <label className="text-[0.68rem] font-bold text-text-muted uppercase tracking-wider block">{label}</label>
    {children}
    {hint && <p className="text-[0.66rem] text-text-muted leading-snug">{hint}</p>}
  </div>
);

const Num = ({ label, value, onChange, min, max, step = 1 }) => (
  <div>
    <div className="text-[0.62rem] text-text-muted font-semibold mb-0.5">{label}</div>
    <InputNumber
      className="w-full"
      size="small"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(v) => onChange(v ?? min)}
    />
  </div>
);

const Toggle = ({ label, checked, onChange }) => (
  <label className="flex items-center gap-2 text-[0.72rem] font-semibold text-text-heading cursor-pointer">
    <Switch size="small" checked={checked} onChange={onChange} />
    {label}
  </label>
);

/**
 * Fenêtre de réglage et de sauvegarde de l'impression des factures sur l'espace de travail de l'utilisateur
 * (format du papier, orientation, pilote, police, noir renforcé et mise en page détaillée module par module).
 */
const PrintSettingsModal = ({ onClose, sale = null }) => {
  const { settings, save, reset } = useInvoicePrintSettings();
  const { activeStoreId } = useStores();
  const [draft, setDraft] = useState(() => sanitizeInvoicePrintSettings(settings));
  const [previewInner, setPreviewInner] = useState('');
  const hiddenRef = useRef(null);

  const [sampleCount, setSampleCount] = useState(6);

  // Facture d'exemple réaliste si on ouvre les réglages hors d'une facture existante
  const sampleSale = useMemo(() => {
    if (sale) return sale;
    const refs = ['YMP60057C', 'YMP60058C', 'YMP60059C', 'YMP60060C', 'YMP60061C', 'YMP60062C', 'YMP60063C', 'YMP60064C', 'YMP60065C', 'YMP60066C'];
    const items = refs.slice(0, sampleCount).map((r, i) => ({
      name: r,
      designation: `CARREAUX 60/60 EN 1.44M REF ${r}`,
      quantity: 16 - i,
      price: 9288,
    }));
    const total = items.reduce((s, i) => s + i.quantity * i.price, 0);
    return {
      id: 'sample',
      invoiceNumber: 'F-0003',
      date: new Date().toISOString(),
      customerName: 'TALEX',
      customerPhone: '690000000',
      cashier: 'CAISSIER',
      storeId: activeStoreId,
      items,
      total,
      paymentStatus: 'fully_paid',
      amountDue: 0,
    };
  }, [sale, activeStoreId, sampleCount]);

  const update = (patch) => setDraft((prev) => sanitizeInvoicePrintSettings({ ...prev, ...patch }));
  const updateLayout = (section, patch) =>
    setDraft((prev) =>
      sanitizeInvoicePrintSettings({
        ...prev,
        layout: { ...prev.layout, [section]: { ...prev.layout[section], ...patch } },
      })
    );
  const resetLayout = () => {
    update({ layout: DEFAULT_INVOICE_LAYOUT, minFontPx: DEFAULT_INVOICE_PRINT_SETTINGS.minFontPx });
    message.info('Mise en page des modules réinitialisée.');
  };
  const L = draft.layout;
  const colSum = L.table.colRef + L.table.colDesignation + L.table.colQty + L.table.colPrice + L.table.colTotal;

  useEffect(() => {
    const el = hiddenRef.current?.querySelector('#invoice-print-area');
    if (!el) return;
    const clone = el.cloneNode(true);
    clone.style.padding = '0';
    clone.removeAttribute('id');
    setPreviewInner(clone.outerHTML);
  }, [draft, sampleSale]);

  const previewDoc = useMemo(
    () => (previewInner ? buildInvoicePrintDocument(previewInner, draft, { autoPrint: false, preview: true }) : ''),
    [previewInner, draft]
  );

  const sheet = getSheetDimensionsMm(draft);
  const page = getPhysicalPageMm(draft);
  const pagePxW = page.width * MM_TO_PX;
  const pagePxH = page.height * MM_TO_PX;
  const scale = Math.min(1, PREVIEW_MAX_WIDTH / pagePxW);

  const handleSave = () => {
    save(draft);
    message.success("Vos réglages d'impression de facture ont été enregistrés sur votre espace de travail.");
    onClose();
  };

  const handleReset = () => {
    const cleanDefaults = { ...DEFAULT_INVOICE_PRINT_SETTINGS };
    setDraft(cleanDefaults);
    reset();
    message.info("Réglages par défaut rétablis (21 × 12 cm horizontal, police 14 px, noir foncé).");
  };

  const handleTestPrint = () => {
    if (!previewInner) return;
    printInvoiceHtml(previewInner, draft);
  };

  const presetOptions = Object.entries(PAPER_PRESETS).map(([value, p]) => ({ value, label: p.label }));

  return (
    <Modal
      title="Réglages d'impression des factures (Espace de travail)"
      width={1000}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-2 flex-wrap w-full">
          <Button icon={<ReloadOutlined />} onClick={handleReset}>
            Rétablir par défaut (21×12 cm)
          </Button>
          <div className="flex items-center gap-2">
            <Button icon={<PrinterOutlined />} onClick={handleTestPrint}>
              Imprimer un essai
            </Button>
            <Button onClick={onClose}>Annuler</Button>
            <Button type="primary" icon={<SaveOutlined />} onClick={handleSave}>
              Enregistrer mes réglages
            </Button>
          </div>
        </div>
      }
    >
      {/* Rendu hors-écran servant à alimenter l'aperçu réel */}
      <div
        ref={hiddenRef}
        style={{
          position: 'absolute',
          left: -99999,
          top: 0,
          width: `${Math.max(60, sheet.width - draft.marginLeftMm - draft.marginRightMm)}mm`,
        }}
        aria-hidden="true"
      >
        <InvoicePrintTemplate sale={sampleSale} settingsOverride={draft} padded={false} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-5">
        {/* ── Colonne Gauche : Paramètres ── */}
        <div className="space-y-3.5 max-h-[68vh] overflow-y-auto pr-1 custom-scrollbar">
          <Field
            label="1. Format du papier facture"
            hint="Par défaut : papier facture A5 continu de 21 cm de largeur × 12 cm de hauteur (210 × 120 mm)."
          >
            <Select
              className="w-full"
              value={draft.paperPreset}
              onChange={(v) => update({ paperPreset: v })}
              options={presetOptions}
            />
          </Field>

          {draft.paperPreset === 'custom' && (
            <div className="grid grid-cols-2 gap-3 bg-black/[0.03] dark:bg-white/5 p-3 rounded-xl border border-black/10 dark:border-white/10">
              <Field label={`Largeur : ${(draft.customWidthMm / 10).toFixed(1)} cm (${draft.customWidthMm} mm)`}>
                <InputNumber
                  className="w-full"
                  min={40}
                  max={420}
                  addonAfter="mm"
                  value={draft.customWidthMm}
                  onChange={(v) => update({ customWidthMm: v })}
                />
              </Field>
              <Field label={`Hauteur : ${(draft.customHeightMm / 10).toFixed(1)} cm (${draft.customHeightMm} mm)`}>
                <InputNumber
                  className="w-full"
                  min={40}
                  max={420}
                  addonAfter="mm"
                  value={draft.customHeightMm}
                  onChange={(v) => update({ customHeightMm: v })}
                />
              </Field>
            </div>
          )}

          <Field
            label="2. Orientation de la facture"
            hint="Horizontal (par défaut) = impression de gauche à droite sur toute la largeur de 21 cm."
          >
            <Segmented
              block
              value={draft.orientation}
              onChange={(v) => update({ orientation: v })}
              options={[
                { value: 'landscape', label: 'Horizontal — Gauche à droite (21 × 12 cm)' },
                { value: 'portrait', label: 'Vertical (12 × 21 cm)' },
              ]}
            />
          </Field>

          <Field
            label="3. Compatibilité pilote d'imprimante (si l'imprimante tourne la page)"
            hint="Sur imprimante à papier continu (avec trous sur les côtés), laissez « Horizontal direct » pour empêcher Windows d'imprimer en travers à la verticale."
          >
            <Select
              className="w-full"
              value={draft.driverPageMode}
              onChange={(v) => update({ driverPageMode: v })}
              options={DRIVER_PAGE_MODES}
            />
          </Field>

          <Field
            label="Rotation de secours du contenu"
            hint="Laissez à 0°. Si une nouvelle imprimante imprime encore de côté ou à l'envers, testez 90° ou 270° avec « Imprimer un essai »."
          >
            <Segmented
              block
              value={draft.rotation}
              onChange={(v) => update({ rotation: Number(v) })}
              options={[
                { value: 0, label: '0° (normal)' },
                { value: 90, label: '90°' },
                { value: 180, label: '180°' },
                { value: 270, label: '270°' },
              ]}
            />
          </Field>

          <Field
            label={`4. Taille de la police : ${draft.baseFontPx} px`}
            hint="Augmentez le curseur pour des caractères encore plus grands et lisibles."
          >
            <Slider
              min={10}
              max={22}
              step={0.5}
              value={draft.baseFontPx}
              onChange={(v) => update({ baseFontPx: v })}
            />
          </Field>

          <Field label="Police d'écriture">
            <Select
              className="w-full"
              value={draft.fontFamily}
              onChange={(v) => update({ fontFamily: v })}
              options={FONT_FAMILIES}
            />
          </Field>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-black/10 dark:border-white/10 px-3 py-2.5 bg-black/[0.02] dark:bg-white/[0.02]">
            <div>
              <div className="text-[0.78rem] font-bold text-text-heading">Encre foncée maximale (Noir 100 % & Gras)</div>
              <div className="text-[0.66rem] text-text-muted">
                Supprime tous les gris pâles pour garder la facture bien visible même quand le ruban / l'encre diminue.
              </div>
            </div>
            <Switch checked={draft.boldText} onChange={(v) => update({ boldText: v })} />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-black/10 dark:border-white/10 px-3 py-2.5 bg-black/[0.02] dark:bg-white/[0.02]">
            <div>
              <div className="text-[0.78rem] font-bold text-text-heading">Ajuster automatiquement sur 1 feuille (12 cm)</div>
              <div className="text-[0.66rem] text-text-muted">
                Adapte automatiquement l'échelle si la facture contient beaucoup d'articles afin de ne pas déborder sur la feuille suivante.
              </div>
            </div>
            <Switch checked={draft.fitToPage} onChange={(v) => update({ fitToPage: v })} />
          </div>

          <Field label="Marges intérieures (mm)" hint="Ajustez si l'imprimante rogne légèrement un bord.">
            <div className="grid grid-cols-4 gap-2">
              {[
                ['marginTopMm', 'Haut'],
                ['marginRightMm', 'Droite'],
                ['marginBottomMm', 'Bas'],
                ['marginLeftMm', 'Gauche'],
              ].map(([key, label]) => (
                <div key={key}>
                  <div className="text-[0.62rem] text-text-muted font-semibold mb-0.5">{label}</div>
                  <InputNumber
                    className="w-full"
                    size="small"
                    min={0}
                    max={30}
                    step={0.5}
                    value={draft[key]}
                    onChange={(v) => update({ [key]: v })}
                  />
                </div>
              ))}
            </div>
          </Field>

          <Field
            label={`Taille minimale de police en cas de nombreux articles : ${draft.minFontPx} px`}
            hint="Quand la facture a beaucoup de lignes, la police ET les espaces sont réduits automatiquement (jusqu'à cette taille) pour que tout tienne sur la feuille."
          >
            <Slider
              min={6}
              max={14}
              step={0.5}
              value={draft.minFontPx}
              onChange={(v) => update({ minFontPx: v })}
            />
          </Field>

          {/* ── Mise en page détaillée, module par module ── */}
          <div className="pt-1">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="text-[0.72rem] font-black text-text-heading uppercase tracking-wider">
                5. Mise en page détaillée (module par module)
              </div>
              <Button size="small" icon={<ReloadOutlined />} onClick={resetLayout}>Réinitialiser</Button>
            </div>
            <Collapse
              size="small"
              accordion
              defaultActiveKey={['table']}
              items={[
                {
                  key: 'company',
                  label: 'Informations de l\'entreprise',
                  children: (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-2.5">
                        <Num label="Taille du texte (%)" value={L.company.fontScale} min={50} max={200} step={5} onChange={(v) => updateLayout('company', { fontScale: v })} />
                        <Num label="Taille du nom (%)" value={L.company.nameScale} min={80} max={250} step={5} onChange={(v) => updateLayout('company', { nameScale: v })} />
                        <Num label="Espace entre lignes (px)" value={L.company.lineGap} min={0} max={20} onChange={(v) => updateLayout('company', { lineGap: v })} />
                        <Num label="Largeur du bloc (%)" value={L.company.widthPct} min={25} max={80} step={1} onChange={(v) => updateLayout('company', { widthPct: v })} />
                      </div>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                        <Toggle label="Activité" checked={L.company.showActivity} onChange={(v) => updateLayout('company', { showActivity: v })} />
                        <Toggle label="Agence / magasin" checked={L.company.showAgency} onChange={(v) => updateLayout('company', { showAgency: v })} />
                        <Toggle label="Téléphones" checked={L.company.showPhones} onChange={(v) => updateLayout('company', { showPhones: v })} />
                        <Toggle label="NIU / RCCM" checked={L.company.showIds} onChange={(v) => updateLayout('company', { showIds: v })} />
                      </div>
                    </div>
                  ),
                },
                {
                  key: 'client',
                  label: 'Date et client',
                  children: (
                    <div className="grid grid-cols-2 gap-2.5">
                      <Num label="Taille du texte (%)" value={L.client.fontScale} min={50} max={200} step={5} onChange={(v) => updateLayout('client', { fontScale: v })} />
                      <Num label="Espace entre lignes (px)" value={L.client.lineGap} min={0} max={20} onChange={(v) => updateLayout('client', { lineGap: v })} />
                      <Toggle label="Téléphone du client" checked={L.client.showPhone} onChange={(v) => updateLayout('client', { showPhone: v })} />
                    </div>
                  ),
                },
                {
                  key: 'header',
                  label: 'Cadre d\'en-tête (entreprise + client)',
                  children: (
                    <div className="grid grid-cols-2 gap-2.5">
                      <Num label="Marge intérieure haut/bas (px)" value={L.header.padY} min={0} max={20} onChange={(v) => updateLayout('header', { padY: v })} />
                      <Num label="Espace sous le cadre (px)" value={L.header.gapAfter} min={0} max={30} onChange={(v) => updateLayout('header', { gapAfter: v })} />
                    </div>
                  ),
                },
                {
                  key: 'titleBar',
                  label: 'Ligne « Facture / N° / Caisse »',
                  children: (
                    <div className="grid grid-cols-2 gap-2.5">
                      <Toggle label="Afficher cette ligne" checked={L.titleBar.visible} onChange={(v) => updateLayout('titleBar', { visible: v })} />
                      <div />
                      <Num label="Taille du texte (%)" value={L.titleBar.fontScale} min={50} max={200} step={5} onChange={(v) => updateLayout('titleBar', { fontScale: v })} />
                      <Num label="Marge haut/bas (px)" value={L.titleBar.padY} min={0} max={20} onChange={(v) => updateLayout('titleBar', { padY: v })} />
                      <Num label="Espace dessous (px)" value={L.titleBar.gapAfter} min={0} max={30} onChange={(v) => updateLayout('titleBar', { gapAfter: v })} />
                    </div>
                  ),
                },
                {
                  key: 'table',
                  label: 'Tableau des articles (colonnes et lignes)',
                  children: (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-2.5">
                        <Num label="Taille du texte (%)" value={L.table.fontScale} min={50} max={200} step={5} onChange={(v) => updateLayout('table', { fontScale: v })} />
                        <Num label="Espace entre colonnes (px)" value={L.table.cellPadX} min={0} max={30} onChange={(v) => updateLayout('table', { cellPadX: v })} />
                        <Num label="Espace entre articles (px)" value={L.table.rowPadY} min={0} max={20} onChange={(v) => updateLayout('table', { rowPadY: v })} />
                        <Num label="Marge titres colonnes (px)" value={L.table.headPadY} min={0} max={20} onChange={(v) => updateLayout('table', { headPadY: v })} />
                        <Num label="Lignes vides minimum" value={L.table.minRows} min={0} max={12} onChange={(v) => updateLayout('table', { minRows: v })} />
                        <Num label="Espace sous le tableau (px)" value={L.table.gapAfter} min={0} max={30} onChange={(v) => updateLayout('table', { gapAfter: v })} />
                      </div>
                      <Field label="Magasin de chaque article" hint="« Sur la même ligne » économise de la hauteur quand il y a beaucoup d'articles.">
                        <Select
                          className="w-full"
                          size="small"
                          value={L.table.storeLine}
                          onChange={(v) => updateLayout('table', { storeLine: v })}
                          options={[
                            { value: 'inline', label: 'Sur la même ligne que la désignation' },
                            { value: 'newline', label: 'Sur une ligne séparée' },
                            { value: 'hidden', label: 'Ne pas afficher' },
                          ]}
                        />
                      </Field>
                      <div className="text-[0.66rem] font-bold text-text-muted uppercase tracking-wider">
                        Largeur des colonnes (relative — total ramené à 100 %)
                      </div>
                      <div className="grid grid-cols-5 gap-2">
                        {[
                          ['colRef', 'Référence'],
                          ['colDesignation', 'Désignation'],
                          ['colQty', 'Qté'],
                          ['colPrice', 'Prix unit.'],
                          ['colTotal', 'Montant'],
                        ].map(([key, label]) => (
                          <div key={key}>
                            <div className="text-[0.6rem] text-text-muted font-semibold mb-0.5 truncate" title={label}>{label}</div>
                            <InputNumber
                              className="w-full"
                              size="small"
                              min={4}
                              max={80}
                              value={L.table[key]}
                              onChange={(v) => updateLayout('table', { [key]: v })}
                            />
                            <div className="text-[0.6rem] text-text-muted text-center mt-0.5">
                              {((L.table[key] / colSum) * 100).toFixed(0)} %
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ),
                },
                {
                  key: 'totals',
                  label: 'Totaux (Net à payer)',
                  children: (
                    <div className="grid grid-cols-2 gap-2.5">
                      <Num label="Taille du texte (%)" value={L.totals.fontScale} min={50} max={200} step={5} onChange={(v) => updateLayout('totals', { fontScale: v })} />
                      <Num label="Marge haut/bas (px)" value={L.totals.padY} min={0} max={20} onChange={(v) => updateLayout('totals', { padY: v })} />
                      <Num label="Espace au-dessus (px)" value={L.totals.gapBefore} min={0} max={30} onChange={(v) => updateLayout('totals', { gapBefore: v })} />
                    </div>
                  ),
                },
                {
                  key: 'footer',
                  label: 'Pied de facture (signatures)',
                  children: (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-2.5">
                        <Toggle label="Afficher le pied" checked={L.footer.visible} onChange={(v) => updateLayout('footer', { visible: v })} />
                        <div />
                        <Num label="Taille du texte (%)" value={L.footer.fontScale} min={50} max={200} step={5} onChange={(v) => updateLayout('footer', { fontScale: v })} />
                        <Num label="Marge haut/bas (px)" value={L.footer.padY} min={0} max={20} onChange={(v) => updateLayout('footer', { padY: v })} />
                        <Num label="Espace au-dessus (px)" value={L.footer.gapBefore} min={0} max={30} onChange={(v) => updateLayout('footer', { gapBefore: v })} />
                      </div>
                      <Field label="Message au centre">
                        <Input
                          size="small"
                          maxLength={200}
                          value={L.footer.text}
                          onChange={(e) => updateLayout('footer', { text: e.target.value })}
                        />
                      </Field>
                    </div>
                  ),
                },
              ]}
            />
          </div>
        </div>

        {/* ── Colonne Droite : Aperçu fidèle à l'échelle ── */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-[0.68rem] font-bold text-text-muted uppercase tracking-wider">
            <span>
              Aperçu réel — {(page.width / 10).toFixed(1)} cm × {(page.height / 10).toFixed(1)} cm ({Math.round(page.width)} × {Math.round(page.height)} mm)
            </span>
            {draft.rotation !== 0 && (
              <span className="text-primary">Rotation {draft.rotation}°</span>
            )}
          </div>
          {!sale && (
            <div className="flex items-center gap-2 text-[0.68rem] text-text-muted">
              <span className="font-semibold">Tester avec :</span>
              <Segmented
                size="small"
                value={sampleCount}
                onChange={setSampleCount}
                options={[
                  { value: 2, label: '2 articles' },
                  { value: 6, label: '6 articles' },
                  { value: 10, label: '10 articles' },
                ]}
              />
            </div>
          )}
          <div
            className="rounded-xl border border-black/15 dark:border-white/15 bg-slate-200 dark:bg-slate-800 p-3 overflow-auto flex justify-center"
            style={{ maxHeight: '58vh' }}
          >
            <div
              style={{
                width: pagePxW * scale,
                height: pagePxH * scale,
                overflow: 'hidden',
                background: '#fff',
                boxShadow: '0 2px 10px rgba(0,0,0,0.28)',
              }}
            >
              {previewDoc && (
                <iframe
                  title="Aperçu impression facture"
                  srcDoc={previewDoc}
                  style={{
                    width: pagePxW,
                    height: pagePxH,
                    border: 0,
                    transform: `scale(${scale})`,
                    transformOrigin: 'top left',
                    background: '#fff',
                    pointerEvents: 'none',
                  }}
                />
              )}
            </div>
          </div>
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-2.5 text-[0.68rem] text-text-secondary leading-snug space-y-1">
            <div className="font-bold text-text-heading">Conseil rapide dans la fenêtre d'impression Windows / Chrome :</div>
            <div>
              • Dans <strong>Plus de paramètres</strong>, laissez <strong>Marges : Aucune (ou Par défaut)</strong> et <strong>Échelle : 100 %</strong>, et décochez <em>En-têtes et pieds de page</em>.
            </div>
            <div>
              • Vos réglages ci-dessus restent mémorisés sur cet espace de travail pour toutes vos prochaines factures.
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default PrintSettingsModal;
