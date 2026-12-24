import React from 'react';
import { useStores, useUsers, useSettings, useProducts } from '../../hooks';
import useInvoicePrintSettings from '../../hooks/useInvoicePrintSettings';
import { sanitizeInvoicePrintSettings } from '../../utils/printSettings';
import { isPreorderItem } from '../../utils/preorderRules';

// Convertit un montant en lettres (français, FCFA) — gère positifs, négatifs et décimales sans erreur
export const numberToWords = (num) => {
  const parsed = Number(num);
  if (!Number.isFinite(parsed) || parsed === 0) return 'Zéro franc CFA';

  const isNegative = parsed < 0;
  const absVal = Math.abs(parsed);
  const intPart = Math.floor(absVal);
  const decPart = Math.round((absVal - intPart) * 100);

  const ones = ['', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf',
    'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
  const tens = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt'];

  const convertInt = (n) => {
    const val = Math.floor(Math.max(0, Number(n) || 0));
    if (val === 0) return 'zéro';
    if (val < 20) return ones[val] || '';
    if (val < 100) {
      const t = Math.floor(val / 10);
      const o = val % 10;
      if (t === 7 || t === 9) {
        return tens[t] + (o === 1 && t === 7 ? '-et-' : '-') + ones[o + 10];
      }
      if (o === 0) return tens[t] + (t === 8 ? 's' : '');
      return tens[t] + (o === 1 && t !== 8 ? '-et-' : '-') + ones[o];
    }
    if (val < 1000) {
      const h = Math.floor(val / 100);
      const r = val % 100;
      const centWord = h > 1 && r === 0 ? 'cents' : 'cent';
      return (h > 1 ? ones[h] + ' ' : '') + centWord + (r > 0 ? ' ' + convertInt(r) : '');
    }
    if (val < 1000000) {
      const th = Math.floor(val / 1000);
      const r = val % 1000;
      return (th > 1 ? convertInt(th) + ' ' : '') + 'mille' + (r > 0 ? ' ' + convertInt(r) : '');
    }
    if (val < 1000000000) {
      const m = Math.floor(val / 1000000);
      const r = val % 1000000;
      return convertInt(m) + ' million' + (m > 1 ? 's' : '') + (r > 0 ? ' ' + convertInt(r) : '');
    }
    const b = Math.floor(val / 1000000000);
    const r = val % 1000000000;
    return convertInt(b) + ' milliard' + (b > 1 ? 's' : '') + (r > 0 ? ' ' + convertInt(r) : '');
  };

  let words = convertInt(intPart);
  if (decPart > 0) {
    const cleanDec = decPart % 10 === 0 ? decPart / 10 : decPart;
    words += ` virgule ${convertInt(cleanDec)}`;
  }
  const prefix = isNegative ? 'Avoir de ' : '';
  const full = `${prefix}${words}`;
  return full.charAt(0).toUpperCase() + full.slice(1) + ' francs CFA';
};


const fmtMoney = (v) => Number(v || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2 });
const fmtQty = (v) => {
  const n = Number(v || 0);
  return Number.isInteger(n) ? String(n) : n.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
};

/**
 * Facture imprimable (format libre : papier continu 21 × 12 cm par défaut).
 *
 * - Toutes les tailles dérivent de la « taille de police » de base réglée par l'utilisateur,
 *   multipliée par l'échelle propre à chaque module (entreprise, client, tableau, totaux…).
 * - Tous les espacements (px) sont multipliés par `--inv-k` : au moment de l'impression, si la
 *   facture contient beaucoup de lignes, le script d'impression réduit `--inv-k` (police ET espaces)
 *   jusqu'à ce que tout tienne sur la feuille, sans zoom flou.
 * - Tous les textes et traits sont en noir pur pour rester lisibles même si l'encre baisse.
 */
