import React, { useMemo, useState } from 'react';
import { Table } from '../ui';
import DateField from '../common/DateField';
import SearchComponent from '../common/SearchComponent';
import { formatPrice } from '../../context/StoreContext';
import { useProducts, useSales, useSettings, useStores, useUsers } from '../../hooks';
import { computeGrossMargin } from '../../utils/businessRules';
import { getBillingStoreId } from '../../utils/repatriationRules';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  BarChartOutlined,
  CalendarOutlined,
  FileExcelOutlined,
  InboxOutlined,
  PrinterOutlined,
  SwapOutlined,
  TeamOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { Button, Segmented, Select, Tag, message } from 'antd';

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

/**
 * Analyses avancées (Admin, CEO, Manager, Comptable) :
 *  1. Statistiques par article (meilleurs articles, marge, articles dormants, rotation du stock)
 *  2. Statistiques par caissier (classement, panier moyen, remises, créances, ventes sous prix min)
 *  3. Comparaison de périodes (Période A vs Période B, variations % et détail par magasin)
 */
const BusinessAnalyticsPanel = () => {
  const { allSales = [], expenses = [] } = useSales();
  const { allProducts = [] } = useProducts();
  const { stores = [] } = useStores();
  const { users = [], staffWithCodes = [], allCashierProducts = [] } = useUsers();
  const { companySettings } = useSettings();

  const now = new Date();
  const todayYmd = toYmd(now);
  const firstOfMonth = toYmd(new Date(now.getFullYear(), now.getMonth(), 1));
  const prevMonthStart = toYmd(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  const prevMonthEnd = toYmd(new Date(now.getFullYear(), now.getMonth(), 0));

  const [activeTab, setActiveTab] = useState('articles'); // 'articles' | 'cashiers' | 'compare'
  const [storeFilter, setStoreFilter] = useState('all');
  const [search, setSearch] = useState('');

  // Période principale (onglets Articles & Caissiers)
  const [startDate, setStartDate] = useState(firstOfMonth);
  const [endDate, setEndDate] = useState(todayYmd);
  const [articleView, setArticleView] = useState('sold'); // 'sold' | 'dormant'

  // Périodes A & B (onglet Comparaison)
  const [startA, setStartA] = useState(firstOfMonth);
  const [endA, setEndA] = useState(todayYmd);
  const [startB, setStartB] = useState(prevMonthStart);
  const [endB, setEndB] = useState(prevMonthEnd);

  const [exportingExcel, setExportingExcel] = useState(false);

  const productPool = allProducts.length > 0 ? allProducts : allCashierProducts;
  const cashierSource = staffWithCodes.length > 0 ? staffWithCodes : users;
  const storeName = (id) => stores.find((s) => String(s.id) === String(id))?.name || 'Magasin';

  const applyMainPreset = (p) => {
    const d = new Date();
    if (p === 'today') { setStartDate(toYmd(d)); setEndDate(toYmd(d)); }
    else if (p === '7d') { const f = new Date(d); f.setDate(f.getDate() - 6); setStartDate(toYmd(f)); setEndDate(toYmd(d)); }
    else if (p === 'month') { setStartDate(toYmd(new Date(d.getFullYear(), d.getMonth(), 1))); setEndDate(toYmd(d)); }
    else if (p === 'prev_month') { setStartDate(toYmd(new Date(d.getFullYear(), d.getMonth() - 1, 1))); setEndDate(toYmd(new Date(d.getFullYear(), d.getMonth(), 0))); }
    else if (p === 'year') { setStartDate(toYmd(new Date(d.getFullYear(), 0, 1))); setEndDate(toYmd(d)); }
    else if (p === 'all') { setStartDate(''); setEndDate(''); }
  };

  const applyComparePreset = (p) => {
    const d = new Date();
    if (p === 'month') {
      setStartA(toYmd(new Date(d.getFullYear(), d.getMonth(), 1)));
      setEndA(toYmd(d));
      setStartB(toYmd(new Date(d.getFullYear(), d.getMonth() - 1, 1)));
      setEndB(toYmd(new Date(d.getFullYear(), d.getMonth(), 0)));
    } else if (p === '7d') {
      const a0 = new Date(d); a0.setDate(a0.getDate() - 6);
      const b1 = new Date(a0); b1.setDate(b1.getDate() - 1);
      const b0 = new Date(b1); b0.setDate(b0.getDate() - 6);
      setStartA(toYmd(a0)); setEndA(toYmd(d));
      setStartB(toYmd(b0)); setEndB(toYmd(b1));
    } else if (p === 'day') {
      const y = new Date(d); y.setDate(y.getDate() - 1);
      setStartA(toYmd(d)); setEndA(toYmd(d));
      setStartB(toYmd(y)); setEndB(toYmd(y));
    } else if (p === 'year') {
      setStartA(toYmd(new Date(d.getFullYear(), 0, 1)));
      setEndA(toYmd(d));
      setStartB(toYmd(new Date(d.getFullYear() - 1, 0, 1)));
      setEndB(toYmd(new Date(d.getFullYear() - 1, 11, 31)));
    }
  };

  // Index des produits (coût, prix minimum, stock)
  const productIndex = useMemo(() => {
    const byId = new Map();
    const byName = new Map();
    productPool.forEach((p) => {
      if (!p) return;
      if (p.id != null) byId.set(String(p.id), p);
      if (p._id != null) byId.set(String(p._id), p);
      const k = String(p.name || '').trim().toLowerCase();
      if (k && !byName.has(k)) byName.set(k, p);
    });
    return { byId, byName };
  }, [productPool]);

  const filterSalesByRange = (fromYmd, toYmdVal) => {
    const from = parseStart(fromYmd);
    const to = parseEnd(toYmdVal);
    return (allSales || []).filter((s) => {
      if (!s || s.status === 'cancelled') return false;
      if (s.paymentMethod === 'Reprise Antérieure') return false;
      const d = new Date(s.date);
      if (from && d < from) return false;
      if (to && d > to) return false;
      if (storeFilter !== 'all') {
        const bId = getBillingStoreId(s, users);
        if (String(bId) !== String(storeFilter) && !(s.items || []).some((i) => String(i.storeId) === String(storeFilter))) {
          return false;
        }
      }
      return true;
    });
  };

  const mainSales = useMemo(() => filterSalesByRange(startDate, endDate), [allSales, startDate, endDate, storeFilter, users]);

  // ── 1. STATISTIQUES PAR ARTICLE ──
  const { articleRows, dormantRows, articleSummary } = useMemo(() => {
    const stockByName = new Map();
    productPool.forEach((p) => {
      if (!p || p.isNonInventory) return;
      if (storeFilter !== 'all' && String(p.storeId) !== String(storeFilter)) return;
      const k = String(p.name || '').trim().toLowerCase();
      if (!k) return;
      const cur = stockByName.get(k) || {
        key: k,
        name: p.name,
        category: p.category || '—',
        stock: 0,
        physicalStock: 0,
        cost: Number(p.cost || 0),
        price: Number(p.price || 0),
      };
      cur.stock += Number(p.stock || 0);
      cur.physicalStock += Number(p.physicalStock ?? p.stock ?? 0);
      if (!cur.cost && p.cost) cur.cost = Number(p.cost);
      if (!cur.price && p.price) cur.price = Number(p.price);
      stockByName.set(k, cur);
    });

    const soldMap = new Map();
    mainSales.forEach((s) => {
      const sign = s.type === 'return' ? -1 : 1;
      (s.items || []).forEach((it) => {
        if (storeFilter !== 'all' && String(it.storeId || s.storeId) !== String(storeFilter)) return;
        const k = String(it.name || '').trim().toLowerCase();
        if (!k) return;
        const prod = productIndex.byId.get(String(it.productId || it.id)) || productIndex.byName.get(k);
        const unitCost = Number(it.cost) > 0 ? Number(it.cost) : Number(prod?.cost || 0);
        const qty = sign * Math.abs(Number(it.quantity || 0));
        const rev = qty * Number(it.price || 0);
        const costTotal = qty * unitCost;

        const st = stockByName.get(k);
        const cur = soldMap.get(k) || {
          key: k,
          name: it.name || prod?.name || 'Article',
          category: prod?.category || st?.category || '—',
          qtySold: 0,
          revenue: 0,
          costTotal: 0,
          invoiceCount: 0,
          stock: st?.stock ?? Number(prod?.stock || 0),
          physicalStock: st?.physicalStock ?? Number(prod?.physicalStock ?? prod?.stock ?? 0),
        };
        cur.qtySold += qty;
        cur.revenue += rev;
        cur.costTotal += costTotal;
        if (sign > 0) cur.invoiceCount += 1;
        soldMap.set(k, cur);
      });
    });

    const soldList = Array.from(soldMap.values())
      .map((r) => {
        const margin = r.revenue - r.costTotal;
        const marginPct = r.revenue > 0 ? (margin / r.revenue) * 100 : 0;
        const rotation = r.stock > 0 ? r.qtySold / r.stock : r.qtySold > 0 ? Infinity : 0;
        return { ...r, margin, marginPct, rotation };
      })
      .sort((a, b) => b.revenue - a.revenue);

    const dormantList = Array.from(stockByName.values())
      .filter((st) => st.physicalStock > 0 && (!soldMap.has(st.key) || (soldMap.get(st.key)?.qtySold || 0) <= 0))
      .map((st) => ({
        ...st,
        qtySold: 0,
        revenue: 0,
        costTotal: 0,
        margin: 0,
        marginPct: 0,
        rotation: 0,
        stockValue: st.physicalStock * st.cost,
      }))
      .sort((a, b) => b.stockValue - a.stockValue);

    const totalQty = soldList.reduce((s, r) => s + r.qtySold, 0);
    const totalRev = soldList.reduce((s, r) => s + r.revenue, 0);
    const totalMargin = soldList.reduce((s, r) => s + r.margin, 0);
    const dormantValue = dormantList.reduce((s, r) => s + r.stockValue, 0);

    return {
      articleRows: soldList,
      dormantRows: dormantList,
      articleSummary: {
        soldArticlesCount: soldList.length,
        totalQty,
        totalRev,
        totalMargin,
        dormantCount: dormantList.length,
        dormantValue,
      },
    };
  }, [mainSales, productPool, productIndex, storeFilter]);

  // ── 2. STATISTIQUES PAR CAISSIER ──
  const { cashierRows, cashierSummary } = useMemo(() => {
    const map = new Map();
    mainSales.forEach((s) => {
      const cName = s.cashier || 'Non attribué';
      if (!map.has(cName)) {
        const u = cashierSource.find((x) => x.name === cName);
        const stId = u?.storeId || getBillingStoreId(s, users);
        map.set(cName, {
          key: cName,
          cashier: cName,
          code: u?.staffCode || s.cashierCode || '',
          storeName: stId ? storeName(stId) : '—',
          invoiceCount: 0,
          returnCount: 0,
          purchases: 0,
          net: 0,
          paid: 0,
          due: 0,
          discount: 0,
          belowMinCount: 0,
          itemsQty: 0,
        });
      }
      const c = map.get(cName);
      const isRet = s.type === 'return';
      const net = Number(s.total || 0);
      const due = isRet ? 0 : Number(s.amountDue || 0);
      const paid = isRet ? net : Number(s.amountPaid ?? Math.max(0, net - due));

      c.net += net;
      c.paid += paid;
      c.due += due;
      if (isRet) {
        c.returnCount += 1;
      } else {
        c.invoiceCount += 1;
        c.purchases += net;
        c.discount += Number(s.discount || 0);
        (s.items || []).forEach((it) => {
          c.itemsQty += Math.abs(Number(it.quantity || 0));
          const prod =
            productIndex.byId.get(String(it.productId || it.id)) ||
            productIndex.byName.get(String(it.name || '').trim().toLowerCase());
          const minPrice = Number(it.minPrice ?? prod?.minPrice ?? prod?.price ?? 0);
          if (minPrice > 0 && Number(it.price || 0) < minPrice) {
            c.belowMinCount += 1;
          }
        });
      }
    });

    const list = Array.from(map.values())
      .map((c) => ({
        ...c,
        avgBasket: c.invoiceCount > 0 ? c.purchases / c.invoiceCount : 0,
      }))
      .sort((a, b) => b.net - a.net);

    const totalInvoices = list.reduce((s, r) => s + r.invoiceCount, 0);
    const totalPurchases = list.reduce((s, r) => s + r.purchases, 0);

    return {
      cashierRows: list,
      cashierSummary: {
        activeCashiers: list.length,
        totalInvoices,
        totalNet: list.reduce((s, r) => s + r.net, 0),
        avgBasket: totalInvoices > 0 ? totalPurchases / totalInvoices : 0,
        totalBelowMin: list.reduce((s, r) => s + r.belowMinCount, 0),
      },
    };
  }, [mainSales, cashierSource, users, stores, productIndex]);

  // ── 3. COMPARAISON DE PÉRIODES (A vs B) ──
  const comparison = useMemo(() => {
    const computePeriod = (fromYmd, toYmdVal) => {
      const pSales = filterSalesByRange(fromYmd, toYmdVal);
      const from = parseStart(fromYmd);
      const to = parseEnd(toYmdVal);
      const pExp = (expenses || []).filter((e) => {
        const d = new Date(e.date || e.createdAt);
        if (from && d < from) return false;
        if (to && d > to) return false;
        if (storeFilter !== 'all' && String(e.storeId) !== String(storeFilter)) return false;
        return true;
      });
      const revenue = pSales.reduce((s, x) => s + Number(x.total || 0), 0);
      const { grossMargin } = computeGrossMargin(pSales, productPool);
      const invoiceCount = pSales.filter((x) => x.type !== 'return').length;
      const purchases = pSales.filter((x) => x.type !== 'return').reduce((s, x) => s + Number(x.total || 0), 0);
      const avgBasket = invoiceCount > 0 ? purchases / invoiceCount : 0;
      const due = pSales.filter((x) => x.type !== 'return').reduce((s, x) => s + Number(x.amountDue || 0), 0);
      const paid = pSales.reduce(
        (s, x) => s + (x.type === 'return' ? Number(x.total || 0) : Number(x.amountPaid ?? Math.max(0, Number(x.total || 0) - Number(x.amountDue || 0)))),
        0
      );
      const expensesTotal = pExp.reduce((s, e) => s + Number(e.amount || 0), 0);

      const byStore = new Map();
      stores.forEach((st) => byStore.set(String(st.id), 0));
      pSales.forEach((x) => {
        const bId = String(getBillingStoreId(x, users) || '');
        byStore.set(bId, (byStore.get(bId) || 0) + Number(x.total || 0));
      });

      return { revenue, grossMargin, invoiceCount, avgBasket, paid, due, expensesTotal, byStore };
    };

    const A = computePeriod(startA, endA);
    const B = computePeriod(startB, endB);

    const delta = (a, b) => ({
      diff: a - b,
      pct: b !== 0 ? ((a - b) / Math.abs(b)) * 100 : a > 0 ? 100 : 0,
    });

    const metrics = [
      { key: 'revenue', label: "Chiffre d'affaires Net", a: A.revenue, b: B.revenue, isMoney: true, goodUp: true },
      { key: 'grossMargin', label: 'Marge brute réelle', a: A.grossMargin, b: B.grossMargin, isMoney: true, goodUp: true },
      { key: 'invoiceCount', label: 'Nombre de factures', a: A.invoiceCount, b: B.invoiceCount, isMoney: false, goodUp: true },
      { key: 'avgBasket', label: 'Panier moyen', a: A.avgBasket, b: B.avgBasket, isMoney: true, goodUp: true },
      { key: 'paid', label: 'Total encaissé', a: A.paid, b: B.paid, isMoney: true, goodUp: true },
      { key: 'due', label: 'Créances générées', a: A.due, b: B.due, isMoney: true, goodUp: false },
      { key: 'expensesTotal', label: 'Dépenses (toutes caisses)', a: A.expensesTotal, b: B.expensesTotal, isMoney: true, goodUp: false },
    ].map((m) => ({ ...m, ...delta(m.a, m.b) }));

    const storeComp = stores.map((st) => {
      const a = A.byStore.get(String(st.id)) || 0;
      const b = B.byStore.get(String(st.id)) || 0;
      return { id: st.id, name: st.name, a, b, ...delta(a, b) };
    }).sort((x, y) => y.a - x.a);

    return { A, B, metrics, storeComp };
  }, [allSales, expenses, startA, endA, startB, endB, storeFilter, stores, users, productPool]);

  const filteredArticles = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = articleView === 'dormant' ? dormantRows : articleRows;
    return !q ? list : list.filter((r) => r.name.toLowerCase().includes(q) || String(r.category).toLowerCase().includes(q));
  }, [articleView, dormantRows, articleRows, search]);

  const filteredCashiers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return !q ? cashierRows : cashierRows.filter((r) => r.cashier.toLowerCase().includes(q) || r.storeName.toLowerCase().includes(q));
  }, [cashierRows, search]);

  const renderDelta = (diff, pct, isMoney, goodUp = true) => {
    if (diff === 0) return <Tag className="m-0 border-none font-bold">0 %</Tag>;
    const positive = diff > 0;
    const isGood = goodUp ? positive : !positive;
    return (
      <Tag
        color={isGood ? 'success' : 'error'}
        className="m-0 border-none font-bold inline-flex items-center gap-1"
      >
        {positive ? <ArrowUpOutlined /> : <ArrowDownOutlined />}
        {positive ? '+' : ''}
        {isMoney ? formatPrice(diff) : fmtNum(diff)} ({positive ? '+' : ''}
        {pct.toFixed(1)} %)
      </Tag>
    );
  };

  const handleExportExcel = async () => {
    setExportingExcel(true);
    try {
      const ExcelJS = (await import('exceljs')).default || (await import('exceljs'));
      const wb = new ExcelJS.Workbook();
      const fcfa = '#,##0 "FCFA"';
      const thin = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };

      const styleHead = (row) => {
        row.height = 24;
        row.eachCell((c) => {
          c.font = { name: 'Calibri', size: 10, bold: true };
          c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
          c.alignment = { horizontal: 'center', vertical: 'middle' };
          c.border = thin;
        });
      };

      // Onglet 1 : Articles
      const wa = wb.addWorksheet('STATS ARTICLES');
      wa.columns = [{ width: 34 }, { width: 16 }, { width: 12 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 12 }, { width: 14 }, { width: 14 }];
      styleHead(wa.addRow(['ARTICLE', 'CATÉGORIE', 'QTÉ VENDUE', 'CA', 'COÛT ACHAT', 'MARGE BRUTE', 'MARGE %', 'STOCK ACTUEL', 'ROTATION']));
      articleRows.forEach((r) => {
        const row = wa.addRow([r.name, r.category, r.qtySold, r.revenue, r.costTotal, r.margin, `${r.marginPct.toFixed(1)}%`, r.stock, r.rotation === Infinity ? 'Épuisé' : r.rotation.toFixed(2)]);
        row.eachCell((c, idx) => { c.border = thin; if (idx >= 4 && idx <= 6) c.numFmt = fcfa; });
      });

      // Onglet 2 : Articles dormants
      const wd = wb.addWorksheet('ARTICLES DORMANTS');
      wd.columns = [{ width: 34 }, { width: 16 }, { width: 16 }, { width: 18 }, { width: 20 }];
      styleHead(wd.addRow(['ARTICLE', 'CATÉGORIE', 'STOCK PHYSIQUE', 'PRIX ACHAT', 'VALEUR IMMOBILISÉE']));
      dormantRows.forEach((r) => {
        const row = wd.addRow([r.name, r.category, r.physicalStock, r.cost, r.stockValue]);
        row.eachCell((c, idx) => { c.border = thin; if (idx >= 4) c.numFmt = fcfa; });
      });

      // Onglet 3 : Caissiers
      const wc = wb.addWorksheet('STATS CAISSIERS');
      wc.columns = [{ width: 12 }, { width: 24 }, { width: 20 }, { width: 12 }, { width: 12 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 16 }, { width: 16 }];
      styleHead(wc.addRow(['CODE', 'CAISSIER', 'MAGASIN', 'VENTES', 'RETOURS', 'CA NET', 'PANIER MOYEN', 'ENCAISSÉ', 'CRÉANCES', 'REMISES', 'SOUS PRIX MIN']));
      cashierRows.forEach((r) => {
        const row = wc.addRow([r.code ? `Caisse ${r.code}` : '—', r.cashier, r.storeName, r.invoiceCount, r.returnCount, r.net, r.avgBasket, r.paid, r.due, r.discount, r.belowMinCount]);
        row.eachCell((c, idx) => { c.border = thin; if (idx >= 6 && idx <= 10) c.numFmt = fcfa; });
      });

      // Onglet 4 : Comparaison périodes
      const wp = wb.addWorksheet('COMPARAISON PÉRIODES');
      wp.columns = [{ width: 28 }, { width: 22 }, { width: 22 }, { width: 20 }, { width: 14 }];
      styleHead(wp.addRow(['INDICATEUR', `PÉRIODE A (${startA || '…'} → ${endA || '…'})`, `PÉRIODE B (${startB || '…'} → ${endB || '…'})`, 'ÉCART', 'VARIATION %']));
      comparison.metrics.forEach((m) => {
        const row = wp.addRow([m.label, m.a, m.b, m.diff, `${m.pct >= 0 ? '+' : ''}${m.pct.toFixed(1)}%`]);
        row.eachCell((c, idx) => { c.border = thin; if (m.isMoney && idx >= 2 && idx <= 4) c.numFmt = fcfa; });
      });

      const buffer = await wb.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Analyses_Avancees_${startDate || 'debut'}_${endDate || 'fin'}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      message.success('Export Excel généré (Articles, Dormants, Caissiers, Comparaison).');
    } catch (err) {
      message.error(`Erreur export Excel : ${err.message}`);
    } finally {
      setExportingExcel(false);
    }
  };

  const handleExportPdf = () => {
    const win = window.open('', '_blank');
    if (!win) {
      message.error("Impossible d'ouvrir la fenêtre PDF (vérifiez le bloqueur de popups).");
      return;
    }
    const title =
      activeTab === 'articles'
        ? articleView === 'dormant'
          ? 'ARTICLES DORMANTS (STOCK SANS VENTE)'
          : 'STATISTIQUES PAR ARTICLE'
        : activeTab === 'cashiers'
          ? 'STATISTIQUES PAR CAISSIER'
          : `COMPARAISON DE PÉRIODES (${startA || '…'} → ${endA || '…'} vs ${startB || '…'} → ${endB || '…'})`;

    let bodyHtml = '';
    if (activeTab === 'articles') {
      bodyHtml = `<table><thead><tr><th>Article</th><th>Catégorie</th><th>Qté vendue</th><th>CA</th><th>Marge brute</th><th>Stock</th><th>Rotation</th></tr></thead><tbody>${
        filteredArticles
          .map((r) => `<tr><td><strong>${escapeHtml(r.name)}</strong></td><td>${escapeHtml(r.category)}</td><td class="c">${fmtNum(r.qtySold)}</td><td class="m">${fmtNum(r.revenue)} FCFA</td><td class="m">${fmtNum(r.margin)} FCFA</td><td class="c">${fmtNum(r.physicalStock)}</td><td class="c">${r.rotation === Infinity ? 'Épuisé' : r.rotation.toFixed(2)}</td></tr>`)
          .join('')
      }</tbody></table>`;
    } else if (activeTab === 'cashiers') {
      bodyHtml = `<table><thead><tr><th>#</th><th>Caissier</th><th>Magasin</th><th>Factures</th><th>CA Net</th><th>Panier moyen</th><th>Encaissé</th><th>Créances</th><th>Sous prix min</th></tr></thead><tbody>${
        filteredCashiers
          .map((r, i) => `<tr><td class="c">${i + 1}</td><td><strong>${escapeHtml(r.cashier)}</strong></td><td>${escapeHtml(r.storeName)}</td><td class="c">${r.invoiceCount}</td><td class="m"><strong>${fmtNum(r.net)} FCFA</strong></td><td class="m">${fmtNum(r.avgBasket)} FCFA</td><td class="m">${fmtNum(r.paid)} FCFA</td><td class="m">${fmtNum(r.due)} FCFA</td><td class="c">${r.belowMinCount}</td></tr>`)
          .join('')
      }</tbody></table>`;
    } else {
      bodyHtml = `<table><thead><tr><th>Indicateur</th><th>Période A (${escapeHtml(startA)} → ${escapeHtml(endA)})</th><th>Période B (${escapeHtml(startB)} → ${escapeHtml(endB)})</th><th>Écart</th><th>Variation</th></tr></thead><tbody>${
        comparison.metrics
          .map((m) => `<tr><td><strong>${escapeHtml(m.label)}</strong></td><td class="m">${m.isMoney ? `${fmtNum(m.a)} FCFA` : fmtNum(m.a)}</td><td class="m">${m.isMoney ? `${fmtNum(m.b)} FCFA` : fmtNum(m.b)}</td><td class="m">${m.diff >= 0 ? '+' : ''}${m.isMoney ? `${fmtNum(m.diff)} FCFA` : fmtNum(m.diff)}</td><td class="c"><strong>${m.pct >= 0 ? '+' : ''}${m.pct.toFixed(1)} %</strong></td></tr>`)
          .join('')
      }</tbody></table>`;
    }

    win.document.write(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8" /><title>${escapeHtml(title)}</title>
      <style>@page{size:A4 landscape;margin:0;}body{font-family:Arial,sans-serif;font-size:8.5pt;color:#000;margin:0;padding:9mm;}
      .h{border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:10px;display:flex;justify-content:space-between;}
      table{width:100%;border-collapse:collapse;}th,td{border:1px solid #000;padding:4px 6px;}
      thead th{background:#e2e8f0;font-weight:900;text-transform:uppercase;font-size:7.5pt;}
      .c{text-align:center;}.m{text-align:right;white-space:nowrap;}</style></head><body>
      <div class="h"><div><strong>${escapeHtml(companySettings?.name || 'STOCK EXPERT')}</strong><br/><strong>${escapeHtml(title)}</strong></div>
      <div style="text-align:right;">Imprimé le ${new Date().toLocaleString('fr-FR')}</div></div>
      ${bodyHtml}
      <script>window.onload=function(){setTimeout(function(){window.focus();window.print();},200);};</script></body></html>`);
    win.document.close();
  };

  const articleCols = articleView === 'dormant'
    ? [
        { key: 'name', title: 'Article', render: (v, r) => (<div><div className="font-bold text-text-heading">{v}</div><div className="text-[0.65rem] text-text-muted">{r.category}</div></div>) },
        { key: 'physicalStock', title: 'Stock physique dormant', align: 'center', render: (v) => <Tag color="warning" className="m-0 font-bold">{fmtNum(v)}</Tag> },
        { key: 'cost', title: "Prix d'achat", align: 'right', render: (v) => formatPrice(v) },
        { key: 'stockValue', title: 'Capital immobilisé', align: 'right', render: (v) => <span className="font-black text-orange-500">{formatPrice(v)}</span> },
      ]
    : [
        { key: 'name', title: 'Article', render: (v, r) => (<div><div className="font-bold text-text-heading">{v}</div><div className="text-[0.65rem] text-text-muted">{r.category}</div></div>) },
        { key: 'qtySold', title: 'Qté vendue', align: 'center', render: (v) => <span className="font-black">{fmtNum(v)}</span>, antColumn: { sorter: (a, b) => a.qtySold - b.qtySold } },
        { key: 'revenue', title: 'Chiffre d’affaires', align: 'right', render: (v) => <span className="font-black text-primary">{formatPrice(v)}</span>, antColumn: { sorter: (a, b) => a.revenue - b.revenue, defaultSortOrder: 'descend' } },
        { key: 'margin', title: 'Marge brute', align: 'right', render: (v, r) => (<div className="text-right"><div className="font-bold text-emerald-600 dark:text-emerald-400">{formatPrice(v)}</div><div className="text-[0.65rem] text-text-muted">{r.marginPct.toFixed(1)} %</div></div>), antColumn: { sorter: (a, b) => a.margin - b.margin } },
        { key: 'stock', title: 'Stock actuel', align: 'center', render: (v) => fmtNum(v) },
        { key: 'rotation', title: 'Rotation stock', align: 'center', render: (v) => v === Infinity ? <Tag color="error" className="m-0 font-bold">Épuisé</Tag> : <Tag color={v >= 1 ? 'success' : 'default'} className="m-0 font-bold">{v.toFixed(2)}×</Tag> },
      ];

  const cashierCols = [
    { key: 'rank', title: '#', align: 'center', width: 48, render: (_, __, i) => <span className="font-black text-text-muted">{i + 1}</span> },
    { key: 'cashier', title: 'Caissier / Caisse', render: (_, r) => (<div className="flex flex-col"><span className="font-bold text-text-heading">{r.code ? `Caisse ${r.code} — ` : ''}{r.cashier}</span><span className="text-[0.65rem] text-text-muted">{r.storeName}</span></div>) },
    { key: 'invoiceCount', title: 'Factures', align: 'center', render: (_, r) => (<div><span className="font-black">{r.invoiceCount}</span>{r.returnCount > 0 && <div className="text-[0.62rem] text-orange-500">+{r.returnCount} ret.</div>}</div>), antColumn: { sorter: (a, b) => a.invoiceCount - b.invoiceCount } },
    { key: 'net', title: 'CA Net', align: 'right', render: (v) => <span className="font-black text-primary">{formatPrice(v)}</span>, antColumn: { sorter: (a, b) => a.net - b.net, defaultSortOrder: 'descend' } },
    { key: 'avgBasket', title: 'Panier moyen', align: 'right', render: (v) => formatPrice(v), antColumn: { sorter: (a, b) => a.avgBasket - b.avgBasket } },
    { key: 'paid', title: 'Encaissé', align: 'right', render: (v) => <span className="font-semibold text-emerald-600 dark:text-emerald-400">{formatPrice(v)}</span> },
    { key: 'due', title: 'Créances', align: 'right', render: (v) => <span className={v > 0 ? 'font-bold text-red-500' : 'text-text-muted'}>{formatPrice(v)}</span> },
    { key: 'discount', title: 'Remises', align: 'right', render: (v) => formatPrice(v) },
    { key: 'belowMinCount', title: 'Sous prix min', align: 'center', render: (v) => v > 0 ? <Tag color="error" className="m-0 font-bold"><WarningOutlined /> {v}</Tag> : <Tag color="success" className="m-0">0</Tag>, antColumn: { sorter: (a, b) => a.belowMinCount - b.belowMinCount } },
  ];

  return (
    <div className="animate-fade-in space-y-5">
      {/* En-tête onglets + export */}
      <div className="glass-panel rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { value: 'articles', label: 'Par article', icon: <InboxOutlined /> },
            { value: 'cashiers', label: 'Par caissier', icon: <TeamOutlined /> },
            { value: 'compare', label: 'Comparaison de périodes', icon: <SwapOutlined /> },
          ]}
        />
        <div className="flex items-center gap-2 flex-wrap">
          <Select
            value={storeFilter}
            onChange={setStoreFilter}
            className="w-48"
            options={[{ value: 'all', label: '🏪 Toutes les boutiques' }, ...stores.map((s) => ({ value: String(s.id), label: `🏪 ${s.name}` }))]}
          />
          <Button icon={<PrinterOutlined />} onClick={handleExportPdf}>PDF</Button>
          <Button type="primary" icon={<FileExcelOutlined />} loading={exportingExcel} onClick={handleExportExcel}>Excel complet</Button>
        </div>
      </div>

      {/* Filtre de période pour Articles & Caissiers */}
      {activeTab !== 'compare' && (
        <div className="glass-panel rounded-xl p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-text-heading flex items-center gap-1.5">
              <CalendarOutlined className="text-primary" /> Période d'analyse
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              {[['today', "Aujourd'hui"], ['7d', '7 jours'], ['month', 'Ce mois'], ['prev_month', 'Mois précédent'], ['year', 'Cette année'], ['all', 'Tout']].map(([k, l]) => (
                <Button key={k} size="small" onClick={() => applyMainPreset(k)} className="text-[0.7rem]">{l}</Button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <DateField value={startDate} onChange={setStartDate} placeholder="Date début" />
            <span className="text-xs text-text-muted">au</span>
            <DateField value={endDate} onChange={setEndDate} placeholder="Date fin" />
            <SearchComponent
              placeholder={activeTab === 'articles' ? 'Rechercher un article ou catégorie…' : 'Rechercher un caissier…'}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              width="100%"
              className="max-w-xs ml-auto"
            />
          </div>
        </div>
      )}

      {/* ── ONGLET 1 : ARTICLES ── */}
      {activeTab === 'articles' && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="glass-panel rounded-xl p-4">
              <div className="text-[0.65rem] font-bold uppercase text-text-muted">Articles vendus</div>
              <div className="text-xl font-black text-text-heading mt-1">{articleSummary.soldArticlesCount}</div>
              <div className="text-[0.68rem] text-text-muted">{fmtNum(articleSummary.totalQty)} unités vendues</div>
            </div>
            <div className="glass-panel rounded-xl p-4">
              <div className="text-[0.65rem] font-bold uppercase text-emerald-500">CA articles</div>
              <div className="text-xl font-black text-emerald-500 mt-1">{formatPrice(articleSummary.totalRev)}</div>
              <div className="text-[0.68rem] text-text-muted">Marge brute : {formatPrice(articleSummary.totalMargin)}</div>
            </div>
            <div className="glass-panel rounded-xl p-4 cursor-pointer" onClick={() => setArticleView('dormant')}>
              <div className="text-[0.65rem] font-bold uppercase text-orange-500">Articles dormants</div>
              <div className="text-xl font-black text-orange-500 mt-1">{articleSummary.dormantCount}</div>
              <div className="text-[0.68rem] text-text-muted">En stock mais 0 vente sur la période</div>
            </div>
            <div className="glass-panel rounded-xl p-4">
              <div className="text-[0.65rem] font-bold uppercase text-red-500">Capital dormant</div>
              <div className="text-xl font-black text-red-500 mt-1">{formatPrice(articleSummary.dormantValue)}</div>
              <div className="text-[0.68rem] text-text-muted">Valorisé au prix d'achat</div>
            </div>
          </div>

          <div className="glass-panel rounded-xl p-4 space-y-3">
            <Segmented
              value={articleView}
              onChange={setArticleView}
              options={[
                { value: 'sold', label: `Articles vendus (${articleRows.length})` },
                { value: 'dormant', label: `Articles dormants — 0 vente (${dormantRows.length})` },
              ]}
            />
            <Table
              columns={articleCols}
              data={filteredArticles}
              rowKey="key"
              emptyIcon={BarChartOutlined}
              emptyTitle="Aucun article"
              emptyDescription="Aucune donnée d'article sur cette période."
            />
          </div>
        </>
      )}

      {/* ── ONGLET 2 : CAISSIERS ── */}
      {activeTab === 'cashiers' && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="glass-panel rounded-xl p-4">
              <div className="text-[0.65rem] font-bold uppercase text-text-muted">Caisses actives</div>
              <div className="text-xl font-black text-text-heading mt-1">{cashierSummary.activeCashiers}</div>
              <div className="text-[0.68rem] text-text-muted">{cashierSummary.totalInvoices} factures émises</div>
            </div>
            <div className="glass-panel rounded-xl p-4">
              <div className="text-[0.65rem] font-bold uppercase text-emerald-500">CA Net total</div>
              <div className="text-xl font-black text-emerald-500 mt-1">{formatPrice(cashierSummary.totalNet)}</div>
            </div>
            <div className="glass-panel rounded-xl p-4">
              <div className="text-[0.65rem] font-bold uppercase text-blue-500">Panier moyen</div>
              <div className="text-xl font-black text-blue-500 mt-1">{formatPrice(cashierSummary.avgBasket)}</div>
            </div>
            <div className="glass-panel rounded-xl p-4">
              <div className="text-[0.65rem] font-bold uppercase text-red-500">Lignes sous prix min</div>
              <div className="text-xl font-black text-red-500 mt-1">{cashierSummary.totalBelowMin}</div>
            </div>
          </div>

          <div className="glass-panel rounded-xl p-4">
            <Table
              columns={cashierCols}
              data={filteredCashiers}
              rowKey="key"
              emptyIcon={TeamOutlined}
              emptyTitle="Aucune caisse"
              emptyDescription="Aucune vente enregistrée sur cette période."
            />
          </div>
        </>
      )}

      {/* ── ONGLET 3 : COMPARAISON DE PÉRIODES ── */}
      {activeTab === 'compare' && (
        <>
          <div className="glass-panel rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-text-heading flex items-center gap-1.5">
                <SwapOutlined className="text-primary" /> Raccourcis de comparaison
              </span>
              <div className="flex flex-wrap gap-1.5">
                <Button size="small" onClick={() => applyComparePreset('month')}>Ce mois vs Mois dernier</Button>
                <Button size="small" onClick={() => applyComparePreset('7d')}>7 derniers jours vs 7 j précédents</Button>
                <Button size="small" onClick={() => applyComparePreset('day')}>Aujourd'hui vs Hier</Button>
                <Button size="small" onClick={() => applyComparePreset('year')}>Cette année vs Année dernière</Button>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-xl bg-primary/5 border border-primary/20 p-3 flex flex-wrap items-center gap-2">
                <span className="text-xs font-black text-primary">Période A (Actuelle) :</span>
                <DateField value={startA} onChange={setStartA} />
                <span className="text-xs text-text-muted">au</span>
                <DateField value={endA} onChange={setEndA} />
              </div>
              <div className="rounded-xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 p-3 flex flex-wrap items-center gap-2">
                <span className="text-xs font-black text-text-secondary">Période B (Référence) :</span>
                <DateField value={startB} onChange={setStartB} />
                <span className="text-xs text-text-muted">au</span>
                <DateField value={endB} onChange={setEndB} />
              </div>
            </div>
          </div>

          <div className="glass-panel rounded-xl p-4 overflow-x-auto">
            <h4 className="text-sm font-black text-text-heading mb-3">Synthèse comparative</h4>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-black/5 dark:bg-white/5 text-text-muted uppercase text-[0.65rem]">
                  <th className="text-left px-3 py-2.5">Indicateur</th>
                  <th className="text-right px-3 py-2.5">Période A</th>
                  <th className="text-right px-3 py-2.5">Période B</th>
                  <th className="text-right px-3 py-2.5">Variation (A vs B)</th>
                </tr>
              </thead>
              <tbody>
                {comparison.metrics.map((m) => (
                  <tr key={m.key} className="border-t border-black/5 dark:border-white/5">
                    <td className="px-3 py-2.5 font-bold text-text-heading">{m.label}</td>
                    <td className="px-3 py-2.5 text-right font-black text-primary tabular-nums">
                      {m.isMoney ? formatPrice(m.a) : fmtNum(m.a)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-text-secondary tabular-nums">
                      {m.isMoney ? formatPrice(m.b) : fmtNum(m.b)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {renderDelta(m.diff, m.pct, m.isMoney, m.goodUp)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="glass-panel rounded-xl p-4 overflow-x-auto">
            <h4 className="text-sm font-black text-text-heading mb-3">Évolution du Chiffre d'affaires par Boutique</h4>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-black/5 dark:bg-white/5 text-text-muted uppercase text-[0.65rem]">
                  <th className="text-left px-3 py-2.5">Boutique</th>
                  <th className="text-right px-3 py-2.5">CA Période A</th>
                  <th className="text-right px-3 py-2.5">CA Période B</th>
                  <th className="text-right px-3 py-2.5">Variation</th>
                </tr>
              </thead>
              <tbody>
                {comparison.storeComp.map((s) => (
                  <tr key={s.id} className="border-t border-black/5 dark:border-white/5">
                    <td className="px-3 py-2.5 font-bold text-text-heading">🏪 {s.name}</td>
                    <td className="px-3 py-2.5 text-right font-black text-primary tabular-nums">{formatPrice(s.a)}</td>
                    <td className="px-3 py-2.5 text-right text-text-secondary tabular-nums">{formatPrice(s.b)}</td>
                    <td className="px-3 py-2.5 text-right">{renderDelta(s.diff, s.pct, true, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};

export default BusinessAnalyticsPanel;
