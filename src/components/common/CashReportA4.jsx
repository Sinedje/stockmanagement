import React, { useMemo } from 'react';
import { formatPrice, useStore } from '../../context/StoreContext';
import { buildCreditReferencesByInvoiceMap } from '../../utils/businessRules';
import { escapeHtml } from '../../utils/escapeHtml';

const toLocalDateKey = (val) => {
  if (!val) return '';
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const getReportDeferredTrace = (report) => {
  if (!report) return null;
  if (report.notes && /diff[ée]r[ée]/i.test(report.notes)) {
    return report.notes;
  }
  if (report.createdAt && report.date && toLocalDateKey(report.createdAt) > toLocalDateKey(report.date)) {
    return `Clôturé en différé le ${new Date(report.createdAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`;
  }
  return null;
};

/**
 * Ouvre une fenêtre d'impression dédiée au format strict A4 portrait (1 page),
 * sans les marges ni conteneurs du DashboardLayout.
 */
export const printCashReportElement = (elementId, docTitle = 'Bilan de Caisse A4') => {
  const el = document.getElementById(elementId);
  if (!el) {
    window.print();
    return;
  }

  const printWindow = window.open('', '_blank', 'width=900,height=820');
  if (!printWindow) {
    window.print();
    return;
  }

  const html = `<!DOCTYPE html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(docTitle)}</title>
    <style>
      @page {
        size: A4 portrait;
        margin: 7mm 9mm;
      }
      html, body {
        margin: 0;
        padding: 0;
        background: #ffffff;
        color: #0f172a;
        font-family: Arial, Helvetica, sans-serif;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      * {
        box-sizing: border-box;
      }
    </style>
  </head>
  <body>
    ${el.outerHTML}
    <script>
      setTimeout(function () {
        window.focus();
        window.print();
        window.close();
      }, 250);
    </script>
  </body>
</html>`;

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
};

/**
 * Mise en page A4 compacte (1 seule page) d'un Bilan de Caisse / Arrêté de Caisse.
 * Utilisable à la fois en aperçu écran (modale A4) et à l'impression PDF.
 */
const CashReportA4 = ({
  id = 'cash-report-a4-sheet',
  report = {},
  companySettings = {},
  storeName = '',
  title = 'BILAN DE CAISSE — ARRÊTÉ DE CAISSE',
}) => {
  const storeCtx = useStore();
  const creditRefsByInvoice = useMemo(
    () =>
      buildCreditReferencesByInvoiceMap(
        storeCtx?.customers || [],
        storeCtx?.customerTransactions || [],
        storeCtx?.allSales || []
      ),
    [storeCtx?.customers, storeCtx?.customerTransactions, storeCtx?.allSales]
  );

  const c = companySettings || {};
  const rawInvoicesList = Array.isArray(report.invoicesList) ? report.invoicesList : [];
  const invoicesList = useMemo(
    () =>
      rawInvoicesList.map(inv => {
        if (!inv || inv.isDeposit || inv.isCancelled || inv.status === 'cancelled') return inv;
        if (Array.isArray(inv.creditSources) && inv.creditSources.length > 0) return inv;
        const invKey = String(inv.number || '').trim().toUpperCase();
        const resolved = invKey ? (creditRefsByInvoice.get(invKey) || []) : [];
        if (resolved.length === 0) return inv;
        const resolvedSum = resolved.reduce((s, x) => s + Number(x.amount || 0), 0);
        return {
          ...inv,
          depositUsed: Number(inv.depositUsed || 0) > 0 ? Number(inv.depositUsed) : resolvedSum,
          creditSources: resolved,
        };
      }),
    [rawInvoicesList, creditRefsByInvoice]
  );

  const usedCreditInvoices = useMemo(
    () => invoicesList.filter(i => !i.isDeposit && !i.isCancelled && i.status !== 'cancelled' && Number(i.depositUsed || 0) > 0),
    [invoicesList]
  );
  const expensesList = Array.isArray(report.expensesList) ? report.expensesList : [];
  const recoveryReceipts = Array.isArray(report.recoveryReceipts) ? report.recoveryReceipts : [];
  const debtInvoices = Array.isArray(report.debtInvoices) ? report.debtInvoices : [];
  const refundsList = Array.isArray(report.refundsList) ? report.refundsList : [];

  const depositsTotal = report.totalDeposits !== undefined
    ? Number(report.totalDeposits || 0)
    : invoicesList.filter(i => i.isDeposit).reduce((sum, i) => sum + Number(i.amount || 0), 0);

  const totalRecoveries = Number(report.totalRecoveries || 0);
  const totalRefunds = Number(report.totalRefunds || 0);
  const totalDebts = Number(report.totalDebts || 0);
  const totalDepositUsed = report.totalDepositUsed !== undefined
    ? Number(report.totalDepositUsed || 0)
    : invoicesList.reduce((sum, i) => sum + Number(i.depositUsed || 0), 0);
  const totalExpenses = Number(report.totalExpenses || 0);
  const totalVersements = Number(report.totalVersements || 0);
  const initialFund = Number(report.initialFund || 0);
  const cashSales = Number(report.cashSales || 0);
  const finalBalance = Number(report.finalBalance || 0);

  const deferredTrace = getReportDeferredTrace(report);
  const reportDateObj = report.date ? new Date(report.date) : new Date();
  const formattedDate = deferredTrace || report.dateLabelOnly
    ? reportDateObj.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
    : reportDateObj.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });

  // Colonnes adaptatives pour faire tenir toutes les factures sur 1 page A4
  const invoiceCols = invoicesList.length > 44 ? 3 : invoicesList.length > 18 ? 2 : 1;
  const splitIntoColumns = (arr, cols) => {
    if (cols <= 1) return [arr];
    const perCol = Math.ceil(arr.length / cols);
    return Array.from({ length: cols }, (_, idx) => arr.slice(idx * perCol, (idx + 1) * perCol)).filter(g => g.length > 0);
  };
  const invoiceGroups = splitIntoColumns(invoicesList, invoiceCols);

  const thStyle = {
    backgroundColor: '#f1f5f9',
    border: '1px solid #cbd5e1',
    padding: invoiceCols === 1 ? '3px 6px' : '2px 4px',
    fontSize: invoiceCols === 1 ? '7.5pt' : '6.8pt',
    fontWeight: 800,
    textTransform: 'uppercase',
    letterSpacing: '0.3px',
    color: '#334155',
  };

  const tdStyle = {
    border: '1px solid #cbd5e1',
    padding: invoiceCols === 1 ? '2.5px 6px' : '1.8px 4px',
    fontSize: invoiceCols === 1 ? '8pt' : '7pt',
    color: '#0f172a',
  };

  return (
    <div
      id={id}
      style={{
        width: '100%',
        maxWidth: '192mm',
        margin: '0 auto',
        backgroundColor: '#ffffff',
        color: '#0f172a',
        fontFamily: 'Arial, Helvetica, sans-serif',
        fontSize: '8.5pt',
        lineHeight: 1.3,
      }}
    >
      {/* 1. En-tête Entreprise & Titre Document */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: '12px',
          borderBottom: '2px solid #0f172a',
          paddingBottom: '6px',
          marginBottom: '7px',
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: '11.5pt', fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
            {c.name || 'ENTREPRISE'}
          </div>
          {c.activity && (
            <div style={{ fontSize: '7.8pt', color: '#334155', fontWeight: 600, marginTop: '1px' }}>
              {c.activity}
            </div>
          )}
          {(c.phones || c.phone) && (
            <div style={{ fontSize: '7.5pt', color: '#475569', marginTop: '1px' }}>
              Tél : <strong>{c.phones || c.phone}</strong>
            </div>
          )}
          {(c.ncc || c.rccm) && (
            <div style={{ fontSize: '7.3pt', color: '#475569', marginTop: '1px', display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
              {c.ncc && <span>NIU : <strong>{c.ncc}</strong></span>}
              {c.rccm && <span>RCCM : <strong>{c.rccm}</strong></span>}
            </div>
          )}
        </div>

        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div
            style={{
              display: 'inline-block',
              backgroundColor: '#0f172a',
              color: '#ffffff',
              padding: '3px 10px',
              borderRadius: '4px',
              fontSize: '10pt',
              fontWeight: 900,
              letterSpacing: '0.6px',
              textTransform: 'uppercase',
            }}
          >
            {title}
          </div>
          {storeName && (
            <div style={{ fontSize: '8.5pt', fontWeight: 800, marginTop: '3px', color: '#0f172a' }}>
              Magasin : <span style={{ textTransform: 'uppercase' }}>{storeName}</span>
            </div>
          )}
          <div style={{ fontSize: '7.2pt', color: '#64748b', marginTop: '1px' }}>
            Édité le {new Date().toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
          </div>
        </div>
      </div>

      {/* 2. Bandeau d'informations de la session (compact sur 1 ligne) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1.35fr 1.15fr 0.9fr',
          gap: '6px',
          backgroundColor: '#f8fafc',
          border: '1px solid #cbd5e1',
          borderRadius: '5px',
          padding: '5px 8px',
          marginBottom: '8px',
        }}
      >
        <div>
          <div style={{ fontSize: '6.8pt', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
            Date comptable de clôture
          </div>
          <div style={{ fontSize: '9pt', fontWeight: 900, color: '#0f172a' }}>
            {formattedDate}
          </div>
          {deferredTrace && (
            <div style={{ fontSize: '6.8pt', fontWeight: 700, color: '#b45309', marginTop: '1px' }}>
              {deferredTrace}
            </div>
          )}
        </div>

        <div>
          <div style={{ fontSize: '6.8pt', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
            Caissier responsable
          </div>
          <div style={{ fontSize: '9pt', fontWeight: 900, color: '#0f172a', textTransform: 'uppercase' }}>
            {report.cashier || '—'}
          </div>
        </div>

        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: '6.8pt', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
            Plage de factures
          </div>
          <div style={{ fontSize: '8.5pt', fontWeight: 800, color: '#0f172a' }}>
            {report.invoiceRange || 'N/A'}
          </div>
        </div>
      </div>

      {/* 3. Grille principale côte à côte : État de la Caisse (gauche) + Détail Dépenses & Flux (droite) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '55% 43.5%',
          justifyContent: 'space-between',
          gap: '8px',
          marginBottom: '8px',
          alignItems: 'stretch',
        }}
      >
        {/* Colonne Gauche : État de la Caisse */}
        <div style={{ border: '1.5px solid #0f172a', borderRadius: '5px', overflow: 'hidden' }}>
          <div
            style={{
              backgroundColor: '#f1f5f9',
              borderBottom: '1px solid #cbd5e1',
              padding: '4px 8px',
              fontSize: '8pt',
              fontWeight: 900,
              textTransform: 'uppercase',
              letterSpacing: '0.4px',
            }}
          >
            Synthèse de l'État de Caisse
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '8.3pt' }}>
            <tbody>
              <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={{ padding: '3.5px 8px', color: '#334155', fontWeight: 700 }}>Fond Initial</td>
                <td style={{ padding: '3.5px 8px', textAlign: 'right', fontWeight: 800 }}>{formatPrice(initialFund)}</td>
              </tr>
              <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={{ padding: '3.5px 8px', fontWeight: 800 }}>
                  + Recettes Espèces / Mixte (Ventes)
                  {totalDepositUsed > 0 && (
                    <div style={{ fontSize: '6.8pt', fontWeight: 600, color: '#64748b' }}>
                      dont payé avec dépôt client : {formatPrice(totalDepositUsed)}
                    </div>
                  )}
                </td>
                <td style={{ padding: '3.5px 8px', textAlign: 'right', fontWeight: 900, color: '#059669' }}>
                  +{formatPrice(cashSales)}
                </td>
              </tr>
              {totalDepositUsed > 0 && (
                <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={{ padding: '3.5px 8px', fontWeight: 700, color: '#334155' }}>
                    − Dépôts / Avoirs utilisés sur factures
                    {usedCreditInvoices.length > 0 && (
                      <div style={{ marginTop: '2px', fontSize: '6.7pt', fontWeight: 700, color: '#7c2d12' }}>
                        {usedCreditInvoices.map((inv, idx) => {
                          const srcLabel = Array.isArray(inv.creditSources) && inv.creditSources.length > 0
                            ? inv.creditSources.map(cs => `${cs.isAvoir ? 'Avoir' : 'Dépôt'} ${cs.ref}`).join(' + ')
                            : 'Compte Client';
                          return (
                            <div key={`${inv.number}-${idx}`}>
                              • Fact. {inv.number} ← <strong>{srcLabel}</strong> ({formatPrice(inv.depositUsed)})
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '3.5px 8px', textAlign: 'right', fontWeight: 800, color: '#dc2626', verticalAlign: 'top' }}>
                    -{formatPrice(totalDepositUsed)}
                  </td>
                </tr>
              )}
              <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={{ padding: '3.5px 8px', fontWeight: 800 }}>+ Factures Dépôt Clients</td>
                <td style={{ padding: '3.5px 8px', textAlign: 'right', fontWeight: 900, color: '#059669' }}>
                  +{formatPrice(depositsTotal)}
                </td>
              </tr>
              {totalRecoveries > 0 && (
                <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={{ padding: '3.5px 8px', fontWeight: 800 }}>+ Recouvrements de Créances</td>
                  <td style={{ padding: '3.5px 8px', textAlign: 'right', fontWeight: 900, color: '#059669' }}>
                    +{formatPrice(totalRecoveries)}
                  </td>
                </tr>
              )}
              <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={{ padding: '3.5px 8px', fontWeight: 700, color: '#334155' }}>− Dépenses cumulées</td>
                <td style={{ padding: '3.5px 8px', textAlign: 'right', fontWeight: 800, color: '#dc2626' }}>
                  -{formatPrice(totalExpenses)}
                </td>
              </tr>
              <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={{ padding: '3.5px 8px', fontWeight: 700, color: '#334155' }}>− Versements à la Direction</td>
                <td style={{ padding: '3.5px 8px', textAlign: 'right', fontWeight: 800, color: '#dc2626' }}>
                  -{formatPrice(totalVersements)}
                </td>
              </tr>
              {totalRefunds > 0 && (
                <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={{ padding: '3.5px 8px', fontWeight: 700, color: '#334155' }}>− Remboursements Clients</td>
                  <td style={{ padding: '3.5px 8px', textAlign: 'right', fontWeight: 800, color: '#dc2626' }}>
                    -{formatPrice(totalRefunds)}
                  </td>
                </tr>
              )}
              {totalDebts > 0 && (
                <tr style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={{ padding: '3.5px 8px', fontWeight: 700, color: '#334155' }}>− Créances du jour (non encaissées)</td>
                  <td style={{ padding: '3.5px 8px', textAlign: 'right', fontWeight: 800, color: '#dc2626' }}>
                    -{formatPrice(totalDebts)}
                  </td>
                </tr>
              )}
              <tr style={{ backgroundColor: '#f1f5f9', borderTop: '2px solid #0f172a' }}>
                <td style={{ padding: '5px 8px', fontSize: '9pt', fontWeight: 900, textTransform: 'uppercase' }}>
                  Solde de Clôture
                </td>
                <td style={{ padding: '5px 8px', textAlign: 'right', fontSize: '11pt', fontWeight: 900, color: '#0f172a' }}>
                  {formatPrice(finalBalance)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Colonne Droite : Détail des Dépenses, Recouvrements & Remboursements */}
        <div style={{ border: '1px solid #cbd5e1', borderRadius: '5px', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <div
            style={{
              backgroundColor: '#f8fafc',
              borderBottom: '1px solid #cbd5e1',
              padding: '4px 8px',
              fontSize: '7.8pt',
              fontWeight: 900,
              textTransform: 'uppercase',
              letterSpacing: '0.4px',
              color: '#334155',
            }}
          >
            Détail des Dépenses & Opérations
          </div>
          <div style={{ padding: '5px 8px', flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '4px' }}>
            <div>
              <div style={{ fontSize: '7pt', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', marginBottom: '2px' }}>
                Dépenses de caisse ({expensesList.length})
              </div>
              {expensesList.length > 0 ? (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '7.8pt' }}>
                  <tbody>
                    {expensesList.map((exp, idx) => (
                      <tr key={exp.id || idx} style={{ borderBottom: '1px dotted #e2e8f0' }}>
                        <td style={{ padding: '1.5px 0', fontWeight: 700, color: '#334155' }}>• {exp.label}</td>
                        <td style={{ padding: '1.5px 0', textAlign: 'right', fontWeight: 800, color: '#dc2626', whiteSpace: 'nowrap' }}>
                          -{formatPrice(exp.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div style={{ fontSize: '7.5pt', color: '#94a3b8', fontStyle: 'italic' }}>Aucune dépense enregistrée</div>
              )}

              {recoveryReceipts.length > 0 && (
                <div style={{ marginTop: '4px' }}>
                  <div style={{ fontSize: '7pt', fontWeight: 800, color: '#059669', textTransform: 'uppercase', marginBottom: '1px' }}>
                    Recouvrements reçus ({recoveryReceipts.length})
                  </div>
                  {recoveryReceipts.map((r, i) => (
                    <div key={r.id || i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '7.3pt', color: '#166534' }}>
                      <span>Fact. {r.invoiceNumber} ({r.customerName})</span>
                      <strong>+{formatPrice(r.amount)}</strong>
                    </div>
                  ))}
                </div>
              )}

              {refundsList.length > 0 && (
                <div style={{ marginTop: '4px' }}>
                  <div style={{ fontSize: '7pt', fontWeight: 800, color: '#dc2626', textTransform: 'uppercase', marginBottom: '1px' }}>
                    Remboursements clients ({refundsList.length})
                  </div>
                  {refundsList.map((rf, i) => (
                    <div key={rf.id || i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '7.3pt', color: '#991b1b' }}>
                      <span>{rf.reference}</span>
                      <strong>-{formatPrice(Math.abs(rf.amount))}</strong>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div style={{ borderTop: '1px solid #cbd5e1', paddingTop: '4px', fontSize: '7.6pt' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, color: '#475569' }}>
                <span>Sous-total Dépenses :</span>
                <span style={{ color: '#dc2626' }}>-{formatPrice(totalExpenses)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, color: '#0f172a', marginTop: '1px' }}>
                <span>Total Versements Direction :</span>
                <span style={{ color: '#dc2626' }}>-{formatPrice(totalVersements)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 4. Détail des Factures & Dépôts Inclus (grille adaptative pour rester sur 1 page A4) */}
      {(() => {
        const cancelledInvsCount = invoicesList.filter(i => i.isCancelled || i.status === 'cancelled').length;
        return (
      <div style={{ marginBottom: '8px' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '8px',
            flexWrap: 'wrap',
            marginBottom: '3px',
            paddingBottom: '2px',
            borderBottom: '1px solid #0f172a',
          }}
        >
          <span style={{ fontSize: '8pt', fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
            Détail des Factures & Dépôts Inclus ({invoicesList.length})
            {cancelledInvsCount > 0 && (
              <span style={{ marginLeft: '6px', color: '#dc2626', fontSize: '7.2pt' }}>
                • dont {cancelledInvsCount} annulée(s)
              </span>
            )}
          </span>
          {debtInvoices.length > 0 && (
            <span style={{ fontSize: '7.2pt', fontWeight: 700, color: '#dc2626' }}>
              Dont {debtInvoices.length} facture(s) avec reste à payer ({formatPrice(totalDebts)})
            </span>
          )}
        </div>

        {invoicesList.length === 0 ? (
          <div style={{ padding: '8px', textAlign: 'center', fontSize: '8pt', color: '#64748b', border: '1px solid #cbd5e1', borderRadius: '4px' }}>
            Aucune facture enregistrée sur cette session.
          </div>
        ) : invoiceCols === 1 ? (
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={{ ...thStyle, textAlign: 'left' }}>N° Facture / Réf.</th>
                <th style={{ ...thStyle, textAlign: 'left' }}>Client</th>
                <th style={{ ...thStyle, textAlign: 'left' }}>Type / Mode</th>
                <th style={{ ...thStyle, textAlign: 'right' }}>Montant Total</th>
                <th style={{ ...thStyle, textAlign: 'right' }}>Encaissé</th>
                <th style={{ ...thStyle, textAlign: 'right' }}>Reste Dû</th>
              </tr>
            </thead>
            <tbody>
              {invoicesList.map((inv, idx) => {
                const isCancelled = Boolean(inv.isCancelled || inv.status === 'cancelled');
                const due = isCancelled ? 0 : Number(inv.amountDue || 0);
                const paid = isCancelled ? 0 : (inv.amountPaid !== undefined ? Number(inv.amountPaid) : Math.max(0, Number(inv.amount || 0) - due));
                return (
                  <tr
                    key={`${inv.number || idx}-${idx}`}
                    style={{
                      backgroundColor: isCancelled ? '#fef2f2' : inv.isDeposit ? '#f0fdf4' : due > 0 ? '#fff1f2' : '#ffffff',
                    }}
                  >
                    <td style={{ ...tdStyle, fontWeight: 800 }}>
                      <span style={isCancelled ? { textDecoration: 'line-through', color: '#64748b' } : undefined}>
                        {inv.isDeposit ? `[DÉPÔT] ${inv.number}` : inv.number}
                      </span>
                      {isCancelled && (
                        <span
                          style={{
                            marginLeft: '5px',
                            backgroundColor: '#dc2626',
                            color: '#ffffff',
                            padding: '1px 4px',
                            borderRadius: '3px',
                            fontSize: '6.3pt',
                            fontWeight: 900,
                            letterSpacing: '0.3px',
                          }}
                        >
                          ANNULÉE
                        </span>
                      )}
                    </td>
                    <td style={{ ...tdStyle, color: isCancelled ? '#64748b' : '#0f172a', textDecoration: isCancelled ? 'line-through' : 'none' }}>
                      {inv.customerName || 'Passager'}
                    </td>
                    <td style={{ ...tdStyle, fontSize: '7.3pt', color: isCancelled ? '#dc2626' : '#475569', fontWeight: isCancelled ? 800 : 400 }}>
                      {isCancelled ? (
                        'ANNULÉE (0 FCFA)'
                      ) : inv.isDeposit ? (
                        `Dépôt (${inv.paymentMethod || 'Espèces'})`
                      ) : (
                        <>
                          <div>{inv.paymentMethod || 'Vente'}</div>
                          {Array.isArray(inv.creditSources) && inv.creditSources.length > 0 && (
                            <div style={{ fontSize: '6.6pt', fontWeight: 800, color: '#b45309', marginTop: '1px' }}>
                              {inv.creditSources.map(cs => `${cs.isAvoir ? 'Avoir' : 'Dépôt'} : ${cs.ref}`).join(' • ')}
                            </div>
                          )}
                        </>
                      )}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 800, color: isCancelled ? '#94a3b8' : '#0f172a', textDecoration: isCancelled ? 'line-through' : 'none' }}>
                      {inv.amount > 0 ? formatPrice(inv.amount) : (isCancelled ? '—' : formatPrice(0))}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 700, color: isCancelled ? '#94a3b8' : '#059669' }}>
                      {isCancelled ? '—' : formatPrice(paid)}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 800, color: !isCancelled && due > 0 ? '#dc2626' : '#94a3b8' }}>
                      {!isCancelled && due > 0 ? formatPrice(due) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${invoiceGroups.length}, 1fr)`,
              gap: '6px',
              alignItems: 'start',
            }}
          >
            {invoiceGroups.map((group, gIdx) => (
              <table key={gIdx} style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={{ ...thStyle, textAlign: 'left' }}>N° Facture</th>
                    <th style={{ ...thStyle, textAlign: 'left' }}>Client</th>
                    <th style={{ ...thStyle, textAlign: 'right' }}>Montant</th>
                  </tr>
                </thead>
                <tbody>
                  {group.map((inv, idx) => {
                    const isCancelled = Boolean(inv.isCancelled || inv.status === 'cancelled');
                    const due = isCancelled ? 0 : Number(inv.amountDue || 0);
                    return (
                      <tr
                        key={`${inv.number || idx}-${idx}`}
                        style={{
                          backgroundColor: isCancelled ? '#fef2f2' : inv.isDeposit ? '#f0fdf4' : due > 0 ? '#fff1f2' : '#ffffff',
                        }}
                      >
                        <td style={{ ...tdStyle, fontWeight: 800, whiteSpace: 'nowrap' }}>
                          <span style={isCancelled ? { textDecoration: 'line-through', color: '#64748b' } : undefined}>
                            {inv.isDeposit ? `DÉP ${inv.number}` : inv.number}
                          </span>
                          {!isCancelled && Array.isArray(inv.creditSources) && inv.creditSources.length > 0 && (
                            <div style={{ fontSize: '6pt', fontWeight: 800, color: '#b45309', whiteSpace: 'normal' }}>
                              {inv.creditSources.map(cs => `${cs.isAvoir ? 'Avoir' : 'Dép.'} ${cs.ref}`).join(', ')}
                            </div>
                          )}
                        </td>
                        <td style={{ ...tdStyle, maxWidth: '95px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: isCancelled ? '#dc2626' : '#0f172a', fontWeight: isCancelled ? 800 : 400 }}>
                          {isCancelled ? 'ANNULÉE' : (inv.customerName || 'Passager')}
                        </td>
                        <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 800, whiteSpace: 'nowrap', color: isCancelled ? '#dc2626' : '#0f172a' }}>
                          {isCancelled ? (
                            <span style={{ fontSize: '6.5pt', fontWeight: 900 }}>ANNULÉE</span>
                          ) : (
                            <>
                              {formatPrice(inv.amount)}
                              {due > 0 && (
                                <span style={{ color: '#dc2626', fontSize: '6.5pt', display: 'block' }}>
                                  Reste: {formatPrice(due)}
                                </span>
                              )}
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ))}
          </div>
        )}
      </div>
        );
      })()}

      {/* 5. Pied de page & Signatures (évite tout saut de page) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: '24px',
          marginTop: '8px',
          paddingTop: '6px',
          borderTop: '1px dashed #94a3b8',
          pageBreakInside: 'avoid',
          breakInside: 'avoid',
        }}
      >
        <div style={{ border: '1px solid #cbd5e1', borderRadius: '4px', padding: '5px 10px', minHeight: '42px' }}>
          <div style={{ fontSize: '7.2pt', fontWeight: 800, textTransform: 'uppercase', color: '#475569' }}>
            Signature du Caissier ({report.cashier || '—'})
          </div>
        </div>
        <div style={{ border: '1px solid #cbd5e1', borderRadius: '4px', padding: '5px 10px', minHeight: '42px' }}>
          <div style={{ fontSize: '7.2pt', fontWeight: 800, textTransform: 'uppercase', color: '#475569' }}>
            Visa Comptabilité / Direction
          </div>
        </div>
      </div>
    </div>
  );
};

export default CashReportA4;

