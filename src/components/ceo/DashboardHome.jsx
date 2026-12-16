import { useT } from '../../i18n/I18nContext';
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Tag, Select } from 'antd';
import { formatPrice } from '../../context/StoreContext';
import { computeGrossMargin, getEffectiveDeliveryStatus } from '../../utils/businessRules';
import { useSales, useStores, useUsers, useSettings } from '../../hooks';
import { useAuth } from '../../context/AuthContext';
import StatsCard from '../common/StatsCard';
import Modal from '../common/Modal';
import ReceiptView from '../cashier/ReceiptView';
import LegacyReceivableModal from '../manager/LegacyReceivableModal';
import { printHeaderHtml } from '../common/PrintHeader';
import Widget, { WidgetRow, makeNavigator } from '../common/Widget';
import DateField from '../common/DateField';
import SalesHistoryExportModal from '../common/SalesHistoryExportModal';
import { BankOutlined, CalendarOutlined, CheckCircleOutlined, ClockCircleOutlined, CloseOutlined, DollarOutlined, DownloadOutlined, EyeOutlined, FileTextOutlined, InboxOutlined, PlusCircleOutlined, PrinterOutlined, ProjectOutlined, RiseOutlined, SearchOutlined, ShopOutlined, UserOutlined, WalletOutlined, WarningOutlined } from '@ant-design/icons';

const toTodayYmd = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

const parseLocalStart = (ymd) => {
  if (!ymd) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return new Date(ymd);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
};

const parseLocalEnd = (ymd) => {
  if (!ymd) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) {
    const dt = new Date(ymd);
    dt.setHours(23, 59, 59, 999);
    return dt;
  }
  return new Date(y, m - 1, d, 23, 59, 59, 999);
};

