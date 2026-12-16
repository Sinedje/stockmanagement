import React, { useEffect, useState } from 'react';
import Modal from '../common/Modal';
import DateField from '../common/DateField';
import { formatPrice, useStore } from '../../context/StoreContext';
import { useAuth } from '../../context/AuthContext';
import { useCustomers, useStores } from '../../hooks';
import { createLegacyReceivableSale, hasSupabaseSession } from '../../services/supabaseData';
import { WalletOutlined } from '@ant-design/icons';
import { Button, Input, InputNumber, Select, message } from 'antd';

const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Saisie d'une ancienne créance client (reprise de l'existant pour une entreprise déjà en activité).
 * - Ne touche NI au stock théorique NI au stock physique (marchandise déjà livrée avant l'app).
 * - N'ajoute aucune vente fictive au chiffre d'affaires ni à la caisse du jour.
 * - Apparaît immédiatement dans Créances / Suivi des factures et peut être encaissée via « Payer ».
 */
const LegacyReceivableModal = ({ open, onClose }) => {
  const { currentUser } = useAuth();
  const { stores = [], activeStoreId } = useStores();
  const { customers = [] } = useCustomers();
  const { refreshSales } = useStore();

  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(todayYmd);
  const [storeId, setStoreId] = useState(activeStoreId || stores[0]?.id || null);
  const [selectedCustomerId, setSelectedCustomerId] = useState(null);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [description, setDescription] = useState('');
  const [totalAmount, setTotalAmount] = useState(0);
  const [amountPaid, setAmountPaid] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStoreId((prev) => prev || activeStoreId || stores[0]?.id || null);
    setInvoiceNumber((prev) => prev || `CRE-${String(Date.now()).slice(-4)}`);
  }, [open, activeStoreId, stores]);

  if (!open) return null;

  const due = Math.max(0, Number(totalAmount || 0) - Number(amountPaid || 0));

  const handleSelectCustomer = (cid) => {
    setSelectedCustomerId(cid || null);
    if (!cid) return;
    const found = customers.find((c) => String(c.id) === String(cid));
    if (found) {
      setCustomerName(found.name || '');
      setCustomerPhone(found.phone || '');
    }
  };

  const resetForm = () => {
    setInvoiceNumber(`CRE-${String(Date.now()).slice(-4)}`);
    setInvoiceDate(todayYmd());
    setSelectedCustomerId(null);
    setCustomerName('');
    setCustomerPhone('');
    setDescription('');
    setTotalAmount(0);
    setAmountPaid(0);
  };

  const handleSubmit = async () => {
    if (!invoiceNumber.trim()) {
      message.warning("Indiquez le numéro ou la référence de l'ancienne facture.");
      return;
    }
    if (!customerName.trim()) {
      message.warning('Indiquez le nom du client débiteur.');
      return;
    }
    if (!storeId) {
      message.warning('Choisissez le magasin concerné.');
      return;
    }
    if (due <= 0) {
      message.warning('Le reste à recouvrer (créance) doit être supérieur à 0 FCFA.');
      return;
    }

    setSubmitting(true);
    try {
      if (!(await hasSupabaseSession())) {
        throw new Error('Connexion serveur requise pour enregistrer une reprise de créance.');
      }
      await createLegacyReceivableSale({
        invoiceNumber: invoiceNumber.trim(),
        invoiceDate,
        customerId: selectedCustomerId,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        storeId,
        description: description.trim(),
        totalAmount: Number(totalAmount || 0),
        amountPaid: Number(amountPaid || 0),
        createdBy: currentUser?.name ? `Reprise (${currentUser.name})` : 'REPRISE CRÉANCE',
      });
      if (refreshSales) await refreshSales();
      message.success(
        `Ancienne créance #${invoiceNumber.trim()} (${formatPrice(due)}) enregistrée sans impacter le stock ni la caisse du jour.`
      );
      resetForm();
      onClose();
    } catch (err) {
      message.error(err.message || "Erreur lors de l'enregistrement de la créance.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title="Reprise d'une ancienne créance client"
      width={620}
      onClose={() => !submitting && onClose()}
      footer={
        <div className="flex justify-end gap-2 w-full">
          <Button onClick={onClose} disabled={submitting}>
            Annuler
          </Button>
          <Button
            type="primary"
            icon={<WalletOutlined />}
            loading={submitting}
            onClick={handleSubmit}
          >
            Enregistrer la créance ({formatPrice(due)})
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl bg-blue-500/10 border border-blue-500/25 p-3 text-xs text-text-secondary leading-relaxed">
          Utilisez cet outil pour enregistrer les <strong>créances antérieures</strong> déjà existantes dans votre entreprise :
          <br />• <strong>Aucun impact sur le stock</strong> (marchandise déjà livrée) ;
          <br />• <strong>Aucun faux chiffre d'affaires ni espèces fictives</strong> ajoutés à la caisse du jour ;
          <br />• Dès que le client viendra régler tout ou partie, le paiement s'encaissera normalement en caisse via le bouton <strong>Payer</strong>.
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[0.68rem] font-bold uppercase tracking-wider text-text-muted block mb-1">
              N° / Réf. ancienne facture *
            </label>
            <Input
              value={invoiceNumber}
              onChange={(e) => setInvoiceNumber(e.target.value)}
              placeholder="Ex : ANC-2026-045 ou CRE-1024"
            />
          </div>
          <div>
            <label className="text-[0.68rem] font-bold uppercase tracking-wider text-text-muted block mb-1">
              Date d'origine de la facture
            </label>
            <DateField value={invoiceDate} onChange={setInvoiceDate} className="w-full" />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[0.68rem] font-bold uppercase tracking-wider text-text-muted block mb-1">
              Magasin concerné *
            </label>
            <Select
              className="w-full"
              value={storeId ? String(storeId) : undefined}
              onChange={(v) => setStoreId(v)}
              options={stores.map((s) => ({ value: String(s.id), label: `🏪 ${s.name}` }))}
            />
          </div>
          <div>
            <label className="text-[0.68rem] font-bold uppercase tracking-wider text-text-muted block mb-1">
              Client existant (optionnel)
            </label>
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              className="w-full"
              placeholder="Sélectionner un client connu…"
              value={selectedCustomerId ? String(selectedCustomerId) : undefined}
              onChange={handleSelectCustomer}
              options={customers.map((c) => ({
                value: String(c.id),
                label: `${c.name}${c.phone ? ` (${c.phone})` : ''}`,
              }))}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[0.68rem] font-bold uppercase tracking-wider text-text-muted block mb-1">
              Nom du client *
            </label>
            <Input
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Nom complet du client"
            />
          </div>
          <div>
            <label className="text-[0.68rem] font-bold uppercase tracking-wider text-text-muted block mb-1">
              Téléphone du client
            </label>
            <Input
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="Ex : 690 00 00 00"
            />
          </div>
        </div>

        <div>
          <label className="text-[0.68rem] font-bold uppercase tracking-wider text-text-muted block mb-1">
            Motif / Détail des articles (optionnel)
          </label>
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Ex : Solde facture carreaux 60x60 du mois de novembre"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className="text-[0.68rem] font-bold uppercase tracking-wider text-text-muted block mb-1">
              Montant total facture (FCFA) *
            </label>
            <InputNumber
              className="w-full"
              min={0}
              step={500}
              value={totalAmount}
              onChange={(v) => setTotalAmount(v ?? 0)}
            />
          </div>
          <div>
            <label className="text-[0.68rem] font-bold uppercase tracking-wider text-text-muted block mb-1">
              Déjà payé auparavant (FCFA)
            </label>
            <InputNumber
              className="w-full"
              min={0}
              max={Number(totalAmount || 0)}
              step={500}
              value={amountPaid}
              onChange={(v) => setAmountPaid(v ?? 0)}
            />
          </div>
          <div className="rounded-xl bg-red-500/10 border border-red-500/25 px-3 py-2 text-right">
            <div className="text-[0.62rem] font-bold uppercase tracking-wider text-red-600 dark:text-red-400">
              Reste à recouvrer
            </div>
            <div className="text-base font-black text-red-600 dark:text-red-400 tabular-nums">
              {formatPrice(due)}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default LegacyReceivableModal;
