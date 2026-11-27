import { useT } from '../../i18n/I18nContext';
import React, { useState, useMemo } from 'react';
import Pagination from '../common/Pagination';
import { usePagination } from '../../hooks';
import { formatPrice } from '../../context/StoreContext';
import { useSales, useStores, useUsers } from '../../hooks';
import { useAuth } from '../../context/AuthContext';
import {
  FileTextOutlined,
  InboxOutlined,
  PrinterOutlined,
  SearchOutlined,
  ShopOutlined,
  SwapOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { Button, Select, DatePicker, ConfigProvider, Tag } from 'antd';
import frFR from 'antd/locale/fr_FR';
import dayjs from 'dayjs';
import 'dayjs/locale/fr';

dayjs.locale('fr');

const { RangePicker } = DatePicker;

const ReleaseNotes = ({ storeIdFilter, cashierFilter, cashierOnly }) => {
  const t = useT();
  const { currentUser } = useAuth();
  const { allSales = [] } = useSales();
  const { stores = [] } = useStores();
  const { users = [] } = useUsers();
  const [dateRange, setDateRange] = useState([dayjs().startOf('day'), dayjs().endOf('day')]);
  const [selectedStore, setSelectedStore] = useState('all');
  const [selectedCashier, setSelectedCashier] = useState('all');
  const [releaseType, setReleaseType] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');

  const storeNameById = useMemo(() => {
    const map = new Map();
    stores.forEach(s => map.set(String(s.id), s.name));
    return map;
  }, [stores]);

  const releaseNotes = useMemo(() => {
    if (!Array.isArray(allSales)) return [];

    const notes = [];

    allSales.forEach(sale => {
      if (sale.status === 'cancelled' || sale.type === 'return') return;

      // Ne prendre en compte que les factures avec des articles livrés ou partiellement livrés
      const deliveredItems = sale.items?.filter(
        item => item.isDelivered || (Number(item.quantityDelivered) || 0) > 0
      ) || [];
      if (deliveredItems.length === 0) return;

      // Magasin assigné au caissier (ou magasin de la vente par défaut)
      const cashierUser = users.find(u => u.name === sale.cashier);
      const trueSaleStoreId = cashierUser?.storeId || sale.storeId;

      // Grouper les articles livrés par magasin d'origine (item.storeId)
      const itemsByStore = {};
      deliveredItems.forEach(item => {
        const sId = item.storeId || trueSaleStoreId;
        if (!itemsByStore[sId]) itemsByStore[sId] = [];
        itemsByStore[sId].push(item);
      });

      // Créer un bon de sortie distinct pour chaque magasin
      Object.keys(itemsByStore).forEach(storeIdKey => {
        const storeItems = itemsByStore[storeIdKey];
        if (!storeItems || storeItems.length === 0) return;

        let deliveredTotal = 0;
        let billedTotal = 0;
        let deliveredQtyTotal = 0;

        const enrichedItems = storeItems.map(item => {
          const qtyOrdered = Number(item.quantity || 0);
          const qtyDelivered = item.isDelivered ? qtyOrdered : Number(item.quantityDelivered || 0);
          const unitPrice = Number(item.price || 0);
          const lineDeliveredTotal = Math.round(qtyDelivered * unitPrice * 100) / 100;
          const lineBilledTotal = Math.round(qtyOrdered * unitPrice * 100) / 100;

          deliveredTotal += lineDeliveredTotal;
          billedTotal += lineBilledTotal;
          deliveredQtyTotal += qtyDelivered;

          return {
            ...item,
            qtyOrdered,
            qtyDelivered,
            unitPrice,
            lineDeliveredTotal,
            lineBilledTotal,
          };
        });

        deliveredTotal = Math.round(deliveredTotal * 100) / 100;
        billedTotal = Math.round(billedTotal * 100) / 100;

        const type = String(storeIdKey) === String(trueSaleStoreId) ? 'local' : 'inter_store';

        // Statut de livraison spécifique à ce bon de sortie
        const isNoteFullyDelivered = enrichedItems.every(it => it.isDelivered || it.qtyDelivered >= it.qtyOrdered);
        const noteDeliveryStatus = isNoteFullyDelivered ? 'delivered' : 'partially_delivered';

        notes.push({
          ...sale,
          id: `${sale.id}-${storeIdKey}`,
          originalSaleId: sale.id,
          storeId: trueSaleStoreId,
          releaseStoreId: storeIdKey,
          releaseType: type,
          items: enrichedItems,
          total: deliveredTotal,
          deliveredTotal,
          billedTotal,
          deliveredQtyTotal,
          noteDeliveryStatus,
        });
      });
    });

    return notes;
  }, [allSales, users]);

  const filteredNotes = useMemo(() => {
    let result = [...releaseNotes];

    // Storekeeper Filter
    if (storeIdFilter) {
      result = result.filter(n => String(n.releaseStoreId) === String(storeIdFilter));
    }

    // Cashier Filter
    if (cashierOnly || cashierFilter) {
      const targetCashier = cashierFilter || currentUser?.name;
      if (targetCashier) {
        result = result.filter(n => n.cashier === targetCashier);
      }
    }

    // Filter by Date Range
    if (dateRange && dateRange[0] && dateRange[1]) {
      const start = dateRange[0].startOf('day').toDate();
      const end = dateRange[1].endOf('day').toDate();
      result = result.filter(n => {
        const d = new Date(n.deliveryDate || n.updatedAt || n.date);
        const fallbackDate = new Date(n.date);
        return (d >= start && d <= end) || (fallbackDate >= start && fallbackDate <= end);
      });
    }

    // Filter by Type
    if (releaseType !== 'all') {
      result = result.filter(n => n.releaseType === releaseType);
    }

    // Filter by Store (using releaseStoreId instead of sale.storeId)
    if (selectedStore !== 'all') {
      result = result.filter(n => String(n.releaseStoreId) === String(selectedStore));
    }

    // Filter by Cashier
    if (selectedCashier !== 'all') {
      result = result.filter(n => n.cashier === selectedCashier);
    }

    // Search filter
    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      result = result.filter(n =>
        (n.invoiceNumber?.toLowerCase().includes(term) || '') ||
        (n.cashier?.toLowerCase().includes(term) || '') ||
        n.items?.some(item => item.name?.toLowerCase().includes(term))
      );
    }

    return result.sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [releaseNotes, dateRange, releaseType, selectedStore, selectedCashier, searchTerm, storeIdFilter, cashierFilter, cashierOnly, currentUser]);

  // Synthèse des montants de marchandise sortie sur la période / date sélectionnée
  const summaryStats = useMemo(() => {
    let totalReleasedAmount = 0;
    let totalQtyReleased = 0;
    let localAmount = 0;
    let localCount = 0;
    let interStoreAmount = 0;
    let interStoreCount = 0;

    filteredNotes.forEach(n => {
      const amt = Number(n.deliveredTotal ?? n.total ?? 0);
      totalReleasedAmount += amt;
      totalQtyReleased += Number(n.deliveredQtyTotal || 0);
      if (n.releaseType === 'inter_store') {
        interStoreAmount += amt;
        interStoreCount += 1;
      } else {
        localAmount += amt;
        localCount += 1;
      }
    });

    return {
      totalReleasedAmount: Math.round(totalReleasedAmount * 100) / 100,
      totalQtyReleased,
      localAmount: Math.round(localAmount * 100) / 100,
      localCount,
      interStoreAmount: Math.round(interStoreAmount * 100) / 100,
      interStoreCount,
    };
  }, [filteredNotes]);

  // Détail des marchandises facturées et déjà livrées qu'une caisse a réalisées
  // dans un magasin dont elle n'est pas assignée
  const crossStoreBreakdown = useMemo(() => {
    const byPair = new Map();
    const byExternalStore = new Map();

    filteredNotes
      .filter(n => n.releaseType === 'inter_store')
      .forEach(n => {
        const cashierName = n.cashier || 'Inconnu';
        const cashierStoreId = String(n.storeId || '');
        const releaseStoreId = String(n.releaseStoreId || '');
        const cashierStoreName = storeNameById.get(cashierStoreId) || 'Magasin caisse';
        const releaseStoreName = storeNameById.get(releaseStoreId) || 'Boutique';
        const pairKey = `${cashierName}:::${cashierStoreId}:::${releaseStoreId}`;

        const amt = Number(n.deliveredTotal ?? n.total ?? 0);
        const qty = Number(n.deliveredQtyTotal || 0);

        const existing = byPair.get(pairKey) || {
          key: pairKey,
          cashier: cashierName,
          cashierStoreId,
          cashierStoreName,
          releaseStoreId,
          releaseStoreName,
          notesCount: 0,
          qtyDelivered: 0,
          totalDeliveredAmount: 0,
        };
        existing.notesCount += 1;
        existing.qtyDelivered += qty;
        existing.totalDeliveredAmount = Math.round((existing.totalDeliveredAmount + amt) * 100) / 100;
        byPair.set(pairKey, existing);

        const storeAgg = byExternalStore.get(releaseStoreId) || {
          storeId: releaseStoreId,
          storeName: releaseStoreName,
          notesCount: 0,
          totalAmount: 0,
        };
        storeAgg.notesCount += 1;
        storeAgg.totalAmount = Math.round((storeAgg.totalAmount + amt) * 100) / 100;
        byExternalStore.set(releaseStoreId, storeAgg);
      });

    return {
      rows: Array.from(byPair.values()).sort((a, b) => b.totalDeliveredAmount - a.totalDeliveredAmount),
      byStore: Array.from(byExternalStore.values()).sort((a, b) => b.totalAmount - a.totalAmount),
    };
  }, [filteredNotes, storeNameById]);

  const handleExportPDF = () => {
    window.print();
  };

  // Pagination : le tableau n'affiche que 20 lignes à la fois.
  const { page, setPage, pageCount, total, pageSize, pageItems } = usePagination(filteredNotes);

  const datePeriodLabel = (dateRange && dateRange[0] && dateRange[1])
    ? `${dateRange[0].format('DD/MM/YYYY')} → ${dateRange[1].format('DD/MM/YYYY')}`
    : 'Toutes les dates';

  return (
    <ConfigProvider locale={frFR}>
      <div className="space-y-6 animate-fade-in pb-10">
        {/* Filters Bar */}
        <div className="glass-panel rounded-xl p-4 flex flex-wrap items-center gap-4 no-print">
          <div className="flex-1 min-w-[230px]">
            <div className="relative group">
              <SearchOutlined style={{ fontSize: 18 }} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted group-focus-within:text-primary transition-colors" />
              <input
                className="w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-2xl pl-12 pr-6 py-3 text-sm text-text-heading focus:outline-none focus:border-primary/50 font-bold"
                placeholder={t('s.rechercher_une_facture_ou_un_article')}
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <RangePicker
              className="custom-search"
              value={dateRange}
              onChange={setDateRange}
              allowClear
              placeholder={['Début', 'Fin']}
              format="DD/MM/YYYY"
              presets={[
                { label: "Aujourd'hui", value: [dayjs().startOf('day'), dayjs().endOf('day')] },
                { label: t('s.cette_semaine'), value: [dayjs().startOf('week'), dayjs().endOf('week')] },
                { label: t('s.ce_mois'), value: [dayjs().startOf('month'), dayjs().endOf('month')] },
              ]}
            />

            <Select
              value={releaseType}
              onChange={setReleaseType}
              className="custom-select min-w-[160px]"
              options={[
                { value: 'all', label: t('s.toutes_les_sorties') },
                { value: 'local', label: 'Sorties Locales' },
                { value: 'inter_store', label: 'Sorties Inter-Magasins' },
              ]}
            />

            {!storeIdFilter && (
              <Select
                value={selectedStore}
                onChange={setSelectedStore}
                className="custom-select min-w-[160px]"
                options={[
                  { value: 'all', label: t('s.tous_les_magasins') },
                  ...stores.map(s => ({ value: String(s.id), label: s.name })),
                ]}
              />
            )}
            {!cashierOnly && !cashierFilter && (
              <Select
                value={selectedCashier}
                onChange={setSelectedCashier}
                className="custom-select min-w-[160px]"
                options={[
                  { value: 'all', label: t('s.tous_les_caissiers') },
                  ...users.filter(u => u.role === 'cashier').map(u => ({ value: u.name, label: u.name })),
                ]}
              />
            )}
            <Button type="primary" icon={<PrinterOutlined style={{ fontSize: 16 }} />} onClick={handleExportPDF}>
              {t('s.imprimer_pdf')}
            </Button>
          </div>
        </div>

        <div id="release-notes-print-area" className="space-y-5">
          {/* Cartes de synthèse : Montant total sorti sur la période sélectionnée */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="glass-panel rounded-xl p-4 border-primary/25 bg-primary/[0.04]">
              <div className="text-[0.65rem] font-bold uppercase tracking-wider text-text-muted">
                Montant Total Marchandise Sortie ({datePeriodLabel})
              </div>
              <div className="text-2xl font-black text-primary mt-1">
                {formatPrice(summaryStats.totalReleasedAmount)}
              </div>
              <div className="text-[0.68rem] font-semibold text-text-muted mt-1">
                {filteredNotes.length} bon(s) · {summaryStats.totalQtyReleased} article(s) livré(s)
              </div>
            </div>

            <div className="glass-panel rounded-xl p-4 border-emerald-500/20">
              <div className="text-[0.65rem] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                Sorties Locales (Magasin assigné)
              </div>
              <div className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
                {formatPrice(summaryStats.localAmount)}
              </div>
              <div className="text-[0.68rem] font-semibold text-text-muted mt-1">
                {summaryStats.localCount} bon(s) de sortie locale
              </div>
            </div>

            <div className="glass-panel rounded-xl p-4 border-orange-500/25 bg-orange-500/[0.04]">
              <div className="text-[0.65rem] font-bold uppercase tracking-wider text-orange-600 dark:text-orange-400">
                Facturations Caisses Hors Magasin Assigné
              </div>
              <div className="text-xl font-black text-orange-500 mt-1">
                {formatPrice(summaryStats.interStoreAmount)}
              </div>
              <div className="text-[0.68rem] font-semibold text-text-muted mt-1">
                {summaryStats.interStoreCount} bon(s) inter-boutiques livré(s)
              </div>
            </div>
          </div>

          {/* Détail des ventes déjà livrées qu'une caisse a facturées à un magasin dont elle n'est pas assignée */}
          <div className="glass-panel rounded-xl p-4 border-orange-500/20">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <SwapOutlined className="text-orange-500" />
                <div>
                  <h4 className="text-sm font-black text-text-heading tracking-tight">
                    Détail par Boutique : Marchandises Facturées & Livrées Hors Magasin Assigné
                  </h4>
                  <p className="text-[0.68rem] text-text-muted font-medium">
                    Répartition des sorties effectuées par une caisse pour une autre boutique sur la période sélectionnée
                  </p>
                </div>
              </div>
              {crossStoreBreakdown.byStore.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {crossStoreBreakdown.byStore.map(bs => (
                    <Tag key={bs.storeId} color="orange" className="m-0 font-bold text-xs px-2.5 py-0.5">
                      <ShopOutlined className="mr-1" />
                      {bs.storeName} : {formatPrice(bs.totalAmount)} ({bs.notesCount})
                    </Tag>
                  ))}
                </div>
              )}
            </div>

            {crossStoreBreakdown.rows.length === 0 ? (
              <div className="text-xs text-text-muted italic py-3 px-2 bg-black/[0.02] dark:bg-white/[0.02] rounded-lg">
                Aucune marchandise facturée et livrée hors magasin assigné sur la période sélectionnée.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-black/10 dark:border-white/10">
                <table className="w-full min-w-[640px] text-left text-xs">
                  <thead className="bg-orange-500/10 text-[0.65rem] font-bold uppercase tracking-wider text-text-muted">
                    <tr>
                      <th className="px-4 py-2.5">Caisse / Caissier</th>
                      <th className="px-4 py-2.5">Boutique assignée à la caisse</th>
                      <th className="px-4 py-2.5">Boutique de sortie (non assignée)</th>
                      <th className="px-4 py-2.5 text-center">Bons / Qté livrée</th>
                      <th className="px-4 py-2.5 text-right">Montant Facturé & Livré</th>
                      <th className="px-4 py-2.5 text-right no-print">Filtrer</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/5 dark:divide-white/5">
                    {crossStoreBreakdown.rows.map(row => (
                      <tr key={row.key} className="hover:bg-orange-500/[0.04]">
                        <td className="px-4 py-2.5 font-bold text-text-heading">{row.cashier}</td>
                        <td className="px-4 py-2.5 text-text-secondary font-medium">{row.cashierStoreName}</td>
                        <td className="px-4 py-2.5 font-bold text-orange-600 dark:text-orange-400">
                          <ShopOutlined className="mr-1" />
                          {row.releaseStoreName}
                        </td>
                        <td className="px-4 py-2.5 text-center font-semibold text-text-heading">
                          {row.notesCount} bon(s) · {row.qtyDelivered} art.
                        </td>
                        <td className="px-4 py-2.5 text-right font-black text-orange-500">
                          {formatPrice(row.totalDeliveredAmount)}
                        </td>
                        <td className="px-4 py-2.5 text-right no-print">
                          <Button
                            size="small"
                            onClick={() => {
                              setReleaseType('inter_store');
                              if (!storeIdFilter) setSelectedStore(row.releaseStoreId);
                              if (!cashierOnly && !cashierFilter) setSelectedCashier(row.cashier);
                            }}
                          >
                            Voir bons
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Results Table */}
          <div className="glass-panel rounded-xl p-4 overflow-hidden shadow-sm">
            <div className="px-6 py-4 border-b border-black/5 dark:border-white/5 bg-black/[0.01] dark:bg-white/[0.01] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-black text-text-heading tracking-tight">{t('s.bons_de_sortie_marchandises')}</h3>
                <p className="text-[0.7rem] text-text-muted font-bold uppercase tracking-widest mt-0.5">{t('s.articles_factures_et_confirmes_comme_livres_')}</p>
              </div>
              <div className="text-right">
                <span className="text-[0.65rem] font-bold uppercase tracking-wider text-text-muted block">Total période</span>
                <span className="text-base font-black text-primary">{formatPrice(summaryStats.totalReleasedAmount)}</span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-black/[0.02] dark:bg-white/[0.02]">
                    <th className="px-6 py-4 text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest">{t('s.dates_facture')}</th>
                    <th className="px-6 py-4 text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest">CAISSIER / MAGASIN</th>
                    <th className="px-6 py-4 text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest">DÉTAILS DES ARTICLES LIVRÉS (PU & TOTAL)</th>
                    <th className="px-6 py-4 text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest text-right">PRIX TOTAL DU BON</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5 dark:divide-white/5">
                  {pageItems.map(note => (
                    <tr key={note.id} className="hover:bg-black/[0.01] dark:hover:bg-white/[0.01] transition-colors group">
                      <td className="px-6 py-5 align-top whitespace-nowrap">
                        <div className="text-sm font-semibold text-text-heading tracking-tight mb-1.5">{note.invoiceNumber || 'N/A'}</div>
                        <div className="space-y-1">
                          <div className="text-[0.65rem] font-bold text-text-secondary">
                            Facturé le : <span className="text-text-muted opacity-80">{note.date ? new Date(note.date).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : 'Date inconnue'}</span>
                          </div>
                          <div className="text-[0.65rem] font-bold text-text-secondary">
                            Livré le : <span className="text-emerald-600 dark:text-emerald-400 font-bold">{(note.deliveryDate || note.updatedAt) ? new Date(note.deliveryDate || note.updatedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : (note.date ? new Date(note.date).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : 'Inconnue')}</span>
                          </div>
                          <div className="text-[0.65rem] font-bold text-text-secondary">
                            Statut : <span className={note.noteDeliveryStatus === 'delivered' ? 'text-emerald-600 dark:text-emerald-500 font-black uppercase tracking-wider' : 'text-orange-500 font-black uppercase tracking-wider'}>
                              {note.noteDeliveryStatus === 'delivered' ? 'Livré ✓' : 'Partiel 🟡'}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-5 align-top">
                        <div className="flex items-center gap-2 mb-2">
                          <UserOutlined style={{ fontSize: 12 }} className="text-primary" />
                          <span className="text-sm font-bold text-text-heading">{note.cashier}</span>
                        </div>
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[0.55rem] font-semibold uppercase tracking-widest text-text-muted">{t('s.caisse_2')}</span>
                            <span className="text-[0.65rem] font-bold text-text-secondary">{storeNameById.get(String(note.storeId)) || 'Magasin'}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[0.55rem] font-semibold uppercase tracking-widest text-text-muted">MAGASIN</span>
                            <span className={`text-[0.65rem] font-semibold uppercase tracking-wider ${note.releaseType === 'inter_store' ? 'text-orange-500' : 'text-primary'}`}>
                              {storeNameById.get(String(note.releaseStoreId)) || 'Magasin'}
                            </span>
                          </div>
                          {note.releaseType === 'inter_store' && (
                            <Tag color="orange" className="w-fit m-0 mt-1 text-[0.6rem] font-bold">
                              Hors magasin assigné
                            </Tag>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-5">
                        <div className="space-y-1.5">
                          {note.items.map((item, idx) => {
                            const isFullyDelivered = item.qtyDelivered >= item.qtyOrdered;
                            return (
                              <div key={idx} className="flex flex-wrap items-center justify-between gap-2 bg-black/5 dark:bg-white/5 px-3 py-2 rounded-lg">
                                <div className="flex items-center gap-2 min-w-[160px] flex-1">
                                  <InboxOutlined style={{ fontSize: 12 }} className="text-text-muted shrink-0" />
                                  <span className="text-[0.75rem] font-semibold text-text-heading">{item.name}</span>
                                </div>

                                <div className="flex items-center gap-3 flex-wrap justify-end">
                                  <span className={`text-[0.65rem] font-semibold px-2 py-0.5 rounded-md whitespace-nowrap ${
                                    isFullyDelivered
                                      ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                                      : 'bg-orange-500/20 text-orange-600 dark:text-orange-400'
                                  }`}>
                                    {item.qtyDelivered} / {item.qtyOrdered} Livré
                                  </span>
                                  <span className="text-[0.7rem] font-semibold text-text-muted whitespace-nowrap">
                                    PU : <strong className="text-text-heading">{formatPrice(item.unitPrice)}</strong>
                                  </span>
                                  <span className="text-[0.75rem] font-black text-primary whitespace-nowrap">
                                    Total : {formatPrice(item.lineDeliveredTotal)}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                          <div className="flex justify-end pt-1 text-xs font-black text-text-heading">
                            Total du bon : <span className="text-primary ml-1.5">{formatPrice(note.deliveredTotal)}</span>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-5 text-right align-top whitespace-nowrap">
                        <div className="text-base font-black text-text-heading">{formatPrice(note.deliveredTotal)}</div>
                        {note.billedTotal > note.deliveredTotal && (
                          <div className="text-[0.62rem] font-semibold text-orange-500 mt-0.5">
                            Facturé : {formatPrice(note.billedTotal)}
                          </div>
                        )}
                        <div className="text-[0.6rem] font-bold text-text-muted uppercase tracking-widest opacity-60 mt-1">
                          {note.paymentMethod}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filteredNotes.length === 0 && (
                    <tr>
                      <td colSpan="4" className="px-8 py-12 text-center">
                        <div className="flex flex-col items-center gap-3 opacity-30">
                          <FileTextOutlined style={{ fontSize: 48 }} />
                          <span className="text-sm font-bold italic">{t('s.aucun_bon_de_sortie_livre_trouve_pour_ces_cr')}</span>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
                {filteredNotes.length > 0 && (
                  <tfoot className="bg-primary/5 border-t-2 border-primary/20">
                    <tr>
                      <td colSpan="3" className="px-6 py-3.5 text-right text-xs font-bold uppercase tracking-wider text-text-muted">
                        Montant Total des Marchandises Sorties ({filteredNotes.length} bon(s)) :
                      </td>
                      <td className="px-6 py-3.5 text-right text-lg font-black text-primary whitespace-nowrap">
                        {formatPrice(summaryStats.totalReleasedAmount)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
              <Pagination page={page} pageCount={pageCount} total={total} pageSize={pageSize} onChange={setPage} label="bons" />
            </div>
          </div>
        </div>

        <style dangerouslySetInnerHTML={{ __html: `
          @media print {
            @page { margin: 10mm; size: auto; }
            body * { visibility: hidden !important; }
            #release-notes-print-area, #release-notes-print-area * {
              visibility: visible !important;
            }
            #release-notes-print-area,
            #release-notes-print-area .text-text-heading,
            #release-notes-print-area .text-text-primary,
            #release-notes-print-area .text-text-secondary,
            #release-notes-print-area div,
            #release-notes-print-area span,
            #release-notes-print-area table,
            #release-notes-print-area th,
            #release-notes-print-area td {
              color: black !important;
              background-color: transparent !important;
            }
            #release-notes-print-area {
              position: absolute;
              left: 0;
              top: 0;
              width: 100% !important;
              background-color: white !important;
              border: none !important;
              box-shadow: none !important;
              padding: 0 !important;
              margin: 0 !important;
            }
            th { border-bottom: 2px solid #333 !important; padding: 10px 8px !important; background: #f0f0f0 !important; -webkit-print-color-adjust: exact; }
            td { border-bottom: 1px solid #ddd !important; padding: 10px 8px !important; }
            .no-print { display: none !important; }
          }
        `}} />
      </div>
    </ConfigProvider>
  );
};

export default ReleaseNotes;
