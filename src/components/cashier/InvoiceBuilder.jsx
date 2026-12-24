import { useT } from '../../i18n/I18nContext';
import React, { useState, useMemo } from 'react';
import { formatPrice } from '../../context/StoreContext';
import Modal from '../common/Modal';
import { BankOutlined, CheckCircleOutlined, CreditCardOutlined, DeleteOutlined, FileTextOutlined, MobileOutlined, MoneyCollectOutlined, PhoneOutlined, PrinterOutlined, SearchOutlined, ShopOutlined, UserOutlined, WalletOutlined, WarningOutlined } from '@ant-design/icons';
import { Button, Switch, Tag, message as antMessage } from 'antd';
import ReceiptView from './ReceiptView';
import PrintSettingsModal from './PrintSettingsModal';
import { SettingOutlined } from '@ant-design/icons';

/* ── Editable price cell with local state ── */
const PriceInput = ({ value, minPrice, onChange, isFlexiblePrice }) => {
  const t = useT();
  const [raw, setRaw] = useState(String(value));
  const numValue = parseFloat(raw);
  const belowMin = !isFlexiblePrice && minPrice > 0 && !isNaN(numValue) && numValue < minPrice;

  return (
    <div className="flex flex-col items-end gap-0.5">
      <input
        type="number"
        min={0}
        className={`w-28 text-right bg-white dark:bg-black/20 border rounded-lg px-2 py-1 font-black focus:outline-none transition-colors
          ${belowMin ? 'border-amber-500/80 bg-amber-500/10 text-amber-600 dark:text-amber-400 focus:border-amber-500 ring-1 ring-amber-500/30' : 'border-black/15 dark:border-white/10 text-primary focus:border-primary/50'}`}
        value={raw}
        onChange={e => {
          setRaw(e.target.value);
          const num = parseFloat(e.target.value);
          if (!isNaN(num) && num >= 0) {
            onChange(num);
          }
        }}
        onBlur={() => {
          const num = parseFloat(raw);
          const safeNum = isNaN(num) || num < 0 ? (minPrice || 0) : num;
          setRaw(String(safeNum));
          onChange(safeNum);
        }}
      />
      {belowMin && (
        <span className="text-[0.62rem] text-amber-600 dark:text-amber-400 font-bold flex items-center gap-1 bg-amber-500/10 px-1 rounded">
          <WarningOutlined style={{ fontSize: 9 }} /> &lt; min {formatPrice(minPrice)}
        </span>
      )}
      {!belowMin && !isFlexiblePrice && minPrice > 0 && (
        <span className="text-[0.55rem] text-text-muted opacity-40">min {formatPrice(minPrice)}</span>
      )}
      {isFlexiblePrice && (
        <span className="text-[0.55rem] text-primary opacity-60">{t('s.prix_libre')}</span>
      )}
    </div>
  );
};

