/**
 * Paramètres d'impression dédiés aux Bons d'entrée de marchandise — sauvegardés par utilisateur (localStorage).
 * Format par défaut : A5 personnalisé 20 cm de largeur × 13 cm de hauteur (200 mm × 130 mm).
 */
import { DRIVER_PAGE_MODES, FONT_FAMILIES } from './printSettings';

export const STOCK_ENTRY_PAPER_PRESETS = {
  a5_20x13: { label: 'A5 Bon d\'entrée — 20 × 13 cm (par défaut)', width: 200, height: 130 },
  continuous_21x12: { label: 'Papier continu — 21 × 12 cm', width: 210, height: 120 },
  a5_standard: { label: 'A5 standard — 21 × 14,8 cm', width: 210, height: 148 },
  a4: { label: 'A4 — 29,7 × 21 cm', width: 297, height: 210 },
  custom: { label: 'Dimensions personnalisées (en cm)…', width: 200, height: 130 },
};

export const DEFAULT_STOCK_ENTRY_PRINT_SETTINGS = {
  paperPreset: 'a5_20x13',
  customWidthMm: 200,
  customHeightMm: 130,
  orientation: 'landscape',
  driverPageMode: 'tractor_portrait',
  rotation: 0,
  baseFontPx: 11,
  minFontPx: 7,
  fontFamily: 'Arial, Helvetica, sans-serif',
  boldText: true,
  marginTopMm: 1,
  marginRightMm: 4,
  marginBottomMm: 2,
  marginLeftMm: 4,
  fitToPage: true,
};

const STORAGE_PREFIX = 'stockEntryPrintSettings:v2:';
const LAST_USER_KEY = 'stockEntryPrintSettings:activeUserId';

const clamp = (n, min, max, fallback) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
};

export const sanitizeStockEntryPrintSettings = (raw = {}) => {
  const s = { ...DEFAULT_STOCK_ENTRY_PRINT_SETTINGS, ...(raw || {}) };
  if (!STOCK_ENTRY_PAPER_PRESETS[s.paperPreset]) s.paperPreset = DEFAULT_STOCK_ENTRY_PRINT_SETTINGS.paperPreset;
  s.customWidthMm = clamp(s.customWidthMm, 50, 420, 200);
  s.customHeightMm = clamp(s.customHeightMm, 50, 420, 130);
  s.orientation = s.orientation === 'portrait' ? 'portrait' : 'landscape';
  if (!DRIVER_PAGE_MODES.some((m) => m.value === s.driverPageMode)) {
    s.driverPageMode = DEFAULT_STOCK_ENTRY_PRINT_SETTINGS.driverPageMode;
  }
  s.rotation = [0, 90, 180, 270].includes(Number(s.rotation)) ? Number(s.rotation) : 0;
  s.baseFontPx = clamp(s.baseFontPx, 7, 20, 11);
  s.minFontPx = clamp(s.minFontPx, 5, s.baseFontPx, Math.min(7, s.baseFontPx));
  if (!FONT_FAMILIES.some((f) => f.value === s.fontFamily)) {
    s.fontFamily = DEFAULT_STOCK_ENTRY_PRINT_SETTINGS.fontFamily;
  }
  s.boldText = Boolean(s.boldText);
  s.marginTopMm = clamp(s.marginTopMm, 0, 25, 1);
  s.marginRightMm = clamp(s.marginRightMm, 0, 25, 4);
  s.marginBottomMm = clamp(s.marginBottomMm, 0, 25, 2);
  s.marginLeftMm = clamp(s.marginLeftMm, 0, 25, 4);
  s.fitToPage = s.fitToPage !== false;
  return s;
};

const getStorageKey = (userId) => `${STORAGE_PREFIX}${userId || 'default'}`;

export const loadStockEntryPrintSettings = (userId) => {
  try {
    const id = userId || localStorage.getItem(LAST_USER_KEY) || 'default';
    const raw = localStorage.getItem(getStorageKey(id));
    if (!raw) return { ...DEFAULT_STOCK_ENTRY_PRINT_SETTINGS };
    return sanitizeStockEntryPrintSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_STOCK_ENTRY_PRINT_SETTINGS };
  }
};

