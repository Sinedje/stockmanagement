import { useT } from '../../i18n/I18nContext';
import { isCancellationExpired } from '../../utils/cancellationPolicy';
import Modal from '../common/Modal';
import React, { useState } from 'react';
import { formatPrice } from '../../context/StoreContext';
import { useCustomers, useSales, useSettings, useStores } from '../../hooks';
import { useAuth } from '../../context/AuthContext';
import { isDepositCancelled } from '../../utils/businessRules';
import { ArrowLeftOutlined, CheckCircleOutlined, ClockCircleOutlined, CloseCircleOutlined, EyeOutlined, FallOutlined, FileDoneOutlined, PhoneOutlined, PlusOutlined, PrinterOutlined, RiseOutlined, SearchOutlined, ShopOutlined, TeamOutlined, UnorderedListOutlined, VerticalAlignBottomOutlined, VerticalAlignTopOutlined, WalletOutlined } from '@ant-design/icons';
import ReceiptView from './ReceiptView';
import { numberToWords } from './InvoicePrintTemplate';
import { printHeaderHtml } from '../common/PrintHeader';
import { Button, ConfigProvider, DatePicker, InputNumber, Segmented, Select, Tag, message, Popconfirm } from 'antd';
import frFR from 'antd/locale/fr_FR';
import dayjs from 'dayjs';
import 'dayjs/locale/fr';
import { escapeHtml } from '../../utils/escapeHtml';

dayjs.locale('fr');
const { RangePicker } = DatePicker;

