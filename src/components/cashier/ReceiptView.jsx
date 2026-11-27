import { useT } from '../../i18n/I18nContext';
import React from 'react';
import Modal from '../common/Modal';
import InvoicePrintTemplate from './InvoicePrintTemplate';
import { printInvoice } from '../../utils/printInvoice';
import { getEffectiveDeliveryStatus } from '../../utils/businessRules';
import { useStores } from '../../hooks';
import { PrinterOutlined, ShopOutlined, CheckCircleOutlined, ClockCircleOutlined, LockOutlined } from '@ant-design/icons';
import { Button, Tag } from 'antd';

const ReceiptView = ({ sale, onClose, showDeliveryBreakdown = false, viewerStoreId = null }) => {
  const t = useT();
  const { stores = [] } = useStores();

  if (!sale) return null;

  const effDelivery = getEffectiveDeliveryStatus(sale);
  const items = sale.items || [];
  const hasOtherStoreItems = viewerStoreId && items.some(
    (i) => (i.storeId || sale.storeId) && String(i.storeId || sale.storeId) !== String(viewerStoreId)
  );

  return (
    <Modal
      title={`${t('s.details_de_la_facture')} ${sale.invoiceNumber ? `— ${sale.invoiceNumber}` : ''}`}
      onClose={onClose}
      onOk={onClose}
      footer={null}
      width={780}
    >
      {/* Bandeau de statuts (Paiement & Livraison) */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4 p-3 rounded-xl bg-black/5 dark:bg-white/5 border border-black/5 dark:border-white/10">
        <div className="flex items-center gap-2 flex-wrap">
          {sale.status === 'cancelled' && (
            <Tag color="error" className="font-bold m-0">FACTURE ANNULÉE</Tag>
          )}
          {sale.type === 'return' ? (
            <>
              <Tag color="warning" className="font-bold m-0">
                FACTURE RETOUR / AVOIR {sale.originalInvoiceNumber ? `(Origine : #${sale.originalInvoiceNumber})` : ''}
              </Tag>
              {sale.paymentMethod && (
                <Tag color="processing" className="font-bold m-0">{sale.paymentMethod}</Tag>
              )}
            </>
          ) : (
            <>
              {(!sale.paymentStatus || sale.paymentStatus === 'fully_paid') ? (
                <Tag color="success" className="font-bold m-0">Paiement : {t('s.soldee')}</Tag>
              ) : sale.paymentStatus === 'partial' ? (
                <Tag color="warning" className="font-bold m-0">Paiement : Partiel</Tag>
              ) : (
                <Tag color="error" className="font-bold m-0">Paiement : {t('s.impayee')}</Tag>
              )}

              {effDelivery === 'delivered' ? (
                <Tag color="success" icon={<CheckCircleOutlined />} className="font-bold m-0">Livraison : Livré</Tag>
              ) : effDelivery === 'partially_delivered' ? (
                <Tag color="warning" icon={<ClockCircleOutlined />} className="font-bold m-0">Livraison : Partielle</Tag>
              ) : (
                <Tag color="default" icon={<ClockCircleOutlined />} className="font-bold m-0">Livraison : En attente</Tag>
              )}
            </>
          )}
        </div>
        <div className="text-xs text-text-muted font-medium">
          {items.length} article(s)
        </div>
      </div>

      {/* Détail des livraisons par article et magasin (lecture seule pour suivi magasinier / gestion) */}
      {showDeliveryBreakdown && items.length > 0 && (
        <div className="mb-4 rounded-xl border border-black/10 dark:border-white/10 overflow-hidden bg-black/[0.02] dark:bg-white/[0.02]">
          <div className="px-4 py-2.5 bg-black/5 dark:bg-white/5 border-b border-black/5 dark:border-white/10 flex items-center justify-between">
            <span className="text-[0.7rem] font-bold uppercase tracking-widest text-text-muted">
              Suivi de livraison par article et magasin
            </span>
            {hasOtherStoreItems && (
              <span className="text-[0.65rem] font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1">
                <LockOutlined /> Articles d'un autre magasin : lecture seule
              </span>
            )}
          </div>
          <div className="divide-y divide-black/5 dark:divide-white/5">
            {items.map((item, idx) => {
              const itemStoreId = item.storeId || sale.storeId;
              const storeName = item.storeName || stores.find(s => String(s.id) === String(itemStoreId))?.name || 'Magasin principal';
              const isOwnStore = !viewerStoreId || !itemStoreId || String(itemStoreId) === String(viewerStoreId);
              const delivered = item.isDelivered ? item.quantity : (Number(item.quantityDelivered) || 0);
              const isDone = item.isDelivered || delivered >= item.quantity;

              return (
                <div key={idx} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-text-heading truncate">{item.name}</div>
                    <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold text-[0.65rem] ${
                        isOwnStore
                          ? 'bg-primary/10 text-primary'
                          : 'bg-black/10 dark:bg-white/10 text-text-muted'
                      }`}>
                        <ShopOutlined style={{ fontSize: 10 }} />
                        {storeName}
                        {viewerStoreId && (isOwnStore ? ' (Votre magasin)' : ' — Autre magasin (non déstockable ici)')}
                      </span>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <Tag color={isDone ? 'success' : delivered > 0 ? 'warning' : 'default'} className="m-0 font-bold">
                      {delivered} / {item.quantity} {isDone ? 'Livré' : delivered > 0 ? 'Partiel' : 'En attente'}
                    </Tag>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Aperçu direct de la facture officielle (identique à la caisse) */}
      <div className="mb-6 border border-gray-200 rounded-xl overflow-hidden bg-white">
        <InvoicePrintTemplate sale={sale} />
      </div>

      <div className="flex gap-4">
        <Button className="flex-1" onClick={onClose}>
          {t('s.fermer')}
        </Button>
        <Button
          type="primary"
          className="flex-1 shadow-glow"
          icon={<PrinterOutlined style={{ fontSize: 16 }} />}
          onClick={() => printInvoice('invoice-print-area')}
        >
          Imprimer / PDF
        </Button>
      </div>
    </Modal>
  );
};

export default ReceiptView;