const InvoicePrintTemplate = ({ sale, settingsOverride = null, padded = true }) => {
  const { stores } = useStores();
  const { allCashierProducts } = useUsers();
  const { allProducts } = useProducts();
  const { companySettings } = useSettings();
  const { settings: userSettings } = useInvoicePrintSettings();
  if (!sale) return null;

  const cfg = sanitizeInvoicePrintSettings(settingsOverride || userSettings);
  const L = cfg.layout;
  const base = cfg.baseFontPx;
  const strong = cfg.boldText ? 800 : 700;
  const regular = cfg.boldText ? 600 : 400;
  const INK = '#000';
  const line = (px) => `${px}px solid ${INK}`;
  // Police d'un module : base × échelle du module × multiplicateur de l'élément
  const F = (scale = 100) => (m = 1) => `calc(var(--inv-fs) * ${Math.round(m * scale) / 100})`;
  // Espacement en px, réduit automatiquement avec la police si nécessaire
  const S = (px) => `calc(${Number(px) || 0}px * var(--inv-k))`;

  const fComp = F(L.company.fontScale);
  const fCli = F(L.client.fontScale);
  const fBar = F(L.titleBar.fontScale);
  const fTab = F(L.table.fontScale);
  const fTot = F(L.totals.fontScale);
  const fFoot = F(L.footer.fontScale);

  const T = L.table;
  const colSum = T.colRef + T.colDesignation + T.colQty + T.colPrice + T.colTotal;
  const colW = (v) => `${((v / colSum) * 100).toFixed(2)}%`;

  const thCell = {
    padding: `${S(T.headPadY)} ${S(T.cellPadX)}`,
    fontWeight: 800,
    fontSize: fTab(0.95),
    color: INK,
    background: '#fff',
    borderTop: line(2),
    borderBottom: line(2),
    overflowWrap: 'anywhere',
  };
  const tdCell = {
    padding: `${S(T.rowPadY)} ${S(T.cellPadX)}`,
    fontSize: fTab(1),
    fontWeight: regular,
    color: INK,
    borderBottom: line(1),
    overflowWrap: 'anywhere',
    verticalAlign: 'middle',
  };

  const date = new Date(sale.date);
  const dateStr = date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  const timeStr = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const netTotal = sale.total || 0;
  const amountInWords = numberToWords(netTotal);
  const items = sale.items || [];

  const saleStore = stores.find(s => String(s.id) === String(sale.storeId));
  // Sans magasin identifié, pas de mention d'agence : en inventer une
  // désignerait un point de vente qui n'est pas celui de la facture.
  const agencyName = saleStore ? `AGENCE ${saleStore.name.toUpperCase()}` : '';

  const hasDue = sale.amountDue > 0 || sale.paymentStatus === 'partial' || sale.paymentStatus === 'unpaid';
  const totPad = `${S(L.totals.padY)} ${S(6)}`;

  return (
    <div
      id="invoice-print-area"
      className="inv-root"
      style={{
        '--inv-k': 1,
        '--inv-fs': `calc(${base}px * var(--inv-k))`,
        fontFamily: cfg.fontFamily,
        fontSize: 'var(--inv-fs)',
        fontWeight: regular,
        color: INK,
        background: '#fff',
        width: '100%',
        padding: padded ? '10px' : 0,
        boxSizing: 'border-box',
        lineHeight: 1.2,
      }}
    >
      {sale.status === 'cancelled' && (
        <div style={{
          border: line(2),
          borderStyle: 'dashed',
          color: INK,
          textAlign: 'center',
          fontWeight: 900,
          fontSize: F(100)(1.1),
          padding: `${S(2)} ${S(8)}`,
          marginBottom: S(3),
          textTransform: 'uppercase',
          letterSpacing: '1px',
        }}>
          ⚠ FACTURE ANNULÉE
        </div>
      )}
      {sale.type === 'return' && (
        <div style={{
          border: line(2),
          color: INK,
          textAlign: 'center',
          fontWeight: 900,
          fontSize: F(100)(1),
          padding: `${S(2)} ${S(8)}`,
          marginBottom: S(3),
          textTransform: 'uppercase',
          letterSpacing: '0.6px',
        }}>
          FACTURE DE RETOUR / AVOIR CLIENT {sale.originalInvoiceNumber ? `— SUR FACTURE #${sale.originalInvoiceNumber}` : ''}
        </div>
      )}

      {/* ── EN-TÊTE : ENTREPRISE | CLIENT ── */}
      <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', borderBottom: line(2), marginBottom: S(L.header.gapAfter) }}>
        <tbody>
          <tr>
            <td style={{ padding: `${S(L.header.padY)} ${S(6)}`, verticalAlign: 'top', width: `${L.company.widthPct}%`, borderRight: line(2), overflowWrap: 'anywhere' }}>
              <div style={{ fontWeight: 900, fontSize: fComp(L.company.nameScale / 100), color: INK }}>{companySettings?.name || ''}</div>
              {L.company.showActivity && companySettings?.activity && (
                <div style={{ fontSize: fComp(0.95), marginTop: S(L.company.lineGap), color: INK, fontWeight: strong }}>{companySettings.activity}</div>
              )}
              {L.company.showAgency && agencyName && (
                <div style={{ fontSize: fComp(0.95), marginTop: S(L.company.lineGap), fontWeight: 900, color: INK }}>{agencyName}</div>
              )}
              {L.company.showPhones && companySettings?.phones && (
                <div style={{ fontSize: fComp(0.95), marginTop: S(L.company.lineGap), color: INK, fontWeight: strong }}>TEL : {companySettings.phones}</div>
              )}
              {L.company.showIds && (companySettings?.ncc || companySettings?.rccm) && (
                <div style={{ fontSize: fComp(0.9), marginTop: S(L.company.lineGap + 1), display: 'flex', gap: S(14), flexWrap: 'wrap', color: INK, fontWeight: strong }}>
                  {companySettings?.ncc && <span>NIU : {companySettings.ncc}</span>}
                  {companySettings?.rccm && <span>RCC : {companySettings.rccm}</span>}
                </div>
              )}
            </td>
            <td style={{ padding: `${S(L.header.padY)} ${S(6)}`, paddingLeft: S(10), verticalAlign: 'top', overflowWrap: 'anywhere' }}>
              <div style={{ display: 'flex', gap: S(14), flexWrap: 'wrap', marginBottom: S(L.client.lineGap + 1), color: INK, fontWeight: strong, fontSize: fCli(1) }}>
                <span><strong style={{ fontWeight: 900 }}>Date :</strong> {dateStr}</span>
                <span>{timeStr}</span>
              </div>
              <div style={{ color: INK, fontSize: fCli(1) }}>
                <strong style={{ fontWeight: 900 }}>Client :</strong>
                <span style={{ marginLeft: S(6), fontWeight: 900, fontSize: fCli(1.1) }}>
                  {sale.customerName || 'CLIENT DIVERS'}
                </span>
              </div>
              {L.client.showPhone && sale.customerPhone && (
                <div style={{ fontSize: fCli(0.95), marginTop: S(L.client.lineGap), color: INK, fontWeight: strong }}>
                  Tél: {sale.customerPhone}
                </div>
              )}
            </td>
          </tr>
        </tbody>
      </table>

      {/* ── LIGNE FACTURE / N° / CAISSE ── */}
      {L.titleBar.visible && (
        <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', borderBottom: line(2), marginBottom: S(L.titleBar.gapAfter) }}>
          <tbody>
            <tr>
              <td style={{ padding: `${S(L.titleBar.padY)} ${S(4)}`, width: '30%' }}>
                <span style={{ fontWeight: 900, fontStyle: 'italic', fontSize: fBar(1.5), color: INK }}>Facture</span>
              </td>
              <td style={{ padding: `${S(L.titleBar.padY)} ${S(4)}`, width: '35%' }}>
                <span style={{ fontWeight: 900, fontSize: fBar(1.15), color: INK }}>N° : {sale.invoiceNumber || 'N/A'}</span>
              </td>
              <td style={{ padding: `${S(L.titleBar.padY)} ${S(4)}`, width: '35%' }}>
                <span style={{ fontWeight: 900, color: INK, fontSize: fBar(1) }}>CAISSE : </span>
                <span style={{ fontSize: fBar(1.05), fontWeight: strong, color: INK }}>{sale.cashier ? sale.cashier.split(' ')[0] : ''}</span>
              </td>
            </tr>
          </tbody>
        </table>
      )}

      {/* ── TABLEAU DES ARTICLES ── */}
      <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', marginBottom: S(T.gapAfter) }}>
        <colgroup>
          <col style={{ width: colW(T.colRef) }} />
          <col style={{ width: colW(T.colDesignation) }} />
          <col style={{ width: colW(T.colQty) }} />
          <col style={{ width: colW(T.colPrice) }} />
          <col style={{ width: colW(T.colTotal) }} />
        </colgroup>
        <thead>
          <tr>
            <th style={{ ...thCell, textAlign: 'left', borderRight: line(1) }}>Référence</th>
            <th style={{ ...thCell, textAlign: 'left', borderRight: line(1) }}>Désignation</th>
            <th style={{ ...thCell, textAlign: 'center', borderRight: line(1) }}>Qté</th>
            <th style={{ ...thCell, textAlign: 'right', borderRight: line(1) }}>Prix unitaire</th>
            <th style={{ ...thCell, textAlign: 'right' }}>Montant HT</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => {
            const catalogPool = (allProducts && allProducts.length > 0) ? allProducts : (allCashierProducts || []);
            const byId = item.productId
              ? (catalogPool.find(p => String(p.id) === String(item.productId)) || allCashierProducts?.find(p => String(p.id) === String(item.productId)))
              : null;
            const normName = String(item.name || '').toLowerCase().trim();
            const byNameWithDesig = normName
              ? (catalogPool.find(p => String(p.name || '').toLowerCase().trim() === normName && p.designation)
                || allCashierProducts?.find(p => String(p.name || '').toLowerCase().trim() === normName && p.designation))
              : null;
            const byName = normName
              ? (catalogPool.find(p => String(p.name || '').toLowerCase().trim() === normName)
                || allCashierProducts?.find(p => String(p.name || '').toLowerCase().trim() === normName))
              : null;
            const product = (byId?.designation ? byId : null) || byNameWithDesig || byId || byName;
            const finalDesignation = item.designation || product?.designation || item.name || '';
            const isPreorder = isPreorderItem(item);
            const itemStoreName = isPreorder
              ? 'En attente de réapprovisionnement'
              : (item.storeName || stores.find(s => String(s.id) === String(item.storeId))?.name || '');

            return (
              <tr key={idx}>
                <td style={{ ...tdCell, borderRight: line(1), fontWeight: strong }}>
                  {item.name || item.sku || `ART${String(item.productId || idx + 1).padStart(4, '0')}`}
                </td>
                <td style={{ ...tdCell, borderRight: line(1) }}>
                  <span style={{ fontWeight: 800 }}>{finalDesignation ? finalDesignation.toUpperCase() : ''}</span>
                  {isPreorder ? (
                    T.storeLine === 'newline' ? (
                      <div style={{ fontSize: fTab(0.8), marginTop: S(1), fontStyle: 'italic', fontWeight: strong }}>
                        (En attente de réapprovisionnement)
                      </div>
                    ) : (
                      <span style={{ fontSize: fTab(0.8), marginLeft: S(6), fontStyle: 'italic', fontWeight: strong }}>
                        (En attente de réapprovisionnement)
                      </span>
                    )
                  ) : (
                    <>
                      {itemStoreName && T.storeLine === 'inline' && (
                        <span style={{ fontSize: fTab(0.8), marginLeft: S(6), fontStyle: 'italic', fontWeight: regular }}>
                          ({itemStoreName})
                        </span>
                      )}
                      {itemStoreName && T.storeLine === 'newline' && (
                        <div style={{ fontSize: fTab(0.8), marginTop: S(1), fontStyle: 'italic', fontWeight: regular }}>
                          Magasin: {itemStoreName}
                        </div>
                      )}
                    </>
                  )}
                </td>
                <td style={{ ...tdCell, borderRight: line(1), textAlign: 'center', fontWeight: strong }}>
                  {fmtQty(item.quantity)}
                </td>
                <td style={{ ...tdCell, borderRight: line(1), textAlign: 'right', fontWeight: strong }}>
                  {fmtMoney(item.price)}
                </td>
                <td style={{ ...tdCell, textAlign: 'right', fontWeight: 800 }}>
                  {fmtMoney(item.price * item.quantity)}
                </td>
              </tr>
            );
          })}
          {/* Lignes vides de remplissage (nombre minimum réglable) */}
          {Array.from({ length: Math.max(0, T.minRows - items.length) }).map((_, i) => (
            <tr key={`empty-${i}`} style={{ height: `calc(var(--inv-fs) * 1.6)` }}>
              <td style={{ borderBottom: line(1), borderRight: line(1) }}></td>
              <td style={{ borderBottom: line(1), borderRight: line(1) }}></td>
              <td style={{ borderBottom: line(1), borderRight: line(1) }}></td>
              <td style={{ borderBottom: line(1), borderRight: line(1) }}></td>
              <td style={{ borderBottom: line(1) }}></td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* ── TOTAL ── */}
      <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', borderTop: line(2), marginTop: S(L.totals.gapBefore) }}>
        <colgroup>
          <col style={{ width: '50%' }} />
          <col style={{ width: '22%' }} />
          <col style={{ width: '28%' }} />
        </colgroup>
        <tbody>
          {/* Sous-total brut — affiché uniquement s'il y a une remise */}
          {sale.discount > 0 && (
            <tr>
              <td style={{ padding: totPad }}>&nbsp;</td>
              <td style={{ padding: totPad, textAlign: 'right', fontSize: fTot(0.95), fontWeight: strong, color: INK, borderLeft: line(1) }}>
                SOUS-TOTAL
              </td>
              <td style={{ padding: totPad, textAlign: 'right', fontSize: fTot(0.95), fontWeight: strong, color: INK, borderLeft: line(1) }}>
                {fmtMoney(sale.itemsTotal || (netTotal + sale.discount))} FCFA
              </td>
            </tr>
          )}
          {/* Ligne remise */}
          {sale.discount > 0 && (
            <tr>
              <td style={{ padding: totPad }}>&nbsp;</td>
              <td style={{ padding: totPad, textAlign: 'right', fontSize: fTot(0.95), fontWeight: 900, color: INK, borderLeft: line(1) }}>
                REMISE
                {sale.itemsTotal > 0
                  ? ` (${((sale.discount / sale.itemsTotal) * 100).toFixed(0)}%)`
                  : ''}
              </td>
              <td style={{ padding: totPad, textAlign: 'right', fontSize: fTot(0.95), fontWeight: 900, color: INK, borderLeft: line(1) }}>
                - {fmtMoney(sale.discount)} FCFA
              </td>
            </tr>
          )}
          {/* NET À PAYER / MONTANT AVOIR */}
          <tr style={{ borderTop: sale.discount > 0 ? line(1) : 'none' }}>
            <td style={{ padding: totPad, fontSize: fTot(0.95), fontStyle: 'italic', fontWeight: strong, color: INK, overflowWrap: 'anywhere' }}>
              {amountInWords}
            </td>
            <td style={{ padding: totPad, textAlign: 'right', fontWeight: 900, fontSize: fTot(1.05), color: INK, borderLeft: line(2) }}>
              {sale.type === 'return' ? 'TOTAL AVOIR / RETOUR' : 'NET A PAYER'}
            </td>
            <td style={{ padding: totPad, textAlign: 'right', fontWeight: 900, fontSize: fTot(1.3), color: INK, borderLeft: line(2) }}>
              {fmtMoney(netTotal)} FCFA
            </td>
          </tr>
          {hasDue && (
            <>
              <tr style={{ borderTop: line(1) }}>
                <td style={{ padding: totPad, fontSize: fTot(0.95), fontWeight: strong, color: INK }}>
                  Mode : {sale.paymentMethod || 'N/A'}
                </td>
                <td style={{ padding: totPad, textAlign: 'right', fontSize: fTot(0.95), color: INK, fontWeight: 900, borderLeft: line(2) }}>
                  DÉJÀ PAYÉ
                </td>
                <td style={{ padding: totPad, textAlign: 'right', fontSize: fTot(1.05), color: INK, fontWeight: 900, borderLeft: line(2) }}>
                  {fmtMoney(sale.amountPaid)} FCFA
                </td>
              </tr>
              <tr>
                <td style={{ padding: totPad }}>&nbsp;</td>
                <td style={{ padding: totPad, textAlign: 'right', fontSize: fTot(1), color: INK, fontWeight: 900, borderLeft: line(2) }}>
                  RESTE À PAYER
                </td>
                <td style={{ padding: totPad, textAlign: 'right', fontSize: fTot(1.15), color: INK, fontWeight: 900, borderLeft: line(2) }}>
                  {fmtMoney(sale.amountDue)} FCFA
                </td>
              </tr>
            </>
          )}
        </tbody>
      </table>

      {/* ── MODE DE PAIEMENT (cases cochées automatiquement + montants si mixte/partiel) ── */}
      {(() => {
        const normalizeMethod = (m) =>
          String(m || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');

        const classifyMethod = (m) => {
          const n = normalizeMethod(m);
          if (n.includes('compte client') || n.includes('depot')) return 'deposit';
          if (n.includes('espece') || n.includes('cash')) return 'cash';
          if (n.includes('banque') || n.includes('virement') || n.includes('cheque') || n.includes('bank')) return 'bank';
          if (
            n.includes('electronique') ||
            n.includes('carte') ||
            n.includes('mobile') ||
            n.includes('orange') ||
            n.includes('mtn') ||
            n.includes('momo') ||
            n === 'om'
          ) return 'electronic';
          return null;
        };

        const rawPayments = (Array.isArray(sale.payments) && sale.payments.length > 0)
          ? sale.payments
          : (Array.isArray(sale.paymentHistory) && sale.paymentHistory.length > 0 ? sale.paymentHistory : []);

        const totalsByKind = { cash: 0, bank: 0, electronic: 0, deposit: 0 };
        if (rawPayments.length > 0) {
          rawPayments.forEach((p) => {
            const amt = Number(p.amount || 0);
            if (!(amt > 0)) return;
            const kind = classifyMethod(p.method);
            if (kind) totalsByKind[kind] = Math.round((totalsByKind[kind] + amt) * 100) / 100;
          });
        } else {
          const hasAnyPayment =
            (Number(sale.amountPaid) || 0) > 0 ||
            sale.paymentStatus === 'paid' ||
            sale.paymentStatus === 'fully_paid' ||
            (sale.paymentStatus !== 'unpaid' && !(Number(sale.amountDue) > 0 && !(Number(sale.amountPaid) > 0)));
          if (hasAnyPayment && sale.paymentMethod) {
            const kind = classifyMethod(sale.paymentMethod);
            if (kind) totalsByKind[kind] = Number(sale.amountPaid ?? sale.total ?? 0) || 1;
          }
        }

        const isCash = totalsByKind.cash > 0;
        const isBank = totalsByKind.bank > 0;
        const isElectronic = totalsByKind.electronic > 0;
        const isDeposit = totalsByKind.deposit > 0;
        const activeKindsCount = [isCash, isBank, isElectronic, isDeposit].filter(Boolean).length;
        // Afficher les montants par mode dès qu'il y a paiement mixte (>1 mode) ou paiement partiel
        const showAmounts = activeKindsCount > 1 || hasDue;
        const fmtAmt = (v) => `${Math.round(Number(v || 0)).toLocaleString('fr-FR')} F`;

        const boxStyle = {
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: S(11),
          height: S(11),
          border: `1.5px solid ${INK}`,
          marginRight: S(4),
          fontSize: fFoot(0.95),
          fontWeight: 900,
          lineHeight: 1,
          color: INK,
          verticalAlign: 'middle',
        };

        const itemWrap = {
          display: 'inline-flex',
          alignItems: 'center',
          fontWeight: strong,
          fontSize: fFoot(0.92),
          color: INK,
        };

        return (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: S(8),
              borderTop: line(1),
              padding: `${S(2.5)} ${S(6)}`,
              color: INK,
            }}
          >
            <span style={{ fontWeight: 900, fontSize: fFoot(0.9), textTransform: 'uppercase' }}>
              Mode de paiement :
            </span>
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: S(12) }}>
              <span style={itemWrap}>
                <span style={boxStyle}>{isCash ? '✓' : ''}</span>
                Paiement Espèces{showAmounts && isCash ? ` (${fmtAmt(totalsByKind.cash)})` : ''}
              </span>
              <span style={itemWrap}>
                <span style={boxStyle}>{isBank ? '✓' : ''}</span>
                Banque{showAmounts && isBank ? ` (${fmtAmt(totalsByKind.bank)})` : ''}
              </span>
              <span style={itemWrap}>
                <span style={boxStyle}>{isElectronic ? '✓' : ''}</span>
                Paiement Électronique{showAmounts && isElectronic ? ` (${fmtAmt(totalsByKind.electronic)})` : ''}
              </span>
              {isDeposit && (
                <span style={{ fontSize: fFoot(0.85), fontStyle: 'italic', fontWeight: strong }}>
                  (Dépôt client{showAmounts ? ` : ${fmtAmt(totalsByKind.deposit)}` : ''})
                </span>
              )}
            </div>
          </div>
        );
      })()}

      {/* ── SIGNATURES ── */}
      {L.footer.visible && (
        <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', borderTop: line(2), marginTop: S(L.footer.gapBefore) }}>
          <colgroup>
            <col style={{ width: '18%' }} />
            <col />
            <col style={{ width: '18%' }} />
          </colgroup>
          <tbody>
            <tr>
              <td style={{ padding: `${S(L.footer.padY)} ${S(8)}`, fontWeight: 900, fontSize: fFoot(1), color: INK, borderRight: line(2), textAlign: 'center' }}>
                CLIENT
              </td>
              <td style={{ padding: `${S(L.footer.padY)} ${S(8)}`, fontSize: fFoot(0.9), fontStyle: 'italic', fontWeight: strong, color: INK, textAlign: 'center', borderRight: line(2), overflowWrap: 'anywhere' }}>
                {L.footer.text}
              </td>
              <td style={{ padding: `${S(L.footer.padY)} ${S(8)}`, fontWeight: 900, fontSize: fFoot(1), color: INK, textAlign: 'center' }}>
                VENDEUR
              </td>
            </tr>
          </tbody>
        </table>
      )}
    </div>
  );
};

export default InvoicePrintTemplate;
