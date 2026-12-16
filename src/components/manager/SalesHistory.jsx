import { useT } from '../../i18n/I18nContext';
import { Table } from '../ui';
import React, { useState, useMemo } from 'react';
import { formatPrice } from '../../context/StoreContext';
import { useAuth } from '../../context/AuthContext';
import { useSales, useStores, useUsers } from '../../hooks';
import { getEffectiveDeliveryStatus } from '../../utils/businessRules';
import ReceiptView from '../cashier/ReceiptView';
import PrintSettingsModal from '../cashier/PrintSettingsModal';
import RepatriateModal from '../common/RepatriateModal';
import SalesHistoryExportModal from '../common/SalesHistoryExportModal';
import DateField from '../common/DateField';
import { isCancellationExpired } from '../../utils/cancellationPolicy';
import {
  getBillingStoreId,
  getRepatriatableItems,
  getRepatriatedWaitingDays,
  isRepatriatedWaitingClient,
  PICKUP_ALERT_DAYS,
} from '../../utils/repatriationRules';
import ReturnModal from '../cashier/ReturnModal';
import SearchComponent from '../common/SearchComponent';
import {
  CloseCircleOutlined,
  DownloadOutlined,
  ExclamationCircleOutlined,
  EyeOutlined,
  HistoryOutlined,
  ReloadOutlined,
  SettingOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import { Popconfirm, Button, Select, Tag, Tooltip, message } from 'antd';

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

const SalesHistory = () => {
  const t = useT();
  const { currentUser } = useAuth();
  const { sales, allSales = [], cancelSale } = useSales();
  const { stores = [] } = useStores();
  const { users = [] } = useUsers();
  const [search, setSearch] = useState('');
  const [storeFilter, setStoreFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [showPrintSettings, setShowPrintSettings] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [selectedSaleId, setSelectedSaleId] = useState(null);
  const [returnSale, setReturnSale] = useState(null);
  const [repatriateSale, setRepatriateSale] = useState(null);

  const sourceSales = allSales.length > 0 ? allSales : sales;

  const selectedSale = useMemo(
    () => sourceSales.find((s) => String(s.id) === String(selectedSaleId)) || null,
    [sourceSales, selectedSaleId]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const from = parseStart(startDate);
    const to = parseEnd(endDate);
    return sourceSales
      .filter(s => {
        if (storeFilter !== 'all') {
          const billingId = getBillingStoreId(s, users);
          if (String(billingId) !== String(storeFilter)) return false;
        }
        const dt = new Date(s.date);
        if (from && dt < from) return false;
        if (to && dt > to) return false;
        return (
          !q ||
          (s.cashier || '').toLowerCase().includes(q) ||
          (s.customerName || '').toLowerCase().includes(q) ||
          (s.items || []).some(i => (i.name || '').toLowerCase().includes(q)) ||
          String(s.id).includes(q) ||
          (s.invoiceNumber && s.invoiceNumber.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [sourceSales, search, storeFilter, startDate, endDate, users]);

  const handleCancel = async (sale) => {
    try {
      await cancelSale(sale.id);
      message.success(`La facture ${sale.invoiceNumber || sale.id} a été annulée.`);
    } catch (err) {
      message.error(err.message);
    }
  };

  const columns = [
    {
      key: 'invoiceNumber',
      title: t('s.n_facture'),
      render: (val, row) => (
        <div className="flex flex-col">
          <span className="font-bold text-primary">{val || `#${row.id}`}</span>
          {row.type === 'return' && (
            <span className="text-[0.55rem] font-semibold text-orange-500 uppercase tracking-tighter">
              Retour sur {row.originalInvoiceNumber}
            </span>
          )}
        </div>
      ),
    },
    { key: 'date', title: t('s.date'), render: (val) => new Date(val).toLocaleDateString('fr-FR') },
    { key: 'cashier', title: t('s.caissier'), render: (val) => <span className="font-medium text-text-secondary">{val}</span> },
    {
      key: 'customer',
      title: t('s.client'),
      render: (_, row) => (
        <div className="flex flex-col">
          <span className="text-sm font-semibold text-text-heading">{row.customerName || 'Passager'}</span>
          {row.customerPhone && <span className="text-[0.65rem] opacity-70">{row.customerPhone}</span>}
        </div>
      ),
    },
    { key: 'total', title: t('s.total'), render: (val) => <span className="font-black text-primary">{formatPrice(val)}</span> },
    {
      key: 'status',
      title: t('s.statut'),
      render: (_, row) => {
        if (row.status === 'cancelled') return <span className="badge badge-danger">{t('s.annulee')}</span>;
        if (row.type === 'return') return <span className="badge bg-orange-500/10 text-orange-500 border border-orange-500/20">{t('s.retour')}</span>;
        const waitingItems = (row.items || []).filter((it) => isRepatriatedWaitingClient(it));
        const val = getEffectiveDeliveryStatus(row);
        return (
          <div className="flex flex-col gap-1 items-start">
            <span className={`badge ${
              val === 'delivered' ? 'badge-success' :
              val === 'partially_delivered' ? 'badge-warning' :
              'badge-info'
            }`}>
              {val === 'delivered' ? 'LIVRÉ' : val === 'partially_delivered' ? 'PARTIEL' : 'EN ATTENTE'}
            </span>
            {waitingItems.length > 0 && (() => {
              const days = Math.max(...waitingItems.map((it) => getRepatriatedWaitingDays(it, row)));
              const overdue = days >= PICKUP_ALERT_DAYS;
              return (
                <Tag color={overdue ? 'error' : 'blue'} className="m-0 border-none font-bold text-[0.6rem] px-1.5 py-0 leading-4">
                  {overdue ? `⚠ En boutique • ${days}j` : `📦 En boutique • ${days}j`}
                </Tag>
              );
            })()}
          </div>
        );
      },
    },
    {
      key: 'actions',
      title: t('s.actions'),
      align: 'right',
      render: (_, row) => {
        const isManagerOrAdmin = ['manager', 'ceo', 'admin'].includes(currentUser?.role);
        const isOwnSale = row.cashier === currentUser?.name;
        const canExchange = (isManagerOrAdmin || isOwnSale) && row.status !== 'cancelled' && row.type !== 'return';
        const canCancel = canExchange && !isCancellationExpired(row);
        const billingId = getBillingStoreId(row, users);
        const isLocked = (row.paymentStatus === 'unpaid' || row.paymentStatus === 'partial') && !row.deliveryUnlocked;
        const canRepatriate =
          isManagerOrAdmin &&
          row.status !== 'cancelled' &&
          row.type !== 'return' &&
          !isLocked &&
          getRepatriatableItems(row, users, { destStoreId: billingId }).length > 0;

        return (
          <div className="flex items-center justify-end gap-1.5 flex-wrap" onClick={(e) => e.stopPropagation()}>
            {canRepatriate && (
              <Tooltip title="Déplacement interne vers la boutique de facturation">
                <Button
                  size="small"
                  type="primary"
                  icon={<SwapOutlined style={{ fontSize: 13 }} />}
                  onClick={() => setRepatriateSale(row)}
                  className="bg-blue-600 hover:bg-blue-700 border-none text-white font-semibold"
                >
                  Déplacement interne
                </Button>
              </Tooltip>
            )}
            <Button
              size="small"
              icon={<EyeOutlined style={{ fontSize: 14 }} />}
              onClick={() => setSelectedSaleId(row.id)}
              className="bg-primary/10 text-primary border-none hover:bg-primary hover:text-white font-semibold"
              title={t('s.voir_la_facture')}
            >
              Voir / PDF
            </Button>
            {canExchange && (
              <Tooltip title="Retourner / Échanger des articles">
                <Button
                  size="small"
                  icon={<ReloadOutlined style={{ fontSize: 14 }} />}
                  onClick={() => setReturnSale(row)}
                  className="bg-orange-500/10 text-orange-500 border-none hover:bg-orange-500 hover:text-white font-semibold"
                >
                  Échanger
                </Button>
              </Tooltip>
            )}
            {canCancel && (
              <Popconfirm
                title={t('s.annuler_cette_facture')}
                description={t('s.le_stock_sera_restaure_et_la_vente_sera_marq')}
                onConfirm={() => handleCancel(row)}
                okText={t('s.oui_annuler')}
                cancelText={t('s.non')}
                icon={<ExclamationCircleOutlined style={{ color: 'red' }} />}
              >
                <Tooltip title={t('s.annuler_la_vente')}>
                  <Button type="text" danger icon={<CloseCircleOutlined style={{ fontSize: 18 }} />} className="hover:scale-110 transition-transform" />
                </Tooltip>
              </Popconfirm>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="animate-fade-in space-y-6">
      <div className="bg-bg-card p-5 rounded-2xl border border-black/5 dark:border-white/5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SearchComponent
            placeholder={t('s.rechercher_une_vente_par_id_caissier_ou_prod')}
            value={search}
            onChange={e => setSearch(e.target.value)}
            width="100%"
            className="max-w-xl"
          />
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              type="primary"
              icon={<DownloadOutlined />}
              onClick={() => setShowExportModal(true)}
            >
              Exporter Ventes (Excel / PDF)
            </Button>
            <Button icon={<SettingOutlined />} onClick={() => setShowPrintSettings(true)}>
              Réglages impression factures
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <Select
            value={storeFilter}
            onChange={setStoreFilter}
            className="w-48"
            options={[
              { value: 'all', label: '🏪 Toutes les boutiques' },
              ...stores.map((s) => ({ value: String(s.id), label: `🏪 ${s.name}` })),
            ]}
          />
          <span className="text-xs text-text-muted">Du</span>
          <DateField value={startDate} onChange={setStartDate} placeholder="Date début" />
          <span className="text-xs text-text-muted">au</span>
          <DateField value={endDate} onChange={setEndDate} placeholder="Date fin" />
          {(startDate || endDate || storeFilter !== 'all') && (
            <Button
              size="small"
              onClick={() => {
                setStartDate('');
                setEndDate('');
                setStoreFilter('all');
              }}
            >
              Réinitialiser filtres
            </Button>
          )}
        </div>

        {showPrintSettings && <PrintSettingsModal onClose={() => setShowPrintSettings(false)} />}
        <SalesHistoryExportModal
          open={showExportModal}
          onClose={() => setShowExportModal(false)}
          defaultStartDate={startDate || null}
          defaultEndDate={endDate || null}
        />
      </div>

      <div className="bg-bg-secondary rounded-2xl border border-black/5 dark:border-white/5 overflow-hidden shadow-2xl">
        <Table
          columns={columns}
          data={filtered}
          onRowClick={(row) => setSelectedSaleId(row.id)}
          emptyIcon={HistoryOutlined}
          emptyTitle={t('s.aucune_vente_trouvee')}
          emptyDescription={t('s.aucune_vente_ne_correspond_a_votre_recherche')}
        />
      </div>

      {selectedSale && (
        <ReceiptView
          sale={selectedSale}
          onClose={() => setSelectedSaleId(null)}
          showDeliveryBreakdown={true}
        />
      )}

      {returnSale && (
        <ReturnModal
          sale={returnSale}
          onClose={() => setReturnSale(null)}
        />
      )}

      <RepatriateModal
        open={Boolean(repatriateSale)}
        sale={repatriateSale}
        onClose={() => setRepatriateSale(null)}
      />
    </div>
  );
};

export default SalesHistory;
