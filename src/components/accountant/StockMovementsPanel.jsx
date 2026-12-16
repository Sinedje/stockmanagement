import { useT } from '../../i18n/I18nContext';
import React, { useState, useMemo } from 'react';
import { formatPrice } from '../../context/StoreContext';
import { useStores, useUsers, useProducts } from '../../hooks';
import { getStockEntryItemMinPrice, computeStockEntrySummary } from '../../utils/businessRules';
import { CalendarOutlined, CarOutlined, DownOutlined, FileTextOutlined, InboxOutlined, SearchOutlined, ShopOutlined, SwapOutlined, UpOutlined, UserOutlined } from '@ant-design/icons';
import { Button, Select, DatePicker, ConfigProvider, Tag } from 'antd';
import frFR from 'antd/locale/fr_FR';
import dayjs from 'dayjs';
import 'dayjs/locale/fr';

dayjs.locale('fr');
const { RangePicker } = DatePicker;

// ─── STOCK ENTRIES TAB ───────────────────────────────────────────────────────
const StockEntriesTab = () => {
  const t = useT();
  const { stockEntries = [], stores = [] } = useStores();
  const { allProducts = [] } = useProducts();
  const [search, setSearch] = useState('');
  const [selectedStore, setSelectedStore] = useState('all');
  const [selectedCreator, setSelectedCreator] = useState('all');
  const [dateRange, setDateRange] = useState(null);
  const [expandedId, setExpandedId] = useState(null);

  const creatorOptions = useMemo(() => {
    const set = new Set();
    (stockEntries || []).forEach(e => {
      if (e.createdBy && String(e.createdBy).trim()) set.add(String(e.createdBy).trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [stockEntries]);

  const productLookup = useMemo(() => {
    const map = new Map();
    (allProducts || []).forEach(p => {
      if (p.id) map.set(String(p.id), p);
      if (p._id) map.set(String(p._id), p);
      if (p.name) map.set(`name:${p.name.toLowerCase().trim()}`, p);
    });
    return map;
  }, [allProducts]);

  const enrichedEntries = useMemo(() => {
    return stockEntries.map(entry => {
      const items = entry.items || [];
      const summary = computeStockEntrySummary(items, productLookup);
      const totalCost = (entry.totalCost && Number(entry.totalCost) > 0)
        ? Number(entry.totalCost)
        : summary.totalCost;
      const totalProfit = Math.round((summary.totalMinSelling - totalCost) * 100) / 100;

      return {
        ...entry,
        reference: entry.reference || entry.noteNumber || entry.id,
        totalCost,
        totalMinSelling: summary.totalMinSelling,
        totalProfit,
      };
    });
  }, [stockEntries, productLookup]);

  const filtered = useMemo(() => {
    let result = [...enrichedEntries];

    if (dateRange?.[0] && dateRange?.[1]) {
      const start = dateRange[0].startOf('day').toDate();
      const end = dateRange[1].endOf('day').toDate();
      result = result.filter(e => {
        const d = new Date(e.date);
        return d >= start && d <= end;
      });
    }
    if (selectedStore !== 'all') {
      result = result.filter(e => String(e.storeId) === String(selectedStore));
    }
    if (selectedCreator !== 'all') {
      result = result.filter(e => String(e.createdBy || '').trim() === String(selectedCreator));
    }
    if (search) {
      const term = search.toLowerCase();
      result = result.filter(e =>
        (e.reference?.toLowerCase() || '').includes(term) ||
        (e.supplier?.toLowerCase() || '').includes(term) ||
        (e.noteNumber?.toLowerCase() || '').includes(term) ||
        (e.createdBy?.toLowerCase() || '').includes(term) ||
        e.items?.some(i => (i.name?.toLowerCase() || '').includes(term))
      );
    }
    return result.sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [enrichedEntries, dateRange, selectedStore, selectedCreator, search]);

  const activeEntries = filtered.filter(e => e.status !== 'cancelled');
  const totalCost = activeEntries.reduce((s, e) => s + (e.totalCost || 0), 0);
  const totalMinSelling = activeEntries.reduce((s, e) => s + (e.totalMinSelling || 0), 0);
  const totalProfit = activeEntries.reduce((s, e) => s + (e.totalProfit || 0), 0);

  return (
    <div className="space-y-5">
      {/* Filters */}
      <div className="glass-panel rounded-xl p-4 flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-[200px]">
          <SearchOutlined style={{ fontSize: 16 }} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            className="w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-primary/50"
            placeholder={t('s.reference_fournisseur_article')}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        <ConfigProvider locale={frFR}>
          <RangePicker
            className="h-10 rounded-xl"
            value={dateRange}
            onChange={setDateRange}
            format="DD/MM/YYYY"
            placeholder={['Début', 'Fin']}
          />
        </ConfigProvider>
        <Select
          value={selectedStore}
          onChange={setSelectedStore}
          className="h-10 min-w-[160px]"
          options={[
            { value: 'all', label: t('s.tous_les_magasins') },
            ...stores.map(s => ({ value: s.id.toString(), label: s.name }))
          ]}
        />
        <Select
          value={selectedCreator}
          onChange={setSelectedCreator}
          className="h-10 min-w-[180px]"
          options={[
            { value: 'all', label: 'Tous les initiateurs' },
            ...creatorOptions.map(c => ({ value: c, label: c }))
          ]}
        />
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 bg-primary/5 border border-primary/20 rounded-xl">
          <div className="text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest mb-1">{t('s.total_bons')}</div>
          <div className="text-xl font-black text-primary">{filtered.length}</div>
        </div>
        <div className="p-4 bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl">
          <div className="text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest mb-1">Coût Total Achat</div>
          <div className="text-xl font-black text-text-heading">{formatPrice(totalCost)}</div>
        </div>
        <div className="p-4 bg-blue-500/5 border border-blue-500/20 rounded-xl">
          <div className="text-[0.65rem] font-semibold text-blue-400 uppercase tracking-widest mb-1">Total Prix Minimum de Vente</div>
          <div className="text-xl font-black text-blue-500">{formatPrice(totalMinSelling)}</div>
        </div>
        <div className={`p-4 border rounded-xl ${totalProfit >= 0 ? 'bg-green-500/5 border-green-500/20' : 'bg-red-500/5 border-red-500/20'}`}>
          <div className={`text-[0.65rem] font-semibold uppercase tracking-widest mb-1 ${totalProfit >= 0 ? 'text-green-500' : 'text-red-500'}`}>Bénéfice Estimé</div>
          <div className={`text-xl font-black ${totalProfit >= 0 ? 'text-green-500' : 'text-red-500'}`}>{totalProfit >= 0 ? '+' : ''}{formatPrice(totalProfit)}</div>
        </div>
      </div>

      {/* Table */}
      <div className="glass-panel rounded-xl p-4 overflow-hidden shadow-sm">
        <div className="px-6 py-4 border-b border-black/5 dark:border-white/5 bg-black/[0.01] dark:bg-white/[0.01]">
          <h3 className="text-base font-black text-text-heading">{t('s.entrees_de_stock')}</h3>
          <p className="text-[0.65rem] text-text-muted font-bold uppercase tracking-widest mt-0.5">{t('s.bons_de_livraison_fournisseur_enregistres')}</p>
        </div>

        {filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16 opacity-30">
            <CarOutlined style={{ fontSize: 48 }} />
            <span className="text-sm font-bold italic">{t('s.aucune_entree_de_stock_trouvee')}</span>
          </div>
        ) : (
          <div className="divide-y divide-black/5 dark:divide-white/5">
            {filtered.map(entry => {
              const isCancelled = entry.status === 'cancelled';
              return (
                <div key={entry.id} className={`group ${isCancelled ? 'opacity-70 bg-red-500/[0.02]' : ''}`}>
                  <button
                    className="w-full px-6 py-5 flex items-center gap-4 hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors text-left"
                    onClick={() => setExpandedId(expandedId === entry.id ? null : entry.id)}
                  >
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${isCancelled ? 'bg-red-500/10' : 'bg-blue-500/10'}`}>
                      <CarOutlined style={{ fontSize: 18 }} className={isCancelled ? 'text-red-500' : 'text-blue-500'} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`font-black ${isCancelled ? 'line-through text-text-muted' : 'text-text-heading'}`}>{entry.reference}</span>
                        {isCancelled ? (
                          <Tag color="error" className="m-0 text-[0.65rem] font-bold">ANNULÉ</Tag>
                        ) : (
                          <Tag color="success" className="m-0 text-[0.65rem] font-bold">Validé</Tag>
                        )}
                        {entry.noteNumber && (
                          <span className="text-[0.65rem] font-bold bg-black/5 dark:bg-white/5 px-2 py-0.5 rounded-md text-text-muted">
                            BL: {entry.noteNumber}
                          </span>
                        )}
                        {entry.createdBy && (
                          <span className="text-[0.65rem] font-bold bg-primary/10 text-primary px-2 py-0.5 rounded-md">
                            Par: {entry.createdBy}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 mt-1 text-[0.72rem] text-text-muted flex-wrap">
                        <span className="flex items-center gap-1"><UserOutlined style={{ fontSize: 11 }} /> {entry.supplier}</span>
                        <span className="flex items-center gap-1"><ShopOutlined style={{ fontSize: 11 }} /> {stores.find(s => String(s.id) === String(entry.storeId))?.name || 'Magasin'}</span>
                        <span className="flex items-center gap-1"><CalendarOutlined style={{ fontSize: 11 }} /> {new Date(entry.date).toLocaleDateString('fr-FR', { dateStyle: 'short' })}</span>
                        <span className="flex items-center gap-1"><InboxOutlined style={{ fontSize: 11 }} /> {entry.items?.length || 0} article(s)</span>
                      </div>
                      {isCancelled && (
                        <div className="text-[0.65rem] text-red-500 font-bold mt-1">
                          Annulé {entry.cancelledAt ? `le ${new Date(entry.cancelledAt).toLocaleDateString('fr-FR')}` : ''} {entry.cancelledBy ? `par ${entry.cancelledBy}` : ''}
                        </div>
                      )}
                    </div>
                    <div className="text-right flex-shrink-0 flex items-center gap-4 sm:gap-6">
                      <div>
                        <div className={`font-black text-sm sm:text-base ${isCancelled ? 'line-through text-text-muted' : 'text-text-heading'}`}>{formatPrice(entry.totalCost)}</div>
                        <div className="text-[0.65rem] text-text-muted font-bold uppercase tracking-wider mt-0.5">{t('s.cout_d_achat')}</div>
                      </div>
                      <div className="hidden sm:block">
                        <div className={`font-bold text-sm sm:text-base ${isCancelled ? 'line-through text-text-muted' : 'text-blue-500'}`}>{formatPrice(entry.totalMinSelling)}</div>
                        <div className="text-[0.65rem] text-blue-400 font-bold uppercase tracking-wider mt-0.5">Vente Min.</div>
                      </div>
                      <div>
                        <div className={`font-black text-sm sm:text-base ${isCancelled ? 'line-through text-text-muted' : (entry.totalProfit >= 0 ? 'text-green-500' : 'text-red-500')}`}>{entry.totalProfit >= 0 ? '+' : ''}{formatPrice(entry.totalProfit)}</div>
                        <div className={`text-[0.65rem] font-bold uppercase tracking-wider mt-0.5 ${entry.totalProfit >= 0 ? 'text-green-500' : 'text-red-500'}`}>Bénéfice</div>
                      </div>
                    </div>
                    <div className="text-text-muted ml-2">
                      {expandedId === entry.id ? <UpOutlined style={{ fontSize: 16 }} /> : <DownOutlined style={{ fontSize: 16 }} />}
                    </div>
                  </button>

                  {expandedId === entry.id && (
                    <div className="px-6 pb-5 bg-black/[0.015] dark:bg-white/[0.015]">
                      <div className="border border-black/5 dark:border-white/5 rounded-xl overflow-hidden">
                        <table className="w-full text-sm">
                          <thead className="bg-black/5 dark:bg-white/5">
                            <tr>
                              <th className="px-4 py-3 text-left text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest">{t('s.article')}</th>
                              <th className="px-4 py-3 text-center text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest">{t('s.qte')}</th>
                              <th className="px-4 py-3 text-right text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest">{t('s.prix_d_achat_unit')}</th>
                              <th className="px-4 py-3 text-right text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest">Total Achat</th>
                              <th className="px-4 py-3 text-right text-[0.65rem] font-semibold text-blue-500 uppercase tracking-widest">Prix Minimum de Vente</th>
                              <th className="px-4 py-3 text-right text-[0.65rem] font-semibold text-green-500 uppercase tracking-widest">Bénéfice</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-black/5 dark:divide-white/5">
                            {entry.items?.map((item, idx) => {
                              const qty = Number(item.quantity || 0);
                              const cost = Number(item.cost || 0);
                              const minSelling = getStockEntryItemMinPrice(item, productLookup);
                              const lineTotalCost = Math.round((qty * cost) * 100) / 100;
                              const lineTotalSell = Math.round((qty * minSelling) * 100) / 100;
                              const lineProfit = Math.round((lineTotalSell - lineTotalCost) * 100) / 100;
                              const marginPct = cost > 0 ? Math.round(((minSelling - cost) / cost) * 1000) / 10 : 0;

                              return (
                                <tr key={idx} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
                                  <td className="px-4 py-3 font-bold text-text-heading">{item.name}</td>
                                  <td className="px-4 py-3 text-center font-black text-primary">{qty}</td>
                                  <td className="px-4 py-3 text-right font-medium text-text-muted">{formatPrice(cost)}</td>
                                  <td className="px-4 py-3 text-right font-bold text-text-heading">{formatPrice(lineTotalCost)}</td>
                                  <td className="px-4 py-3 text-right font-semibold text-blue-500">{formatPrice(minSelling)}</td>
                                  <td className={`px-4 py-3 text-right font-black ${lineProfit >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                                    <div>{lineProfit >= 0 ? '+' : ''}{formatPrice(lineProfit)}</div>
                                    {cost > 0 && (
                                      <div className="text-[0.62rem] font-semibold opacity-80">
                                        ({marginPct >= 0 ? '+' : ''}{marginPct}%)
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                          <tfoot className="divide-y divide-black/5 dark:divide-white/5 border-t border-black/10 dark:border-white/10">
                            <tr className="bg-primary/5">
                              <td colSpan="3" className="px-4 py-2.5 text-right text-[0.7rem] font-semibold text-text-muted uppercase tracking-widest">
                                TOTAL PRIX D'ACHAT :
                              </td>
                              <td colSpan="3" className="px-4 py-2.5 text-right font-bold text-text-heading text-sm">
                                {formatPrice(entry.totalCost)}
                              </td>
                            </tr>
                            <tr className="bg-blue-500/5">
                              <td colSpan="3" className="px-4 py-2.5 text-right text-[0.7rem] font-semibold text-blue-400 uppercase tracking-widest">
                                TOTAL PRIX MINIMUM DE VENTE :
                              </td>
                              <td colSpan="3" className="px-4 py-2.5 text-right font-bold text-blue-500 text-sm">
                                {formatPrice(entry.totalMinSelling)}
                              </td>
                            </tr>
                            <tr className={entry.totalProfit >= 0 ? 'bg-green-500/10' : 'bg-red-500/10'}>
                              <td colSpan="3" className={`px-4 py-3 text-right text-[0.75rem] font-black uppercase tracking-widest ${entry.totalProfit >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                                BÉNÉFICE ESTIMÉ (VENTE MIN. − ACHAT) :
                              </td>
                              <td colSpan="3" className={`px-4 py-3 text-right font-black text-base ${entry.totalProfit >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                                {entry.totalProfit >= 0 ? '+' : ''}{formatPrice(entry.totalProfit)}
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

// ─── TRANSFERS TAB ────────────────────────────────────────────────────────────
const TransfersTab = () => {
  const t = useT();
  const { transfers = [], stores = [] } = useStores();
  const { allCashierProducts = [] } = useUsers();
  const [search, setSearch] = useState('');
  const [selectedStore, setSelectedStore] = useState('all');
  const [dateRange, setDateRange] = useState(null);
  const [expandedId, setExpandedId] = useState(null);
  const [statusFilter, setStatusFilter] = useState('all');

  const resolveTransferItemPricing = (item, fromStoreId) => {
    const product =
      allCashierProducts.find(p => String(p.id) === String(item.productId)) ||
      allCashierProducts.find(
        p =>
          String(p.storeId) === String(fromStoreId) &&
          (p.name || '').trim().toLowerCase() === (item.name || '').trim().toLowerCase()
      ) ||
      allCashierProducts.find(
        p => (p.name || '').trim().toLowerCase() === (item.name || '').trim().toLowerCase()
      );
    const unitCost = Number(item.unitCost ?? item.unit_cost ?? product?.cost ?? 0) || 0;
    const rawPrice = Number(item.unitPrice ?? item.unit_price ?? product?.price ?? 0) || 0;
    const unitPrice = rawPrice > 0 ? rawPrice : unitCost;
    return { unitCost, unitPrice };
  };

  const isCompletedTransfer = (tr) => tr.status === 'completed' || tr.status === 'received';

  const filtered = useMemo(() => {
    let result = [...transfers];

    if (dateRange?.[0] && dateRange?.[1]) {
      const start = dateRange[0].startOf('day').toDate();
      const end = dateRange[1].endOf('day').toDate();
      result = result.filter(tr => {
        const d = new Date(tr.date);
        return d >= start && d <= end;
      });
    }
    if (selectedStore !== 'all') {
      const sid = String(selectedStore);
      result = result.filter(tr => String(tr.fromStoreId) === sid || String(tr.toStoreId) === sid);
    }
    if (statusFilter !== 'all') {
      result = result.filter(tr =>
        statusFilter === 'completed' ? isCompletedTransfer(tr) : tr.status === statusFilter
      );
    }
    if (search) {
      const term = search.toLowerCase();
      result = result.filter(tr =>
        tr.reference?.toLowerCase().includes(term) ||
        tr.initiatedBy?.toLowerCase().includes(term) ||
        tr.items?.some(i => i.name?.toLowerCase().includes(term))
      );
    }
    return result.sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [transfers, dateRange, selectedStore, statusFilter, search]);

  const totalValue = filtered.reduce((sum, tr) => {
    return sum + (tr.items || []).reduce((s, item) => {
      const { unitCost } = resolveTransferItemPricing(item, tr.fromStoreId);
      return s + (Number(item.quantity || 0) * unitCost);
    }, 0);
  }, 0);

  const totalSellingValueAll = filtered.reduce((sum, tr) => {
    return sum + (tr.items || []).reduce((s, item) => {
      const { unitPrice } = resolveTransferItemPricing(item, tr.fromStoreId);
      return s + (Number(item.quantity || 0) * unitPrice);
    }, 0);
  }, 0);

  return (
    <div className="space-y-5">
      {/* Filters */}
      <div className="glass-panel rounded-xl p-4 flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-[200px]">
          <SearchOutlined style={{ fontSize: 16 }} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            className="w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-primary/50"
            placeholder={t('s.reference_expediteur_article')}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        <ConfigProvider locale={frFR}>
          <RangePicker
            className="h-10 rounded-xl"
            value={dateRange}
            onChange={setDateRange}
            format="DD/MM/YYYY"
            placeholder={['Début', 'Fin']}
          />
        </ConfigProvider>
        <Select
          value={selectedStore}
          onChange={setSelectedStore}
          className="h-10 min-w-[160px]"
          options={[
            { value: 'all', label: t('s.tous_les_magasins') },
            ...stores.map(s => ({ value: s.id.toString(), label: s.name }))
          ]}
        />
        <Select
          value={statusFilter}
          onChange={setStatusFilter}
          className="h-10 min-w-[140px]"
          options={[
            { value: 'all', label: t('s.tous_statuts') },
            { value: 'in_transit', label: 'En Transit' },
            { value: 'completed', label: t('s.recus') },
          ]}
        />
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-4">
        <div className="p-4 bg-primary/5 border border-primary/20 rounded-xl">
          <div className="text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest mb-1">{t('s.total_transferts')}</div>
          <div className="text-lg font-bold text-primary">{filtered.length}</div>
        </div>
        <div className="p-4 bg-purple-500/5 border border-purple-500/20 rounded-xl">
          <div className="text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest mb-1">{t('s.valeur_totale_pa')}</div>
          <div className="text-lg font-bold text-purple-500">{formatPrice(totalValue)}</div>
        </div>
      </div>

      {/* Table */}
      <div className="glass-panel rounded-xl p-4 overflow-hidden shadow-sm">
        <div className="px-6 py-4 border-b border-black/5 dark:border-white/5 bg-black/[0.01] dark:bg-white/[0.01]">
          <h3 className="text-base font-black text-text-heading">{t('s.transferts_inter_magasins')}</h3>
          <p className="text-[0.65rem] text-text-muted font-bold uppercase tracking-widest mt-0.5">{t('s.mouvements_de_marchandise_entre_points_de_ve')}</p>
        </div>

        {filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16 opacity-30">
            <SwapOutlined style={{ fontSize: 48 }} />
            <span className="text-sm font-bold italic">{t('s.aucun_transfert_trouve')}</span>
          </div>
        ) : (
          <div className="divide-y divide-black/5 dark:divide-white/5">
            {filtered.map(transfer => {
              const itemsValue = (transfer.items || []).reduce((sum, item) => {
                const { unitCost } = resolveTransferItemPricing(item, transfer.fromStoreId);
                return sum + (Number(item.quantity || 0) * unitCost);
              }, 0);
              const itemsSellingValue = (transfer.items || []).reduce((sum, item) => {
                const { unitPrice } = resolveTransferItemPricing(item, transfer.fromStoreId);
                return sum + (Number(item.quantity || 0) * unitPrice);
              }, 0);
              const fromStore = stores.find(s => String(s.id) === String(transfer.fromStoreId));
              const toStore = stores.find(s => String(s.id) === String(transfer.toStoreId));
              const completed = isCompletedTransfer(transfer);

              return (
                <div key={transfer.id} className="group">
                  <button
                    className="w-full px-6 py-5 flex items-center gap-4 hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors text-left"
                    onClick={() => setExpandedId(expandedId === transfer.id ? null : transfer.id)}
                  >
                    <div className="w-10 h-10 rounded-xl bg-purple-500/10 flex items-center justify-center flex-shrink-0">
                      <SwapOutlined style={{ fontSize: 18 }} className="text-purple-500" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-black text-text-heading">{transfer.reference}</span>
                        <Tag color={completed ? 'green' : 'orange'} className="text-[0.65rem] font-semibold uppercase tracking-wider">
                          {completed ? 'Réceptionné' : 'En Transit'}
                        </Tag>
                      </div>
                      <div className="flex items-center gap-3 mt-1 text-[0.72rem] text-text-muted flex-wrap">
                        <span className="font-bold text-text-primary">{fromStore?.name || '?'}</span>
                        <SwapOutlined style={{ fontSize: 10 }} className="text-primary" />
                        <span className="font-bold text-text-primary">{toStore?.name || '?'}</span>
                        <span className="flex items-center gap-1"><UserOutlined style={{ fontSize: 11 }} /> {transfer.initiatedBy}</span>
                        <span className="flex items-center gap-1"><CalendarOutlined style={{ fontSize: 11 }} /> {new Date(transfer.date).toLocaleDateString('fr-FR', { dateStyle: 'short' })}</span>
                        <span className="flex items-center gap-1"><InboxOutlined style={{ fontSize: 11 }} /> {transfer.items?.length} article(s)</span>
                      </div>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <div className="font-black text-text-heading text-base">{formatPrice(itemsValue)}</div>
                      <div className="text-[0.65rem] text-text-muted mt-0.5">{t('s.valeur_pa')}</div>
                    </div>
                    <div className="text-text-muted ml-2">
                      {expandedId === transfer.id ? <UpOutlined style={{ fontSize: 16 }} /> : <DownOutlined style={{ fontSize: 16 }} />}
                    </div>
                  </button>

                  {expandedId === transfer.id && (
                    <div className="px-6 pb-5 bg-black/[0.015] dark:bg-white/[0.015]">
                      {transfer.notes && (
                        <div className="mb-3 p-3 bg-amber-500/5 border border-amber-500/20 rounded-xl text-[0.8rem] text-amber-700 dark:text-amber-400">
                          <strong>{t('s.note')}</strong> {transfer.notes}
                        </div>
                      )}
                      <div className="border border-black/5 dark:border-white/5 rounded-xl overflow-hidden">
                        <table className="w-full text-sm">
                          <thead className="bg-black/5 dark:bg-white/5">
                            <tr>
                              <th className="px-4 py-3 text-left text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest">{t('s.article')}</th>
                              <th className="px-4 py-3 text-center text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest">{t('s.qte')}</th>
                              <th className="px-4 py-3 text-right text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest">{t('s.prix_d_achat_unit')}</th>
                              <th className="px-4 py-3 text-right text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest">{t('s.valeur_totale')} (PA)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-black/5 dark:divide-white/5">
                            {transfer.items?.map((item, idx) => {
                              const { unitCost } = resolveTransferItemPricing(item, transfer.fromStoreId);
                              return (
                                <tr key={idx} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
                                  <td className="px-4 py-3 font-bold text-text-heading">{item.name}</td>
                                  <td className="px-4 py-3 text-center font-black text-primary">{item.quantity}</td>
                                  <td className="px-4 py-3 text-right font-bold text-text-primary">{formatPrice(unitCost)}</td>
                                  <td className="px-4 py-3 text-right font-black text-text-heading">{formatPrice(Number(item.quantity || 0) * unitCost)}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                          <tfoot className="bg-purple-500/5">
                            <tr>
                              <td colSpan="3" className="px-4 py-3 text-right text-[0.7rem] font-semibold text-text-muted uppercase tracking-widest">{t('s.valeur_totale_pa_2')}</td>
                              <td className="px-4 py-3 text-right font-black text-purple-500 text-base">{formatPrice(itemsValue)}</td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                      {transfer.receivedBy && (
                        <div className="mt-3 text-[0.72rem] text-text-muted font-bold">
                          Reçu par : <span className="text-text-primary">{transfer.receivedBy}</span>
                          {transfer.receivedDate && ` — ${new Date(transfer.receivedDate).toLocaleDateString('fr-FR', { dateStyle: 'short' })}`}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

// ─── MAIN PANEL ───────────────────────────────────────────────────────────────
const StockMovementsPanel = () => {
  const t = useT();
  const [tab, setTab] = useState('entries');

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Tab switcher */}
      <div className="flex gap-1 p-1.5 bg-black/5 dark:bg-white/5 rounded-2xl w-fit border border-black/5 dark:border-white/5">
        <button
          onClick={() => setTab('entries')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold uppercase tracking-widest transition-all ${tab === 'entries' ? 'bg-primary text-white shadow-lg shadow-primary/20' : 'text-text-muted hover:text-text-primary'}`}
        >
          <CarOutlined style={{ fontSize: 16 }} /> {t('s.entrees_de_stock')}
        </button>
        <button
          onClick={() => setTab('transfers')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold uppercase tracking-widest transition-all ${tab === 'transfers' ? 'bg-primary text-white shadow-lg shadow-primary/20' : 'text-text-muted hover:text-text-primary'}`}
        >
          <SwapOutlined style={{ fontSize: 16 }} /> {t('s.transferts_inter_magasins')}
        </button>
      </div>

      {tab === 'entries' && <StockEntriesTab />}
      {tab === 'transfers' && <TransfersTab />}
    </div>
  );
};

export default StockMovementsPanel;