export const saveStockEntryPrintSettings = (userId, settings) => {
  const clean = sanitizeStockEntryPrintSettings(settings);
  try {
    const id = userId || 'default';
    localStorage.setItem(LAST_USER_KEY, String(id));
    localStorage.setItem(getStorageKey(id), JSON.stringify(clean));
  } catch {
    // ignore quota errors
  }
  return clean;
};

export const getStockEntrySheetMm = (settings) => {
  const s = sanitizeStockEntryPrintSettings(settings);
  const preset = STOCK_ENTRY_PAPER_PRESETS[s.paperPreset] || STOCK_ENTRY_PAPER_PRESETS.a5_20x13;
  const rawW = s.paperPreset === 'custom' ? s.customWidthMm : preset.width;
  const rawH = s.paperPreset === 'custom' ? s.customHeightMm : preset.height;
  const longSide = Math.max(rawW, rawH);
  const shortSide = Math.min(rawW, rawH);
  return s.orientation === 'landscape'
    ? { width: longSide, height: shortSide }
    : { width: shortSide, height: longSide };
};

export const getStockEntryPhysicalPageMm = (settings) => {
  const s = sanitizeStockEntryPrintSettings(settings);
  const sheet = getStockEntrySheetMm(s);
  return s.rotation === 90 || s.rotation === 270
    ? { width: sheet.height, height: sheet.width }
    : sheet;
};

const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const fmtDate = (value) => {
  if (!value) return new Date().toLocaleDateString('fr-FR');
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString('fr-FR');
};

/**
 * Construit le document HTML complet du Bon d'entrée (format 20 × 13 cm par défaut,
 * en-tête entreprise centré + ligne d'infos centrée sans cadres + tableau + signatures).
 */
