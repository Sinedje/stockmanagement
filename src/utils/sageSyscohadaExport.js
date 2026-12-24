/**
 * Générateur d'écritures comptables SYSCOHADA (partie double) compatibles Sage 100 / Sage Saari.
 *
 * Produit des écritures strictement équilibrées (Total Débit = Total Crédit) sur :
 * - VTE : Journal des Ventes (factures clients et avoirs / retours)
 * - ACH : Journal des Achats (bons d'entrée marchandises fournisseurs)
 * - CAI : Journal de Caisse (encaissements espèces, dépôts espèces, dépenses, versements)
 * - BNQ : Journal de Banque (encaissements banque / paiement électronique / versements bancaires)
 */

const CONFIG_STORAGE_KEY = 'sage_syscohada_config_v1';

export const DEFAULT_SAGE_CONFIG = {
  journals: {
    sales: 'VTE',
    purchases: 'ACH',
    cash: 'CAI',
    bank: 'BNQ',
    misc: 'OD',
  },
  accounts: {
    sales: '701000',           // Ventes de marchandises
    purchases: '601000',       // Achats de marchandises
    customers: '411000',       // Clients
    customerDeposits: '419100',// Clients, avances et acomptes reçus
    suppliers: '401000',       // Fournisseurs
    cash: '571000',            // Caisse (Espèces)
    bank: '521000',            // Banques locales
    electronic: '521200',      // Paiement Électronique / Mobile Money
    expenses: '605000',        // Autres achats / Dépenses d'exploitation
    vatCollected: '443100',    // TVA facturée sur ventes
  },
  vatRate: 0, // 0 % par défaut (ventes TTC sans ventilation TVA) ; réglable ex. 19.25 % si assujetti
  currency: 'XAF',
};

export const ACCOUNT_LABELS = {
  sales: 'Ventes de marchandises',
  purchases: 'Achats de marchandises',
  customers: 'Clients (collectif)',
  customerDeposits: 'Clients — Avances & Dépôts',
  suppliers: 'Fournisseurs (collectif)',
  cash: 'Caisse (Espèces)',
  bank: 'Banque',
  electronic: 'Paiement Électronique / Mobile Money',
  expenses: 'Dépenses d\'exploitation',
  vatCollected: 'TVA facturée sur ventes',
};

export const loadSageConfig = () => {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return structuredClone ? structuredClone(DEFAULT_SAGE_CONFIG) : JSON.parse(JSON.stringify(DEFAULT_SAGE_CONFIG));
    const parsed = JSON.parse(raw);
    return {
      journals: { ...DEFAULT_SAGE_CONFIG.journals, ...(parsed.journals || {}) },
      accounts: { ...DEFAULT_SAGE_CONFIG.accounts, ...(parsed.accounts || {}) },
      vatRate: Number.isFinite(Number(parsed.vatRate)) ? Math.max(0, Math.min(50, Number(parsed.vatRate))) : 0,
      currency: parsed.currency || 'XAF',
    };
  } catch {
    return JSON.parse(JSON.stringify(DEFAULT_SAGE_CONFIG));
  }
};

export const saveSageConfig = (cfg) => {
  try {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore quota
  }
  return cfg;
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const normalizeStr = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

const cleanSageText = (s, maxLen = 60) =>
  String(s || '')
    // Retirer tous les caractères de contrôle XML/ASCII illégaux qui empêchent Excel d'ouvrir le fichier
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/[\t\r\n;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);

const makeTiersCode = (prefix, name) => {
  const cleaned = String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 10);
  return cleaned ? `${prefix}${cleaned}` : `${prefix}DIVERS`;
};

const fmtDateSage = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '010126';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = String(d.getFullYear()).slice(-2);
  return `${dd}${mm}${yy}`;
};

const fmtDateDisplay = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('fr-FR');
};

