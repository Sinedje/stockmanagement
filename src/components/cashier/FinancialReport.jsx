import { Button, Select } from '../ui';
import { useT } from '../../i18n/I18nContext';
import React, { useState, useMemo, useEffect } from 'react';
import { message } from 'antd';
import dayjs from 'dayjs';
import { useOnlineStatus } from '../../offline/useOnlineStatus';
import { useOfflineQueue } from '../../offline/useOfflineQueue';
import { formatPrice } from '../../context/StoreContext';
import { useAuth } from '../../context/AuthContext';
import { useSales, useCustomers, useSettings, useStores } from '../../hooks';
import { isDepositCancelled, isExchangeCreditDeposit, buildCreditReferencesByInvoiceMap } from '../../utils/businessRules';
import Modal from '../common/Modal';
import DateField from '../common/DateField';
import CashReportA4, { printCashReportElement } from '../common/CashReportA4';
import { BarChartOutlined, CalculatorOutlined, CalendarOutlined, CheckCircleOutlined, ClockCircleOutlined, CreditCardOutlined, DropboxOutlined, ExclamationCircleOutlined, EyeOutlined, FileTextOutlined, HistoryOutlined, InboxOutlined, LockOutlined, MinusCircleOutlined, PlusCircleOutlined, PrinterOutlined, RiseOutlined, UpCircleOutlined, WalletOutlined, WarningOutlined, DeleteOutlined } from '@ant-design/icons';

const toLocalDateKey = (val) => {
  if (!val) return '';
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

/**
 * Montant d'une facture réglé avec le dépôt (compte) du client.
 * Ce montant a déjà été encaissé lors du dépôt : il ne doit PAS être retiré du total des ventes,
 * mais il n'entre pas non plus une seconde fois dans le tiroir-caisse.
 */
const getSaleDepositUsed = (s) => {
  if (!s) return 0;
  const total = Number(s.total) || 0;
  if (s.accountPayment !== undefined && s.accountPayment !== null) {
    return Math.min(Number(s.accountPayment) || 0, total);
  }
  const pays = Array.isArray(s.payments) && s.payments.length > 0 ? s.payments : (s.paymentHistory || []);
  const fromPayments = pays
    .filter(p => p.method === 'Compte Client')
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
  if (fromPayments > 0) return Math.min(fromPayments, total);
  if (s.paymentMethod === 'Compte Client') return Math.min(Number(s.amountPaid ?? total) || 0, total);
  return 0;
};

const parseInvoiceSeq = (invNum) => {
  const m = String(invNum || '').trim().match(/^([A-Za-z]+)-?(\d+)$/);
  if (!m) return null;
  return { prefix: m[1].toUpperCase(), num: parseInt(m[2], 10), pad: m[2].length };
};

const compareSalesBySeq = (a, b) => {
  const sa = parseInvoiceSeq(a.invoiceNumber);
  const sb = parseInvoiceSeq(b.invoiceNumber);
  if (sa && sb && sa.prefix === sb.prefix) return sa.num - sb.num;
  return new Date(a.date) - new Date(b.date);
};

const parseLocalDateBounds = (ymd) => {
  const [y, m, d] = (ymd || '').split('-').map(Number);
  if (!y || !m || !d) {
    const now = new Date();
    return {
      start: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0),
      end: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999),
      lateOpIso: now.toISOString(),
      closureIso: now.toISOString(),
    };
  }
  const start = new Date(y, m - 1, d, 0, 0, 0, 0);
  const end = new Date(y, m - 1, d, 23, 59, 59, 999);
  const lateOpIso = new Date(y, m - 1, d, 23, 55, 0, 0).toISOString();
  const closureIso = new Date(y, m - 1, d, 23, 59, 59, 0).toISOString();
  return { start, end, lateOpIso, closureIso };
};

const formatDateKeyFr = (ymd) => {
  if (!ymd) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  return new Date(y, m - 1, d, 12, 0, 0).toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
};

const formatShortDateKeyFr = (ymd) => {
  if (!ymd) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  return new Date(y, m - 1, d, 12, 0, 0).toLocaleDateString('fr-FR');
};