export const buildStockEntryPrintDocument = (data, settingsInput, opts = {}) => {
  const { autoPrint = true, title = "Bon d'entrée de marchandise" } = opts;
  const s = sanitizeStockEntryPrintSettings(settingsInput || loadStockEntryPrintSettings());
  const sheet = getStockEntrySheetMm(s);
  const page = getStockEntryPhysicalPageMm(s);
  const strong = s.boldText ? 800 : 700;
  const regular = s.boldText ? 600 : 400;
  const minK = Math.max(0.35, Math.min(1, s.minFontPx / s.baseFontPx));

  let atPageRule = `@page { size: portrait; margin: 0; }`;
  if (s.driverPageMode === 'exact_size') {
    atPageRule = `@page { size: ${page.width}mm ${page.height}mm; margin: 0; }`;
  } else if (s.driverPageMode === 'browser_choice') {
    atPageRule = `@page { margin: 0; }`;
  }

  let placement = 'top:0;left:0;';
  let transform = 'none';
  let origin = 'top left';
  if (s.rotation === 90) {
    placement = `top:0;left:${page.width}mm;`;
    transform = 'rotate(90deg)';
  } else if (s.rotation === 270) {
    placement = `top:${page.height}mm;left:0;`;
    transform = 'rotate(-90deg)';
  } else if (s.rotation === 180) {
    transform = 'rotate(180deg)';
    origin = 'center center';
  }

  const {
    companySettings = {},
    storeName = 'STOCK EXPERT',
    supplier = 'Non spécifié',
    noteNumber = 'N/A',
    date,
    status,
    cancelledAt,
    cancelledBy,
    items = [],
    summary = { totalCost: 0, totalMinSelling: 0, totalProfit: 0 },
    getMinPrice,
    getDesignation,
    formatPrice = (v) => `${Number(v || 0).toLocaleString('fr-FR')} FCFA`,
  } = data || {};

  const rowsHtml = items.map((item) => {
    const qty = Number(item.quantity || 0);
    const cost = Number(item.cost || 0);
    const minSelling = typeof getMinPrice === 'function' ? Number(getMinPrice(item) || 0) : Number(item.minSellingPrice || 0);
    const displayLabel = (typeof getDesignation === 'function' ? getDesignation(item) : (item.designation || '')) || item.name || '';
    const totalCostLine = Math.round(qty * cost * 100) / 100;
    const totalSellLine = Math.round(qty * minSelling * 100) / 100;
    const lineProfit = Math.round((totalSellLine - totalCostLine) * 100) / 100;

    return `
      <tr>
        <td style="font-weight:${strong};text-align:left;">${esc(displayLabel)}</td>
        <td style="text-align:center;white-space:nowrap;">${esc(qty)}</td>
        <td style="text-align:right;white-space:nowrap;">${esc(formatPrice(cost))}</td>
        <td style="text-align:right;font-weight:${strong};white-space:nowrap;">${esc(formatPrice(totalCostLine))}</td>
        <td style="text-align:right;white-space:nowrap;">${esc(formatPrice(minSelling))}</td>
        <td style="text-align:right;font-weight:${strong};white-space:nowrap;">${esc(`${lineProfit >= 0 ? '+' : ''}${formatPrice(lineProfit)}`)}</td>
      </tr>
    `;
  }).join('');

  const cancelledHtml = status === 'cancelled'
    ? `<div style="border:1.5px dashed #000;padding:calc(3px * var(--inv-k)) calc(8px * var(--inv-k));margin-bottom:calc(6px * var(--inv-k));text-align:center;font-weight:900;font-size:calc(var(--inv-fs) * 0.92);text-transform:uppercase;">
        ⚠ CE BON D'ENTRÉE A ÉTÉ ANNULÉ${cancelledAt ? ` LE ${esc(fmtDate(cancelledAt))}` : ''}${cancelledBy ? ` PAR ${esc(String(cancelledBy).toUpperCase())}` : ''}
      </div>`
    : '';

  const pageHeightCss = s.fitToPage ? `${Math.max(40, page.height - 1)}mm` : 'auto';
  const sheetHeightCss = s.fitToPage ? `${Math.max(40, sheet.height - 1)}mm` : 'auto';

  const script = `
    (function () {
      function fit() {
        var sheetEl = document.getElementById('sheet');
        var inner = document.getElementById('inner');
        if (!sheetEl || !inner) return;
        var root = inner.querySelector('.inv-root');
        var fitEnabled = ${s.fitToPage ? 'true' : 'false'};
        inner.style.transform = 'none';
        inner.style.width = '100%';
        if (root) root.style.setProperty('--inv-k', '1');
        if (!fitEnabled) return;
        var cs = window.getComputedStyle(sheetEl);
        var availH = sheetEl.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
        if (availH <= 0) return;
        if (inner.offsetHeight <= availH) return;

        if (root) {
          var lo = ${minK}, hi = 1;
          root.style.setProperty('--inv-k', String(lo));
          if (inner.offsetHeight <= availH) {
            for (var j = 0; j < 12; j++) {
              var mid = (lo + hi) / 2;
              root.style.setProperty('--inv-k', String(mid));
              if (inner.offsetHeight <= availH) lo = mid; else hi = mid;
            }
            root.style.setProperty('--inv-k', String(lo));
            return;
          }
        }

        var z = 1;
        for (var i = 0; i < 6; i++) {
          inner.style.width = (100 / z) + '%';
          var h = inner.offsetHeight;
          if (!h) break;
          var next = Math.min(1, availH / h);
          if (Math.abs(next - z) < 0.002) { z = next; break; }
          z = next;
        }
        z = Math.max(0.42, z);
        inner.style.width = (100 / z) + '%';
        inner.style.transformOrigin = 'top left';
        inner.style.transform = z < 1 ? 'scale(' + z + ')' : 'none';
      }
      window.addEventListener('load', function () {
        fit();
        ${autoPrint ? `setTimeout(function () { fit(); window.focus(); window.print(); setTimeout(function () { window.close(); }, 250); }, 250);` : ''}
      });
    })();
  `;

  return `<!DOCTYPE html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <title>${esc(title)}</title>
    <style>
      ${atPageRule}
      * {
        box-sizing: border-box;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      html, body {
        margin: 0;
        padding: 0;
        background: #ffffff;
        color: #000000 !important;
      }
      .page {
        position: relative;
        width: ${page.width}mm;
        height: ${pageHeightCss};
        ${s.fitToPage ? 'overflow: hidden;' : ''}
        background: #ffffff;
      }
      #sheet {
        position: absolute;
        ${placement}
        width: ${sheet.width}mm;
        height: ${sheetHeightCss};
        padding: ${s.marginTopMm}mm ${s.marginRightMm}mm ${s.marginBottomMm}mm ${s.marginLeftMm}mm;
        ${s.fitToPage ? 'overflow: hidden;' : ''}
        transform: ${transform};
        transform-origin: ${origin};
        font-family: ${s.fontFamily};
        font-weight: ${regular};
        color: #000000 !important;
        text-rendering: geometricPrecision;
      }
      #inner, #inner * { color: #000000 !important; }
      .se-table {
        width: 100%;
        table-layout: fixed;
        border-collapse: collapse;
        font-size: calc(var(--inv-fs) * 0.9);
      }
      .se-table th, .se-table td {
        border: 1px solid #000;
        padding: calc(2px * var(--inv-k)) calc(3.5px * var(--inv-k));
        line-height: 1.15;
        overflow-wrap: break-word;
      }
      .se-table th {
        background: #f0f0f0;
        font-weight: 800;
        font-size: calc(var(--inv-fs) * 0.84);
      }
      @media print {
        ${s.fitToPage ? `
        html, body {
          width: ${page.width}mm !important;
          height: ${pageHeightCss} !important;
          max-height: ${pageHeightCss} !important;
          overflow: hidden !important;
        }` : ''}
      }
    </style>
  </head>
  <body>
    <div class="page">
      <div id="sheet">
        <div id="inner">
          <div class="inv-root" style="--inv-k:1;--inv-fs:calc(${s.baseFontPx}px * var(--inv-k));width:100%;">
            <!-- En-tête Entreprise centré (sans vide inutile au-dessus) -->
            <div style="text-align:center;border-bottom:2px solid #000;padding-bottom:calc(3px * var(--inv-k));margin-bottom:calc(4px * var(--inv-k));">
              <div style="font-size:calc(var(--inv-fs) * 1.38);font-weight:900;text-transform:uppercase;letter-spacing:0.4px;line-height:1.1;margin:0;">
                ${esc(companySettings?.name || 'GROUPE T. GRAND ZANGUE')}
              </div>
              ${companySettings?.activity ? `<div style="font-size:calc(var(--inv-fs) * 0.8);font-weight:${strong};text-transform:uppercase;line-height:1.12;margin-top:calc(1px * var(--inv-k));">${esc(companySettings.activity)}</div>` : ''}
              <div style="font-size:calc(var(--inv-fs) * 0.8);line-height:1.15;margin-top:calc(1px * var(--inv-k));">
                ${companySettings?.phones ? `<span style="margin-right:12px;">Tél : <strong>${esc(companySettings.phones)}</strong></span>` : ''}
                ${companySettings?.ncc ? `<span style="margin-right:12px;">NIU : <strong>${esc(companySettings.ncc)}</strong></span>` : ''}
                ${companySettings?.rccm ? `<span>RCCM : <strong>${esc(companySettings.rccm)}</strong></span>` : ''}
              </div>
              <div style="margin-top:calc(3px * var(--inv-k));font-size:calc(var(--inv-fs) * 1.06);font-weight:900;text-transform:uppercase;letter-spacing:0.6px;line-height:1.1;">
                BON D'ENTRÉE DE MARCHANDISE
              </div>
              <div style="font-size:calc(var(--inv-fs) * 0.78);line-height:1.1;">
                Document de réception de stock — Magasin : <strong>${esc(storeName)}</strong>
              </div>
            </div>

            ${cancelledHtml}

            <!-- Informations du bon sur une seule ligne centrée et espacée (sans cadres) -->
            <div style="text-align:center;margin-bottom:calc(4px * var(--inv-k));font-size:calc(var(--inv-fs) * 0.88);line-height:1.15;">
              <span style="margin-right:14px;">Fournisseur : <strong>${esc(supplier || 'Non spécifié')}</strong></span>
              <span style="margin-right:14px;">N° Bon Livraison : <strong>${esc(noteNumber || 'N/A')}</strong></span>
              <span style="margin-right:14px;">Date : <strong>${esc(fmtDate(date))}</strong></span>
              <span>Magasin : <strong>${esc(storeName)}</strong></span>
            </div>

            <!-- Tableau Articles & Totaux (colonne Désignation élargie à 42% pour éviter les retours à la ligne excessifs) -->
            <table class="se-table">
              <colgroup>
                <col style="width:42%;" />
                <col style="width:6%;" />
                <col style="width:13%;" />
                <col style="width:14%;" />
                <col style="width:12%;" />
                <col style="width:13%;" />
              </colgroup>
              <thead>
                <tr>
                  <th style="text-align:left;">Désignation de l'Article</th>
                  <th style="text-align:center;">Qté</th>
                  <th style="text-align:right;">P.U. Achat</th>
                  <th style="text-align:right;">Total Achat</th>
                  <th style="text-align:right;">Prix Min.</th>
                  <th style="text-align:right;">Bénéfice</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
                <tr style="border-top:2px solid #000;">
                  <td colspan="4" style="text-align:right;font-weight:800;text-transform:uppercase;">TOTAL PRIX D'ACHAT :</td>
                  <td colspan="2" style="text-align:right;font-weight:900;white-space:nowrap;">${esc(formatPrice(summary.totalCost))}</td>
                </tr>
                <tr>
                  <td colspan="4" style="text-align:right;font-weight:800;text-transform:uppercase;">TOTAL PRIX MINIMUM DE VENTE :</td>
                  <td colspan="2" style="text-align:right;font-weight:900;white-space:nowrap;">${esc(formatPrice(summary.totalMinSelling))}</td>
                </tr>
                <tr>
                  <td colspan="4" style="text-align:right;font-weight:900;text-transform:uppercase;">BÉNÉFICE ESTIMÉ (VENTE MIN. − ACHAT) :</td>
                  <td colspan="2" style="text-align:right;font-weight:900;white-space:nowrap;">${esc(`${summary.totalProfit >= 0 ? '+' : ''}${formatPrice(summary.totalProfit)}`)}</td>
                </tr>
              </tbody>
            </table>

            <!-- Signatures -->
            <table style="width:100%;border-collapse:collapse;margin-top:calc(8px * var(--inv-k));font-size:calc(var(--inv-fs) * 0.84);">
              <tr>
                <td style="width:50%;text-align:center;vertical-align:top;">
                  <div style="font-weight:800;text-decoration:underline;">Le Chef d'Agence</div>
                  <div style="margin-top:calc(16px * var(--inv-k));font-size:calc(var(--inv-fs) * 0.74);">(Signature et Cachet)</div>
                </td>
                <td style="width:50%;text-align:center;vertical-align:top;">
                  <div style="font-weight:800;text-decoration:underline;">Le Chef Magasinier</div>
                  <div style="margin-top:calc(16px * var(--inv-k));font-size:calc(var(--inv-fs) * 0.74);">(Signature et Cachet)</div>
                </td>
              </tr>
            </table>
          </div>
        </div>
      </div>
    </div>
    <script>${script}</script>
  </body>
</html>`;
};

export const printStockEntryWithSettings = (data, settingsInput, opts = {}) => {
  const printWindow = window.open('', '_blank', 'width=900,height=640');
  if (!printWindow) return;
  const html = buildStockEntryPrintDocument(data, settingsInput, { autoPrint: true, ...opts });
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
};
