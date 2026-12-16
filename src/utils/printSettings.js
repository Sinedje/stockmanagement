/**
 * Réglages d'impression des factures — enregistrés par utilisateur, sur le poste de travail.
 *
 * Pourquoi en local (localStorage) : le comportement dépend de l'imprimante branchée sur CE poste
 * (imprimante matricielle à papier continu 21 × 12 cm, A5/A4 laser, pilote Windows qui pivote la page…).
 * Chaque utilisateur peut ajuster et sauvegarder ses propres réglages sans intervention développeur.
 */

export const PAPER_PRESETS = {
  continuous_21x12: { label: 'Papier facture A5 continu — 21 × 12 cm (par défaut)', width: 210, height: 120 },
  a5: { label: 'A5 standard — 21 × 14,8 cm', width: 210, height: 148 },
  half_a4_strip: { label: 'Demi-feuille — 21 × 14 cm', width: 210, height: 140 },
  a4: { label: 'A4 — 29,7 × 21 cm', width: 297, height: 210 },
  ticket_80: { label: 'Ticket thermique — 80 mm', width: 80, height: 200 },
  custom: { label: 'Dimensions personnalisées (en cm / mm)…', width: 210, height: 120 },
};

export const DRIVER_PAGE_MODES = [
  {
    value: 'tractor_portrait',
    label: 'Horizontal direct — Papier continu 21×12 cm / Matricielle (empêche l\'impression à la verticale)',
  },
  {
    value: 'exact_size',
    label: 'Format CSS exact — Imprimante Laser / Jet d\'encre A5 ou A4',
  },
  {
    value: 'browser_choice',
    label: 'Libre — Laisser choisir Portrait/Paysage dans la fenêtre du navigateur',
  },
];

export const FONT_FAMILIES = [
  { value: 'Arial, Helvetica, sans-serif', label: 'Arial (très lisible, recommandé)' },
  { value: 'Verdana, Geneva, sans-serif', label: 'Verdana (caractères larges et nets)' },
  { value: 'Tahoma, Geneva, sans-serif', label: 'Tahoma (compact et foncé)' },
  { value: '"Courier New", Courier, monospace', label: 'Courier New (imprimante matricielle à aiguilles)' },
  { value: '"Times New Roman", Times, serif', label: 'Times New Roman' },
];

/**
 * Mise en page détaillée de la facture, module par module.
 * - fontScale : taille du texte du module en % de la taille de police de base
 * - padY / rowPadY / headPadY / cellPadX / lineGap / gapAfter / gapBefore : espacements en px
 * - col* : largeurs relatives des colonnes du tableau (normalisées à 100 %)
 */
export const DEFAULT_INVOICE_LAYOUT = {
  company: {
    fontScale: 100, nameScale: 130, lineGap: 0, widthPct: 55,
    showActivity: true, showAgency: true, showPhones: true, showIds: true,
  },
  client: { fontScale: 100, lineGap: 1, showPhone: true },
  header: { padY: 2, gapAfter: 2 },
  titleBar: { visible: true, fontScale: 100, padY: 1, gapAfter: 2 },
  table: {
    fontScale: 100, headPadY: 2, rowPadY: 2, cellPadX: 4, gapAfter: 0, minRows: 3,
    storeLine: 'inline', // 'inline' | 'newline' | 'hidden'
    colRef: 14, colDesignation: 42, colQty: 9, colPrice: 17, colTotal: 18,
  },
  totals: { fontScale: 100, padY: 2, gapBefore: 0 },
  footer: {
    visible: true, fontScale: 100, padY: 3, gapBefore: 2,
    text: 'Délai de 07 jours pour les articles non livrés; Merci à Bientôt',
  },
};

export const DEFAULT_INVOICE_PRINT_SETTINGS = {
  layout: DEFAULT_INVOICE_LAYOUT,
  // Taille de police minimale (px) que l'ajustement automatique peut atteindre avant de réduire l'échelle.
  minFontPx: 8,
  paperPreset: 'continuous_21x12',
  customWidthMm: 210,
  customHeightMm: 120,
  // Sens de lecture de la facture : 'landscape' = de gauche à droite sur les 21 cm de largeur.
  orientation: 'landscape',
  // Mode d'instruction @page envoyé au pilote d'imprimante :
  // 'tractor_portrait' évite que Windows pivote de 90° les imprimantes à papier continu 21×12 cm.
  driverPageMode: 'tractor_portrait',
  // Rotation supplémentaire du contenu si une imprimante pivote malgré tout la feuille (0, 90, 180, 270).
  rotation: 0,
  baseFontPx: 14,
  fontFamily: 'Arial, Helvetica, sans-serif',
  // Texte et bordures ultra-foncés (#000000 + gras) pour rester lisibles même avec un ruban/encre faible.
  boldText: true,
  marginTopMm: 4,
  marginRightMm: 6,
  marginBottomMm: 4,
  marginLeftMm: 6,
  // Réduit automatiquement les factures comportant beaucoup de lignes pour tenir dans les 12 cm de hauteur.
  fitToPage: true,
};

