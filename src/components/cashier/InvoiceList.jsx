import { useT } from '../../i18n/I18nContext';
import Modal from '../common/Modal';
import React, { useState } from 'react';
import { formatPrice } from '../../context/StoreContext';
import { useSales, useStores, useUsers } from '../../hooks';
import { useAuth } from '../../context/AuthContext';
import { CarOutlined, CloseCircleOutlined, ExclamationCircleOutlined, EyeOutlined, FileTextOutlined, PrinterOutlined, ReloadOutlined, SearchOutlined, SwapOutlined } from '@ant-design/icons';
import { Button, Popconfirm, message, Tooltip, Tag, InputNumber, Select, Segmented } from 'antd';
import ReceiptView from './ReceiptView';
import PrintSettingsModal from './PrintSettingsModal';
import RepatriateModal from '../common/RepatriateModal';
import { isCancellationExpired } from '../../utils/cancellationPolicy';
import {
  getBillingStoreId,
  getItemRemainingQty,
  getRepatriatableItems,
  getRepatriatedWaitingDays,
  isRepatriatedOverdue,
  isRepatriatedWaitingClient,
  PICKUP_ALERT_DAYS,
} from '../../utils/repatriationRules';
import { SettingOutlined } from '@ant-design/icons';
import ReturnModal from './ReturnModal';

const InvoicePaymentModal = ({ sale, onClose }) => {
  const t = useT();
  const { recordInvoicePayment } = useSales();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('Espèces');

  const handlePay = () => {
    const val = parseFloat(amount) || 0;
    if (val <= 0 || val > sale.amountDue) {
      message.error("Montant invalide.");
      return;
    }
    recordInvoicePayment(sale.id, val, method);
    message.success("Paiement enregistré avec succès.");
    onClose();
  };

  return (
    <Modal onClose={onClose} footer={null} title={`Paiement facture ${sale.invoiceNumber}`}>
      <div className="space-y-5 pt-4">
        <div className="bg-black/5 dark:bg-white/5 p-4 rounded-xl space-y-2 text-sm">
          <div className="flex justify-between font-bold">
            <span className="text-text-muted">{t('s.total_facture_3')}</span> <span className="text-text-heading">{formatPrice(sale.total)}</span>
          </div>
          <div className="flex justify-between font-bold text-emerald-500">
            <span>{t('s.deja_paye')}</span> <span>{formatPrice(sale.amountPaid ?? sale.total)}</span>
          </div>
          <div className="flex justify-between font-black text-red-500 text-lg pt-2 border-t border-black/10 dark:border-white/10 mt-2">
            <span>{t('s.reste_a_solder')}</span> <span>{formatPrice(sale.amountDue || 0)}</span>
          </div>
        </div>
        
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-semibold text-text-muted uppercase tracking-widest block">
              {t('s.montant_verse_aujourd_hui')}
            </label>
            <button
              type="button"
              onClick={() => setAmount(sale.amountDue)}
              className="text-[0.7rem] font-bold text-primary hover:underline cursor-pointer"
            >
              Tout solder ({formatPrice(sale.amountDue)})
            </button>
          </div>
          <input
            type="number"
            min={1}
            max={sale.amountDue}
            step="any"
            value={amount ?? ''}
            onChange={e => setAmount(e.target.value === '' ? '' : parseFloat(e.target.value))}
            placeholder={`Ex : ${sale.amountDue}`}
            className="w-full bg-white dark:bg-black/20 border-2 border-primary/40 focus:border-primary rounded-xl px-4 py-3.5 text-text-heading font-black text-2xl tracking-tight focus:outline-none transition-colors"
          />
          {Number(amount) > 0 && (
            <div className="mt-2.5 py-2.5 px-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-between">
              <span className="text-xs font-bold text-emerald-600 uppercase tracking-wider">Montant saisi :</span>
              <span className="text-xl font-black text-emerald-600">{formatPrice(Number(amount))}</span>
            </div>
          )}
        </div>
        <div>
          <label className="text-xs font-semibold text-text-muted uppercase tracking-widest block mb-2">{t('s.mode')}</label>
          <Select
            className="w-full" size="large" value={method} onChange={setMethod}
            options={[
              { value: 'Espèces', label: 'Paiement Espèces' },
              { value: 'Banque', label: 'Banque' },
              { value: 'Paiement Électronique', label: 'Paiement Électronique' },
            ]}
          />
        </div>
        <div className="flex gap-3 pt-2">
          <Button className="flex-1" onClick={onClose}>{t('s.annuler')}</Button>
          <Button type="primary" className="flex-1 bg-primary border-none text-white" onClick={handlePay}>{t('s.valider_le_paiement')}</Button>
        </div>
      </div>
    </Modal>
  );
};


