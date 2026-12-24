import React, { useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import DateField from './DateField';
import { formatPrice } from '../../context/StoreContext';
import { useSales, useSettings, useStores, useUsers } from '../../hooks';
import { getEffectiveDeliveryStatus } from '../../utils/businessRules';
import { getBillingStoreId, isRepatriatedWaitingClient } from '../../utils/repatriationRules';
import {
  CalendarOutlined,
  FileExcelOutlined,
  PrinterOutlined,
} from '@ant-design/icons';
import { Button, Select, Switch, message } from 'antd';

const toYmd = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const parseStart = (ymd) => {
  if (!ymd) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d, 0, 0, 0, 0) : null;
};

const parseEnd = (ymd) => {
  if (!ymd) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d, 23, 59, 59, 999) : null;
};

const escapeHtml = (str) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const fmtNum = (n) => Number(n || 0).toLocaleString('fr-FR');

/**
 * Export complet (Excel multi-onglets & PDF A4 paysage) de l'historique des ventes
 * de toutes les caisses avec choix de plage de dates.
 * Destiné aux rôles Admin, CEO, Comptable et Manager.
 */
const SalesHistoryExportModal = ({
  open,
  onClose,
  defaultStartDate = null,
  defaultEndDate = null,
}) => {
  const { allSales = [] } = useSales();
  const { stores = [] } = useStores();
  const { users = [], staffWithCodes = [] } = useUsers();
  const { companySettings } = useSettings();

  const todayYmd = toYmd(new Date());
  const [startDate, setStartDate] = useState(() => defaultStartDate ?? todayYmd);
  const [endDate, setEndDate] = useState(() => defaultEndDate ?? todayYmd);
  const [selectedStoreIds, setSelectedStoreIds] = useState([]); // vide = tous
  const [selectedCashiers, setSelectedCashiers] = useState([]); // vide = toutes les caisses
  const [includeCancelled, setIncludeCancelled] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (defaultStartDate !== null) setStartDate(defaultStartDate);
    if (defaultEndDate !== null) setEndDate(defaultEndDate);
  }, [open, defaultStartDate, defaultEndDate]);

  const applyPreset = (preset) => {
    const now = new Date();
    if (preset === 'today') {
      const t = toYmd(now);
      setStartDate(t);
      setEndDate(t);
    } else if (preset === '7d') {
      const from = new Date(now);
      from.setDate(from.getDate() - 6);
      setStartDate(toYmd(from));
      setEndDate(toYmd(now));
    } else if (preset === 'month') {
      const from = new Date(now.getFullYear(), now.getMonth(), 1);
      setStartDate(toYmd(from));
      setEndDate(toYmd(now));
    } else if (preset === 'prev_month') {
      const from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const to = new Date(now.getFullYear(), now.getMonth(), 0);
      setStartDate(toYmd(from));
      setEndDate(toYmd(to));
    } else if (preset === 'all') {
      setStartDate('');
      setEndDate('');
    }
  };

  const storeName = (id) => stores.find((s) => String(s.id) === String(id))?.name || 'Magasin principal';
  const cashierSource = staffWithCodes.length > 0 ? staffWithCodes : users;

  const allCashierNames = useMemo(() => {
    const set = new Set();
    cashierSource.filter((u) => u.role === 'cashier').forEach((u) => u.name && set.add(u.name));
    (allSales || []).forEach((s) => s?.cashier && set.add(s.cashier));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [cashierSource, allSales]);

  // Filtrage des ventes selon la plage de dates, les magasins et les caisses
  const filteredSales = useMemo(() => {
    const from = parseStart(startDate);
    const to = parseEnd(endDate);
    const storeSet = new Set(selectedStoreIds.map(String));
    const cashierSet = new Set(selectedCashiers);

    return (allSales || [])
      .filter((s) => {
        if (!s) return false;
        if (s.paymentMethod === 'Reprise Antérieure') return false;
        if (!includeCancelled && s.status === 'cancelled') return false;
        const d = new Date(s.date);
        if (from && d < from) return false;
        if (to && d > to) return false;
        const billingId = getBillingStoreId(s, users);
        if (storeSet.size > 0 && !storeSet.has(String(billingId))) return false;
        if (cashierSet.size > 0 && !cashierSet.has(s.cashier || '')) return false;
        return true;
      })
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [allSales, startDate, endDate, selectedStoreIds, selectedCashiers, includeCancelled, users]);

  // Synthèse globale et récapitulatif par caisse (hors factures annulées dans les totaux financiers)
  const { summary, cashierRecap } = useMemo(() => {
    let activeCount = 0;
    let returnCount = 0;
    let cancelledCount = 0;
    let grossTotal = 0;
    let discountTotal = 0;
    let netTotal = 0;
    let paidTotal = 0;
    let dueTotal = 0;

    const byCashier = new Map();

    filteredSales.forEach((s) => {
      const isCancelled = s.status === 'cancelled';
      if (isCancelled) {
        cancelledCount += 1;
        return;
      }
      const isRet = s.type === 'return';
      if (isRet) returnCount += 1;
      else activeCount += 1;

      const net = Number(s.total || 0);
      const disc = isRet ? 0 : Number(s.discount || 0);
      const gross = isRet ? net : Number(s.itemsTotal ?? net + disc);
      const due = isRet ? 0 : Number(s.amountDue || 0);
      const paid = isRet ? net : Number(s.amountPaid ?? Math.max(0, net - due));

      grossTotal += gross;
      discountTotal += disc;
      netTotal += net;
      paidTotal += paid;
      dueTotal += due;

      const cName = s.cashier || 'Non attribué';
      if (!byCashier.has(cName)) {
        const u = cashierSource.find((x) => x.name === cName);
        const stId = u?.storeId || getBillingStoreId(s, users);
        byCashier.set(cName, {
          cashier: cName,
          code: u?.staffCode || s.cashierCode || '',
          storeName: stId ? storeName(stId) : '—',
          invoiceCount: 0,
          returnCount: 0,
          gross: 0,
          discount: 0,
          net: 0,
          paid: 0,
          due: 0,
        });
      }
      const grp = byCashier.get(cName);
      if (isRet) grp.returnCount += 1;
      else grp.invoiceCount += 1;
      grp.gross += gross;
      grp.discount += disc;
      grp.net += net;
      grp.paid += paid;
      grp.due += due;
    });

    const recap = Array.from(byCashier.values()).sort((a, b) => b.net - a.net);

    return {
      summary: {
        totalRows: filteredSales.length,
        activeCount,
        returnCount,
        cancelledCount,
        grossTotal,
        discountTotal,
        netTotal,
        paidTotal,
        dueTotal,
      },
      cashierRecap: recap,
    };
  }, [filteredSales, cashierSource, users, stores]);

  if (!open) return null;

  const periodLabel =
    startDate && endDate
      ? startDate === endDate
        ? `Le ${new Date(parseStart(startDate)).toLocaleDateString('fr-FR')}`
        : `Du ${new Date(parseStart(startDate)).toLocaleDateString('fr-FR')} au ${new Date(parseStart(endDate)).toLocaleDateString('fr-FR')}`
      : startDate
        ? `À partir du ${new Date(parseStart(startDate)).toLocaleDateString('fr-FR')}`
        : endDate
          ? `Jusqu'au ${new Date(parseStart(endDate)).toLocaleDateString('fr-FR')}`
          : 'Toutes les dates';

  const getDeliveryLabel = (sale) => {
    if (sale.status === 'cancelled') return 'ANNULÉE';
    if (sale.type === 'return') return 'RETOUR / AVOIR';
    const hasWaiting = (sale.items || []).some((it) => isRepatriatedWaitingClient(it));
    const eff = getEffectiveDeliveryStatus(sale);
    if (eff === 'delivered') return 'LIVRÉ';
    if (hasWaiting) return 'EN BOUTIQUE (ATTENTE CLIENT)';
    if (eff === 'partially_delivered') return 'PARTIEL';
    return 'NON LIVRÉ';
  };

  const getPaymentLabel = (sale) => {
    if (sale.status === 'cancelled') return 'ANNULÉE';
    if (sale.type === 'return') return sale.paymentMethod || 'AVOIR';
    if (!sale.paymentStatus || sale.paymentStatus === 'fully_paid') return 'SOLDÉE';
    if (sale.paymentStatus === 'partial') return 'PARTIELLE';
    return 'IMPAYÉE';
  };

  const formatSaleItemsText = (sale) =>
    (sale.items || [])
      .map((it) => {
        const qty = Math.abs(Number(it.quantity || 0));
        const delStore = storeName(it.storeId || sale.storeId);
        const origStore = it.originStoreId ? storeName(it.originStoreId) : null;
        const moved = origStore ? ` [Déplacé de ${origStore} → ${delStore}]` : ` [${delStore}]`;
        return `${qty}x ${it.name}${moved}`;
      })
      .join(' ; ');

  const handleExportExcel = async () => {
    if (filteredSales.length === 0) {
      message.warning('Aucune vente trouvée sur cette plage de dates.');
      return;
    }
    setExportingExcel(true);
    try {
      const ExcelJS = (await import('exceljs')).default || (await import('exceljs'));
      const workbook = new ExcelJS.Workbook();
      const fcfaFmt = '#,##0 "FCFA"';
      const thinBorder = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };
      const strongBorder = {
        top: { style: 'medium', color: { argb: 'FF000000' } },
        left: { style: 'thin', color: { argb: 'FF000000' } },
        bottom: { style: 'medium', color: { argb: 'FF000000' } },
        right: { style: 'thin', color: { argb: 'FF000000' } },
      };

      // ── ONGLET 1 : JOURNAL DES VENTES ──
      const ws = workbook.addWorksheet('JOURNAL DES VENTES');
      ws.columns = [
        { width: 16 }, // A N° Facture
        { width: 14 }, // B Type
        { width: 13 }, // C Date
        { width: 10 }, // D Heure
        { width: 20 }, // E Magasin Facturation
        { width: 22 }, // F Caisse / Caissier
        { width: 22 }, // G Client
        { width: 15 }, // H Tél Client
        { width: 46 }, // I Articles & Magasins
        { width: 18 }, // J Brut
        { width: 16 }, // K Remise
        { width: 18 }, // L Net Total
        { width: 18 }, // M Encaissé
        { width: 18 }, // N Reste Dû
        { width: 18 }, // O Mode règlement
        { width: 15 }, // P Statut paiement
        { width: 24 }, // Q Statut livraison
      ];

      ws.mergeCells('A1:Q1');
      ws.getCell('A1').value = `${(companySettings?.name || 'ENTREPRISE').toUpperCase()} — HISTORIQUE DES VENTES (${periodLabel})`;
      ws.getCell('A1').font = { name: 'Calibri', size: 13, bold: true };
      ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
      ws.getRow(1).height = 26;

      const hRow = ws.addRow([
        'N° FACTURE',
        'TYPE',
        'DATE',
        'HEURE',
        'MAGASIN CAISSE',
        'CAISSE / CAISSIER',
        'CLIENT',
        'TÉLÉPHONE',
        'ARTICLES & MAGASINS DE LIVRAISON',
        'MONTANT BRUT',
        'REMISE',
        'NET À PAYER',
        'MONTANT PAYÉ',
        'RESTE DÛ',
        'MODE PAIEMENT',
        'STATUT PAIEMENT',
        'STATUT LIVRAISON',
      ]);
      hRow.height = 26;
      hRow.eachCell((cell) => {
        cell.font = { name: 'Calibri', size: 10, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        cell.border = strongBorder;
      });

      filteredSales.forEach((s) => {
        const dt = new Date(s.date);
        const isCancelled = s.status === 'cancelled';
        const isRet = s.type === 'return';
        const billingName = storeName(getBillingStoreId(s, users));
        const net = isCancelled ? 0 : Number(s.total || 0);
        const disc = isCancelled || isRet ? 0 : Number(s.discount || 0);
        const gross = isCancelled ? 0 : isRet ? net : Number(s.itemsTotal ?? net + disc);
        const due = isCancelled || isRet ? 0 : Number(s.amountDue || 0);
        const paid = isCancelled ? 0 : isRet ? net : Number(s.amountPaid ?? Math.max(0, net - due));

        const r = ws.addRow([
          s.invoiceNumber || `#${s.id}`,
          isCancelled ? 'ANNULÉE' : isRet ? `RETOUR (${s.originalInvoiceNumber || ''})` : 'VENTE',
          dt.toLocaleDateString('fr-FR'),
          dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
          billingName,
          s.cashier || '—',
          s.customerName || 'Passager',
          s.customerPhone || '',
          formatSaleItemsText(s),
          gross,
          disc,
          net,
          paid,
          due,
          s.paymentMethod || '—',
          getPaymentLabel(s),
          getDeliveryLabel(s),
        ]);
        r.eachCell((cell, col) => {
          cell.font = { name: 'Calibri', size: 10, bold: col === 1 || col === 12 };
          cell.border = thinBorder;
          cell.alignment = {
            vertical: 'middle',
            horizontal: col >= 10 && col <= 14 ? 'right' : col <= 4 || col >= 15 ? 'center' : 'left',
            wrapText: col === 9,
          };
          if (col >= 10 && col <= 14) cell.numFmt = fcfaFmt;
        });
      });

      const totIdx = filteredSales.length + 3;
      ws.mergeCells(`A${totIdx}:I${totIdx}`);
      ws.getCell(`A${totIdx}`).value = `TOTAL (${summary.activeCount} ventes, ${summary.returnCount} retours)`;
      ws.getCell(`A${totIdx}`).font = { name: 'Calibri', size: 11, bold: true };
      ws.getCell(`A${totIdx}`).alignment = { horizontal: 'right', vertical: 'middle' };

      [
        ['J', summary.grossTotal],
        ['K', summary.discountTotal],
        ['L', summary.netTotal],
        ['M', summary.paidTotal],
        ['N', summary.dueTotal],
      ].forEach(([col, val]) => {
        const c = ws.getCell(`${col}${totIdx}`);
        c.value = { formula: `SUM(${col}3:${col}${totIdx - 1})`, result: val };
        c.font = { name: 'Calibri', size: 11, bold: true };
        c.alignment = { horizontal: 'right', vertical: 'middle' };
        c.numFmt = fcfaFmt;
      });
      ws.getRow(totIdx).height = 24;
      for (let c = 1; c <= 17; c++) ws.getCell(totIdx, c).border = strongBorder;

      // ── ONGLET 2 : RÉCAP PAR CAISSE ──
      const wsCaisse = workbook.addWorksheet('RÉCAP PAR CAISSE');
      wsCaisse.columns = [
        { width: 14 },
        { width: 24 },
        { width: 22 },
        { width: 14 },
        { width: 14 },
        { width: 20 },
        { width: 18 },
        { width: 22 },
        { width: 20 },
        { width: 20 },
      ];
      wsCaisse.mergeCells('A1:J1');
      wsCaisse.getCell('A1').value = `RÉCAPITULATIF PAR CAISSE — ${periodLabel}`;
      wsCaisse.getCell('A1').font = { name: 'Calibri', size: 12, bold: true };
      wsCaisse.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
      wsCaisse.getRow(1).height = 24;

      const hc = wsCaisse.addRow([
        'CODE CAISSE',
        'CAISSIER',
        'MAGASIN',
        'NB VENTES',
        'NB RETOURS',
        'VENTES BRUTES',
        'REMISES',
        "CHIFFRE D'AFFAIRES NET",
        'TOTAL ENCAISSÉ',
        'RESTE DÛ (CRÉANCES)',
      ]);
      hc.height = 25;
      hc.eachCell((cell) => {
        cell.font = { name: 'Calibri', size: 10, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        cell.border = strongBorder;
      });

      cashierRecap.forEach((c) => {
        const r = wsCaisse.addRow([
          c.code ? `Caisse ${c.code}` : '—',
          c.cashier,
          c.storeName,
          c.invoiceCount,
          c.returnCount,
          c.gross,
          c.discount,
          c.net,
          c.paid,
          c.due,
        ]);
        r.eachCell((cell, col) => {
          cell.font = { name: 'Calibri', size: 10, bold: col === 2 || col === 8 };
          cell.border = thinBorder;
          cell.alignment = {
            vertical: 'middle',
            horizontal: col >= 6 ? 'right' : col === 1 || col === 4 || col === 5 ? 'center' : 'left',
          };
          if (col >= 6) cell.numFmt = fcfaFmt;
        });
      });

      const cTot = cashierRecap.length + 3;
      wsCaisse.mergeCells(`A${cTot}:C${cTot}`);
      wsCaisse.getCell(`A${cTot}`).value = 'TOTAL TOUTES CAISSES';
      wsCaisse.getCell(`A${cTot}`).font = { name: 'Calibri', size: 11, bold: true };
      wsCaisse.getCell(`A${cTot}`).alignment = { horizontal: 'center', vertical: 'middle' };
      wsCaisse.getCell(`D${cTot}`).value = summary.activeCount;
      wsCaisse.getCell(`D${cTot}`).alignment = { horizontal: 'center' };
      wsCaisse.getCell(`D${cTot}`).font = { bold: true };
      wsCaisse.getCell(`E${cTot}`).value = summary.returnCount;
      wsCaisse.getCell(`E${cTot}`).alignment = { horizontal: 'center' };
      wsCaisse.getCell(`E${cTot}`).font = { bold: true };
      [
        ['F', summary.grossTotal],
        ['G', summary.discountTotal],
        ['H', summary.netTotal],
        ['I', summary.paidTotal],
        ['J', summary.dueTotal],
      ].forEach(([col, val]) => {
        const cell = wsCaisse.getCell(`${col}${cTot}`);
        cell.value = cashierRecap.length > 0 ? { formula: `SUM(${col}3:${col}${cTot - 1})`, result: val } : 0;
        cell.font = { name: 'Calibri', size: 11, bold: true };
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        cell.numFmt = fcfaFmt;
      });
      wsCaisse.getRow(cTot).height = 24;
      for (let c = 1; c <= 10; c++) wsCaisse.getCell(cTot, c).border = strongBorder;

      // ── ONGLET 3 : DÉTAIL PAR ARTICLE ──
      const wsItems = workbook.addWorksheet('DÉTAIL PAR ARTICLE');
      wsItems.columns = [
        { width: 16 },
        { width: 18 },
        { width: 22 },
        { width: 20 },
        { width: 22 },
        { width: 34 },
        { width: 20 },
        { width: 22 },
        { width: 12 },
        { width: 12 },
        { width: 18 },
        { width: 20 },
      ];
      const hi = wsItems.addRow([
        'N° FACTURE',
        'DATE & HEURE',
        'CAISSIER',
        'MAGASIN CAISSE',
        'CLIENT',
        'ARTICLE',
        'MAGASIN LIVRAISON',
        'DÉPLACEMENT INTERNE',
        'QTÉ',
        'LIVRÉ',
        'PRIX UNITAIRE',
        'TOTAL LIGNE',
      ]);
      hi.height = 24;
      hi.eachCell((cell) => {
        cell.font = { name: 'Calibri', size: 10, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        cell.border = strongBorder;
      });

      filteredSales.forEach((s) => {
        if (s.status === 'cancelled') return;
        const dt = new Date(s.date);
        const billingName = storeName(getBillingStoreId(s, users));
        const sign = s.type === 'return' ? -1 : 1;
        (s.items || []).forEach((it) => {
          const qty = sign * Math.abs(Number(it.quantity || 0));
          const del = s.type === 'return'
            ? qty
            : it.isDelivered
              ? Number(it.quantity || 0)
              : Number(it.quantityDelivered || 0);
          const price = Number(it.price || 0);
          const delStore = storeName(it.storeId || s.storeId);
          const origStore = it.originStoreId ? storeName(it.originStoreId) : '';
          const rapInfo = origStore
            ? `De ${origStore} → ${delStore}${it.repatriatedBy ? ` (${it.repatriatedBy})` : ''}`
            : '—';

          const r = wsItems.addRow([
            s.invoiceNumber || `#${s.id}`,
            `${dt.toLocaleDateString('fr-FR')} ${dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`,
            s.cashier || '—',
            billingName,
            s.customerName || 'Passager',
            it.name || '',
            delStore,
            rapInfo,
            qty,
            del,
            price,
            qty * price,
          ]);
          r.eachCell((cell, col) => {
            cell.font = { name: 'Calibri', size: 10, bold: col === 1 || col === 12 };
            cell.border = thinBorder;
            if (col === 11 || col === 12) {
              cell.alignment = { horizontal: 'right', vertical: 'middle' };
              cell.numFmt = fcfaFmt;
            } else if (col === 9 || col === 10) {
              cell.alignment = { horizontal: 'center', vertical: 'middle' };
            }
          });
        });
      });

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const slug = `${startDate || 'debut'}_${endDate || 'fin'}`;
      const link = document.createElement('a');
      link.href = url;
      link.download = `Historique_Ventes_Toutes_Caisses_${slug}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      message.success('Historique des ventes exporté en Excel avec succès.');
    } catch (err) {
      message.error(`Erreur export Excel : ${err.message}`);
    } finally {
      setExportingExcel(false);
    }
  };

  const handleExportPdf = () => {
    if (filteredSales.length === 0) {
      message.warning('Aucune vente trouvée sur cette plage de dates.');
      return;
    }
    const win = window.open('', '_blank');
    if (!win) {
      message.error("Impossible d'ouvrir la fenêtre PDF (vérifiez le bloqueur de popups).");
      return;
    }

    const recapRowsHtml = cashierRecap
      .map(
        (c) => `
        <tr>
          <td class="center">${escapeHtml(c.code ? `Caisse ${c.code}` : '—')}</td>
          <td><strong>${escapeHtml(c.cashier)}</strong></td>
          <td>${escapeHtml(c.storeName)}</td>
          <td class="center">${c.invoiceCount}${c.returnCount > 0 ? ` (+${c.returnCount} ret.)` : ''}</td>
          <td class="money">${fmtNum(c.gross)} FCFA</td>
          <td class="money">${fmtNum(c.discount)} FCFA</td>
          <td class="money"><strong>${fmtNum(c.net)} FCFA</strong></td>
          <td class="money">${fmtNum(c.paid)} FCFA</td>
          <td class="money">${fmtNum(c.due)} FCFA</td>
        </tr>
      `
      )
      .join('');

    const salesRowsHtml = filteredSales
      .map((s) => {
        const dt = new Date(s.date);
        const isCancelled = s.status === 'cancelled';
        const isRet = s.type === 'return';
        const billingName = storeName(getBillingStoreId(s, users));
        const net = Number(s.total || 0);
        const disc = isRet ? 0 : Number(s.discount || 0);
        const due = isRet ? 0 : Number(s.amountDue || 0);
        const paid = isRet ? net : Number(s.amountPaid ?? Math.max(0, net - due));

        const itemsHtml = (s.items || [])
          .map((it) => {
            const qty = Math.abs(Number(it.quantity || 0));
            const delStore = storeName(it.storeId || s.storeId);
            const origStore = it.originStoreId ? storeName(it.originStoreId) : null;
            const rapTxt = origStore
              ? ` <em>(Déplacé de ${escapeHtml(origStore)} → ${escapeHtml(delStore)}${it.repatriatedBy ? ` par ${escapeHtml(it.repatriatedBy)}` : ''})</em>`
              : ` [${escapeHtml(delStore)}]`;
            return `<div>• <strong>${qty}x ${escapeHtml(it.name)}</strong>${rapTxt} — ${fmtNum(it.price)} FCFA</div>`;
          })
          .join('');

        return `
          <tr class="${isCancelled ? 'cancelled' : ''}">
            <td><strong>${escapeHtml(s.invoiceNumber || `#${s.id}`)}</strong>${isRet ? `<div class="sub">Retour #${escapeHtml(s.originalInvoiceNumber || '')}</div>` : ''}${isCancelled ? '<div class="sub">[ANNULÉE]</div>' : ''}</td>
            <td class="center">${dt.toLocaleDateString('fr-FR')}<div class="sub">${dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</div></td>
            <td><strong>${escapeHtml(s.cashier || '—')}</strong><div class="sub">${escapeHtml(billingName)}</div></td>
            <td><strong>${escapeHtml(s.customerName || 'Passager')}</strong>${s.customerPhone ? `<div class="sub">${escapeHtml(s.customerPhone)}</div>` : ''}</td>
            <td class="items">${itemsHtml || '—'}</td>
            <td class="money">${disc > 0 ? `-${fmtNum(disc)} FCFA` : '—'}</td>
            <td class="money"><strong>${fmtNum(net)} FCFA</strong></td>
            <td class="money">${fmtNum(paid)} FCFA</td>
            <td class="money">${due > 0 ? `<strong>${fmtNum(due)} FCFA</strong>` : '0 FCFA'}</td>
            <td class="center">${escapeHtml(s.paymentMethod || '—')}<div class="sub">${escapeHtml(getPaymentLabel(s))}</div></td>
            <td class="center">${escapeHtml(getDeliveryLabel(s))}</td>
          </tr>
        `;
      })
      .join('');

    win.document.write(`
      <!DOCTYPE html>
      <html lang="fr">
        <head>
          <meta charset="utf-8" />
          <title>Historique_Ventes_${startDate || 'tout'}_${endDate || 'tout'}</title>
          <style>
            @page { size: A4 landscape; margin: 0; }
            * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
            body { margin: 0; padding: 8mm; font-family: Arial, Helvetica, sans-serif; color: #000; background: #fff; font-size: 8pt; }
            .header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #000; padding-bottom: 6px; margin-bottom: 8px; }
            .company { font-size: 13pt; font-weight: 900; text-transform: uppercase; }
            .doc-title { font-size: 10.5pt; font-weight: 800; margin-top: 2px; }
            .meta { text-align: right; font-size: 8pt; font-weight: 700; }
            .kpis { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 10px; }
            .kpi { border: 1.5px solid #000; padding: 6px 8px; }
            .kpi-lbl { font-size: 7pt; font-weight: 800; text-transform: uppercase; }
            .kpi-val { font-size: 10.5pt; font-weight: 900; margin-top: 2px; }
            h3 { margin: 10px 0 4px; font-size: 9.5pt; text-transform: uppercase; font-weight: 900; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
            th, td { border: 1px solid #000; padding: 4px 5px; vertical-align: top; color: #000; }
            thead th { background: #e2e8f0; font-size: 7.4pt; font-weight: 900; text-transform: uppercase; text-align: center; }
            .center { text-align: center; }
            .money { text-align: right; white-space: nowrap; }
            .sub { font-size: 7pt; margin-top: 1px; }
            .items { font-size: 7.5pt; line-height: 1.25; }
            .tot td { border-top: 2px solid #000; font-weight: 900; background: #f8fafc; }
            .cancelled td { text-decoration: line-through; opacity: 0.65; }
            tr { page-break-inside: avoid; break-inside: avoid; }
          </style>
        </head>
        <body>
          <div class="header">
            <div>
              <div class="company">${escapeHtml(companySettings?.name || 'STOCK EXPERT')}</div>
              <div class="doc-title">HISTORIQUE DÉTAILLÉ DES VENTES — TOUTES LES CAISSES</div>
            </div>
            <div class="meta">
              <div>Période : ${escapeHtml(periodLabel)}</div>
              <div>Imprimé le ${new Date().toLocaleString('fr-FR')}</div>
            </div>
          </div>

          <div class="kpis">
            <div class="kpi"><div class="kpi-lbl">Opérations</div><div class="kpi-val">${summary.activeCount} ventes${summary.returnCount > 0 ? ` / ${summary.returnCount} ret.` : ''}</div></div>
            <div class="kpi"><div class="kpi-lbl">Caisses actives</div><div class="kpi-val">${cashierRecap.length}</div></div>
            <div class="kpi"><div class="kpi-lbl">Chiffre d'Affaires Net</div><div class="kpi-val">${fmtNum(summary.netTotal)} FCFA</div></div>
            <div class="kpi"><div class="kpi-lbl">Total Encaissé</div><div class="kpi-val">${fmtNum(summary.paidTotal)} FCFA</div></div>
            <div class="kpi"><div class="kpi-lbl">Reste Dû (Créances)</div><div class="kpi-val">${fmtNum(summary.dueTotal)} FCFA</div></div>
          </div>

          <h3>1. Récapitulatif par Caisse</h3>
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Caissier</th>
                <th>Magasin</th>
                <th>Opérations</th>
                <th>Ventes Brutes</th>
                <th>Remises</th>
                <th>CA Net</th>
                <th>Total Encaissé</th>
                <th>Reste Dû</th>
              </tr>
            </thead>
            <tbody>
              ${recapRowsHtml}
              <tr class="tot">
                <td colspan="3" class="center">TOTAL GÉNÉRAL</td>
                <td class="center">${summary.activeCount} ventes</td>
                <td class="money">${fmtNum(summary.grossTotal)} FCFA</td>
                <td class="money">${fmtNum(summary.discountTotal)} FCFA</td>
                <td class="money">${fmtNum(summary.netTotal)} FCFA</td>
                <td class="money">${fmtNum(summary.paidTotal)} FCFA</td>
                <td class="money">${fmtNum(summary.dueTotal)} FCFA</td>
              </tr>
            </tbody>
          </table>

          <h3>2. Journal Détaillé des Factures (${filteredSales.length} lignes)</h3>
          <table>
            <thead>
              <tr>
                <th>N° Facture</th>
                <th>Date</th>
                <th>Caisse / Boutique</th>
                <th>Client</th>
                <th>Articles & Magasins de livraison</th>
                <th>Remise</th>
                <th>Net à Payer</th>
                <th>Payé</th>
                <th>Reste Dû</th>
                <th>Règlement</th>
                <th>Livraison</th>
              </tr>
            </thead>
            <tbody>${salesRowsHtml}</tbody>
          </table>
          <script>
            window.onload = function () {
              setTimeout(function () { window.focus(); window.print(); }, 250);
            };
          </script>
        </body>
      </html>
    `);
    win.document.close();
  };

  return (
    <Modal
      title="Exporter l'historique des ventes (Toutes les caisses — Excel / PDF)"
      width={780}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-2 flex-wrap w-full">
          <Button onClick={onClose}>Fermer</Button>
          <div className="flex items-center gap-2">
            <Button
              icon={<PrinterOutlined />}
              onClick={handleExportPdf}
              disabled={filteredSales.length === 0}
            >
              Télécharger / Imprimer PDF
            </Button>
            <Button
              type="primary"
              icon={<FileExcelOutlined />}
              loading={exportingExcel}
              onClick={handleExportExcel}
              disabled={filteredSales.length === 0}
            >
              Télécharger Excel (.xlsx)
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* 1. Plage de dates + raccourcis */}
        <div className="space-y-2 rounded-xl border border-black/10 dark:border-white/10 p-3.5 bg-black/[0.02] dark:bg-white/[0.02]">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-bold text-text-heading flex items-center gap-1.5">
              <CalendarOutlined className="text-primary" /> 1. Plage de dates
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              {[
                ['today', "Aujourd'hui"],
                ['7d', '7 derniers jours'],
                ['month', 'Ce mois'],
                ['prev_month', 'Mois précédent'],
                ['all', 'Toutes les dates'],
              ].map(([key, lbl]) => (
                <Button key={key} size="small" onClick={() => applyPreset(key)} className="text-[0.7rem]">
                  {lbl}
                </Button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap pt-1">
            <span className="text-xs text-text-muted">Du</span>
            <DateField value={startDate} onChange={setStartDate} placeholder="Date début" />
            <span className="text-xs text-text-muted">au</span>
            <DateField value={endDate} onChange={setEndDate} placeholder="Date fin" />
          </div>
        </div>

        {/* 2. Filtres optionnels Caisses & Magasins */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-[0.68rem] font-bold uppercase tracking-wider text-text-muted block">
              2. Caisses (vide = toutes les caisses)
            </label>
            <Select
              mode="multiple"
              allowClear
              className="w-full"
              placeholder="Toutes les caisses"
              value={selectedCashiers}
              onChange={setSelectedCashiers}
              options={allCashierNames.map((n) => ({ value: n, label: n }))}
            />
          </div>
          <div className="space-y-1">
            <label className="text-[0.68rem] font-bold uppercase tracking-wider text-text-muted block">
              3. Magasins (vide = tous les magasins)
            </label>
            <Select
              mode="multiple"
              allowClear
              className="w-full"
              placeholder="Tous les magasins"
              value={selectedStoreIds}
              onChange={setSelectedStoreIds}
              options={stores.map((s) => ({ value: String(s.id), label: s.name }))}
            />
          </div>
        </div>

        {/* 3. Option factures annulées */}
        <div className="flex items-center justify-between gap-3 rounded-xl border border-black/10 dark:border-white/10 px-3.5 py-2.5">
          <div>
            <div className="text-xs font-bold text-text-heading">Inclure les factures annulées</div>
            <div className="text-[0.68rem] text-text-muted">
              Si activé, elles apparaissent barrées à titre d'audit sans fausser le chiffre d'affaires.
            </div>
          </div>
          <Switch checked={includeCancelled} onChange={setIncludeCancelled} />
        </div>

        {/* 4. Aperçu en direct */}
        <div className="rounded-xl border border-black/10 dark:border-white/10 overflow-hidden">
          <div className="px-3.5 py-2 bg-black/5 dark:bg-white/5 text-[0.7rem] font-bold uppercase tracking-wider text-text-muted flex items-center justify-between">
            <span>Aperçu ({periodLabel})</span>
            <span>{cashierRecap.length} caisse(s) • {filteredSales.length} ligne(s)</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-3 text-xs">
            <div className="rounded-lg bg-black/[0.02] dark:bg-white/[0.03] p-2.5">
              <div className="text-[0.65rem] text-text-muted uppercase font-bold">Ventes / Retours</div>
              <div className="font-black text-sm text-text-heading mt-0.5">
                {summary.activeCount} / {summary.returnCount}
              </div>
            </div>
            <div className="rounded-lg bg-emerald-500/10 p-2.5">
              <div className="text-[0.65rem] text-emerald-700 dark:text-emerald-400 uppercase font-bold">CA Net</div>
              <div className="font-black text-sm text-emerald-600 dark:text-emerald-400 mt-0.5">
                {formatPrice(summary.netTotal)}
              </div>
            </div>
            <div className="rounded-lg bg-blue-500/10 p-2.5">
              <div className="text-[0.65rem] text-blue-700 dark:text-blue-400 uppercase font-bold">Total Encaissé</div>
              <div className="font-black text-sm text-blue-600 dark:text-blue-400 mt-0.5">
                {formatPrice(summary.paidTotal)}
              </div>
            </div>
            <div className="rounded-lg bg-red-500/10 p-2.5">
              <div className="text-[0.65rem] text-red-700 dark:text-red-400 uppercase font-bold">Reste Dû</div>
              <div className="font-black text-sm text-red-600 dark:text-red-400 mt-0.5">
                {formatPrice(summary.dueTotal)}
              </div>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default SalesHistoryExportModal;