const STORAGE_PREFIX = 'invoicePrintSettings:v1:';
const LAST_ACTIVE_USER_KEY = 'invoicePrintSettings:activeUserId';
export const PRINT_SETTINGS_EVENT = 'invoice-print-settings-changed';

const clamp = (n, min, max, fallback) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
};

const bool = (v, d) => (typeof v === 'boolean' ? v : d);

export const sanitizeInvoiceLayout = (raw) => {
  const D = DEFAULT_INVOICE_LAYOUT;
  const r = raw || {};
  const sec = (k) => ({ ...D[k], ...(r[k] || {}) });
  const c = sec('company');
  const cl = sec('client');
  const h = sec('header');
  const tb = sec('titleBar');
  const t = sec('table');
  const to = sec('totals');
  const f = sec('footer');
  return {
    company: {
      fontScale: clamp(c.fontScale, 50, 200, D.company.fontScale),
      nameScale: clamp(c.nameScale, 80, 250, D.company.nameScale),
      lineGap: clamp(c.lineGap, 0, 20, D.company.lineGap),
      widthPct: clamp(c.widthPct, 25, 80, D.company.widthPct),
      showActivity: bool(c.showActivity, true),
      showAgency: bool(c.showAgency, true),
      showPhones: bool(c.showPhones, true),
      showIds: bool(c.showIds, true),
    },
    client: {
      fontScale: clamp(cl.fontScale, 50, 200, D.client.fontScale),
      lineGap: clamp(cl.lineGap, 0, 20, D.client.lineGap),
      showPhone: bool(cl.showPhone, true),
    },
    header: {
      padY: clamp(h.padY, 0, 20, D.header.padY),
      gapAfter: clamp(h.gapAfter, 0, 30, D.header.gapAfter),
    },
    titleBar: {
      visible: bool(tb.visible, true),
      fontScale: clamp(tb.fontScale, 50, 200, D.titleBar.fontScale),
      padY: clamp(tb.padY, 0, 20, D.titleBar.padY),
      gapAfter: clamp(tb.gapAfter, 0, 30, D.titleBar.gapAfter),
    },
    table: {
      fontScale: clamp(t.fontScale, 50, 200, D.table.fontScale),
      headPadY: clamp(t.headPadY, 0, 20, D.table.headPadY),
      rowPadY: clamp(t.rowPadY, 0, 20, D.table.rowPadY),
      cellPadX: clamp(t.cellPadX, 0, 30, D.table.cellPadX),
      gapAfter: clamp(t.gapAfter, 0, 30, D.table.gapAfter),
      minRows: Math.round(clamp(t.minRows, 0, 12, D.table.minRows)),
      storeLine: ['inline', 'newline', 'hidden'].includes(t.storeLine) ? t.storeLine : D.table.storeLine,
      colRef: clamp(t.colRef, 5, 60, D.table.colRef),
      colDesignation: clamp(t.colDesignation, 10, 80, D.table.colDesignation),
      colQty: clamp(t.colQty, 4, 30, D.table.colQty),
      colPrice: clamp(t.colPrice, 8, 40, D.table.colPrice),
      colTotal: clamp(t.colTotal, 8, 40, D.table.colTotal),
    },
    totals: {
      fontScale: clamp(to.fontScale, 50, 200, D.totals.fontScale),
      padY: clamp(to.padY, 0, 20, D.totals.padY),
      gapBefore: clamp(to.gapBefore, 0, 30, D.totals.gapBefore),
    },
    footer: {
      visible: bool(f.visible, true),
      fontScale: clamp(f.fontScale, 50, 200, D.footer.fontScale),
      padY: clamp(f.padY, 0, 20, D.footer.padY),
      gapBefore: clamp(f.gapBefore, 0, 30, D.footer.gapBefore),
      text: typeof f.text === 'string' ? f.text.slice(0, 200) : D.footer.text,
    },
  };
};