// --- Deposit / Refund Modal ---
const AccountActionModal = ({ customer, action, onClose, onConfirm, loading }) => {
  const t = useT();
  const [amount, setAmount] = useState(null);
  const [method, setMethod] = useState('Espèces');

  const isDeposit = action === 'deposit';
  const maxRefund = customer?.balance || 0;

  const handleConfirm = () => {
    if (!amount || amount <= 0) {
      message.warning('Veuillez saisir un montant valide.');
      return;
    }
    if (!isDeposit && amount > maxRefund) {
      message.error(`Le solde disponible est insuffisant (${formatPrice(maxRefund)}).`);
      return;
    }
    onConfirm(amount, method);
  };

  return (
    <Modal
      onClose={onClose}
      footer={null}
      title={
        <div className="flex items-center gap-3 py-1">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${isDeposit ? 'bg-emerald-500/10 text-emerald-500' : 'bg-red-500/10 text-red-500'}`}>
            {isDeposit ? <VerticalAlignBottomOutlined style={{ fontSize: 20 }} /> : <VerticalAlignTopOutlined style={{ fontSize: 20 }} />}
          </div>
          <div>
            <div className="font-black text-text-heading text-lg">{isDeposit ? 'Enregistrer un Dépôt' : 'Remboursement Client'}</div>
            <div className="text-sm text-text-muted font-medium">{customer?.name}</div>
          </div>
        </div>
      }
    >
      <div className="space-y-5 pt-4">
        {!isDeposit && (
          <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-4 text-center">
            <div className="text-xs font-semibold text-amber-600 uppercase tracking-widest mb-1">{t('s.solde_disponible_2')}</div>
            <div className="text-lg font-bold text-amber-600">{formatPrice(maxRefund)}</div>
          </div>
        )}

        <div>
          <label className="text-xs font-semibold text-text-muted uppercase tracking-widest block mb-2">{t('s.montant_fcfa')}</label>
          <input
            type="number"
            min={1}
            max={isDeposit ? undefined : maxRefund}
            value={amount ?? ''}
            onChange={e => setAmount(e.target.value === '' ? null : parseFloat(e.target.value))}
            placeholder={t('s.ex_10000')}
            className="w-full bg-white dark:bg-black/20 border-2 border-black/15 dark:border-white/10 focus:border-primary rounded-xl px-4 py-3 text-text-heading font-black text-xl focus:outline-none transition-colors"
          />
          {/* Live formatted amount preview */}
          {amount > 0 && (
            <div className={`mt-3 py-3 px-4 rounded-xl text-center text-lg font-bold tracking-tight ${isDeposit ? 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20' : 'bg-red-500/10 text-red-500 border border-red-500/20'}`}>
              {isDeposit ? '+' : '-'} {formatPrice(amount)}
            </div>
          )}
        </div>

        {isDeposit && (
          <div>
            <label className="text-xs font-semibold text-text-muted uppercase tracking-widest block mb-2">{t('s.mode_de_paiement')}</label>
            <Select
              className="w-full"
              size="large"
              value={method}
              onChange={setMethod}
              options={[
                { value: 'Espèces', label: 'Paiement Espèces' },
                { value: 'Banque', label: 'Banque' },
                { value: 'Paiement Électronique', label: 'Paiement Électronique' },
              ]}
            />
          </div>
        )}

        <div className="flex gap-3 pt-2">
          <Button className="flex-1" onClick={onClose} disabled={loading}>{t('s.annuler')}</Button>
          <Button type="primary" loading={loading} className={`flex-1 border-none ${isDeposit ? 'bg-emerald-500 hover:bg-emerald-600' : 'bg-red-500 hover:bg-red-600'}`} onClick={handleConfirm} >
            {isDeposit ? 'Confirmer le Dépôt' : 'Confirmer le Remboursement'}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

// --- Transaction Type Badge ---
const TxnBadge = ({ type }) => {
  const t = useT();
  const config = {
    deposit:         { color: 'success', label: t('s.depot') },
    purchase:        { color: 'processing', label: 'Utilisation dépôt (Facture)' },
    sale:            { color: 'processing', label: 'Utilisation dépôt (Facture)' },
    refund:          { color: 'error', label: 'Remboursement' },
    invoice_payment: { color: 'blue', label: 'Règlement créance' },
  };
  const { color, label } = config[type] || { color: 'default', label: type };
  return <Tag color={color} className="m-0 font-bold">{label}</Tag>;
};

// --- Badge d'état en temps réel d'un dépôt client ---
const DepositStateBadge = ({ status }) => {
  if (status === 'cancelled') {
    return <Tag color="error" icon={<CloseCircleOutlined />} className="m-0 font-bold">Annulé</Tag>;
  }
  if (status === 'partial') {
    return <Tag color="warning" icon={<ClockCircleOutlined />} className="m-0 font-bold">Partiellement utilisé</Tag>;
  }
  if (status === 'exhausted') {
    return <Tag color="default" icon={<CheckCircleOutlined />} className="m-0 font-bold">Entièrement utilisé</Tag>;
  }
  if (status === 'available') {
    return <Tag color="success" icon={<CheckCircleOutlined />} className="m-0 font-bold">Disponible</Tag>;
  }
  return null;
};

// --- Helper : calcule le solde juste avant une transaction donnée (liste triée décroissante) ---
const computeSoldeAvantForTxn = (customer, customerTxnsDesc, txn) => {
  if (!customer || !txn) return 0;
  const idx = customerTxnsDesc.findIndex(t => String(t.id) === String(txn.id));
  if (idx === -1) return Number(customer.balance) || 0;
  let sum = 0;
  for (let i = 0; i <= idx; i++) {
    if (!isDepositCancelled(customerTxnsDesc[i])) {
      sum += Number(customerTxnsDesc[i].amount) || 0;
    }
  }
  return Math.max(0, (Number(customer.balance) || 0) - sum);
};

// --- Print Deposit / Refund Receipt ---
const buildDepositReceiptHtml = (customer, txn, companySettings, stores, soldeAvantOverride) => {
  if (!customer || !txn) return '';
  const isDeposit = txn.type === 'deposit';
  const cancelled = isDeposit && isDepositCancelled(txn);
  
  const date = new Date(txn.date);
  const dateStr = date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  const timeStr = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const saleStore = stores?.find(s => String(s.id) === String(txn.storeId));
  const agencyName = saleStore ? `AGENCE ${saleStore.name.toUpperCase()}` : (companySettings?.name ? `AGENCE ${companySettings.name.toUpperCase()}` : 'AGENCE PRINCIPALE');

  const amountVal = Math.abs(txn.amount);
  const amountInWords = numberToWords(amountVal);

  const documentTitle = isDeposit ? 'Reçu de Dépôt' : 'Reçu de Remboursement';
  const totalLabel = isDeposit ? 'NET DÉPOSÉ' : 'NET REMBOURSÉ';
  
  const soldeAvant = soldeAvantOverride !== undefined ? soldeAvantOverride : (customer.balance ?? 0);
  const soldeApres = soldeAvant + (isDeposit ? amountVal : -amountVal);

  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <title>${escapeHtml(txn.reference || 'Reçu')}</title>
        <style>
          @page { margin: 0; size: A5 landscape; }
          body { 
            font-family: Arial, sans-serif; 
            margin: 0; 
            padding: 6mm;
            background: white;
            color: black;
            font-size: 11px;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          * { box-sizing: border-box; }
          .header-table { width: 100%; border-collapse: collapse; border-bottom: 1px solid #000; padding-bottom: 6px; margin-bottom: 4px; }
          .header-table td { padding: 4px 6px; vertical-align: top; }
          .title-table { width: 100%; border-collapse: collapse; border-bottom: 1px solid #000; margin: 4px 0; }
          .title-table td { padding: 3px 4px; }
          .items-table { width: 100%; border-collapse: collapse; margin-top: 4px; }
          .items-table th { 
            padding: 3px 6px; 
            font-weight: bold; 
            font-size: 10px; 
            background: #f0f0f0; 
            border-bottom: 1.5px solid #000; 
            border-top: 1px solid #000;
            text-align: left;
          }
          .items-table td { padding: 3px 6px; font-size: 10px; border-bottom: 1px solid #ddd; }
          .total-table { width: 100%; border-collapse: collapse; border-top: 1.5px solid #000; margin-top: 4px; }
          .total-table td { padding: 4px 6px; vertical-align: top; }
          .signatures-table { width: 100%; border-collapse: collapse; border-top: 1.5px solid #000; margin-top: 4px; }
          .signatures-table td { padding: 5px 8px; text-align: center; }
        </style>
      </head>
      <body>
        ${cancelled ? `
          <div style="border: 2px dashed #dc2626; background: #fef2f2; color: #dc2626; text-align: center; font-weight: 900; font-size: 12px; padding: 6px 10px; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 1px;">
            ⚠ REÇU DE DÉPÔT ANNULÉ ${txn.cancelledBy ? `— PAR ${escapeHtml(txn.cancelledBy)}` : ''}
          </div>
        ` : ''}
        <table class="header-table">
          <tbody>
            <tr>
              <td style="width: 55%; border-right: 1px solid #000; padding-right: 12px;">
                <div style="font-weight: bold; font-size: 13px;">${escapeHtml(companySettings?.name || 'GROUPE T. GRAND ZAO INTER SARL')}</div>
                <div style="font-size: 9.5px; margin-top: 1px;">${escapeHtml(companySettings?.activity || 'COMMERCE GENERAL ET PRESTATION DE SERVICES')}</div>
                <div style="font-size: 9.5px; margin-top: 1px; font-weight: bold;">${escapeHtml(agencyName)}</div>
                <div style="font-size: 9.5px; margin-top: 1px;">TEL : ${escapeHtml(companySettings?.phones || '659 146 882 / 672 126 507')}</div>
                <div style="font-size: 9px; margin-top: 3px; display: flex; gap: 24px;">
                  <span>NIU : ${escapeHtml(companySettings?.ncc || 'M042318164160W')}</span>
                  <span style="margin-left: 20px;">RCC : ${escapeHtml(companySettings?.rccm || '1391CH/N°94C1175/71994')}</span>
                </div>
              </td>
              <td style="padding-left: 12px;">
                <div style="display: flex; gap: 20px; margin-bottom: 6px; font-weight: normal;">
                  <span><strong>Date:</strong> ${dateStr}</span>
                  <span style="margin-left: 15px;">${timeStr}</span>
                </div>
                <div>
                  <strong>Client:</strong>
                  <span style="margin-left: 8px; font-weight: bold; font-size: 11px;">
                    ${escapeHtml(customer.name)}
                  </span>
                </div>
                ${customer.phone ? `
                  <div style="font-size: 9px; margin-top: 2px;">
                    Tél: ${escapeHtml(customer.phone)}
                  </div>
                ` : ''}
              </td>
            </tr>
          </tbody>
        </table>

        <table class="title-table">
          <tbody>
            <tr>
              <td style="width: 30%;">
                <span style="font-weight: bold; font-style: italic; font-size: 16px;">${documentTitle}</span>
              </td>
              <td style="width: 35%;">
                <span style="font-weight: bold; font-size: 11px;">N° : ${escapeHtml(txn.reference || 'DEP')}</span>
              </td>
              <td style="width: 35%;">
                <span style="font-weight: bold;">Caisse : </span>
                <span style="font-size: 10px;">${escapeHtml(txn.cashier || 'Caissier')}</span>
              </td>
            </tr>
          </tbody>
        </table>

        <table class="items-table">
          <thead>
            <tr>
              <th style="width: 20%; border-right: 1px solid #999;">Référence</th>
              <th style="width: 40%; border-right: 1px solid #999;">Désignation</th>
              <th style="width: 10%; border-right: 1px solid #999; text-align: center;">Qté</th>
              <th style="width: 15%; border-right: 1px solid #999; text-align: right;">Prix Unitaire</th>
              <th style="width: 15%; text-align: right;">Montant HT</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="border-right: 1px solid #ddd;">${escapeHtml(txn.reference || 'DEP')}</td>
              <td style="border-right: 1px solid #ddd; font-weight: bold;">
                ${(isDeposit ? 'DÉPÔT SUR COMPTE CLIENT' : 'REMBOURSEMENT COMPTE CLIENT')}
              </td>
              <td style="border-right: 1px solid #ddd; text-align: center;">1.00</td>
              <td style="border-right: 1px solid #ddd; text-align: right;">
                ${amountVal.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
              </td>
              <td style="text-align: right;">
                ${amountVal.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
              </td>
            </tr>
          </tbody>
        </table>

        <table class="total-table">
          <tbody>
            <tr>
              <td style="width: 50%; font-size: 10px;">
                <div style="font-style: italic; margin-bottom: 4px;">${amountInWords}</div>
                <div style="border-top: 1px dashed #ddd; padding-top: 4px; color: #333;">
                  <strong>Solde avant:</strong> ${soldeAvant.toLocaleString('fr-FR')} FCFA &nbsp;&nbsp;|&nbsp;&nbsp; 
                  <strong>Nouveau solde:</strong> ${soldeApres.toLocaleString('fr-FR')} FCFA
                </div>
              </td>
              <td style="text-align: right; font-weight: bold; font-size: 10px; border-left: 1px solid #000; width: 22%; padding-top: 8px;">
                ${totalLabel}
              </td>
              <td style="text-align: right; font-weight: bold; font-size: 11px; border-left: 1px solid #000; width: 28%; padding-top: 8px;">
                ${amountVal.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} FCFA
              </td>
            </tr>
          </tbody>
        </table>

        ${(() => {
          const norm = String(txn.method || 'Espèces').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
          const isBank = norm.includes('banque') || norm.includes('virement') || norm.includes('cheque') || norm.includes('bank');
          const isElec = norm.includes('electronique') || norm.includes('carte') || norm.includes('mobile') || norm.includes('orange') || norm.includes('mtn') || norm.includes('momo') || norm === 'om';
          const isCash = !isBank && !isElec;
          const box = (checked) => `<span style="display:inline-flex;align-items:center;justify-content:center;width:11px;height:11px;border:1.5px solid #000;margin-right:4px;font-size:10px;font-weight:900;line-height:1;vertical-align:middle;">${checked ? '✓' : ''}</span>`;
          return `
            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;border-top:1px solid #000;padding:4px 6px;margin-top:4px;font-size:10px;color:#000;">
              <strong style="text-transform:uppercase;">Mode de paiement :</strong>
              <div style="display:flex;align-items:center;flex-wrap:wrap;gap:14px;font-weight:700;">
                <span>${box(isCash)}Paiement Espèces</span>
                <span>${box(isBank)}Banque</span>
                <span>${box(isElec)}Paiement Électronique</span>
              </div>
            </div>
          `;
        })()}

        <table class="signatures-table">
          <tbody>
            <tr>
              <td style="width: 25%; font-weight: bold; font-size: 10px; border-right: 1px solid #000;">CLIENT</td>
              <td style="font-size: 9px; font-style: italic;">Merci de conserver ce reçu</td>
              <td style="width: 25%; font-weight: bold; font-size: 10px; border-left: 1px solid #000;">VENDEUR</td>
            </tr>
          </tbody>
        </table>
      </body>
    </html>
  `;
};

const printDepositReceipt = (customer, txn, companySettings, stores, soldeAvantOverride) => {
  const html = buildDepositReceiptHtml(customer, txn, companySettings, stores, soldeAvantOverride);
  if (!html) return;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow.document;
  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    iframe.contentWindow.focus();
    iframe.contentWindow.print();
    setTimeout(() => {
      if (document.body.contains(iframe)) {
        document.body.removeChild(iframe);
      }
    }, 1000);
  }, 300);
};

const InvoicePaymentModal = ({ sale, customerBalance = 0, onClose }) => {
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
    if (method === 'Compte Client' && val > customerBalance) {
      message.error(`Solde dépôt insuffisant (${formatPrice(customerBalance)} disponible).`);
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
              onClick={() => setAmount(method === 'Compte Client' ? Math.min(sale.amountDue, customerBalance) : sale.amountDue)}
              className="text-[0.7rem] font-bold text-primary hover:underline cursor-pointer"
            >
              Tout solder ({formatPrice(method === 'Compte Client' ? Math.min(sale.amountDue, customerBalance) : sale.amountDue)})
            </button>
          </div>
          <input
            type="number"
            min={1}
            max={method === 'Compte Client' ? Math.min(sale.amountDue, customerBalance) : sale.amountDue}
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
              ...(customerBalance > 0
                ? [{ value: 'Compte Client', label: `Dépôt Client (${formatPrice(customerBalance)} disponible)` }]
                : []),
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

// --- Modale d'aperçu & impression d'un Reçu de Remboursement / Dépôt ---
const DepositRefundPreviewModal = ({ data, companySettings, stores, onClose }) => {
  if (!data?.txn || !data?.customer) return null;
  const { customer, txn, soldeAvant } = data;
  const isDeposit = txn.type === 'deposit';
  const cancelled = isDeposit && isDepositCancelled(txn);
  const date = new Date(txn.date);
  const dateStr = date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  const timeStr = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const saleStore = stores?.find(s => String(s.id) === String(txn.storeId));
  const agencyName = saleStore ? `AGENCE ${saleStore.name.toUpperCase()}` : (companySettings?.name ? `AGENCE ${companySettings.name.toUpperCase()}` : 'AGENCE PRINCIPALE');
  const amountVal = Math.abs(Number(txn.amount) || 0);
  const amountInWords = numberToWords(amountVal);
  const documentTitle = isDeposit ? 'Reçu de Dépôt' : 'Reçu de Remboursement';
  const totalLabel = isDeposit ? 'NET DÉPOSÉ' : 'NET REMBOURSÉ';
  const baseAvant = soldeAvant !== undefined ? soldeAvant : (Number(customer.balance) || 0);
  const soldeApres = Math.max(0, baseAvant + (isDeposit ? amountVal : -amountVal));

  return (
    <Modal
      open
      zIndex={1150}
      width={720}
      onClose={onClose}
      title={
        <div className="flex items-center gap-2">
          <FileDoneOutlined className={isDeposit ? 'text-emerald-500' : 'text-rose-500'} />
          <span className="font-bold text-text-heading">
            {documentTitle} — {txn.reference || 'N/A'}
          </span>
        </div>
      }
      footer={
        <div className="flex items-center justify-end gap-2 w-full">
          <Button onClick={onClose}>Fermer</Button>
          <Button
            type="primary"
            icon={<PrinterOutlined />}
            onClick={() => printDepositReceipt(customer, txn, companySettings, stores, soldeAvant)}
          >
            Imprimer la facture
          </Button>
        </div>
      }
    >
      <div className="bg-slate-200/70 dark:bg-black/40 p-3 sm:p-4 rounded-xl">
        <div className="bg-white text-black rounded-sm shadow-lg p-5 font-sans text-[11px] leading-snug">
          {cancelled && (
            <div className="border-2 border-dashed border-red-600 bg-red-50 text-red-600 text-center font-black text-xs py-1.5 px-2 mb-3 uppercase tracking-wider">
              REÇU DE DÉPÔT ANNULÉ {txn.cancelledBy ? `— PAR ${txn.cancelledBy}` : ''}
            </div>
          )}

          <div className="grid grid-cols-12 border-b border-black pb-2 mb-2 gap-3">
            <div className="col-span-7 border-r border-black pr-3">
              <div className="font-bold text-[13px]">{companySettings?.name || 'GROUPE T. GRAND ZAO INTER SARL'}</div>
              <div className="text-[9.5px] mt-0.5">{companySettings?.activity || 'COMMERCE GENERAL ET PRESTATION DE SERVICES'}</div>
              <div className="text-[9.5px] mt-0.5 font-bold">{agencyName}</div>
              <div className="text-[9.5px] mt-0.5">TEL : {companySettings?.phones || '659 146 882 / 672 126 507'}</div>
              <div className="text-[9px] mt-1 flex flex-wrap gap-4">
                <span>NIU : {companySettings?.ncc || 'M042318164160W'}</span>
                <span>RCC : {companySettings?.rccm || '1391CH/N°94C1175/71994'}</span>
              </div>
            </div>
            <div className="col-span-5 pl-1 space-y-1">
              <div className="flex gap-4">
                <span><strong>Date:</strong> {dateStr}</span>
                <span>{timeStr}</span>
              </div>
              <div>
                <strong>Client:</strong>{' '}
                <span className="font-bold">{customer.name}</span>
              </div>
              {customer.phone && (
                <div className="text-[9.5px]">Tél: {customer.phone}</div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 items-center border-b border-black py-1.5 mb-2">
            <div className="font-bold italic text-[15px]">{documentTitle}</div>
            <div className="font-bold text-[11px] text-center">N° : {txn.reference || 'REM'}</div>
            <div className="text-right text-[10px]">
              <strong>Caisse :</strong> {txn.cashier || 'Caissier'}
            </div>
          </div>

          <table className="w-full border-collapse text-[10px] mb-2">
            <thead>
              <tr className="bg-slate-100 border-y border-black">
                <th className="py-1 px-2 text-left border-r border-slate-400">Référence</th>
                <th className="py-1 px-2 text-left border-r border-slate-400">Désignation</th>
                <th className="py-1 px-2 text-center border-r border-slate-400">Qté</th>
                <th className="py-1 px-2 text-right border-r border-slate-400">Prix Unitaire</th>
                <th className="py-1 px-2 text-right">Montant HT</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-slate-300">
                <td className="py-1.5 px-2 border-r border-slate-300 font-mono font-bold">{txn.reference || 'REM'}</td>
                <td className="py-1.5 px-2 border-r border-slate-300 font-bold">
                  {isDeposit ? 'DÉPÔT SUR COMPTE CLIENT' : 'REMBOURSEMENT COMPTE CLIENT'}
                </td>
                <td className="py-1.5 px-2 border-r border-slate-300 text-center">1.00</td>
                <td className="py-1.5 px-2 border-r border-slate-300 text-right">
                  {amountVal.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                </td>
                <td className="py-1.5 px-2 text-right font-bold">
                  {amountVal.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                </td>
              </tr>
            </tbody>
          </table>

          <div className="grid grid-cols-12 border-t-[1.5px] border-black pt-1.5 text-[10px]">
            <div className="col-span-6 pr-2">
              <div className="italic mb-1">{amountInWords}</div>
              <div className="border-t border-dashed border-slate-300 pt-1 text-slate-700">
                <strong>Solde avant:</strong> {baseAvant.toLocaleString('fr-FR')} FCFA &nbsp;|&nbsp;{' '}
                <strong>Nouveau solde:</strong> {soldeApres.toLocaleString('fr-FR')} FCFA
              </div>
            </div>
            <div className="col-span-3 border-l border-black px-2 py-1.5 text-right font-bold">
              {totalLabel}
            </div>
            <div className="col-span-3 border-l border-black px-2 py-1.5 text-right font-black text-[11px]">
              {amountVal.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} FCFA
            </div>
          </div>

          {(() => {
            const norm = String(txn.method || 'Espèces').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
            const isBank = norm.includes('banque') || norm.includes('virement') || norm.includes('cheque') || norm.includes('bank');
            const isElec = norm.includes('electronique') || norm.includes('carte') || norm.includes('mobile') || norm.includes('orange') || norm.includes('mtn') || norm.includes('momo') || norm === 'om';
            const isCash = !isBank && !isElec;
            const Box = ({ checked }) => (
              <span className="inline-flex items-center justify-center w-3 h-3 border-[1.5px] border-black mr-1 text-[9px] font-black leading-none align-middle">
                {checked ? '✓' : ''}
              </span>
            );
            return (
              <div className="flex items-center justify-between flex-wrap gap-2 border-t border-black mt-1.5 pt-1 px-1 text-[10px] text-black">
                <strong className="uppercase">Mode de paiement :</strong>
                <div className="flex items-center flex-wrap gap-3 font-bold">
                  <span><Box checked={isCash} />Paiement Espèces</span>
                  <span><Box checked={isBank} />Banque</span>
                  <span><Box checked={isElec} />Paiement Électronique</span>
                </div>
              </div>
            );
          })()}

          <div className="grid grid-cols-12 border-t-[1.5px] border-black mt-2 pt-1.5 text-center">
            <div className="col-span-3 border-r border-black font-bold text-[10px] py-1">CLIENT</div>
            <div className="col-span-6 text-[9px] italic py-1">Merci de conserver ce reçu</div>
            <div className="col-span-3 border-l border-black font-bold text-[10px] py-1">VENDEUR</div>
          </div>
        </div>
      </div>
    </Modal>
  );
};

// ========= MAIN COMPONENT =========
const CustomerList = () => {
  const t = useT();
  const { currentUser } = useAuth();
  const {
    customers,
    customerTransactions,
    globalDepositStats = { totalDeposited: 0, totalUsed: 0, totalRefunded: 0, totalRemaining: 0 },
    addCustomer,
    addCustomerDeposit,
    refundCustomer,
    cancelCustomerDeposit,
  } = useCustomers();
  const { allSales = [], sales = [] } = useSales();
  const { companySettings } = useSettings();
  const { stores } = useStores();
  const [searchTerm, setSearchTerm] = useState('');
  const [dateRange, setDateRange] = useState(null);
  const [viewMode, setViewMode] = useState('clients'); // 'clients' | 'deposits'
  const [depositStateFilter, setDepositStateFilter] = useState('all'); // 'all' | 'available' | 'partial' | 'exhausted' | 'cancelled'
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [paymentInvoice, setPaymentInvoice] = useState(null);
  const [actionModal, setActionModal] = useState(null); // 'deposit' | 'refund'
  const [isConfirmingAction, setIsConfirmingAction] = useState(false);
  const [showNewCustomerModal, setShowNewCustomerModal] = useState(false);
  const [newCustomerForm, setNewCustomerForm] = useState({ name: '', phone: '' });
  const [showRefundsDetailModal, setShowRefundsDetailModal] = useState(false);
  const [refundsSearchTerm, setRefundsSearchTerm] = useState('');
  const [previewTxnReceipt, setPreviewTxnReceipt] = useState(null); // { customer, txn, soldeAvant }

  const isReadOnlyRole = currentUser?.role === 'accountant';
  const salesPool = allSales.length > 0 ? allSales : sales;

  const activeCustomer = selectedCustomer
    ? (customers.find(c => String(c.id) === String(selectedCustomer.id)) || selectedCustomer)
    : null;

  // Clients avec dépôt actif en haut ; clients dont le dépôt est fini (ou solde à 0) en bas de la liste
  const filteredCustomers = React.useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    const hasDateFilter = Boolean(dateRange && dateRange[0] && dateRange[1]);
    const rangeStart = hasDateFilter ? dateRange[0].startOf('day').toDate() : null;
    const rangeEnd = hasDateFilter ? dateRange[1].endOf('day').toDate() : null;

    let allowedCustomerIds = null;
    if (hasDateFilter) {
      allowedCustomerIds = new Set();
      customerTransactions.forEach(t => {
        const d = new Date(t.date);
        if (d >= rangeStart && d <= rangeEnd && t.customerId) {
          allowedCustomerIds.add(String(t.customerId));
        }
      });
      salesPool.forEach(s => {
        if (s.status === 'cancelled') return;
        const d = new Date(s.date);
        if (d >= rangeStart && d <= rangeEnd && s.customerId) {
          allowedCustomerIds.add(String(s.customerId));
        }
      });
    }

    const getSortTier = (c) => {
      if ((Number(c.balance) || 0) > 0) return 0;
      if (c.depositStatus === 'exhausted') return 2;
      return 1;
    };
    return customers
      .filter(c => {
        if (allowedCustomerIds && !allowedCustomerIds.has(String(c.id))) return false;
        if (!q) return true;
        return c.name.toLowerCase().includes(q) || (c.phone || '').includes(searchTerm);
      })
      .sort((a, b) => {
        const tierDiff = getSortTier(a) - getSortTier(b);
        if (tierDiff !== 0) return tierDiff;
        return 0;
      });
  }, [customers, customerTransactions, salesPool, searchTerm, dateRange]);

  // Liste détaillée de tous les remboursements pour la modale de détail (tous dashboards)
  const allRefundsList = React.useMemo(() => {
    const q = refundsSearchTerm.toLowerCase().trim();
    return customerTransactions
      .filter(tx => tx.type === 'refund' && !isDepositCancelled(tx))
      .map(tx => {
        const cust = customers.find(c => String(c.id) === String(tx.customerId));
        const storeName = stores.find(s => String(s.id) === String(tx.storeId))?.name || 'Magasin';
        const custTxnsDesc = customerTransactions
          .filter(t => String(t.customerId) === String(tx.customerId))
          .sort((a, b) => new Date(b.date) - new Date(a.date));
        const soldeAvant = computeSoldeAvantForTxn(cust || { balance: 0 }, custTxnsDesc, tx);
        return {
          ...tx,
          customer: cust || { id: tx.customerId, name: tx.customerName || 'Client', phone: tx.customerPhone || '', balance: 0 },
          customerName: tx.customerName || cust?.name || 'Client',
          customerPhone: tx.customerPhone || cust?.phone || '',
          storeName,
          soldeAvant,
        };
      })
      .filter(tx => {
        if (!q) return true;
        return (
          (tx.reference || '').toLowerCase().includes(q) ||
          (tx.customerName || '').toLowerCase().includes(q) ||
          (tx.customerPhone || '').toLowerCase().includes(q) ||
          (tx.cashier || '').toLowerCase().includes(q) ||
          (tx.storeName || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [customerTransactions, customers, stores, refundsSearchTerm]);

  const allDepositsList = React.useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    const hasDateFilter = Boolean(dateRange && dateRange[0] && dateRange[1]);
    const rangeStart = hasDateFilter ? dateRange[0].startOf('day').toDate() : null;
    const rangeEnd = hasDateFilter ? dateRange[1].endOf('day').toDate() : null;

    return customerTransactions
      .filter(tx => tx.type === 'deposit')
      .filter(tx => {
        if (hasDateFilter) {
          const d = new Date(tx.date);
          if (d < rangeStart || d > rangeEnd) return false;
        }
        if (depositStateFilter !== 'all' && tx.depositStatus !== depositStateFilter) return false;
        if (!q) return true;
        return (
          (tx.reference || '').toLowerCase().includes(q) ||
          (tx.customerName || '').toLowerCase().includes(q) ||
          (tx.customerPhone || '').toLowerCase().includes(q) ||
          (tx.cashier || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [customerTransactions, depositStateFilter, searchTerm, dateRange]);

  // Ensemble des factures dépôts ayant encore un solde actif (> 0), filtrées par date/recherche si actives
  const activeBalanceDeposits = React.useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    const hasDateFilter = Boolean(dateRange && dateRange[0] && dateRange[1]);
    const rangeStart = hasDateFilter ? dateRange[0].startOf('day').toDate() : null;
    const rangeEnd = hasDateFilter ? dateRange[1].endOf('day').toDate() : null;

    return customerTransactions
      .filter(tx => {
        if (tx.type !== 'deposit' || isDepositCancelled(tx) || tx.depositStatus === 'cancelled') return false;
        const depAmt = Math.abs(Number(tx.amount || 0));
        const remAmt = tx.remainingAmount !== undefined ? Number(tx.remainingAmount) : depAmt;
        if (remAmt <= 0) return false;
        if (hasDateFilter) {
          const d = new Date(tx.date);
          if (d < rangeStart || d > rangeEnd) return false;
        }
        if (!q) return true;
        return (
          (tx.reference || '').toLowerCase().includes(q) ||
          (tx.customerName || '').toLowerCase().includes(q) ||
          (tx.customerPhone || '').toLowerCase().includes(q) ||
          (tx.cashier || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [customerTransactions, searchTerm, dateRange]);

  const handlePrintActiveDeposits = () => {
    if (activeBalanceDeposits.length === 0) {
      message.warning('Aucune facture dépôt avec un solde actif trouvée pour les critères sélectionnés.');
      return;
    }

    const totalInitial = activeBalanceDeposits.reduce((s, d) => s + Math.abs(Number(d.amount || 0)), 0);
    const totalUsed = activeBalanceDeposits.reduce((s, d) => s + Number(d.usedAmount || 0), 0);
    const totalRemaining = activeBalanceDeposits.reduce((s, d) => {
      const depAmt = Math.abs(Number(d.amount || 0));
      return s + (d.remainingAmount !== undefined ? Number(d.remainingAmount) : depAmt);
    }, 0);

    const periodText = (dateRange && dateRange[0] && dateRange[1])
      ? `Période : du ${dateRange[0].format('DD/MM/YYYY')} au ${dateRange[1].format('DD/MM/YYYY')}`
      : 'Toutes les dates';

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      message.error("Impossible d'ouvrir la fenêtre d'impression (vérifiez le bloqueur de popups).");
      return;
    }

    const rowsHtml = activeBalanceDeposits.map((dep, idx) => {
      const cust = customers.find(c => String(c.id) === String(dep.customerId));
      const storeName = stores.find(s => String(s.id) === String(dep.storeId))?.name || 'Magasin';
      const depAmt = Math.abs(Number(dep.amount || 0));
      const usedAmt = Number(dep.usedAmount || 0);
      const remAmt = dep.remainingAmount !== undefined ? Number(dep.remainingAmount) : depAmt;
      const statusLabel = dep.depositStatus === 'partial' ? 'Partiellement utilisé' : 'Disponible';
      return `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td style="font-family:monospace;font-weight:800;">${escapeHtml(dep.reference || `DEP-${dep.id}`)}</td>
          <td>${new Date(dep.date).toLocaleDateString('fr-FR')}</td>
          <td><strong>${escapeHtml(dep.customerName || cust?.name || 'Client')}</strong>${(dep.customerPhone || cust?.phone) ? `<br/><span style="font-size:10px;color:#475569;">${escapeHtml(dep.customerPhone || cust?.phone)}</span>` : ''}</td>
          <td>${escapeHtml(dep.cashier || '—')}<br/><span style="font-size:10px;color:#475569;">${escapeHtml(storeName)}</span></td>
          <td style="text-align:center;">${statusLabel}</td>
          <td style="text-align:right;">${formatPrice(depAmt)}</td>
          <td style="text-align:right;color:#1d4ed8;">${formatPrice(usedAmt)}</td>
          <td style="text-align:right;font-weight:900;color:#047857;">${formatPrice(remAmt)}</td>
        </tr>
      `;
    }).join('');

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>État des Factures Dépôts à Solde Actif</title>
          <style>
            @page { size: A4 portrait; margin: 0; }
            body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 0; padding: 10mm; font-size: 11px; }
            .meta-bar { display: flex; justify-content: space-between; align-items: center; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 12px; margin: 12px 0; font-size: 11px; }
            .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 12px; }
            .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; background: #fff; }
            .kpi-label { font-size: 9px; font-weight: 800; color: #64748b; text-transform: uppercase; }
            .kpi-val { font-size: 13px; font-weight: 900; margin-top: 2px; }
            table { width: 100%; border-collapse: collapse; margin-top: 6px; }
            th, td { border: 1px solid #cbd5e1; padding: 6px 8px; font-size: 10.5px; vertical-align: middle; }
            th { background: #f1f5f9; font-weight: 800; text-transform: uppercase; font-size: 9.5px; color: #334155; }
            tfoot td { background: #ecfdf5; font-weight: 900; border-top: 2px solid #0f172a; font-size: 11.5px; }
          </style>
        </head>
        <body>
          ${printHeaderHtml(companySettings, { title: 'FACTURES DÉPÔTS À SOLDE ACTIF' })}
          <div class="meta-bar">
            <span><strong>${periodText}</strong>${searchTerm ? ` · Filtre : "${escapeHtml(searchTerm)}"` : ''}</span>
            <span>Édité le ${new Date().toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</span>
          </div>
          <div class="kpis">
            <div class="kpi"><div class="kpi-label">Factures Actives</div><div class="kpi-val">${activeBalanceDeposits.length}</div></div>
            <div class="kpi"><div class="kpi-label">Total Initial</div><div class="kpi-val">${formatPrice(totalInitial)}</div></div>
            <div class="kpi"><div class="kpi-label">Déjà Utilisé / Remb.</div><div class="kpi-val" style="color:#1d4ed8;">${formatPrice(totalUsed)}</div></div>
            <div class="kpi" style="background:#ecfdf5;border-color:#6ee7b7;"><div class="kpi-label" style="color:#047857;">Solde Actif Restant</div><div class="kpi-val" style="color:#047857;">${formatPrice(totalRemaining)}</div></div>
          </div>
          <table>
            <thead>
              <tr>
                <th style="width:28px;text-align:center;">#</th>
                <th style="text-align:left;">Réf. Dépôt</th>
                <th style="text-align:left;">Date</th>
                <th style="text-align:left;">Client</th>
                <th style="text-align:left;">Caissier / Magasin</th>
                <th style="text-align:center;">État</th>
                <th style="text-align:right;">Montant Initial</th>
                <th style="text-align:right;">Utilisé / Remb.</th>
                <th style="text-align:right;">Solde Actif</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
            <tfoot>
              <tr>
                <td colspan="6" style="text-align:right;">TOTAUX (${activeBalanceDeposits.length} FACTURE(S) ACTIVE(S)) :</td>
                <td style="text-align:right;">${formatPrice(totalInitial)}</td>
                <td style="text-align:right;color:#1d4ed8;">${formatPrice(totalUsed)}</td>
                <td style="text-align:right;color:#047857;">${formatPrice(totalRemaining)}</td>
              </tr>
            </tfoot>
          </table>
          <script>window.onload = () => window.print();</script>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  const getCustomerTxns = (customerId) =>
    customerTransactions
      .filter(t => String(t.customerId) === String(customerId))
      .sort((a, b) => new Date(b.date) - new Date(a.date));

  const getCustomerInvoices = (customer) =>
    salesPool
      .filter(s =>
        s.status !== 'cancelled' &&
        (String(s.customerId) === String(customer.id) ||
          (s.customerName === customer.name && (!customer.phone || !s.customerPhone || s.customerPhone === customer.phone)))
      )
      .sort((a, b) => new Date(b.date) - new Date(a.date));

  const handleConfirmAction = async (amount, method) => {
    const customerId = activeCustomer.id;
    const balanceBefore = Number(activeCustomer.balance) || 0;
    let txn;
    setIsConfirmingAction(true);
    try {
      if (actionModal === 'deposit') {
        txn = await addCustomerDeposit(customerId, amount, method);
        if (txn?.error) { message.error(`Dépôt impossible: ${txn.error}`); return; }
        if (!txn) { message.error('Dépôt impossible. Erreur inconnue.'); return; }
        message.success(`Dépôt de ${formatPrice(amount)} enregistré !`);
      } else {
        txn = await refundCustomer(customerId, amount);
        if (txn?.error) { message.error(`Remboursement impossible: ${txn.error}`); return; }
        if (!txn) { message.error('Remboursement impossible.'); return; }
        message.success(`Remboursement ${txn.reference || ''} de ${formatPrice(amount)} effectué !`);
      }
      if (txn) printDepositReceipt(activeCustomer, txn, companySettings, stores, balanceBefore);
      setActionModal(null);
    } finally {
      setIsConfirmingAction(false);
    }
  };

  const handleCancelDeposit = async (txn) => {
    try {
      const cancellerName = currentUser?.name
        ? `${currentUser.name} (${currentUser.role === 'ceo' ? 'Admin/CEO' : (currentUser.role === 'cashier' ? 'Caissier' : currentUser.role)})`
        : 'Utilisateur';
      await cancelCustomerDeposit(txn.id, { cancelledBy: cancellerName });
      message.success(`La facture de dépôt ${txn.reference || ''} a été annulée. Le solde du client et la caisse ont été ajustés.`);
    } catch (err) {
      message.error(err.message || "Erreur lors de l'annulation du dépôt.");
    }
  };

  const handleCreateCustomer = () => {
    if (!newCustomerForm.name.trim()) { message.warning('Le nom est requis.'); return; }
    addCustomer(newCustomerForm);
    message.success('Client créé avec succès !');
    setShowNewCustomerModal(false);
    setNewCustomerForm({ name: '', phone: '' });
  };

  // ---- Customer Detail View ----
  if (activeCustomer) {
    const txns = getCustomerTxns(activeCustomer.id);
    const invoices = getCustomerInvoices(activeCustomer);

    return (
      <div className="space-y-6 animate-fade-in">
        <button
          onClick={() => setSelectedCustomer(null)}
          className="flex items-center gap-2 text-text-muted hover:text-primary transition-colors font-bold uppercase text-[0.7rem] tracking-widest cursor-pointer"
        >
          <ArrowLeftOutlined style={{ fontSize: 16 }} /> {t('s.retour_a_la_liste')}
        </button>

        {/* Customer Header Card */}
        <div className="glass-panel rounded-xl p-4">
          <div className="flex flex-col lg:flex-row items-start lg:items-center gap-4">
            <div className="w-16 h-16 rounded-2xl bg-primary/10 flex items-center justify-center text-primary shrink-0">
              <TeamOutlined style={{ fontSize: 32 }} />
            </div>
            <div className="flex-1">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-lg font-bold text-text-heading tracking-tight">{activeCustomer.name}</h2>
                {activeCustomer.depositStatus && activeCustomer.depositStatus !== 'none' && (
                  <DepositStateBadge status={activeCustomer.depositStatus} />
                )}
              </div>
              {activeCustomer.phone && (
                <div className="flex items-center gap-2 text-text-muted text-sm mt-1">
                  <PhoneOutlined style={{ fontSize: 14 }} /> {activeCustomer.phone}
                </div>
              )}
            </div>

            {/* Résumé chiffré des dépôts du client */}
            <div className="grid grid-cols-3 gap-2.5 w-full lg:w-auto">
              <div className="bg-black/[0.03] dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl px-4 py-3 text-center">
                <div className="text-[0.6rem] font-bold text-text-muted uppercase tracking-wider mb-0.5">Total Déposé</div>
                <div className="text-sm font-black text-text-heading">{formatPrice(activeCustomer.totalDeposited || 0)}</div>
              </div>
              <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl px-4 py-3 text-center">
                <div className="text-[0.6rem] font-bold text-blue-600 dark:text-blue-400 uppercase tracking-wider mb-0.5">Dépôt Utilisé</div>
                <div className="text-sm font-black text-blue-600 dark:text-blue-400">{formatPrice(activeCustomer.totalDepositUsed || 0)}</div>
              </div>
              <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-4 py-3 text-center">
                <div className="text-[0.6rem] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider mb-0.5 flex items-center justify-center gap-1">
                  <WalletOutlined style={{ fontSize: 11 }} /> {t('s.solde_disponible')}
                </div>
                <div className={`text-base font-black ${activeCustomer.balance > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-text-muted'}`}>
                  {formatPrice(activeCustomer.balance)}
                </div>
              </div>
            </div>
          </div>

          {/* Action buttons */}
          {!isReadOnlyRole && (
            <div className="flex gap-3 mt-6 pt-6 border-t border-black/5 dark:border-white/5">
              <Button icon={<VerticalAlignBottomOutlined style={{ fontSize: 16 }} />} className="flex-1 border-emerald-500 text-emerald-600 hover:bg-emerald-50" onClick={() => setActionModal('deposit')} >
                {t('s.faire_un_depot')}
              </Button>
              <Button icon={<VerticalAlignTopOutlined style={{ fontSize: 16 }} />} className="flex-1 border-red-400 text-red-500 hover:bg-red-50" onClick={() => setActionModal('refund')} disabled={activeCustomer.balance <= 0} >
                Remboursement
              </Button>
            </div>
          )}
        </div>

        {/* Transactions History */}
        <div className="glass-panel rounded-xl p-4">
          <h3 className="text-sm font-semibold text-text-heading uppercase tracking-widest mb-4 flex items-center gap-2">
            <WalletOutlined style={{ fontSize: 16 }} className="text-primary" /> {t('s.mouvements_du_compte')}
          </h3>
          {txns.length === 0 ? (
            <div className="text-center py-12 text-text-muted opacity-40">
              <WalletOutlined style={{ fontSize: 32 }} className="mx-auto mb-2" />
              <p className="text-sm font-semibold">{t('s.aucun_mouvement_enregistre')}</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {txns.map(txn => {
                const cancelled = txn.type === 'deposit' && isDepositCancelled(txn);
                const isDepositRow = txn.type === 'deposit';
                const isSaleUsageRow = txn.type === 'sale' || txn.type === 'purchase';
                const linkedSale = isSaleUsageRow && txn.reference
                  ? salesPool.find(s => String(s.invoiceNumber || '').toUpperCase() === String(txn.reference).toUpperCase())
                  : null;
                const depAmt = Math.abs(Number(txn.amount || 0));
                const usedAmt = Number(txn.usedAmount || 0);
                const remAmt = txn.remainingAmount !== undefined ? Number(txn.remainingAmount) : depAmt;
                const pctUsed = depAmt > 0 ? Math.min(100, Math.round((usedAmt / depAmt) * 100)) : 0;
                const canCancelThisDeposit = isDepositRow && !cancelled && !isReadOnlyRole && !isCancellationExpired(txn) && (Number(activeCustomer.balance) || 0) >= depAmt;

                return (
                  <div
                    key={txn.id}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl transition-colors ${
                      cancelled
                        ? 'bg-red-500/5 opacity-70 border border-red-500/15'
                        : 'bg-black/5 dark:bg-white/5 hover:bg-primary/5'
                    }`}
                  >
                    <div className="flex items-start gap-3 flex-1 min-w-0">
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                        cancelled
                          ? 'bg-red-500/10 text-red-500'
                          : txn.type === 'deposit'
                            ? 'bg-emerald-500/10 text-emerald-500'
                            : txn.type === 'refund'
                              ? 'bg-red-500/10 text-red-500'
                              : 'bg-blue-500/10 text-blue-500'
                      }`}>
                        {txn.type === 'deposit' ? <RiseOutlined style={{ fontSize: 16 }} /> : txn.type === 'refund' ? <FallOutlined style={{ fontSize: 16 }} /> : <FileDoneOutlined style={{ fontSize: 16 }} />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <TxnBadge type={txn.type} />
                          <span className="text-xs text-text-heading font-bold font-mono">{txn.reference}</span>
                          {txn.method && (
                            <span className="text-[0.65rem] bg-black/5 dark:bg-white/10 px-2 py-0.5 rounded text-text-muted font-semibold">
                              {txn.method}
                            </span>
                          )}
                          {isDepositRow && (
                            <DepositStateBadge status={cancelled ? 'cancelled' : (txn.depositStatus || 'available')} />
                          )}
                        </div>
                        <div className="text-xs text-text-muted mt-0.5">
                          {new Date(txn.date).toLocaleString('fr-FR', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' })}
                          {txn.cashier ? ` · ${txn.cashier}` : ''}
                        </div>

                        {/* Détail d'utilisation en temps réel pour chaque facture de dépôt */}
                        {isDepositRow && !cancelled && (
                          <div className="mt-2 max-w-md space-y-1">
                            <div className="flex items-center gap-3 text-[0.7rem] font-semibold flex-wrap">
                              <span className="text-text-muted">Initial : <strong className="text-text-heading">{formatPrice(depAmt)}</strong></span>
                              <span className="text-blue-600 dark:text-blue-400">Utilisé : <strong>{formatPrice(usedAmt)}</strong></span>
                              <span className={remAmt > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-text-muted'}>
                                Reste : <strong>{formatPrice(remAmt)}</strong>
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${pctUsed >= 100 ? 'bg-slate-500' : pctUsed > 0 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                                style={{ width: `${pctUsed > 0 ? pctUsed : 100}%`, opacity: pctUsed === 0 ? 0.35 : 1 }}
                              />
                            </div>
                          </div>
                        )}

                        {cancelled && (txn.cancelledAt || txn.cancelledBy) && (
                          <div className="text-[0.65rem] text-red-500 font-bold mt-0.5">
                            Annulé {txn.cancelledAt ? `le ${new Date(txn.cancelledAt).toLocaleDateString('fr-FR')}` : ''} {txn.cancelledBy ? `par ${txn.cancelledBy}` : ''}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2.5 shrink-0">
                      <div className={`text-base font-black ${
                        cancelled
                          ? 'line-through text-text-muted'
                          : txn.amount >= 0
                            ? 'text-emerald-500'
                            : 'text-red-500'
                      }`}>
                        {txn.amount >= 0 ? '+' : '-'}{formatPrice(Math.abs(txn.amount))}
                      </div>
                      {linkedSale && (
                        <Button
                          size="small"
                          icon={<EyeOutlined style={{ fontSize: 13 }} />}
                          onClick={() => setSelectedInvoice(linkedSale)}
                          className="bg-primary/10 text-primary border-none hover:bg-primary hover:text-white font-semibold"
                        >
                          Facture
                        </Button>
                      )}
                      {(txn.type === 'deposit' || txn.type === 'refund') && (
                        <>
                          <button
                            onClick={() => {
                              const soldeAvant = computeSoldeAvantForTxn(activeCustomer, txns, txn);
                              setPreviewTxnReceipt({ customer: activeCustomer, txn, soldeAvant });
                            }}
                            className="w-8 h-8 rounded-lg bg-primary/10 text-primary hover:bg-primary hover:text-white flex items-center justify-center transition-all cursor-pointer"
                            title="Voir le reçu"
                          >
                            <EyeOutlined style={{ fontSize: 14 }} />
                          </button>
                          <button
                            onClick={() => {
                              const soldeAvant = computeSoldeAvantForTxn(activeCustomer, txns, txn);
                              printDepositReceipt(activeCustomer, txn, companySettings, stores, soldeAvant);
                            }}
                            className="w-8 h-8 rounded-lg bg-black/5 dark:bg-white/5 text-text-muted hover:text-primary hover:bg-primary/10 flex items-center justify-center transition-all cursor-pointer"
                            title={t('s.imprimer_le_recu')}
                          >
                            <PrinterOutlined style={{ fontSize: 14 }} />
                          </button>
                        </>
                      )}
                      {isDepositRow && !cancelled && !isReadOnlyRole && (
                        canCancelThisDeposit ? (
                          <Popconfirm
                            title="Annuler cette facture de dépôt ?"
                            description="Le montant sera déduit du solde du client et de la caisse. La facture restera visible dans l'historique avec le statut 'Annulé' (aucune suppression)."
                            onConfirm={() => handleCancelDeposit(txn)}
                            okText="Oui, annuler"
                            cancelText="Non"
                            okButtonProps={{ danger: true }}
                          >
                            <Button
                              danger
                              size="small"
                              icon={<CloseCircleOutlined style={{ fontSize: 13 }} />}
                              className="bg-red-500/10 border-red-500/20 hover:bg-red-500 hover:text-white font-semibold"
                            >
                              Annuler
                            </Button>
                          </Popconfirm>
                        ) : (
                          <Button
                            danger
                            size="small"
                            disabled
                            title="Impossible d'annuler ce dépôt car tout ou partie de son montant a déjà été utilisé."
                          >
                            Déjà utilisé
                          </Button>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Invoice History */}
        <div className="glass-panel rounded-xl p-4">
          <h3 className="text-sm font-semibold text-text-heading uppercase tracking-widest mb-4 flex items-center gap-2">
            <FileDoneOutlined style={{ fontSize: 16 }} className="text-primary" /> {t('s.historique_des_factures')}
          </h3>
          {invoices.length === 0 ? (
            <div className="text-center py-12 text-text-muted opacity-40">
              <FileDoneOutlined style={{ fontSize: 32 }} className="mx-auto mb-2" />
              <p className="text-sm font-semibold">{t('s.aucune_facture')}</p>
            </div>
          ) : (
            <div className="space-y-3">
              {invoices.map(invoice => (
                <div key={invoice.id} className="flex items-center justify-between p-4 rounded-xl bg-black/5 dark:bg-white/5 border border-transparent hover:border-primary/20 transition-all group">
                  <div className="flex items-center gap-4">
                    <div className="text-[0.75rem] font-semibold text-primary tracking-widest bg-primary/10 px-2 py-1 rounded-lg">{invoice.invoiceNumber}</div>
                    <div>
                      <div className="text-sm font-bold text-text-heading">
                        {new Date(invoice.date).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })}
                      </div>
                      <div className="text-[0.7rem] text-text-muted">{invoice.paymentMethod}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="text-right flex flex-col items-end">
                      <div className="text-sm font-semibold text-text-heading">{formatPrice(invoice.total)}</div>
                      {(invoice.amountDue > 0) && (
                        <div className="text-[0.65rem] font-bold text-red-500 bg-red-500/10 px-1.5 py-0.5 rounded mt-1">Reste: {formatPrice(invoice.amountDue)}</div>
                      )}
                    </div>
                    {invoice.amountDue > 0 && (
                      <button
                        onClick={() => setPaymentInvoice(invoice)}
                        className="h-10 px-3 rounded-lg bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500 hover:text-white transition-all duration-300 text-[0.7rem] font-semibold tracking-widest uppercase"
                      >
                        Payer
                      </button>
                    )}
                    <button
                      onClick={() => setSelectedInvoice(invoice)}
                      className="w-10 h-10 rounded-lg bg-primary text-white flex items-center justify-center shadow-lg shadow-primary/20 hover:scale-105 transition-transform"
                    >
                      <EyeOutlined style={{ fontSize: 18 }} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {selectedInvoice && <ReceiptView sale={selectedInvoice} onClose={() => setSelectedInvoice(null)} />}

        {actionModal && (
          <AccountActionModal
            customer={activeCustomer}
            action={actionModal}
            loading={isConfirmingAction}
            onClose={() => setActionModal(null)}
            onConfirm={handleConfirmAction}
          />
        )}
        
        {paymentInvoice && (
          <InvoicePaymentModal
            sale={paymentInvoice}
            customerBalance={Number(activeCustomer.balance) || 0}
            onClose={() => setPaymentInvoice(null)}
          />
        )}

        <DepositRefundPreviewModal
          data={previewTxnReceipt}
          companySettings={companySettings}
          stores={stores}
          onClose={() => setPreviewTxnReceipt(null)}
        />
      </div>
    );
  }

  // ---- Customer List & Deposit Invoices View ----
  return (
    <ConfigProvider locale={frFR}>
    <div className="space-y-6 animate-fade-in">
      {/* Cartes de synthèse globale de l'état des dépôts clients */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="glass-panel rounded-xl p-4">
          <div className="text-[0.65rem] font-bold uppercase tracking-wider text-text-muted">Total Dépôts Actifs</div>
          <div className="text-xl font-black text-text-heading mt-1">{formatPrice(globalDepositStats.totalDeposited)}</div>
        </div>
        <div className="glass-panel rounded-xl p-4 border-blue-500/20">
          <div className="text-[0.65rem] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">Dépôts Utilisés (Factures)</div>
          <div className="text-xl font-black text-blue-600 dark:text-blue-400 mt-1">{formatPrice(globalDepositStats.totalUsed)}</div>
        </div>
        <div
          role="button"
          tabIndex={0}
          onClick={() => setShowRefundsDetailModal(true)}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') setShowRefundsDetailModal(true); }}
          className="glass-panel rounded-xl p-4 border-rose-500/25 hover:border-rose-500/60 hover:shadow-md transition-all cursor-pointer group"
          title="Cliquer pour voir le détail des remboursements et imprimer leurs factures"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="text-[0.65rem] font-bold uppercase tracking-wider text-rose-500">Remboursements</div>
            <span className="text-[0.62rem] font-bold text-rose-500/80 group-hover:text-rose-500 flex items-center gap-1">
              <EyeOutlined style={{ fontSize: 11 }} /> Détails
            </span>
          </div>
          <div className="text-xl font-black text-rose-500 mt-1">{formatPrice(globalDepositStats.totalRefunded)}</div>
          <div className="text-[0.65rem] font-semibold text-text-muted mt-0.5">
            {allRefundsList.length} facture(s) · cliquer pour consulter
          </div>
        </div>
        <div className="glass-panel rounded-xl p-4 border-emerald-500/25 bg-emerald-500/[0.03]">
          <div className="text-[0.65rem] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Solde Dépôts Disponible</div>
          <div className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1">{formatPrice(globalDepositStats.totalRemaining)}</div>
        </div>
      </div>

      {/* Barre d'outils : Bascule Clients / Factures Dépôt + Plage de dates + Recherche + Impression Dépôts Actifs */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: 'clients', label: <span className="flex items-center gap-1.5 font-semibold"><TeamOutlined /> Comptes Clients ({filteredCustomers.length})</span> },
                { value: 'deposits', label: <span className="flex items-center gap-1.5 font-semibold"><UnorderedListOutlined /> Suivi des Factures Dépôt ({allDepositsList.length})</span> },
              ]}
            />
            {viewMode === 'deposits' && (
              <Select
                value={depositStateFilter}
                onChange={setDepositStateFilter}
                className="min-w-[180px]"
                options={[
                  { value: 'all', label: 'Tous les états' },
                  { value: 'available', label: 'Disponibles' },
                  { value: 'partial', label: 'Partiellement utilisés' },
                  { value: 'exhausted', label: 'Entièrement utilisés' },
                  { value: 'cancelled', label: 'Annulés' },
                ]}
              />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 justify-end">
            <RangePicker
              value={dateRange}
              onChange={setDateRange}
              allowClear
              format="DD/MM/YYYY"
              placeholder={['Date début', 'Date fin']}
              presets={[
                { label: "Aujourd'hui", value: [dayjs().startOf('day'), dayjs().endOf('day')] },
                { label: 'Cette semaine', value: [dayjs().startOf('week'), dayjs().endOf('week')] },
                { label: 'Ce mois', value: [dayjs().startOf('month'), dayjs().endOf('month')] },
              ]}
            />

            <Button
              icon={<PrinterOutlined style={{ fontSize: 15 }} />}
              onClick={handlePrintActiveDeposits}
              className="border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:border-emerald-500 font-semibold"
              title="Imprimer l'ensemble des factures dépôts qui ont encore un solde actif"
            >
              Imprimer dépôts actifs ({activeBalanceDeposits.length})
            </Button>

            {!isReadOnlyRole && (
              <Button type="primary" icon={<PlusOutlined style={{ fontSize: 16 }} />} onClick={() => setShowNewCustomerModal(true)}>
                {t('s.nouveau_client_2')}
              </Button>
            )}
          </div>
        </div>

        <div className="relative">
          <SearchOutlined style={{ fontSize: 18 }} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted opacity-50" />
          <input
            className="w-full bg-bg-secondary border border-black/10 dark:border-white/10 rounded-xl pl-11 pr-4 py-2.5 text-[0.88rem] text-text-heading placeholder-text-muted/40 focus:outline-none focus:border-primary/50 transition-all shadow-sm"
            placeholder={viewMode === 'deposits' ? 'Rechercher N° dépôt, client, caissier...' : t('s.rechercher_un_client')}
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
          />
        </div>
      </div>

      {viewMode === 'deposits' ? (
        <div className="glass-panel rounded-xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="bg-black/5 dark:bg-white/5 border-b border-black/10 dark:border-white/10">
                <tr>
                  <th className="px-4 py-3.5 text-[0.65rem] font-bold uppercase tracking-wider text-text-muted">Réf. Dépôt</th>
                  <th className="px-4 py-3.5 text-[0.65rem] font-bold uppercase tracking-wider text-text-muted">Date</th>
                  <th className="px-4 py-3.5 text-[0.65rem] font-bold uppercase tracking-wider text-text-muted">Client</th>
                  <th className="px-4 py-3.5 text-[0.65rem] font-bold uppercase tracking-wider text-text-muted">Caissier / Magasin</th>
                  <th className="px-4 py-3.5 text-[0.65rem] font-bold uppercase tracking-wider text-text-muted text-right">Montant Initial</th>
                  <th className="px-4 py-3.5 text-[0.65rem] font-bold uppercase tracking-wider text-blue-500 text-right">Utilisé</th>
                  <th className="px-4 py-3.5 text-[0.65rem] font-bold uppercase tracking-wider text-emerald-600 text-right">Reste Disponible</th>
                  <th className="px-4 py-3.5 text-[0.65rem] font-bold uppercase tracking-wider text-text-muted text-center">État du Dépôt</th>
                  <th className="px-4 py-3.5 text-[0.65rem] font-bold uppercase tracking-wider text-text-muted text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 dark:divide-white/5">
                {allDepositsList.map(dep => {
                  const cancelled = isDepositCancelled(dep) || dep.depositStatus === 'cancelled';
                  const cust = customers.find(c => String(c.id) === String(dep.customerId));
                  const storeName = stores.find(s => String(s.id) === String(dep.storeId))?.name || 'Magasin';
                  const depAmt = Math.abs(Number(dep.amount || 0));
                  const usedAmt = Number(dep.usedAmount || 0);
                  const remAmt = dep.remainingAmount !== undefined ? Number(dep.remainingAmount) : (cancelled ? 0 : depAmt);

                  return (
                    <tr
                      key={dep.id}
                      onClick={() => cust && setSelectedCustomer(cust)}
                      className={`hover:bg-primary/5 transition-colors cursor-pointer ${cancelled ? 'opacity-65 bg-red-500/[0.03]' : ''}`}
                    >
                      <td className="px-4 py-3.5 font-mono font-bold text-primary">
                        {dep.reference || `DEP-${dep.id}`}
                        {dep.method && (
                          <div className="text-[0.62rem] font-sans text-text-muted font-medium">{dep.method}</div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="font-bold text-text-heading">{new Date(dep.date).toLocaleDateString('fr-FR')}</div>
                        <div className="text-[0.65rem] text-text-muted">{new Date(dep.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-bold text-text-heading">{dep.customerName || cust?.name || 'Client'}</div>
                        {(dep.customerPhone || cust?.phone) && (
                          <div className="text-[0.65rem] text-text-muted">{dep.customerPhone || cust?.phone}</div>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-text-secondary">{dep.cashier || '—'}</div>
                        <div className="text-[0.65rem] text-text-muted flex items-center gap-1">
                          <ShopOutlined style={{ fontSize: 10 }} /> {storeName}
                        </div>
                      </td>
                      <td className={`px-4 py-3.5 text-right font-bold whitespace-nowrap ${cancelled ? 'line-through text-text-muted' : 'text-text-heading'}`}>
                        {formatPrice(depAmt)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                        {cancelled ? '—' : formatPrice(usedAmt)}
                      </td>
                      <td className={`px-4 py-3.5 text-right font-black whitespace-nowrap ${cancelled ? 'text-text-muted' : remAmt > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-text-muted'}`}>
                        {cancelled ? '0 FCFA' : formatPrice(remAmt)}
                      </td>
                      <td className="px-4 py-3.5 text-center whitespace-nowrap">
                        <DepositStateBadge status={cancelled ? 'cancelled' : (dep.depositStatus || 'available')} />
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap" onClick={e => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1.5">
                          {cust && (
                            <Button
                              size="small"
                              icon={<PrinterOutlined />}
                              onClick={() => printDepositReceipt(cust, dep, companySettings, stores)}
                              title="Imprimer le reçu"
                            />
                          )}
                          {cust && (
                            <Button
                              size="small"
                              type="primary"
                              ghost
                              onClick={() => setSelectedCustomer(cust)}
                            >
                              Compte
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {allDepositsList.length === 0 && (
                  <tr>
                    <td colSpan="9" className="py-16 text-center text-text-muted font-semibold">
                      Aucune facture de dépôt trouvée pour ces critères.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : filteredCustomers.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 opacity-40 gap-4">
          <TeamOutlined style={{ fontSize: 48 }} className="text-text-muted" />
          <p className="text-text-secondary font-semibold">{t('s.aucun_client_trouve')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredCustomers.map(customer => {
            const isFinished = customer.depositStatus === 'exhausted' && Number(customer.balance || 0) <= 0;
            return (
            <div
              key={customer.id}
              className={`glass-panel rounded-xl p-4 hover:shadow-sm hover:border-primary/20 transition-all group cursor-pointer ${isFinished ? 'opacity-80' : ''}`}
              onClick={() => setSelectedCustomer(customer)}
            >
              <div className="flex items-start justify-between gap-2 mb-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center text-primary group-hover:scale-110 transition-transform shrink-0">
                    <TeamOutlined style={{ fontSize: 24 }} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-base font-black text-text-heading truncate tracking-tight">{customer.name}</h3>
                    <p className="text-[0.75rem] text-text-muted font-medium">{customer.phone || 'Sans téléphone'}</p>
                  </div>
                </div>
                {customer.depositStatus && customer.depositStatus !== 'none' && (
                  <DepositStateBadge status={customer.depositStatus} />
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 pt-4 border-t border-black/5 dark:border-white/5">
                <div>
                  <div className="text-[0.58rem] font-semibold text-text-muted uppercase tracking-wider mb-0.5">{t('s.total_achats')}</div>
                  <div className="text-xs font-bold text-primary">{formatPrice(customer.totalSpent)}</div>
                </div>
                <div className="text-center">
                  <div className="text-[0.58rem] font-semibold text-blue-500 uppercase tracking-wider mb-0.5">Dépôt utilisé</div>
                  <div className="text-xs font-bold text-blue-600 dark:text-blue-400">{formatPrice(customer.totalDepositUsed || 0)}</div>
                </div>
                <div className="text-right">
                  <div className="text-[0.58rem] font-semibold text-text-muted uppercase tracking-wider mb-0.5 flex items-center justify-end gap-1">
                    <WalletOutlined style={{ fontSize: 10 }} /> {t('s.solde')}
                  </div>
                  <div className={`text-sm font-black ${customer.balance > 0 ? 'text-emerald-500' : 'text-text-muted'}`}>
                    {formatPrice(customer.balance)}
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-center py-2 rounded-lg bg-black/5 dark:bg-white/5 text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest group-hover:bg-primary group-hover:text-white transition-colors">
                {t('s.voir_le_compte')}
              </div>
            </div>
            );
          })}
        </div>
      )}

      {/* Modale Détail des Remboursements Clients (tous dashboards) */}
      <Modal
        open={showRefundsDetailModal}
        onClose={() => setShowRefundsDetailModal(false)}
        width={900}
        title={
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-rose-500/15 text-rose-500 flex items-center justify-center">
              <FallOutlined style={{ fontSize: 16 }} />
            </div>
            <div>
              <div className="font-bold text-text-heading text-sm">Détail des Remboursements Clients</div>
              <div className="text-[0.7rem] text-text-muted font-medium">
                {allRefundsList.length} facture(s) — Total remboursé : <strong className="text-rose-500">{formatPrice(globalDepositStats.totalRefunded)}</strong>
              </div>
            </div>
          </div>
        }
        footer={
          <div className="flex justify-end w-full">
            <Button onClick={() => setShowRefundsDetailModal(false)}>Fermer</Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="relative">
            <SearchOutlined style={{ fontSize: 15 }} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted opacity-60" />
            <input
              className="w-full bg-bg-secondary border border-black/10 dark:border-white/10 rounded-xl pl-10 pr-4 py-2 text-xs text-text-heading placeholder-text-muted/50 focus:outline-none focus:border-primary/50"
              placeholder="Rechercher par N° remboursement (REM-...), client, caissier, magasin..."
              value={refundsSearchTerm}
              onChange={e => setRefundsSearchTerm(e.target.value)}
            />
          </div>

          <div className="overflow-x-auto max-h-[60vh] custom-scrollbar rounded-xl border border-black/10 dark:border-white/10">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="bg-black/5 dark:bg-white/5 border-b border-black/10 dark:border-white/10 sticky top-0">
                <tr>
                  <th className="px-3.5 py-2.5 text-[0.65rem] font-bold uppercase tracking-wider text-text-muted">N° Facture</th>
                  <th className="px-3.5 py-2.5 text-[0.65rem] font-bold uppercase tracking-wider text-text-muted">Date</th>
                  <th className="px-3.5 py-2.5 text-[0.65rem] font-bold uppercase tracking-wider text-text-muted">Client</th>
                  <th className="px-3.5 py-2.5 text-[0.65rem] font-bold uppercase tracking-wider text-text-muted">Caissier / Magasin</th>
                  <th className="px-3.5 py-2.5 text-[0.65rem] font-bold uppercase tracking-wider text-rose-500 text-right">Montant</th>
                  <th className="px-3.5 py-2.5 text-[0.65rem] font-bold uppercase tracking-wider text-text-muted text-right">Facture</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 dark:divide-white/5">
                {allRefundsList.map(ref => (
                  <tr key={ref.id} className="hover:bg-rose-500/[0.04] transition-colors">
                    <td className="px-3.5 py-3 font-mono font-bold text-rose-500 whitespace-nowrap">
                      {ref.reference || `REM-${ref.id}`}
                    </td>
                    <td className="px-3.5 py-3 whitespace-nowrap">
                      <div className="font-bold text-text-heading">{new Date(ref.date).toLocaleDateString('fr-FR')}</div>
                      <div className="text-[0.65rem] text-text-muted">
                        {new Date(ref.date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    </td>
                    <td className="px-3.5 py-3">
                      <button
                        type="button"
                        onClick={() => {
                          const found = customers.find(c => String(c.id) === String(ref.customerId));
                          if (found) {
                            setShowRefundsDetailModal(false);
                            setSelectedCustomer(found);
                          }
                        }}
                        className="font-bold text-text-heading hover:text-primary transition-colors text-left cursor-pointer"
                      >
                        {ref.customerName}
                      </button>
                      {ref.customerPhone && (
                        <div className="text-[0.65rem] text-text-muted">{ref.customerPhone}</div>
                      )}
                    </td>
                    <td className="px-3.5 py-3">
                      <div className="font-semibold text-text-secondary">{ref.cashier || '—'}</div>
                      <div className="text-[0.65rem] text-text-muted flex items-center gap-1">
                        <ShopOutlined style={{ fontSize: 10 }} /> {ref.storeName}
                      </div>
                    </td>
                    <td className="px-3.5 py-3 text-right font-black text-rose-500 whitespace-nowrap">
                      -{formatPrice(Math.abs(Number(ref.amount) || 0))}
                    </td>
                    <td className="px-3.5 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          size="small"
                          type="primary"
                          ghost
                          icon={<EyeOutlined />}
                          onClick={() => setPreviewTxnReceipt({
                            customer: ref.customer,
                            txn: ref,
                            soldeAvant: ref.soldeAvant,
                          })}
                        >
                          Voir
                        </Button>
                        <Button
                          size="small"
                          icon={<PrinterOutlined />}
                          onClick={() => printDepositReceipt(ref.customer, ref, companySettings, stores, ref.soldeAvant)}
                          title="Imprimer le reçu de remboursement"
                        />
                      </div>
                    </td>
                  </tr>
                ))}
                {allRefundsList.length === 0 && (
                  <tr>
                    <td colSpan="6" className="py-14 text-center text-text-muted font-semibold">
                      Aucun remboursement enregistré pour ces critères.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </Modal>

      <DepositRefundPreviewModal
        data={previewTxnReceipt}
        companySettings={companySettings}
        stores={stores}
        onClose={() => setPreviewTxnReceipt(null)}
      />

      {/* New Customer Modal */}
      <Modal
        title={t('s.nouveau_client')}
        open={showNewCustomerModal}
        onClose={() => setShowNewCustomerModal(false)}
        footer={null}
      >
        <div className="space-y-4 pt-4">
          <div>
            <label className="text-xs font-semibold text-text-muted uppercase tracking-widest block mb-2">{t('s.nom_complet_3')}</label>
            <input
              className="w-full bg-bg-secondary border border-black/10 dark:border-white/10 rounded-xl px-4 py-3 text-sm text-text-heading focus:outline-none focus:border-primary/50 transition-all"
              placeholder={t('s.ex_jean_dupont')}
              value={newCustomerForm.name}
              onChange={e => setNewCustomerForm(p => ({ ...p, name: e.target.value }))}
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-text-muted uppercase tracking-widest block mb-2">{t('s.telephone')}</label>
            <input
              className="w-full bg-bg-secondary border border-black/10 dark:border-white/10 rounded-xl px-4 py-3 text-sm text-text-heading focus:outline-none focus:border-primary/50 transition-all"
              placeholder={t('s.ex_06_00_00_00_00')}
              value={newCustomerForm.phone}
              onChange={e => setNewCustomerForm(p => ({ ...p, phone: e.target.value }))}
            />
          </div>
          <div className="flex gap-3 pt-2">
            <Button className="flex-1" onClick={() => setShowNewCustomerModal(false)}>{t('s.annuler')}</Button>
            <Button type="primary" className="flex-1" onClick={handleCreateCustomer}>
              {t('s.creer_le_client')}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
    </ConfigProvider>
  );
};

export default CustomerList;