const FinancialReport = () => {
  const t = useT();

  // Deux conditions distinctes : le serveur doit répondre, et aucune vente ne
  // doit rester en file. Une clôture calculée sur des données partielles reste
  // fausse même après la synchronisation.
  const { online } = useOnlineStatus();
  const { pending } = useOfflineQueue();
  const canClose = online && pending === 0;
  const blockReason = !online
    ? "Clôture indisponible hors connexion : le bilan doit refléter les ventes de tous les postes."
    : pending > 0
      ? `${pending} vente${pending > 1 ? 's' : ''} en attente de transmission. Attendez leur envoi pour clôturer.`
      : '';
  const { currentUser } = useAuth();
  const { 
    sales, allSales = [], expenses, addExpense, removeExpense,
    initialCashFund, isCashFundInitialized, initializeCashFund, cashInitializationDate,
    versements, addVersement, removeVersement, currentCashBalance,
    lastClosingBalance, closeCashSession, cashReports
  } = useSales();
  const { customerTransactions, customers } = useCustomers();
  const { companySettings } = useSettings();
  const { stores, activeStoreId } = useStores();
  
  const cashierStore = stores?.find(s => String(s.id) === String(currentUser?.storeId || activeStoreId)) || { name: 'Magasin Inconnu' };

  const todayKey = toLocalDateKey(new Date());
  const [startInvoice, setStartInvoice] = useState('');
  const [endInvoice, setEndInvoice] = useState('');
  const [reportType, setReportType] = useState('journalier');
  const [selectedClosureDate, setSelectedClosureDate] = useState(() => toLocalDateKey(new Date()));
  const [lateClosureReason, setLateClosureReason] = useState('Empêchement / mauvais réseau la veille');
  const [isClosing, setIsClosing] = useState(false);
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [showVersementModal, setShowVersementModal] = useState(false);
  const [newExpense, setNewExpense] = useState({ label: '', amount: 0 });
  const [newVersement, setNewVersement] = useState(0);
  const [tempInitialFund, setTempInitialFund] = useState(lastClosingBalance || 0);
  const [showClosureModal, setShowClosureModal] = useState(false);
  const [showA4Preview, setShowA4Preview] = useState(false);

  useEffect(() => {
    if (!isCashFundInitialized) {
      setTempInitialFund(lastClosingBalance || 0);
    }
  }, [isCashFundInitialized, lastClosingBalance]);

  const isCustomRangeMode = Boolean(startInvoice || endInvoice);

  const targetClosureKey = (reportType === 'journalier' && !isCustomRangeMode && selectedClosureDate)
    ? selectedClosureDate
    : todayKey;

  const isBackdatedMode = reportType === 'journalier' && !isCustomRangeMode && Boolean(selectedClosureDate) && selectedClosureDate < todayKey;

  // Toutes les factures du caissier connecté dans ce magasin (Y COMPRIS les annulées pour ne sauter aucun numéro)
  const myAllSales = useMemo(() =>
    sales
      .filter(s => s.cashier === currentUser?.name && String(s.storeId) === String(cashierStore?.id) && s.type !== 'return' && s.paymentMethod !== 'Reprise Antérieure')
      .sort(compareSalesBySeq),
    [sales, currentUser, cashierStore]
  );

  // Résolution des numéros de factures d'avoir (RET-... / AVOIR-...) ou de dépôt (DEPOT-...) utilisés sur chaque facture
  const creditRefsByInvoice = useMemo(
    () => buildCreditReferencesByInvoiceMap(customers, customerTransactions, allSales),
    [customers, customerTransactions, allSales]
  );

  // Ventes actives uniquement (non annulées)
  const mySales = useMemo(() =>
    myAllSales.filter(s => s.status !== 'cancelled'),
    [myAllSales]
  );

  // Filtrer uniquement les dépenses du caissier connecté et du magasin actif, triées par date décroissante
  const myExpenses = useMemo(() => 
    expenses
      .filter(e => e.cashier === currentUser?.name && String(e.storeId) === String(cashierStore?.id))
      .sort((a, b) => new Date(b.date) - new Date(a.date)),
    [expenses, currentUser, cashierStore]
  );

  // Filtrer les versements du caissier et du magasin actif, triés par date décroissante
  const myVersements = useMemo(() => 
    versements
      .filter(v => v.cashier === currentUser?.name && String(v.storeId) === String(cashierStore?.id))
      .sort((a, b) => new Date(b.date) - new Date(a.date)),
    [versements, currentUser, cashierStore]
  );

  // Filtrer les factures dépôt en espèces (hors avoirs d'échange) et remboursements clients du caissier et du magasin actif
  const myDeposits = useMemo(() =>
    customerTransactions
      .filter(t =>
        t.type === 'deposit' &&
        !isDepositCancelled(t) &&
        !isExchangeCreditDeposit(t) &&
        (t.cashier === currentUser?.name || (!t.cashier && (!t.storeId || String(t.storeId) === String(cashierStore?.id)))) &&
        (!t.storeId || String(t.storeId) === String(cashierStore?.id))
      )
      .map(t => ({
        ...t,
        customerName: t.customerName || customers?.find(c => String(c.id) === String(t.customerId))?.name || 'Client',
      }))
      .sort((a, b) => new Date(b.date) - new Date(a.date)),
    [customerTransactions, customers, currentUser, cashierStore]
  );
  const myRefunds = useMemo(() =>
    customerTransactions
      .filter(t =>
        t.type === 'refund' &&
        (t.cashier === currentUser?.name || (!t.cashier && (!t.storeId || String(t.storeId) === String(cashierStore?.id)))) &&
        (!t.storeId || String(t.storeId) === String(cashierStore?.id))
      )
      .map(t => ({
        ...t,
        customerName: t.customerName || customers?.find(c => String(c.id) === String(t.customerId))?.name || 'Client',
      })),
    [customerTransactions, customers, currentUser, cashierStore]
  );

  // Extraire tous les numéros de facture dans l'ordre continu (annulées incluses) pour les sélecteurs
  const invoiceNumbers = useMemo(() => {
    return myAllSales
      .map(s => s.invoiceNumber)
      .filter(Boolean);
  }, [myAllSales]);

  const invoiceSelectOptions = useMemo(() => {
    return myAllSales
      .filter(s => Boolean(s.invoiceNumber))
      .map(s => ({
        value: s.invoiceNumber,
        label: s.status === 'cancelled'
          ? `${s.invoiceNumber} (Annulée)`
          : `${s.invoiceNumber} (${new Date(s.date).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })})`,
      }));
  }, [myAllSales]);

  // Bilans déjà enregistrés pour ce caissier dans ce magasin (du plus récent au plus ancien)
  const myCashReports = useMemo(() =>
    [...(cashReports || [])]
      .filter(r => r.cashier === currentUser?.name && String(r.storeId) === String(cashierStore?.id))
      .sort((a, b) => new Date(b.date) - new Date(a.date)),
    [cashReports, currentUser, cashierStore]
  );

  const closedDateKeys = useMemo(() =>
    new Set(myCashReports.map(r => toLocalDateKey(r.date)).filter(Boolean)),
    [myCashReports]
  );

  // Ensemble des numéros de facture déjà inclus dans un bilan de caisse clôturé
  const closedInvoiceNumbersSet = useMemo(() => {
    const set = new Set();
    myCashReports.forEach(r => {
      (r.invoicesList || []).forEach(inv => {
        if (!inv.isDeposit && inv.number) {
          set.add(String(inv.number).trim().toUpperCase());
        }
      });
    });
    return set;
  }, [myCashReports]);

  // Factures émises avant aujourd'hui mais NON encore incluses dans un bilan de caisse clôturé
  // (ex: factures faites hier soir après la clôture d'hier, ou journée d'hier non clôturée)
  const unclosedPriorInvoices = useMemo(() => {
    const now = new Date();
    const lookback7 = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7, 0, 0, 0, 0);
    const lastReport = myCashReports[0];
    const lastReportTime = lastReport?.date ? new Date(lastReport.date).getTime() : 0;

    return myAllSales.filter(s => {
      if (!s.invoiceNumber) return false;
      const key = toLocalDateKey(s.date);
      if (!key || key >= todayKey) return false;
      const normNum = String(s.invoiceNumber).trim().toUpperCase();
      if (closedInvoiceNumbersSet.has(normNum)) return false;
      const saleTime = new Date(s.date).getTime();
      if (lastReportTime > 0) {
        // Soit faite après la dernière clôture, soit sur une journée non clôturée récente
        return saleTime > lastReportTime || (!closedDateKeys.has(key) && saleTime >= lookback7.getTime());
      }
      return saleTime >= lookback7.getTime();
    });
  }, [myAllSales, myCashReports, closedInvoiceNumbersSet, closedDateKeys, todayKey]);

  // Détecter automatiquement les journées précédentes ayant eu de l'activité mais non clôturées
  const unclosedPastDays = useMemo(() => {
    const now = new Date();
    const lookback30 = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30, 0, 0, 0, 0);
    const lookback7 = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7, 0, 0, 0, 0);

    let minScanDate = lookback7;
    if (myCashReports.length > 0) {
      const earliestClosure = new Date(myCashReports[myCashReports.length - 1].date);
      earliestClosure.setHours(0, 0, 0, 0);
      minScanDate = earliestClosure > lookback30 ? earliestClosure : lookback30;
    }
    const minScanKey = toLocalDateKey(minScanDate);
    const dayMap = new Map();

    const registerOp = (dateVal, kind) => {
      const key = toLocalDateKey(dateVal);
      if (!key || key >= todayKey || key < minScanKey || closedDateKeys.has(key)) return;
      const entry = dayMap.get(key) || { dateKey: key, salesCount: 0, depositsCount: 0, totalOps: 0 };
      if (kind === 'sale') entry.salesCount += 1;
      if (kind === 'deposit') entry.depositsCount += 1;
      entry.totalOps += 1;
      dayMap.set(key, entry);
    };

    mySales.forEach(s => registerOp(s.date, 'sale'));
    myDeposits.forEach(d => registerOp(d.date, 'deposit'));
    myExpenses.forEach(e => registerOp(e.date, 'expense'));
    myVersements.forEach(v => registerOp(v.date, 'versement'));
    myRefunds.forEach(r => registerOp(r.date, 'refund'));
    customerTransactions
      .filter(t => t.type === 'invoice_payment' && t.cashier === currentUser?.name && (!t.storeId || String(t.storeId) === String(cashierStore?.id)))
      .forEach(t => registerOp(t.date, 'recovery'));

    return Array.from(dayMap.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  }, [mySales, myDeposits, myExpenses, myVersements, myRefunds, customerTransactions, myCashReports, closedDateKeys, todayKey, currentUser, cashierStore]);

  // Filtrer les factures (actives ET annulées) selon la plage de factures, la date comptable ou la période
  const filteredAllSales = useMemo(() => {
    let result = [...myAllSales];
    
    if (isCustomRangeMode) {
      const effStart = startInvoice || invoiceNumbers[0];
      const effEnd = endInvoice || invoiceNumbers[invoiceNumbers.length - 1];
      const startIndex = invoiceNumbers.indexOf(effStart);
      const endIndex = invoiceNumbers.indexOf(effEnd);
      
      if (startIndex !== -1 && endIndex !== -1) {
        const start = Math.min(startIndex, endIndex);
        const end = Math.max(startIndex, endIndex);
        const allowedNumbers = new Set(invoiceNumbers.slice(start, end + 1));
        result = result.filter(s => allowedNumbers.has(s.invoiceNumber));
      }
    } else if (reportType === 'journalier') {
      const { start, end } = parseLocalDateBounds(targetClosureKey);
      result = result.filter(s => {
        const d = new Date(s.date);
        return d >= start && d <= end;
      });
    } else {
      const now = new Date();
      const startOfPeriod = new Date();
      switch (reportType) {
        case 'hebdomadaire': startOfPeriod.setDate(now.getDate() - 7); break;
        case 'mensuel': startOfPeriod.setMonth(now.getMonth() - 1); break;
        default: startOfPeriod.setHours(0,0,0,0); break;
      }
      result = result.filter(s => new Date(s.date) >= startOfPeriod);
    }
    return result.sort(compareSalesBySeq);
  }, [myAllSales, isCustomRangeMode, startInvoice, endInvoice, reportType, invoiceNumbers, targetClosureKey]);

  // Factures actives uniquement pour les calculs financiers (les annulées valent 0 FCFA)
  const filteredSales = useMemo(
    () => filteredAllSales.filter(s => s.status !== 'cancelled'),
    [filteredAllSales]
  );

  // Fenêtre temporelle exacte quand une plage de factures personnalisée est sélectionnée
  const customRangeBounds = useMemo(() => {
    if (!isCustomRangeMode || filteredAllSales.length === 0) return null;
    const times = filteredAllSales.map(s => new Date(s.date).getTime()).filter(t => !Number.isNaN(t));
    if (times.length === 0) return null;
    const minSaleDate = new Date(Math.min(...times));
    const maxSaleDate = new Date(Math.max(...times));
    const firstDayStart = new Date(minSaleDate);
    firstDayStart.setHours(0, 0, 0, 0);

    // Si une clôture précédente existe le même jour avant la 1re facture choisie, démarrer juste après cette clôture
    const priorClosureBeforeRange = myCashReports.find(r => new Date(r.date) < minSaleDate);
    const start = (priorClosureBeforeRange && new Date(priorClosureBeforeRange.date) > firstDayStart)
      ? new Date(new Date(priorClosureBeforeRange.date).getTime() + 1000)
      : firstDayStart;

    const lastInvoiceInSystem = invoiceNumbers[invoiceNumbers.length - 1];
    const effEnd = endInvoice || lastInvoiceInSystem;
    const isIncludingLatest = !effEnd || effEnd === lastInvoiceInSystem;
    const end = isIncludingLatest ? new Date() : (() => {
      const d = new Date(maxSaleDate);
      d.setHours(23, 59, 59, 999);
      return d;
    })();

    return { start, end };
  }, [isCustomRangeMode, filteredAllSales, myCashReports, invoiceNumbers, endInvoice]);

  // Filtrer les dépenses selon la période sélectionnée, la date comptable ou la plage de factures
  const filteredExpenses = useMemo(() => {
    let result = [...myExpenses];
    if (isCustomRangeMode) {
      if (customRangeBounds) {
        result = result.filter(e => {
          const d = new Date(e.date);
          return d >= customRangeBounds.start && d <= customRangeBounds.end;
        });
      }
      return result;
    }
    if (reportType === 'journalier') {
      const { start, end } = parseLocalDateBounds(targetClosureKey);
      if (isBackdatedMode) {
        return result.filter(e => {
          const d = new Date(e.date);
          return d >= start && d <= end;
        });
      }
      const lastReportDate = myCashReports[0]?.date ? new Date(myCashReports[0].date) : null;
      const effectiveMin = lastReportDate && lastReportDate > start ? lastReportDate : start;
      return result.filter(e => {
        const d = new Date(e.date);
        return d >= effectiveMin && d <= end;
      });
    }
    const now = new Date();
    const startOfPeriod = new Date();
    if (reportType === 'hebdomadaire') startOfPeriod.setDate(now.getDate() - 7);
    else if (reportType === 'mensuel') startOfPeriod.setMonth(now.getMonth() - 1);
    return result.filter(e => new Date(e.date) >= startOfPeriod);
  }, [myExpenses, isCustomRangeMode, customRangeBounds, reportType, targetClosureKey, isBackdatedMode, myCashReports]);

  // Filtrer les versements selon la période sélectionnée, la date comptable ou la plage de factures
  const filteredVersements = useMemo(() => {
    let result = [...myVersements];
    if (isCustomRangeMode) {
      if (customRangeBounds) {
        result = result.filter(v => {
          const d = new Date(v.date);
          return d >= customRangeBounds.start && d <= customRangeBounds.end;
        });
      }
      return result;
    }
    if (reportType === 'journalier') {
      const { start, end } = parseLocalDateBounds(targetClosureKey);
      if (isBackdatedMode) {
        return result.filter(v => {
          const d = new Date(v.date);
          return d >= start && d <= end;
        });
      }
      const lastReportDate = myCashReports[0]?.date ? new Date(myCashReports[0].date) : null;
      const effectiveMin = lastReportDate && lastReportDate > start ? lastReportDate : start;
      return result.filter(v => {
        const d = new Date(v.date);
        return d >= effectiveMin && d <= end;
      });
    }
    const now = new Date();
    const startOfPeriod = new Date();
    if (reportType === 'hebdomadaire') startOfPeriod.setDate(now.getDate() - 7);
    else if (reportType === 'mensuel') startOfPeriod.setMonth(now.getMonth() - 1);
    return result.filter(v => new Date(v.date) >= startOfPeriod);
  }, [myVersements, isCustomRangeMode, customRangeBounds, reportType, targetClosureKey, isBackdatedMode, myCashReports]);

  // Vérifier si la journée comptable sélectionnée est déjà clôturée pour ce caissier.
  // Important : si un bilan de rattrapage (veille) ou sur plage partielle a été validé aujourd'hui
  // mais qu'il existe encore des factures non clôturées pour cette journée, on NE bloque PAS la clôture !
  const hasUnclosedInvoicesOnSelectedDate = useMemo(() => {
    if (!targetClosureKey) return false;
    return myAllSales.some((s) => {
      if (!s.invoiceNumber) return false;
      if (toLocalDateKey(s.date) !== targetClosureKey) return false;
      return !closedInvoiceNumbersSet.has(String(s.invoiceNumber).trim().toUpperCase());
    });
  }, [myAllSales, targetClosureKey, closedInvoiceNumbersSet]);

  const hasClosedSelectedDate = useMemo(() => {
    if (!closedDateKeys.has(targetClosureKey)) return false;
    // Si de nouvelles factures (ou des factures d'aujourd'hui) ne sont pas encore incluses dans un bilan,
    // autoriser la clôture de la journée en cours !
    if (targetClosureKey === todayKey && hasUnclosedInvoicesOnSelectedDate) return false;
    return true;
  }, [closedDateKeys, targetClosureKey, todayKey, hasUnclosedInvoicesOnSelectedDate]);

  // Statistiques de la période sélectionnée
  const stats = useMemo(() => {
    const grossTotal = filteredSales.reduce((s, v) => s + (v.itemsTotal || v.total), 0);
    const totalDiscounts = filteredSales.reduce((s, v) => s + (v.discount || 0), 0);
    const netRevenue = grossTotal - totalDiscounts;

    const normalizePayMethod = (m) =>
      String(m || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

    let cashSalesOnly = 0;
    let bankSalesOnly = 0;
    let electronicSalesOnly = 0;
    let totalDepositUsed = 0;

    filteredSales.forEach((v) => {
      const depUsed = getSaleDepositUsed(v);
      totalDepositUsed += depUsed;

      const rawPayments = (Array.isArray(v.payments) && v.payments.length > 0)
        ? v.payments
        : (Array.isArray(v.paymentHistory) && v.paymentHistory.length > 0 ? v.paymentHistory : []);

      if (rawPayments.length > 0) {
        rawPayments.forEach((p) => {
          const amt = Number(p.amount || 0);
          if (!(amt > 0)) return;
          const m = normalizePayMethod(p.method);
          if (m.includes('compte client') || m.includes('depot')) return;
          if (m.includes('banque') || m.includes('virement') || m.includes('cheque') || m.includes('bank')) {
            bankSalesOnly += amt;
          } else if (
            m.includes('electronique') ||
            m.includes('carte') ||
            m.includes('mobile') ||
            m.includes('orange') ||
            m.includes('mtn') ||
            m.includes('momo') ||
            m === 'om'
          ) {
            electronicSalesOnly += amt;
          } else {
            cashSalesOnly += amt;
          }
        });
      } else {
        // Repli si la facture n'a pas de détail dans sale_payments :
        // utiliser amountPaid réel (et non v.cashPaid qui est absent dans Supabase)
        const totalPaid =
          v.amountPaid !== undefined && v.amountPaid !== null
            ? Number(v.amountPaid)
            : (v.paymentStatus === 'unpaid' ? 0 : Math.max(0, Number(v.total || 0) - Number(v.amountDue || 0)));
        const nonDepPaid = Math.max(0, Math.round((totalPaid - depUsed) * 100) / 100);
        if (nonDepPaid > 0) {
          const m = normalizePayMethod(v.paymentMethod);
          if (m.includes('banque') || m.includes('virement') || m.includes('cheque') || m.includes('bank')) {
            bankSalesOnly += nonDepPaid;
          } else if (
            m.includes('electronique') ||
            m.includes('carte') ||
            m.includes('mobile') ||
            m.includes('orange') ||
            m.includes('mtn') ||
            m.includes('momo') ||
            m === 'om'
          ) {
            electronicSalesOnly += nonDepPaid;
          } else if (!m.includes('compte client')) {
            cashSalesOnly += nonDepPaid;
          }
        }
      }
    });

    const totalPaidNonDeposit = Math.round((cashSalesOnly + bankSalesOnly + electronicSalesOnly) * 100) / 100;
    const cardSales = Math.round((bankSalesOnly + electronicSalesOnly) * 100) / 100;
    const accountSales = filteredSales.filter(s => s.paymentMethod === 'Compte Client').reduce((s, v) => s + Number(v.total || 0), 0);
    // Recettes totales encaissées sur les factures de la période (y compris part dépôt affichée puis retranchée ci-dessous)
    const totalCashIn = Math.round((totalPaidNonDeposit + totalDepositUsed) * 100) / 100;

    const { start: dayStart, end: dayEnd } = parseLocalDateBounds(targetClosureKey);
    const lastReportDate = myCashReports[0]?.date ? new Date(myCashReports[0].date) : null;

    let effectiveInitialFund = initialCashFund;
    let initDate = new Date(0);
    let periodStart = new Date(0);
    let endDateForBalance = new Date();

    if (isBackdatedMode) {
      // Mode rattrapage d'une journée précédente :
      // Fenêtre stricte [00:00:00 -> 23:59:59.999] de cette journée uniquement
      initDate = dayStart;
      periodStart = dayStart;
      endDateForBalance = dayEnd;

      const prevReport = myCashReports.find(r => new Date(r.date) < dayStart);
      if (prevReport) {
        effectiveInitialFund = myCashReports[0]?.id === prevReport.id
          ? initialCashFund
          : Number(prevReport.finalBalance || 0);
      } else {
        effectiveInitialFund = myCashReports.length === 0 ? initialCashFund : 0;
      }
    } else if (isCustomRangeMode && customRangeBounds) {
      // Plage de factures choisie manuellement (ex: ajout de factures d'hier non clôturées au compte du jour)
      initDate = customRangeBounds.start;
      periodStart = customRangeBounds.start;
      endDateForBalance = customRangeBounds.end;
    } else {
      const lastInvoiceInSystem = invoiceNumbers[invoiceNumbers.length - 1];
      const isIncludingLatest = !endInvoice || endInvoice === lastInvoiceInSystem;

      endDateForBalance = isIncludingLatest 
        ? new Date()
        : (filteredSales.length > 0 
            ? new Date(Math.max(...filteredSales.map(s => new Date(s.date))))
            : new Date());

      if (lastReportDate) {
        initDate = lastReportDate;
      } else if (cashInitializationDate) {
        const d = new Date(cashInitializationDate);
        d.setHours(0, 0, 0, 0);
        initDate = d;
      }

      periodStart = new Date(initDate);
      const now = new Date();
      const startOfPeriod = new Date();
      switch (reportType) {
        case 'journalier': startOfPeriod.setHours(0, 0, 0, 0); break;
        case 'hebdomadaire': startOfPeriod.setDate(now.getDate() - 7); break;
        case 'mensuel': startOfPeriod.setMonth(now.getMonth() - 1); break;
        default: startOfPeriod.setHours(0, 0, 0, 0); break;
      }
      if (startOfPeriod > periodStart) periodStart = startOfPeriod;
    }

    const periodExpenses = filteredExpenses.filter(e => new Date(e.date) <= endDateForBalance);
    const periodVersements = filteredVersements.filter(v => new Date(v.date) <= endDateForBalance);
    const periodDeposits = myDeposits.filter(t => {
      const d = new Date(t.date);
      return d >= periodStart && d <= endDateForBalance;
    });
    const periodRefunds = myRefunds.filter(t => {
      const d = new Date(t.date);
      return d >= periodStart && d <= endDateForBalance;
    });

    const totalPeriodExpenses = periodExpenses.reduce((s, e) => s + Number(e.amount || 0), 0);
    const totalPeriodVersements = periodVersements.reduce((s, v) => s + Number(v.amount || 0), 0);
    const totalPeriodDeposits = periodDeposits.reduce((s, t) => s + Number(t.amount || 0), 0);
    const totalPeriodRefunds = periodRefunds.reduce((s, t) => s + Math.abs(Number(t.amount || 0)), 0);
    
    // ─── RECOUVREMENTS depuis customerTransactions (type=invoice_payment) ────────
    const recoveryMinDate = isBackdatedMode ? dayStart : periodStart;
    const periodInvoicePayments = customerTransactions.filter(t =>
      t.type === 'invoice_payment' &&
      t.cashier === currentUser?.name &&
      new Date(t.date) >= recoveryMinDate &&
      new Date(t.date) <= endDateForBalance
    );
    const totalInvoicePayments = periodInvoicePayments.reduce((s, t) => s + t.amount, 0);
    
    let standardSales = 0;
    let breakageSales = 0;

    filteredSales.forEach(s => {
      s.items.forEach(item => {
         const itemGross = item.price * item.quantity;
         if (item.isBreakage || item.isRepackaged) breakageSales += itemGross;
         else standardSales += itemGross;
      });
    });

    // ─── DETTES ACCORDÉES ────────────────────────────────────────────────
    // Factures de la période avec un reste à payer (amountDue > 0)
    const debtInvoices = filteredSales.filter(s => (s.amountDue || 0) > 0).map(s => ({
      number: s.invoiceNumber,
      customerName: s.customerName || 'Passager',
      amount: s.total,
      amountDue: s.amountDue,
      amountPaid: s.amountPaid || 0,
      date: s.date,
      paymentStatus: s.paymentStatus
    }));
    const totalDebts = debtInvoices.reduce((sum, d) => sum + d.amountDue, 0);

    // recoveryReceipts = les paiements de factures reçus pendant la session courante
    let recoveryReceipts = periodInvoicePayments.map(t => ({
      id: t.id,
      date: t.date,
      amount: t.amount,
      method: t.method,
      invoiceNumber: t.invoiceNumber || t.reference?.replace('REGLEMENT-', ''),
      invoiceDate: t.invoiceDate,
      customerName: t.customerName || 'Passager',
    }));

    // Fallback: if no invoice_payment transactions (old data), scan paymentHistory
    if (recoveryReceipts.length === 0) {
      const mySalesAll = sales.filter(s => s.cashier === currentUser?.name && s.status !== 'cancelled');
      mySalesAll.forEach(sale => {
        if (!sale.paymentHistory || sale.paymentHistory.length === 0) return;
        sale.paymentHistory.forEach(pmt => {
          const pmtDate = new Date(pmt.date);
          if (pmtDate >= recoveryMinDate && pmtDate <= endDateForBalance && pmt.cashier === currentUser?.name) {
            const isCurrentPeriodSale = filteredSales.some(fs => fs.id === sale.id);
            if (!isCurrentPeriodSale) {
              recoveryReceipts.push({
                id: pmt.id,
                date: pmt.date,
                amount: pmt.amount,
                method: pmt.method,
                invoiceNumber: sale.invoiceNumber,
                invoiceDate: sale.date,
                customerName: sale.customerName || 'Passager',
              });
            }
          }
        });
      });
    }
    const totalRecoveries = recoveryReceipts.reduce((sum, r) => sum + r.amount, 0);

    // Balance recalculée : fond + recettes réellement encaissées sur ventes (hors dépôts & hors dettes non encaissées)
    // + recouvrements + nouveaux dépôts - dépenses - versements - remboursements.
    // Note : totalCashIn - totalDepositUsed === totalPaidNonDeposit (exclut déjà les dettes impayées).
    const calculatedBalanceWithRecoveries = Math.round(
      (effectiveInitialFund + totalPaidNonDeposit + totalPeriodDeposits + totalInvoicePayments - totalPeriodExpenses - totalPeriodVersements - totalPeriodRefunds) * 100
    ) / 100;

    // Construction continue de la liste des factures : AUCUN numéro sauté, et chaque facture annulée est marquée "ANNULÉE"
    const sortedPeriodSalesAsc = [...filteredAllSales].sort(compareSalesBySeq);
    const periodInvoiceRange = sortedPeriodSalesAsc.length > 0
      ? `${sortedPeriodSalesAsc[0].invoiceNumber || 'N/A'} - ${sortedPeriodSalesAsc[sortedPeriodSalesAsc.length - 1].invoiceNumber || 'N/A'}`
      : 'Aucune facture';

    const saleToInvoiceRow = (s) => {
      const isCancelled = s.status === 'cancelled';
      const depUsed = isCancelled ? 0 : getSaleDepositUsed(s);
      const invNorm = String(s.invoiceNumber || '').trim().toUpperCase();
      const creditSources = (!isCancelled && depUsed > 0 && invNorm)
        ? (creditRefsByInvoice.get(invNorm) || [])
        : [];
      return {
        number: s.invoiceNumber,
        amount: s.total,
        amountPaid: isCancelled ? 0 : (s.amountPaid ?? s.total),
        amountDue: isCancelled ? 0 : (s.amountDue || 0),
        customerName: s.customerName || 'Passager',
        paymentMethod: s.paymentMethod,
        depositUsed: depUsed,
        creditSources,
        isCancelled,
        status: isCancelled ? 'cancelled' : 'completed',
      };
    };

    let invoicesList = [];
    if (sortedPeriodSalesAsc.length > 0) {
      const firstSeq = parseInvoiceSeq(sortedPeriodSalesAsc[0].invoiceNumber);
      const lastSeq = parseInvoiceSeq(sortedPeriodSalesAsc[sortedPeriodSalesAsc.length - 1].invoiceNumber);
      if (firstSeq && lastSeq && firstSeq.prefix === lastSeq.prefix && lastSeq.num >= firstSeq.num && (lastSeq.num - firstSeq.num) <= 500) {
        const periodByNorm = new Map();
        sortedPeriodSalesAsc.forEach(s => {
          if (s.invoiceNumber) periodByNorm.set(String(s.invoiceNumber).trim().toUpperCase(), s);
        });
        const allByNorm = new Map();
        (allSales || []).forEach(s => {
          if (s.invoiceNumber) allByNorm.set(String(s.invoiceNumber).trim().toUpperCase(), s);
        });

        for (let n = firstSeq.num; n <= lastSeq.num; n++) {
          const expectedNum = `${firstSeq.prefix}-${String(n).padStart(firstSeq.pad, '0')}`;
          const key = expectedNum.toUpperCase();
          const hit = periodByNorm.get(key) || allByNorm.get(key);
          if (hit) {
            invoicesList.push(saleToInvoiceRow(hit));
          } else {
            invoicesList.push({
              number: expectedNum,
              amount: 0,
              amountPaid: 0,
              amountDue: 0,
              customerName: '—',
              paymentMethod: '—',
              depositUsed: 0,
              isCancelled: true,
              status: 'cancelled',
            });
          }
        }
      } else {
        invoicesList = sortedPeriodSalesAsc.map(saleToInvoiceRow);
      }
    }

    const cancelledCount = invoicesList.filter(i => i.isCancelled).length;
    const alreadyClosedInRangeCount = invoicesList.filter(
      i => i.number && closedInvoiceNumbersSet.has(String(i.number).trim().toUpperCase())
    ).length;

    const depositInvoicesForClosure = periodDeposits.map(d => ({
      number: d.reference || `DEP-${d.id}`,
      amount: Number(d.amount || 0),
      amountPaid: Number(d.amount || 0),
      amountDue: 0,
      customerName: d.customerName || 'Client',
      paymentMethod: d.method || 'Espèces',
      isDeposit: true,
    }));

    return { 
      effectiveInitialFund,
      periodInvoiceRange,
      cancelledCount,
      alreadyClosedInRangeCount,
      grossTotal, totalDiscounts, netRevenue, 
      standardSales, breakageSales,
      cashSales: totalCashIn, totalDepositUsed, cardSales, accountSales, count: filteredSales.length,
      totalPeriodExpenses, totalPeriodVersements,
      totalPeriodDeposits, depositsCount: periodDeposits.length, totalPeriodRefunds,
      calculatedBalance: calculatedBalanceWithRecoveries,
      debtInvoices, totalDebts,
      recoveryReceipts, totalRecoveries,
      invoicesList,
      closureInvoicesList: [...invoicesList, ...depositInvoicesForClosure],
      expensesList: periodExpenses,
      depositsList: periodDeposits,
      refundsList: periodRefunds
    };
  }, [filteredAllSales, filteredSales, filteredExpenses, filteredVersements, myDeposits, myRefunds, initialCashFund, invoiceNumbers, startInvoice, endInvoice, reportType, sales, allSales, currentUser, cashInitializationDate, customerTransactions, myCashReports, targetClosureKey, isBackdatedMode, isCustomRangeMode, customRangeBounds, closedInvoiceNumbersSet, creditRefsByInvoice]);

  const handleAddExpense = async (e) => {
    e.preventDefault();
    if (!newExpense.label || newExpense.amount <= 0) return;
    if (hasClosedSelectedDate) {
      message.warning(`La journée du ${formatShortDateKeyFr(targetClosureKey)} a déjà été clôturée.`);
      return;
    }
    try {
      const { lateOpIso } = parseLocalDateBounds(targetClosureKey);
      await addExpense({
        ...newExpense,
        ...(isBackdatedMode ? { date: lateOpIso } : {}),
      });
      if (isBackdatedMode) {
        message.success(`Dépense rattachée à la journée du ${formatShortDateKeyFr(targetClosureKey)}.`);
      }
      setNewExpense({ label: '', amount: 0 });
      setShowExpenseModal(false);
    } catch (err) {
      message.error(`Erreur lors de l'enregistrement de la dépense : ${err.message}`);
    }
  };

  const handleAddVersement = async (e) => {
    e.preventDefault();
    if (newVersement <= 0) return;
    if (hasClosedSelectedDate) {
      message.warning(`La journée du ${formatShortDateKeyFr(targetClosureKey)} a déjà été clôturée.`);
      return;
    }
    try {
      const { lateOpIso } = parseLocalDateBounds(targetClosureKey);
      await addVersement(
        isBackdatedMode ? { amount: newVersement, date: lateOpIso } : newVersement
      );
      if (isBackdatedMode) {
        message.success(`Versement rattaché à la journée du ${formatShortDateKeyFr(targetClosureKey)}.`);
      }
      setNewVersement(0);
      setShowVersementModal(false);
    } catch (err) {
      message.error(`Erreur lors de l'enregistrement du versement : ${err.message}`);
    }
  };

  const handleConfirmClosure = async () => {
    if (isClosing) return;
    setIsClosing(true);
    try {
      // Si on clôture via une plage de factures personnalisée dont TOUTES les factures datent d'un jour antérieur,
      // dater le bilan à ce jour antérieur (isBackdated = true) pour ne pas bloquer la clôture d'aujourd'hui !
      let effectiveDateKey = targetClosureKey;
      let effectiveIsBackdated = isBackdatedMode;
      if (isCustomRangeMode && filteredAllSales.length > 0) {
        const rangeDateKeys = filteredAllSales.map(s => toLocalDateKey(s.date)).filter(Boolean).sort();
        const latestInRange = rangeDateKeys[rangeDateKeys.length - 1];
        if (latestInRange && latestInRange < todayKey) {
          effectiveDateKey = latestInRange;
          effectiveIsBackdated = true;
        }
      }

      const { closureIso } = parseLocalDateBounds(effectiveDateKey);
      const nowFormatted = new Date().toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
      const traceabilityNote = effectiveIsBackdated
        ? `Clôturé en différé le ${nowFormatted}${lateClosureReason?.trim() ? ` — Motif : ${lateClosureReason.trim()}` : ''}`
        : (isCustomRangeMode && stats.periodInvoiceRange)
          ? `Clôture sur plage personnalisée (${stats.periodInvoiceRange})`
          : '';

      await closeCashSession(stats.calculatedBalance, {
        initialFund: stats.effectiveInitialFund,
        cashSales: stats.cashSales,
        totalExpenses: stats.totalPeriodExpenses,
        totalVersements: stats.totalPeriodVersements,
        invoiceRange: stats.periodInvoiceRange,
        invoicesList: stats.closureInvoicesList,
        expensesList: stats.expensesList,
        ...(effectiveIsBackdated
          ? { date: closureIso, isBackdated: true, notes: traceabilityNote }
          : traceabilityNote
            ? { notes: traceabilityNote }
            : {}),
      });

      setShowClosureModal(false);
      setStartInvoice('');
      setEndInvoice('');

      if (effectiveIsBackdated) {
        message.success(
          `Arrêt de caisse du ${formatShortDateKeyFr(effectiveDateKey)} clôturé avec succès ! Solde reporté : ${formatPrice(stats.calculatedBalance)}.`
        );
        const remaining = unclosedPastDays.filter(d => d.dateKey !== effectiveDateKey);
        setSelectedClosureDate(remaining.length > 0 ? remaining[0].dateKey : todayKey);
      } else {
        message.success('Arrêt de caisse clôturé avec succès !');
      }
    } catch (err) {
      message.error(`Échec de la clôture (vérifiez la connexion réseau) : ${err.message}`);
    } finally {
      setIsClosing(false);
    }
  };

  // Si le fond de caisse n'est pas initialisé, afficher l'écran d'initialisation
  if (!isCashFundInitialized) {
    return (
      <div className="h-full flex items-center justify-center animate-fade-in">
        <div className="glass-panel rounded-xl p-4 max-w-md w-full text-center space-y-8">
          <div className="w-20 h-20 bg-primary/10 rounded-2xl flex items-center justify-center text-primary mx-auto">
            <WalletOutlined style={{ fontSize: 40 }} />
          </div>
          <div className="space-y-2">
            <h2 className="text-[0.95rem] font-semibold text-text-heading">{t('cash.opening')}</h2>
            <p className="text-sm text-text-muted font-medium">
              {lastClosingBalance > 0 
                ? `Solde de clôture précédent : ${formatPrice(lastClosingBalance)}. Confirmez votre fond de caisse actuel.`
                : 'Entrez le fond de caisse disponible pour démarrer votre session.'
              }
            </p>
          </div>
          <div className="space-y-4">
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-primary font-black">{t('s.fcfa')}</span>
              <input 
                type="number"
                className="w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-2xl pl-16 pr-6 py-4 text-lg font-bold text-text-heading focus:outline-none focus:border-primary/50"
                placeholder="0"
                value={tempInitialFund || ''}
                onChange={e => setTempInitialFund(parseFloat(e.target.value) || 0)}
              />
            </div>
            <Button type="primary" block onClick={() => initializeCashFund(tempInitialFund)} >
              {t('cash.start')}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-6 animate-fade-in pb-10 print:hidden">
        {/* Bannière d'alerte automatique : journées précédentes non clôturées */}
        {unclosedPastDays.length > 0 && !isBackdatedMode && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <WarningOutlined style={{ fontSize: 20 }} />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-black text-amber-800 dark:text-amber-300">
                  {unclosedPastDays.length === 1
                    ? `Arrêt de caisse de la journée du ${formatShortDateKeyFr(unclosedPastDays[0].dateKey)} non clôturé`
                    : `${unclosedPastDays.length} journées précédentes non clôturées détectées`}
                </div>
                <p className="text-xs text-amber-900/80 dark:text-amber-200/80">
                  Sélectionnez une journée ci-dessous pour consulter son bilan, enregistrer un éventuel versement ou dépense manquant(e), et clôturer à sa date réelle :
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {unclosedPastDays.map(day => (
                <button
                  key={day.dateKey}
                  type="button"
                  onClick={() => {
                    setSelectedClosureDate(day.dateKey);
                    setReportType('journalier');
                    setStartInvoice('');
                    setEndInvoice('');
                  }}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-black text-xs uppercase tracking-wider transition-all shadow-sm cursor-pointer"
                >
                  <HistoryOutlined />
                  Clôturer le {formatShortDateKeyFr(day.dateKey)} ({day.totalOps} op.)
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Bannière d'alerte : factures d'une journée précédente non encore incluses dans un bilan de caisse */}
        {unclosedPriorInvoices.length > 0 && !isCustomRangeMode && !isBackdatedMode && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <FileTextOutlined style={{ fontSize: 19 }} />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-black text-emerald-800 dark:text-emerald-300">
                  {unclosedPriorInvoices.length} facture(s) antérieure(s) non encore clôturée(s) ({unclosedPriorInvoices[0].invoiceNumber}
                  {unclosedPriorInvoices.length > 1 ? ` → ${unclosedPriorInvoices[unclosedPriorInvoices.length - 1].invoiceNumber}` : ''})
                </div>
                <p className="text-xs text-emerald-900/80 dark:text-emerald-200/80">
                  Ces factures n'ont pas été incluses dans les comptes d'hier. Vous pouvez les rattacher en 1 clic à votre bilan de caisse d'aujourd'hui (ou ajuster manuellement la plage de factures ci-dessous).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                const firstInv = unclosedPriorInvoices[0].invoiceNumber;
                const lastInv = invoiceNumbers[invoiceNumbers.length - 1] || unclosedPriorInvoices[unclosedPriorInvoices.length - 1].invoiceNumber;
                setSelectedClosureDate(todayKey);
                setReportType('journalier');
                setStartInvoice(firstInv);
                setEndInvoice(lastInv);
              }}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase tracking-wider transition-all shadow-sm shrink-0 cursor-pointer"
            >
              + Inclure dans le compte d'aujourd'hui ({unclosedPriorInvoices[0].invoiceNumber} → {invoiceNumbers[invoiceNumbers.length - 1] || unclosedPriorInvoices[unclosedPriorInvoices.length - 1].invoiceNumber})
            </button>
          </div>
        )}

        {/* Bannière active lorsqu'on consulte / clôture une journée passée */}
        {isBackdatedMode && (
          <div className="rounded-xl border border-blue-500/40 bg-blue-500/10 p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <ClockCircleOutlined style={{ fontSize: 20 }} />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-black text-blue-800 dark:text-blue-300">
                    Mode Rattrapage — Arrêt de caisse du {formatDateKeyFr(targetClosureKey)}
                  </span>
                  {hasClosedSelectedDate && (
                    <span className="px-2 py-0.5 rounded-full text-[0.65rem] font-black uppercase bg-emerald-500/20 text-emerald-600 dark:text-emerald-400">
                      Déjà clôturé
                    </span>
                  )}
                </div>
                <p className="text-xs text-blue-900/80 dark:text-blue-200/80">
                  Seules les opérations du <strong>{formatShortDateKeyFr(targetClosureKey)}</strong> sont incluses. Tout versement ou dépense saisi maintenant sera rattaché au <strong>{formatShortDateKeyFr(targetClosureKey)}</strong>, et le bilan portera cette date comptable.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedClosureDate(todayKey);
                setReportType('journalier');
                setStartInvoice('');
                setEndInvoice('');
              }}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs uppercase tracking-wider transition-all shrink-0 cursor-pointer"
            >
              Revenir à Aujourd'hui ({formatShortDateKeyFr(todayKey)})
            </button>
          </div>
        )}

        {/* Configuration & Rolling Fund */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 space-y-6">
          {/* Main Controls */}
          <div className="glass-panel rounded-xl p-4">
            <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary shrink-0">
                  <CalculatorOutlined />
                </span>
                <div>
                  <h2 className="text-[0.9rem] font-semibold text-text-heading">{t('cash.management')}</h2>
                  <p className="text-[0.7rem] text-text-muted">{t('cash.managementHint')}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  icon={<UpCircleOutlined />}
                  disabled={hasClosedSelectedDate}
                  onClick={() => setShowVersementModal(true)}
                >
                  {t('cash.makeDeposit')}{isBackdatedMode ? ` (${formatShortDateKeyFr(targetClosureKey)})` : ''}
                </Button>
                <Button
                  danger
                  icon={<MinusCircleOutlined />}
                  disabled={hasClosedSelectedDate}
                  onClick={() => setShowExpenseModal(true)}
                >
                  {t('cash.recordExpense')}{isBackdatedMode ? ` (${formatShortDateKeyFr(targetClosureKey)})` : ''}
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
              <div className="space-y-2.5">
                <label className="text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest flex items-center gap-2">
                  <CalendarOutlined style={{ fontSize: 12 }} className="text-primary" /> Date de l'arrêt de caisse
                </label>
                <DateField
                  value={reportType === 'journalier' && !startInvoice ? targetClosureKey : ''}
                  onChange={(val) => {
                    setSelectedClosureDate(val || todayKey);
                    setReportType('journalier');
                    setStartInvoice('');
                    setEndInvoice('');
                  }}
                  allowClear={false}
                  disabledDate={(current) => current && current.endOf('day').valueOf() > dayjs().endOf('day').valueOf()}
                  placeholder="Choisir la journée"
                  className="w-full h-10"
                />
              </div>

              <div className="space-y-2.5 md:col-span-2 order-last p-3 rounded-xl border border-primary/20 bg-primary/[0.03]">
                <label className="text-[0.7rem] font-semibold text-text-muted uppercase tracking-widest flex items-center gap-2">
                  <FileTextOutlined style={{ fontSize: 13 }} className="text-primary" /> {t('cash.invoiceRange')}
                </label>
                <div className="flex items-center gap-3 flex-wrap sm:flex-nowrap">
                  <Select
                    className="flex-1 min-w-[200px]" width="100%" allowClear showSearch size="large"
                    optionFilterProp="label"
                    popupMatchSelectWidth={320}
                    style={{ width: '100%', fontSize: 15, fontWeight: 700 }}
                    placeholder={t('cash.invoiceFrom')}
                    value={startInvoice || undefined}
                    onChange={v => {
                      setStartInvoice(v || '');
                      if (v) setReportType('journalier');
                    }}
                    options={invoiceSelectOptions}
                  />
                  <span className="text-text-muted text-[0.85rem] font-semibold">{t('common.to').toLowerCase()}</span>
                  <Select
                    className="flex-1 min-w-[200px]" width="100%" allowClear showSearch size="large"
                    optionFilterProp="label"
                    popupMatchSelectWidth={320}
                    style={{ width: '100%', fontSize: 15, fontWeight: 700 }}
                    placeholder={t('cash.invoiceTo')}
                    value={endInvoice || undefined}
                    onChange={v => {
                      setEndInvoice(v || '');
                      if (v) setReportType('journalier');
                    }}
                    options={invoiceSelectOptions}
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                <label className="text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest flex items-center gap-2">
                  <CalendarOutlined style={{ fontSize: 12 }} className="text-primary" /> {t('cash.presetPeriod')}
                </label>
                <div className="grid grid-cols-3 gap-3">
                  {[
                    { id: 'journalier', label: t('cash.today') },
                    { id: 'hebdomadaire', label: t('cash.week') },
                    { id: 'mensuel', label: t('cash.month') },
                  ].map(p => {
                    const isActivePreset = reportType === p.id && !startInvoice && (p.id !== 'journalier' || !isBackdatedMode);
                    return (
                      <button
                        key={p.id}
                        onClick={() => {
                          setReportType(p.id);
                          setStartInvoice('');
                          setEndInvoice('');
                          if (p.id === 'journalier') setSelectedClosureDate(todayKey);
                        }}
                        className={`px-3 py-3 rounded-xl text-[0.72rem] font-semibold uppercase tracking-wider whitespace-nowrap transition-all ${isActivePreset ? 'bg-primary text-white shadow-lg shadow-primary/20' : 'bg-black/5 dark:bg-white/5 text-text-muted hover:text-text-heading'}`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Expense History List */}
            <div className="glass-panel rounded-xl p-4">
              <h4 className="text-[0.65rem] font-semibold text-red-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                <MinusCircleOutlined style={{ fontSize: 14 }} /> {t('s.dernieres_depenses')}
              </h4>
              <div className="space-y-3 max-h-[150px] overflow-y-auto">
                {filteredExpenses.slice(0, 5).map(exp => (
                  <div key={exp.id} className="flex items-center justify-between bg-black/5 dark:bg-white/5 px-4 py-2.5 rounded-xl text-[0.8rem]">
                    <span className="text-text-secondary font-bold">{exp.label}</span>
                    <div className="flex items-center gap-3">
                      <span className="text-red-500 font-black">-{formatPrice(exp.amount)}</span>
                      {!closedDateKeys.has(toLocalDateKey(exp.date)) && (
                        <button 
                          onClick={() => {
                            if (window.confirm("Êtes-vous sûr de vouloir supprimer cette dépense ?")) {
                              removeExpense(exp.id);
                            }
                          }}
                          className="text-red-400 hover:text-red-600 transition-colors"
                          title="Annuler la dépense"
                        >
                          <DeleteOutlined />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {filteredExpenses.length === 0 && <p className="text-[0.7rem] text-text-muted text-center py-4">{t('s.aucune_depense_enregistree')}</p>}
              </div>
            </div>

            {/* Versement History List */}
            <div className="glass-panel rounded-xl p-4">
              <h4 className="text-[0.65rem] font-semibold text-emerald-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                <UpCircleOutlined style={{ fontSize: 14 }} /> {t('s.derniers_versements')}
              </h4>
              <div className="space-y-3 max-h-[150px] overflow-y-auto">
                {filteredVersements.slice(0, 5).map(v => (
                  <div key={v.id} className="flex items-center justify-between bg-black/5 dark:bg-white/5 px-4 py-2.5 rounded-xl text-[0.8rem]">
                    <span className="text-text-secondary font-bold">{t('s.versement_a_la_direction')}</span>
                    <div className="flex items-center gap-3">
                      <span className="text-emerald-500 font-black">-{formatPrice(v.amount)}</span>
                      {!closedDateKeys.has(toLocalDateKey(v.date)) && (
                        <button 
                          onClick={() => {
                            if (window.confirm("Êtes-vous sûr de vouloir supprimer ce versement ?")) {
                              removeVersement(v.id);
                            }
                          }}
                          className="text-red-400 hover:text-red-600 transition-colors"
                          title="Annuler le versement"
                        >
                          <DeleteOutlined />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {filteredVersements.length === 0 && <p className="text-[0.7rem] text-text-muted text-center py-4">{t('s.aucun_versement_effectue')}</p>}
              </div>
            </div>
          </div>
        </div>

        {/* Rolling Fund Settlement Panel */}
        <div className="bg-primary border border-primary/20 rounded-xl p-5 shadow-2xl flex flex-col">
          <div className="space-y-1 mb-5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-black font-black text-xl tracking-tight">{t('s.etat_de_la_caisse')}</h3>
              {(reportType === 'journalier' || isCustomRangeMode) && (
                <span className={`px-2.5 py-0.5 rounded-full text-[0.65rem] font-black uppercase tracking-wider ${(isBackdatedMode || isCustomRangeMode) ? 'bg-black text-amber-400' : 'bg-black/15 text-black'}`}>
                  {isCustomRangeMode
                    ? `Plage : ${stats.periodInvoiceRange}`
                    : isBackdatedMode
                      ? `Rattrapage : ${formatShortDateKeyFr(targetClosureKey)}`
                      : `Journée : ${formatShortDateKeyFr(todayKey)}`}
                </span>
              )}
            </div>
            <p className="text-black/60 text-[0.7rem] font-bold uppercase tracking-widest">{t('s.resultat_selon_la_plage_selectionnee')}</p>
          </div>
          
          <div className="flex-1 space-y-4">
            <div className="flex justify-between items-center text-[0.8rem] text-black/70 font-bold border-b border-black/10 pb-2">
              <span>{t('s.fond_initial')}</span>
              <span>{formatPrice(stats.effectiveInitialFund)}</span>
            </div>
            <div className="flex flex-col border-b border-black/10 pb-2 gap-1">
              <div className="flex justify-between items-center text-[0.8rem] text-black font-semibold">
                <span>{t('s.recettes_especes_mixte')}</span>
                <span>+{formatPrice(stats.cashSales)}</span>
              </div>
              {stats.totalDepositUsed > 0 && (
                <div className="flex justify-between items-center text-[0.7rem] text-black/70 pl-3 font-medium">
                  <span>dont payé avec dépôt client (non déduit)</span>
                  <span className="font-bold">{formatPrice(stats.totalDepositUsed)}</span>
                </div>
              )}
            </div>
            {stats.totalDepositUsed > 0 && (
              <div className="flex flex-col border-b border-black/10 pb-2 gap-1">
                <div className="flex justify-between items-center text-[0.8rem] text-red-800 font-bold">
                  <span>Dépôts / Avoirs utilisés sur factures</span>
                  <span>-{formatPrice(stats.totalDepositUsed)}</span>
                </div>
                {stats.invoicesList
                  .filter(inv => !inv.isCancelled && Number(inv.depositUsed || 0) > 0)
                  .map((inv, idx) => {
                    const refsText = Array.isArray(inv.creditSources) && inv.creditSources.length > 0
                      ? inv.creditSources.map(cs => `${cs.isAvoir ? 'Avoir' : 'Dépôt'} ${cs.ref}`).join(' + ')
                      : 'Compte Client';
                    return (
                      <div key={`${inv.number}-${idx}`} className="flex justify-between items-center text-[0.68rem] text-red-900/85 pl-3 font-semibold">
                        <span>Fact. {inv.number} ← <strong>{refsText}</strong> ({inv.customerName})</span>
                        <span className="font-bold">-{formatPrice(inv.depositUsed)}</span>
                      </div>
                    );
                  })}
              </div>
            )}
            <div className="flex flex-col border-b border-black/10 pb-2 gap-1">
              <div className="flex justify-between items-center text-[0.8rem] text-emerald-900 font-bold">
                <span>Factures Dépôt Clients</span>
                <span>+{formatPrice(stats.totalPeriodDeposits)}</span>
              </div>
              {stats.depositsList?.map((d, i) => (
                <div key={d.id || i} className="flex justify-between items-center text-[0.7rem] text-black/80 pl-3 font-medium">
                  <span>{d.reference ? `Fact. ${d.reference}` : 'Dépôt'} — {d.customerName} ({d.method || 'Espèces'})</span>
                  <span className="font-bold">+{formatPrice(d.amount)}</span>
                </div>
              ))}
            </div>
            <div className="flex justify-between items-center text-[0.8rem] text-red-800 font-bold border-b border-black/10 pb-2">
              <span>{t('s.depenses_cumulees')}</span>
              <span>-{formatPrice(stats.totalPeriodExpenses)}</span>
            </div>
            <div className="flex justify-between items-center text-[0.8rem] text-red-800 font-bold border-b border-black/10 pb-2">
              <span>{t('s.versements_cumules')}</span>
              <span>-{formatPrice(stats.totalPeriodVersements)}</span>
            </div>
            {stats.totalPeriodRefunds > 0 && (
              <div className="flex justify-between items-center text-[0.8rem] text-red-800 font-bold border-b border-black/10 pb-2">
                <span>{t('s.remboursements_clients')}</span>
                <span>-{formatPrice(stats.totalPeriodRefunds)}</span>
              </div>
            )}

            {/* Recouvrements reçus */}
            {stats.totalRecoveries > 0 && (
              <div className="flex flex-col border-b border-black/10 pb-2 gap-1">
                <div className="flex justify-between items-center text-[0.8rem] text-emerald-700 font-semibold">
                  <span>{t('s.recouvrements_dettes_recus')}</span>
                  <span>+{formatPrice(stats.totalRecoveries)}</span>
                </div>
                {stats.recoveryReceipts.map((r, i) => (
                  <div key={i} className="flex justify-between items-center text-[0.7rem] text-emerald-600 pl-4">
                    <span>Fact. {r.invoiceNumber} ({r.customerName}) du {new Date(r.invoiceDate).toLocaleDateString('fr-FR')}</span>
                    <span>+{formatPrice(r.amount)}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Dettes accordées */}
            {stats.totalDebts > 0 && (
              <div className="flex flex-col border-b border-black/10 pb-2 gap-1">
                <div className="flex justify-between items-center text-[0.8rem] text-red-800 font-bold">
                  <span>{t('s.dettes_accordees_restes_a_payer')}</span>
                  <span>-{formatPrice(stats.totalDebts)}</span>
                </div>
                {stats.debtInvoices.map((d, i) => (
                  <div key={i} className="flex justify-between items-center text-[0.7rem] text-red-600 pl-4">
                    <span>Fact. {d.number} — {d.customerName}</span>
                    <span>Reste: {formatPrice(d.amountDue)}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-8 text-center">
              <div className="text-black/50 text-[0.7rem] font-semibold uppercase tracking-widest mb-2">{t('s.solde_calcule_arret')}</div>
              <div className="text-5xl font-black text-black tracking-tighter leading-none mb-4">
                {formatPrice(stats.calculatedBalance)}
              </div>
              
              {/* La clôture arrête les comptes de la journée ou de la plage de factures sélectionnée. */}
              <button
                onClick={() => setShowClosureModal(true)}
                disabled={!canClose || (!isCustomRangeMode && (hasClosedSelectedDate || reportType !== 'journalier')) || (isCustomRangeMode && filteredAllSales.length === 0)}
                title={
                  !isCustomRangeMode && hasClosedSelectedDate
                    ? `La journée du ${formatShortDateKeyFr(targetClosureKey)} a déjà été clôturée.`
                    : (!isCustomRangeMode && reportType !== 'journalier')
                      ? "Sélectionnez « Aujourd'hui » ou une plage de factures personnalisée pour clôturer la caisse."
                      : (isCustomRangeMode && filteredAllSales.length === 0)
                        ? "Aucune facture dans la plage sélectionnée."
                        : canClose ? undefined : blockReason
                }
                className="inline-flex items-center gap-2 px-4 py-2 bg-black text-white rounded-xl text-[0.7rem] font-semibold uppercase tracking-widest hover:bg-black/80 transition-all shadow-sm disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:bg-black"
              >
                <LockOutlined style={{ fontSize: 14 }} />
                {isCustomRangeMode
                  ? `Clôturer la plage (${stats.periodInvoiceRange})`
                  : isBackdatedMode
                    ? `Clôturer le ${formatShortDateKeyFr(targetClosureKey)}`
                    : t('s.cloturer_la_caisse')}
              </button>
              {!isCustomRangeMode && hasClosedSelectedDate ? (
                <p className="mt-2 text-[0.7rem] text-black/60 max-w-xs mx-auto">
                  {isBackdatedMode
                    ? `La caisse du ${formatShortDateKeyFr(targetClosureKey)} a déjà été clôturée.`
                    : "Caisse déjà clôturée aujourd'hui. Utilisez une plage de factures personnalisée si de nouvelles factures ont été émises."}
                </p>
              ) : (!isCustomRangeMode && reportType !== 'journalier') ? (
                <p className="mt-2 text-[0.7rem] text-black/60 max-w-xs mx-auto">
                  Passez sur « Aujourd'hui » ou sélectionnez une plage de factures (De → À) pour valider un arrêt de caisse.
                </p>
              ) : !canClose && (
                <p className="mt-2 text-[0.7rem] text-black/60 max-w-xs mx-auto">{blockReason}</p>
              )}
            </div>
          </div>

          <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              className="w-full bg-black/85 text-white rounded-xl py-3.5 px-3 font-semibold uppercase tracking-wider text-[0.72rem] flex items-center justify-center gap-2 hover:bg-black transition-all shadow-sm cursor-pointer"
              onClick={() => setShowA4Preview(true)}
            >
              <EyeOutlined style={{ fontSize: 16 }} />
              Aperçu Format A4
            </button>
            <button 
              type="button"
              className="w-full bg-black text-white rounded-xl py-3.5 px-3 font-semibold uppercase tracking-wider text-[0.72rem] flex items-center justify-center gap-2 hover:scale-[1.01] transition-transform active:scale-95 shadow-sm cursor-pointer"
              onClick={() => printCashReportElement('cashier-live-report-a4', `Journal_Caisse_${currentUser?.name || ''}`)}
            >
              <PrinterOutlined style={{ fontSize: 17 }} />
              Imprimer A4 / PDF
            </button>
          </div>
        </div>
      </div>

      {/* Résumé de la période (Cartes) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'CA Standard', value: formatPrice(stats.standardSales), icon: RiseOutlined, color: 'text-primary' },
          { label: 'CA Casses', value: formatPrice(stats.breakageSales), icon: DropboxOutlined, color: 'text-orange-500' },
          { label: t('s.factures_net_total'), value: `${stats.count} fact. / ${formatPrice(stats.netRevenue)}`, icon: FileTextOutlined, color: 'text-blue-500' },
          { label: 'Factures Dépôt Clients', value: `${stats.depositsCount} dépôt(s) / +${formatPrice(stats.totalPeriodDeposits)}`, icon: WalletOutlined, color: 'text-emerald-500' },
        ].map((stat, i) => (
          <div key={i} className="glass-panel rounded-xl p-4">
            <div className="flex items-center justify-between mb-3">
              <div className={`p-2 rounded-lg bg-black/5 dark:bg-white/5 ${stat.color}`}>
                <stat.icon size={18} />
              </div>
              <span className="text-[0.6rem] font-semibold text-text-heading uppercase tracking-widest">{t('s.rapport')}</span>
            </div>
            <div className="text-xl font-black text-text-heading tracking-tight">{stat.value}</div>
            <div className="text-[0.65rem] font-bold text-text-heading uppercase tracking-widest mt-1">{stat.label}</div>
          </div>
        ))}
      </div>

      {/* Expense Modal */}
      {showExpenseModal && (
        <Modal title={t('s.enregistre_la_depense')} onClose={() => setShowExpenseModal(false)} footer={null}>
          <form onSubmit={handleAddExpense} className="space-y-6">
            {isBackdatedMode && (
              <div className="rounded-xl bg-blue-500/10 border border-blue-500/30 px-4 py-2.5 text-xs font-bold text-blue-700 dark:text-blue-300 flex items-center gap-2">
                <CalendarOutlined />
                <span>Cette dépense sera enregistrée à la date comptable du <strong>{formatShortDateKeyFr(targetClosureKey)}</strong>.</span>
              </div>
            )}
            <div className="space-y-4">
              <div>
                <label className="text-[0.75rem] font-semibold text-text-heading dark:text-text-muted uppercase tracking-widest mb-1.5 block">{t('s.motif_de_la_depense')}</label>
                <input 
                  autoFocus
                  className="w-full bg-black/[0.03] dark:bg-white/5 border border-black/20 dark:border-white/10 rounded-xl px-4 py-3 text-text-heading focus:outline-none focus:border-primary/50 font-bold"
                  placeholder={t('s.ex_frais_de_transport_fournitures')}
                  value={newExpense.label}
                  onChange={e => setNewExpense(p => ({ ...p, label: e.target.value }))}
                />
              </div>
              <div>
                <label className="text-[0.75rem] font-semibold text-text-heading dark:text-text-muted uppercase tracking-widest mb-1.5 block">{t('s.montant_fcfa')}</label>
                <input 
                  type="number"
                  className="w-full bg-black/[0.03] dark:bg-white/5 border border-black/20 dark:border-white/10 rounded-xl px-4 py-3 text-red-600 dark:text-red-400 font-black focus:outline-none focus:border-red-500/50 text-2xl"
                  placeholder="0"
                  value={newExpense.amount || ''}
                  onChange={e => setNewExpense(p => ({ ...p, amount: parseFloat(e.target.value) || 0 }))}
                />
              </div>
            </div>
            <div className="flex gap-3">
              <Button onClick={() => setShowExpenseModal(false)} className="flex-1">{t('s.annuler')}</Button>
              <Button type="primary" htmlType="submit" className="flex-1">{t('s.enregistre_la_depense')}</Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Versement Modal */}
      {showVersementModal && (
        <Modal title={t('s.effectuer_un_versement')} onClose={() => setShowVersementModal(false)} footer={null}>
          <form onSubmit={handleAddVersement} className="space-y-6">
            {isBackdatedMode && (
              <div className="rounded-xl bg-blue-500/10 border border-blue-500/30 px-4 py-2.5 text-xs font-bold text-blue-700 dark:text-blue-300 flex items-center gap-2">
                <CalendarOutlined />
                <span>Ce versement sera rattaché à la journée comptable du <strong>{formatShortDateKeyFr(targetClosureKey)}</strong>.</span>
              </div>
            )}
            <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-2xl p-5 text-center space-y-2">
              <span className="text-[0.75rem] font-semibold text-emerald-700 dark:text-emerald-500 uppercase tracking-widest block">{t('s.disponible_en_caisse')}</span>
              <span className="text-2xl font-black text-emerald-700 dark:text-emerald-500 block">{formatPrice(stats.calculatedBalance)}</span>
              <div className="text-[0.7rem] text-text-muted flex items-center justify-center gap-3 flex-wrap pt-1">
                <span>Recettes ventes : <strong>+{formatPrice(stats.cashSales)}</strong></span>
                <span>·</span>
                <span>Factures dépôt : <strong className="text-emerald-600">+{formatPrice(stats.totalPeriodDeposits)}</strong></span>
              </div>
            </div>
            <div className="space-y-3">
              {stats.calculatedBalance > 0 && (
                <div className="flex items-center justify-center gap-2 flex-wrap">
                  {stats.totalPeriodDeposits > 0 && (
                    <button
                      type="button"
                      onClick={() => setNewVersement(stats.totalPeriodDeposits)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500 hover:text-white text-xs font-bold transition-colors cursor-pointer"
                    >
                      Verser les dépôts ({formatPrice(stats.totalPeriodDeposits)})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setNewVersement(Math.max(0, stats.calculatedBalance))}
                    className="px-3 py-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary hover:text-white text-xs font-bold transition-colors cursor-pointer"
                  >
                    Tout verser ({formatPrice(Math.max(0, stats.calculatedBalance))})
                  </button>
                </div>
              )}
              <div>
                <label className="text-[0.75rem] font-semibold text-text-heading dark:text-text-muted uppercase tracking-widest mb-1.5 block text-center">{t('s.montant_du_versement_a_la_direction')}</label>
                <input 
                  type="number"
                  autoFocus
                  className="w-full bg-black/[0.03] dark:bg-white/5 border border-black/20 dark:border-white/10 rounded-xl px-4 py-3 text-emerald-600 dark:text-emerald-400 font-black focus:outline-none focus:border-emerald-500/50 text-3xl text-center"
                  placeholder="0"
                  value={newVersement || ''}
                  onChange={e => setNewVersement(parseFloat(e.target.value) || 0)}
                />
              </div>
            </div>
            <div className="flex gap-3">
              <Button onClick={() => setShowVersementModal(false)} className="flex-1">{t('s.annuler')}</Button>
              <Button type="primary" htmlType="submit" className="flex-1 bg-emerald-500 border-emerald-500 hover:bg-emerald-600">{t('s.valider_le_versement')}</Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Closure Modal */}
      {showClosureModal && (
        <Modal
          title={
            isCustomRangeMode
              ? `Clôture de Caisse — Plage ${stats.periodInvoiceRange}`
              : isBackdatedMode
                ? `Clôture différée — Journée du ${formatShortDateKeyFr(targetClosureKey)}`
                : t('s.cloture_de_caisse_journaliere')
          }
          onClose={() => !isClosing && setShowClosureModal(false)}
          footer={null}
        >
          <div className="space-y-6">
            {isCustomRangeMode && stats.alreadyClosedInRangeCount > 0 && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 flex items-start gap-2.5">
                <ExclamationCircleOutlined style={{ fontSize: 18 }} className="text-amber-500 shrink-0 mt-0.5" />
                <p className="text-xs text-text-muted">
                  <strong className="text-amber-700 dark:text-amber-400">Attention :</strong> {stats.alreadyClosedInRangeCount} facture(s) de cette plage apparaissent déjà dans un bilan de caisse précédent. Vérifiez votre sélection de début et de fin pour éviter tout doublon.
                </p>
              </div>
            )}

            {isBackdatedMode && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-black text-amber-700 dark:text-amber-400 uppercase tracking-wider">
                  <ClockCircleOutlined />
                  <span>Enregistrement à la date du {formatShortDateKeyFr(targetClosureKey)}</span>
                </div>
                <p className="text-xs text-text-muted">
                  Ce bilan figurera à la date du <strong>{formatShortDateKeyFr(targetClosureKey)}</strong> avec une mention de traçabilité indiquant qu'il a été validé aujourd'hui ({new Date().toLocaleDateString('fr-FR')}). Votre journée en cours ({formatShortDateKeyFr(todayKey)}) restera ouverte avec ce solde reporté.
                </p>
                <div>
                  <label className="text-[0.65rem] font-semibold text-text-muted uppercase tracking-widest block mb-1">
                    Motif de la clôture différée (visible dans l'historique)
                  </label>
                  <input
                    type="text"
                    className="w-full bg-black/[0.03] dark:bg-white/5 border border-black/15 dark:border-white/10 rounded-lg px-3 py-2 text-xs font-semibold text-text-heading focus:outline-none focus:border-primary/50"
                    placeholder="Ex: Coupure internet / mauvais réseau la veille"
                    value={lateClosureReason}
                    onChange={e => setLateClosureReason(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div className="text-center space-y-2">
              <p className="text-sm text-text-muted">
                {isCustomRangeMode
                  ? `Vous allez clôturer la caisse pour la plage de factures ${stats.periodInvoiceRange}. Le solde suivant sera reporté comme fond initial pour la suite :`
                  : isBackdatedMode
                    ? `Vous allez clôturer la journée du ${formatShortDateKeyFr(targetClosureKey)}. Le solde suivant sera automatiquement reporté comme fond initial de la session suivante :`
                    : 'Vous allez clôturer la session actuelle. Le solde suivant sera reporté comme fond de caisse initial pour la prochaine ouverture :'}
              </p>
              <div className="text-4xl font-black text-primary tracking-tighter py-3">
                {formatPrice(stats.calculatedBalance)}
              </div>
              <div className="bg-black/5 dark:bg-white/5 rounded-xl p-3 text-xs space-y-1.5 text-left">
                <div className="flex justify-between">
                  <span className="text-text-muted">Plage de factures :</span>
                  <span className="font-bold text-text-heading">
                    {stats.periodInvoiceRange}
                    {stats.cancelledCount > 0 && (
                      <span className="text-red-500 font-semibold ml-1">
                        (dont {stats.cancelledCount} annulée{stats.cancelledCount > 1 ? 's' : ''})
                      </span>
                    )}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-text-muted">Fond initial ({formatShortDateKeyFr(targetClosureKey)}) :</span>
                  <span className="font-bold text-text-heading">{formatPrice(stats.effectiveInitialFund)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-text-muted">Recettes Espèces / Mixte (Ventes) :</span>
                  <span className="font-bold text-text-heading">+{formatPrice(stats.cashSales)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-text-muted">Factures Dépôt Clients :</span>
                  <span className="font-bold text-emerald-600">+{formatPrice(stats.totalPeriodDeposits)}</span>
                </div>
                {stats.totalDepositUsed > 0 && (
                  <div className="flex justify-between">
                    <span className="text-text-muted">Dépôts utilisés sur factures (déjà encaissés) :</span>
                    <span className="font-bold text-red-500">-{formatPrice(stats.totalDepositUsed)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-text-muted">Dépenses cumulées :</span>
                  <span className="font-bold text-red-500">-{formatPrice(stats.totalPeriodExpenses)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-text-muted">Versements effectués :</span>
                  <span className="font-bold text-red-500">-{formatPrice(stats.totalPeriodVersements)}</span>
                </div>
              </div>
            </div>

            <div className="bg-orange-500/10 border border-orange-500/20 rounded-2xl p-4 flex items-start gap-4">
              <ExclamationCircleOutlined style={{ fontSize: 20 }} className="text-orange-500 shrink-0 mt-1" />
              <p className="text-[0.7rem] text-text-muted">
                Une fois clôturée, vous ne pourrez plus ajouter de dépenses ou de versements à cette journée. Assurez-vous que le montant physique en caisse correspond bien au solde calculé.
              </p>
            </div>

            <div className="flex gap-3">
              <Button onClick={() => setShowClosureModal(false)} disabled={isClosing} className="flex-1">{t('s.annuler')}</Button>
              <Button type="primary" loading={isClosing} onClick={handleConfirmClosure} className="flex-1">
                {isBackdatedMode ? `Confirmer la clôture du ${formatShortDateKeyFr(targetClosureKey)}` : t('s.confirmer_la_cloture')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
      </div>

      {/* Modale d'Aperçu Format A4 (1 page) */}
      {showA4Preview && (
        <Modal
          open={showA4Preview}
          onClose={() => setShowA4Preview(false)}
          width={860}
          title={
            <div className="flex items-center gap-2">
              <FileTextOutlined className="text-primary" />
              <span className="text-text-heading font-bold">
                Aperçu Bilan de Caisse (Format A4 — 1 page)
              </span>
            </div>
          }
          footer={
            <div className="flex items-center justify-end gap-2 w-full">
              <Button onClick={() => setShowA4Preview(false)}>Fermer</Button>
              <Button
                type="primary"
                icon={<PrinterOutlined />}
                onClick={() => printCashReportElement('cashier-preview-report-a4', `Bilan_Caisse_${currentUser?.name || ''}`)}
              >
                Imprimer / Enregistrer en PDF (A4)
              </Button>
            </div>
          }
        >
          <div className="bg-slate-200/70 dark:bg-black/40 p-3 sm:p-5 rounded-xl max-h-[75vh] overflow-y-auto custom-scrollbar">
            <div className="bg-white shadow-xl rounded-sm p-5 sm:p-7 mx-auto" style={{ maxWidth: '210mm' }}>
              <CashReportA4
                id="cashier-preview-report-a4"
                report={{
                  date: isBackdatedMode ? parseLocalDateBounds(targetClosureKey).closureIso : new Date().toISOString(),
                  dateLabelOnly: isBackdatedMode,
                  notes: isBackdatedMode
                    ? `Mode Rattrapage — Journée comptable du ${formatShortDateKeyFr(targetClosureKey)}`
                    : isCustomRangeMode
                      ? `Plage personnalisée (${stats.periodInvoiceRange})`
                      : '',
                  cashier: currentUser?.name || 'Inconnu',
                  initialFund: stats.effectiveInitialFund,
                  cashSales: stats.cashSales,
                  totalDeposits: stats.totalPeriodDeposits,
                  totalRecoveries: stats.totalRecoveries,
                  totalExpenses: stats.totalPeriodExpenses,
                  totalVersements: stats.totalPeriodVersements,
                  totalRefunds: stats.totalPeriodRefunds,
                  totalDebts: stats.totalDebts,
                  totalDepositUsed: stats.totalDepositUsed,
                  finalBalance: stats.calculatedBalance,
                  invoiceRange: stats.periodInvoiceRange,
                  invoicesList: stats.closureInvoicesList,
                  expensesList: stats.expensesList,
                  recoveryReceipts: stats.recoveryReceipts,
                  debtInvoices: stats.debtInvoices,
                  refundsList: stats.refundsList,
                }}
                companySettings={companySettings}
                storeName={cashierStore?.name || ''}
                title={t('s.bilan_financier')}
              />
            </div>
          </div>
        </Modal>
      )}

      {/* Modèle A4 compact (1 page) pour l'impression directe */}
      <div className="hidden">
        <CashReportA4
          id="cashier-live-report-a4"
          report={{
            date: isBackdatedMode ? parseLocalDateBounds(targetClosureKey).closureIso : new Date().toISOString(),
            dateLabelOnly: isBackdatedMode,
            notes: isBackdatedMode
              ? `Mode Rattrapage — Journée comptable du ${formatShortDateKeyFr(targetClosureKey)}`
              : isCustomRangeMode
                ? `Plage personnalisée (${stats.periodInvoiceRange})`
                : '',
            cashier: currentUser?.name || 'Inconnu',
            initialFund: stats.effectiveInitialFund,
            cashSales: stats.cashSales,
            totalDeposits: stats.totalPeriodDeposits,
            totalRecoveries: stats.totalRecoveries,
            totalExpenses: stats.totalPeriodExpenses,
            totalVersements: stats.totalPeriodVersements,
            totalRefunds: stats.totalPeriodRefunds,
            totalDebts: stats.totalDebts,
            totalDepositUsed: stats.totalDepositUsed,
            finalBalance: stats.calculatedBalance,
            invoiceRange: stats.periodInvoiceRange,
            invoicesList: stats.closureInvoicesList,
            expensesList: stats.expensesList,
            recoveryReceipts: stats.recoveryReceipts,
            debtInvoices: stats.debtInvoices,
            refundsList: stats.refundsList,
          }}
          companySettings={companySettings}
          storeName={cashierStore?.name || ''}
          title={t('s.bilan_financier')}
        />
      </div>

    </>
  );
};

export default FinancialReport;