/* ── Payment Modal (with optional account balance) ── */
const PaymentModal = ({ total, invoiceNumber, onPay, onClose, customerBalance = 0 }) => {
  const t = useT();
  const [useAccount, setUseAccount] = useState(false);
  const [isPartial, setIsPartial] = useState(false);
  const [initialPayment, setInitialPayment] = useState('');
  const [selectedMethod, setSelectedMethod] = useState('Espèces');
  const [isMixed, setIsMixed] = useState(false);
  const [splitAmounts, setSplitAmounts] = useState({
    'Espèces': '',
    'Banque': '',
    'Paiement Électronique': '',
  });
  const [immediateDelivery, setImmediateDelivery] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const canUseAccount = customerBalance > 0;
  const accountUsed = useAccount ? Math.min(customerBalance, total) : 0;
  const remainingAfterAccount = Math.max(0, total - accountUsed);

  const splitSum = Object.values(splitAmounts).reduce((s, v) => s + (parseFloat(v) || 0), 0);
  const targetCashTotal = isPartial && initialPayment !== ''
    ? Math.max(0, parseFloat(initialPayment) || 0)
    : remainingAfterAccount;
  const cashToPay = isMixed ? splitSum : targetCashTotal;
  const debt = Math.max(0, remainingAfterAccount - cashToPay);
  const splitRemainingToAllocate = Math.round((targetCashTotal - splitSum) * 100) / 100;

  const handlePayMethod = (method) => {
    if (isSubmitting) return;

    if (isMixed && (!useAccount || remainingAfterAccount > 0)) {
      const splits = Object.entries(splitAmounts)
        .map(([m, v]) => ({ method: m, amount: Math.round((parseFloat(v) || 0) * 100) / 100 }))
        .filter((x) => x.amount > 0);
      if (splits.length === 0) {
        antMessage.warning('Veuillez saisir au moins un montant dans les modes de paiement.');
        return;
      }
      if (splitSum > remainingAfterAccount + 0.01) {
        antMessage.error(`Le total réparti (${formatPrice(splitSum)}) dépasse le montant à encaisser (${formatPrice(remainingAfterAccount)}).`);
        return;
      }
      setIsSubmitting(true);
      const isCredit = debt > 0;
      const grantDelivery = isCredit ? immediateDelivery : false;
      onPay('Mixte', useAccount ? accountUsed : 0, splitSum, grantDelivery, splits);
      return;
    }

    setIsSubmitting(true);
    const paymentAmount = isPartial && initialPayment !== '' ? cashToPay : null;
    const isCredit = debt > 0;
    const grantDelivery = isCredit ? immediateDelivery : false;

    if (useAccount && remainingAfterAccount <= 0) {
      onPay(null, accountUsed, null, false, null);
    } else if (useAccount) {
      onPay(method || 'Espèces', accountUsed, paymentAmount, grantDelivery, null);
    } else {
      onPay(method, 0, paymentAmount, grantDelivery, null);
    }
  };

  return (
    <Modal
      title={t('s.encaisser')}
      onClose={onClose}
      onOk={isSubmitting ? undefined : () => handlePayMethod(selectedMethod)}
    >
      <div className="mb-6">
        <div className="bg-primary/5 border border-primary/20 rounded-2xl p-6 text-center">
          <span className="text-[0.8rem] font-bold text-text-secondary uppercase tracking-widest mb-1 block">{t('s.montant_a_payer')}</span>
          <span className="text-4xl font-black text-primary tracking-tighter">{formatPrice(total)}</span>
        </div>
      </div>

      <div className="flex items-center justify-center gap-2 mb-5 px-4 py-2.5 bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl">
        <FileTextOutlined style={{ fontSize: 14 }} className="text-primary opacity-70" />
        <span className="text-[0.75rem] text-text-secondary font-semibold">{t('s.facture_n')}</span>
        <span className="text-[1rem] font-black text-primary tracking-widest">{invoiceNumber}</span>
      </div>

      {/* Customer Balance Option */}
      {canUseAccount && (
        <div
          className={`mb-5 p-4 rounded-2xl border-2 cursor-pointer transition-all ${useAccount
              ? 'border-emerald-500 bg-emerald-500/10'
              : 'border-black/10 dark:border-white/10 bg-black/5 dark:bg-white/5 hover:border-emerald-400/50'
            }`}
          onClick={() => setUseAccount(v => !v)}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors ${useAccount ? 'bg-emerald-500 text-white' : 'bg-emerald-500/10 text-emerald-500'
                }`}>
                <WalletOutlined style={{ fontSize: 18 }} />
              </div>
              <div>
                <div className="text-sm font-semibold text-text-heading">{t('s.utiliser_le_solde_client')}</div>
                <div className="text-xs text-emerald-600 font-bold">
                  {formatPrice(customerBalance)} disponible
                </div>
              </div>
            </div>
            <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${useAccount ? 'border-emerald-500 bg-emerald-500' : 'border-black/20 dark:border-white/20'
              }`}>
              {useAccount && <div className="w-2.5 h-2.5 rounded-full bg-white" />}
            </div>
          </div>

          {useAccount && (
            <div className="mt-3 pt-3 border-t border-emerald-500/20 space-y-1 text-sm">
              <div className="flex justify-between">
                <span className="text-text-muted">{t('s.total_facture_2')}</span>
                <span className="font-bold text-text-heading">{formatPrice(total)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-emerald-600">{t('s.debit_compte')}</span>
                <span className="font-bold text-emerald-600">- {formatPrice(accountUsed)}</span>
              </div>
              <div className="flex justify-between font-black">
                <span className="text-text-heading">{t('s.reste_a_encaisser')}</span>
                <span className={remainingAfterAccount > 0 ? 'text-primary' : 'text-emerald-500'}>
                  {formatPrice(remainingAfterAccount)}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Payment Buttons */}
      {(!useAccount || remainingAfterAccount > 0) ? (
        <div className="space-y-3">

          <div className="bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-2xl p-4">
            <label className="flex items-center gap-3 cursor-pointer" onClick={() => setIsPartial(!isPartial)}>
              <div className={`w-5 h-5 rounded-md flex items-center justify-center border-2 transition-colors ${isPartial ? 'bg-primary border-primary text-white' : 'border-black/20 dark:border-white/20'}`}>
                {isPartial && <CheckCircleOutlined style={{ fontSize: 14 }} />}
              </div>
              <span className="text-sm font-bold text-text-heading">{t('s.paiement_partiel_acompte')}</span>
            </label>

            {isPartial && (
              <div className="mt-4 pt-4 border-t border-black/10 dark:border-white/10 animate-fade-in">
                <label className="text-[0.7rem] font-bold text-text-muted uppercase tracking-widest block mb-2">{t('s.acompte_verse_aujourd_hui')}</label>
                <div className="flex items-center gap-3">
                  <input
                    type="number"
                    className="w-full bg-white dark:bg-black/30 border border-black/15 dark:border-white/10 rounded-xl px-4 py-3 text-lg font-black text-primary focus:outline-none focus:border-primary/50 transition-colors"
                    placeholder={t('s.montant_en_fcfa')}
                    value={initialPayment}
                    onChange={e => setInitialPayment(e.target.value)}
                  />
                </div>
                {debt > 0 && (
                  <div className="mt-4 space-y-3">
                    <label className={`flex items-center gap-3 p-3 rounded-xl cursor-pointer transition-colors border ${immediateDelivery ? 'bg-green-500/10 border-green-500/30' : 'bg-black/5 dark:bg-white/5 border-black/10 dark:border-white/10 hover:bg-black/10 dark:hover:bg-white/10'}`} onClick={() => setImmediateDelivery(!immediateDelivery)}>
                      <div className={`w-5 h-5 rounded-md flex items-center justify-center border-2 transition-colors ${immediateDelivery ? 'bg-green-500 border-green-500 text-black' : 'border-black/30 dark:border-white/30'}`}>
                        {immediateDelivery && <CheckCircleOutlined style={{ fontSize: 14 }} />}
                      </div>
                      <span className={`text-sm font-bold ${immediateDelivery ? 'text-green-500' : 'text-text-secondary'}`}>{t('s.autoriser_la_livraison_immediate_credit')}</span>
                    </label>

                    <div className={`p-3 rounded-xl border ${immediateDelivery ? 'bg-green-500/10 border-green-500/20 text-green-500' : 'bg-red-500/10 border-red-500/20 text-red-500'}`}>
                      <div className="font-bold text-sm">Reste à solder : {formatPrice(debt)}</div>
                      <div className="text-[0.75rem] leading-tight mt-1 opacity-80">
                        {immediateDelivery
                          ? "✓ Les marchandises seront libérées au magasinier."
                          : "⚠ Les marchandises seront retenues jusqu'au paiement complet."}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 pt-2">
            <p className="text-[0.85rem] font-bold text-text-heading uppercase tracking-wide m-0">
              {useAccount && remainingAfterAccount > 0 ? 'Reste à payer en...' : 'Mode de paiement'}
            </p>
            <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-primary select-none">
              <Switch
                size="small"
                checked={isMixed}
                onChange={(checked) => {
                  setIsMixed(checked);
                  if (checked) {
                    setSplitAmounts({ 'Espèces': '', 'Banque': '', 'Paiement Électronique': '' });
                  }
                }}
              />
              <span>Paiement mixte</span>
            </label>
          </div>

          {!isMixed ? (
            <div className="grid grid-cols-3 gap-3">
              <button
                className={`flex flex-col items-center justify-center gap-2.5 p-4 rounded-2xl transition-all duration-300 group border-2 ${selectedMethod === 'Espèces'
                    ? 'bg-primary/20 border-primary text-primary shadow-[0_0_15px_rgba(16,185,129,0.3)]'
                    : 'bg-black/5 dark:bg-white/5 border-black/5 dark:border-white/5 text-text-secondary hover:bg-primary/10 hover:border-primary/20 hover:text-primary'
                  }`}
                onClick={() => setSelectedMethod('Espèces')}
              >
                <MoneyCollectOutlined style={{ fontSize: 28 }} className={`transition-transform ${selectedMethod === 'Espèces' ? 'scale-110' : 'group-hover:scale-110'}`} />
                <span className="font-bold uppercase tracking-wider text-[0.72rem] text-center">Paiement Espèces</span>
              </button>
              <button
                className={`flex flex-col items-center justify-center gap-2.5 p-4 rounded-2xl transition-all duration-300 group border-2 ${selectedMethod === 'Banque'
                    ? 'bg-primary/20 border-primary text-primary shadow-[0_0_15px_rgba(16,185,129,0.3)]'
                    : 'bg-black/5 dark:bg-white/5 border-black/5 dark:border-white/5 text-text-secondary hover:bg-primary/10 hover:border-primary/20 hover:text-primary'
                  }`}
                onClick={() => setSelectedMethod('Banque')}
              >
                <BankOutlined style={{ fontSize: 28 }} className={`transition-transform ${selectedMethod === 'Banque' ? 'scale-110' : 'group-hover:scale-110'}`} />
                <span className="font-bold uppercase tracking-wider text-[0.72rem] text-center">Banque</span>
              </button>
              <button
                className={`flex flex-col items-center justify-center gap-2.5 p-4 rounded-2xl transition-all duration-300 group border-2 ${selectedMethod === 'Paiement Électronique'
                    ? 'bg-primary/20 border-primary text-primary shadow-[0_0_15px_rgba(16,185,129,0.3)]'
                    : 'bg-black/5 dark:bg-white/5 border-black/5 dark:border-white/5 text-text-secondary hover:bg-primary/10 hover:border-primary/20 hover:text-primary'
                  }`}
                onClick={() => setSelectedMethod('Paiement Électronique')}
              >
                <MobileOutlined style={{ fontSize: 28 }} className={`transition-transform ${selectedMethod === 'Paiement Électronique' ? 'scale-110' : 'group-hover:scale-110'}`} />
                <span className="font-bold uppercase tracking-wider text-[0.72rem] text-center">Paiement Électronique</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2.5 p-4 rounded-2xl bg-black/5 dark:bg-white/5 border border-primary/25">
              {[
                { key: 'Espèces', label: 'Paiement Espèces', Icon: MoneyCollectOutlined },
                { key: 'Banque', label: 'Banque', Icon: BankOutlined },
                { key: 'Paiement Électronique', label: 'Paiement Électronique', Icon: MobileOutlined },
              ].map(({ key, label, Icon }) => (
                <div key={key} className="flex items-center gap-2.5">
                  <div className="flex items-center gap-2 w-44 shrink-0 text-xs font-bold text-text-heading">
                    <Icon className="text-primary" />
                    <span>{label}</span>
                  </div>
                  <input
                    type="number"
                    min="0"
                    placeholder="0 FCFA"
                    className="flex-1 bg-white dark:bg-black/30 border border-black/15 dark:border-white/10 rounded-xl px-3 py-2 text-sm font-black text-primary text-right focus:outline-none focus:border-primary/50"
                    value={splitAmounts[key]}
                    onChange={(e) => setSplitAmounts((prev) => ({ ...prev, [key]: e.target.value }))}
                  />
                  {splitRemainingToAllocate > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setSplitAmounts((prev) => ({
                          ...prev,
                          [key]: String(Math.round(((parseFloat(prev[key]) || 0) + splitRemainingToAllocate) * 100) / 100),
                        }))
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-primary/15 text-primary hover:bg-primary hover:text-white text-[0.68rem] font-bold whitespace-nowrap transition-colors"
                    >
                      + Reste
                    </button>
                  )}
                </div>
              ))}
              <div className="pt-2 mt-2 border-t border-black/10 dark:border-white/10 flex items-center justify-between text-xs font-bold">
                <span className="text-text-muted">Total réparti : <strong className="text-text-heading">{formatPrice(splitSum)}</strong></span>
                {splitRemainingToAllocate > 0 ? (
                  <span className="text-amber-600 dark:text-amber-400">Reste : {formatPrice(splitRemainingToAllocate)}</span>
                ) : splitRemainingToAllocate < -0.01 ? (
                  <span className="text-red-500">Trop perçu : {formatPrice(Math.abs(splitRemainingToAllocate))}</span>
                ) : (
                  <span className="text-emerald-600 dark:text-emerald-400">✓ Montant exact couvert</span>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="w-full flex items-center justify-center gap-3 p-5 bg-emerald-500/20 text-emerald-500 border border-emerald-500/30 rounded-2xl font-black text-lg">
          <CheckCircleOutlined style={{ fontSize: 24 }} />
          {t('s.le_compte_couvre_l_integralite_validez_via_o')}
        </div>
      )}
    </Modal>
  );
};

/* ══════════════════════════════════════════
   MAIN COMPONENT
══════════════════════════════════════════ */
import { useUsers, useStores, useSales, useCustomers } from '../../hooks';

const InvoiceBuilder = () => {
  const t = useT();
  const { allCashierProducts } = useUsers();
  const { stores } = useStores();
  const { nextInvoiceNumber, completeInvoiceSale } = useSales();
  const { customers } = useCustomers();

  const [customer, setCustomer] = useState({ name: '', phone: '' });
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [lines, setLines] = useState([]);
  const [search, setSearch] = useState('');
  const [filterStore, setFilterStore] = useState('Tous');
  const [showPayment, setShowPayment] = useState(false);
  const [completedSale, setCompletedSale] = useState(null);
  const [discount, setDiscount] = useState(0);
  const [showPrintSettings, setShowPrintSettings] = useState(false);
  const [allowPreorder, setAllowPreorder] = useState(false);

  // Filter customers matching name or phone for suggestions dropdown
  const customerSuggestions = useMemo(() => {
    const qName = customer.name.trim().toLowerCase();
    const qPhone = customer.phone.trim();
    if (!qName && !qPhone) return [];
    return customers.filter(c =>
      (qName && c.name.toLowerCase().includes(qName)) ||
      (qPhone && c.phone && c.phone.includes(qPhone))
    ).slice(0, 5);
  }, [customers, customer.name, customer.phone]);

  // List of all customers sharing this exact name
  const sameNameCustomers = useMemo(() => {
    if (!customer.name.trim()) return [];
    return customers.filter(c => c.name.toLowerCase().trim() === customer.name.toLowerCase().trim());
  }, [customers, customer.name]);

  // Look up customer account balance requiring phone match when name is ambiguous
  const matchedCustomer = useMemo(() => {
    if (!customer.name.trim()) return null;

    // Si un numéro de téléphone est renseigné, on cherche le client ayant ce téléphone
    if (customer.phone.trim()) {
      const byPhone = customers.find(c => c.phone && c.phone.trim() === customer.phone.trim());
      if (byPhone) return byPhone;
    }

    // S'il n'y a qu'UN SEUL client portant ce nom et qu'aucun téléphone contradictoire n'est saisi
    if (sameNameCustomers.length === 1) {
      const single = sameNameCustomers[0];
      if (!customer.phone.trim() || !single.phone || single.phone.trim() === customer.phone.trim()) {
        return single;
      }
    }

    // Plusieurs clients du même nom sans téléphone exact : impossible de trancher
    return null;
  }, [customers, customer.name, customer.phone, sameNameCustomers]);

  const itemsTotal = lines.reduce((s, l) => s + l.price * l.quantity, 0);
  const total = itemsTotal - discount;

  const searchResults = useMemo(() => {
    if (!search.trim()) return [];
    return allCashierProducts
      .filter(p => {
        const matchSearch =
          p.name.toLowerCase().includes(search.toLowerCase()) ||
          (p.designation && p.designation.toLowerCase().includes(search.toLowerCase()));
        const pStoreStr = String(p.storeId?._id || p.storeId?.id || p.storeId);
        const matchStore = filterStore === 'Tous' || pStoreStr === String(filterStore);
        // Show all products with any stock (>= 0) or non-inventory items — 
        // avoids hiding items when local cache hasn't synced yet with server.
        const hasStock = p.isNonInventory || (p.stock ?? 0) >= 0;
        return matchSearch && matchStore && hasStock;
      })
      .slice(0, 8);
  }, [search, filterStore, allCashierProducts]);

  const addProduct = (product) => {
    const outOfStock = !product.isNonInventory && Number(product.stock || 0) <= 0;
    if (outOfStock && !allowPreorder) {
      antMessage.warning(
        `"${product.name}" est en rupture (stock 0). Activez « Mode Précommande (rupture) » pour le facturer en attente de réapprovisionnement.`
      );
      return;
    }

    const asPreorder = outOfStock && allowPreorder;

    setLines(prev => {
      const existing = prev.find(l => l.productId === product.id);
      if (existing) {
        return prev.map(l =>
          l.productId === product.id
            ? {
              ...l,
              quantity: (l.isNonInventory || l.isPreorder || allowPreorder)
                ? l.quantity + 1
                : Math.min(Math.max(1, l.stock), l.quantity + 1),
              isPreorder: l.isPreorder || (!l.isNonInventory && l.quantity + 1 > Number(l.stock || 0)),
            }
            : l
        );
      }
      return [...prev, {
        productId: product.id,
        name: product.name,
        designation: product.designation || '',
        cost: product.cost,
        price: product.price,
        minPrice: product.minPrice ?? product.price,
        quantity: 1,
        storeId: product.storeId,
        storeName: product.storeName,
        stock: product.stock,
        isPreorder: asPreorder,
        isNonInventory: product.isNonInventory,
        isBreakage: product.isBreakage,
        isRepackaged: product.isRepackaged
      }];
    });
    setSearch('');
  };

  const updateQty = (productId, qty) => {
    const line = lines.find(l => l.productId === productId);
    const parsed = Math.max(1, parseInt(qty, 10) || 1);
    const canExceedStock = line?.isNonInventory || line?.isPreorder || allowPreorder;
    const maxQty = canExceedStock ? 99999 : Math.max(1, Number(line?.stock || 1));
    const val = Math.min(maxQty, parsed);
    const becomesPreorder = !line?.isNonInventory && (line?.isPreorder || val > Number(line?.stock || 0));
    setLines(prev =>
      prev.map(l =>
        l.productId === productId
          ? { ...l, quantity: val, isPreorder: becomesPreorder }
          : l
      )
    );
  };

  const updatePrice = (productId, price) => {
    setLines(prev => prev.map(l => l.productId === productId ? { ...l, price } : l));
  };

  const removeLine = (productId) => setLines(prev => prev.filter(l => l.productId !== productId));

  const handlePay = async (method, accountPayment = 0, initialPayment = null, immediateDelivery = false, splitPayments = null) => {
    const customerInfo = matchedCustomer
      ? { id: matchedCustomer.id, name: matchedCustomer.name, phone: matchedCustomer.phone }
      : customer;
    try {
      const sale = await completeInvoiceSale(method, lines, customerInfo, discount, accountPayment, initialPayment, immediateDelivery, splitPayments);
      if (sale) {
        setCompletedSale(sale);
        setShowPayment(false);
        setLines([]);
        setCustomer({ name: '', phone: '' });
        setDiscount(0);
        setAllowPreorder(false);
      }
    } catch (err) {
      console.error('Erreur lors de l\'encaissement:', err);
      antMessage.error('Erreur lors de l\'encaissement. Veuillez réessayer.');
    }
  };

  if (completedSale) return <ReceiptView sale={completedSale} onClose={() => setCompletedSale(null)} />;

  return (
    <div className="space-y-4 overflow-y-auto pr-1 custom-scrollbar" style={{ height: 'calc(100vh - 220px)' }}>
      {/* Invoice header */}
      <div className="flex flex-wrap items-center justify-between gap-2 glass-panel rounded-2xl px-4 sm:px-5 py-3">
        <div className="flex items-center gap-2">
          <FileTextOutlined style={{ fontSize: 15 }} className="text-primary" />
          <span className="text-[0.7rem] font-semibold text-text-muted uppercase tracking-widest">{t('s.facture')}</span>
          <span className="text-primary font-black text-[1.1rem] ml-1">{nextInvoiceNumber}</span>
        </div>
        <div className="flex items-center gap-3">
          <Button size="small" icon={<SettingOutlined />} onClick={() => setShowPrintSettings(true)}>Réglages impression</Button>
          <span className="text-[0.72rem] text-text-muted opacity-50">
            {new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })}
          </span>
        </div>
        {showPrintSettings && <PrintSettingsModal onClose={() => setShowPrintSettings(false)} />}
      </div>

      {/* Customer info */}
      <div className="glass-panel rounded-2xl p-4 space-y-3 relative">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 relative">
          <div>
            <label className="text-[0.62rem] font-semibold text-text-muted uppercase tracking-widest mb-1.5 flex items-center gap-1.5">
              <UserOutlined style={{ fontSize: 10 }} /> {t('s.nom_du_client')}
            </label>
            <input
              className="w-full bg-white dark:bg-black/20 border border-black/15 dark:border-white/10 rounded-xl px-4 py-2.5 text-[0.88rem] text-text-heading placeholder-text-muted/40 focus:outline-none focus:border-primary/50 transition-colors"
              placeholder="Jean Dupont..."
              value={customer.name}
              onFocus={() => setShowCustomerDropdown(true)}
              onChange={e => {
                setCustomer(p => ({ ...p, name: e.target.value }));
                setShowCustomerDropdown(true);
              }}
            />
          </div>

          <div>
            <label className="text-[0.62rem] font-semibold text-text-muted uppercase tracking-widest mb-1.5 flex items-center gap-1.5">
              <PhoneOutlined style={{ fontSize: 10 }} /> {t('s.telephone')}
            </label>
            <input
              className="w-full bg-white dark:bg-black/20 border border-black/15 dark:border-white/10 rounded-xl px-4 py-2.5 text-[0.88rem] text-text-heading placeholder-text-muted/40 focus:outline-none focus:border-primary/50 transition-colors"
              placeholder="+237 6 00 00 00 00..."
              value={customer.phone}
              onFocus={() => setShowCustomerDropdown(true)}
              onChange={e => {
                setCustomer(p => ({ ...p, phone: e.target.value }));
                setShowCustomerDropdown(true);
              }}
            />
          </div>
        </div>

        {/* Customer Suggestions Dropdown */}
        {showCustomerDropdown && customerSuggestions.length > 0 && (
          <div className="absolute top-full left-0 right-0 mt-1 glass-panel-strong rounded-xl z-50 overflow-hidden shadow-xl border border-black/10 dark:border-white/10">
            <div className="px-3 py-1.5 bg-black/5 dark:bg-white/5 text-[0.62rem] font-bold text-text-muted uppercase tracking-widest flex justify-between items-center">
              <span>Clients existants trouvés ({customerSuggestions.length})</span>
              <button
                type="button"
                className="text-xs text-primary hover:underline"
                onClick={() => setShowCustomerDropdown(false)}
              >
                Fermer ✕
              </button>
            </div>
            {customerSuggestions.map(c => (
              <button
                key={c.id || c._id}
                type="button"
                className="w-full flex items-center justify-between px-4 py-2.5 hover:bg-primary/10 transition-colors border-b border-black/5 dark:border-white/5 last:border-0 text-left"
                onClick={() => {
                  setCustomer({ name: c.name, phone: c.phone || '' });
                  setShowCustomerDropdown(false);
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <UserOutlined style={{ fontSize: 12 }} className="text-primary shrink-0" />
                  <span className="text-xs font-bold text-text-heading truncate">{c.name}</span>
                  {c.phone && <span className="text-[0.68rem] text-text-muted font-mono shrink-0">({c.phone})</span>}
                </div>
                {c.balance > 0 && (
                  <span className="text-xs font-black text-emerald-500 shrink-0 ml-2">
                    Dépôt: {formatPrice(c.balance)}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}

        {/* Warning if multiple customers match the name without exact phone */}
        {sameNameCustomers.length > 1 && !matchedCustomer && (
          <div className="flex items-center gap-2 px-3 py-2 bg-amber-500/10 border border-amber-500/20 rounded-xl">
            <WarningOutlined style={{ fontSize: 14 }} className="text-amber-500 shrink-0" />
            <span className="text-xs font-bold text-amber-600">
              ⚠️ {sameNameCustomers.length} clients s'appellent "{customer.name}". Veuillez saisir le numéro de téléphone exact pour identifier le bon client.
            </span>
          </div>
        )}

        {/* Show matched customer balance and identified status */}
        {matchedCustomer && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-emerald-500/10 border border-emerald-500/20 rounded-xl">
            <div className="flex items-center gap-2">
              <CheckCircleOutlined style={{ fontSize: 14 }} className="text-emerald-500 shrink-0" />
              <span className="text-xs font-bold text-emerald-600">
                Client identifié : {matchedCustomer.name} {matchedCustomer.phone ? `(${matchedCustomer.phone})` : ''}
              </span>
            </div>
            {matchedCustomer.balance > 0 && (
              <span className="text-xs font-black text-emerald-600 bg-emerald-500/20 px-2 py-0.5 rounded-lg">
                Dépôt disponible : {formatPrice(matchedCustomer.balance)}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Product search */}
      <div className="relative">
        <div className="flex flex-col sm:flex-row gap-2">
          {stores.length > 1 && (
            <select
              className="w-full sm:w-auto sm:max-w-[160px] shrink-0 bg-white dark:bg-black/30 border border-black/15 dark:border-white/10 rounded-xl px-3 py-2.5 text-[0.8rem] text-text-secondary focus:outline-none focus:border-primary/40 cursor-pointer"
              value={filterStore === 'Tous' ? 'Tous' : String(filterStore)}
              onChange={e => setFilterStore(e.target.value === 'Tous' ? 'Tous' : e.target.value)}
            >
              <option value="Tous">{t('s.tous_les_magasins')}</option>
              {stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          <div className="flex-1 relative">
            <SearchOutlined style={{ fontSize: 15 }} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted opacity-50 pointer-events-none" />
            <input
              className="w-full bg-white dark:bg-black/20 border border-black/15 dark:border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-[0.88rem] text-text-heading placeholder-text-muted/40 focus:outline-none focus:border-primary/50 transition-colors"
              placeholder={t('s.rechercher_un_article_a_ajouter_2')}
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          <label
            className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-[0.72rem] font-bold cursor-pointer select-none shrink-0 transition-colors ${allowPreorder
                ? 'bg-purple-500/15 border-purple-500/40 text-purple-600 dark:text-purple-400'
                : 'bg-black/[0.03] dark:bg-white/[0.03] border-black/10 dark:border-white/10 text-text-secondary'
              }`}
            title="Activer pour facturer un article actuellement en rupture (stock 0) en attente de réapprovisionnement"
          >
            <Switch size="small" checked={allowPreorder} onChange={setAllowPreorder} />
            <span>Mode Précommande (rupture)</span>
          </label>
        </div>

        {/* Dropdown results */}
        {searchResults.length > 0 && (
          <div className="absolute top-full left-0 right-0 mt-1 glass-panel-strong rounded-xl z-50 overflow-hidden">
            {searchResults.map(p => (
              <button
                key={p.id}
                className="w-full flex items-center justify-between px-4 py-3 hover:bg-primary/10 transition-colors border-b border-white/5 last:border-0"
                onClick={() => addProduct(p)}
              >
                <div className="flex-1 text-left">
                  <div className="text-[0.85rem] font-semibold text-text-heading">{p.name}</div>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-[0.62rem] text-primary opacity-60 font-bold">{p.category}</span>
                    {p.storeName && <span className="text-[0.6rem] text-text-muted opacity-50">• {p.storeName}</span>}
                  </div>
                </div>

                {/* Available Stock Display in the middle */}
                <div className="flex-1 text-center hidden md:block">
                  <div className="inline-flex flex-col items-center px-4 py-1 rounded-lg bg-black/5 dark:bg-white/5 border border-black/5 dark:border-white/5">
                    <span className="text-[0.55rem] font-semibold text-text-muted uppercase tracking-widest leading-none mb-1">
                      {p.isNonInventory ? 'Disponibilité' : 'Disponible'}
                    </span>
                    {p.isNonInventory ? (
                      <span className="text-[0.8rem] font-semibold leading-none text-emerald-500">{t('s.hors_stock')}</span>
                    ) : (
                      <span className={`text-[0.9rem] font-black leading-none ${p.stock <= 5 ? 'text-red-500' : 'text-primary'}`}>
                        {p.stock}
                      </span>
                    )}
                  </div>
                </div>

                <div className="text-right ml-4 shrink-0">
                  <div className="text-primary font-black text-[1rem] tracking-tight">{formatPrice(p.price)}</div>
                  <div className="md:hidden text-[0.6rem] text-text-muted opacity-50">
                    {p.isNonInventory ? 'Hors-stock' : `Stock: ${p.stock}`}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Line items table */}
      {lines.length > 0 ? (
        <div className="bg-black/[0.02] dark:bg-white/[0.02] border border-black/5 dark:border-white/5 rounded-2xl overflow-x-auto custom-scrollbar">
          <table className="w-full min-w-[560px] text-[0.8rem]">
            <thead>
              <tr className="border-b border-black/5 dark:border-white/5 bg-black/5 dark:bg-black/20">
                {['Article', 'Qté', 'Prix unit.', 'Total', ''].map((h, i) => (
                  <th key={i} className={`px-4 py-3 text-text-muted font-semibold uppercase tracking-widest text-[0.58rem] ${i >= 1 ? 'text-center' : 'text-left'} ${i === 3 ? 'text-right' : ''}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lines.map(line => (
                <tr key={line.productId} className="border-b border-black/5 dark:border-white/5 last:border-0 hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-text-heading">{line.name}</div>
                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                      {line.isPreorder ? (
                        <Tag color="purple" className="m-0 border-none font-bold text-[0.62rem] px-1.5 py-0 leading-4">
                          ⏳ Précommande (attente réappro — 0 impact stock)
                        </Tag>
                      ) : (
                        <>
                          {line.storeName && (
                            <div className="flex items-center gap-1">
                              <ShopOutlined style={{ fontSize: 8 }} className="text-primary opacity-50" />
                              <span className="text-[0.58rem] text-primary opacity-50">{line.storeName}</span>
                            </div>
                          )}
                          <span className="text-[0.58rem] font-bold text-text-muted opacity-40">
                            {line.isNonInventory ? 'Hors-stock' : `Stock: ${line.stock}`}
                          </span>
                        </>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-center">
                    <input
                      type="number" min={1} max={(line.isNonInventory || line.isPreorder || allowPreorder) ? 99999 : Math.max(1, Number(line.stock || 1))}
                      className="w-16 text-center bg-white dark:bg-black/20 border border-black/15 dark:border-white/10 rounded-lg px-2 py-1 text-text-heading font-bold focus:outline-none focus:border-primary/50"
                      value={line.quantity}
                      onChange={e => updateQty(line.productId, e.target.value)}
                    />
                  </td>
                  <td className="px-3 py-3 text-right">
                    <PriceInput
                      value={line.price}
                      minPrice={line.minPrice !== undefined ? line.minPrice : line.cost}
                      onChange={price => updatePrice(line.productId, price)}
                      isFlexiblePrice={line.isNonInventory || line.isBreakage || line.isRepackaged}
                    />
                  </td>
                  <td className="px-3 py-3 text-right font-black text-text-heading whitespace-nowrap">
                    {formatPrice(line.price * line.quantity)}
                  </td>
                  <td className="px-3 py-3 text-center">
                    <button
                      className="w-7 h-7 flex items-center justify-center mx-auto text-text-muted hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors"
                      onClick={() => removeLine(line.productId)}
                    >
                      <DeleteOutlined style={{ fontSize: 13 }} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center py-16 opacity-30 gap-3">
          <FileTextOutlined style={{ fontSize: 40 }} className="text-text-muted" />
          <p className="text-text-secondary text-sm font-semibold">{t('s.recherchez_un_article_pour_commencer_la_fact')}</p>
        </div>
      )}

      {/* Checkout Button & Total */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4 glass-panel-strong rounded-2xl p-4 sm:p-6 mt-2">
        <div className="flex flex-wrap items-center gap-4 sm:gap-8">
          <div>
            <span className="text-[0.75rem] font-bold text-text-muted uppercase tracking-widest block mb-1">{t('s.total_articles')}</span>
            <span className="text-xl font-black text-text-heading tracking-tight">{formatPrice(itemsTotal)}</span>
          </div>

          <div className="hidden sm:block w-[1px] h-10 bg-black/10 dark:bg-white/10"></div>

          <div className="relative">
            <span className="text-[0.75rem] font-bold text-text-muted uppercase tracking-widest block mb-1">{t('s.remise_accordee')}</span>
            <input
              type="number"
              className="w-28 sm:w-32 bg-black/10 dark:bg-white/10 border border-transparent focus:border-primary/50 rounded-lg px-3 py-1 text-primary font-black focus:outline-none"
              placeholder="0..."
              value={discount || ''}
              onChange={e => setDiscount(Math.max(0, parseFloat(e.target.value) || 0))}
            />
          </div>

          <div className="hidden sm:block w-[1px] h-10 bg-black/10 dark:bg-white/10"></div>

          <div>
            <span className="text-[0.75rem] font-bold text-primary uppercase tracking-widest block mb-1">{t('s.net_a_encaisser')}</span>
            <span className="text-2xl sm:text-xl font-bold text-primary tracking-tighter">{formatPrice(total)}</span>
          </div>
        </div>

        <Button type="primary" disabled={lines.length === 0} onClick={() => setShowPayment(true)} className="w-full lg:w-auto shadow-glow" >
          {t('s.encaisser')}
        </Button>
      </div>

      {showPayment && (
        <PaymentModal
          total={total}
          invoiceNumber={nextInvoiceNumber}
          onPay={handlePay}
          onClose={() => setShowPayment(false)}
          customerBalance={matchedCustomer?.balance || 0}
        />
      )}
    </div>
  );
};

export default InvoiceBuilder;
