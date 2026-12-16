import {
  getPhysicalPageMm,
  getSheetDimensionsMm,
  loadActiveInvoicePrintSettings,
  sanitizeInvoicePrintSettings,
} from './printSettings';

/**
 * Construit le document HTML complet d'une facture, prêt à être imprimé ou prévisualisé.
 *
 * Points clés :
 * - Par défaut (`driverPageMode = 'tractor_portrait'`), envoie `@page { size: portrait; margin: 0; }`
 *   tout en cadrant la facture sur exactement `210mm × 120mm` (21 cm de large × 12 cm de haut) :
 *   cela évite que les pilotes Windows d'imprimantes matricielles à papier continu (Epson LX/LQ, OKI…)
 *   ne tournent la facture de 90° à la verticale comme le faisait `size: A5 landscape`.
 * - En mode `'exact_size'`, envoie `@page { size: <largeur>mm <hauteur>mm; margin: 0; }` pour les
 *   imprimantes laser / jet d'encre A5 ou A4.
 * - En mode `'browser_choice'`, n'impose pas `size` dans `@page` afin de laisser le menu
 *   Portrait / Paysage déverrouillé dans la fenêtre d'impression du navigateur.
 * - Texte et bordures forcés en `#000000` (noir 100 %) pour maximiser la lisibilité même si l'encre est faible.
 */
export const buildInvoicePrintDocument = (innerHtml, settingsInput, opts = {}) => {
  const { autoPrint = true, title = 'Impression Facture', preview = false } = opts;
  const baseSettings = settingsInput || loadActiveInvoicePrintSettings();
  const s = sanitizeInvoicePrintSettings(baseSettings);
  const sheet = getSheetDimensionsMm(s);
  const page = getPhysicalPageMm(s);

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

  const fontWeight = s.boldText ? 600 : 400;

  const minK = Math.max(0.3, Math.min(1, s.minFontPx / s.baseFontPx));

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

        // Étape 1 : réduire d'abord police ET espacements proportionnellement (texte net, pas de zoom)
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

        // Étape 2 (dernier recours) : réduction d'échelle pour ne jamais déborder de la feuille
        var z = 1;
        for (var i = 0; i < 6; i++) {
          inner.style.width = (100 / z) + '%';
          var h = inner.offsetHeight;
          if (!h) break;
          var next = Math.min(1, availH / h);
          if (Math.abs(next - z) < 0.002) { z = next; break; }
          z = next;
        }
        z = Math.max(0.45, z);
        inner.style.width = (100 / z) + '%';
        inner.style.transformOrigin = 'top left';
        inner.style.transform = z < 1 ? 'scale(' + z + ')' : 'none';
      }
      window.addEventListener('load', function () {
        fit();
        ${autoPrint ? `setTimeout(function () { window.focus(); window.print(); setTimeout(function () { window.close(); }, 250); }, 300);` : ''}
      });
    })();
  `;

  return `<!DOCTYPE html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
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
        background: ${preview ? '#e5e7eb' : '#ffffff'};
        color: #000000 !important;
      }
      .page {
        position: relative;
        width: ${page.width}mm;
        height: ${page.height}mm;
        overflow: hidden;
        background: #ffffff;
        page-break-inside: avoid;
        break-inside: avoid;
        page-break-after: avoid;
        break-after: avoid;
      }
      #sheet {
        position: absolute;
        ${placement}
        width: ${sheet.width}mm;
        height: ${sheet.height}mm;
        padding: ${s.marginTopMm}mm ${s.marginRightMm}mm ${s.marginBottomMm}mm ${s.marginLeftMm}mm;
        overflow: hidden;
        transform: ${transform};
        transform-origin: ${origin};
        font-family: ${s.fontFamily};
        font-weight: ${fontWeight};
        color: #000000 !important;
        text-rendering: geometricPrecision;
        -webkit-font-smoothing: none;
      }
      #inner { width: 100%; }
      #inner, #inner * { color: #000000 !important; }
      @media print {
        html, body { background: #ffffff; }
      }
    </style>
  </head>
  <body>
    <div class="page">
      <div id="sheet"><div id="inner">${innerHtml}</div></div>
    </div>
    <script>${script}</script>
  </body>
</html>`;
};

/**
 * Imprime la facture affichée dans l'élément `elementId` en appliquant automatiquement
 * les réglages sauvegardés par l'utilisateur sur son espace de travail.
 */
export const printInvoice = (elementId, settings) => {
  const content = document.getElementById(elementId);
  if (!content) return;

  const effectiveSettings = settings || loadActiveInvoicePrintSettings();
  const clone = content.cloneNode(true);
  clone.style.padding = '0';
  clone.style.margin = '0';
  clone.removeAttribute('id');

  const printWindow = window.open('', '_blank', 'width=920,height=660');
  if (!printWindow) return;

  const html = buildInvoicePrintDocument(clone.outerHTML, effectiveSettings, { autoPrint: true });
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
};

/** Imprime directement un fragment HTML déjà construit (bouton « Imprimer un essai » dans les réglages). */
export const printInvoiceHtml = (innerHtml, settings) => {
  const effectiveSettings = settings || loadActiveInvoicePrintSettings();
  const printWindow = window.open('', '_blank', 'width=920,height=660');
  if (!printWindow) return;
  const html = buildInvoicePrintDocument(innerHtml, effectiveSettings, { autoPrint: true });
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
};