const classifyPaymentMethod = (method) => {
  const n = normalizeStr(method);
  if (n.includes('compte client') || n.includes('depot')) return 'deposit';
  if (n.includes('banque') || n.includes('virement') || n.includes('cheque') || n.includes('bank')) return 'bank';
  if (
    n.includes('electronique') ||
    n.includes('carte') ||
    n.includes('mobile') ||
    n.includes('orange') ||
    n.includes('mtn') ||
    n.includes('momo') ||
    n === 'om'
  ) return 'electronic';
  return 'cash';
};

/**
 * Génère la liste complète des écritures SYSCOHADA sur la période et les flux sélectionnés.
 */
export const buildSageEntries = ({
  sales = [],
  stockEntries = [],
  expenses = [],
  versements = [],
  customerTransactions = [],
  customers = [],
  stores = [],
  startDate = null,
  endDate = null,
  storeId = 'all',
  include = { sales: true, payments: true, purchases: true, expenses: true },
  config = DEFAULT_SAGE_CONFIG,
}) => {
  const cfg = {
    journals: { ...DEFAULT_SAGE_CONFIG.journals, ...(config?.journals || {}) },
    accounts: { ...DEFAULT_SAGE_CONFIG.accounts, ...(config?.accounts || {}) },
    vatRate: Number(config?.vatRate || 0),
    currency: config?.currency || 'XAF',
  };

  const startMs = startDate ? new Date(startDate).setHours(0, 0, 0, 0) : null;
  const endMs = endDate ? new Date(endDate).setHours(23, 59, 59, 999) : null;

  const inRange = (dt) => {
    if (!dt) return false;
    const ms = new Date(dt).getTime();
    if (Number.isNaN(ms)) return false;
    if (startMs !== null && ms < startMs) return false;
    if (endMs !== null && ms > endMs) return false;
    return true;
  };

  const matchStore = (sId) => storeId === 'all' || !sId || String(sId) === String(storeId);
  const storeName = (sId) => stores.find((s) => String(s.id) === String(sId))?.name || '';
  const customerNameById = new Map((customers || []).map((c) => [String(c.id), c.name || 'CLIENT DIVERS']));

  const lines = [];
  const pushLine = ({ journal, date, account, tiers = '', piece = '', label = '', debit = 0, credit = 0, store = '' }) => {
    const d = round2(debit);
    const c = round2(credit);
    if (d <= 0 && c <= 0) return;
    lines.push({
      journal,
      dateIso: date,
      dateSage: fmtDateSage(date),
      dateDisplay: fmtDateDisplay(date),
      account: String(account || '').trim(),
      tiers: String(tiers || '').trim(),
      piece: cleanSageText(piece, 20),
      label: cleanSageText(label, 60),
      debit: d,
      credit: c,
      currency: cfg.currency,
      store,
    });
  };

  // ── 1. VENTES & AVOIRS (Journal VTE) + ENCAISSEMENTS CLIENTS (CAI / BNQ / OD) ──
  (sales || []).forEach((sale) => {
    if (!sale || sale.status === 'cancelled') return;
    if (!matchStore(sale.storeId)) return;

    const inv = sale.invoiceNumber || `FAC-${String(sale.id || '').slice(0, 6)}`;
    const custName = sale.customerName || customerNameById.get(String(sale.customerId)) || 'CLIENT DIVERS';
    const tiers = makeTiersCode('C', custName);
    const sName = storeName(sale.storeId);
    const saleTotal = round2(Math.abs(Number(sale.total || 0)));

    // 1a. Écriture de facturation / avoir dans VTE
    if (include.sales && inRange(sale.date) && saleTotal > 0) {
      if (sale.type === 'return') {
        const label = `Avoir client ${custName} (${inv})`;
        pushLine({ journal: cfg.journals.sales, date: sale.date, account: cfg.accounts.sales, piece: inv, label, debit: saleTotal, store: sName });
        pushLine({ journal: cfg.journals.sales, date: sale.date, account: cfg.accounts.customers, tiers, piece: inv, label, credit: saleTotal, store: sName });
      } else {
        const label = `Vente ${inv} - ${custName}`;
        pushLine({ journal: cfg.journals.sales, date: sale.date, account: cfg.accounts.customers, tiers, piece: inv, label, debit: saleTotal, store: sName });
        if (cfg.vatRate > 0) {
          const ht = round2(saleTotal / (1 + cfg.vatRate / 100));
          const vat = round2(saleTotal - ht);
          pushLine({ journal: cfg.journals.sales, date: sale.date, account: cfg.accounts.sales, piece: inv, label, credit: ht, store: sName });
          if (vat > 0) {
            pushLine({ journal: cfg.journals.sales, date: sale.date, account: cfg.accounts.vatCollected, piece: inv, label: `TVA ${cfg.vatRate}% ${inv}`, credit: vat, store: sName });
          }
        } else {
          pushLine({ journal: cfg.journals.sales, date: sale.date, account: cfg.accounts.sales, piece: inv, label, credit: saleTotal, store: sName });
        }
      }
    }

    // 1b. Écritures d'encaissement dans CAI / BNQ / OD
    if (include.payments && sale.type !== 'return') {
      const rawPayments = Array.isArray(sale.payments) && sale.payments.length > 0
        ? sale.payments
        : (Array.isArray(sale.paymentHistory) && sale.paymentHistory.length > 0 ? sale.paymentHistory : []);

      if (rawPayments.length > 0) {
        rawPayments.forEach((p, idx) => {
          const pDate = p.date || sale.date;
          const pAmt = round2(p.amount);
          if (!(pAmt > 0) || !inRange(pDate)) return;
          const kind = classifyPaymentMethod(p.method);
          const piece = p.reference || `${inv}-R${idx + 1}`;
          const label = `Règlement ${inv} - ${custName} (${p.method || 'Espèces'})`;

          if (kind === 'deposit') {
            pushLine({ journal: cfg.journals.misc, date: pDate, account: cfg.accounts.customerDeposits, tiers, piece, label, debit: pAmt, store: sName });
            pushLine({ journal: cfg.journals.misc, date: pDate, account: cfg.accounts.customers, tiers, piece, label, credit: pAmt, store: sName });
          } else {
            const jCode = kind === 'cash' ? cfg.journals.cash : cfg.journals.bank;
            const acc = kind === 'cash' ? cfg.accounts.cash : (kind === 'bank' ? cfg.accounts.bank : cfg.accounts.electronic);
            pushLine({ journal: jCode, date: pDate, account: acc, piece, label, debit: pAmt, store: sName });
            pushLine({ journal: jCode, date: pDate, account: cfg.accounts.customers, tiers, piece, label, credit: pAmt, store: sName });
          }
        });
      } else if (inRange(sale.date)) {
        const paidAmt = round2(
          sale.amountPaid !== undefined && sale.amountPaid !== null
            ? Number(sale.amountPaid)
            : (sale.paymentStatus === 'unpaid' ? 0 : saleTotal)
        );
        if (paidAmt > 0) {
          const kind = classifyPaymentMethod(sale.paymentMethod);
          const label = `Règlement ${inv} - ${custName} (${sale.paymentMethod || 'Espèces'})`;
          if (kind === 'deposit') {
            pushLine({ journal: cfg.journals.misc, date: sale.date, account: cfg.accounts.customerDeposits, tiers, piece: inv, label, debit: paidAmt, store: sName });
            pushLine({ journal: cfg.journals.misc, date: sale.date, account: cfg.accounts.customers, tiers, piece: inv, label, credit: paidAmt, store: sName });
          } else {
            const jCode = kind === 'cash' ? cfg.journals.cash : cfg.journals.bank;
            const acc = kind === 'cash' ? cfg.accounts.cash : (kind === 'bank' ? cfg.accounts.bank : cfg.accounts.electronic);
            pushLine({ journal: jCode, date: sale.date, account: acc, piece: inv, label, debit: paidAmt, store: sName });
            pushLine({ journal: jCode, date: sale.date, account: cfg.accounts.customers, tiers, piece: inv, label, credit: paidAmt, store: sName });
          }
        }
      }
    }
  });

  // ── 2. DÉPÔTS CLIENTS (Avances reçues) ──────────────────────────────────────
  if (include.payments) {
    (customerTransactions || []).forEach((tx) => {
      if (!tx || tx.status === 'cancelled' || tx.type !== 'deposit') return;
      if (!inRange(tx.date) || !matchStore(tx.storeId)) return;
      const amt = round2(Math.abs(Number(tx.amount || 0)));
      if (!(amt > 0)) return;

      const custName = customerNameById.get(String(tx.customerId)) || tx.customerName || 'CLIENT DIVERS';
      const tiers = makeTiersCode('C', custName);
      const kind = classifyPaymentMethod(tx.method);
      const jCode = kind === 'cash' ? cfg.journals.cash : cfg.journals.bank;
      const acc = kind === 'cash' ? cfg.accounts.cash : (kind === 'bank' ? cfg.accounts.bank : cfg.accounts.electronic);
      const piece = tx.reference || `DEP-${String(tx.id || '').slice(0, 6)}`;
      const label = `Dépôt client ${custName} (${tx.method || 'Espèces'})`;
      const sName = storeName(tx.storeId);

      pushLine({ journal: jCode, date: tx.date, account: acc, piece, label, debit: amt, store: sName });
      pushLine({ journal: jCode, date: tx.date, account: cfg.accounts.customerDeposits, tiers, piece, label, credit: amt, store: sName });
    });
  }

  // ── 3. ENTRÉES DE MARCHANDISES / ACHATS FOURNISSEURS (Journal ACH) ──────────
  if (include.purchases) {
    (stockEntries || []).forEach((entry) => {
      if (!entry || entry.status === 'cancelled') return;
      if (!inRange(entry.date) || !matchStore(entry.storeId)) return;

      const computedCost = (entry.items || []).reduce(
        (sum, it) => sum + (Number(it.quantity || 0) * Number(it.cost || 0)),
        0
      );
      const totalCost = round2(Number(entry.totalCost) > 0 ? Number(entry.totalCost) : computedCost);
      if (!(totalCost > 0)) return;

      const supplier = entry.supplier || 'FOURNISSEUR DIVERS';
      const tiers = makeTiersCode('F', supplier);
      const piece = entry.noteNumber || entry.reference || `ENT-${String(entry.id || '').slice(0, 6)}`;
      const label = `Achat marchandise ${supplier} (BL ${piece})`;
      const sName = storeName(entry.storeId);

      pushLine({ journal: cfg.journals.purchases, date: entry.date, account: cfg.accounts.purchases, piece, label, debit: totalCost, store: sName });
      pushLine({ journal: cfg.journals.purchases, date: entry.date, account: cfg.accounts.suppliers, tiers, piece, label, credit: totalCost, store: sName });
    });
  }

  // ── 4. DÉPENSES & VERSEMENTS (CAI / BNQ) ────────────────────────────────────
  if (include.expenses) {
    (expenses || []).forEach((exp) => {
      if (!exp || !inRange(exp.date) || !matchStore(exp.storeId)) return;
      const amt = round2(Number(exp.amount || 0));
      if (!(amt > 0)) return;
      const piece = `DEP-${String(exp.id || '').slice(0, 6)}`;
      const label = `Dépense : ${exp.reason || exp.description || 'Frais'}${exp.cashier ? ` (${exp.cashier})` : ''}`;
      const sName = storeName(exp.storeId);

      pushLine({ journal: cfg.journals.cash, date: exp.date, account: cfg.accounts.expenses, piece, label, debit: amt, store: sName });
      pushLine({ journal: cfg.journals.cash, date: exp.date, account: cfg.accounts.cash, piece, label, credit: amt, store: sName });
    });

    (versements || []).forEach((v) => {
      if (!v || !inRange(v.date) || !matchStore(v.storeId)) return;
      const amt = round2(Number(v.amount || 0));
      if (!(amt > 0)) return;
      const piece = v.reference || `VERS-${String(v.id || '').slice(0, 6)}`;
      const label = `Versement banque${v.cashier ? ` (${v.cashier})` : ''}${v.note ? ` - ${v.note}` : ''}`;
      const sName = storeName(v.storeId);

      pushLine({ journal: cfg.journals.bank, date: v.date, account: cfg.accounts.bank, piece, label, debit: amt, store: sName });
      pushLine({ journal: cfg.journals.bank, date: v.date, account: cfg.accounts.cash, piece, label, credit: amt, store: sName });
    });
  }

  // Tri chronologique puis par journal
  lines.sort((a, b) => {
    const dt = new Date(a.dateIso).getTime() - new Date(b.dateIso).getTime();
    if (dt !== 0) return dt;
    return String(a.journal).localeCompare(String(b.journal));
  });

  // Synthèses : équilibre global, par journal et balance par compte
  let totalDebit = 0;
  let totalCredit = 0;
  const byJournalMap = new Map();
  const byAccountMap = new Map();

  const accountNameLookup = {};
  Object.entries(cfg.accounts).forEach(([k, num]) => {
    accountNameLookup[num] = ACCOUNT_LABELS[k] || num;
  });

  lines.forEach((l) => {
    totalDebit = round2(totalDebit + l.debit);
    totalCredit = round2(totalCredit + l.credit);

    const j = byJournalMap.get(l.journal) || { journal: l.journal, count: 0, debit: 0, credit: 0 };
    j.count += 1;
    j.debit = round2(j.debit + l.debit);
    j.credit = round2(j.credit + l.credit);
    byJournalMap.set(l.journal, j);

    const a = byAccountMap.get(l.account) || {
      account: l.account,
      label: accountNameLookup[l.account] || 'Compte SYSCOHADA',
      debit: 0,
      credit: 0,
    };
    a.debit = round2(a.debit + l.debit);
    a.credit = round2(a.credit + l.credit);
    byAccountMap.set(l.account, a);
  });

  const byJournal = Array.from(byJournalMap.values()).sort((a, b) => a.journal.localeCompare(b.journal));
  const balance = Array.from(byAccountMap.values())
    .map((a) => ({
      ...a,
      soldeDebiteur: a.debit > a.credit ? round2(a.debit - a.credit) : 0,
      soldeCrediteur: a.credit > a.debit ? round2(a.credit - a.debit) : 0,
    }))
    .sort((a, b) => a.account.localeCompare(b.account));

  return {
    lines,
    totalDebit,
    totalCredit,
    isBalanced: Math.abs(totalDebit - totalCredit) < 0.01,
    byJournal,
    balance,
  };
};