const InvoiceList = () => {
  const t = useT();
  const { sales, allSales = [], cancelSale, deliverPartial } = useSales();
  const { stores = [], activeStoreId } = useStores();
  const { users = [] } = useUsers();
  const { currentUser } = useAuth();
  const [selectedSale, setSelectedSale] = useState(null);
  const [returnSale, setReturnSale] = useState(null);
  const [paymentSale, setPaymentSale] = useState(null);
  const [repatriateSale, setRepatriateSale] = useState(null);
  const [handoverSale, setHandoverSale] = useState(null);
  const [handoverSubmitting, setHandoverSubmitting] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [showPrintSettings, setShowPrintSettings] = useState(false);
  const [scope, setScope] = useState('mine'); // 'mine' | 'boutique_parcels' | 'all'

  const myBoutiqueId = currentUser?.storeId || activeStoreId;

  // Factures ayant un colis rapatrié en attente de retrait dans cette boutique (ou sur mes factures)
  const boutiqueParcelSales = allSales.filter(
    (s) =>
      s.status !== 'cancelled' &&
      s.type !== 'return' &&
      (s.items || []).some(
        (it) =>
          isRepatriatedWaitingClient(it) &&
          (!myBoutiqueId || String(it.storeId || s.storeId) === String(myBoutiqueId) || s.cashier === currentUser?.name)
      )
  );
  const overdueParcelSales = boutiqueParcelSales.filter((s) =>
    (s.items || []).some((it) => isRepatriatedOverdue(it, s))
  );

  // Factures du caissier connecté, colis en boutique, ou recherche globale
  const mySales = sales.filter(s => s.cashier === currentUser?.name);
  const baseSales =
    scope === 'all'
      ? allSales
      : scope === 'boutique_parcels'
        ? boutiqueParcelSales
        : mySales;

  // Filtrer par numéro de facture ou nom client, puis trier strictement par date décroissante (plus récentes en haut)
  const filteredSales = baseSales
    .filter(s => 
      !searchTerm.trim() ||
      s.invoiceNumber?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      s.customerName?.toLowerCase().includes(searchTerm.toLowerCase())
    )
    .sort((a, b) => {
      const diff = new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime();
      if (diff !== 0) return diff;
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    });

  const handleCancel = async (sale) => {
    try {
      await cancelSale(sale.id);
      message.success(`La facture ${sale.invoiceNumber} a été annulée avec succès.`);
    } catch (err) {
      message.error(err.message);
    }
  };

  const handleConfirmHandover = async () => {
    if (!handoverSale) return;
    const waitingItems = (handoverSale.items || []).filter(
      (it) =>
        isRepatriatedWaitingClient(it) &&
        (!myBoutiqueId || String(it.storeId || handoverSale.storeId) === String(myBoutiqueId))
    );
    if (waitingItems.length === 0) return;

    const byStore = {};
    waitingItems.forEach((it) => {
      const sId = it.storeId || handoverSale.storeId;
      if (!byStore[sId]) byStore[sId] = [];
      byStore[sId].push({
        itemId: it.id,
        productId: it.productId || it.id,
        qtyNow: getItemRemainingQty(it),
      });
    });

    setHandoverSubmitting(true);
    try {
      for (const [sId, deliveries] of Object.entries(byStore)) {
        await deliverPartial(handoverSale.id, sId, deliveries);
      }
      message.success(`Colis remis au client sur la facture #${handoverSale.invoiceNumber} !`);
      setHandoverSale(null);
    } catch (err) {
      message.error(`Erreur lors de la remise au client : ${err.message}`);
    } finally {
      setHandoverSubmitting(false);
    }
  };

  if (mySales.length === 0 && allSales.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 opacity-40 gap-4">
        <FileTextOutlined style={{ fontSize: 48 }} className="text-text-muted" />
        <p className="text-text-secondary font-semibold">{t('s.aucune_facture_etablie_pour_le_moment')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Barre de recherche + sélecteur de périmètre */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <SearchOutlined style={{ fontSize: 18 }} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted opacity-50" />
          <input
            className="w-full bg-bg-secondary border border-black/10 dark:border-white/10 rounded-xl pl-11 pr-4 py-3 text-[0.9rem] text-text-heading placeholder-text-muted/40 focus:outline-none focus:border-primary/50 transition-all shadow-sm"
            placeholder={t('s.rechercher_par_n_facture_ou_client')}
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button icon={<SettingOutlined />} onClick={() => setShowPrintSettings(true)}>Réglages impression</Button>
          <Segmented
            value={scope}
            onChange={setScope}
            options={[
              { value: 'mine', label: 'Mes factures' },
              {
                value: 'boutique_parcels',
                label: `Colis en boutique (${boutiqueParcelSales.length}${overdueParcelSales.length > 0 ? ` • ⚠ ${overdueParcelSales.length}` : ''})`,
              },
              { value: 'all', label: 'Toutes les factures (Échange / Règlement)' },
            ]}
          />
        </div>
        {showPrintSettings && <PrintSettingsModal onClose={() => setShowPrintSettings(false)} />}
      </div>

      {overdueParcelSales.length > 0 && (
        <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-red-700 dark:text-red-300">
            <strong>⚠ Alerte délai 7 jours :</strong> {overdueParcelSales.length} colis rapatrié(s) en boutique n'ont pas été retirés par le client depuis 7 jours ou plus.
          </div>
          <Button size="small" danger onClick={() => setScope('boutique_parcels')}>
            Voir les colis à relancer
          </Button>
        </div>
      )}

      {/* Tableau des factures */}
      <div className="glass-panel rounded-xl p-4 overflow-hidden shadow-2xl">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-black/5 dark:bg-white/5 border-b border-black/5 dark:border-white/5">
              <th className="px-6 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted">{t('s.n_facture')}</th>
              <th className="px-6 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted">{t('s.date_heure')}</th>
              <th className="px-6 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted">{t('s.client')}</th>
              <th className="px-6 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted">{t('s.statut')}</th>
              <th className="px-6 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted text-right">{t('s.total')}</th>
              <th className="px-6 py-4 text-[0.65rem] font-semibold uppercase tracking-widest text-text-muted text-center">{t('s.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black/5 dark:divide-white/5">
            {filteredSales.map(sale => (
              <tr key={sale.id} className={`transition-colors group ${sale.status === 'cancelled' ? 'bg-red-500/5 opacity-60' : 'hover:bg-black/[0.02] dark:hover:bg-white/[0.03]'}`}>
                <td className="px-6 py-4">
                  <div className="flex flex-col gap-1">
                    <span className={`font-semibold tracking-widest px-2 py-1 rounded-lg text-[0.75rem] w-fit ${
                      sale.type === 'return'
                        ? 'text-orange-600 dark:text-orange-400 bg-orange-500/15'
                        : 'text-primary bg-primary/10'
                    }`}>
                      {sale.invoiceNumber}
                    </span>
                    {sale.type === 'return' && (
                      <span className="text-[0.6rem] font-bold text-orange-500 uppercase">
                        Retour / Avoir {sale.originalInvoiceNumber ? `sur #${sale.originalInvoiceNumber}` : ''}
                      </span>
                    )}
                    {sale.status === 'cancelled' && <span className="text-[0.6rem] font-semibold text-red-500 uppercase">{t('s.annulee')}</span>}
                  </div>
                </td>
                <td className="px-6 py-4">
                  <div className="text-[0.85rem] font-bold text-text-heading">
                    {new Date(sale.date).toLocaleDateString('fr-FR')}
                  </div>
                  <div className="text-[0.7rem] text-text-muted">
                    {new Date(sale.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                  </div>
                </td>
                <td className="px-6 py-4">
                  <div className="text-[0.85rem] font-semibold text-text-secondary truncate max-w-[150px]">
                    {sale.customerName || 'CLIENT DIVERS'}
                  </div>
                  {sale.customerPhone && <div className="text-[0.7rem] text-text-muted">{sale.customerPhone}</div>}
                </td>
                <td className="px-6 py-4">
                  <div className="flex flex-col gap-1 items-start">
                    {(!sale.paymentStatus || sale.paymentStatus === 'fully_paid') ? (
                      <Tag color="success" className="font-bold border-none m-0 rounded-lg">{t('s.soldee')}</Tag>
                    ) : sale.paymentStatus === 'partial' ? (
                      <Tag color="warning" className="font-bold border-none m-0 rounded-lg">🟡 PARTIEL</Tag>
                    ) : (
                      <Tag color="error" className="font-bold border-none m-0 rounded-lg">{t('s.impayee')}</Tag>
                    )}
                    {(sale.amountDue > 0) && (
                      <span className="text-[0.65rem] font-semibold text-red-500 bg-red-500/10 px-1.5 py-0.5 rounded mt-1">Reste: {formatPrice(sale.amountDue)}</span>
                    )}
                    {sale.status !== 'cancelled' && sale.type !== 'return' && (() => {
                      const waitingItems = (sale.items || []).filter((it) => isRepatriatedWaitingClient(it));
                      if (waitingItems.length === 0) return null;
                      const maxDays = Math.max(...waitingItems.map((it) => getRepatriatedWaitingDays(it, sale)));
                      const overdue = maxDays >= PICKUP_ALERT_DAYS;
                      return (
                        <Tag
                          color={overdue ? 'error' : 'blue'}
                          className="font-bold border-none m-0 rounded-lg text-[0.65rem]"
                        >
                          {overdue ? `⚠ En boutique • ${maxDays} j (+7j)` : `📦 En boutique • ${maxDays} j`}
                        </Tag>
                      );
                    })()}
                  </div>
                </td>
                <td className="px-6 py-4 text-right font-black text-text-heading text-[0.9rem]">
                  {formatPrice(sale.total)}
                </td>
                <td className="px-6 py-4">
                  <div className="flex items-center justify-center gap-2">
                    <button 
                      className="h-9 w-9 flex items-center justify-center rounded-lg bg-primary/10 text-primary hover:bg-primary hover:text-white transition-all duration-300"
                      onClick={() => setSelectedSale(sale)}
                      title={t('s.voir_la_facture')}
                    >
                      <EyeOutlined style={{ fontSize: 18 }} />
                    </button>
                    {sale.status !== 'cancelled' && sale.amountDue > 0 && (
                      <button 
                        className="h-9 px-3 flex items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500 hover:text-white transition-all duration-300 text-[0.7rem] font-semibold tracking-widest uppercase"
                        onClick={() => setPaymentSale(sale)}
                        title={t('s.enregistrer_un_paiement')}
                      >
                        Payer
                      </button>
                    )}
                    {sale.status !== 'cancelled' && sale.type !== 'return' && (() => {
                      const billingId = getBillingStoreId(sale, users);
                      const isLocked = (sale.paymentStatus === 'unpaid' || sale.paymentStatus === 'partial') && !sale.deliveryUnlocked;
                      // Seule la caisse émettrice ou la caisse de la boutique de facturation est concernée par le déplacement interne
                      const isConcernedCashier =
                        sale.cashier === currentUser?.name ||
                        (myBoutiqueId && String(billingId) === String(myBoutiqueId));
                      const canRepatriateHere =
                        isConcernedCashier &&
                        !isLocked &&
                        getRepatriatableItems(sale, users, { destStoreId: billingId }).length > 0;
                      const hasParcelHere = !isLocked && (sale.items || []).some(
                        (it) =>
                          isRepatriatedWaitingClient(it) &&
                          (!myBoutiqueId || String(it.storeId || sale.storeId) === String(myBoutiqueId))
                      );
                      return (
                        <>
                          {canRepatriateHere && (
                            <Tooltip title="Déplacement interne : ramener la marchandise vers la boutique (sans marquer Livré)">
                              <button
                                className="h-9 px-2.5 flex items-center gap-1.5 justify-center rounded-lg bg-blue-600/15 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition-all duration-300 text-[0.68rem] font-bold whitespace-nowrap"
                                onClick={() => setRepatriateSale(sale)}
                              >
                                <SwapOutlined style={{ fontSize: 14 }} />
                                <span>Déplacement interne</span>
                              </button>
                            </Tooltip>
                          )}
                          {hasParcelHere && (
                            <Tooltip title="Remettre le colis rapatrié au client (passe à Livré)">
                              <button
                                className="h-9 px-2.5 flex items-center gap-1.5 justify-center rounded-lg bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white transition-all duration-300 text-[0.68rem] font-bold whitespace-nowrap"
                                onClick={() => setHandoverSale(sale)}
                              >
                                <CarOutlined style={{ fontSize: 14 }} />
                                <span>Remettre client</span>
                              </button>
                            </Tooltip>
                          )}
                        </>
                      );
                    })()}
                    {sale.status !== 'cancelled' && sale.type !== 'return' && (
                      <div className="flex items-center gap-2">
                        {!isCancellationExpired(sale) && (sale.cashier === currentUser?.name || ['manager', 'ceo', 'admin'].includes(currentUser?.role)) && (
                          <Popconfirm
                            title={t('s.annuler_cette_facture')}
                            description={t('s.cette_action_est_irreversible')}
                            onConfirm={() => handleCancel(sale)}
                            okText={t('s.oui')}
                            cancelText={t('s.non')}
                            icon={<ExclamationCircleOutlined style={{ color: 'red' }} />}
                          >
                            <button 
                              className="h-9 w-9 flex items-center justify-center rounded-lg bg-red-500/10 text-red-500 hover:bg-red-500 hover:text-white transition-all duration-300"
                              title={t('s.annuler_la_facture')}
                            >
                              <CloseCircleOutlined style={{ fontSize: 18 }} />
                            </button>
                          </Popconfirm>
                        )}

                        <button 
                          className="h-9 w-9 flex items-center justify-center rounded-lg bg-orange-500/10 text-orange-500 hover:bg-orange-500 hover:text-white transition-all duration-300"
                          onClick={() => setReturnSale(sale)}
                          title={t('s.retourner_echanger')}
                        >
                          <ReloadOutlined style={{ fontSize: 18 }} />
                        </button>
                      </div>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        
        {filteredSales.length === 0 && (
          <div className="py-12 text-center opacity-30 text-sm font-semibold">
            {t('s.aucun_resultat_correspondant_a_votre_recherc')}
          </div>
        )}
      </div>

      {selectedSale && (
        <ReceiptView sale={selectedSale} onClose={() => setSelectedSale(null)} />
      )}

      {returnSale && (
        <ReturnModal sale={returnSale} onClose={() => setReturnSale(null)} />
      )}

      {paymentSale && (
        <InvoicePaymentModal sale={paymentSale} onClose={() => setPaymentSale(null)} />
      )}

      <RepatriateModal
        open={Boolean(repatriateSale)}
        sale={repatriateSale}
        onClose={() => setRepatriateSale(null)}
      />

      {handoverSale && (
        <Modal
          title={`Remise du colis au client — #${handoverSale.invoiceNumber}`}
          width={520}
          onClose={() => !handoverSubmitting && setHandoverSale(null)}
          footer={
            <div className="flex justify-end gap-2 w-full">
              <Button onClick={() => setHandoverSale(null)} disabled={handoverSubmitting}>
                Annuler
              </Button>
              <Button
                type="primary"
                icon={<CarOutlined />}
                loading={handoverSubmitting}
                onClick={handleConfirmHandover}
                className="bg-emerald-600 hover:bg-emerald-700 border-none font-bold"
              >
                Confirmer la remise au client (Livré)
              </Button>
            </div>
          }
        >
          <div className="space-y-3 text-xs">
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-3 text-text-secondary leading-relaxed">
              Le client <strong>{handoverSale.customerName || 'Passager'}</strong> récupère physiquement son colis en boutique. Le stock physique de la boutique sera déduit et la ligne passera à <strong>LIVRÉ</strong>.
            </div>
            <div className="space-y-1.5">
              {(handoverSale.items || [])
                .filter(
                  (it) =>
                    isRepatriatedWaitingClient(it) &&
                    (!myBoutiqueId || String(it.storeId || handoverSale.storeId) === String(myBoutiqueId))
                )
                .map((it, idx) => {
                  const origName = it.originStoreId
                    ? stores.find((st) => String(st.id) === String(it.originStoreId))?.name
                    : null;
                  return (
                    <div
                      key={idx}
                      className="flex items-center justify-between rounded-lg border border-black/10 dark:border-white/10 px-3 py-2 bg-bg-card"
                    >
                      <div>
                        <div className="font-bold text-text-heading">{it.name}</div>
                        {origName && <div className="text-[0.68rem] text-text-muted">Rapatrié depuis {origName}</div>}
                      </div>
                      <Tag color="success" className="m-0 font-bold">
                        Qté : {getItemRemainingQty(it)}
                      </Tag>
                    </div>
                  );
                })}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

export default InvoiceList;
