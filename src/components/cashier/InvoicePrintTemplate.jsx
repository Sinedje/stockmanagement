import React from 'react';
import { useStores, useUsers, useSettings } from '../../hooks';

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

// Styles partagés
const S = {
  wrap: {
    fontFamily: 'Arial, sans-serif',
    fontSize: '11px',
    color: '#000',
    background: '#fff',
    width: '100%',
    padding: '16px',
    boxSizing: 'border-box',
  },
  border1: { border: '1px solid #000' },
  td: { padding: '4px 6px', verticalAlign: 'top' },
  thCell: { 
    padding: '3px 6px', 
    fontWeight: 'bold', 
    fontSize: '10px', 
    background: '#f0f0f0', 
    borderBottom: '1.5px solid #000', 
    borderTop: '1px solid #000' 
  },
  tdCell: { padding: '3px 6px', fontSize: '10px', borderBottom: '1px solid #ddd' },
};

const InvoicePrintTemplate = ({ sale }) => {
  const { stores } = useStores();
  const { allCashierProducts } = useUsers();
  const { companySettings } = useSettings();
  if (!sale) return null;

  const date = new Date(sale.date);
  const dateStr = date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  const timeStr = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const netTotal = sale.total || 0;
  const amountInWords = numberToWords(netTotal);

  // Get the store associated with this sale
  const saleStore = stores.find(s => String(s.id) === String(sale.storeId));
  // Sans magasin identifié, pas de mention d'agence : en inventer une
  // désignerait un point de vente qui n'est pas celui de la facture.
  const agencyName = saleStore ? `AGENCE ${saleStore.name.toUpperCase()}` : '';

  return (
    <div id="invoice-print-area" style={S.wrap}>
      {sale.status === 'cancelled' && (
        <div style={{
          border: '2px dashed #dc2626',
          background: '#fef2f2',
          color: '#dc2626',
          textAlign: 'center',
          fontWeight: 'bold',
          fontSize: '12px',
          padding: '5px 8px',
          marginBottom: '6px',
          textTransform: 'uppercase',
          letterSpacing: '1px',
        }}>
          ⚠ FACTURE ANNULÉE
        </div>
      )}
      {sale.type === 'return' && (
        <div style={{
          border: '1.5px solid #d97706',
          background: '#fffbeb',
          color: '#b45309',
          textAlign: 'center',
          fontWeight: 'bold',
          fontSize: '11px',
          padding: '4px 8px',
          marginBottom: '6px',
          textTransform: 'uppercase',
          letterSpacing: '0.6px',
        }}>
          FACTURE DE RETOUR / AVOIR CLIENT {sale.originalInvoiceNumber ? `— SUR FACTURE #${sale.originalInvoiceNumber}` : ''}
        </div>
      )}
      
      {/* ── EN-TÊTE ── */}
      <table style={{ width: '100%', borderCollapse: 'collapse', borderBottom: '1px solid #000', paddingBottom: '6px', marginBottom: '4px' }}>
        <tbody>
          <tr>
            {/* Gauche */}
            <td style={{ ...S.td, width: '55%', borderRight: '1px solid #000' }}>
              <div style={{ fontWeight: 'bold', fontSize: '13px' }}>{companySettings?.name || ''}</div>
              <div style={{ fontSize: '9.5px', marginTop: '1px' }}>{companySettings?.activity || ''}</div>
              <div style={{ fontSize: '9.5px', marginTop: '1px', fontWeight: 'bold' }}>{agencyName}</div>
              <div style={{ fontSize: '9.5px', marginTop: '1px' }}>{companySettings?.phones ? `TEL : ${companySettings.phones}` : ''}</div>
              <div style={{ fontSize: '9px', marginTop: '3px', display: 'flex', gap: '24px' }}>
                {companySettings?.ncc && <span>NIU : {companySettings.ncc}</span>}
                {companySettings?.rccm && <span>RCC : {companySettings.rccm}</span>}
              </div>
            </td>
            {/* Droite */}
            <td style={{ ...S.td, paddingLeft: '12px' }}>
              <div style={{ display: 'flex', gap: '20px', marginBottom: '6px', fontWeight: 'normal' }}>
                <span><strong>Date :</strong> {dateStr}</span>
                <span>{timeStr}</span>
              </div>
              <div>
                <strong>Client :</strong>
                <span style={{ marginLeft: '8px', fontWeight: 'bold', fontSize: '11px' }}>
                  {sale.customerName || 'CLIENT DIVERS'}
                </span>
              </div>
              {sale.customerPhone && (
                <div style={{ fontSize: '9px', marginTop: '2px', paddingLeft: '44px' }}>
                  Tél: {sale.customerPhone}
                </div>
              )}
            </td>
          </tr>
        </tbody>
      </table>

      {/* ── LIGNE FACTURE / N° / CAISSE ── */}
      <table style={{ width: '100%', borderCollapse: 'collapse', borderBottom: '1px solid #000', margin: '4px 0' }}>
        <tbody>
          <tr>
            <td style={{ padding: '3px 4px', width: '30%' }}>
              <span style={{ fontWeight: 'bold', fontStyle: 'italic', fontSize: '16px' }}>Facture</span>
            </td>
            <td style={{ padding: '3px 4px', width: '35%' }}>
              <span style={{ fontWeight: 'bold', fontSize: '11px' }}>N° : {sale.invoiceNumber || 'N/A'}</span>
            </td>
            <td style={{ padding: '3px 4px', width: '35%' }}>
              <span style={{ fontWeight: 'bold' }}>CAISSE : </span>
              <span style={{ fontSize: '10px' }}>{sale.cashier ? sale.cashier.split(' ')[0] : ''}</span>
            </td>
          </tr>
        </tbody>
      </table>

      {/* ── TABLEAU DES ARTICLES ── */}
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th style={{ ...S.thCell, width: '13%', textAlign: 'left', borderRight: '1px solid #999' }}>Référence</th>
            <th style={{ ...S.thCell, width: '45%', textAlign: 'left', borderRight: '1px solid #999' }}>Désignation</th>
            <th style={{ ...S.thCell, width: '10%', textAlign: 'center', borderRight: '1px solid #999' }}>Qté</th>
            <th style={{ ...S.thCell, width: '16%', textAlign: 'right', borderRight: '1px solid #999' }}>Prix unitaire</th>
            <th style={{ ...S.thCell, width: '16%', textAlign: 'right' }}>Montant HT</th>
          </tr>
        </thead>
        <tbody>
          {(sale.items || []).map((item, idx) => {
            const product = allCashierProducts?.find(p => String(p.id) === String(item.productId));
            const finalDesignation = item.designation || product?.designation || '';
            const itemStoreName = item.storeName || stores.find(s => String(s.id) === String(item.storeId))?.name || '';

            return (
            <tr key={idx}>
              <td style={{ ...S.tdCell, borderRight: '1px solid #ddd' }}>
                {item.name || item.sku || `ART${String(item.productId || idx + 1).padStart(4, '0')}`}
              </td>
              <td style={{ ...S.tdCell, borderRight: '1px solid #ddd' }}>
                <div style={{ fontWeight: 'bold' }}>{finalDesignation ? finalDesignation.toUpperCase() : ''}</div>
                {itemStoreName && (
                  <div style={{ fontSize: '8px', color: '#555', marginTop: '2px', fontStyle: 'italic' }}>
                    Magasin: {itemStoreName}
                  </div>
                )}
              </td>
              <td style={{ ...S.tdCell, borderRight: '1px solid #ddd', textAlign: 'center' }}>
                {parseFloat(item.quantity).toFixed(2)}
              </td>
              <td style={{ ...S.tdCell, borderRight: '1px solid #ddd', textAlign: 'right' }}>
                {parseFloat(item.price).toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
              </td>
              <td style={{ ...S.tdCell, textAlign: 'right' }}>
                {(item.price * item.quantity).toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
              </td>
            </tr>
            );
          })}
          {/* Lignes vides de remplissage */}
          {Array.from({ length: Math.max(0, 4 - (sale.items || []).length) }).map((_, i) => (
            <tr key={`empty-${i}`} style={{ height: '18px' }}>
              <td style={{ borderBottom: '1px solid #eee', borderRight: '1px solid #ddd' }}></td>
              <td style={{ borderBottom: '1px solid #eee', borderRight: '1px solid #ddd' }}></td>
              <td style={{ borderBottom: '1px solid #eee', borderRight: '1px solid #ddd' }}></td>
              <td style={{ borderBottom: '1px solid #eee', borderRight: '1px solid #ddd' }}></td>
              <td style={{ borderBottom: '1px solid #eee' }}></td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* ── TOTAL ── */}
      <table style={{ width: '100%', borderCollapse: 'collapse', borderTop: '1.5px solid #000' }}>
        <tbody>
          {/* Sous-total brut — affiché uniquement s'il y a une remise */}
          {sale.discount > 0 && (
            <tr>
              <td style={{ padding: '2px 6px', width: '50%', fontSize: '9px', color: '#555' }}>
                &nbsp;
              </td>
              <td style={{ padding: '2px 6px', textAlign: 'right', fontSize: '9px', color: '#555', borderLeft: '1px solid #000', width: '22%' }}>
                SOUS-TOTAL
              </td>
              <td style={{ padding: '2px 6px', textAlign: 'right', fontSize: '9px', color: '#555', borderLeft: '1px solid #000', width: '28%' }}>
                {(sale.itemsTotal || (netTotal + sale.discount)).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} FCFA
              </td>
            </tr>
          )}
          {/* Ligne remise */}
          {sale.discount > 0 && (
            <tr>
              <td style={{ padding: '2px 6px', width: '50%', fontSize: '9px', color: '#c00' }}>
                &nbsp;
              </td>
              <td style={{ padding: '2px 6px', textAlign: 'right', fontSize: '9px', fontWeight: 'bold', color: '#c00', borderLeft: '1px solid #000', width: '22%' }}>
                REMISE
                {sale.itemsTotal > 0
                  ? ` (${((sale.discount / sale.itemsTotal) * 100).toFixed(0)}%)`
                  : ''}
              </td>
              <td style={{ padding: '2px 6px', textAlign: 'right', fontSize: '9px', fontWeight: 'bold', color: '#c00', borderLeft: '1px solid #000', width: '28%' }}>
                - {sale.discount.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} FCFA
              </td>
            </tr>
          )}
          {/* NET À PAYER / MONTANT AVOIR */}
          <tr style={{ borderTop: sale.discount > 0 ? '1px dashed #bbb' : 'none' }}>
            <td style={{ padding: '4px 6px', width: '50%', fontSize: '10px', fontStyle: 'italic' }}>
              {amountInWords}
            </td>
            <td style={{ padding: '4px 6px', textAlign: 'right', fontWeight: 'bold', fontSize: '10px', borderLeft: '1px solid #000', width: '22%' }}>
              {sale.type === 'return' ? 'TOTAL AVOIR / RETOUR' : 'NET A PAYER'}
            </td>
            <td style={{ padding: '4px 6px', textAlign: 'right', fontWeight: 'bold', fontSize: '11px', borderLeft: '1px solid #000', width: '28%' }}>
              {Number(netTotal || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} FCFA
            </td>
          </tr>
          {(sale.amountDue > 0 || sale.paymentStatus === 'partial' || sale.paymentStatus === 'unpaid') && (
            <>
              <tr style={{ borderTop: '1px dashed #bbb' }}>
                <td style={{ padding: '2px 6px', fontSize: '9px', color: '#444' }}>
                  Mode : {sale.paymentMethod || 'N/A'}
                </td>
                <td style={{ padding: '2px 6px', textAlign: 'right', fontSize: '9px', color: '#15803d', fontWeight: 'bold', borderLeft: '1px solid #000' }}>
                  DÉJÀ PAYÉ
                </td>
                <td style={{ padding: '2px 6px', textAlign: 'right', fontSize: '9.5px', color: '#15803d', fontWeight: 'bold', borderLeft: '1px solid #000' }}>
                  {Number(sale.amountPaid || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} FCFA
                </td>
              </tr>
              <tr>
                <td style={{ padding: '2px 6px', fontSize: '9px', color: '#444' }}>&nbsp;</td>
                <td style={{ padding: '2px 6px', textAlign: 'right', fontSize: '9px', color: '#dc2626', fontWeight: 'bold', borderLeft: '1px solid #000' }}>
                  RESTE À PAYER
                </td>
                <td style={{ padding: '2px 6px', textAlign: 'right', fontSize: '9.5px', color: '#dc2626', fontWeight: 'bold', borderLeft: '1px solid #000' }}>
                  {Number(sale.amountDue || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} FCFA
                </td>
              </tr>
            </>
          )}
        </tbody>
      </table>

      {/* ── SIGNATURES ── */}
      <table style={{ width: '100%', borderCollapse: 'collapse', borderTop: '1.5px solid #000', marginTop: '4px' }}>
        <tbody>
          <tr>
            <td style={{ padding: '5px 8px', width: '18%', fontWeight: 'bold', fontSize: '10px', borderRight: '1px solid #000', textAlign: 'center' }}>
              CLIENT
            </td>
            <td style={{ padding: '5px 8px', fontSize: '9px', fontStyle: 'italic', textAlign: 'center', borderRight: '1px solid #000' }}>
              Délai de 07 jours pour les articles non livrés; Merci à Bientôt
            </td>
            <td style={{ padding: '5px 8px', width: '18%', fontWeight: 'bold', fontSize: '10px', textAlign: 'center' }}>
              VENDEUR
            </td>
          </tr>
        </tbody>
      </table>

    </div>
  );
};

export default InvoicePrintTemplate;
