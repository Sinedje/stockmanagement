import React, { useState, useMemo, useEffect } from 'react';
import { useT } from '../../i18n/I18nContext';
import { formatPrice } from '../../context/StoreContext';
import { useSales, useStores, useProducts } from '../../hooks';
import { Table, Toolbar, SearchInput, Select } from '../ui';
import { 
  AlertOutlined, 
  EyeOutlined, 
  PrinterOutlined, 
  WarningOutlined, 
  ShopOutlined, 
  UserOutlined, 
  FileTextOutlined,
  CalendarOutlined,
  ArrowDownOutlined,
  SettingOutlined
} from '@ant-design/icons';
import { Tag, Button, Modal, Tooltip, DatePicker, ConfigProvider } from 'antd';
import frFR from 'antd/locale/fr_FR';
import dayjs from 'dayjs';
import 'dayjs/locale/fr';
import InvoicePrintTemplate from '../cashier/InvoicePrintTemplate';
import PrintSettingsModal from '../cashier/PrintSettingsModal';
import { printInvoice } from '../../utils/printInvoice';
import useInvoicePrintSettings from '../../hooks/useInvoicePrintSettings';
import { fetchProductPriceHistory } from '../../services/supabaseData';
import { readLocalPriceHistory, resolveEffectiveMinPrice } from '../../utils/priceHistory';

dayjs.locale('fr');
const { RangePicker } = DatePicker;

