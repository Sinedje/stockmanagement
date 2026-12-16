import React, { useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import { useAuth } from '../../context/AuthContext';
import { useSales, useStores, useUsers } from '../../hooks';
import {
  getBillingStoreId,
  getItemRepatriatableQty,
  getRepatriatableItems,
  hasOriginAlreadyMarkedDelivered,
} from '../../utils/repatriationRules';
import {
  ArrowRightOutlined,
  InboxOutlined,
  ShopOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import { Button, InputNumber, Select, Tag, message } from 'antd';

/**
 * Fenêtre dédiée au déplacement interne (rapatriement) vers la boutique de facturation.
 * Totalement séparée de la remise finale au client (« Livrer »).
 */
const RepatriateModal = ({ open, sale, onClose, fromStoreId = null }) => {
  const { currentUser } = useAuth();
  const { stores = [] } = useStores();
  const { users = [] } = useUsers();
  const { repatriateSaleItems } = useSales();

  const defaultDestStoreId = useMemo(() => getBillingStoreId(sale, users), [sale, users]);
  const [destStoreId, setDestStoreId] = useState(defaultDestStoreId);
  const [qtys, setQtys] = useState({});
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open || !sale) return;
    const target = getBillingStoreId(sale, users) || stores[0]?.id || null;
    setDestStoreId(target);
  }, [open, sale, users, stores]);

  const eligibleItems = useMemo(() => {
    if (!sale || !destStoreId) return [];
    return getRepatriatableItems(sale, users, {
      destStoreId,
      fromStoreId,
    });
  }, [sale, users, destStoreId, fromStoreId]);

  useEffect(() => {
    if (!open) return;
    const init = {};
    eligibleItems.forEach((it) => {
      const key = it.id || `${it.productId}-${it.storeId}`;
      init[key] = getItemRepatriatableQty(it);
    });
    setQtys(init);
  }, [open, eligibleItems]);

  if (!open || !sale) return null;

  const storeName = (id) => stores.find((s) => String(s.id) === String(id))?.name || 'Boutique';
  const destName = storeName(destStoreId);

  const handleSubmit = async () => {
    if (!destStoreId) {
      message.warning('Veuillez sélectionner la boutique de destination.');
      return;
    }

    const itemsPayload = eligibleItems
      .map((it) => {
        const key = it.id || `${it.productId}-${it.storeId}`;
        const maxMovable = getItemRepatriatableQty(it);
        const qtyNow = Math.min(maxMovable, Math.max(0, Number(qtys[key]) || 0));
        return {
          itemId: it.id,
          productId: it.productId || it.id,
          fromStoreId: it.storeId || sale.storeId,
          qtyNow,
        };
      })
      .filter((x) => x.qtyNow > 0);

    if (itemsPayload.length === 0) {
      message.warning('Veuillez saisir au moins une quantité supérieure à 0 à rapatrier.');
      return;
    }

    const totalMoved = itemsPayload.reduce((s, i) => s + i.qtyNow, 0);
    setSubmitting(true);
    const hide = message.loading(`Déplacement interne vers ${destName} en cours...`, 0);
    try {
      const performer = currentUser?.name || 'Utilisateur';
      await repatriateSaleItems(sale.id, {
        destStoreId,
        performedBy: performer,
        items: itemsPayload,
      });
      hide();
      message.success(
        `Déplacement interne validé : ${totalMoved} unité(s) arrivée(s) à ${destName} (en attente de retrait client).`
      );
      onClose();
    } catch (err) {
      hide();
      message.error(`Erreur déplacement interne : ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title={`Déplacement interne — Facture #${sale.invoiceNumber || sale.id}`}
      width={680}
      onClose={() => !submitting && onClose()}
      footer={
        <div className="flex items-center justify-between gap-2 w-full flex-wrap">
          <Button onClick={onClose} disabled={submitting}>
            Annuler
          </Button>
          <Button
            type="primary"
            icon={<SwapOutlined />}
            loading={submitting}
            disabled={eligibleItems.length === 0}
            onClick={handleSubmit}
            className="bg-blue-600 hover:bg-blue-700 border-none font-bold"
          >
            Valider le déplacement interne → {destName}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl bg-blue-500/10 border border-blue-500/25 p-3 text-xs text-text-secondary leading-relaxed space-y-1">
          <div className="font-bold text-blue-600 dark:text-blue-400 flex items-center gap-1.5">
            <SwapOutlined /> Déplacement interne (le client n'a PAS encore reçu la marchandise)
          </div>
          <div>
            • Le <strong>Stock Physique</strong> baisse dans le magasin de départ et augmente à{' '}
            <strong>{destName}</strong> (sans devenir vendable à un autre client).
          </div>
          <div>
            • La ligne passe en statut <strong>« En boutique ({destName}) — Attente client »</strong> jusqu'à la remise réelle au client.
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-black/[0.03] dark:bg-white/[0.04] rounded-xl p-3 border border-black/10 dark:border-white/10">
          <div className="text-xs">
            <div className="font-bold text-text-heading">
              Client : {sale.customerName || 'Passager'}{' '}
              {sale.customerPhone ? `(${sale.customerPhone})` : ''}
            </div>
            <div className="text-text-muted">Caisse : {sale.cashier || '—'}</div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-text-muted whitespace-nowrap">
              Boutique d'accueil :
            </span>
            <Select
              size="small"
              value={destStoreId ? String(destStoreId) : undefined}
              onChange={(val) => setDestStoreId(val)}
              className="w-44"
              options={stores.map((s) => ({
                value: String(s.id),
                label: `🏪 ${s.name}${String(s.id) === String(defaultDestStoreId) ? ' (Facturation)' : ''}`,
              }))}
            />
          </div>
        </div>

        {eligibleItems.length === 0 ? (
          <div className="py-8 text-center text-xs text-text-muted">
            Aucun article restant à rapatrier vers <strong>{destName}</strong> sur cette facture.
          </div>
        ) : (
          <div className="space-y-2 max-h-[42vh] overflow-y-auto pr-1 custom-scrollbar">
            {eligibleItems.map((it) => {
              const key = it.id || `${it.productId}-${it.storeId}`;
              const maxMovable = getItemRepatriatableQty(it);
              const fromName = storeName(it.storeId || sale.storeId);
              const originMarkedDelivered = hasOriginAlreadyMarkedDelivered(it);
              const deliveredAtOrigin = it.isDelivered ? (Number(it.quantity) || 0) : (Number(it.quantityDelivered) || 0);
              return (
                <div
                  key={key}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/10 dark:border-white/10 px-3.5 py-2.5 bg-bg-card"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="font-bold text-sm text-text-heading flex items-center gap-1.5">
                      <InboxOutlined className="text-blue-500" />
                      <span className="truncate">{it.name}</span>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap text-[0.7rem]">
                      <Tag color="default" className="m-0 font-semibold">
                        <ShopOutlined /> {fromName}
                      </Tag>
                      <ArrowRightOutlined className="text-blue-500 text-[0.65rem]" />
                      <Tag color="blue" className="m-0 font-bold">
                        <ShopOutlined /> {destName}
                      </Tag>
                      <span className="text-text-muted">
                        Qté sur facture : <strong>{maxMovable}</strong>
                      </span>
                    </div>
                    {originMarkedDelivered && (
                      <div className="text-[0.68rem] font-semibold text-amber-600 dark:text-amber-400">
                        ⚠ Déjà marqué sorti/livré à {fromName} ({deliveredAtOrigin}/{maxMovable}) : sera converti en colis en attente client à {destName} (sans débiter {fromName} une 2e fois).
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-text-muted">Qté à déplacer :</span>
                    <InputNumber
                      min={0}
                      max={maxMovable}
                      value={qtys[key] ?? maxMovable}
                      onChange={(v) => setQtys((prev) => ({ ...prev, [key]: v }))}
                      className="w-20 font-bold"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
};

export default RepatriateModal;
