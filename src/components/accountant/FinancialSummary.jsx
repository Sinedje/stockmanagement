import { useT } from '../../i18n/I18nContext';
import React, { useMemo, useState } from 'react';
import { formatPrice } from '../../context/StoreContext';
import { useSales, useProducts, useCustomers, useStores } from '../../hooks';
import { computeGrossMargin } from '../../utils/businessRules';
import StatsCard from '../common/StatsCard';
import Widget, { WidgetRow, makeNavigator } from '../common/Widget';
import { BarChartOutlined, CalendarOutlined, DollarOutlined, FileExcelOutlined, GroupOutlined, InboxOutlined, RiseOutlined, ShoppingCartOutlined, WalletOutlined } from '@ant-design/icons';
import { Button, ConfigProvider, DatePicker, Select, Tag } from 'antd';
import frFR from 'antd/locale/fr_FR';
import dayjs from 'dayjs';
import 'dayjs/locale/fr';
import SageExportModal from './SageExportModal';

dayjs.locale('fr');
const { RangePicker } = DatePicker;

const FinancialSummary = ({ onNavigate, availableTabs }) => {
  const t = useT();
  const go = makeNavigator(onNavigate, availableTabs);
  const { allSales = [] } = useSales();
  const { allProducts = [] } = useProducts();
  const { stores = [] } = useStores();
  const { globalDepositStats = { totalDeposited: 0, totalUsed: 0, totalRemaining: 0 } } = useCustomers();
  const [sageModalOpen, setSageModalOpen] = useState(false);
  // Par défaut null = toutes les dates ; 'all' = tous les magasins
  const [dateRange, setDateRange] = useState(null);
  const [selectedStore, setSelectedStore] = useState('all');

  const productLookup = useMemo(() => {
    const byId = new Map();
    const byName = new Map();
    (allProducts || []).forEach((p) => {
      if (p.id !== undefined && p.id !== null) byId.set(String(p.id), p);
      if (p._id !== undefined && p._id !== null) byId.set(String(p._id), p);
      const normName = String(p.name || '').toLowerCase().trim();
      if (normName && !byName.has(normName)) byName.set(normName, p);
    });
    return { byId, byName };
  }, [allProducts]);

  // Ventes valides du/des magasin(s) sélectionné(s) (toutes dates)
  const storeSales = useMemo(() => {
    return (allSales || []).filter((s) => {
      if (!s || s.status === 'cancelled') return false;
      if (selectedStore !== 'all' && String(s.storeId) !== String(selectedStore)) return false;
      return true;
    });
  }, [allSales, selectedStore]);

  // Ventes filtrées sur la plage de dates (par défaut : toutes les dates)
  const filteredSales = useMemo(() => {
    if (!dateRange?.[0] || !dateRange?.[1]) return storeSales;
    const startMs = dateRange[0].startOf('day').valueOf();
    const endMs = dateRange[1].endOf('day').valueOf();
    return storeSales.filter((s) => {
      const ms = new Date(s.date).getTime();
      return !Number.isNaN(ms) && ms >= startMs && ms <= endMs;
    });
  }, [storeSales, dateRange]);

  const marginStats = useMemo(
    () => computeGrossMargin(filteredSales, allProducts),
    [filteredSales, allProducts]
  );

  const totalRevenue = marginStats.totalRevenue;
  const totalCost = marginStats.totalCostOfGoods;
  const totalProfit = marginStats.grossMargin;
  const margin = totalRevenue > 0 ? ((totalProfit / totalRevenue) * 100).toFixed(1) : '0';

  const todaySales = useMemo(() => {
    const startOfToday = dayjs().startOf('day').valueOf();
    const endOfToday = dayjs().endOf('day').valueOf();
    return storeSales.filter((s) => {
      const ms = new Date(s.date).getTime();
      return !Number.isNaN(ms) && ms >= startOfToday && ms <= endOfToday;
    });
  }, [storeSales]);

  const todayRevenue = useMemo(
    () => todaySales.reduce((sum, s) => sum + (Number(s.total) || 0), 0),
    [todaySales]
  );

  // Horodatage figé au montage
  const [mountedAt] = useState(() => Date.now());
  const revenue7d = useMemo(() => {
    const cutoff = mountedAt - 7 * 24 * 60 * 60 * 1000;
    return storeSales
      .filter((s) => new Date(s.date).getTime() >= cutoff)
      .reduce((sum, s) => sum + (Number(s.total) || 0), 0);
  }, [storeSales, mountedAt]);

  // Valeur du stock actuel pour le(s) magasin(s) sélectionné(s)
  const totalStockValue = useMemo(() => {
    return (allProducts || [])
      .filter((p) => selectedStore === 'all' || String(p.storeId) === String(selectedStore))
      .reduce((sum, p) => {
        if (p.isNonInventory) return sum;
        const qty = Math.max(0, Number(p.stock || 0));
        return sum + qty * (Number(p.cost || 0) || Number(p.price || 0));
      }, 0);
  }, [allProducts, selectedStore]);

  const periodLabel = dateRange?.[0] && dateRange?.[1]
    ? `${dateRange[0].format('DD/MM/YYYY')} → ${dateRange[1].format('DD/MM/YYYY')}`
    : 'Toutes les dates';

  // Récapitulatif : lignes principales
  const summaryRows = [
    { id: 'ca', label: t('s.chiffre_d_affaires_total'), value: formatPrice(totalRevenue), cls: 'text-primary' },
    { id: 'cost', label: t('s.cout_des_marchandises'), value: formatPrice(totalCost), cls: 'text-red-500' },
    { id: 'profit', label: t('s.benefice_brut'), value: formatPrice(totalProfit), cls: 'text-primary' },
    { id: 'r7', label: 'Revenu 7 derniers jours', value: formatPrice(revenue7d), cls: 'text-blue-500' },
    { id: 'dep_rem', label: 'Solde Dépôts Clients Disponible', value: formatPrice(globalDepositStats.totalRemaining), cls: 'text-emerald-600' },
    { id: 'dep_used', label: 'Dépôts Clients Utilisés', value: formatPrice(globalDepositStats.totalUsed), cls: 'text-blue-600' },
    { id: 'count', label: t('s.nombre_de_ventes'), value: filteredSales.length, cls: 'text-text-heading' },
  ];

  const categoryRows = useMemo(() => {
    const byCategory = new Map();
    filteredSales.forEach((s) => {
      if (s.type === 'return') return;
      (s.items || []).forEach((item) => {
        const normName = String(item.name || '').toLowerCase().trim();
        const product =
          (item.productId ? productLookup.byId.get(String(item.productId)) : null) ||
          (normName ? productLookup.byName.get(normName) : null);
        const key = product?.category || 'Sans catégorie';
        byCategory.set(key, (byCategory.get(key) || 0) + (Number(item.price || 0) * Number(item.quantity || 0)));
      });
    });
    return [...byCategory.entries()]
      .map(([name, value]) => ({ id: name, name, value }))
      .sort((a, b) => b.value - a.value);
  }, [filteredSales, productLookup]);

  const maxCategory = categoryRows[0]?.value || 1;

  return (
    <ConfigProvider locale={frFR}>
      <div className="animate-fade-in space-y-5">
        {/* Barre de filtres période & magasin + Export Sage */}
        <div className="glass-panel rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 border border-primary/20 bg-primary/[0.03]">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-bold text-text-heading flex items-center gap-1.5">
              <CalendarOutlined className="text-primary" />
              Période :
            </span>
            <RangePicker
              value={dateRange}
              onChange={setDateRange}
              allowClear
              format="DD/MM/YYYY"
              placeholder={['Toutes dates', 'Fin']}
              presets={[
                { label: "Aujourd'hui", value: [dayjs().startOf('day'), dayjs().endOf('day')] },
                { label: 'Cette semaine', value: [dayjs().startOf('week'), dayjs().endOf('week')] },
                { label: 'Ce mois', value: [dayjs().startOf('month'), dayjs().endOf('month')] },
                { label: 'Le mois dernier', value: [dayjs().subtract(1, 'month').startOf('month'), dayjs().subtract(1, 'month').endOf('month')] },
                { label: 'Cette année', value: [dayjs().startOf('year'), dayjs().endOf('year')] },
              ]}
            />
            {dateRange && (
              <Button size="small" onClick={() => setDateRange(null)}>
                Toutes dates
              </Button>
            )}
            <Select
              value={selectedStore}
              onChange={setSelectedStore}
              className="min-w-[190px]"
              options={[
                { value: 'all', label: 'Tous les magasins (consolidé)' },
                ...stores.map((s) => ({ value: String(s.id), label: s.name })),
              ]}
            />
            <Tag color="green" className="m-0 font-bold text-xs">
              {periodLabel}
            </Tag>
          </div>
          <Button
            type="primary"
            icon={<FileExcelOutlined />}
            onClick={() => setSageModalOpen(true)}
            className="font-bold"
          >
            Export Comptable Sage (SYSCOHADA)
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <StatsCard icon={DollarOutlined} label={t('s.revenu_total')} value={formatPrice(totalRevenue)} accentColor="#10b981" />
          <StatsCard icon={RiseOutlined} label={t('s.benefice_net')} value={formatPrice(totalProfit)} accentColor="#22c55e" change={`${margin} % de marge`} />
          <StatsCard icon={ShoppingCartOutlined} label={t('s.revenu_aujourd_hui')} value={formatPrice(todayRevenue)} accentColor="#3b82f6" change={`${todaySales.length} vente${todaySales.length > 1 ? 's' : ''}`} />
          <StatsCard
            icon={WalletOutlined}
            label="Dépôts Clients Dispo."
            value={formatPrice(globalDepositStats.totalRemaining)}
            accentColor="#10b981"
            change={`Utilisés : ${formatPrice(globalDepositStats.totalUsed)}`}
            onClick={go('customers')}
            title="Cliquer pour voir l'état détaillé des dépôts clients"
          />
          <StatsCard icon={InboxOutlined} label={t('s.valeur_du_stock')} value={formatPrice(totalStockValue)} accentColor="#8b5cf6" />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Widget
            title={t('s.recapitulatif_financier')} icon={BarChartOutlined} accentColor="#10b981"
            items={summaryRows}
            onSeeMore={go('transactions')} seeMoreLabel={t('s.voir_les_transactions')}
            renderItem={(row) => <WidgetRow label={row.label} value={row.value} valueClassName={row.cls} />}
          />

          <Widget
            title={t('s.ventes_par_categorie')} icon={GroupOutlined} accentColor="#3b82f6"
            items={categoryRows}
            onSeeMore={go('movements')} seeMoreLabel={t('s.mouvements_de_stock')}
            emptyText={t('s.aucune_donnee_de_vente')}
            renderItem={(c) => (
              <div>
                <WidgetRow label={c.name} value={formatPrice(c.value)} valueClassName="text-primary" />
                <div className="h-1 mt-1.5 rounded-full bg-black/5 dark:bg-white/10 overflow-hidden">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${(c.value / maxCategory) * 100}%` }} />
                </div>
              </div>
            )}
          />
        </div>

        {sageModalOpen && (
          <SageExportModal open={sageModalOpen} onClose={() => setSageModalOpen(false)} />
        )}
      </div>
    </ConfigProvider>
  );
};

export default FinancialSummary;
