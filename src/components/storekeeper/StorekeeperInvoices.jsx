import { useT } from '../../i18n/I18nContext';
import { Table } from '../ui';
import React, { useState, useMemo } from 'react';
import { formatPrice } from '../../context/StoreContext';
import { useSales, useStores } from '../../hooks';
import { useAuth } from '../../context/AuthContext';
import { getEffectiveDeliveryStatus, getStoreDeliveryStatus } from '../../utils/businessRules';
import ReceiptView from '../cashier/ReceiptView';
import { EyeOutlined, FileTextOutlined, SearchOutlined, ShopOutlined, UserOutlined } from '@ant-design/icons';
import { Button, Segmented, Tag } from 'antd';

const StorekeeperInvoices = () => {
  const t = useT();
  const { allSales = [] } = useSales();
  const { stores = [] } = useStores();
  const { currentUser } = useAuth();
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState('all'); // 'all' | 'mine'
  const [selectedSaleId, setSelectedSaleId] = useState(null);

  const selectedSale = useMemo(
    () => allSales.find((s) => String(s.id) === String(selectedSaleId)) || null,
    [allSales, selectedSaleId]
  );

  // Filtrer les ventes selon le périmètre choisi (Toutes les factures ou uniquement celles contenant un article du magasin)
  const scopedSales = useMemo(() => {
    const base = allSales.filter((s) => s.type !== 'return');
    if (scope === 'mine' && currentUser?.storeId) {
      return base.filter((s) =>
        (s.items || []).some((i) => String(i.storeId || s.storeId) === String(currentUser.storeId))
      );
    }
    return base;
  }, [allSales, scope, currentUser]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = !q
      ? scopedSales
      : scopedSales.filter((s) =>
          (s.invoiceNumber || '').toLowerCase().includes(q) ||
          (s.cashier || '').toLowerCase().includes(q) ||
          (s.customerName || '').toLowerCase().includes(q) ||
          (s.items || []).some((i) => (i.name || '').toLowerCase().includes(q))
        );
    return [...list].sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [scopedSales, search]);

  const columns = [
    {
      key: 'invoiceNumber',
      title: t('s.n_facture'),
      render: (val, row) => (
        <div className="flex flex-col gap-0.5">
          <span className="font-black text-primary">#{val || row.id}</span>
          {row.status === 'cancelled' && (
            <span className="text-[0.6rem] font-semibold text-red-500 uppercase">{t('s.annulee')}</span>
          )}
        </div>
      ),
      width: '140px',
    },
    {
      key: 'date',
      title: t('s.date'),
      render: (val) => (
        <div className="flex flex-col">
          <span className="text-sm font-bold text-text-heading">{new Date(val).toLocaleDateString('fr-FR')}</span>
          <span className="text-[0.65rem] opacity-50">{new Date(val).toLocaleTimeString('fr-FR')}</span>
        </div>
      ),
    },
    {
      key: 'cashier',
      title: t('s.caissier'),
      render: (val, row) => (
        <div className="flex flex-col">
          <div className="flex items-center gap-1.5">
            <UserOutlined style={{ fontSize: 12 }} className="text-text-muted" />
            <span className="text-sm font-medium">{val}</span>
          </div>
          {row.customerName && (
            <span className="text-[0.65rem] text-text-muted">Client : {row.customerName}</span>
          )}
        </div>
      ),
    },
    {
      key: 'items',
      title: t('s.articles'),
      render: (val, row) => {
        const items = val || [];
        const myStoreCount = currentUser?.storeId
          ? items.filter((i) => String(i.storeId || row.storeId) === String(currentUser.storeId)).length
          : items.length;
        return (
          <div className="flex flex-col gap-0.5">
            <span className="text-[0.8rem] font-semibold text-text-heading">{items.length} article(s)</span>
            {currentUser?.storeId && (
              <span className="text-[0.65rem] text-text-muted">
                {myStoreCount > 0
                  ? `${myStoreCount} dans votre magasin`
                  : 'Autre(s) magasin(s)'}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: 'total',
      title: t('s.montant'),
      render: (val) => <span className="font-black text-text-heading">{formatPrice(val)}</span>,
    },
    {
      key: 'deliveryStatus',
      title: t('s.livraison'),
      render: (_, row) => {
        const globalStatus = getEffectiveDeliveryStatus(row);
        const storeStatus = getStoreDeliveryStatus(row, currentUser?.storeId);

        return (
          <div className="flex flex-col gap-1 items-start">
            {globalStatus === 'delivered' ? (
              <Tag color="success" className="m-0 font-bold border-none">LIVRÉ</Tag>
            ) : globalStatus === 'partially_delivered' ? (
              <Tag color="warning" className="m-0 font-bold border-none">PARTIEL</Tag>
            ) : (
              <Tag color="default" className="m-0 font-bold">EN ATTENTE</Tag>
            )}

            {globalStatus !== 'delivered' && storeStatus === 'delivered' && (
              <span className="text-[0.62rem] font-bold text-green-600">
                ✓ Votre magasin : Livré
              </span>
            )}
            {globalStatus === 'partially_delivered' && storeStatus === 'partially_delivered' && (
              <span className="text-[0.62rem] font-bold text-orange-500">
                Votre magasin : Partiel
              </span>
            )}
            {storeStatus === 'none' && (
              <span className="text-[0.62rem] font-medium text-text-muted italic">
                Lecture seule (autre magasin)
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: 'actions',
      title: t('s.actions'),
      align: 'right',
      render: (_, row) => (
        <Button
          size="small"
          icon={<EyeOutlined style={{ fontSize: 14 }} />}
          onClick={(e) => {
            e.stopPropagation();
            setSelectedSaleId(row.id);
          }}
          className="bg-primary/10 text-primary border-none hover:bg-primary hover:text-white font-semibold"
        >
          Voir
        </Button>
      ),
    },
  ];

  const myStoreName = stores.find((s) => String(s.id) === String(currentUser?.storeId))?.name;

  return (
    <div className="animate-fade-in space-y-6">
      <div className="bg-bg-card p-5 rounded-2xl border border-black/5 dark:border-white/5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-xl">
          <SearchOutlined style={{ fontSize: 18 }} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted opacity-50" />
          <input
            className="w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl pl-11 pr-4 py-2.5 text-[0.9rem] text-text-heading placeholder-text-muted/40 focus:outline-none focus:border-primary/50 transition-all"
            placeholder={t('s.rechercher_par_n_de_facture_ou_article')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Segmented
          value={scope}
          onChange={setScope}
          options={[
            { value: 'all', label: 'Toutes les factures' },
            {
              value: 'mine',
              label: (
                <span className="flex items-center gap-1.5">
                  <ShopOutlined /> {myStoreName ? `Mon magasin (${myStoreName})` : 'Mon magasin'}
                </span>
              ),
            },
          ]}
        />
      </div>

      <div className="bg-bg-secondary rounded-2xl border border-black/5 dark:border-white/5 overflow-hidden shadow-2xl">
        <Table
          columns={columns}
          data={filtered}
          onRowClick={(row) => setSelectedSaleId(row.id)}
          emptyIcon={FileTextOutlined}
          emptyTitle={t('s.aucune_facture')}
          emptyDescription={t('s.les_ventes_realisees_dans_votre_magasin_appa')}
        />
      </div>

      {selectedSale && (
        <ReceiptView
          sale={selectedSale}
          onClose={() => setSelectedSaleId(null)}
          showDeliveryBreakdown={true}
          viewerStoreId={currentUser?.storeId}
        />
      )}
    </div>
  );
};

export default StorekeeperInvoices;