const BelowMinPriceSurveillance = () => {
  const t = useT();
  const { allSales } = useSales();
  const { stores } = useStores();
  const { allProducts = [] } = useProducts();
  const { settings: printSettings } = useInvoicePrintSettings();

  const [search, setSearch] = useState('');
  const [filterStore, setFilterStore] = useState('Tous');
  // Par défaut null = afficher toutes les factures avant de choisir une plage de dates
  const [dateRange, setDateRange] = useState(null);
  const [priceHistory, setPriceHistory] = useState(() => readLocalPriceHistory());
  const [selectedSale, setSelectedSale] = useState(null);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [showPrintSettings, setShowPrintSettings] = useState(false);

  // Charger l'historique des hausses/modifications de prix catalogue (Supabase + local)
  useEffect(() => {
    let mounted = true;
    fetchProductPriceHistory()
      .then((hist) => {
        if (mounted && Array.isArray(hist)) setPriceHistory(hist);
      })
      .catch(() => {});
    return () => { mounted = false; };
  }, [allProducts]);

  // Index du catalogue produits pour retrouver le prix minimum même lorsque sale_items ne stocke pas min_price
  const productLookup = useMemo(() => {
    const byId = new Map();
    const byStoreAndName = new Map();
    const byName = new Map();
    (allProducts || []).forEach(p => {
      if (p.id !== undefined && p.id !== null) byId.set(String(p.id), p);
      if (p._id !== undefined && p._id !== null) byId.set(String(p._id), p);
      const normName = String(p.name || '').toLowerCase().trim();
      if (normName) {
        if (p.storeId !== undefined && p.storeId !== null) {
          byStoreAndName.set(`${p.storeId}:${normName}`, p);
        }
        if (!byName.has(normName) || Number(p.minPrice ?? p.price ?? 0) > 0) {
          byName.set(normName, p);
        }
      }
    });
    return { byId, byStoreAndName, byName };
  }, [allProducts]);

  // Extract all sales containing items sold below minimum price (respecting historical price changes)
  const belowMinSales = useMemo(() => {
    const list = [];

    (allSales || []).forEach(sale => {
      if (sale.status === 'cancelled' || sale.type === 'return') return;

      const belowMinItems = (sale.items || [])
        .map(item => {
          const minP = resolveEffectiveMinPrice({
            item,
            saleDate: sale.date,
            saleStoreId: sale.storeId,
            productLookup,
            priceHistory,
          });
          const soldP = Number(item.price || 0);
          return { ...item, _resolvedMinPrice: minP, _soldPrice: soldP };
        })
        .filter(item => item._resolvedMinPrice > 0 && (item._resolvedMinPrice - item._soldPrice) > 0.01);

      if (belowMinItems.length > 0) {
        const totalGap = belowMinItems.reduce((acc, item) => {
          return acc + ((item._resolvedMinPrice - item._soldPrice) * Number(item.quantity || 0));
        }, 0);

        list.push({
          ...sale,
          belowMinItems,
          belowMinCount: belowMinItems.length,
          totalGap
        });
      }
    });

    return list.sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [allSales, productLookup, priceHistory]);

  // Apply filters (recherche, magasin, plage de dates)
  const filteredSales = useMemo(() => {
    const startMs = dateRange?.[0] ? dateRange[0].startOf('day').valueOf() : null;
    const endMs = dateRange?.[1] ? dateRange[1].endOf('day').valueOf() : null;

    return belowMinSales.filter(sale => {
      const q = search.toLowerCase().trim();
      const matchSearch = !q || 
        (sale.invoiceNumber && sale.invoiceNumber.toLowerCase().includes(q)) ||
        (sale.customerName && sale.customerName.toLowerCase().includes(q)) ||
        (sale.cashier && sale.cashier.toLowerCase().includes(q)) ||
        sale.belowMinItems.some(item => (item.name || '').toLowerCase().includes(q));

      const saleStoreStr = String(sale.storeId || '');
      const matchStore = filterStore === 'Tous' || saleStoreStr === String(filterStore);

      let matchDate = true;
      if (startMs !== null && endMs !== null) {
        const saleMs = new Date(sale.date).getTime();
        matchDate = !Number.isNaN(saleMs) && saleMs >= startMs && saleMs <= endMs;
      }

      return matchSearch && matchStore && matchDate;
    });
  }, [belowMinSales, search, filterStore, dateRange]);

  // Total gap across filtered results
  const totalDifference = useMemo(() => {
    return filteredSales.reduce((acc, s) => acc + s.totalGap, 0);
  }, [filteredSales]);

  const columns = [
    {
      key: 'invoiceNumber',
      title: 'Facture',
      render: (val, row) => (
        <div className="flex flex-col">
          <span className="font-black text-primary text-sm">{val || `#${row.id}`}</span>
          <span className="text-[0.68rem] text-text-muted flex items-center gap-1">
            <CalendarOutlined style={{ fontSize: 10 }} />
            {new Date(row.date).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' })} {new Date(row.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
          </span>
        </div>
      )
    },
    {
      key: 'cashier',
      title: 'Caissier',
      render: (val, row) => (
        <div className="flex flex-col">
          <span className="font-bold text-text-heading text-xs flex items-center gap-1">
            <UserOutlined style={{ fontSize: 10 }} className="text-primary/70" />
            {val || 'Caissier'}
          </span>
          {row.storeId && (
            <span className="text-[0.65rem] text-text-muted opacity-80 flex items-center gap-1">
              <ShopOutlined style={{ fontSize: 9 }} />
              {stores.find(s => String(s.id) === String(row.storeId))?.name || 'Magasin'}
            </span>
          )}
        </div>
      )
    },
    {
      key: 'customer',
      title: 'Client',
      render: (_, row) => (
        <div className="flex flex-col">
          <span className="text-xs font-semibold text-text-heading">{row.customerName || 'Client standard'}</span>
          {row.customerPhone && <span className="text-[0.65rem] text-text-muted">{row.customerPhone}</span>}
        </div>
      )
    },
    {
      key: 'items',
      title: 'Articles Vendus Sous Prix Min.',
      render: (_, row) => (
        <div className="space-y-1.5 py-1">
          {row.belowMinItems.map((item, idx) => {
            const minP = item._resolvedMinPrice ?? item.minPrice ?? item.price;
            const soldP = item._soldPrice ?? Number(item.price || 0);
            const diffPerUnit = minP - soldP;
            return (
              <div key={idx} className="flex flex-wrap items-center gap-2 text-xs bg-amber-500/10 border border-amber-500/20 px-2.5 py-1.5 rounded-lg">
                <span className="font-bold text-text-heading">{item.name}</span>
                <span className="text-[0.7rem] text-text-muted">(Qté: {item.quantity})</span>
                <span className="text-text-muted text-[0.7rem] line-through">Min: {formatPrice(minP)}</span>
                <span className="font-black text-amber-600 dark:text-amber-400">Vendu: {formatPrice(soldP)}</span>
                <Tag color="orange" className="font-bold text-[0.65rem] m-0">
                  -{formatPrice(diffPerUnit * Number(item.quantity || 0))}
                </Tag>
              </div>
            );
          })}
        </div>
      )
    },
    {
      key: 'totalGap',
      title: 'Écart Total (Rabais)',
      align: 'right',
      render: (val) => (
        <span className="font-black text-amber-600 dark:text-amber-400 text-sm">
          -{formatPrice(val)}
        </span>
      )
    },
    {
      key: 'total',
      title: 'Total Facture',
      align: 'right',
      render: (val) => <span className="font-black text-primary text-sm">{formatPrice(val)}</span>
    },
    {
      key: 'actions',
      title: 'Actions',
      align: 'right',
      render: (_, row) => (
        <div className="flex items-center justify-end gap-1">
          <Button
            type="text"
            icon={<PrinterOutlined style={{ fontSize: 14 }} />}
            title="Imprimer la facture"
            onClick={() => {
              setSelectedSale(row);
              setIsPrintModalOpen(true);
            }}
          />
        </div>
      )
    }
  ];

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Top Banner / Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="glass-panel p-4 rounded-2xl flex items-center gap-4 border border-amber-500/20 bg-amber-500/5">
          <div className="w-12 h-12 rounded-xl bg-amber-500/10 flex items-center justify-center text-amber-500">
            <WarningOutlined style={{ fontSize: 24 }} />
          </div>
          <div>
            <div className="text-[0.7rem] font-bold text-text-muted uppercase tracking-wider">Factures Concernées</div>
            <div className="text-2xl font-black text-amber-600 dark:text-amber-400">{filteredSales.length}</div>
          </div>
        </div>

        <div className="glass-panel p-4 rounded-2xl flex items-center gap-4 border border-red-500/20 bg-red-500/5">
          <div className="w-12 h-12 rounded-xl bg-red-500/10 flex items-center justify-center text-red-500">
            <ArrowDownOutlined style={{ fontSize: 24 }} />
          </div>
          <div>
            <div className="text-[0.7rem] font-bold text-text-muted uppercase tracking-wider">Écart Total Sous Prix Min.</div>
            <div className="text-2xl font-black text-red-600 dark:text-red-400">{formatPrice(totalDifference)}</div>
          </div>
        </div>

        <div className="glass-panel p-4 rounded-2xl flex items-center gap-4 border border-primary/20 bg-primary/5">
          <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center text-primary">
            <AlertOutlined style={{ fontSize: 24 }} />
          </div>
          <div>
            <div className="text-[0.7rem] font-bold text-text-muted uppercase tracking-wider">Statut Contrôle</div>
            <div className="text-xs font-bold text-text-heading mt-1">
              Surveillance temps réel des prix négociés ou réduits
            </div>
          </div>
        </div>
      </div>

      {/* Toolbar filters */}
      <ConfigProvider locale={frFR}>
        <Toolbar
          right={
            <span className="text-xs text-text-muted tabular-nums font-semibold">
              {filteredSales.length} facture(s) trouvée(s)
            </span>
          }
        >
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Rechercher facture, client, caissier, article..."
            width={280}
          />
          <RangePicker
            value={dateRange}
            onChange={setDateRange}
            allowClear
            format="DD/MM/YYYY"
            placeholder={['Toutes dates (Début)', 'Fin']}
            presets={[
              { label: "Aujourd'hui", value: [dayjs().startOf('day'), dayjs().endOf('day')] },
              { label: 'Hier', value: [dayjs().subtract(1, 'day').startOf('day'), dayjs().subtract(1, 'day').endOf('day')] },
              { label: 'Cette semaine', value: [dayjs().startOf('week'), dayjs().endOf('week')] },
              { label: 'Ce mois', value: [dayjs().startOf('month'), dayjs().endOf('month')] },
              { label: 'Le mois dernier', value: [dayjs().subtract(1, 'month').startOf('month'), dayjs().subtract(1, 'month').endOf('month')] },
              { label: 'Cette année', value: [dayjs().startOf('year'), dayjs().endOf('year')] },
            ]}
          />
          {stores.length > 1 && (
            <Select
              value={filterStore}
              onChange={setFilterStore}
              options={[
                { value: 'Tous', label: 'Tous les magasins' },
                ...stores.map(s => ({ value: s.id, label: s.name }))
              ]}
              width={180}
            />
          )}
        </Toolbar>
      </ConfigProvider>

      {/* Table */}
      <div className="glass-panel rounded-2xl overflow-hidden border border-black/5 dark:border-white/5">
        <Table
          columns={columns}
          data={filteredSales}
          emptyText="Aucune facture avec prix inférieur au prix minimum."
        />
      </div>

      {/* Print Modal */}
      {isPrintModalOpen && selectedSale && (
        <Modal
          title={`Facture N° ${selectedSale.invoiceNumber || selectedSale.id}`}
          open={isPrintModalOpen}
          onCancel={() => {
            setIsPrintModalOpen(false);
            setSelectedSale(null);
          }}
          footer={[
            <Button key="close" onClick={() => {
              setIsPrintModalOpen(false);
              setSelectedSale(null);
            }}>
              Fermer
            </Button>,
            <Button key="settings" icon={<SettingOutlined />} onClick={() => setShowPrintSettings(true)}>
              Réglages impression
            </Button>,
            <Button
              key="print"
              type="primary"
              icon={<PrinterOutlined />}
              onClick={() => printInvoice('invoice-print-area', printSettings)}
            >
              Imprimer
            </Button>
          ]}
          width={800}
        >
          <div className="p-4 bg-white text-black rounded-xl">
            <InvoicePrintTemplate sale={selectedSale} />
          </div>
          {showPrintSettings && (
            <PrintSettingsModal sale={selectedSale} onClose={() => setShowPrintSettings(false)} />
          )}
        </Modal>
      )}
    </div>
  );
};

export default BelowMinPriceSurveillance;
