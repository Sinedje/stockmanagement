import { useT } from '../../i18n/I18nContext';
import React, { useMemo, useState } from 'react';
import Modal from '../common/Modal';
import { formatPrice } from '../../context/StoreContext';
import { useSales, useStores } from '../../hooks';
import { useAuth } from '../../context/AuthContext';
import { getSaleReturnedQuantitiesMap, getItemDeliveryMetrics } from '../../utils/businessRules';
import {
  MinusOutlined,
  PlusOutlined,
  ReloadOutlined,
  ShopOutlined,
  SwapOutlined,
  UserOutlined,
  WalletOutlined,
} from '@ant-design/icons';
import { Button, InputNumber, Segmented, Select, message } from 'antd';

const ReturnModal = ({ sale, onClose }) => {
  const t = useT();
  const { currentUser } = useAuth();
  const { stores = [], activeStoreId } = useStores();
  const { processReturn, allSales = [] } = useSales();

  const [mode, setMode] = useState('exchange_credit'); // 'exchange_credit' | 'cash_refund'
  const [customerName, setCustomerName] = useState(sale.customerName || '');
  const [customerPhone, setCustomerPhone] = useState(sale.customerPhone || '');
  const [submitting, setSubmitting] = useState(false);

  const returnedMap = useMemo(
    () => getSaleReturnedQuantitiesMap(sale, allSales),
    [sale, allSales]
  );

  const defaultReceptionStoreId = currentUser?.storeId || activeStoreId || sale.storeId || stores[0]?.id || '';

  const getItemKey = (item, idx) => item.id || item.productId || idx;

  const [returnQuantities, setReturnQuantities] = useState(() =>
    (sale.items || []).reduce((acc, item, idx) => {
      const key = getItemKey(item, idx);
      return { ...acc, [key]: 0 };
    }, {})
  );

  // Prix unitaire repris : par défaut le PRIX DE VENTE facturé au client (modifiable par le caissier / gérant)
  const [returnUnitPrices, setReturnUnitPrices] = useState(() =>
    (sale.items || []).reduce((acc, item, idx) => {
      const key = getItemKey(item, idx);
      return { ...acc, [key]: Number(item.price || 0) };
    }, {})
  );

  // Magasin où le client dépose physiquement chaque article retourné
  const [returnStores, setReturnStores] = useState(() =>
    (sale.items || []).reduce((acc, item, idx) => {
      const key = getItemKey(item, idx);
      const originStoreId = item.storeId || sale.storeId || defaultReceptionStoreId;
      const metrics = getItemDeliveryMetrics(item, sale, returnedMap);
      // Si déjà livré, pré-sélectionner le magasin où se trouve le caissier/gérant qui accueille le client ;
      // si non livré, verrouiller sur le magasin d'origine où la marchandise est toujours entreposée.
      return {
        ...acc,
        [key]: metrics.deliveredQty > 0 ? (defaultReceptionStoreId || originStoreId) : originStoreId,
      };
    }, {})
  );

  // Saisie libre optionnelle du montant global de l'avoir / remboursement
  const [customTotalOverride, setCustomTotalOverride] = useState(null);

  const updateQty = (key, delta, max) => {
    setReturnQuantities(prev => {
      const current = prev[key] || 0;
      const next = Math.max(0, Math.min(max, current + delta));
      return { ...prev, [key]: next };
    });
    setCustomTotalOverride(null);
  };

  const updateUnitPrice = (key, val) => {
    const clean = Math.max(0, Number(val || 0));
    setReturnUnitPrices(prev => ({ ...prev, [key]: clean }));
    setCustomTotalOverride(null);
  };

  const updateReturnStore = (key, nextStoreId) => {
    setReturnStores(prev => ({ ...prev, [key]: nextStoreId }));
  };

  const computedLinesTotal = useMemo(() => {
    const raw = (sale.items || []).reduce((sum, item, idx) => {
      const key = getItemKey(item, idx);
      const qty = returnQuantities[key] || 0;
      const unitP = returnUnitPrices[key] !== undefined ? Number(returnUnitPrices[key]) : Number(item.price || 0);
      return sum + unitP * qty;
    }, 0);
    return Math.round(raw * 100) / 100;
  }, [sale.items, returnQuantities, returnUnitPrices]);

  const totalSelectedQty = useMemo(
    () => Object.values(returnQuantities).reduce((s, q) => s + Number(q || 0), 0),
    [returnQuantities]
  );

  const effectiveReturnAmount = customTotalOverride !== null && customTotalOverride !== undefined
    ? Math.max(0, Math.round(Number(customTotalOverride) * 100) / 100)
    : computedLinesTotal;

  // Détecter si au moins un article livré est retourné dans un magasin différent de son magasin d'origine
  const crossStorePairs = useMemo(() => {
    const pairs = [];
    (sale.items || []).forEach((item, idx) => {
      const key = getItemKey(item, idx);
      const qty = returnQuantities[key] || 0;
      if (qty <= 0) return;
      const metrics = getItemDeliveryMetrics(item, sale, returnedMap);
      const fromUndelivered = Math.min(qty, metrics.undeliveredReturnable);
      const fromDelivered = Math.max(0, qty - fromUndelivered);
      if (fromDelivered <= 0) return;

      const originStoreId = item.storeId || sale.storeId;
      const targetStoreId = returnStores[key] || originStoreId;
      if (originStoreId && targetStoreId && String(originStoreId) !== String(targetStoreId)) {
        const fromName = stores.find(s => String(s.id) === String(originStoreId))?.name || 'Origine';
        const toName = stores.find(s => String(s.id) === String(targetStoreId))?.name || 'Retour';
        pairs.push({ itemName: item.name, qty: fromDelivered, fromName, toName });
      }
    });
    return pairs;
  }, [sale, returnQuantities, returnStores, returnedMap, stores]);

  const handleConfirm = async () => {
    const itemsToReturn = (sale.items || [])
      .map((item, idx) => {
        const key = getItemKey(item, idx);
        const qty = returnQuantities[key] || 0;
        if (qty <= 0) return null;
        const metrics = getItemDeliveryMetrics(item, sale, returnedMap);
        const originStoreId = item.storeId || sale.storeId;
        const chosenStoreId = metrics.deliveredQty > 0
          ? (returnStores[key] || originStoreId)
          : originStoreId;
        const unitPrice = returnUnitPrices[key] !== undefined ? Number(returnUnitPrices[key]) : Number(item.price || 0);

        return {
          ...item,
          price: unitPrice,
          returnUnitPrice: unitPrice,
          originStoreId,
          returnStoreId: chosenStoreId,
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
        overrideTotal: effectiveReturnAmount,
      });

      const trfNotice = Array.isArray(res?.autoTransfers) && res.autoTransfers.length > 0
        ? ` Bon(s) de transfert automatique(s) généré(s) : ${res.autoTransfers.map(tr => tr.reference).join(', ')}.`
        : '';

      if (mode === 'exchange_credit') {
        message.success(
          `Retour enregistré ! Un Avoir de ${formatPrice(effectiveReturnAmount)} a été crédité sur le compte de "${res?.customerName || customerName.trim()}".${trfNotice}`
        );
      } else {
        message.success(
          `Retour et remboursement ${res?.refundTxn?.reference || ''} de ${formatPrice(effectiveReturnAmount)} enregistrés avec succès !${trfNotice}`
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
    <Modal title={t('s.enregistrer_un_retour_echange')} width={780} onClose={() => !submitting && onClose()}>
      <div className="space-y-4">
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
              Marche à suivre (retour dans le même magasin ou dans un autre magasin) :
            </div>
            <ol className="list-decimal list-inside text-text-secondary space-y-0.5 font-medium">
              <li>Sélectionnez les articles et choisissez le <strong>magasin où le client dépose la marchandise</strong> (si différent du magasin d'achat, un Bon de Transfert déjà réceptionné au prix d'achat est créé automatiquement).</li>
              <li>L'<strong>Avoir client est calculé au prix de vente</strong> (et vous pouvez ajuster librement le prix unitaire ou le montant total ci-dessous).</li>
              <li>Allez ensuite dans <strong>Facturation</strong> pour facturer les nouveaux articles sur son <strong>Dépôt / Avoir Client</strong>.</li>
            </ol>
          </div>
        ) : (
          <div className="bg-orange-500/10 border border-orange-500/25 rounded-xl p-3.5 text-xs">
            <div className="font-black text-orange-500 uppercase tracking-wider mb-1">
              Retour contre remboursement espèces
            </div>
            <p className="text-text-muted font-medium">
              Les articles retournés seront réintégrés dans le magasin choisi et une facture de remboursement (<strong>REM-XXXX</strong>) de{' '}
              <strong className="text-text-heading">{formatPrice(effectiveReturnAmount)}</strong> sera déduite de votre caisse du jour.
            </p>
          </div>
        )}

        {/* Identification du client */}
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

        {/* Sélection des articles, magasin de retour et prix unitaire */}
        <div className="space-y-2">
          <p className="text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest px-1">
            2. Articles retournés sur la facture #{sale.invoiceNumber}
          </p>
          <div className="bg-black/5 dark:bg-white/5 rounded-2xl overflow-x-auto border border-black/5 dark:border-white/5">
            <table className="w-full min-w-[650px] text-left">
              <thead>
                <tr className="border-b border-black/5 dark:border-white/5 bg-black/10 dark:bg-white/10">
                  <th className="px-3 py-2.5 text-[0.6rem] font-semibold uppercase tracking-widest text-text-muted">{t('s.article')}</th>
                  <th className="px-3 py-2.5 text-[0.6rem] font-semibold uppercase tracking-widest text-text-muted">Magasin de retour</th>
                  <th className="px-3 py-2.5 text-[0.6rem] font-semibold uppercase tracking-widest text-text-muted text-center">Dispo</th>
                  <th className="px-3 py-2.5 text-[0.6rem] font-semibold uppercase tracking-widest text-text-muted text-center">{t('s.a_retourner')}</th>
                  <th className="px-3 py-2.5 text-[0.6rem] font-semibold uppercase tracking-widest text-text-muted text-right">P.U Vente repris</th>
                  <th className="px-3 py-2.5 text-[0.6rem] font-semibold uppercase tracking-widest text-text-muted text-right">{t('s.sous_total')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 dark:divide-white/5">
                {(sale.items || []).map((item, idx) => {
                  const key = getItemKey(item, idx);
                  const metrics = getItemDeliveryMetrics(item, sale, returnedMap);
                  const maxQty = metrics.maxReturnable;
                  const curQty = returnQuantities[key] || 0;
                  const unitPrice = returnUnitPrices[key] !== undefined ? Number(returnUnitPrices[key]) : Number(item.price || 0);
                  const originStoreId = item.storeId || sale.storeId;
                  const originStoreName = stores.find(s => String(s.id) === String(originStoreId))?.name || 'Origine';
                  const selectedStoreId = returnStores[key] || originStoreId;
                  const isDifferentStore = metrics.deliveredQty > 0 && originStoreId && String(selectedStoreId) !== String(originStoreId);

                  return (
                    <tr key={key} className="hover:bg-black/5 dark:hover:bg-white/5 transition-colors">
                      <td className="px-3 py-2.5">
                        <div className="text-[0.8rem] font-bold text-text-heading">{item.name}</div>
                        <div className="text-[0.63rem] text-text-muted flex items-center gap-1.5 flex-wrap mt-0.5">
                          <span>Origine : <strong>{originStoreName}</strong></span>
                          <span>•</span>
                          {metrics.deliveredQty === 0 ? (
                            <span className="text-blue-600 dark:text-blue-400 font-bold">
                              Non livré (annule livraison)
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
                              (Déjà repris : {metrics.returnedQty})
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Sélecteur du magasin de retour */}
                      <td className="px-3 py-2.5">
                        {metrics.deliveredQty > 0 ? (
                          <div className="space-y-0.5">
                            <Select
                              size="small"
                              className="w-36 text-xs"
                              value={selectedStoreId}
                              onChange={val => updateReturnStore(key, val)}
                              options={stores.map(s => ({
                                value: s.id,
                                label: s.name,
                              }))}
                            />
                            {isDifferentStore && curQty > 0 && (
                              <div className="text-[0.6rem] font-bold text-indigo-600 dark:text-indigo-400 flex items-center gap-1">
                                <SwapOutlined style={{ fontSize: 9 }} /> Transfert auto depuis {originStoreName}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-black/5 dark:bg-white/5 text-[0.66rem] text-text-muted font-semibold">
                            <ShopOutlined style={{ fontSize: 10 }} /> {originStoreName} (non sorti)
                          </span>
                        )}
                      </td>

                      <td className="px-3 py-2.5 text-center text-[0.8rem] font-semibold text-text-muted">
                        {maxQty}
                      </td>

                      <td className="px-3 py-2.5">
                        <div className="flex items-center justify-center gap-2">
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

                      <td className="px-3 py-2.5 text-right">
                        <InputNumber
                          size="small"
                          min={0}
                          value={unitPrice}
                          onChange={val => updateUnitPrice(key, val)}
                          className="w-24 text-right font-bold"
                        />
                      </td>

                      <td className="px-3 py-2.5 text-right text-[0.8rem] font-bold text-text-heading whitespace-nowrap">
                        {formatPrice(unitPrice * curQty)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Alerte automatique lorsque le retour s'effectue dans un magasin différent du magasin d'origine */}
        {crossStorePairs.length > 0 && (
          <div className="bg-indigo-500/10 border border-indigo-500/25 rounded-xl p-3 text-xs space-y-1">
            <div className="font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center gap-1.5">
              <SwapOutlined /> Retour dans un autre magasin détecté (Bon de transfert automatique)
            </div>
            <p className="text-text-secondary font-medium">
              Le stock entrera directement dans le magasin choisi et un <strong>Bon de Transfert déjà réceptionné (valorisé au prix d'achat)</strong> sera créé automatiquement pour tracer le mouvement :
              {' '}
              {crossStorePairs.map((cp, i) => (
                <strong key={i} className="text-text-heading">
                  {i > 0 ? ' • ' : ''}{cp.qty}× {cp.itemName} ({cp.fromName} → {cp.toName})
                </strong>
              ))}
            </p>
          </div>
        )}

        {/* Montant de l'avoir (pré-rempli au prix de vente, modifiable librement par le caissier ou gérant) */}
        <div className="bg-primary/10 border border-primary/20 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <span className="text-xs font-bold text-primary uppercase tracking-wider block">
              {mode === 'exchange_credit'
                ? "Montant de l'avoir crédité au client (au prix de vente ou saisi) :"
                : 'Montant à rembourser en espèces (modifiable) :'}
            </span>
            <div className="text-[0.68rem] text-text-muted font-medium flex items-center gap-2 flex-wrap">
              <span>Calcul au prix de vente : <strong>{formatPrice(computedLinesTotal)}</strong></span>
              {customTotalOverride !== null && customTotalOverride !== computedLinesTotal && (
                <button
                  type="button"
                  onClick={() => setCustomTotalOverride(null)}
                  className="text-primary font-bold hover:underline cursor-pointer"
                >
                  Réinitialiser au prix de vente
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <InputNumber
              size="large"
              min={0}
              disabled={totalSelectedQty === 0}
              value={effectiveReturnAmount}
              onChange={val => setCustomTotalOverride(val ?? 0)}
              formatter={v => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}
              parser={v => Number(String(v || '').replace(/\s+/g, '').replace(',', '.')) || 0}
              className="w-44 font-black text-primary"
            />
            <span className="text-sm font-black text-primary">FCFA</span>
          </div>
        </div>

        <div className="flex gap-3 pt-1">
          <Button onClick={onClose} disabled={submitting} className="flex-1">{t('s.annuler')}</Button>
          <Button
            type="primary"
            loading={submitting}
            onClick={handleConfirm}
            disabled={totalSelectedQty === 0}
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
