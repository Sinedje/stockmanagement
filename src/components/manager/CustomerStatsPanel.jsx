import React, { useMemo, useState } from 'react';
import { Table } from '../ui';
import Modal from '../common/Modal';
import DateField from '../common/DateField';
import SearchComponent from '../common/SearchComponent';
import { formatPrice } from '../../context/StoreContext';
import { useCustomers, useSales, useSettings, useStores, useUsers } from '../../hooks';
import { getBillingStoreId } from '../../utils/repatriationRules';
import {
  CalendarOutlined,
  CrownOutlined,
  DownloadOutlined,
  EyeOutlined,
  FileExcelOutlined,
  PrinterOutlined,
  TeamOutlined,
  UserAddOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { Button, Select, Switch, Tag, message } from 'antd';

const DAY_MS = 24 * 60 * 60 * 1000;
const INACTIVE_DAYS = 60;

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
const fmtNum = (n) => Number(n || 0).toLocaleString('fr-FR');
const escapeHtml = (str) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const GUEST_KEY = '__guest__';
const normName = (s) => String(s || '').trim().toLowerCase();
const isGuestName = (s) => {
  const n = normName(s);
  return !n || n === 'passager' || n === 'client divers' || n === 'divers' || n === 'comptoir';
};

const getClientKey = (sale) => {
  if (sale.customerId) return `id:${sale.customerId}`;
  if (sale.customerPhone && String(sale.customerPhone).trim()) return `tel:${String(sale.customerPhone).replace(/\s+/g, '')}`;
  if (!isGuestName(sale.customerName)) return `nom:${normName(sale.customerName)}`;
  return GUEST_KEY;
};

/**
 * Statistiques clients : achats, montants, panier moyen, fréquence, articles préférés,
 * créances, dépôts, segmentation (VIP / Fidèle / Nouveau / Inactif) et exports Excel / PDF.
 * Destiné aux rôles Admin, CEO, Manager et Comptable.
 */
const CustomerStatsPanel = () => {
  const { allSales = [] } = useSales();
  const { stores = [] } = useStores();
  const { users = [] } = useUsers();
  const { companySettings } = useSettings();
  const customersCtx = useCustomersSafe();

  const todayYmd = toYmd(new Date());
  const firstOfMonth = toYmd(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [startDate, setStartDate] = useState(firstOfMonth);
  const [endDate, setEndDate] = useState(todayYmd);
  const [storeFilter, setStoreFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [segment, setSegment] = useState('all'); // all | vip | loyal | new | inactive | debt
  const [includeGuests, setIncludeGuests] = useState(false);
  const [selectedKey, setSelectedKey] = useState(null);
  const [exportingExcel, setExportingExcel] = useState(false);

  const storeName = (id) => stores.find((s) => String(s.id) === String(id))?.name || 'Magasin';

  const applyPreset = (p) => {
    const now = new Date();
    if (p === 'today') { setStartDate(toYmd(now)); setEndDate(toYmd(now)); }
    else if (p === '7d') { const f = new Date(now); f.setDate(f.getDate() - 6); setStartDate(toYmd(f)); setEndDate(toYmd(now)); }
    else if (p === 'month') { setStartDate(toYmd(new Date(now.getFullYear(), now.getMonth(), 1))); setEndDate(toYmd(now)); }
    else if (p === 'prev_month') { setStartDate(toYmd(new Date(now.getFullYear(), now.getMonth() - 1, 1))); setEndDate(toYmd(new Date(now.getFullYear(), now.getMonth(), 0))); }
    else if (p === 'year') { setStartDate(toYmd(new Date(now.getFullYear(), 0, 1))); setEndDate(toYmd(now)); }
    else if (p === 'all') { setStartDate(''); setEndDate(''); }
  };

  // Ventes valides (hors annulées / reprises), filtrées par boutique de facturation
  const baseSales = useMemo(
    () =>
      (allSales || []).filter((s) => {
        if (!s || s.status === 'cancelled') return false;
        if (s.paymentMethod === 'Reprise Antérieure') return false;
        if (storeFilter !== 'all' && String(getBillingStoreId(s, users)) !== String(storeFilter)) return false;
        return true;
      }),
    [allSales, storeFilter, users]
  );

  // Première / dernière date d'achat sur tout l'historique (pour Nouveau / Inactif)
  const lifetimeByKey = useMemo(() => {
    const m = new Map();
    baseSales.forEach((s) => {
      if (s.type === 'return') return;
      const k = getClientKey(s);
      const t = new Date(s.date).getTime();
      const cur = m.get(k) || { first: t, last: t };
      if (t < cur.first) cur.first = t;
      if (t > cur.last) cur.last = t;
      m.set(k, cur);
    });
    return m;
  }, [baseSales]);

  const clients = useMemo(() => {
    const from = parseStart(startDate);
    const to = parseEnd(endDate);
    const nowMs = Date.now();
    const map = new Map();

    baseSales.forEach((s) => {
      const d = new Date(s.date);
      if (from && d < from) return;
      if (to && d > to) return;
      const key = getClientKey(s);
      if (key === GUEST_KEY && !includeGuests) return;

      const isRet = s.type === 'return';
      const net = Number(s.total || 0); // négatif pour un retour
      const due = isRet ? 0 : Number(s.amountDue || 0);
      const paid = isRet ? net : Number(s.amountPaid ?? Math.max(0, net - due));

      if (!map.has(key)) {
        const cust = customersCtx.find((c) => key === `id:${c.id}` || (c.phone && key === `tel:${String(c.phone).replace(/\s+/g, '')}`));
        map.set(key, {
          key,
          name: key === GUEST_KEY ? 'Clients divers (passagers)' : (s.customerName || cust?.name || 'Client'),
          phone: s.customerPhone || cust?.phone || '',
          balance: Number(cust?.balance || 0),
          invoiceCount: 0,
          returnCount: 0,
          purchases: 0, // montant brut des factures de vente
          returns: 0, // montant des retours (positif)
          net: 0,
          paid: 0,
          due: 0,
          discount: 0,
          articleQty: 0,
          articles: new Map(),
          stores: new Map(),
          methods: new Map(),
          invoices: [],
          lastTs: 0,
          firstTs: Infinity,
        });
      }
      const c = map.get(key);
      const ts = d.getTime();
      if (ts > c.lastTs) c.lastTs = ts;
      if (ts < c.firstTs) c.firstTs = ts;

      c.net += net;
      c.paid += paid;
      c.due += due;
      if (isRet) {
        c.returnCount += 1;
        c.returns += Math.abs(net);
      } else {
        c.invoiceCount += 1;
        c.purchases += net;
        c.discount += Number(s.discount || 0);
        const m = s.paymentMethod || '—';
        c.methods.set(m, (c.methods.get(m) || 0) + 1);
      }
      const billingName = storeName(getBillingStoreId(s, users));
      c.stores.set(billingName, (c.stores.get(billingName) || 0) + (isRet ? 0 : 1));

      (s.items || []).forEach((it) => {
        const q = Math.abs(Number(it.quantity || 0)) * (isRet ? -1 : 1);
        const amt = q * Number(it.price || 0);
        c.articleQty += q;
        const a = c.articles.get(it.name) || { name: it.name, qty: 0, amount: 0 };
        a.qty += q;
        a.amount += amt;
        c.articles.set(it.name, a);
      });

      c.invoices.push({
        id: s.id,
        number: s.invoiceNumber || `#${s.id}`,
        date: s.date,
        type: isRet ? 'RETOUR' : 'VENTE',
        cashier: s.cashier || '—',
        store: billingName,
        net,
        paid,
        due,
        method: s.paymentMethod || '—',
      });
    });

    const list = Array.from(map.values()).map((c) => {
      const life = lifetimeByKey.get(c.key);
      const lastAll = life?.last || c.lastTs;
      const firstAll = life?.first || c.firstTs;
      const daysSinceLast = Math.floor((nowMs - lastAll) / DAY_MS);
      return {
        ...c,
        avgBasket: c.invoiceCount > 0 ? c.purchases / c.invoiceCount : 0,
        topArticles: Array.from(c.articles.values()).sort((a, b) => b.amount - a.amount),
        preferredMethod: Array.from(c.methods.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '—',
        storesList: Array.from(c.stores.entries()).filter(([, n]) => n > 0).map(([n, cnt]) => `${n} (${cnt})`).join(', '),
        invoices: c.invoices.sort((a, b) => new Date(b.date) - new Date(a.date)),
        lastAll,
        firstAll,
        daysSinceLast,
        isNew: from ? firstAll >= from.getTime() : false,
        isInactive: c.key !== GUEST_KEY && daysSinceLast >= INACTIVE_DAYS,
        isLoyal: c.invoiceCount >= 3,
      };
    });

    // VIP = top 10 % du CA net (au moins 1 client) parmi les clients identifiés
    const ranked = list.filter((c) => c.key !== GUEST_KEY).sort((a, b) => b.net - a.net);
    const vipCount = Math.max(1, Math.ceil(ranked.length * 0.1));
    const vipSet = new Set(ranked.slice(0, ranked.length ? vipCount : 0).filter((c) => c.net > 0).map((c) => c.key));
    return list.map((c) => ({ ...c, isVip: vipSet.has(c.key) }));
  }, [baseSales, startDate, endDate, includeGuests, customersCtx, lifetimeByKey, users, stores]);

  // Clients inactifs absents de la période (pour l'onglet « Inactifs »)
  const inactiveOutsidePeriod = useMemo(() => {
    if (segment !== 'inactive') return [];
    const present = new Set(clients.map((c) => c.key));
    const nowMs = Date.now();
    const res = [];
    lifetimeByKey.forEach((life, key) => {
      if (key === GUEST_KEY || present.has(key)) return;
      const days = Math.floor((nowMs - life.last) / DAY_MS);
      if (days < INACTIVE_DAYS) return;
      const sample = baseSales.find((s) => getClientKey(s) === key);
      res.push({
        key,
        name: sample?.customerName || 'Client',
        phone: sample?.customerPhone || '',
        balance: 0,
        invoiceCount: 0, returnCount: 0, purchases: 0, returns: 0, net: 0, paid: 0, due: 0, discount: 0,
        avgBasket: 0, topArticles: [], invoices: [], preferredMethod: '—', storesList: '',
        lastAll: life.last, firstAll: life.first, daysSinceLast: days,
        isInactive: true, isNew: false, isLoyal: false, isVip: false, outsidePeriod: true,
      });
    });
    return res;
  }, [segment, clients, lifetimeByKey, baseSales]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = segment === 'inactive' ? [...clients.filter((c) => c.isInactive), ...inactiveOutsidePeriod] : clients;
    if (segment === 'vip') list = list.filter((c) => c.isVip);
    else if (segment === 'loyal') list = list.filter((c) => c.isLoyal);
    else if (segment === 'new') list = list.filter((c) => c.isNew);
    else if (segment === 'debt') list = list.filter((c) => c.due > 0);
    if (q) {
      list = list.filter((c) => c.name.toLowerCase().includes(q) || String(c.phone).toLowerCase().includes(q));
    }
    return [...list].sort((a, b) => (segment === 'inactive' ? b.daysSinceLast - a.daysSinceLast : b.net - a.net));
  }, [clients, inactiveOutsidePeriod, segment, search]);

  const kpis = useMemo(() => {
    const identified = clients.filter((c) => c.key !== GUEST_KEY);
    const totalNet = clients.reduce((s, c) => s + c.net, 0);
    const totalInvoices = clients.reduce((s, c) => s + c.invoiceCount, 0);
    const totalPurchases = clients.reduce((s, c) => s + c.purchases, 0);
    const totalDue = clients.reduce((s, c) => s + c.due, 0);
    const sorted = [...identified].sort((a, b) => b.net - a.net);
    const top10 = sorted.slice(0, 10).reduce((s, c) => s + c.net, 0);
    return {
      activeClients: identified.length,
      newClients: identified.filter((c) => c.isNew).length,
      vipClients: identified.filter((c) => c.isVip).length,
      inactiveClients: identified.filter((c) => c.isInactive).length,
      loyalClients: identified.filter((c) => c.isLoyal).length,
      totalNet,
      avgBasket: totalInvoices > 0 ? totalPurchases / totalInvoices : 0,
      totalDue,
      topClient: sorted[0] || null,
      top10Share: totalNet > 0 ? (top10 / totalNet) * 100 : 0,
      repeatRate: identified.length > 0 ? (identified.filter((c) => c.invoiceCount >= 2).length / identified.length) * 100 : 0,
    };
  }, [clients]);

  const selectedClient = useMemo(
    () => visible.find((c) => c.key === selectedKey) || clients.find((c) => c.key === selectedKey) || null,
    [visible, clients, selectedKey]
  );

  const periodLabel =
    startDate && endDate
      ? `Du ${parseStart(startDate).toLocaleDateString('fr-FR')} au ${parseStart(endDate).toLocaleDateString('fr-FR')}`
      : startDate
        ? `À partir du ${parseStart(startDate).toLocaleDateString('fr-FR')}`
        : endDate
          ? `Jusqu'au ${parseStart(endDate).toLocaleDateString('fr-FR')}`
          : 'Toutes les dates';

  const segmentTags = (c) => (
    <div className="flex flex-wrap gap-1">
      {c.isVip && <Tag color="gold" className="m-0 border-none font-bold text-[0.62rem]"><CrownOutlined /> VIP</Tag>}
      {c.isLoyal && <Tag color="green" className="m-0 border-none font-bold text-[0.62rem]">Fidèle</Tag>}
      {c.isNew && <Tag color="blue" className="m-0 border-none font-bold text-[0.62rem]">Nouveau</Tag>}
      {c.isInactive && <Tag color="red" className="m-0 border-none font-bold text-[0.62rem]">Inactif {c.daysSinceLast} j</Tag>}
      {c.due > 0 && <Tag color="volcano" className="m-0 border-none font-bold text-[0.62rem]">Créance</Tag>}
    </div>
  );

  const columns = [
    {
      key: 'name',
      title: 'Client',
      render: (_, c) => (
        <div className="flex flex-col gap-0.5">
          <span className="font-bold text-text-heading">{c.name}</span>
          {c.phone && <span className="text-[0.68rem] text-text-muted">{c.phone}</span>}
          {segmentTags(c)}
        </div>
      ),
      antColumn: { sorter: (a, b) => a.name.localeCompare(b.name, 'fr') },
    },
    {
      key: 'invoiceCount',
      title: 'Achats',
      align: 'center',
      render: (_, c) => (
        <div className="flex flex-col items-center">
          <span className="font-black">{c.invoiceCount}</span>
          {c.returnCount > 0 && <span className="text-[0.62rem] text-orange-500">+{c.returnCount} retour(s)</span>}
        </div>
      ),
      antColumn: { sorter: (a, b) => a.invoiceCount - b.invoiceCount },
    },
    {
      key: 'avgBasket',
      title: 'Panier moyen',
      align: 'right',
      render: (v) => <span className="tabular-nums">{formatPrice(v)}</span>,
      antColumn: { sorter: (a, b) => a.avgBasket - b.avgBasket },
    },
    {
      key: 'net',
      title: 'Montant total net',
      align: 'right',
      render: (v) => <span className="font-black text-primary tabular-nums">{formatPrice(v)}</span>,
      antColumn: { sorter: (a, b) => a.net - b.net, defaultSortOrder: 'descend' },
    },
    {
      key: 'due',
      title: 'Reste dû',
      align: 'right',
      render: (v) => <span className={`tabular-nums font-bold ${v > 0 ? 'text-red-500' : 'text-text-muted'}`}>{formatPrice(v)}</span>,
      antColumn: { sorter: (a, b) => a.due - b.due },
    },
    {
      key: 'lastAll',
      title: 'Dernier achat',
      render: (v, c) => (
        <div className="flex flex-col">
          <span className="text-[0.78rem]">{v ? new Date(v).toLocaleDateString('fr-FR') : '—'}</span>
          <span className="text-[0.62rem] text-text-muted">il y a {c.daysSinceLast} j</span>
        </div>
      ),
      antColumn: { sorter: (a, b) => a.lastAll - b.lastAll },
    },
    {
      key: 'actions',
      title: 'Détail',
      align: 'right',
      render: (_, c) => (
        <Button
          size="small"
          icon={<EyeOutlined />}
          onClick={(e) => { e.stopPropagation(); setSelectedKey(c.key); }}
          className="bg-primary/10 text-primary border-none hover:bg-primary hover:text-white font-semibold"
        >
          Fiche client
        </Button>
      ),
    },
  ];

  const handleExportExcel = async () => {
    if (visible.length === 0) {
      message.warning('Aucun client à exporter avec ces filtres.');
      return;
    }
    setExportingExcel(true);
    try {
      const ExcelJS = (await import('exceljs')).default || (await import('exceljs'));
      const wb = new ExcelJS.Workbook();
      const fcfa = '#,##0 "FCFA"';
      const thin = { top: { style: 'thin', color: { argb: 'FFCBD5E1' } }, left: { style: 'thin', color: { argb: 'FFCBD5E1' } }, bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } }, right: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
      const strong = { top: { style: 'medium' }, left: { style: 'thin' }, bottom: { style: 'medium' }, right: { style: 'thin' } };

      const styleHeader = (row) => {
        row.height = 26;
        row.eachCell((cell) => {
          cell.font = { name: 'Calibri', size: 10, bold: true };
          cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
          cell.border = strong;
        });
      };
      const segLabel = (c) => [c.isVip && 'VIP', c.isLoyal && 'Fidèle', c.isNew && 'Nouveau', c.isInactive && 'Inactif', c.due > 0 && 'Créance'].filter(Boolean).join(' / ') || '—';

      // Onglet 1 : Synthèse par client
      const ws = wb.addWorksheet('STATS CLIENTS');
      ws.columns = [
        { width: 28 }, { width: 16 }, { width: 18 }, { width: 11 }, { width: 11 }, { width: 18 }, { width: 18 },
        { width: 18 }, { width: 18 }, { width: 16 }, { width: 16 }, { width: 14 }, { width: 16 }, { width: 30 }, { width: 20 },
      ];
      ws.mergeCells('A1:O1');
      ws.getCell('A1').value = `${(companySettings?.name || 'ENTREPRISE').toUpperCase()} — STATISTIQUES CLIENTS (${periodLabel})`;
      ws.getCell('A1').font = { name: 'Calibri', size: 13, bold: true };
      ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
      ws.getRow(1).height = 26;
      styleHeader(ws.addRow(['CLIENT', 'TÉLÉPHONE', 'SEGMENT', 'NB ACHATS', 'NB RETOURS', 'ACHATS BRUTS', 'RETOURS', 'MONTANT NET', 'TOTAL PAYÉ', 'RESTE DÛ', 'PANIER MOYEN', 'ARTICLES (QTÉ)', 'SOLDE DÉPÔT', 'BOUTIQUES', 'DERNIER ACHAT']));
      visible.forEach((c) => {
        const r = ws.addRow([
          c.name, c.phone, segLabel(c), c.invoiceCount, c.returnCount, c.purchases, c.returns, c.net, c.paid, c.due,
          c.avgBasket, c.articleQty || 0, c.balance, c.storesList || '—', c.lastAll ? new Date(c.lastAll).toLocaleDateString('fr-FR') : '—',
        ]);
        r.eachCell((cell, col) => {
          cell.font = { name: 'Calibri', size: 10, bold: col === 1 || col === 8 };
          cell.border = thin;
          cell.alignment = { vertical: 'middle', horizontal: col >= 6 && col <= 11 || col === 13 ? 'right' : col >= 4 && col <= 5 || col === 12 || col === 15 ? 'center' : 'left', wrapText: col === 14 };
          if ((col >= 6 && col <= 11) || col === 13) cell.numFmt = fcfa;
        });
      });
      const last = visible.length + 2;
      const tot = ws.getRow(last + 1);
      ws.mergeCells(`A${last + 1}:C${last + 1}`);
      ws.getCell(`A${last + 1}`).value = `TOTAL (${visible.length} clients)`;
      ws.getCell(`A${last + 1}`).font = { bold: true };
      ws.getCell(`A${last + 1}`).alignment = { horizontal: 'right' };
      ['D', 'E', 'F', 'G', 'H', 'I', 'J'].forEach((col) => {
        const cell = ws.getCell(`${col}${last + 1}`);
        cell.value = { formula: `SUM(${col}3:${col}${last})` };
        cell.font = { bold: true };
        cell.alignment = { horizontal: col === 'D' || col === 'E' ? 'center' : 'right' };
        if (!['D', 'E'].includes(col)) cell.numFmt = fcfa;
      });
      tot.height = 22;
      for (let c = 1; c <= 15; c++) ws.getCell(last + 1, c).border = strong;

      // Onglet 2 : Articles par client
      const wa = wb.addWorksheet('ARTICLES PAR CLIENT');
      wa.columns = [{ width: 28 }, { width: 16 }, { width: 38 }, { width: 12 }, { width: 18 }];
      styleHeader(wa.addRow(['CLIENT', 'TÉLÉPHONE', 'ARTICLE', 'QUANTITÉ', 'MONTANT']));
      visible.forEach((c) => {
        c.topArticles.forEach((a) => {
          const r = wa.addRow([c.name, c.phone, a.name, a.qty, a.amount]);
          r.eachCell((cell, col) => {
            cell.font = { name: 'Calibri', size: 10 };
            cell.border = thin;
            if (col === 5) { cell.numFmt = fcfa; cell.alignment = { horizontal: 'right' }; }
            if (col === 4) cell.alignment = { horizontal: 'center' };
          });
        });
      });

      // Onglet 3 : Factures
      const wi = wb.addWorksheet('FACTURES');
      wi.columns = [{ width: 28 }, { width: 16 }, { width: 14 }, { width: 18 }, { width: 22 }, { width: 22 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 }];
      styleHeader(wi.addRow(['CLIENT', 'N° FACTURE', 'TYPE', 'DATE', 'CAISSIER', 'BOUTIQUE', 'NET', 'PAYÉ', 'RESTE DÛ', 'RÈGLEMENT']));
      visible.forEach((c) => {
        c.invoices.forEach((inv) => {
          const r = wi.addRow([c.name, inv.number, inv.type, new Date(inv.date).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }), inv.cashier, inv.store, inv.net, inv.paid, inv.due, inv.method]);
          r.eachCell((cell, col) => {
            cell.font = { name: 'Calibri', size: 10 };
            cell.border = thin;
            if (col >= 7 && col <= 9) { cell.numFmt = fcfa; cell.alignment = { horizontal: 'right' }; }
          });
        });
      });

      const buffer = await wb.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Statistiques_Clients_${startDate || 'debut'}_${endDate || 'fin'}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      message.success('Statistiques clients exportées en Excel.');
    } catch (err) {
      message.error(`Erreur export Excel : ${err.message}`);
    } finally {
      setExportingExcel(false);
    }
  };

  const handleExportPdf = () => {
    if (visible.length === 0) {
      message.warning('Aucun client à exporter avec ces filtres.');
      return;
    }
    const win = window.open('', '_blank');
    if (!win) {
      message.error("Impossible d'ouvrir la fenêtre PDF (vérifiez le bloqueur de popups).");
      return;
    }
    const rows = visible
      .map((c, i) => `
        <tr>
          <td class="center">${i + 1}</td>
          <td><strong>${escapeHtml(c.name)}</strong>${c.phone ? `<div class="sub">${escapeHtml(c.phone)}</div>` : ''}<div class="sub">${[c.isVip && 'VIP', c.isLoyal && 'Fidèle', c.isNew && 'Nouveau', c.isInactive && `Inactif ${c.daysSinceLast} j`].filter(Boolean).join(' • ')}</div></td>
          <td class="center">${c.invoiceCount}${c.returnCount ? ` <span class="sub">(+${c.returnCount} ret.)</span>` : ''}</td>
          <td class="money">${fmtNum(c.avgBasket)} FCFA</td>
          <td class="money"><strong>${fmtNum(c.net)} FCFA</strong></td>
          <td class="money">${fmtNum(c.paid)} FCFA</td>
          <td class="money">${c.due > 0 ? `<strong>${fmtNum(c.due)} FCFA</strong>` : '0'}</td>
          <td class="items">${c.topArticles.slice(0, 3).map((a) => `${escapeHtml(a.name)} (${a.qty})`).join(', ') || '—'}</td>
          <td class="center">${c.lastAll ? new Date(c.lastAll).toLocaleDateString('fr-FR') : '—'}</td>
        </tr>`)
      .join('');

    win.document.write(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8" />
      <title>Statistiques_Clients</title>
      <style>
        @page { size: A4 landscape; margin: 0; }
        * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        body { margin: 0; padding: 8mm; font-family: Arial, sans-serif; color: #000; font-size: 8pt; }
        .header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #000; padding-bottom: 6px; margin-bottom: 8px; }
        .company { font-size: 13pt; font-weight: 900; text-transform: uppercase; }
        .doc { font-size: 10.5pt; font-weight: 800; }
        .kpis { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; margin-bottom: 8px; }
        .kpi { border: 1.5px solid #000; padding: 5px 7px; }
        .kl { font-size: 6.8pt; font-weight: 800; text-transform: uppercase; }
        .kv { font-size: 10pt; font-weight: 900; margin-top: 2px; }
        table { width: 100%; border-collapse: collapse; }
        th, td { border: 1px solid #000; padding: 3px 5px; vertical-align: top; }
        thead th { background: #e2e8f0; font-size: 7.2pt; text-transform: uppercase; font-weight: 900; }
        .center { text-align: center; } .money { text-align: right; white-space: nowrap; }
        .sub { font-size: 6.8pt; } .items { font-size: 7pt; }
        tr { page-break-inside: avoid; break-inside: avoid; }
      </style></head><body>
      <div class="header">
        <div><div class="company">${escapeHtml(companySettings?.name || 'STOCK EXPERT')}</div><div class="doc">STATISTIQUES CLIENTS</div></div>
        <div style="text-align:right;font-weight:700"><div>${escapeHtml(periodLabel)}</div><div>Imprimé le ${new Date().toLocaleString('fr-FR')}</div></div>
      </div>
      <div class="kpis">
        <div class="kpi"><div class="kl">Clients actifs</div><div class="kv">${kpis.activeClients}</div></div>
        <div class="kpi"><div class="kl">Nouveaux clients</div><div class="kv">${kpis.newClients}</div></div>
        <div class="kpi"><div class="kl">CA net clients</div><div class="kv">${fmtNum(kpis.totalNet)} FCFA</div></div>
        <div class="kpi"><div class="kl">Panier moyen</div><div class="kv">${fmtNum(kpis.avgBasket)} FCFA</div></div>
        <div class="kpi"><div class="kl">Créances clients</div><div class="kv">${fmtNum(kpis.totalDue)} FCFA</div></div>
        <div class="kpi"><div class="kl">Taux de réachat</div><div class="kv">${kpis.repeatRate.toFixed(0)} %</div></div>
      </div>
      <table><thead><tr><th>#</th><th>Client</th><th>Achats</th><th>Panier moyen</th><th>Montant net</th><th>Payé</th><th>Reste dû</th><th>Articles favoris</th><th>Dernier achat</th></tr></thead>
      <tbody>${rows}</tbody></table>
      <script>window.onload=function(){setTimeout(function(){window.focus();window.print();},250);};</script>
      </body></html>`);
    win.document.close();
  };

  const SegButton = ({ id, label, count, tone }) => (
    <button
      type="button"
      onClick={() => setSegment(id)}
      className={`px-3 py-1.5 rounded-lg text-[0.74rem] font-bold transition-all flex items-center gap-1.5 ${
        segment === id ? `${tone || 'bg-primary text-white'} shadow-sm` : 'bg-black/5 dark:bg-white/5 text-text-secondary hover:text-text-heading'
      }`}
    >
      {label}
      {count !== undefined && <span className="opacity-80">({count})</span>}
    </button>
  );

  return (
    <div className="animate-fade-in space-y-5">
      {/* Période & filtres */}
      <div className="glass-panel rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[0.8rem] font-bold text-text-heading flex items-center gap-2">
            <CalendarOutlined className="text-primary" /> Période d'analyse
          </span>
          <div className="flex items-center gap-1.5 flex-wrap">
            {[['today', "Aujourd'hui"], ['7d', '7 jours'], ['month', 'Ce mois'], ['prev_month', 'Mois précédent'], ['year', 'Cette année'], ['all', 'Tout']].map(([k, l]) => (
              <Button key={k} size="small" onClick={() => applyPreset(k)} className="text-[0.7rem]">{l}</Button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <DateField value={startDate} onChange={setStartDate} placeholder="Date début" />
          <span className="text-xs text-text-muted">au</span>
          <DateField value={endDate} onChange={setEndDate} placeholder="Date fin" />
          <Select
            value={storeFilter}
            onChange={setStoreFilter}
            className="w-48"
            options={[{ value: 'all', label: '🏪 Toutes les boutiques' }, ...stores.map((s) => ({ value: String(s.id), label: `🏪 ${s.name}` }))]}
          />
          <label className="flex items-center gap-2 text-[0.74rem] font-semibold text-text-secondary cursor-pointer">
            <Switch size="small" checked={includeGuests} onChange={setIncludeGuests} />
            Inclure les clients divers (passagers)
          </label>
          <div className="ml-auto flex items-center gap-2">
            <Button icon={<PrinterOutlined />} onClick={handleExportPdf}>PDF</Button>
            <Button type="primary" icon={<FileExcelOutlined />} loading={exportingExcel} onClick={handleExportExcel}>Excel</Button>
          </div>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="glass-panel rounded-xl p-4">
          <div className="text-[0.65rem] font-bold uppercase tracking-widest text-text-muted flex items-center gap-1.5"><TeamOutlined /> Clients actifs</div>
          <div className="text-xl font-black text-text-heading mt-1">{kpis.activeClients}</div>
          <div className="text-[0.68rem] text-text-muted">dont {kpis.loyalClients} fidèles (3+ achats)</div>
        </div>
        <div className="glass-panel rounded-xl p-4">
          <div className="text-[0.65rem] font-bold uppercase tracking-widest text-blue-500 flex items-center gap-1.5"><UserAddOutlined /> Nouveaux clients</div>
          <div className="text-xl font-black text-blue-500 mt-1">{kpis.newClients}</div>
          <div className="text-[0.68rem] text-text-muted">1er achat sur la période</div>
        </div>
        <div className="glass-panel rounded-xl p-4">
          <div className="text-[0.65rem] font-bold uppercase tracking-widest text-emerald-500">CA net clients</div>
          <div className="text-xl font-black text-emerald-500 mt-1">{formatPrice(kpis.totalNet)}</div>
          <div className="text-[0.68rem] text-text-muted">Panier moyen : {formatPrice(kpis.avgBasket)}</div>
        </div>
        <div className="glass-panel rounded-xl p-4">
          <div className="text-[0.65rem] font-bold uppercase tracking-widest text-red-500 flex items-center gap-1.5"><WarningOutlined /> Créances clients</div>
          <div className="text-xl font-black text-red-500 mt-1">{formatPrice(kpis.totalDue)}</div>
          <div className="text-[0.68rem] text-text-muted">Taux de réachat : {kpis.repeatRate.toFixed(0)} %</div>
        </div>
      </div>
      {kpis.topClient && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-2.5 text-xs text-text-secondary flex flex-wrap items-center gap-x-4 gap-y-1">
          <span><CrownOutlined className="text-amber-500" /> Meilleur client : <strong className="text-text-heading">{kpis.topClient.name}</strong> ({formatPrice(kpis.topClient.net)})</span>
          <span>Les 10 meilleurs clients réalisent <strong>{kpis.top10Share.toFixed(0)} %</strong> du chiffre d'affaires identifié.</span>
        </div>
      )}

      {/* Segments + recherche */}
      <div className="glass-panel rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            <SegButton id="all" label="Tous" count={clients.length} />
            <SegButton id="vip" label="VIP (top 10 %)" count={kpis.vipClients} tone="bg-amber-500 text-white" />
            <SegButton id="loyal" label="Fidèles" count={kpis.loyalClients} tone="bg-emerald-600 text-white" />
            <SegButton id="new" label="Nouveaux" count={kpis.newClients} tone="bg-blue-600 text-white" />
            <SegButton id="inactive" label={`Inactifs (+${INACTIVE_DAYS} j)`} count={kpis.inactiveClients} tone="bg-red-600 text-white" />
            <SegButton id="debt" label="Avec créance" tone="bg-orange-600 text-white" />
          </div>
          <SearchComponent
            placeholder="Rechercher un client (nom ou téléphone)…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            width="100%"
            className="max-w-sm"
          />
        </div>
        <Table
          columns={columns}
          data={visible}
          rowKey="key"
          onRowClick={(c) => setSelectedKey(c.key)}
          emptyIcon={TeamOutlined}
          emptyTitle="Aucun client"
          emptyDescription="Aucun client ne correspond à ces critères sur la période choisie."
        />
      </div>

      {/* Fiche détaillée */}
      {selectedClient && (
        <Modal title={`Fiche client — ${selectedClient.name}`} width={860} onClose={() => setSelectedKey(null)} footer={null}>
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                {selectedClient.phone && <div className="text-xs text-text-muted">Tél : {selectedClient.phone}</div>}
                <div className="mt-1">{segmentTags(selectedClient)}</div>
              </div>
              <div className="text-xs text-text-muted text-right">
                <div>Premier achat : {selectedClient.firstAll && selectedClient.firstAll !== Infinity ? new Date(selectedClient.firstAll).toLocaleDateString('fr-FR') : '—'}</div>
                <div>Dernier achat : {selectedClient.lastAll ? new Date(selectedClient.lastAll).toLocaleDateString('fr-FR') : '—'} (il y a {selectedClient.daysSinceLast} j)</div>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              {[
                ['Achats', `${selectedClient.invoiceCount}${selectedClient.returnCount ? ` (+${selectedClient.returnCount} ret.)` : ''}`],
                ['Montant net', formatPrice(selectedClient.net)],
                ['Panier moyen', formatPrice(selectedClient.avgBasket)],
                ['Total payé', formatPrice(selectedClient.paid)],
                ['Reste dû', formatPrice(selectedClient.due)],
                ['Remises obtenues', formatPrice(selectedClient.discount)],
                ['Solde dépôt', formatPrice(selectedClient.balance)],
                ['Règlement favori', selectedClient.preferredMethod],
              ].map(([l, v]) => (
                <div key={l} className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2.5">
                  <div className="text-[0.62rem] uppercase font-bold text-text-muted">{l}</div>
                  <div className="font-black text-text-heading mt-0.5">{v}</div>
                </div>
              ))}
            </div>
            {selectedClient.storesList && (
              <div className="text-xs text-text-muted">Boutiques fréquentées : <strong className="text-text-heading">{selectedClient.storesList}</strong></div>
            )}
            <div>
              <div className="text-[0.7rem] font-bold uppercase tracking-wider text-text-muted mb-1.5">Articles achetés</div>
              <div className="max-h-48 overflow-y-auto rounded-lg border border-black/10 dark:border-white/10">
                <table className="w-full text-xs">
                  <thead><tr className="bg-black/5 dark:bg-white/5 text-text-muted"><th className="text-left px-3 py-1.5">Article</th><th className="text-center px-3 py-1.5">Qté</th><th className="text-right px-3 py-1.5">Montant</th></tr></thead>
                  <tbody>
                    {selectedClient.topArticles.map((a) => (
                      <tr key={a.name} className="border-t border-black/5 dark:border-white/5">
                        <td className="px-3 py-1.5 font-medium">{a.name}</td>
                        <td className="px-3 py-1.5 text-center font-bold">{a.qty}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{formatPrice(a.amount)}</td>
                      </tr>
                    ))}
                    {selectedClient.topArticles.length === 0 && <tr><td colSpan={3} className="px-3 py-4 text-center text-text-muted">Aucun achat sur la période.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
            <div>
              <div className="text-[0.7rem] font-bold uppercase tracking-wider text-text-muted mb-1.5">Factures ({selectedClient.invoices.length})</div>
              <div className="max-h-56 overflow-y-auto rounded-lg border border-black/10 dark:border-white/10">
                <table className="w-full text-xs">
                  <thead><tr className="bg-black/5 dark:bg-white/5 text-text-muted"><th className="text-left px-3 py-1.5">N°</th><th className="text-left px-3 py-1.5">Date</th><th className="text-left px-3 py-1.5">Caisse / Boutique</th><th className="text-right px-3 py-1.5">Net</th><th className="text-right px-3 py-1.5">Reste dû</th></tr></thead>
                  <tbody>
                    {selectedClient.invoices.map((inv) => (
                      <tr key={inv.id} className="border-t border-black/5 dark:border-white/5">
                        <td className="px-3 py-1.5 font-bold text-primary">{inv.number}{inv.type === 'RETOUR' && <span className="ml-1 text-orange-500 text-[0.6rem]">RETOUR</span>}</td>
                        <td className="px-3 py-1.5">{new Date(inv.date).toLocaleDateString('fr-FR')}</td>
                        <td className="px-3 py-1.5">{inv.cashier} <span className="text-text-muted">• {inv.store}</span></td>
                        <td className="px-3 py-1.5 text-right tabular-nums font-bold">{formatPrice(inv.net)}</td>
                        <td className={`px-3 py-1.5 text-right tabular-nums ${inv.due > 0 ? 'text-red-500 font-bold' : 'text-text-muted'}`}>{formatPrice(inv.due)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

/** Charge la liste des clients (soldes dépôts) sans casser le panneau si le hook est indisponible. */
function useCustomersSafe() {
  const res = useCustomers();
  return Array.isArray(res?.customers) ? res.customers : [];
}

export default CustomerStatsPanel;