const triggerBlobDownload = (blob, filename) => {
  const safeName = String(filename || 'export').replace(/[\\/:*?"<>|]+/g, '_');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try {
      document.body.removeChild(a);
    } catch {
      // ignore
    }
    URL.revokeObjectURL(url);
  }, 30000);
};

const csvCell = (value) => `"${cleanSageText(value, 200).replace(/"/g, '""')}"`;

/** Export texte tabulé standard pour l'import paramétrable Sage 100 / Saari (.txt) */
export const downloadSageTxt = (lines, filenameSlug = 'export') => {
  const header = ['Journal', 'Date', 'CompteGeneral', 'CompteTiers', 'NumPiece', 'Libelle', 'Debit', 'Credit', 'Devise'].join('\t');
  const rows = lines.map((l) => [
    cleanSageText(l.journal, 10),
    cleanSageText(l.dateSage, 10),
    cleanSageText(l.account, 20),
    cleanSageText(l.tiers, 20),
    cleanSageText(l.piece, 20),
    cleanSageText(l.label, 60),
    l.debit > 0 ? l.debit.toFixed(2).replace('.', ',') : '',
    l.credit > 0 ? l.credit.toFixed(2).replace('.', ',') : '',
    cleanSageText(l.currency, 6),
  ].join('\t'));

  const content = '\uFEFF' + [header, ...rows].join('\r\n');
  triggerBlobDownload(new Blob([content], { type: 'text/plain;charset=utf-8' }), `Sage_SYSCOHADA_${filenameSlug}.txt`);
};

