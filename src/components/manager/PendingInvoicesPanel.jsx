import { useT } from '../../i18n/I18nContext';
import { Table } from '../ui';
import React, { useState, useMemo } from 'react';
import PrintHeader from '../common/PrintHeader';
import { formatPrice } from '../../context/StoreContext';
import { useAuth } from '../../context/AuthContext';
import { useSales, useStores, useUsers } from '../../hooks';
import { getEffectiveDeliveryStatus } from '../../utils/businessRules';
import ReceiptView from '../cashier/ReceiptView';
import RepatriateModal from '../common/RepatriateModal';
import LegacyReceivableModal from './LegacyReceivableModal';
import {
  getBillingStoreId,
  getRepatriatableItems,
  getRepatriatedWaitingDays,
  isRepatriatedWaitingClient,
  PICKUP_ALERT_DAYS,
} from '../../utils/repatriationRules';
import { CarOutlined, ExclamationCircleOutlined, EyeOutlined, FileTextOutlined, PlusCircleOutlined, PrinterOutlined, SearchOutlined, ShopOutlined, SwapOutlined, WalletOutlined } from '@ant-design/icons';
import { Button, Tag } from 'antd';

const PendingInvoicesPanel = () => {
  const t = useT();
  const { currentUser } = useAuth();
  const { allSales = [] } = useSales();
  const { stores = [] } = useStores();
  const { users = [] } = useUsers();
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState('pending'); // 'pending', 'payment', 'delivery', 'all_invoices'
  const [selectedSaleId, setSelectedSaleId] = useState(null);
  const [repatriateSale, setRepatriateSale] = useState(null);
  const [legacyReceivableOpen, setLegacyReceivableOpen] = useState(false);

  const canManageRepatriation = ['ceo', 'admin', 'manager'].includes(currentUser?.role);
  const storeName = (id) => stores.find((s) => String(s.id) === String(id))?.name || 'Magasin';

  const selectedSale = useMemo(
    () => allSales.find((s) => String(s.id) === String(selectedSaleId)) || null,
    [allSales, selectedSaleId]
  );

  const pendingSales = useMemo(() => {
    let filtered = allSales.filter(s => s.status !== 'cancelled' && s.type !== 'return');

    filtered = filtered.filter(s => {
      const effDelivery = getEffectiveDeliveryStatus(s);
      const isPaymentPending = s.paymentStatus === 'unpaid' || s.paymentStatus === 'partial';
      const isDeliveryPending = effDelivery === 'pending' || effDelivery === 'partially_delivered';

      if (filterType === 'all_invoices') return true;
      if (filterType === 'pending') return isPaymentPending || isDeliveryPending;
      if (filterType === 'payment') return isPaymentPending;
      if (filterType === 'delivery') return isDeliveryPending;
      return false;
    });

    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      filtered = filtered.filter(s =>
        (s.invoiceNumber && s.invoiceNumber.toLowerCase().includes(term)) ||
        (s.customerName && s.customerName.toLowerCase().includes(term)) ||
        (s.cashier && s.cashier.toLowerCase().includes(term)) ||
        (s.items || []).some(i => (i.name || '').toLowerCase().includes(term))
      );
    }

    // Sort by date (newest first)
    return filtered.sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [allSales, searchTerm, filterType]);

  const columns = [
    {
      key: 'invoiceNumber',
      title: t('s.n_facture'),
      render: (val, row) => (
        <div className="flex flex-col">
          <span className="font-black text-primary">{val || `#${row.id}`}</span>
          <span className="text-[0.65rem] text-text-muted">{new Date(row.date).toLocaleDateString('fr-FR')}</span>
        </div>
      )
    },
    {
      key: 'customer',
      title: t('s.client'),
      render: (_, row) => (
        <div className="flex flex-col">
          <span className="text-sm font-semibold text-text-heading">{row.customerName || 'Passager'}</span>
          {row.customerPhone && <span className="text-[0.65rem] opacity-70">{row.customerPhone}</span>}
        </div>
      )
    },
    {
      key: 'cashier',
      title: t('s.caissier'),
      render: (val) => <span className="font-medium text-text-secondary text-[0.8rem]">{val}</span>
    },
    {
      key: 'items',
      title: 'Articles & Magasin de livraison',
      render: (_, row) => (
        <div className="space-y-1.5 min-w-[230px]">
          {(row.items || []).map((item, idx) => {
            const delStore = storeName(item.storeId || row.storeId);
            const origStore = item.originStoreId ? storeName(item.originStoreId) : null;
            const delivered = item.isDelivered ? item.quantity : (Number(item.quantityDelivered) || 0);
            const isDone = Boolean(item.isDelivered) || delivered >= item.quantity;
            const wasRepatriated = Boolean(item.repatriatedAt || item.originStoreId || (Number(item.repatriatedQty) || 0) > 0);
            const waitDays = isRepatriatedWaitingClient(item) ? getRepatriatedWaitingDays(item, row) : 0;
            const overdue = waitDays >= PICKUP_ALERT_DAYS;

            return (
              <div key={idx} className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] px-2.5 py-1.5 text-[0.72rem] space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-text-heading truncate">{item.quantity}x {item.name}</span>
                  <span className={`font-bold shrink-0 ${isDone ? 'text-emerald-600' : 'text-amber-500'}`}>
                    {delivered}/{item.quantity}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap text-[0.65rem]">
                  <span className="inline-flex items-center gap-1 font-semibold text-primary">
                    <ShopOutlined style={{ fontSize: 10 }} /> Livraison : {delStore}
                  </span>
                  {wasRepatriated && (
                    <Tag color={overdue && !isDone ? 'error' : 'blue'} className="m-0 border-none font-bold text-[0.6rem] px-1.5 py-0 leading-4">
                      {!isDone && overdue ? '⚠ ' : '📦 '}
                      Déplacé{origStore ? ` de ${origStore}` : ''} → {delStore}
                      {item.repatriatedAt ? ` • ${new Date(item.repatriatedAt).toLocaleDateString('fr-FR')}` : ''}
                      {item.repatriatedBy ? ` (${item.repatriatedBy})` : ''}
                      {!isDone ? ` • ${waitDays}j` : ''}
                    </Tag>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )
    },
    {
      key: 'amounts',
      title: 'Finances',
      render: (_, row) => (
        <div className="flex flex-col gap-1">
          <div className="flex justify-between items-center gap-4 text-[0.75rem]">
            <span className="text-text-muted">{t('s.total_2')}</span>
            <span className="font-bold">{formatPrice(row.total)}</span>
          </div>
          <div className="flex justify-between items-center gap-4 text-[0.75rem]">
            <span className="text-text-muted">{t('s.paye_3')}</span>
            <span className="font-bold text-emerald-500">{formatPrice(row.amountPaid ?? row.total)}</span>
          </div>
          {row.amountDue > 0 && (
            <div className="flex justify-between items-center gap-4 text-[0.75rem] pt-1 border-t border-black/5 dark:border-white/5">
              <span className="text-red-500 font-bold uppercase tracking-widest text-[0.6rem]">{t('s.reste_2')}</span>
              <span className="font-black text-red-500">{formatPrice(row.amountDue)}</span>
            </div>
          )}
        </div>
      )
    },
    {
      key: 'paymentStatus',
      title: t('s.paiement'),
      render: (val) => {
        if (!val || val === 'fully_paid') return <Tag color="success">{t('s.paye')}</Tag>;
        if (val === 'partial') return <Tag color="warning">{t('s.partiel')}</Tag>;
        return <Tag color="error">{t('s.impaye')}</Tag>;
      }
    },
    {
      key: 'deliveryStatus',
      title: t('s.livraison'),
      render: (_, row) => {
        const eff = getEffectiveDeliveryStatus(row);
        if (eff === 'delivered') return <Tag color="success">{t('s.livre')}</Tag>;
        if (eff === 'partially_delivered') return <Tag color="warning">{t('s.partiel')}</Tag>;
        return <Tag color="default">{t('s.non_livre')}</Tag>;
      }
    },
    {
      key: 'actions',
      title: t('s.actions'),
      align: 'right',
      render: (_, row) => {
        const billingId = getBillingStoreId(row, users);
        const billingName = storeName(billingId);
        const isLocked = (row.paymentStatus === 'unpaid' || row.paymentStatus === 'partial') && !row.deliveryUnlocked;
        const canRepatriate =
          canManageRepatriation &&
          !isLocked &&
          getRepatriatableItems(row, users, { destStoreId: billingId }).length > 0;

        return (
          <div className="flex items-center justify-end gap-1.5 flex-wrap" onClick={(e) => e.stopPropagation()}>
            {canRepatriate && (
              <Button
                size="small"
                type="primary"
                icon={<SwapOutlined style={{ fontSize: 13 }} />}
                onClick={() => setRepatriateSale(row)}
                className="bg-blue-600 hover:bg-blue-700 border-none text-white font-bold text-xs"
                title={`Déplacement interne vers ${billingName}`}
              >
                Déplacement interne
              </Button>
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
          </div>
        );
      }
    }
  ];

  return (
    <div className="space-y-6 animate-fade-in pb-10">
      <style>
        {`
          @media print {
            body * { visibility: hidden; }
            .print-area, .print-area * { visibility: visible; }
            .print-area {
              position: absolute;
              left: 0;
              top: 0;
              width: 100%;
              color: black !important;
              background: white !important;
              padding: 20px;
            }
            .no-print { display: none !important; }
            table { width: 100%; border-collapse: collapse; margin-top: 20px; }
            th, td { border: 1px solid #ddd; padding: 8px; text-align: left; font-size: 9pt; }
            th { background-color: #f2f2f2 !important; -webkit-print-color-adjust: exact; }
          }
        `}
      </style>
      <div className="glass-panel rounded-xl p-4 no-print">
        <div className="flex items-center justify-between gap-3 flex-wrap mb-5">
          <div className="flex flex-col sm:flex-row items-center gap-3 flex-wrap">
            <div className="flex bg-black/5 dark:bg-white/5 p-1 rounded-xl flex-wrap">
              <button
                className={`px-3.5 py-2 text-[0.75rem] font-bold rounded-lg transition-all flex items-center gap-1.5 ${filterType === 'pending' ? 'bg-white dark:bg-dark-paper text-primary shadow-sm' : 'text-text-muted hover:text-text-heading'}`}
                onClick={() => setFilterType('pending')}
              >
                En attente
              </button>
              <button
                className={`px-3.5 py-2 text-[0.75rem] font-bold rounded-lg transition-all flex items-center gap-1.5 ${filterType === 'payment' ? 'bg-white dark:bg-dark-paper text-red-500 shadow-sm' : 'text-text-muted hover:text-text-heading'}`}
                onClick={() => setFilterType('payment')}
              >
                <WalletOutlined style={{ fontSize: 14 }} /> {t('s.impayees')}
              </button>
              <button
                className={`px-3.5 py-2 text-[0.75rem] font-bold rounded-lg transition-all flex items-center gap-1.5 ${filterType === 'delivery' ? 'bg-white dark:bg-dark-paper text-orange-500 shadow-sm' : 'text-text-muted hover:text-text-heading'}`}
                onClick={() => setFilterType('delivery')}
              >
                <CarOutlined style={{ fontSize: 14 }} /> {t('s.non_livrees')}
              </button>
              <button
                className={`px-3.5 py-2 text-[0.75rem] font-bold rounded-lg transition-all flex items-center gap-1.5 ${filterType === 'all_invoices' ? 'bg-white dark:bg-dark-paper text-primary shadow-sm' : 'text-text-muted hover:text-text-heading'}`}
                onClick={() => setFilterType('all_invoices')}
              >
                <FileTextOutlined style={{ fontSize: 14 }} /> Toutes les factures
              </button>
            </div>
            <div className="relative w-full sm:w-64">
              <SearchOutlined style={{ fontSize: 18 }} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted" />
              <input
                type="text"
                placeholder={t('s.rechercher')}
                className="w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-2xl pl-12 pr-4 py-2.5 text-[0.85rem] text-text-heading focus:outline-none focus:border-primary/50 transition-all font-bold"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
              />
            </div>
            {canManageRepatriation && (
              <Button
                type="primary"
                icon={<PlusCircleOutlined />}
                onClick={() => setLegacyReceivableOpen(true)}
                className="font-bold text-xs shrink-0"
              >
                Reprise ancienne créance
              </Button>
            )}
            <button
              onClick={() => window.print()}
              className="flex items-center gap-2 px-4 py-2.5 bg-primary text-white rounded-xl font-bold hover:opacity-90 transition-opacity shadow-lg shadow-primary/30 shrink-0 text-xs"
              title={t('s.imprimer_ou_sauvegarder_en_pdf')}
            >
              <PrinterOutlined style={{ fontSize: 16 }} />
              <span className="hidden sm:inline">{t('s.imprimer_pdf')} (Liste)</span>
            </button>
          </div>
        </div>

        <Table
          columns={columns}
          data={pendingSales}
          onRowClick={(row) => setSelectedSaleId(row.id)}
        />

        {pendingSales.length === 0 && (
          <div className="py-20 text-center space-y-4">
            <div className="w-16 h-16 bg-black/5 dark:bg-white/5 rounded-full flex items-center justify-center mx-auto text-emerald-500/50">
              <ExclamationCircleOutlined style={{ fontSize: 32 }} />
            </div>
            <p className="text-text-muted font-bold">{t('s.aucune_facture_en_attente_tout_est_a_jour')}</p>
          </div>
        )}
      </div>

      {/* Modale complète de facture (identique à la caisse) avec impression PDF */}
      {selectedSale && (
        <ReceiptView
          sale={selectedSale}
          onClose={() => setSelectedSaleId(null)}
          showDeliveryBreakdown={true}
        />
      )}

      <RepatriateModal
        open={Boolean(repatriateSale)}
        sale={repatriateSale}
        onClose={() => setRepatriateSale(null)}
      />

      <LegacyReceivableModal
        open={legacyReceivableOpen}
        onClose={() => setLegacyReceivableOpen(false)}
      />

      {/* Impression de la liste globale */}
      <div className="hidden print:block print-area">
        <div className="text-center mb-5">
          <PrintHeader title={t('s.suivi_des_factures_impayees_non_livrees')} />
          <p className="text-sm text-gray-500">Imprimé le {new Date().toLocaleString('fr-FR')}</p>
        </div>
        <table>
          <thead>
            <tr>
              <th>{t('s.n_facture')}</th>
              <th>{t('s.date')}</th>
              <th>{t('s.client')}</th>
              <th>{t('s.caissier')}</th>
              <th>Articles, Magasin de livraison & Déplacement interne</th>
              <th>{t('s.total')}</th>
              <th>{t('s.paye_2')}</th>
              <th>{t('s.reste')}</th>
              <th>{t('s.paiement')}</th>
              <th>{t('s.livraison')}</th>
            </tr>
          </thead>
          <tbody>
            {pendingSales.map(sale => {
              const effDelivery = getEffectiveDeliveryStatus(sale);
              return (
                <tr key={sale.id}>
                  <td><strong>{sale.invoiceNumber || `#${sale.id}`}</strong></td>
                  <td>{new Date(sale.date).toLocaleDateString('fr-FR')}</td>
                  <td>
                    <div><strong>{sale.customerName || 'Passager'}</strong></div>
                    {sale.customerPhone && <div style={{ fontSize: '7.5pt' }}>{sale.customerPhone}</div>}
                  </td>
                  <td>{sale.cashier}</td>
                  <td>
                    {(sale.items || []).map((i, idx) => {
                      const delStore = storeName(i.storeId || sale.storeId);
                      const origStore = i.originStoreId ? storeName(i.originStoreId) : null;
                      const delivered = i.isDelivered ? i.quantity : (Number(i.quantityDelivered) || 0);
                      const isDone = Boolean(i.isDelivered) || delivered >= i.quantity;
                      const wasRepatriated = Boolean(i.repatriatedAt || i.originStoreId || (Number(i.repatriatedQty) || 0) > 0);
                      const waitDays = wasRepatriated ? getRepatriatedWaitingDays(i, sale) : 0;
                      return (
                        <div key={idx} style={{ marginBottom: '4px', paddingBottom: '3px', borderBottom: idx < (sale.items.length - 1) ? '1px dashed #ccc' : 'none' }}>
                          <div>
                            • <strong>{i.quantity}x {i.name}</strong>{' '}
                            <span style={{ fontWeight: 'bold', textDecoration: 'underline' }}>[Magasin : {delStore}]</span>{' '}
                            <span>[{delivered}/{i.quantity} livré]</span>
                          </div>
                          {wasRepatriated && (
                            <div style={{ marginLeft: '8px', fontSize: '7.5pt', fontWeight: 'bold' }}>
                              ↳ DÉPLACEMENT INTERNE : {origStore ? `de ${origStore} → ` : ''}vers {delStore}
                              {i.repatriatedQty ? ` | Qté : ${i.repatriatedQty}` : ''}
                              {i.repatriatedAt ? ` | Le ${new Date(i.repatriatedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}
                              {i.repatriatedBy ? ` | Par : ${i.repatriatedBy}` : ''}
                              {!isDone ? ` | Attente client (${waitDays} j)` : ''}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </td>
                  <td>{formatPrice(sale.total)}</td>
                  <td>{formatPrice(sale.amountPaid ?? sale.total)}</td>
                  <td style={{ color: sale.amountDue > 0 ? 'red' : 'inherit' }}><strong>{formatPrice(sale.amountDue || 0)}</strong></td>
                  <td>
                    {(!sale.paymentStatus || sale.paymentStatus === 'fully_paid') ? 'PAYÉ' : sale.paymentStatus === 'partial' ? 'PARTIEL' : 'IMPAYÉ'}
                  </td>
                  <td>
                    {effDelivery === 'delivered' ? 'LIVRÉ' : effDelivery === 'partially_delivered' ? 'PARTIEL' : 'NON LIVRÉ'}
                  </td>
                </tr>
              );
            })}
            {pendingSales.length === 0 && (
              <tr>
                <td colSpan="10" className="text-center py-4">{t('s.aucune_facture_en_attente')}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default PendingInvoicesPanel;
