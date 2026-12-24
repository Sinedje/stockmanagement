import { useT } from '../../i18n/I18nContext';
import { Table } from '../ui';
import Modal from '../common/Modal';
import React, { useState, useMemo } from 'react';
import { useSales, useStores, useSettings, useProducts, useUsers } from '../../hooks';
import StockShortageModal from './StockShortageModal';
import PreordersModal from './PreordersModal';
import RepatriateModal from '../common/RepatriateModal';
import { computeShortages } from '../../utils/shortageResolutions';
import { getPendingPreorders, isPreorderItem } from '../../utils/preorderRules';
import {
  getBillingStoreId,
  getRepatriatableItems,
  getRepatriatedWaitingDays,
  isRepatriatedOverdue,
  isRepatriatedWaitingClient,
  PICKUP_ALERT_DAYS,
} from '../../utils/repatriationRules';
import { getSaleReturnedQuantitiesMap, getItemDeliveryMetrics } from '../../utils/businessRules';
import {
  CarOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  ExclamationCircleOutlined,
  HistoryOutlined,
  InboxOutlined,
  PlusCircleOutlined,
  PrinterOutlined,
  SearchOutlined,
  ShopOutlined,
  SwapOutlined,
  UnlockOutlined,
  UserOutlined,
  WarningOutlined,
  CheckOutlined,
  ClearOutlined
} from '@ant-design/icons';
import { Tag, Tooltip, Button, InputNumber, Segmented, Select, message } from 'antd';
import LegacyUndeliveredModal from './LegacyUndeliveredModal';

export const getEffectiveDeliveryStatus = (sale) => {
  if (!sale) return 'pending';
  const items = sale.items || [];
  if (items.length > 0) {
    const allDelivered = items.every(i => i.isDelivered || (i.quantityDelivered ?? 0) >= i.quantity);
    if (allDelivered) return 'delivered';
    const anyDelivered = items.some(i => (i.quantityDelivered ?? 0) > 0 || i.isDelivered);
    if (anyDelivered) return 'partially_delivered';
    return 'pending';
  }
  return sale.deliveryStatus || 'pending';
};