const CEODashboardHome = ({ onNavigate, availableTabs }) => {
  const t = useT();
  const { currentUser } = useAuth();
  const canAddLegacyReceivable = ['ceo', 'admin', 'manager'].includes(currentUser?.role);
  const go = makeNavigator(onNavigate, availableTabs);
  const { allSales, versements, expenses = [] } = useSales();
  const { stores } = useStores();
  const { allCashierProducts, users = [], staffWithCodes = [] } = useUsers();
  const { companySettings } = useSettings();

  // Par défaut : bilans de la journée en cours (modifiable librement par chaque utilisateur)
  const todayYmd = toTodayYmd();
  const [startDate, setStartDate] = useState(() => toTodayYmd());
  const [endDate, setEndDate] = useState(() => toTodayYmd());
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [showReceivablesModal, setShowReceivablesModal] = useState(false);
  const [receivablesSearch, setReceivablesSearch] = useState('');
  const [receivablesStoreFilter, setReceivablesStoreFilter] = useState('all');
  const [selectedReceivableSaleId, setSelectedReceivableSaleId] = useState(null);
  const [showExpensesModal, setShowExpensesModal] = useState(false);
  const [expensesStoreFilter, setExpensesStoreFilter] = useState('all');
  const [expensesSearch, setExpensesSearch] = useState('');
  const [showSalesExportModal, setShowSalesExportModal] = useState(false);
  const [showLegacyReceivableModal, setShowLegacyReceivableModal] = useState(false);

  // Modale : fermeture au clavier et blocage du défilement de l'arrière-plan.
  useEffect(() => {
    if (!selectedProduct) return undefined;
    const onKeyDown = (e) => { if (e.key === 'Escape') setSelectedProduct(null); };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [selectedProduct]);

  // Bornes locales de la période, recalculées une seule fois par changement de filtre.
  const range = useMemo(() => ({
    from: parseLocalStart(startDate),
    to: parseLocalEnd(endDate),
  }), [startDate, endDate]);

  const validSales = useMemo(() => allSales.filter(s => {
    if (s.status === 'cancelled') return false;
    const d = new Date(s.date);
    return (!range.from || d >= range.from) && (!range.to || d <= range.to);
  }), [allSales, range]);

  // Ventes commerciales de la période (hors reprises d'anciens non-livrés antérieurs au démarrage)
  const commercialSales = useMemo(
    () => validSales.filter(s => s.paymentMethod !== 'Reprise Antérieure'),
    [validSales]
  );

  const validVersements = useMemo(() => versements.filter(v => {
    const d = new Date(v.date);
    return (!range.from || d >= range.from) && (!range.to || d <= range.to);
  }), [versements, range]);

  const validExpenses = useMemo(() => (expenses || []).filter(e => {
    const d = new Date(e.date || e.createdAt);
    return (!range.from || d >= range.from) && (!range.to || d <= range.to);
  }), [expenses, range]);

  // --- Indicateurs globaux ---
  const { grossMargin: globalGrossMargin, marginRate: globalMarginRate } = useMemo(
    () => computeGrossMargin(commercialSales, allCashierProducts),
    [commercialSales, allCashierProducts]
  );
  const globalRevenue = commercialSales.reduce((sum, s) => sum + s.total, 0);
  const globalOwed = validSales.reduce((sum, s) => sum + (s.amountDue || 0), 0);
  const globalStockValue = allCashierProducts.reduce((sum, p) => sum + (p.cost * p.stock), 0);
  const globalVersements = validVersements.reduce((sum, v) => sum + v.amount, 0);
  const globalExpenses = validExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);

  // --- Détail des dépenses groupées par caisse ---
  const expensesByCashier = useMemo(() => {
    const cashierSource = staffWithCodes.length > 0 ? staffWithCodes : users;
    const term = expensesSearch.trim().toLowerCase();

    const filtered = validExpenses.filter(e => {
      if (expensesStoreFilter !== 'all' && String(e.storeId) !== String(expensesStoreFilter)) {
        return false;
      }
      if (term) {
        const storeName = stores.find(st => String(st.id) === String(e.storeId))?.name || '';
        return (
          (e.cashier || '').toLowerCase().includes(term) ||
          (e.label || '').toLowerCase().includes(term) ||
          storeName.toLowerCase().includes(term)
        );
      }
      return true;
    });

    const groups = new Map();
    filtered.forEach(exp => {
      const cName = exp.cashier || 'Non attribué';
      const storeObj = stores.find(st => String(st.id) === String(exp.storeId));
      const storeName = storeObj?.name || 'Magasin principal';
      const key = `${cName}__${exp.storeId || ''}`;
      if (!groups.has(key)) {
        const matchedUser = cashierSource.find(u => u.name === cName);
        groups.set(key, {
          key,
          cashier: cName,
          code: matchedUser?.staffCode || '',
          storeId: exp.storeId,
          storeName,
          total: 0,
          items: [],
        });
      }
      const grp = groups.get(key);
      grp.total += Number(exp.amount || 0);
      grp.items.push(exp);
    });

    return Array.from(groups.values())
      .map(g => ({
        ...g,
        items: g.items.sort((a, b) => new Date(b.date || b.createdAt || 0) - new Date(a.date || a.createdAt || 0)),
      }))
      .sort((a, b) => b.total - a.total);
  }, [validExpenses, expensesStoreFilter, expensesSearch, stores, staffWithCodes, users]);

  const filteredExpensesTotal = useMemo(
    () => expensesByCashier.reduce((sum, g) => sum + g.total, 0),
    [expensesByCashier]
  );
  const filteredExpensesCount = useMemo(
    () => expensesByCashier.reduce((sum, g) => sum + g.items.length, 0),
    [expensesByCashier]
  );

  // --- Factures en créance (impayées ou partiellement payées) ---
  const receivableSales = useMemo(() => {
    return validSales
      .filter(s => (Number(s.amountDue) || 0) > 0 && s.type !== 'return')
      .map(s => ({
        ...s,
        storeName: stores.find(st => String(st.id) === String(s.storeId))?.name || 'Magasin principal',
      }))
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [validSales, stores]);

  const filteredReceivables = useMemo(() => {
    let list = receivableSales;
    if (receivablesStoreFilter !== 'all') {
      list = list.filter(s => String(s.storeId) === String(receivablesStoreFilter));
    }
    if (receivablesSearch.trim()) {
      const term = receivablesSearch.toLowerCase().trim();
      list = list.filter(s =>
        (s.invoiceNumber || '').toLowerCase().includes(term) ||
        (s.customerName || 'passager').toLowerCase().includes(term) ||
        (s.customerPhone || '').toLowerCase().includes(term) ||
        (s.cashier || '').toLowerCase().includes(term) ||
        (s.storeName || '').toLowerCase().includes(term) ||
        (s.items || []).some(i => (i.name || '').toLowerCase().includes(term))
      );
    }
    return list;
  }, [receivableSales, receivablesStoreFilter, receivablesSearch]);

  const receivablesSummary = useMemo(() => {
    const totalInvoiced = filteredReceivables.reduce((sum, s) => sum + Number(s.total || 0), 0);
    const totalPaid = filteredReceivables.reduce((sum, s) => sum + Number(s.amountPaid ?? Math.max(0, (s.total || 0) - (s.amountDue || 0))), 0);
    const totalDue = filteredReceivables.reduce((sum, s) => sum + Number(s.amountDue || 0), 0);
    return { count: filteredReceivables.length, totalInvoiced, totalPaid, totalDue };
  }, [filteredReceivables]);

  const selectedReceivableSale = useMemo(
    () => allSales.find(s => String(s.id) === String(selectedReceivableSaleId)) || null,
    [allSales, selectedReceivableSaleId]
  );

  const handlePrintReceivablesA4 = () => {
    const win = window.open('', '_blank', 'width=960,height=750');
    if (!win) return;
    const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
    const rowsHtml = filteredReceivables.map((s) => {
      const effDel = getEffectiveDeliveryStatus(s);
      const delLabel = effDel === 'delivered' ? 'Livré' : effDel === 'partially_delivered' ? 'Partiel' : 'En attente';
      const itemsStr = (s.items || []).map(i => `${i.name} (x${i.quantity})`).join(', ');
      const paid = Number(s.amountPaid ?? Math.max(0, (s.total || 0) - (s.amountDue || 0)));
      return `
        <tr>
          <td style="font-weight:700">${esc(s.invoiceNumber || `#${s.id}`)}</td>
          <td>${new Date(s.date).toLocaleDateString('fr-FR')} ${new Date(s.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</td>
          <td><strong>${esc(s.cashier || '—')}</strong><div style="font-size:7.5pt;color:#555">${esc(s.storeName)}</div></td>
          <td><strong>${esc(s.customerName || 'Passager')}</strong>${s.customerPhone ? `<div style="font-size:7.5pt;color:#555">${esc(s.customerPhone)}</div>` : ''}</td>
          <td style="font-size:7.5pt">${esc(itemsStr || '—')} <span style="color:#555">[${delLabel}]</span></td>
          <td style="text-align:right;font-weight:700">${esc(formatPrice(s.total))}</td>
          <td style="text-align:right;color:#059669">${esc(formatPrice(paid))}</td>
          <td style="text-align:right;font-weight:900;color:#dc2626">${esc(formatPrice(s.amountDue))}</td>
        </tr>`;
    }).join('');

    win.document.open();
    win.document.write(`
      <html>
        <head>
          <title>État des Créances Clients</title>
          <style>
            @page { size: A4 portrait; margin: 10mm; }
            body { font-family: Arial, sans-serif; color: #111; margin: 0; padding: 0; font-size: 8.5pt; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            table { width: 100%; border-collapse: collapse; margin-top: 8px; }
            th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: left; vertical-align: top; }
            th { background: #f1f5f9; font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.3px; }
            .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 8px 0 10px; }
            .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px 8px; background: #f8fafc; }
            .kpi-label { font-size: 7pt; text-transform: uppercase; color: #64748b; font-weight: bold; }
            .kpi-val { font-size: 10.5pt; font-weight: 900; margin-top: 2px; }
          </style>
        </head>
        <body>
          ${printHeaderHtml(companySettings, {
            title: 'ÉTAT DÉTAILLÉ DES CRÉANCES CLIENTS',
            subtitle: startDate || endDate ? `Période : ${startDate || '...'} au ${endDate || '...'}` : 'Toutes périodes confondues',
          })}
          <div class="kpis">
            <div class="kpi"><div class="kpi-label">Factures en créance</div><div class="kpi-val">${receivablesSummary.count}</div></div>
            <div class="kpi"><div class="kpi-label">Total Facturé</div><div class="kpi-val">${esc(formatPrice(receivablesSummary.totalInvoiced))}</div></div>
            <div class="kpi"><div class="kpi-label">Déjà Encaissé</div><div class="kpi-val" style="color:#059669">${esc(formatPrice(receivablesSummary.totalPaid))}</div></div>
            <div class="kpi"><div class="kpi-label">Reste à Recouvrer</div><div class="kpi-val" style="color:#dc2626">${esc(formatPrice(receivablesSummary.totalDue))}</div></div>
          </div>
          <table>
            <thead>
              <tr>
                <th>N° Facture</th>
                <th>Date & Heure</th>
                <th>Caisse / Magasin</th>
                <th>Client</th>
                <th>Articles & Livraison</th>
                <th style="text-align:right">Total</th>
                <th style="text-align:right">Payé</th>
                <th style="text-align:right">Reste dû</th>
              </tr>
            </thead>
            <tbody>${rowsHtml || '<tr><td colspan="8" style="text-align:center;padding:12px">Aucune créance</td></tr>'}</tbody>
          </table>
          <script>setTimeout(() => { window.print(); window.close(); }, 250);</script>
        </body>
      </html>
    `);
    win.document.close();
  };

  // --- Magasins, triés par chiffre d'affaires, avec scission détaillée des performances par caisse ---
  const storeStats = useMemo(() => {
    const cashierSource = staffWithCodes.length > 0 ? staffWithCodes : users;
    return stores
      .map(store => {
        const sId = String(store.id);
        const storeSales = commercialSales.filter(s => String(s.storeId) === sId);
        const revenue = storeSales.reduce((sum, s) => sum + Number(s.total || 0), 0);
        const stockValue = allCashierProducts
          .filter(p => String(p.storeId) === sId)
          .reduce((sum, p) => sum + (Number(p.cost || 0) * Number(p.stock || 0)), 0);

        // Caisses rattachées à ce magasin + caisses ayant enregistré des ventes sur ce magasin
        const byCashier = new Map();
        cashierSource
          .filter(u => u.role === 'cashier' && String(u.storeId) === sId)
          .forEach(u => {
            byCashier.set(u.name, {
              name: u.name,
              code: u.staffCode || '',
              revenue: 0,
              invoiceCount: 0,
              isAssigned: true,
            });
          });

        storeSales.forEach(sale => {
          const cName = sale.cashier || 'Non attribué';
          if (!byCashier.has(cName)) {
            const matchedUser = cashierSource.find(u => u.name === cName);
            byCashier.set(cName, {
              name: cName,
              code: matchedUser?.staffCode || sale.cashierCode || '',
              revenue: 0,
              invoiceCount: 0,
              isAssigned: String(matchedUser?.storeId || '') === sId,
            });
          }
          const entry = byCashier.get(cName);
          entry.revenue += Number(sale.total || 0);
          if (sale.type !== 'return') entry.invoiceCount += 1;
        });

        const cashiersBreakdown = Array.from(byCashier.values()).sort(
          (a, b) => b.revenue - a.revenue || (a.code || a.name).localeCompare(b.code || b.name)
        );

        return { id: store.id, name: store.name, revenue, stockValue, cashiersBreakdown };
      })
      .sort((a, b) => b.revenue - a.revenue);
  }, [stores, commercialSales, allCashierProducts, users, staffWithCodes]);

  // --- Meilleures ventes du catalogue ---
  const topProducts = useMemo(() => {
    const stats = new Map();
    allCashierProducts.forEach(p => stats.set(p.id, {
      id: p.id, name: p.name, storeName: p.storeName, stock: p.stock,
      image: p.image || '', quantitySold: 0, revenue: 0,
    }));
    commercialSales.forEach(sale => sale.items.forEach(item => {
      const stat = stats.get(item.productId)
        || [...stats.values()].find(s => s.name === item.name);
      if (stat) {
        stat.quantitySold += item.quantity;
        stat.revenue += item.quantity * item.price;
      }
    }));
    return [...stats.values()]
      .filter(s => s.quantitySold > 0)
      .sort((a, b) => b.quantitySold - a.quantitySold);
  }, [allCashierProducts, commercialSales]);

  const lowStock = useMemo(
    () => allCashierProducts.filter(p => p.stock <= 5).sort((a, b) => a.stock - b.stock),
    [allCashierProducts]
  );

  return (
    <div className="animate-fade-in space-y-5">

      {/* Période d'analyse — Journée en cours par défaut, librement modifiable */}
      <div className="glass-panel rounded-xl p-4 px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="flex items-center gap-2.5 text-text-secondary shrink-0">
          <CalendarOutlined style={{ fontSize: 15 }} className="text-primary" />
          <span className="text-[0.78rem] font-semibold">{t('s.periode_d_analyse')}</span>
          {startDate === todayYmd && endDate === todayYmd && (
            <span className="px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[0.65rem] font-bold uppercase tracking-wider">
              Aujourd'hui
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 sm:ml-auto w-full sm:w-auto flex-wrap">
          <button
            type="button"
            onClick={() => { setStartDate(todayYmd); setEndDate(todayYmd); }}
            className={`px-2.5 py-1.5 rounded-lg text-[0.72rem] font-bold transition-colors shrink-0 cursor-pointer ${
              startDate === todayYmd && endDate === todayYmd
                ? 'bg-primary text-white shadow-xs'
                : 'bg-black/5 dark:bg-white/5 text-text-secondary hover:bg-primary/10 hover:text-primary'
            }`}
          >
            Aujourd'hui
          </button>
          <DateField value={startDate} onChange={setStartDate} placeholder={t('s.du')} className="flex-1 sm:flex-none" />
          <span className="text-text-muted text-[0.72rem]">au</span>
          <DateField value={endDate} onChange={setEndDate} placeholder={t('s.au')} className="flex-1 sm:flex-none" />
          {(startDate || endDate) && (
            <button
              type="button"
              onClick={() => { setStartDate(''); setEndDate(''); }}
              className="px-2.5 py-1.5 rounded-lg text-[0.72rem] font-semibold text-red-500 hover:bg-red-500/10 transition-colors shrink-0 cursor-pointer"
              title="Afficher le cumul global sans filtre de date"
            >
              Toutes dates
            </button>
          )}
          {canAddLegacyReceivable && (
            <Button
              size="small"
              icon={<PlusCircleOutlined />}
              onClick={() => setShowLegacyReceivableModal(true)}
              className="font-bold text-xs"
            >
              + Ancienne créance
            </Button>
          )}
          <Button
            size="small"
            type="primary"
            icon={<DownloadOutlined />}
            onClick={() => setShowSalesExportModal(true)}
            className="font-bold text-xs"
          >
            Exporter Ventes (Excel / PDF)
          </Button>
        </div>
      </div>

      <SalesHistoryExportModal
        open={showSalesExportModal}
        onClose={() => setShowSalesExportModal(false)}
        defaultStartDate={startDate}
        defaultEndDate={endDate}
      />

      <LegacyReceivableModal
        open={showLegacyReceivableModal}
        onClose={() => setShowLegacyReceivableModal(false)}
      />

      {/* Quatre indicateurs clés — le reste vit dans les pages dédiées */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <StatsCard icon={DollarOutlined} label={t('s.chiffre_d_affaires')} value={formatPrice(globalRevenue)} accentColor="#10b981" />
        <StatsCard
          icon={ProjectOutlined}
          label="Bénéfice (Marge brute)"
          value={formatPrice(globalGrossMargin)}
          accentColor="#059669"
          changeDir={globalGrossMargin >= 0 ? 'up' : 'down'}
          change={`Marge réelle : ${globalMarginRate.toFixed(1)} % (ventes − achats − remises)`}
        />
        <StatsCard icon={InboxOutlined} label={t('s.valeur_du_stock')} value={formatPrice(globalStockValue)} accentColor="#8b5cf6" />
        <StatsCard
          icon={WarningOutlined}
          label={t('s.creances')}
          value={formatPrice(globalOwed)}
          accentColor="#ef4444"
          changeDir={globalOwed > 0 ? 'down' : 'up'}
          change={globalOwed > 0 ? `À recouvrer (${receivableSales.length} fact.) · Voir détails →` : 'Aucune créance · Voir →'}
          onClick={() => setShowReceivablesModal(true)}
          title="Cliquer pour afficher toutes les factures en créance et leurs détails"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <StatsCard
          icon={WalletOutlined}
          label="Dépenses (Toutes caisses)"
          value={formatPrice(globalExpenses)}
          accentColor="#f97316"
          changeDir={globalExpenses > 0 ? 'down' : 'up'}
          change={validExpenses.length > 0 ? `${validExpenses.length} dépense(s) · Détails par caisse →` : 'Aucune dépense · Voir →'}
          onClick={() => setShowExpensesModal(true)}
          title="Cliquer pour afficher le détail des dépenses par caisse"
        />
        <StatsCard icon={BankOutlined} label={t('s.total_des_versements')} value={formatPrice(globalVersements)} accentColor="#3b82f6" />
        <StatsCard icon={BankOutlined} label={t('s.magasins')} value={stores.length} accentColor="#6366f1" />
      </div>

      {/* Aperçus courts : 5 lignes maximum, le détail est sur la page dédiée */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Widget
          title={t('s.magasins_les_plus_performants')} icon={BankOutlined} accentColor="#6366f1"
          items={storeStats}
          max={Math.max(5, stores.length)}
          onSeeMore={go('stores')} seeMoreLabel={t('s.tous_les_magasins')}
          emptyText={t('s.aucun_magasin')}
          renderItem={(s) => (
            <div className="space-y-1.5">
              <WidgetRow
                label={s.name}
                sub={`Stock : ${formatPrice(s.stockValue)}`}
                value={formatPrice(s.revenue)}
                valueClassName="text-primary"
              />
              {Array.isArray(s.cashiersBreakdown) && s.cashiersBreakdown.length > 0 && (
                <div className="pl-2.5 ml-1 border-l-2 border-indigo-500/30 space-y-1 pt-0.5">
                  {s.cashiersBreakdown.map((c) => (
                    <div
                      key={c.name}
                      className="flex items-center justify-between gap-2 text-[0.7rem] bg-black/[0.025] dark:bg-white/[0.03] px-2 py-1 rounded-md"
                    >
                      <span className="text-text-secondary font-medium truncate flex items-center gap-1.5" title={c.name}>
                        <UserOutlined style={{ fontSize: 10 }} className="text-indigo-500 shrink-0" />
                        {c.code && (
                          <span className="px-1 py-0 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 font-black text-[0.6rem]">
                            Caisse {c.code}
                          </span>
                        )}
                        <span className="truncate">{c.name}</span>
                        <span className="text-[0.62rem] text-text-muted shrink-0">
                          ({c.invoiceCount} fact.)
                        </span>
                      </span>
                      <span className={`font-bold tabular-nums shrink-0 ${c.revenue > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-text-muted'}`}>
                        {formatPrice(c.revenue)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        />

        <Widget
          title={t('s.meilleures_ventes')} icon={RiseOutlined} accentColor="#10b981"
          items={topProducts}
          onSeeMore={go('articles')} seeMoreLabel={t('s.tout_le_catalogue')}
          emptyText={t('s.aucune_vente_sur_la_periode')}
          renderItem={(p) => (
            <button onClick={() => setSelectedProduct(p)} className="w-full text-left">
              <WidgetRow label={p.name} sub={`${p.storeName} · ${p.quantitySold} vendus`}
                value={formatPrice(p.revenue)} valueClassName="text-primary" />
            </button>
          )}
        />

        <Widget
          title={t('s.stock_critique')} icon={WarningOutlined} accentColor="#ef4444"
          items={lowStock}
          onSeeMore={go('inventory')} seeMoreLabel={t('s.voir_l_inventaire')}
          emptyText={t('s.aucun_article_en_alerte')}
          renderItem={(p) => (
            <WidgetRow label={p.name} sub={p.storeName}
              value={`${p.stock} restants`} valueClassName="text-red-500" />
          )}
        />
      </div>

      {/* ── Fiche produit ──
          Rendue via un portail sur <body> : un ancêtre animé par `.animate-fade-in`
          conserve `transform: translateY(0)` (fill forwards), et un ancêtre transformé
          devient le bloc conteneur des enfants `position: fixed`. Sans portail, la
          surcouche était ancrée à ce bloc et non au viewport. */}
      {selectedProduct && createPortal(
        <div
          role="dialog" aria-modal="true" aria-label={selectedProduct.name}
          className="fixed inset-0 z-[9999] flex items-center justify-center p-6 bg-black/60 backdrop-blur-md"
          onClick={() => setSelectedProduct(null)}
        >
          <div className="relative w-full max-w-xs animate-modal-in" onClick={e => e.stopPropagation()}>
            <button
              onClick={() => setSelectedProduct(null)} aria-label={t('s.fermer')}
              className="absolute -top-3 -right-3 z-10 w-7 h-7 rounded-full flex items-center justify-center
                         bg-bg-secondary text-text-secondary border border-black/10 dark:border-white/15
                         shadow-lg hover:bg-red-500 hover:text-white hover:border-transparent transition-colors"
            >
              <CloseOutlined style={{ fontSize: 14 }} />
            </button>

            <div className="glass-panel-strong rounded-xl overflow-hidden shadow-2xl">
              <div className="relative w-full h-40 overflow-hidden bg-black/5 dark:bg-black/30">
                {selectedProduct.image ? (
                  <img src={selectedProduct.image} alt={selectedProduct.name} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-text-muted opacity-40">
                    <InboxOutlined style={{ fontSize: 40 }} />
                  </div>
                )}
              </div>

              <div className="px-4 pt-3 pb-2.5 border-b border-black/5 dark:border-white/10">
                <h3 className="text-text-heading font-semibold text-[0.95rem] leading-tight">{selectedProduct.name}</h3>
                <p className="text-text-muted text-[0.7rem] mt-0.5">{selectedProduct.storeName}</p>
              </div>

              <div className="grid grid-cols-3 divide-x divide-black/5 dark:divide-white/10">
                {[
                  { label: 'Vendus', value: selectedProduct.quantitySold, cls: 'text-text-heading' },
                  { label: 'Revenu', value: formatPrice(selectedProduct.revenue), cls: 'text-primary' },
                  { label: t('s.stock'), value: selectedProduct.stock, cls: selectedProduct.stock <= 5 ? 'text-red-500' : 'text-text-heading' },
                ].map(stat => (
                  <div key={stat.label} className="flex flex-col items-center justify-center py-3 px-1.5 gap-0.5">
                    <span className="text-[0.6rem] uppercase tracking-wide text-text-muted">{stat.label}</span>
                    <span className={`font-bold text-[0.95rem] tabular-nums text-center ${stat.cls}`}>{stat.value}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── Modale détaillée de toutes les Créances ── */}
      {showReceivablesModal && (
        <Modal
          open={showReceivablesModal}
          onClose={() => setShowReceivablesModal(false)}
          width={1120}
          title={
            <div className="flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-lg bg-red-500/15 text-red-500 flex items-center justify-center">
                <WarningOutlined />
              </span>
              <div>
                <div className="text-text-heading font-bold text-base leading-tight">
                  Détail des Créances Clients (Factures à recouvrer)
                </div>
                <div className="text-[0.7rem] text-text-muted font-normal">
                  Cliquez sur une ligne ou sur « Voir Facture » pour afficher l'intégralité de la facture et l'imprimer en PDF
                </div>
              </div>
            </div>
          }
          footer={
            <div className="flex items-center justify-between gap-3 flex-wrap w-full">
              <span className="text-xs text-text-muted font-semibold">
                {receivablesSummary.count} facture(s) affichée(s) · Reste total : <strong className="text-red-500">{formatPrice(receivablesSummary.totalDue)}</strong>
              </span>
              <div className="flex items-center gap-2">
                <Button icon={<PrinterOutlined />} onClick={handlePrintReceivablesA4} disabled={filteredReceivables.length === 0}>
                  Imprimer l'état A4
                </Button>
                <Button type="primary" onClick={() => setShowReceivablesModal(false)}>
                  Fermer
                </Button>
              </div>
            </div>
          }
        >
          <div className="space-y-4">
            {/* Résumé chiffré */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl bg-black/[0.03] dark:bg-white/5 border border-black/10 dark:border-white/10">
                <div className="text-[0.62rem] font-bold uppercase tracking-wider text-text-muted">Factures en créance</div>
                <div className="text-lg font-black text-text-heading mt-0.5">{receivablesSummary.count}</div>
              </div>
              <div className="p-3 rounded-xl bg-black/[0.03] dark:bg-white/5 border border-black/10 dark:border-white/10">
                <div className="text-[0.62rem] font-bold uppercase tracking-wider text-text-muted">Montant Total Facturé</div>
                <div className="text-lg font-black text-text-heading mt-0.5">{formatPrice(receivablesSummary.totalInvoiced)}</div>
              </div>
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25">
                <div className="text-[0.62rem] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Déjà Encaissé</div>
                <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-0.5">{formatPrice(receivablesSummary.totalPaid)}</div>
              </div>
              <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/25">
                <div className="text-[0.62rem] font-bold uppercase tracking-wider text-red-600 dark:text-red-400">Reste à Recouvrer</div>
                <div className="text-lg font-black text-red-600 dark:text-red-400 mt-0.5">{formatPrice(receivablesSummary.totalDue)}</div>
              </div>
            </div>

            {/* Barre de recherche & filtre magasin */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <div className="relative flex-1">
                <SearchOutlined className="absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted" />
                <input
                  type="text"
                  value={receivablesSearch}
                  onChange={e => setReceivablesSearch(e.target.value)}
                  placeholder="Rechercher N° facture, caisse/caissier, client, téléphone ou article..."
                  className="w-full bg-black/[0.04] dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl pl-10 pr-4 py-2 text-xs font-semibold text-text-heading focus:outline-none focus:border-primary/50"
                />
              </div>
              <Select
                value={receivablesStoreFilter}
                onChange={setReceivablesStoreFilter}
                className="min-w-[190px] h-9"
                options={[
                  { value: 'all', label: 'Tous les magasins' },
                  ...stores.map(s => ({ value: String(s.id), label: s.name })),
                ]}
              />
            </div>

            {/* Tableau détaillé des créances */}
            <div className="max-h-[58vh] overflow-auto custom-scrollbar rounded-xl border border-black/10 dark:border-white/10">
              <table className="w-full min-w-[920px] text-left text-xs">
                <thead className="sticky top-0 z-10 bg-bg-secondary border-b border-black/10 dark:border-white/10">
                  <tr>
                    <th className="px-3.5 py-3 text-[0.63rem] font-bold uppercase tracking-wider text-text-muted">N° Facture</th>
                    <th className="px-3.5 py-3 text-[0.63rem] font-bold uppercase tracking-wider text-text-muted">Date & Heure</th>
                    <th className="px-3.5 py-3 text-[0.63rem] font-bold uppercase tracking-wider text-text-muted">Caisse & Magasin</th>
                    <th className="px-3.5 py-3 text-[0.63rem] font-bold uppercase tracking-wider text-text-muted">Client</th>
                    <th className="px-3.5 py-3 text-[0.63rem] font-bold uppercase tracking-wider text-text-muted">Articles & Livraison</th>
                    <th className="px-3.5 py-3 text-[0.63rem] font-bold uppercase tracking-wider text-text-muted text-right">Total Facture</th>
                    <th className="px-3.5 py-3 text-[0.63rem] font-bold uppercase tracking-wider text-text-muted text-right">Déjà Payé</th>
                    <th className="px-3.5 py-3 text-[0.63rem] font-bold uppercase tracking-wider text-red-500 text-right">Reste Dû</th>
                    <th className="px-3.5 py-3 text-[0.63rem] font-bold uppercase tracking-wider text-text-muted text-right">Facture</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5 dark:divide-white/5">
                  {filteredReceivables.map(sale => {
                    const effDel = getEffectiveDeliveryStatus(sale);
                    const paidAmount = Number(sale.amountPaid ?? Math.max(0, (sale.total || 0) - (sale.amountDue || 0)));
                    return (
                      <tr
                        key={sale.id}
                        onClick={() => setSelectedReceivableSaleId(sale.id)}
                        className="hover:bg-primary/5 cursor-pointer transition-colors"
                      >
                        <td className="px-3.5 py-3 align-top">
                          <div className="font-black text-primary text-[0.82rem]">
                            {sale.invoiceNumber || `#${sale.id}`}
                          </div>
                          <div className="mt-1">
                            {sale.paymentStatus === 'partial' ? (
                              <Tag color="warning" className="m-0 text-[0.6rem] font-bold">Partiel</Tag>
                            ) : (
                              <Tag color="error" className="m-0 text-[0.6rem] font-bold">Impayé</Tag>
                            )}
                          </div>
                        </td>

                        <td className="px-3.5 py-3 align-top whitespace-nowrap">
                          <div className="font-bold text-text-heading">
                            {new Date(sale.date).toLocaleDateString('fr-FR')}
                          </div>
                          <div className="text-[0.68rem] text-text-muted">
                            {new Date(sale.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                          </div>
                        </td>

                        <td className="px-3.5 py-3 align-top">
                          <div className="font-bold text-text-heading flex items-center gap-1.5">
                            <UserOutlined className="text-primary" style={{ fontSize: 11 }} />
                            <span>{sale.cashier || 'Caissier inconnu'}</span>
                            {sale.cashierCode && (
                              <span className="px-1.5 py-0.5 rounded bg-primary/10 text-primary text-[0.6rem] font-black">
                                Caisse {sale.cashierCode}
                              </span>
                            )}
                          </div>
                          <div className="text-[0.68rem] text-text-muted flex items-center gap-1 mt-0.5">
                            <ShopOutlined style={{ fontSize: 11 }} />
                            <span>{sale.storeName}</span>
                          </div>
                        </td>

                        <td className="px-3.5 py-3 align-top">
                          <div className="font-bold text-text-heading">{sale.customerName || 'Client Passager'}</div>
                          {sale.customerPhone && (
                            <div className="text-[0.68rem] text-text-muted mt-0.5">{sale.customerPhone}</div>
                          )}
                        </td>

                        <td className="px-3.5 py-3 align-top max-w-[230px]">
                          <div className="text-[0.7rem] text-text-secondary line-clamp-2" title={(sale.items || []).map(i => `${i.name} × ${i.quantity}`).join(', ')}>
                            {(sale.items || []).map(i => `${i.name} (×${i.quantity})`).join(', ') || '—'}
                          </div>
                          <div className="mt-1">
                            {effDel === 'delivered' ? (
                              <Tag color="success" icon={<CheckCircleOutlined />} className="m-0 text-[0.6rem]">Livré</Tag>
                            ) : effDel === 'partially_delivered' ? (
                              <Tag color="warning" icon={<ClockCircleOutlined />} className="m-0 text-[0.6rem]">Livraison partielle</Tag>
                            ) : (
                              <Tag color="default" icon={<ClockCircleOutlined />} className="m-0 text-[0.6rem]">Non livré</Tag>
                            )}
                          </div>
                        </td>

                        <td className="px-3.5 py-3 align-top text-right whitespace-nowrap">
                          <div className="font-bold text-text-heading">{formatPrice(sale.total)}</div>
                          {sale.discount > 0 && (
                            <div className="text-[0.62rem] text-amber-600">Remise: -{formatPrice(sale.discount)}</div>
                          )}
                        </td>

                        <td className="px-3.5 py-3 align-top text-right whitespace-nowrap">
                          <div className="font-bold text-emerald-600 dark:text-emerald-400">{formatPrice(paidAmount)}</div>
                          {sale.paymentMethod && (
                            <div className="text-[0.62rem] text-text-muted">{sale.paymentMethod}</div>
                          )}
                        </td>

                        <td className="px-3.5 py-3 align-top text-right whitespace-nowrap">
                          <span className="inline-block px-2 py-1 rounded-lg bg-red-500/10 font-black text-red-600 dark:text-red-400 text-[0.8rem]">
                            {formatPrice(sale.amountDue)}
                          </span>
                        </td>

                        <td className="px-3.5 py-3 align-top text-right whitespace-nowrap">
                          <Button
                            size="small"
                            icon={<EyeOutlined />}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedReceivableSaleId(sale.id);
                            }}
                            className="bg-primary/10 text-primary border-none hover:bg-primary hover:text-white font-semibold"
                          >
                            Voir / PDF
                          </Button>
                        </td>
                      </tr>
                    );
                  })}

                  {filteredReceivables.length === 0 && (
                    <tr>
                      <td colSpan="9" className="py-14 text-center text-text-muted font-semibold">
                        <FileTextOutlined style={{ fontSize: 28 }} className="opacity-30 block mx-auto mb-2" />
                        Aucune facture en créance trouvée pour ces critères.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </Modal>
      )}

      {/* ── Modale : Détail des dépenses par caisse ── */}
      {showExpensesModal && (
        <Modal
          title="Détail des Dépenses par Caisse"
          width={920}
          onClose={() => setShowExpensesModal(false)}
          footer={
            <div className="flex justify-end w-full">
              <Button onClick={() => setShowExpensesModal(false)}>Fermer</Button>
            </div>
          }
        >
          <div className="space-y-4">
            {/* Résumé */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-xl p-3 bg-orange-500/10 border border-orange-500/25">
                <div className="text-[0.65rem] font-bold uppercase tracking-wider text-orange-600 dark:text-orange-400">
                  Total des dépenses
                </div>
                <div className="text-lg font-black text-orange-600 dark:text-orange-400 mt-0.5">
                  {formatPrice(filteredExpensesTotal)}
                </div>
              </div>
              <div className="rounded-xl p-3 bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10">
                <div className="text-[0.65rem] font-bold uppercase tracking-wider text-text-muted">
                  Caisses concernées
                </div>
                <div className="text-lg font-black text-text-heading mt-0.5">
                  {expensesByCashier.length}
                </div>
              </div>
              <div className="rounded-xl p-3 bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10">
                <div className="text-[0.65rem] font-bold uppercase tracking-wider text-text-muted">
                  Opérations enregistrées
                </div>
                <div className="text-lg font-black text-text-heading mt-0.5">
                  {filteredExpensesCount}
                </div>
              </div>
            </div>

            {/* Filtres */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <SearchOutlined className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
                <input
                  type="text"
                  value={expensesSearch}
                  onChange={(e) => setExpensesSearch(e.target.value)}
                  placeholder="Rechercher par caisse, motif ou magasin..."
                  className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-black/[0.03] dark:bg-white/[0.05] border border-black/10 dark:border-white/10 text-xs text-text-heading focus:outline-none focus:border-primary/50"
                />
              </div>
              <Select
                value={expensesStoreFilter}
                onChange={setExpensesStoreFilter}
                className="w-48"
                options={[
                  { value: 'all', label: 'Tous les magasins' },
                  ...stores.map(st => ({ value: String(st.id), label: st.name })),
                ]}
              />
            </div>

            {/* Liste séparée par caisse */}
            {expensesByCashier.length === 0 ? (
              <div className="py-12 text-center text-text-muted text-sm font-semibold">
                Aucune dépense enregistrée sur cette période.
              </div>
            ) : (
              <div className="space-y-3 max-h-[55vh] overflow-y-auto pr-1 custom-scrollbar">
                {expensesByCashier.map((grp) => (
                  <div
                    key={grp.key}
                    className="rounded-xl border border-black/10 dark:border-white/10 overflow-hidden bg-bg-card"
                  >
                    <div className="px-4 py-2.5 bg-black/[0.03] dark:bg-white/[0.04] border-b border-black/5 dark:border-white/5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <UserOutlined className="text-orange-500" />
                        {grp.code && (
                          <span className="px-1.5 py-0.5 rounded bg-orange-500/15 text-orange-600 dark:text-orange-400 font-black text-[0.65rem]">
                            Caisse {grp.code}
                          </span>
                        )}
                        <span className="font-bold text-sm text-text-heading">{grp.cashier}</span>
                        <Tag color="default" className="m-0 text-[0.65rem] font-semibold">
                          <ShopOutlined className="mr-1" />
                          {grp.storeName}
                        </Tag>
                        <span className="text-[0.7rem] text-text-muted">
                          ({grp.items.length} dépense{grp.items.length > 1 ? 's' : ''})
                        </span>
                      </div>
                      <span className="font-black text-sm text-orange-600 dark:text-orange-400 tabular-nums">
                        {formatPrice(grp.total)}
                      </span>
                    </div>

                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-black/5 dark:border-white/5 text-[0.65rem] uppercase tracking-wider text-text-muted">
                          <th className="text-left px-4 py-2 w-36">Date & Heure</th>
                          <th className="text-left px-4 py-2">Motif / Description</th>
                          <th className="text-right px-4 py-2 w-36">Montant</th>
                        </tr>
                      </thead>
                      <tbody>
                        {grp.items.map((exp, idx) => {
                          const dt = new Date(exp.date || exp.createdAt || Date.now());
                          return (
                            <tr
                              key={exp.id || idx}
                              className="border-b last:border-b-0 border-black/5 dark:border-white/5 hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                            >
                              <td className="px-4 py-2 text-text-muted whitespace-nowrap">
                                {dt.toLocaleDateString('fr-FR')}{' '}
                                {dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                              </td>
                              <td className="px-4 py-2 font-medium text-text-heading">
                                {exp.label || 'Dépense'}
                              </td>
                              <td className="px-4 py-2 text-right font-bold text-orange-600 dark:text-orange-400 tabular-nums whitespace-nowrap">
                                {formatPrice(exp.amount)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* ── Vue complète & impression PDF d'une facture sélectionnée depuis les créances ── */}
      {selectedReceivableSale && (
        <ReceiptView
          sale={selectedReceivableSale}
          onClose={() => setSelectedReceivableSaleId(null)}
          showDeliveryBreakdown={true}
        />
      )}
    </div>
  );
};

export default CEODashboardHome;
