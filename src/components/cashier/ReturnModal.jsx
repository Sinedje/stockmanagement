import { useT } from '../../i18n/I18nContext';
import React, { useMemo, useState } from 'react';
import Modal from '../common/Modal';
import { formatPrice } from '../../context/StoreContext';
import { useSales } from '../../hooks';
import { getSaleReturnedQuantitiesMap, getItemDeliveryMetrics } from '../../utils/businessRules';
import {
  MinusOutlined,
  PlusOutlined,
  ReloadOutlined,
  SwapOutlined,
  UserOutlined,
  WalletOutlined,
} from '@ant-design/icons';
import { Button, Segmented, message } from 'antd';

const ReturnModal = ({ sale, onClose }) => {
  const t = useT();
  const { processReturn, allSales = [] } = useSales();
  const [mode, setMode] = useState('exchange_credit'); // 'exchange_credit' | 'cash_refund'
  const [customerName, setCustomerName] = useState(sale.customerName || '');
  const [customerPhone, setCustomerPhone] = useState(sale.customerPhone || '');
  const [submitting, setSubmitting] = useState(false);

  const returnedMap = useMemo(
    () => getSaleReturnedQuantitiesMap(sale, allSales),
    [sale, allSales]
  );

  const [returnQuantities, setReturnQuantities] = useState(() =>
    (sale.items || []).reduce((acc, item, idx) => {
      const key = item.id || item.productId || idx;
      return { ...acc, [key]: 0 };
    }, {})
  );

  const getItemKey = (item, idx) => item.id || item.productId || idx;

  const updateQty = (key, delta, max) => {
    setReturnQuantities(prev => {
      const current = prev[key] || 0;
      const next = Math.max(0, Math.min(max, current + delta));
      return { ...prev, [key]: next };
    });
  };

  const totalReturnAmount = (sale.items || []).reduce((sum, item, idx) => {
    const key = getItemKey(item, idx);
    return sum + Number(item.price || 0) * (returnQuantities[key] || 0);
  }, 0);

  const handleConfirm = async () => {
    const itemsToReturn = (sale.items || [])
      .map((item, idx) => {
        const key = getItemKey(item, idx);
        const qty = returnQuantities[key] || 0;
        if (qty <= 0) return null;
        const metrics = getItemDeliveryMetrics(item, sale, returnedMap);
        return {
          ...item,
          origQuantity: metrics.orderedQty,
          alreadyReturned: metrics.returnedQty,
          quantity: qty,
        };
      })
      .filter(Boolean);

    if (itemsToReturn.length === 0) {
      message.warning('Veuillez sélectionner au moins un article à retourner.');
      return;
    }

    if (mode === 'exchange_credit' && !customerName.trim()) {
      message.warning("Veuillez indiquer le nom du client pour créditer son avoir d'échange.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await processReturn(sale, itemsToReturn, {
        mode,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
      });

      if (mode === 'exchange_credit') {
        message.success(
          `Retour enregistré ! Les articles ont été remis en stock et un Avoir de ${formatPrice(totalReturnAmount)} a été crédité sur le compte de "${res?.customerName || customerName.trim()}". Allez dans Facturation pour facturer les nouveaux articles sur ce compte.`
        );
      } else {
        message.success(
          `Retour et remboursement ${res?.refundTxn?.reference || ''} de ${formatPrice(totalReturnAmount)} enregistrés avec succès !`
        );
      }
      onClose();
    } catch (err) {
      message.error(`Erreur lors de l'enregistrement du retour : ${err?.message || 'Opération échouée'}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title={t('s.enregistrer_un_retour_echange')} width={640} onClose={() => !submitting && onClose()}>
      <div className="space-y-5">
        {/* Choix du mode : Échange d'articles (recommandé) vs Remboursement espèces */}
        <div className="space-y-2">
          <label className="text-[0.68rem] font-bold text-text-muted uppercase tracking-widest block">
            1. Type d'opération souhaitée
          </label>
          <Segmented
            block
            value={mode}
            onChange={setMode}
            options={[
              {
                value: 'exchange_credit',
                label: (
                  <span className="flex items-center justify-center gap-1.5 font-bold py-1">
                    <SwapOutlined /> Échange d'articles (Crédit Avoir Client)
                  </span>
                ),
              },
              {
                value: 'cash_refund',
                label: (
                  <span className="flex items-center justify-center gap-1.5 font-bold py-1">
                    <WalletOutlined /> Retour avec sortie d'espèces
                  </span>
                ),
              },
            ]}
          />
        </div>

        {mode === 'exchange_credit' ? (
          <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-xl p-3.5 text-xs space-y-1.5">
            <div className="font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
              Marche à suivre (client déjà livré OU non encore livré qui change d'article) :
            </div>
            <ol className="list-decimal list-inside text-text-secondary space-y-0.5 font-medium">
              <li>Sélectionnez ci-dessous les articles que le client change ou ramène (si non livrés, la livraison en attente chez le magasinier est automatiquement annulée sans fausser le stock physique).</li>
              <li>Un <strong>Avoir de {formatPrice(totalReturnAmount)}</strong> est crédité sur son compte client (sans fausser votre caisse espèces).</li>
              <li>Ouvrez ensuite <strong>Facturation</strong>, ajoutez les nouveaux articles choisis et réglez avec son <strong>Dépôt / Avoir Client</strong> (le client ne paie que la différence éventuelle).</li>
            </ol>
          </div>
        ) : (
          <div className="bg-orange-500/10 border border-orange-500/25 rounded-xl p-3.5 text-xs">
            <div className="font-black text-orange-500 uppercase tracking-wider mb-1">
              Retour contre remboursement espèces
            </div>
            <p className="text-text-muted font-medium">
              Les articles retournés seront réintégrés au stock et une facture de remboursement (<strong>REM-XXXX</strong>) de{' '}
              <strong className="text-text-heading">{formatPrice(totalReturnAmount)}</strong> sera déduite de votre caisse du jour.
            </p>
          </div>
        )}

        {/* Identification du client pour rattacher l'avoir / le reçu */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-black/[0.03] dark:bg-white/5 p-3.5 rounded-xl border border-black/10 dark:border-white/10">
          <div>
            <label className="text-[0.65rem] font-bold text-text-muted uppercase tracking-wider block mb-1">
              <UserOutlined className="mr-1" /> Nom du client {mode === 'exchange_credit' && <span className="text-red-500">*</span>}
            </label>
            <input
              type="text"
              value={customerName}
              onChange={e => setCustomerName(e.target.value)}
              placeholder="Ex : KAMDEM Jean"
              className="w-full bg-white dark:bg-black/20 border border-black/15 dark:border-white/10 rounded-lg px-3 py-2 text-xs font-bold text-text-heading focus:outline-none focus:border-primary"
            />
          </div>
          <div>
            <label className="text-[0.65rem] font-bold text-text-muted uppercase tracking-wider block mb-1">
              Téléphone (optionnel)
            </label>
            <input
              type="text"
              value={customerPhone}
              onChange={e => setCustomerPhone(e.target.value)}
              placeholder="Ex : 677000000"
              className="w-full bg-white dark:bg-black/20 border border-black/15 dark:border-white/10 rounded-lg px-3 py-2 text-xs font-bold text-text-heading focus:outline-none focus:border-primary"
            />
          </div>
        </div>

        {/* Sélection des articles retournés */}
        <div className="space-y-2">
          <p className="text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest px-1">
            2. Articles retournés sur la facture #{sale.invoiceNumber}
          </p>
          <div className="bg-black/5 dark:bg-white/5 rounded-2xl overflow-hidden border border-black/5 dark:border-white/5">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-black/5 dark:border-white/5 bg-black/10 dark:bg-white/10">
                  <th className="px-4 py-2.5 text-[0.6rem] font-semibold uppercase tracking-widest text-text-muted">{t('s.article')}</th>
                  <th className="px-4 py-2.5 text-[0.6rem] font-semibold uppercase tracking-widest text-text-muted text-center">{t('s.vendu')}</th>
                  <th className="px-4 py-2.5 text-[0.6rem] font-semibold uppercase tracking-widest text-text-muted text-center">{t('s.a_retourner')}</th>
                  <th className="px-4 py-2.5 text-[0.6rem] font-semibold uppercase tracking-widest text-text-muted text-right">{t('s.sous_total')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 dark:divide-white/5">
                {(sale.items || []).map((item, idx) => {
                  const key = getItemKey(item, idx);
                  const metrics = getItemDeliveryMetrics(item, sale, returnedMap);
                  const maxQty = metrics.maxReturnable;
                  const curQty = returnQuantities[key] || 0;
                  return (
                    <tr key={key} className="hover:bg-black/5 dark:hover:bg-white/5 transition-colors">
                      <td className="px-4 py-2.5">
                        <div className="text-[0.8rem] font-bold text-text-heading">{item.name}</div>
                        <div className="text-[0.65rem] text-text-muted flex items-center gap-1.5 flex-wrap mt-0.5">
                          <span>{formatPrice(item.price)} / unité</span>
                          <span>•</span>
                          {metrics.deliveredQty === 0 ? (
                            <span className="text-blue-600 dark:text-blue-400 font-bold">
                              Non livré (annule la livraison en attente)
                            </span>
                          ) : metrics.deliveredQty < metrics.orderedQty ? (
                            <span className="text-amber-500 font-bold">
                              Livré partiel ({metrics.deliveredQty}/{metrics.orderedQty})
                            </span>
                          ) : (
                            <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                              Déjà livré ({metrics.deliveredQty}/{metrics.orderedQty})
                            </span>
                          )}
                          {metrics.returnedQty > 0 && (
                            <span className="text-orange-500 font-bold">
                              (Déjà échangé : {metrics.returnedQty})
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-center text-[0.8rem] font-semibold text-text-muted">
                        {maxQty}
                        {metrics.returnedQty > 0 && (
                          <span className="block text-[0.6rem] opacity-70">sur {metrics.orderedQty}</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center justify-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => updateQty(key, -1, maxQty)}
                            className="w-6 h-6 rounded-lg bg-black/10 dark:bg-white/10 flex items-center justify-center hover:bg-red-500/20 hover:text-red-500 transition-colors cursor-pointer"
                          >
                            <MinusOutlined style={{ fontSize: 11 }} />
                          </button>
                          <span className="text-[0.9rem] font-black text-primary w-5 text-center">
                            {curQty}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateQty(key, 1, maxQty)}
                            className="w-6 h-6 rounded-lg bg-black/10 dark:bg-white/10 flex items-center justify-center hover:bg-emerald-500/20 hover:text-emerald-500 transition-colors cursor-pointer"
                          >
                            <PlusOutlined style={{ fontSize: 11 }} />
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right text-[0.8rem] font-semibold text-text-heading">
                        {formatPrice(Number(item.price || 0) * curQty)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-primary/10 border border-primary/20 rounded-2xl p-4 flex items-center justify-between">
          <span className="text-xs font-bold text-primary uppercase tracking-wider">
            {mode === 'exchange_credit' ? "Avoir d'échange crédité au client :" : 'Montant à rembourser en espèces :'}
          </span>
          <span className="text-xl font-black text-primary tracking-tight">{formatPrice(totalReturnAmount)}</span>
        </div>

        <div className="flex gap-3 pt-1">
          <Button onClick={onClose} disabled={submitting} className="flex-1">{t('s.annuler')}</Button>
          <Button
            type="primary"
            loading={submitting}
            onClick={handleConfirm}
            disabled={totalReturnAmount === 0}
            className={`flex-1 border-none ${mode === 'exchange_credit' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-orange-500 hover:bg-orange-600'}`}
            icon={mode === 'exchange_credit' ? <SwapOutlined style={{ fontSize: 16 }} /> : <ReloadOutlined style={{ fontSize: 16 }} />}
          >
            {mode === 'exchange_credit' ? "Valider l'avoir d'échange" : t('s.valider_le_retour')}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default ReturnModal;