/** Nettoie toute valeur lue afin de garantir des dimensions et options sûres. */
export const sanitizeInvoicePrintSettings = (raw = {}) => {
  const d = DEFAULT_INVOICE_PRINT_SETTINGS;
  const merged = { ...d, ...(raw || {}) };
  const validDriverModes = DRIVER_PAGE_MODES.map(m => m.value);
  return {
    layout: sanitizeInvoiceLayout(merged.layout),
    minFontPx: clamp(merged.minFontPx, 5, 16, d.minFontPx),
    paperPreset: PAPER_PRESETS[merged.paperPreset] ? merged.paperPreset : d.paperPreset,
    customWidthMm: clamp(merged.customWidthMm, 40, 420, d.customWidthMm),
    customHeightMm: clamp(merged.customHeightMm, 40, 420, d.customHeightMm),
    orientation: merged.orientation === 'portrait' ? 'portrait' : 'landscape',
    driverPageMode: validDriverModes.includes(merged.driverPageMode) ? merged.driverPageMode : d.driverPageMode,
    rotation: [0, 90, 180, 270].includes(Number(merged.rotation)) ? Number(merged.rotation) : 0,
    baseFontPx: clamp(merged.baseFontPx, 9, 24, d.baseFontPx),
    fontFamily: FONT_FAMILIES.some(f => f.value === merged.fontFamily) ? merged.fontFamily : d.fontFamily,
    boldText: merged.boldText !== false,
    marginTopMm: clamp(merged.marginTopMm, 0, 30, d.marginTopMm),
    marginRightMm: clamp(merged.marginRightMm, 0, 30, d.marginRightMm),
    marginBottomMm: clamp(merged.marginBottomMm, 0, 30, d.marginBottomMm),
    marginLeftMm: clamp(merged.marginLeftMm, 0, 30, d.marginLeftMm),
    fitToPage: merged.fitToPage !== false,
  };
};

const storageKey = (userId) => `${STORAGE_PREFIX}${userId || 'default'}`;

export const loadInvoicePrintSettings = (userId) => {
  try {
    if (userId) localStorage.setItem(LAST_ACTIVE_USER_KEY, String(userId));
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return { ...DEFAULT_INVOICE_PRINT_SETTINGS };
    return sanitizeInvoicePrintSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_INVOICE_PRINT_SETTINGS };
  }
};

/** Charge automatiquement les réglages de l'utilisateur courant si aucun objet settings n'est fourni. */
export const loadActiveInvoicePrintSettings = () => {
  try {
    const activeUid = localStorage.getItem(LAST_ACTIVE_USER_KEY) || 'default';
    return loadInvoicePrintSettings(activeUid);
  } catch {
    return { ...DEFAULT_INVOICE_PRINT_SETTINGS };
  }
};

export const saveInvoicePrintSettings = (userId, settings) => {
  const clean = sanitizeInvoicePrintSettings(settings);
  try {
    if (userId) localStorage.setItem(LAST_ACTIVE_USER_KEY, String(userId));
    localStorage.setItem(storageKey(userId), JSON.stringify(clean));
  } catch {
    /* stockage plein ou bloqué */
  }
  try {
    window.dispatchEvent(new CustomEvent(PRINT_SETTINGS_EVENT, { detail: { userId } }));
  } catch {
    /* non bloquant */
  }
  return clean;
};

export const resetInvoicePrintSettings = (userId) => {
  try {
    localStorage.removeItem(storageKey(userId));
  } catch {
    /* non bloquant */
  }
  try {
    window.dispatchEvent(new CustomEvent(PRINT_SETTINGS_EVENT, { detail: { userId } }));
  } catch {
    /* non bloquant */
  }
  return { ...DEFAULT_INVOICE_PRINT_SETTINGS };
};

/**
 * Dimensions de la zone facture LOGIQUE (le sens dans lequel on lit la facture), en mm.
 * « Horizontal (landscape) » : le grand côté (210 mm = 21 cm) est horizontal (de gauche à droite)
 * et le petit côté (120 mm = 12 cm) est la hauteur.
 */
export const getSheetDimensionsMm = (settings) => {
  const s = sanitizeInvoicePrintSettings(settings);
  const preset = PAPER_PRESETS[s.paperPreset];
  const baseW = s.paperPreset === 'custom' ? s.customWidthMm : preset.width;
  const baseH = s.paperPreset === 'custom' ? s.customHeightMm : preset.height;
  const long = Math.max(baseW, baseH);
  const short = Math.min(baseW, baseH);
  if (s.paperPreset === 'ticket_80') return { width: baseW, height: baseH };
  return s.orientation === 'portrait'
    ? { width: short, height: long }
    : { width: long, height: short };
};

/** Dimensions physiques de la feuille après rotation éventuelle de 90° / 270°. */
export const getPhysicalPageMm = (settings) => {
  const s = sanitizeInvoicePrintSettings(settings);
  const sheet = getSheetDimensionsMm(s);
  return s.rotation === 90 || s.rotation === 270
    ? { width: sheet.height, height: sheet.width }
    : { width: sheet.width, height: sheet.height };
};