const ManagerDeliveries = () => {
  const t = useT();
  const { allSales = [], deliverPartial, unlockDelivery } = useSales();
  const { stores = [] } = useStores();
  const { allProducts = [] } = useProducts();
  const { users = [] } = useUsers();
  const { companySettings } = useSettings();

  const [searchTerm, setSearchTerm] = useState('');
  const [storeFilter, setStoreFilter] = useState('all');
  const [statusTab, setStatusTab] = useState('pending'); // 'pending' | 'all' | 'delivered'

  // États du modal de livraison
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedSale, setSelectedSale] = useState(null);
  const [deliveryQtys, setDeliveryQtys] = useState({});
  const [submitting, setSubmitting] = useState(false);

  // États du modal d'historique
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historySale, setHistorySale] = useState(null);
  const [legacyModalOpen, setLegacyModalOpen] = useState(false);
  const [shortageModalOpen, setShortageModalOpen] = useState(false);
  const [preordersModalOpen, setPreordersModalOpen] = useState(false);
  const [repatriateSale, setRepatriateSale] = useState(null);

  const handlePrint = () => {
    window.print();
  };

  const normalizedSales = useMemo(() => {
    return (allSales || [])
      .filter(s => s.type !== 'return')
      .map(s => {
        const retMap = getSaleReturnedQuantitiesMap(s, allSales);
        if (retMap.size === 0) return s;
        const adjustedItems = (s.items || []).map(it => {
          const m = getItemDeliveryMetrics(it, s, retMap);
          return {
            ...it,
            origOrderedQuantity: m.orderedQty,
            returnedQty: m.returnedQty,
            quantity: m.netTargetQty,
            quantityDelivered: m.deliveredQty,
            isDelivered: m.isDone,
          };
        });
        return { ...s, items: adjustedItems };
      })
      .filter(s => (s.items || []).some(i => i.quantity > 0 || (i.quantityDelivered ?? 0) > 0));
  }, [allSales]);

  // Ruptures : lignes non livrées dont le stock physique est insuffisant
  const shortages = useMemo(() => computeShortages(normalizedSales, allProducts), [normalizedSales, allProducts]);
  const shortageKeys = useMemo(() => new Set(shortages.map(s => s.key)), [shortages]);
  const pendingPreorders = useMemo(() => getPendingPreorders(normalizedSales), [normalizedSales]);

  // Colis déjà rapatriés en boutique et en attente de retrait par le client (+ alerte 7 jours)
  const inBoutiqueSales = useMemo(
    () =>
      normalizedSales.filter(
        (s) => s.status !== 'cancelled' && (s.items || []).some((it) => isRepatriatedWaitingClient(it))
      ),
    [normalizedSales]
  );
  const overdueBoutiqueSales = useMemo(
    () =>
      inBoutiqueSales.filter((s) =>
        (s.items || []).some((it) => isRepatriatedOverdue(it, s))
      ),
    [inBoutiqueSales]
  );

  // Filtrage des ventes
  const filteredSales = useMemo(() => {
    return normalizedSales.filter(sale => {
      if (sale.status === 'cancelled') return false;

      // Recherche texte
      const q = searchTerm.trim().toLowerCase();
      const matchSearch = !q
        || (sale.invoiceNumber || '').toLowerCase().includes(q)
        || (sale.cashier || '').toLowerCase().includes(q)
        || (sale.customerName || '').toLowerCase().includes(q)
        || (sale.items || []).some(i => (i.name || '').toLowerCase().includes(q));

      // Filtre magasin
      const matchStore = storeFilter === 'all'
        || String(sale.storeId) === String(storeFilter)
        || (sale.items || []).some(i => String(i.storeId) === String(storeFilter));

      // Filtre statut calculé dynamiquement
      const effStatus = getEffectiveDeliveryStatus(sale);
      const isDelivered = effStatus === 'delivered';
      const hasWaitingParcel = (sale.items || []).some((it) => isRepatriatedWaitingClient(it));
      const matchStatus = statusTab === 'all'
        || (statusTab === 'pending' && !isDelivered)
        || (statusTab === 'in_boutique' && hasWaitingParcel)
        || (statusTab === 'delivered' && isDelivered);

      return matchSearch && matchStore && matchStatus;
    });
  }, [normalizedSales, searchTerm, storeFilter, statusTab]);

  // Ventes non livrées pour l'impression
  const nonDeliveredSales = useMemo(() => {
    return normalizedSales.filter(s => s.status !== 'cancelled' && getEffectiveDeliveryStatus(s) !== 'delivered');
  }, [normalizedSales]);

  const getLineKey = (item, idx = 0) => item.id || `${item.productId || idx}-${item.storeId || ''}`;

  // Ouverture du modal de livraison
  const openDeliveryModal = (sale) => {
    setSelectedSale(sale);
    const initQtys = {};
    (sale.items || []).forEach((item, idx) => {
      const alreadyDelivered = item.quantityDelivered ?? (item.isDelivered ? item.quantity : 0);
      const remaining = Math.max(0, item.quantity - alreadyDelivered);
      if (remaining > 0) {
        initQtys[getLineKey(item, idx)] = remaining; // Pré-remplir avec le reste
      }
    });
    setDeliveryQtys(initQtys);
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setSelectedSale(null);
    setDeliveryQtys({});
  };

  // Remplir tous les articles au maximum restant
  const setAllToMax = () => {
    if (!selectedSale) return;
    const allMax = {};
    (selectedSale.items || []).forEach((item, idx) => {
      const alreadyDelivered = item.quantityDelivered ?? (item.isDelivered ? item.quantity : 0);
      const remaining = Math.max(0, item.quantity - alreadyDelivered);
      allMax[getLineKey(item, idx)] = remaining;
    });
    setDeliveryQtys(allMax);
  };

  // Réinitialiser toutes les quantités à 0
  const setAllToZero = () => {
    if (!selectedSale) return;
    const allZero = {};
    (selectedSale.items || []).forEach((item, idx) => {
      allZero[getLineKey(item, idx)] = 0;
    });
    setDeliveryQtys(allZero);
  };

  // Soumission de la livraison
  const handleSubmitDelivery = async () => {
    if (!selectedSale) return;

    // Regrouper les articles livrés par magasin d'origine
    const deliveriesByStore = {};
    let totalItemsToDeliver = 0;

    (selectedSale.items || []).forEach((item, idx) => {
      const key = getLineKey(item, idx);
      const qtyNow = Number(deliveryQtys[key]) || 0;
      if (qtyNow > 0) {
        const itemStoreId = item.storeId || selectedSale.storeId;
        if (!deliveriesByStore[itemStoreId]) {
          deliveriesByStore[itemStoreId] = [];
        }
        deliveriesByStore[itemStoreId].push({
          itemId: item.id,
          productId: item.productId || item.id,
          qtyNow,
        });
        totalItemsToDeliver += qtyNow;
      }
    });

    if (totalItemsToDeliver === 0) {
      message.warning('Veuillez saisir au moins une quantité à sortir supérieure à 0.');
      return;
    }

    setSubmitting(true);
    const hideLoading = message.loading('Enregistrement de la sortie physique en cours...', 0);

    try {
      for (const [storeId, deliveries] of Object.entries(deliveriesByStore)) {
        await deliverPartial(selectedSale.id, storeId, deliveries);
      }
      hideLoading();
      message.success(`Sortie physique validée avec succès (${totalItemsToDeliver} unité(s) sortie(s)) !`);
      closeModal();
    } catch (err) {
      hideLoading();
      message.error(`Erreur lors de la sortie physique : ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // Ouverture du modal de rythme / historique
  const openHistoryModal = (sale) => {
    setHistorySale(sale);
    setHistoryModalOpen(true);
  };

  const columns = [
    {
      key: 'invoiceNumber',
      title: t('s.facture'),
      render: (val, row) => (
        <div className="flex flex-col">
          <span className="font-black text-primary text-sm">#{val}</span>
          <span className="text-[0.68rem] text-text-muted truncate max-w-[140px]" title={row.customerName || row.cashier}>
            {row.customerName || row.cashier}
          </span>
        </div>
      ),
    },
    {
      key: 'date',
      title: t('s.date'),
      render: (val) => (
        <div className="flex flex-col">
          <span className="text-xs font-semibold text-text-heading">{new Date(val).toLocaleDateString()}</span>
          <span className="text-[0.62rem] opacity-50">{new Date(val).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
      ),
    },
    {
      key: 'storeId',
      title: t('s.magasin_vente'),
      render: (val) => {
        const storeName = stores.find(s => String(s.id) === String(val))?.name || 'Inconnu';
        return (
          <div className="flex items-center gap-1.5 whitespace-nowrap text-xs">
            <ShopOutlined style={{ fontSize: 11 }} className="text-primary" />
            <span className="font-medium text-text-secondary">{storeName}</span>
          </div>
        );
      },
    },
    {
      key: 'items',
      title: t('s.statut_par_article_magasin'),
      render: (val, row) => (
        <div className="space-y-1.5 min-w-[240px]">
          {(val || []).map((item, idx) => {
            const itemStore = stores.find(s => String(s.id) === String(item.storeId || row.storeId))?.name || 'Inconnu';
            const delivered = item.quantityDelivered ?? (item.isDelivered ? item.quantity : 0);
            const remaining = Math.max(0, item.quantity - delivered);
            const progress = item.quantity > 0 ? Math.round((delivered / item.quantity) * 100) : 0;
            const isDone = item.isDelivered || delivered >= item.quantity;

            return (
              <div key={idx} className="flex flex-col gap-1 bg-black/5 dark:bg-white/5 px-2.5 py-1.5 rounded-lg text-[0.7rem]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <InboxOutlined
                      style={{ fontSize: 11 }}
                      className={isDone ? 'text-emerald-500' : delivered > 0 ? 'text-amber-500' : 'text-primary'}
                    />
                    <span className="text-text-secondary font-medium truncate" title={item.name}>
                      {item.name}
                    </span>
                    {isPreorderItem(item) ? (
                      <Tag color="purple" className="border-none font-bold m-0 text-[0.6rem] px-1.5 py-0 leading-4">
                        ⏳ Précommande (réappro)
                      </Tag>
                    ) : (
                      <>
                        {shortageKeys.has(`${row.id}:${item.productId || item.id}`) && (
                          <Tag color="error" className="border-none font-bold m-0 text-[0.6rem] px-1.5 py-0 leading-4">RUPTURE</Tag>
                        )}
                        <span className="text-[0.6rem] text-text-muted opacity-60 italic shrink-0">
                          ({itemStore})
                        </span>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0 font-mono text-[0.68rem]">
                    <span className={isDone ? 'text-emerald-600 font-bold' : delivered > 0 ? 'text-amber-500 font-bold' : 'text-text-muted'}>
                      {delivered}/{item.quantity}
                    </span>
                    {isDone ? (
                      <CheckCircleOutlined style={{ fontSize: 10 }} className="text-emerald-500" />
                    ) : (
                      <ClockCircleOutlined style={{ fontSize: 10 }} className={delivered > 0 ? 'text-amber-500' : 'text-text-muted'} />
                    )}
                  </div>
                </div>
                {isRepatriatedWaitingClient(item) && (() => {
                  const days = getRepatriatedWaitingDays(item, row);
                  const overdue = days >= PICKUP_ALERT_DAYS;
                  const origName = item.originStoreId
                    ? stores.find(s => String(s.id) === String(item.originStoreId))?.name
                    : null;
                  return (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Tag
                        color={overdue ? 'error' : 'blue'}
                        className="border-none font-bold m-0 text-[0.62rem] px-1.5 py-0 leading-4"
                      >
                        {overdue ? `⚠ En boutique depuis ${days} j (+7j — relancer client)` : `📦 En boutique (${itemStore}) • ${days} j`}
                      </Tag>
                      {origName && (
                        <span className="text-[0.6rem] text-text-muted">venu de {origName}</span>
                      )}
                    </div>
                  );
                })()}
                {/* Barre de progression */}
                <div className="w-full bg-black/10 dark:bg-white/10 rounded-full h-1">
                  <div
                    className={`h-1 rounded-full transition-all duration-300 ${progress >= 100 ? 'bg-emerald-500' : progress > 0 ? 'bg-amber-500' : 'bg-transparent'
                      }`}
                    style={{ width: `${Math.min(100, progress)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ),
    },
    {
      key: 'deliveryStatus',
      title: t('s.etat_global'),
      align: 'center',
      render: (_, row) => {
        const effStatus = getEffectiveDeliveryStatus(row);
        const isDelivered = effStatus === 'delivered';
        const isPartial = effStatus === 'partially_delivered';
        return (
          <Tag
            color={isDelivered ? 'success' : isPartial ? 'warning' : 'error'}
            className="border-none font-bold py-0.5 px-2.5 text-[0.68rem] m-0 inline-flex items-center gap-1"
          >
            {isDelivered && <CheckCircleOutlined />}
            {isPartial && <ClockCircleOutlined />}
            {isDelivered ? 'LIVRÉ' : isPartial ? 'PARTIEL' : 'EN ATTENTE'}
          </Tag>
        );
      },
    },
    {
      key: 'actions',
      title: 'Action (Sortie physique)',
      align: 'right',
      render: (_, row) => {
        const effStatus = getEffectiveDeliveryStatus(row);
        const isDone = effStatus === 'delivered';
        const isLocked = (row.paymentStatus === 'unpaid' || row.paymentStatus === 'partial') && !row.deliveryUnlocked;
        const billingStoreId = getBillingStoreId(row, users);
        const billingStoreName = stores.find(s => String(s.id) === String(billingStoreId))?.name || 'Boutique';
        const canRepatriate = !isLocked && getRepatriatableItems(row, users, { destStoreId: billingStoreId }).length > 0;
        const allWaitingInBoutique = !isDone && (row.items || [])
          .filter(it => !it.isDelivered && (it.quantityDelivered ?? 0) < it.quantity)
          .every(it => isRepatriatedWaitingClient(it));

        const hasUnassignedPreorder = !isDone && (row.items || []).some((it) => isPreorderItem(it));
        const onlyUnassignedPreorders =
          hasUnassignedPreorder &&
          (row.items || [])
            .filter((it) => !it.isDelivered && (it.quantityDelivered ?? 0) < it.quantity)
            .every((it) => isPreorderItem(it));

        return (
          <div className="flex items-center justify-end gap-2 flex-wrap">
            {hasUnassignedPreorder && (
              <Button
                type="primary"
                size="small"
                icon={<ClockCircleOutlined style={{ fontSize: 12 }} />}
                className="bg-purple-600 hover:bg-purple-700 border-none text-white text-xs font-bold"
                onClick={() => setPreordersModalOpen(true)}
              >
                Affecter au stock
              </Button>
            )}
            {isLocked && (
              <Button
                type="primary"
                size="small"
                icon={<UnlockOutlined style={{ fontSize: 12 }} />}
                className="bg-amber-500 hover:bg-amber-600 border-none text-white text-xs font-semibold"
                onClick={() => {
                  unlockDelivery(row.id);
                  message.success(`Livraison débloquée pour la facture #${row.invoiceNumber}`);
                }}
              >
                Débloquer
              </Button>
            )}

            {canRepatriate && (
              <Button
                type="primary"
                size="small"
                icon={<SwapOutlined style={{ fontSize: 13 }} />}
                className="bg-blue-600 hover:bg-blue-700 border-none text-white font-bold text-xs"
                onClick={() => setRepatriateSale(row)}
                title={`Ramener la marchandise vers ${billingStoreName} sans marquer comme livré`}
              >
                Déplacement interne → {billingStoreName}
              </Button>
            )}

            {!isDone ? (
              !onlyUnassignedPreorders && (
                <Button
                  type="primary"
                  size="small"
                  icon={<CarOutlined style={{ fontSize: 13 }} />}
                  className="bg-emerald-600 hover:bg-emerald-700 border-none text-white font-bold text-xs"
                  onClick={() => openDeliveryModal(row)}
                >
                  {allWaitingInBoutique ? 'Remettre au client' : 'Enregistrer sortie'}
                </Button>
              )
            ) : (
              <Tag color="success" icon={<CheckCircleOutlined />} className="border-none font-semibold text-xs py-0.5 px-2">
                Terminé
              </Tag>
            )}

            {(effStatus === 'partially_delivered' || effStatus === 'delivered') && (
              <Button
                size="small"
                icon={<HistoryOutlined style={{ fontSize: 12 }} />}
                className="text-text-muted hover:text-primary text-xs"
                onClick={() => openHistoryModal(row)}
                title="Historique du rythme de livraison"
              >
                Détail
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="animate-fade-in space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4 no-print">
        <div className="glass-panel rounded-xl p-4">
          <div className="text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest mb-1">{t('s.total_commandes')}</div>
          <div className="text-xl font-bold text-text-heading">{normalizedSales.filter(s => s.status !== 'cancelled').length}</div>
        </div>
        <div className="glass-panel rounded-xl p-4">
          <div className="text-[0.65rem] font-semibold text-red-500 uppercase tracking-widest mb-1">{t('s.en_attente')}</div>
          <div className="text-xl font-bold text-red-500">{normalizedSales.filter(s => s.status !== 'cancelled' && getEffectiveDeliveryStatus(s) === 'pending').length}</div>
        </div>
        <div
          onClick={() => setStatusTab(statusTab === 'in_boutique' ? 'pending' : 'in_boutique')}
          className={`glass-panel rounded-xl p-4 cursor-pointer transition-all ${overdueBoutiqueSales.length > 0 ? 'ring-2 ring-red-500/60' : statusTab === 'in_boutique' ? 'ring-2 ring-blue-500' : ''
            }`}
          title="Cliquer pour filtrer les colis arrivés en boutique et en attente du client"
        >
          <div className="text-[0.65rem] font-semibold text-blue-500 uppercase tracking-widest mb-1">
            En boutique (client)
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xl font-bold text-blue-500">{inBoutiqueSales.length}</span>
            {overdueBoutiqueSales.length > 0 && (
              <Tag color="error" className="border-none font-bold m-0 text-[0.6rem]">
                ⚠ {overdueBoutiqueSales.length} +7j
              </Tag>
            )}
          </div>
        </div>
        <div className="glass-panel rounded-xl p-4">
          <div className="text-[0.65rem] font-semibold text-amber-500 uppercase tracking-widest mb-1">{t('s.partielles')}</div>
          <div className="text-xl font-bold text-amber-500">{normalizedSales.filter(s => s.status !== 'cancelled' && getEffectiveDeliveryStatus(s) === 'partially_delivered').length}</div>
        </div>
        <div className="glass-panel rounded-xl p-4">
          <div className="text-[0.65rem] font-semibold text-emerald-500 uppercase tracking-widest mb-1">{t('s.totalement_livrees')}</div>
          <div className="text-xl font-bold text-emerald-500">{normalizedSales.filter(s => s.status !== 'cancelled' && getEffectiveDeliveryStatus(s) === 'delivered').length}</div>
        </div>
      </div>

      {overdueBoutiqueSales.length > 0 && (
        <div className="no-print rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-red-700 dark:text-red-300">
            <strong>⚠ Alerte délai 7 jours :</strong> {overdueBoutiqueSales.length} facture(s) ont des colis rapatriés en boutique non retirés par le client depuis 7 jours ou plus.
          </div>
          <Button size="small" danger onClick={() => setStatusTab('in_boutique')}>
            Voir les colis à relancer
          </Button>
        </div>
      )}

      {/* Main Panel */}
      <div className="glass-panel rounded-xl p-4 overflow-hidden shadow-sm no-print space-y-4">
        {/* Header with Search and Actions */}
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 pb-4 border-b border-black/5 dark:border-white/5">
          <div>
            <h3 className="text-lg font-bold text-text-heading tracking-tight flex items-center gap-2">
              <CarOutlined className="text-primary" />
              <span>{t('s.suivi_des_sorties_de_stock')}</span>
            </h3>
            <p className="text-text-muted text-xs mt-0.5">
              Enregistrez ou suivez la sortie physique des marchandises à tout moment pour maintenir le stock physique à jour.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
            {/* Recherche */}
            <div className="relative flex-1 sm:w-56">
              <SearchOutlined style={{ fontSize: 14 }} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
              <input
                type="text"
                placeholder={t('s.rechercher_facture')}
                className="w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl pl-9 pr-3 py-1.5 text-xs text-text-heading focus:outline-none focus:border-primary/50"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
              />
            </div>

            {/* Filtre Magasin */}
            <Select
              value={storeFilter}
              onChange={setStoreFilter}
              options={[
                { value: 'all', label: '🏪 Tous les magasins' },
                ...stores.map(s => ({ value: s.id, label: `🏪 ${s.name}` }))
              ]}
              className="w-44 text-xs"
              size="middle"
            />

            {/* Onglets Statut */}
            <Segmented
              value={statusTab}
              onChange={setStatusTab}
              options={[
                { value: 'pending', label: 'À livrer' },
                { value: 'in_boutique', label: `En boutique (${inBoutiqueSales.length})` },
                { value: 'all', label: 'Toutes' },
                { value: 'delivered', label: 'Livrées' },
              ]}
              size="middle"
            />

            {/* Précommandes en attente de réapprovisionnement */}
            <Button
              type={pendingPreorders.length > 0 ? 'primary' : 'default'}
              icon={<ClockCircleOutlined style={{ fontSize: 14 }} />}
              onClick={() => setPreordersModalOpen(true)}
              className={`text-xs font-bold ${pendingPreorders.length > 0 ? 'bg-purple-600 hover:bg-purple-700 border-none' : ''}`}
            >
              Précommandes ({pendingPreorders.length})
            </Button>

            {/* Ruptures sur factures non livrées */}
            <Button
              danger={shortages.length > 0}
              icon={<WarningOutlined style={{ fontSize: 14 }} />}
              onClick={() => setShortageModalOpen(true)}
              className="text-xs font-bold"
            >
              Ruptures à résoudre ({shortages.length})
            </Button>

            {/* Bouton Reprise anciens non-livrés (mise en service entreprise existante) */}
            <Button
              type="primary"
              icon={<PlusCircleOutlined style={{ fontSize: 14 }} />}
              onClick={() => setLegacyModalOpen(true)}
              className="text-xs font-bold"
            >
              Reprise ancien non-livré
            </Button>

            {/* Bouton Impression */}
            <Button
              icon={<PrinterOutlined style={{ fontSize: 14 }} />}
              onClick={handlePrint}
              className="text-xs"
            >
              {t('s.imprimer_non_livres')}
            </Button>
          </div>
        </div>

        {/* Tableau */}
        <Table
          columns={columns}
          data={filteredSales}
          emptyIcon={CarOutlined}
          emptyTitle={statusTab === 'pending' ? 'Toutes les commandes sont livrées !' : t('s.aucune_donnee')}
          emptyDescription={statusTab === 'pending' ? 'Aucune facture n\'est actuellement en attente de sortie de marchandise.' : t('s.l_historique_des_livraisons_apparaitra_ici')}
        />
      </div>

      {/* ────── Modal d'enregistrement de sortie (Manager & CEO) ────── */}
      <Modal
        title={
          <div className="flex items-center gap-3 py-1">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 flex items-center justify-center text-emerald-500">
              <CarOutlined style={{ fontSize: 20 }} />
            </div>
            <div>
              <div className="font-bold text-base text-text-heading leading-tight">Enregistrer une sortie de stock</div>
              {selectedSale && (
                <div className="text-xs text-text-muted font-normal mt-0.5">
                  Facture <span className="font-bold text-primary">#{selectedSale.invoiceNumber}</span>
                  &nbsp;·&nbsp;Client : <strong>{selectedSale.customerName || selectedSale.cashier}</strong>
                </div>
              )}
            </div>
          </div>
        }
        open={modalOpen}
        onClose={closeModal}
        onOk={handleSubmitDelivery}
        okText="Valider la sortie"
        cancelText={t('s.annuler')}
        confirmLoading={submitting}
        width={580}
      >
        {selectedSale && (
          <div className="space-y-4 py-2">
            <div className="flex items-center justify-between">
              <p className="text-xs text-text-muted leading-relaxed">
                Saisissez les quantités qui sortent <strong>physiquement du magasin</strong> aujourd'hui.
              </p>
              <div className="flex items-center gap-2">
                <Button size="small" icon={<CheckOutlined />} onClick={setAllToMax} className="text-xs">
                  Tout livrer
                </Button>
                <Button size="small" icon={<ClearOutlined />} onClick={setAllToZero} className="text-xs">
                  Vider
                </Button>
              </div>
            </div>

            <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
              {(selectedSale.items || [])
                .map((item, idx) => ({ item, idx }))
                .filter(({ item }) => {
                  const delivered = item.quantityDelivered ?? (item.isDelivered ? item.quantity : 0);
                  return item.quantity > delivered;
                })
                .map(({ item, idx }) => {
                  const itemStore = stores.find(s => String(s.id) === String(item.storeId || selectedSale.storeId))?.name || 'Inconnu';
                  const key = getLineKey(item, idx);
                  const alreadyDelivered = item.quantityDelivered ?? (item.isDelivered ? item.quantity : 0);
                  const remaining = Math.max(0, item.quantity - alreadyDelivered);
                  const currentVal = deliveryQtys[key] ?? remaining;

                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-4 p-3 bg-black/5 dark:bg-white/5 rounded-xl border border-black/10 dark:border-white/10"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-xs text-text-heading truncate">{item.name}</div>
                        <div className="text-[0.68rem] text-text-muted mt-1 flex items-center gap-2 flex-wrap">
                          <span className="bg-primary/10 text-primary px-1.5 py-0.2 rounded font-medium">
                            🏪 {itemStore}
                          </span>
                          <span>Commandé : <strong>{item.quantity}</strong></span>
                          {alreadyDelivered > 0 && (
                            <span>· Déjà sorti : <strong className="text-amber-500">{alreadyDelivered}</strong></span>
                          )}
                          <span>· Reste : <strong className="text-emerald-500">{remaining}</strong></span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <InputNumber
                          min={0}
                          max={remaining}
                          value={currentVal}
                          onChange={(val) => setDeliveryQtys(prev => ({ ...prev, [key]: Math.min(remaining, Math.max(0, val ?? 0)) }))}
                          className="w-24 text-center font-bold"
                          size="middle"
                        />
                        <span className="text-xs text-text-muted">/ {remaining}</span>
                      </div>
                    </div>
                  );
                })}
            </div>

            <div className="bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/30 rounded-xl p-3 text-xs text-emerald-800 dark:text-emerald-300 leading-relaxed">
              <strong>Stock physique :</strong> Cette action déduira immédiatement ces quantités du stock physique des dépôts correspondants et créera le bon de sortie.
            </div>
          </div>
        )}
      </Modal>

      {/* ────── Modal Rythme / Historique de Livraison ────── */}
      <Modal
        title={
          <div className="flex items-center gap-3 py-1">
            <div className="w-10 h-10 rounded-xl bg-blue-500/15 flex items-center justify-center text-blue-500">
              <HistoryOutlined style={{ fontSize: 20 }} />
            </div>
            <div>
              <div className="font-bold text-base text-text-heading leading-tight">Historique du rythme de livraison</div>
              {historySale && (
                <div className="text-xs text-text-muted font-normal mt-0.5">
                  Facture <span className="font-bold text-primary">#{historySale.invoiceNumber}</span>
                  &nbsp;·&nbsp;Client : <strong>{historySale.customerName || historySale.cashier}</strong>
                </div>
              )}
            </div>
          </div>
        }
        open={historyModalOpen}
        onClose={() => { setHistoryModalOpen(false); setHistorySale(null); }}
        onOk={() => { setHistoryModalOpen(false); setHistorySale(null); }}
        okText="Fermer"
        cancelText={null}
        width={580}
      >
        {historySale && (
          <div className="space-y-4 py-2">
            <p className="text-xs text-text-muted">
              Progression détaillée des sorties de marchandises pour chaque article de cette facture.
            </p>

            <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
              {(historySale.items || []).map((item, idx) => {
                const itemStore = stores.find(s => String(s.id) === String(item.storeId || historySale.storeId))?.name || 'Inconnu';
                const totalQty = item.quantity;
                const deliveredQty = item.isDelivered ? totalQty : (item.quantityDelivered ?? 0);
                const remainingQty = Math.max(0, totalQty - deliveredQty);
                const progress = totalQty > 0 ? Math.min(100, Math.round((deliveredQty / totalQty) * 100)) : 0;
                const isDone = item.isDelivered || deliveredQty >= totalQty;

                return (
                  <div key={idx} className="bg-black/5 dark:bg-white/5 rounded-xl p-3.5 space-y-2 border border-black/5 dark:border-white/5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-semibold text-xs text-text-heading">{item.name}</span>
                        <div className="text-[0.65rem] text-text-muted">🏪 {itemStore}</div>
                      </div>
                      <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${isDone ? 'bg-emerald-500/15 text-emerald-500' : 'bg-amber-500/15 text-amber-500'}`}>
                        {deliveredQty} / {totalQty} sorti {isDone ? '✅' : `(Reste ${remainingQty})`}
                      </span>
                    </div>

                    <div className="w-full bg-black/10 dark:bg-white/10 rounded-full h-2">
                      <div
                        className={`h-2 rounded-full transition-all duration-500 ${isDone ? 'bg-emerald-500' : 'bg-amber-500'}`}
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Modal>

      {/* ────── Zone Impression Invisible à l'écran ────── */}
      <div id="print-area" className="print-only">
        <div style={{ textAlign: 'center', marginBottom: '30px', borderBottom: '2px solid #333', paddingBottom: '20px' }}>
          <h1 style={{ margin: 0, fontSize: '24pt', color: '#000' }}>{companySettings?.name || 'STOCK EXPERT'}</h1>
          <h2 style={{ margin: '10px 0', fontSize: '16pt', color: '#333' }}>{t('s.rapport_des_factures_en_attente_de_livraison')}</h2>
          <p style={{ fontSize: '10pt', color: '#666' }}>Généré le {new Date().toLocaleString()}</p>
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse', color: '#000' }}>
          <thead>
            <tr style={{ backgroundColor: '#f2f2f2' }}>
              <th style={{ border: '1px solid #000', padding: '10px' }}>{t('s.n_facture')}</th>
              <th style={{ border: '1px solid #000', padding: '10px' }}>{t('s.date')}</th>
              <th style={{ border: '1px solid #000', padding: '10px' }}>Client / Caisse</th>
              <th style={{ border: '1px solid #000', padding: '10px' }}>Articles, Magasin de livraison & Déplacement interne</th>
              <th style={{ border: '1px solid #000', padding: '10px' }}>{t('s.etat_global')}</th>
            </tr>
          </thead>
          <tbody>
            {nonDeliveredSales.length > 0 ? (
              nonDeliveredSales.map(sale => {
                const billingId = getBillingStoreId(sale, users);
                const billingName = stores.find(st => String(st.id) === String(billingId))?.name || '';
                return (
                  <tr key={sale.id}>
                    <td style={{ border: '1px solid #000', padding: '10px', fontWeight: 'bold' }}>#{sale.invoiceNumber}</td>
                    <td style={{ border: '1px solid #000', padding: '10px' }}>{new Date(sale.date).toLocaleDateString('fr-FR')}</td>
                    <td style={{ border: '1px solid #000', padding: '10px' }}>
                      <div style={{ fontWeight: 'bold' }}>{sale.customerName || 'Passager'}</div>
                      {sale.customerPhone && <div style={{ fontSize: '8pt' }}>Tél : {sale.customerPhone}</div>}
                      <div style={{ fontSize: '8pt', marginTop: '2px' }}>
                        Caisse : {sale.cashier || '—'}{billingName ? ` (${billingName})` : ''}
                      </div>
                    </td>
                    <td style={{ border: '1px solid #000', padding: '10px' }}>
                      {(sale.items || []).map((item, idx) => {
                        const delivered = item.quantityDelivered ?? (item.isDelivered ? item.quantity : 0);
                        const isItemDone = Boolean(item.isDelivered) || delivered >= item.quantity;
                        const deliveryStoreName = stores.find(st => String(st.id) === String(item.storeId || sale.storeId))?.name || 'Non défini';
                        const origStoreName = item.originStoreId
                          ? stores.find(st => String(st.id) === String(item.originStoreId))?.name
                          : null;
                        const wasRepatriated = Boolean(item.repatriatedAt || item.originStoreId || (Number(item.repatriatedQty) || 0) > 0);
                        const waitDays = wasRepatriated ? getRepatriatedWaitingDays(item, sale) : 0;

                        return (
                          <div key={idx} style={{ fontSize: '8.5pt', marginBottom: '6px', paddingBottom: '4px', borderBottom: idx < (sale.items.length - 1) ? '1px dashed #ccc' : 'none' }}>
                            <div>
                              • <strong>{item.quantity}x {item.name}</strong>
                              <span style={{ marginLeft: '6px', fontWeight: 'bold', textDecoration: 'underline' }}>
                                [Magasin de livraison : {deliveryStoreName}]
                              </span>
                              <span style={{ marginLeft: '6px', color: isItemDone ? '#2e7d32' : '#d32f2f', fontWeight: 'bold' }}>
                                [{delivered}/{item.quantity} livré]
                              </span>
                            </div>
                            {wasRepatriated && (
                              <div style={{ marginTop: '2px', marginLeft: '10px', fontSize: '8pt', fontWeight: 'bold', color: '#000' }}>
                                ↳ DÉPLACEMENT INTERNE EFFECTUÉ : {origStoreName ? `de ${origStoreName} → ` : ''}vers {deliveryStoreName}
                                {item.repatriatedQty ? ` | Qté déplacée : ${item.repatriatedQty}` : ''}
                                {item.repatriatedAt ? ` | Le ${new Date(item.repatriatedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}
                                {item.repatriatedBy ? ` | Par : ${item.repatriatedBy}` : ''}
                                {!isItemDone ? ` | En attente retrait client (${waitDays} j)` : ''}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </td>
                    <td style={{ border: '1px solid #000', padding: '10px', fontWeight: 'bold', textAlign: 'center' }}>
                      {getEffectiveDeliveryStatus(sale) === 'delivered' ? 'LIVRÉ' : getEffectiveDeliveryStatus(sale) === 'partially_delivered' ? 'PARTIEL' : 'EN ATTENTE'}
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan="5" style={{ border: '1px solid #000', padding: '30px', textAlign: 'center' }}>
                  {t('s.aucune_facture_en_attente_de_livraison')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <RepatriateModal
        open={Boolean(repatriateSale)}
        sale={repatriateSale}
        onClose={() => setRepatriateSale(null)}
      />

      <PreordersModal
        open={preordersModalOpen}
        onClose={() => setPreordersModalOpen(false)}
      />

      <StockShortageModal
        open={shortageModalOpen}
        onClose={() => setShortageModalOpen(false)}
        sales={normalizedSales}
      />

      <LegacyUndeliveredModal
        open={legacyModalOpen}
        onClose={() => setLegacyModalOpen(false)}
      />

      <style>
        {`
          .print-only { display: none; }
          @media print {
            body * { visibility: hidden; }
            #print-area, #print-area * { visibility: visible; }
            #print-area {
              position: absolute;
              left: 0;
              top: 0;
              width: 100%;
              color: black !important;
              background: white !important;
              padding: 20px;
            }
            .no-print { display: none !important; }
            .print-only { display: block !important; }
            body { background: white !important; color: black !important; margin: 0; padding: 0; }
            @page { margin: 0; }
            #print-area { color: black !important; background: white !important; padding: 10mm !important; }
          }
        `}
      </style>
    </div>
  );
};

export default ManagerDeliveries;