/** Export CSV point-virgule compatible Sage 100 & Excel (.csv) */
export const downloadSageCsv = (lines, filenameSlug = 'export') => {
  const header = ['Journal', 'Date', 'Date_Sage', 'Compte_General', 'Compte_Tiers', 'Num_Piece', 'Libelle', 'Debit', 'Credit', 'Devise', 'Magasin'].join(';');
  const rows = lines.map((l) => [
    csvCell(l.journal),
    csvCell(l.dateDisplay),
    csvCell(l.dateSage),
    csvCell(l.account),
    csvCell(l.tiers),
    csvCell(l.piece),
    csvCell(l.label),
    l.debit > 0 ? l.debit.toFixed(2).replace('.', ',') : '0,00',
    l.credit > 0 ? l.credit.toFixed(2).replace('.', ',') : '0,00',
    csvCell(l.currency),
    csvCell(l.store),
  ].join(';'));

  // Encodage UTF-8 avec BOM : ouverture directe dans Excel et import propre dans Sage 100
  const content = '\uFEFF' + [header, ...rows].join('\r\n');
  triggerBlobDownload(new Blob([content], { type: 'text/csv;charset=utf-8' }), `Sage_SYSCOHADA_${filenameSlug}.csv`);
};

/** Export Excel multi-onglets (Écritures + Balance par compte + Récapitulatif journaux) */
export const downloadSageExcel = async (exportData, { companyName = 'STOCK EXPERT', periodLabel = '', filenameSlug = 'export' } = {}) => {
  const mod = await import('exceljs');
  const ExcelJS = mod.default || mod;
  const wb = new ExcelJS.Workbook();
  wb.creator = cleanSageText(companyName, 60) || 'STOCK EXPERT';
  wb.created = new Date();

  const makeHeaderFill = () => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } });
  const makeHeaderFont = () => ({ name: 'Calibri', bold: true, color: { argb: 'FFFFFFFF' }, size: 10 });
  const makeTotalFill = () => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } });
  const makeBorder = () => ({
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  });

  const safeCompany = cleanSageText(companyName, 60) || 'STOCK EXPERT';
  const safePeriod = cleanSageText(periodLabel, 60);

  // ── Onglet 1 : Ecritures_SYSCOHADA ──
  const ws1 = wb.addWorksheet('Ecritures_SYSCOHADA');
  ws1.columns = [
    { width: 10 }, { width: 12 }, { width: 11 }, { width: 16 }, { width: 16 },
    { width: 18 }, { width: 42 }, { width: 16 }, { width: 16 }, { width: 9 }, { width: 18 },
  ];
  const title1 = ws1.addRow([`${safeCompany} - EXPORT COMPTABLE SAGE (SYSCOHADA) - ${safePeriod}`]);
  title1.getCell(1).font = { name: 'Calibri', bold: true, size: 12 };
  ws1.addRow([]);
  const h1 = ws1.addRow(['Journal', 'Date', 'Date Sage', 'Compte General', 'Compte Tiers', 'N Piece', 'Libelle', 'Debit', 'Credit', 'Devise', 'Magasin']);
  h1.eachCell((c) => { c.fill = makeHeaderFill(); c.font = makeHeaderFont(); c.border = makeBorder(); });

  (exportData.lines || []).forEach((l) => {
    const r = ws1.addRow([
      cleanSageText(l.journal, 10),
      cleanSageText(l.dateDisplay, 20),
      cleanSageText(l.dateSage, 10),
      cleanSageText(l.account, 20),
      cleanSageText(l.tiers, 20),
      cleanSageText(l.piece, 20),
      cleanSageText(l.label, 80),
      Number(l.debit || 0),
      Number(l.credit || 0),
      cleanSageText(l.currency, 6),
      cleanSageText(l.store, 30),
    ]);
    r.eachCell((c, col) => {
      c.border = makeBorder();
      if (col === 8 || col === 9) c.numFmt = '#,##0.00';
    });
  });

  const t1 = ws1.addRow(['', '', '', '', '', '', 'TOTAUX GENERAUX', Number(exportData.totalDebit || 0), Number(exportData.totalCredit || 0), '', '']);
  t1.eachCell({ includeEmpty: true }, (c, col) => {
    c.fill = makeTotalFill();
    c.font = { name: 'Calibri', bold: true };
    c.border = makeBorder();
    if (col === 8 || col === 9) c.numFmt = '#,##0.00';
  });

  // ── Onglet 2 : Balance_Comptes ──
  const ws2 = wb.addWorksheet('Balance_Comptes');
  ws2.columns = [{ width: 14 }, { width: 38 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }];
  const title2 = ws2.addRow([`BALANCE COMPTABLE SYSCOHADA - ${safePeriod}`]);
  title2.getCell(1).font = { name: 'Calibri', bold: true, size: 12 };
  ws2.addRow([]);
  const h2 = ws2.addRow(['Compte', 'Intitule du compte', 'Total Debit', 'Total Credit', 'Solde Debiteur', 'Solde Crediteur']);
  h2.eachCell((c) => { c.fill = makeHeaderFill(); c.font = makeHeaderFont(); c.border = makeBorder(); });

  let sumSoldeD = 0;
  let sumSoldeC = 0;
  (exportData.balance || []).forEach((b) => {
    sumSoldeD = round2(sumSoldeD + b.soldeDebiteur);
    sumSoldeC = round2(sumSoldeC + b.soldeCrediteur);
    const r = ws2.addRow([
      cleanSageText(b.account, 20),
      cleanSageText(b.label, 60),
      Number(b.debit || 0),
      Number(b.credit || 0),
      Number(b.soldeDebiteur || 0),
      Number(b.soldeCrediteur || 0),
    ]);
    r.eachCell((c, col) => {
      c.border = makeBorder();
      if (col >= 3) c.numFmt = '#,##0.00';
    });
  });

  const t2 = ws2.addRow(['', 'TOTAUX BALANCE', Number(exportData.totalDebit || 0), Number(exportData.totalCredit || 0), sumSoldeD, sumSoldeC]);
  t2.eachCell({ includeEmpty: true }, (c, col) => {
    c.fill = makeTotalFill();
    c.font = { name: 'Calibri', bold: true };
    c.border = makeBorder();
    if (col >= 3) c.numFmt = '#,##0.00';
  });

  // ── Onglet 3 : Journaux ──
  const ws3 = wb.addWorksheet('Journaux');
  ws3.columns = [{ width: 15 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 16 }];
  const title3 = ws3.addRow([`RECAPITULATIF PAR JOURNAL - ${safePeriod}`]);
  title3.getCell(1).font = { name: 'Calibri', bold: true, size: 12 };
  ws3.addRow([]);
  const h3 = ws3.addRow(['Code Journal', 'Nombre de lignes', 'Total Debit', 'Total Credit', 'Equilibre']);
  h3.eachCell((c) => { c.fill = makeHeaderFill(); c.font = makeHeaderFont(); c.border = makeBorder(); });

  (exportData.byJournal || []).forEach((j) => {
    const ok = Math.abs(j.debit - j.credit) < 0.01 ? 'Equilibre' : 'Ecart';
    const r = ws3.addRow([
      cleanSageText(j.journal, 10),
      Number(j.count || 0),
      Number(j.debit || 0),
      Number(j.credit || 0),
      ok,
    ]);
    r.eachCell((c, col) => {
      c.border = makeBorder();
      if (col === 3 || col === 4) c.numFmt = '#,##0.00';
    });
  });

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([new Uint8Array(buffer)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBlobDownload(blob, `Sage_SYSCOHADA_${filenameSlug}.xlsx`);
};
