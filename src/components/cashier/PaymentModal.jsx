import { useT } from '../../i18n/I18nContext';
import React, { useState } from 'react';
import { formatPrice } from '../../context/StoreContext';
import { useSales } from '../../hooks';
import Modal from '../common/Modal';
import InvoicePrintTemplate from './InvoicePrintTemplate';
import PrintSettingsModal from './PrintSettingsModal';
import { printInvoice } from '../../utils/printInvoice';
import useInvoicePrintSettings from '../../hooks/useInvoicePrintSettings';
import { BankOutlined, CheckCircleOutlined, FileTextOutlined, MobileOutlined, MoneyCollectOutlined, PrinterOutlined, SettingOutlined } from '@ant-design/icons';
import { Button } from 'antd';

const PaymentModal = ({ onClose }) => {
  const t = useT();
  const { cart, cartTotal, completeSale, nextInvoiceNumber } = useSales();
  const { settings: printSettings } = useInvoicePrintSettings();
  const [step, setStep] = useState('method'); // method, receipt
  const [completedSale, setCompletedSale] = useState(null);
  const [showPrintSettings, setShowPrintSettings] = useState(false);

  const handlePay = (method) => {
    const sale = completeSale(method);
    if (sale) {
      setCompletedSale(sale);
      setStep('receipt');
    }
  };

  if (step === 'receipt' && completedSale) {
    return (
      <Modal title={t('s.vente_terminee')} onClose={onClose}>
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-16 h-16 bg-primary/10 text-primary rounded-full flex items-center justify-center mb-4 shadow-glow">
            <CheckCircleOutlined style={{ fontSize: 36 }} />
          </div>
          <h3 className="text-xl font-black text-primary uppercase tracking-tighter">{t('s.paiement_reussi')}</h3>
          <p className="text-text-secondary text-[0.85rem] opacity-60">
            Facture N° <span className="text-primary font-black">{completedSale.invoiceNumber}</span>
          </p>
        </div>

        {/* Aperçu facture formelle */}
        <div className="mb-6 border border-gray-200 rounded-xl overflow-hidden">
          <InvoicePrintTemplate sale={completedSale} />
        </div>

        <div className="flex flex-wrap gap-3">
          <Button className="flex-1" onClick={onClose}>
            {t('s.fermer')}
          </Button>
          <Button icon={<SettingOutlined />} onClick={() => setShowPrintSettings(true)}>
            Réglages impression
          </Button>
          <Button type="primary" className="flex-1 shadow-glow" icon={<PrinterOutlined style={{ fontSize: 16 }} />} onClick={() => printInvoice('invoice-print-area', printSettings)} >
            {t('s.imprimer')}
          </Button>
        </div>
        {showPrintSettings && (
          <PrintSettingsModal sale={completedSale} onClose={() => setShowPrintSettings(false)} />
        )}
      </Modal>
    );
  }

  return (
    <Modal title={t('s.encaisser')} onClose={onClose}>
      <div className="mb-6">
        <div className="bg-primary/5 border border-primary/20 rounded-2xl p-6 text-center">
          <span className="text-[0.8rem] font-bold text-text-secondary uppercase tracking-widest mb-1 block">
            {t('s.montant_a_payer')}
          </span>
          <span className="text-4xl font-black text-primary tracking-tighter">{formatPrice(cartTotal)}</span>
        </div>
      </div>

      {/* Numéro de facture affiché avant encaissement */}
      <div className="flex items-center justify-center gap-2 mb-6 px-4 py-2.5 bg-black/5 dark:bg-white/5 border border-black/5 dark:border-white/10 rounded-xl">
        <FileTextOutlined style={{ fontSize: 14 }} className="text-primary opacity-70" />
        <span className="text-[0.75rem] text-text-secondary font-semibold">{t('s.facture_n')}</span>
        <span className="text-[1rem] font-black text-primary tracking-widest">{nextInvoiceNumber}</span>
      </div>

      <div className="text-center mb-6">
        <p className="text-[0.85rem] text-text-secondary opacity-70">
          {cart.reduce((s, i) => s + i.quantity, 0)} article(s) dans le panier
        </p>
      </div>

      <div className="space-y-4">
        <p className="text-[0.9rem] font-bold text-text-heading uppercase tracking-wide text-center">{t('s.mode_de_paiement')}</p>
        <div className="grid grid-cols-3 gap-3">
          <button
            className="flex flex-col items-center justify-center gap-2.5 p-4 bg-black/5 dark:bg-white/5 border border-black/5 dark:border-white/5 rounded-2xl hover:bg-primary/10 hover:border-primary/20 hover:text-primary text-text-secondary transition-all duration-300 group"
            onClick={() => handlePay('Espèces')}
          >
            <MoneyCollectOutlined style={{ fontSize: 28 }} className="group-hover:scale-110 transition-transform" />
            <span className="font-bold uppercase tracking-wider text-[0.72rem] text-center">Paiement Espèces</span>
          </button>
          <button
            className="flex flex-col items-center justify-center gap-2.5 p-4 bg-black/5 dark:bg-white/5 border border-black/5 dark:border-white/5 rounded-2xl hover:bg-primary/10 hover:border-primary/20 hover:text-primary text-text-secondary transition-all duration-300 group"
            onClick={() => handlePay('Banque')}
          >
            <BankOutlined style={{ fontSize: 28 }} className="group-hover:scale-110 transition-transform" />
            <span className="font-bold uppercase tracking-wider text-[0.72rem] text-center">Banque</span>
          </button>
          <button
            className="flex flex-col items-center justify-center gap-2.5 p-4 bg-black/5 dark:bg-white/5 border border-black/5 dark:border-white/5 rounded-2xl hover:bg-primary/10 hover:border-primary/20 hover:text-primary text-text-secondary transition-all duration-300 group"
            onClick={() => handlePay('Paiement Électronique')}
          >
            <MobileOutlined style={{ fontSize: 28 }} className="group-hover:scale-110 transition-transform" />
            <span className="font-bold uppercase tracking-wider text-[0.72rem] text-center">Paiement Électronique</span>
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default PaymentModal;
