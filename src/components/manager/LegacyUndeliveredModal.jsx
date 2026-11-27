import React, { useMemo, useState } from 'react';
import Modal from '../common/Modal';
import { formatPrice, useStore } from '../../context/StoreContext';
import { useProducts, useStores } from '../../hooks';
import { createLegacyUndeliveredSale, hasSupabaseSession } from '../../services/supabaseData';
import {
  DeleteOutlined,
  PlusCircleOutlined,
  PlusOutlined,
  ShopOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { Button, Input, InputNumber, Select, message } from 'antd';

const LegacyUndeliveredModal = ({ open, onClose }) => {
  const { stores = [], activeStoreId } = useStores();
  const { allProducts = [] } = useProducts();
  const { refreshProducts, refreshSales } = useStore();

  const [storeId, setStoreId] = useState(() => activeStoreId || stores[0]?.id || '');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [amountDue, setAmountDue] = useState(0);
  const [pickerId, setPickerId] = useState(undefined);
  const [items, setItems] = useState([]); // [{ productId, name, price, quantity, physicalStock, stock }]
  const [submitting, setSubmitting] = useState(false);

  const effectiveStoreId = storeId || activeStoreId || stores[0]?.id || '';

  const storeProducts = useMemo(
    () => (allProducts || []).filter(p => String(p.storeId) === String(effectiveStoreId)),
    [allProducts, effectiveStoreId]
  );

  const productOptions = useMemo(() => {
    const selectedIds = new Set(items.map(i => String(i.productId)));
    return storeProducts
      .filter(p => !selectedIds.has(String(p.id)))
      .map(p => ({
        value: p.id,
        label: `${p.name} (Physique : ${p.physicalStock ?? p.stock ?? 0} | Théorique : ${p.stock ?? 0})`,
      }));
  }, [storeProducts, items]);

  if (!open) return null;

  const handleAddProduct = (pid) => {
    if (!pid) return;
    const prod = storeProducts.find(p => String(p.id) === String(pid));
    if (!prod) return;
    setItems(prev => [
      ...prev,
      {
        productId: prod.id,
        storeId: effectiveStoreId,
        name: prod.name,
        price: Number(prod.price || 0),
        quantity: 1,
        physicalStock: Number(prod.physicalStock ?? prod.stock ?? 0),
        stock: Number(prod.stock || 0),
      },
    ]);
    setPickerId(undefined);
  };

  const updateItem = (pid, patch) => {
    setItems(prev => prev.map(it => (String(it.productId) === String(pid) ? { ...it, ...patch } : it)));
  };

  const removeItem = (pid) => {
    setItems(prev => prev.filter(it => String(it.productId) !== String(pid)));
  };

  const totalAmount = items.reduce((s, i) => s + Number(i.price || 0) * Number(i.quantity || 0), 0);

  const handleSave = async () => {
    if (!invoiceNumber.trim()) {
      message.warning("Veuillez saisir l'ancien numéro de facture papier (ex : ANC-0104).");
      return;
    }
    if (!customerName.trim()) {
      message.warning('Veuillez indiquer le nom du client.');
      return;
    }
    if (items.length === 0) {
      message.warning('Veuillez sélectionner au moins un article restant à livrer.');
      return;
    }

    setSubmitting(true);
    try {
      const online = await hasSupabaseSession();
      if (!online) {
        throw new Error('Connexion requise pour enregistrer une reprise initiale en base.');
      }

      await createLegacyUndeliveredSale({
        invoiceNumber: invoiceNumber.trim(),
        invoiceDate,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        storeId: effectiveStoreId,
        amountDue: Number(amountDue || 0),
        items,
      });

      await Promise.all([
        refreshProducts ? refreshProducts() : Promise.resolve(),
        refreshSales ? refreshSales() : Promise.resolve(),
      ]);

      message.success(
        `Ancienne facture non livrée #${invoiceNumber.trim()} enregistrée ! Le Stock Théorique a été réservé sans modifier le Stock Physique ni la caisse du jour.`
      );
      setInvoiceNumber('');
      setCustomerName('');
      setCustomerPhone('');
      setAmountDue(0);
      setItems([]);
      onClose();
    } catch (err) {
      message.error(`Erreur : ${err?.message || 'Opération échouée'}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title="Reprise d'une ancienne facture non livrée (Mise en service)"
      width={680}
      onClose={() => !submitting && onClose()}
      footer={
        <div className="flex justify-end gap-2">
          <Button disabled={submitting} onClick={onClose}>Annuler</Button>
          <Button type="primary" loading={submitting} icon={<PlusCircleOutlined />} onClick={handleSave}>
            Enregistrer le non-livré (hors caisse)
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="bg-blue-500/10 border border-blue-500/25 rounded-xl p-3.5 text-xs text-text-secondary space-y-1">
          <div className="font-black text-blue-600 dark:text-blue-400 uppercase tracking-wider">
            Intégration d'une entreprise déjà en activité :
          </div>
          <p>
            Après avoir saisi le <strong>Stock Physique total présent au sol</strong> dans vos magasins, utilisez cet outil pour enregistrer les anciennes factures clients non encore retirées :
            la quantité est déduite <strong>uniquement du Stock Théorique vendable</strong> (le Stock Physique ne descendra que lorsque le magasinier livrera le client) et <strong>aucune espèce fictive n'est ajoutée à la caisse ni au chiffre d'affaires du jour</strong>.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="text-[0.68rem] font-bold text-text-muted uppercase block mb-1">
              <ShopOutlined className="mr-1" /> Magasin de retrait *
            </label>
            <Select
              className="w-full"
              value={effectiveStoreId}
              onChange={(val) => {
                setStoreId(val);
                setItems([]);
              }}
              options={stores.map(s => ({ value: s.id, label: s.name }))}
            />
          </div>
          <div>
            <label className="text-[0.68rem] font-bold text-text-muted uppercase block mb-1">
              Ancien N° Facture *
            </label>
            <Input
              placeholder="Ex : ANC-0104"
              value={invoiceNumber}
              onChange={e => setInvoiceNumber(e.target.value)}
            />
          </div>
          <div>
            <label className="text-[0.68rem] font-bold text-text-muted uppercase block mb-1">
              Date d'achat d'origine
            </label>
            <Input
              type="date"
              value={invoiceDate}
              onChange={e => setInvoiceDate(e.target.value)}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="text-[0.68rem] font-bold text-text-muted uppercase block mb-1">
              <UserOutlined className="mr-1" /> Nom du client *
            </label>
            <Input
              placeholder="Ex : M. NKOULOU"
              value={customerName}
              onChange={e => setCustomerName(e.target.value)}
            />
          </div>
          <div>
            <label className="text-[0.68rem] font-bold text-text-muted uppercase block mb-1">
              Téléphone client
            </label>
            <Input
              placeholder="Ex : 699000000"
              value={customerPhone}
              onChange={e => setCustomerPhone(e.target.value)}
            />
          </div>
          <div>
            <label className="text-[0.68rem] font-bold text-text-muted uppercase block mb-1">
              Reste à payer éventuel (0 si soldée)
            </label>
            <InputNumber
              min={0}
              className="w-full"
              value={amountDue}
              onChange={val => setAmountDue(val || 0)}
            />
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-[0.68rem] font-bold text-text-muted uppercase block">
            Articles restants à livrer au client
          </label>
          <Select
            showSearch
            value={pickerId}
            onChange={handleAddProduct}
            placeholder="Rechercher et ajouter un article de ce magasin..."
            optionFilterProp="label"
            options={productOptions}
            className="w-full"
            suffixIcon={<PlusOutlined />}
          />

          {items.length > 0 && (
            <div className="border border-black/10 dark:border-white/10 rounded-xl divide-y divide-black/5 dark:divide-white/5 overflow-hidden">
              {items.map(it => (
                <div key={it.productId} className="px-3 py-2 flex items-center justify-between gap-2 text-xs bg-black/[0.02] dark:bg-white/[0.02]">
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-text-heading truncate">{it.name}</div>
                    <div className="text-[0.65rem] text-text-muted">
                      Physique actuel : <strong>{it.physicalStock}</strong> • Théorique avant reprise : <strong>{it.stock}</strong>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[0.65rem] text-text-muted">Qté non livrée :</span>
                    <InputNumber
                      size="small"
                      min={1}
                      value={it.quantity}
                      onChange={val => updateItem(it.productId, { quantity: Math.max(1, parseInt(val, 10) || 1) })}
                      className="w-16"
                    />
                    <span className="text-[0.65rem] text-text-muted">P.U :</span>
                    <InputNumber
                      size="small"
                      min={0}
                      value={it.price}
                      onChange={val => updateItem(it.productId, { price: Math.max(0, Number(val || 0)) })}
                      className="w-24"
                    />
                    <button
                      type="button"
                      onClick={() => removeItem(it.productId)}
                      className="p-1 text-red-500 hover:bg-red-500/10 rounded cursor-pointer"
                    >
                      <DeleteOutlined />
                    </button>
                  </div>
                </div>
              ))}
              <div className="px-3 py-2 bg-primary/5 flex justify-between items-center text-xs font-bold">
                <span>Valeur totale des articles repris :</span>
                <span className="text-primary font-black">{formatPrice(totalAmount)}</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};

export default LegacyUndeliveredModal;

