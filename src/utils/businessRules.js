/**
 * Hypothèses métier partagées par les tableaux de bord.
 *
 * ATTENTION — `ESTIMATED_MARGIN_RATE` est un taux forfaitaire, pas une marge calculée.
 * Les bénéfices affichés valent `chiffre d'affaires × ce taux` : ils ignorent le coût
 * d'achat réel de chaque article, les remises et les casses. C'est une estimation
 * indicative, à ne pas utiliser comme chiffre comptable.
 *
 * Pour une marge réelle, il faudrait calculer par ligne de vente :
 *   somme((prix_vente - cout_achat) × quantité)
 * Le coût d'achat est déjà disponible sur les produits (`p.cost`).
 */
export const ESTIMATED_MARGIN_RATE = 0.25;

/** Bénéfice estimé (forfaitaire) à partir d'un chiffre d'affaires. */
export const estimateProfit = (revenue) => revenue * ESTIMATED_MARGIN_RATE;

/** Libellé du taux, pour indiquer l'hypothèse à l'écran. */
export const ESTIMATED_MARGIN_LABEL = `${Math.round(ESTIMATED_MARGIN_RATE * 100)}%`;

/**
 * Calcule la marge brute réelle d'un ensemble de ventes commerciales :
 *   Marge brute = Ventes nettes (après remises) − Coûts d'achat réels des articles vendus
 * Gère aussi les factures de retour / avoir (montants et quantités négatifs).
 */
export const computeGrossMargin = (sales = [], products = []) => {
  const byId = new Map();
  const byStoreName = new Map();
  const byName = new Map();

  for (const p of products || []) {
    if (!p) continue;
    const cost = Number(p.cost) || 0;
    if (p.id != null) byId.set(String(p.id), cost);
    if (p._id != null) byId.set(String(p._id), cost);
    if (p.name) {
      const nameKey = String(p.name).trim().toLowerCase();
      if (p.storeId != null) byStoreName.set(`${p.storeId}:${nameKey}`, cost);
      if (!byName.has(nameKey) || cost > 0) byName.set(nameKey, cost);
    }
  }

  let totalRevenue = 0;
  let totalCostOfGoods = 0;

  for (const sale of sales || []) {
    if (!sale || sale.status === 'cancelled') continue;
    totalRevenue += Number(sale.total || 0);
    const isReturn = sale.type === 'return';

    for (const item of sale.items || []) {
      const rawQty = Number(item.quantity || 0);
      const signedQty = isReturn ? -Math.abs(rawQty) : rawQty;
      let unitCost = Number(item.cost);
      if (!Number.isFinite(unitCost) || unitCost <= 0) {
        const pid = item.productId ?? item.id;
        const nameKey = item.name ? String(item.name).trim().toLowerCase() : '';
        const itemStore = item.storeId ?? sale.storeId;
        if (pid != null && byId.has(String(pid))) {
          unitCost = byId.get(String(pid));
        } else if (nameKey && itemStore != null && byStoreName.has(`${itemStore}:${nameKey}`)) {
          unitCost = byStoreName.get(`${itemStore}:${nameKey}`);
        } else if (nameKey && byName.has(nameKey)) {
          unitCost = byName.get(nameKey);
        } else {
          unitCost = 0;
        }
      }
      totalCostOfGoods += unitCost * signedQty;
    }
  }

  const grossMargin = totalRevenue - totalCostOfGoods;
  const marginRate = totalRevenue > 0 ? (grossMargin / totalRevenue) * 100 : 0;
  return { grossMargin, totalRevenue, totalCostOfGoods, marginRate };
};

/**
 * Calcule le statut réel de livraison d'une facture à partir de ses articles.
 * Source de vérité unique pour éviter tout décalage d'affichage après une sortie de stock.
 * Retourne : 'delivered' | 'partially_delivered' | 'pending'
 */
export const getEffectiveDeliveryStatus = (sale) => {
  if (!sale) return 'pending';
  const items = sale.items || [];
  if (items.length > 0) {
    const allDelivered = items.every(
      (i) => Boolean(i.isDelivered) || (Number(i.quantityDelivered) || 0) >= (Number(i.quantity) || 0)
    );
    if (allDelivered) return 'delivered';
    const anyDelivered = items.some(
      (i) => Boolean(i.isDelivered) || (Number(i.quantityDelivered) || 0) > 0
    );
    if (anyDelivered) return 'partially_delivered';
    return 'pending';
  }
  return sale.deliveryStatus || 'pending';
};

/**
 * Calcule le statut de livraison pour les articles désignés dans un magasin précis.
 * Retourne : 'delivered' | 'partially_delivered' | 'pending' | 'none' (aucun article dans ce magasin)
 */
export const getStoreDeliveryStatus = (sale, storeId) => {
  if (!sale || !storeId) return getEffectiveDeliveryStatus(sale);
  const items = (sale.items || []).filter(
    (i) => String(i.storeId || sale.storeId || '') === String(storeId)
  );
  if (items.length === 0) return 'none';
  const allDelivered = items.every(
    (i) => Boolean(i.isDelivered) || (Number(i.quantityDelivered) || 0) >= (Number(i.quantity) || 0)
  );
  if (allDelivered) return 'delivered';
  const anyDelivered = items.some(
    (i) => Boolean(i.isDelivered) || (Number(i.quantityDelivered) || 0) > 0
  );
  if (anyDelivered) return 'partially_delivered';
  return 'pending';
};

/**
 * Indique si une facture / transaction de dépôt client a été annulée.
 * Compatible avec la colonne `status = 'cancelled'` et le marqueur `[ANNULÉ]` en base.
 */
export const isDepositCancelled = (txn) => {
  if (!txn) return false;
  return txn.status === 'cancelled' || /\[ANNUL[ÉE]/i.test(String(txn.reference || ''));
};

/**
 * Résout le prix minimum de vente unitaire d'une ligne de bon d'entrée :
 * 1. Le prix minimum saisi lors de l'entrée (`minSellingPrice` / `min_selling_price`)
 * 2. À défaut (anciens bons d'entrée), le prix minimum / catalogue actuel de l'article
 * 3. En dernier recours, le coût d'achat unitaire
 */
export const getStockEntryItemMinPrice = (item, productMap = null) => {
  if (!item) return 0;
  const explicit = Number(item.minSellingPrice ?? item.min_selling_price ?? 0);
  if (explicit > 0) return explicit;

  if (productMap) {
    const pid = item.productId || item.product_id;
    const byId = pid ? productMap.get(String(pid)) : null;
    const byName = !byId && item.name ? productMap.get(`name:${String(item.name).toLowerCase().trim()}`) : null;
    const prod = byId || byName;
    const catalogMin = Number(prod?.minPrice ?? prod?.price ?? 0);
    if (catalogMin > 0) return catalogMin;
  }

  return Number(item.cost || 0);
};

/**
 * Calcule les totaux d'un bon d'entrée (Total Achat, Total Vente Minimum, Bénéfice et % de marge réelle).
 */
export const computeStockEntrySummary = (items = [], productMap = null) => {
  if (!items || items.length === 0) {
    return { totalCost: 0, totalMinSelling: 0, totalProfit: 0, marginPercent: 0 };
  }

  let totalCost = 0;
  let totalMinSelling = 0;

  for (const item of items) {
    const qty = Number(item.quantity || 0);
    const cost = Number(item.cost || 0);
    const minSell = getStockEntryItemMinPrice(item, productMap);
    totalCost += qty * cost;
    totalMinSelling += qty * minSell;
  }

  totalCost = Math.round(totalCost * 100) / 100;
  totalMinSelling = Math.round(totalMinSelling * 100) / 100;
  const totalProfit = Math.round((totalMinSelling - totalCost) * 100) / 100;
  const marginPercent = totalCost > 0 ? Math.round(((totalProfit / totalCost) * 100) * 10) / 10 : 0;

  return { totalCost, totalMinSelling, totalProfit, marginPercent };
};

/**
 * Montant d'une vente réglé à partir du dépôt (compte) du client.
 * Ignoré si la vente est annulée.
 */
export const getSaleDepositUsed = (sale) => {
  if (!sale || sale.status === 'cancelled') return 0;
  const total = Number(sale.total) || 0;
  if (sale.accountPayment !== undefined && sale.accountPayment !== null && Number(sale.accountPayment) > 0) {
    return Math.min(Number(sale.accountPayment) || 0, total);
  }
  const pays = Array.isArray(sale.payments) && sale.payments.length > 0
    ? sale.payments
    : (sale.paymentHistory || []);
  const fromPayments = pays
    .filter(p => p.method === 'Compte Client')
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
  if (fromPayments > 0) return Math.min(fromPayments, total);
  if (sale.paymentMethod === 'Compte Client') {
    return Math.min(Number(sale.amountPaid ?? total) || 0, total);
  }
  return 0;
};

/**
 * Calcule en temps réel l'état exact des dépôts de chaque client (FIFO) et le solde disponible,
 * en croisant les dépôts, remboursements et utilisations sur factures (`customerTransactions` + `allSales`).
 * Garantit que tous les tableaux de bord affichent exactement le même état à jour.
 */
export const computeCustomerDepositLedger = (customers = [], customerTransactions = [], allSales = []) => {
  const safeCustomers = Array.isArray(customers) ? customers : [];
  const safeTxns = Array.isArray(customerTransactions) ? customerTransactions : [];
  const safeSales = Array.isArray(allSales) ? allSales : [];

  // Index des ventes annulées par numéro de facture pour ignorer toute consommation liée à une facture annulée
  const cancelledInvoiceNumbers = new Set(
    safeSales
      .filter(s => s.status === 'cancelled' && s.invoiceNumber)
      .map(s => String(s.invoiceNumber).trim().toUpperCase())
  );

  // Associer chaque vente active à son client (par customerId ou nom + téléphone)
  const findCustomerForSale = (sale) => {
    if (sale.customerId) {
      const byId = safeCustomers.find(c => String(c.id) === String(sale.customerId));
      if (byId) return byId;
    }
    const sName = (sale.customerName || '').trim().toLowerCase();
    const sPhone = (sale.customerPhone || '').trim();
    if (!sName) return null;
    if (sPhone) {
      const byPhone = safeCustomers.find(c => (c.phone || '').trim() === sPhone);
      if (byPhone) return byPhone;
    }
    const byName = safeCustomers.filter(c => (c.name || '').trim().toLowerCase() === sName);
    return byName.length === 1 ? byName[0] : null;
  };

  // Regrouper les ventes actives par client
  const activeSalesByCustomer = new Map();
  for (const sale of safeSales) {
    if (sale.status === 'cancelled' || sale.type === 'return') continue;
    const cust = findCustomerForSale(sale);
    if (!cust) continue;
    const cid = String(cust.id);
    if (!activeSalesByCustomer.has(cid)) activeSalesByCustomer.set(cid, []);
    activeSalesByCustomer.get(cid).push(sale);
  }

  // Enrichir chaque client et ses dépôts
  const depositEnrichmentById = new Map();
  const syntheticSaleTxns = [];
  const omittedCancelledSaleTxnIds = new Set();

  let globalTotalDeposited = 0;
  let globalTotalUsed = 0;
  let globalTotalRefunded = 0;
  let globalTotalRemaining = 0;
  let availableCount = 0;
  let partialCount = 0;
  let exhaustedCount = 0;

  const enrichedCustomers = safeCustomers.map(cust => {
    const cid = String(cust.id);
    const custTxns = safeTxns.filter(t => String(t.customerId) === cid);
    const custSales = activeSalesByCustomer.get(cid) || [];

    const deposits = custTxns
      .filter(t => t.type === 'deposit')
      .sort((a, b) => new Date(a.date) - new Date(b.date));

    const refunds = custTxns.filter(t => t.type === 'refund' && !isDepositCancelled(t));

    // Consommations déjà présentes dans customer_transactions (type 'sale' ou 'purchase')
    const recordedUsageRefs = new Set();
    const usageEntries = [];

    for (const t of custTxns) {
      if (t.type !== 'sale' && t.type !== 'purchase') continue;
      const refNorm = String(t.reference || '').trim().toUpperCase();
      if (isDepositCancelled(t) || (refNorm && cancelledInvoiceNumbers.has(refNorm))) {
        omittedCancelledSaleTxnIds.add(String(t.id));
        continue;
      }
      if (refNorm) recordedUsageRefs.add(refNorm);
      usageEntries.push({
        invoiceNumber: t.reference || '',
        amount: Math.abs(Number(t.amount || 0)),
        date: t.date,
      });
    }

    // Rattraper toute vente active ayant utilisé un dépôt mais non encore écrite dans customer_transactions
    for (const sale of custSales) {
      const depUsed = getSaleDepositUsed(sale);
      if (depUsed <= 0) continue;
      const refNorm = String(sale.invoiceNumber || '').trim().toUpperCase();
      if (refNorm && recordedUsageRefs.has(refNorm)) continue;
      if (refNorm) recordedUsageRefs.add(refNorm);

      usageEntries.push({
        invoiceNumber: sale.invoiceNumber || `#${sale.id}`,
        amount: depUsed,
        date: sale.date,
      });

      syntheticSaleTxns.push({
        id: `synth-sale-${sale.id}`,
        customerId: cust.id,
        storeId: sale.storeId,
        type: 'sale',
        amount: -depUsed,
        method: 'Compte Client',
        reference: sale.invoiceNumber || `#${sale.id}`,
        cashier: sale.cashier || '',
        date: sale.date,
        isSynthetic: true,
      });
    }

    const totalDeposited = Math.round(
      deposits
        .filter(d => !isDepositCancelled(d))
        .reduce((sum, d) => sum + Math.max(0, Number(d.amount || 0)), 0) * 100
    ) / 100;

    const totalDepositUsed = Math.round(
      usageEntries.reduce((sum, u) => sum + Number(u.amount || 0), 0) * 100
    ) / 100;

    const totalRefunded = Math.round(
      refunds.reduce((sum, r) => sum + Math.abs(Number(r.amount || 0)), 0) * 100
    ) / 100;

    // Allocation FIFO sur chaque facture de dépôt du client
    let remainingToAllocate = totalDepositUsed + totalRefunded;

    for (const dep of deposits) {
      if (isDepositCancelled(dep)) {
        depositEnrichmentById.set(String(dep.id), {
          depositStatus: 'cancelled',
          usedAmount: 0,
          remainingAmount: 0,
          customerName: cust.name,
          customerPhone: cust.phone || '',
          usedInvoices: [],
        });
        continue;
      }

      const depAmt = Math.max(0, Number(dep.amount || 0));
      const consumed = Math.min(depAmt, remainingToAllocate);
      remainingToAllocate = Math.max(0, Math.round((remainingToAllocate - consumed) * 100) / 100);
      const usedAmount = Math.round(consumed * 100) / 100;
      const remainingAmount = Math.max(0, Math.round((depAmt - usedAmount) * 100) / 100);

      let depositStatus = 'available';
      if (usedAmount > 0 && remainingAmount > 0) {
        depositStatus = 'partial';
        partialCount += 1;
      } else if (depAmt > 0 && remainingAmount <= 0) {
        depositStatus = 'exhausted';
        exhaustedCount += 1;
      } else {
        availableCount += 1;
      }

      depositEnrichmentById.set(String(dep.id), {
        depositStatus,
        usedAmount,
        remainingAmount,
        customerName: cust.name,
        customerPhone: cust.phone || '',
        usedInvoices: usageEntries,
      });
    }

    const hasLedgerActivity = deposits.length > 0 || totalDepositUsed > 0 || totalRefunded > 0;
    const effectiveBalance = hasLedgerActivity
      ? Math.max(0, Math.round((totalDeposited - totalDepositUsed - totalRefunded) * 100) / 100)
      : Math.max(0, Number(cust.balance || 0));

    const salesSpent = Math.round(custSales.reduce((sum, s) => sum + Number(s.total || 0), 0) * 100) / 100;
    const effectiveTotalSpent = Math.max(Number(cust.totalSpent || 0), salesSpent);

    let customerDepositStatus = 'none';
    if (totalDeposited > 0 || effectiveBalance > 0) {
      if (effectiveBalance <= 0) customerDepositStatus = 'exhausted';
      else if (totalDepositUsed > 0 || totalRefunded > 0) customerDepositStatus = 'partial';
      else customerDepositStatus = 'available';
    }

    globalTotalDeposited += totalDeposited;
    globalTotalUsed += totalDepositUsed;
    globalTotalRefunded += totalRefunded;
    globalTotalRemaining += effectiveBalance;

    return {
      ...cust,
      rawBalance: Number(cust.balance || 0),
      balance: effectiveBalance,
      totalSpent: effectiveTotalSpent,
      totalDeposited,
      totalDepositUsed,
      totalRefunded,
      depositStatus: customerDepositStatus,
    };
  });

  const enrichedTransactions = [
    ...safeTxns
      .filter(t => !omittedCancelledSaleTxnIds.has(String(t.id)))
      .map(t => {
        if (t.type === 'deposit' && depositEnrichmentById.has(String(t.id))) {
          return { ...t, ...depositEnrichmentById.get(String(t.id)) };
        }
        const cust = safeCustomers.find(c => String(c.id) === String(t.customerId));
        return {
          ...t,
          customerName: t.customerName || cust?.name || 'Client',
          customerPhone: t.customerPhone || cust?.phone || '',
        };
      }),
    ...syntheticSaleTxns.map(t => {
      const cust = safeCustomers.find(c => String(c.id) === String(t.customerId));
      return {
        ...t,
        customerName: cust?.name || 'Client',
        customerPhone: cust?.phone || '',
      };
    }),
  ];

  return {
    enrichedCustomers,
    enrichedTransactions,
    globalDepositStats: {
      totalDeposited: Math.round(globalTotalDeposited * 100) / 100,
      totalUsed: Math.round(globalTotalUsed * 100) / 100,
      totalRefunded: Math.round(globalTotalRefunded * 100) / 100,
      totalRemaining: Math.round(globalTotalRemaining * 100) / 100,
      availableCount,
      partialCount,
      exhaustedCount,
      activeDepositsCount: availableCount + partialCount + exhaustedCount,
    },
  };
};

/**
 * Calcule le prochain numéro séquentiel global de remboursement (`REM-0001`, `REM-0002`, ...),
 * partagé entre toutes les caisses et tous les magasins, en ignorant d'éventuels anciens numéros
 * aléatoires isolés.
 *
 * @param {Array} transactions
 * @returns {string}
 */
export const getNextSequentialRefundNumber = (transactions = []) => {
  const used = new Set();
  for (const t of Array.isArray(transactions) ? transactions : []) {
    if (t?.type && t.type !== 'refund') continue;
    const match = String(t?.reference || '').trim().match(/^REM-(\d+)$/i);
    if (match) {
      const n = parseInt(match[1], 10);
      if (Number.isFinite(n) && n > 0) used.add(n);
    }
  }
  let next = 1;
  while (used.has(next)) {
    next += 1;
  }
  return `REM-${String(next).padStart(4, '0')}`;
};

/**
 * Indique si une transaction `deposit` est un avoir généré lors d'un échange de marchandise
 * (aucune entrée d'espèces physiques en caisse, contrairement à un dépôt d'argent).
 */
export const isExchangeCreditDeposit = (txn) => {
  if (!txn) return false;
  const method = String(txn.method || '').trim().toLowerCase();
  const ref = String(txn.reference || '').trim();
  return method === 'avoir échange' || method === 'avoir echange' || /^AVOIR-/i.test(ref);
};

/**
 * Associe chaque facture ayant utilisé un avoir d'échange ou un dépôt client (`Compte Client` / `Mixte`)
 * aux numéros exacts des factures d'avoir (`RET-...` / `AVOIR-...`) ou de dépôt (`DEPOT-...`) consommées (allocation FIFO).
 *
 * Retourne une Map : `INVOICE_NUMBER_UPPER -> Array<{ ref: string, rawRef: string, isAvoir: boolean, amount: number }>`
 */
export const buildCreditReferencesByInvoiceMap = (customers = [], transactions = [], sales = []) => {
  const result = new Map();
  const safeCustomers = Array.isArray(customers) ? customers : [];
  const safeTxns = Array.isArray(transactions) ? transactions : [];
  const safeSales = Array.isArray(sales) ? sales : [];

  // Indexer les factures retour `RET-...` existantes pour afficher le vrai numéro de facture retour (ex: RET-A-0001-9026)
  const returnInvoiceSet = new Set();
  for (const s of safeSales) {
    if (s && s.type === 'return' && s.status !== 'cancelled' && s.invoiceNumber) {
      returnInvoiceSet.add(String(s.invoiceNumber).trim().toUpperCase());
    }
  }

  const resolveDisplayRef = (txn) => {
    const raw = String(txn?.reference || '').trim();
    if (!raw) return isExchangeCreditDeposit(txn) ? 'AVOIR' : 'DÉPÔT';
    if (/^AVOIR-/i.test(raw)) {
      const candidateRet = raw.replace(/^AVOIR-/i, 'RET-');
      if (returnInvoiceSet.has(candidateRet.toUpperCase())) {
        return candidateRet;
      }
    }
    return raw;
  };

  const findCustomer = (sale) => {
    if (!sale) return null;
    if (sale.customerId) {
      const byId = safeCustomers.find(c => String(c.id) === String(sale.customerId));
      if (byId) return byId;
    }
    const sPhone = (sale.customerPhone || '').replace(/\s+/g, '');
    const sName = (sale.customerName || '').trim().toLowerCase();
    if (!sName && !sPhone) return null;
    if (sPhone) {
      const byNameAndPhone = safeCustomers.find(
        c => (c.name || '').trim().toLowerCase() === sName && (c.phone || '').replace(/\s+/g, '') === sPhone
      );
      if (byNameAndPhone) return byNameAndPhone;
      const byPhone = safeCustomers.filter(c => (c.phone || '').replace(/\s+/g, '') === sPhone);
      if (byPhone.length === 1) return byPhone[0];
    }
    const byName = safeCustomers.filter(c => (c.name || '').trim().toLowerCase() === sName);
    return byName.length === 1 ? byName[0] : null;
  };

  for (const cust of safeCustomers) {
    const cid = String(cust.id);
    const custTxns = safeTxns.filter(t => String(t.customerId) === cid && !isDepositCancelled(t));

    const creditBuckets = custTxns
      .filter(t => t.type === 'deposit' && Number(t.amount || 0) > 0)
      .sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0))
      .map(t => ({
        rawRef: String(t.reference || '').trim(),
        ref: resolveDisplayRef(t),
        isAvoir: isExchangeCreditDeposit(t),
        remaining: Math.round(Math.max(0, Number(t.amount || 0)) * 100) / 100,
        date: t.date,
      }));

    if (creditBuckets.length === 0) continue;

    // Collecter toutes les sorties du compte client (factures payées par compte + remboursements) par ordre chronologique
    const outflows = [];
    const seenSaleRefs = new Set();

    for (const s of safeSales) {
      if (!s || s.status === 'cancelled' || s.type === 'return') continue;
      const matchedCust = findCustomer(s);
      if (!matchedCust || String(matchedCust.id) !== cid) continue;
      const depUsed = getSaleDepositUsed(s);
      if (depUsed <= 0) continue;
      const invNorm = String(s.invoiceNumber || '').trim().toUpperCase();
      if (invNorm) seenSaleRefs.add(invNorm);
      outflows.push({
        kind: 'sale',
        invoiceKey: invNorm,
        amount: depUsed,
        date: s.date,
      });
    }

    for (const t of custTxns) {
      if (t.type === 'refund') {
        outflows.push({
          kind: 'refund',
          amount: Math.abs(Number(t.amount || 0)),
          date: t.date,
        });
      } else if (t.type === 'sale' || t.type === 'purchase') {
        const invNorm = String(t.reference || '').trim().toUpperCase();
        if (invNorm && !seenSaleRefs.has(invNorm)) {
          seenSaleRefs.add(invNorm);
          outflows.push({
            kind: 'sale',
            invoiceKey: invNorm,
            amount: Math.abs(Number(t.amount || 0)),
            date: t.date,
          });
        }
      }
    }

    outflows.sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));

    for (const out of outflows) {
      let need = Math.round(Number(out.amount || 0) * 100) / 100;
      if (need <= 0) continue;
      const allocations = [];

      for (const bucket of creditBuckets) {
        if (need <= 0.009) break;
        if (bucket.remaining <= 0.009) continue;
        const used = Math.min(bucket.remaining, need);
        bucket.remaining = Math.round((bucket.remaining - used) * 100) / 100;
        need = Math.round((need - used) * 100) / 100;
        allocations.push({
          ref: bucket.ref,
          rawRef: bucket.rawRef,
          isAvoir: bucket.isAvoir,
          amount: Math.round(used * 100) / 100,
        });
      }

      // Repli de sécurité si un décalage historique faisait dépasser le solde tracé
      if (allocations.length === 0 && creditBuckets.length > 0) {
        const lastBucket = creditBuckets[creditBuckets.length - 1];
        allocations.push({
          ref: lastBucket.ref,
          rawRef: lastBucket.rawRef,
          isAvoir: lastBucket.isAvoir,
          amount: Math.round(Number(out.amount || 0) * 100) / 100,
        });
      }

      if (out.kind === 'sale' && out.invoiceKey && allocations.length > 0) {
        const existing = result.get(out.invoiceKey) || [];
        result.set(out.invoiceKey, [...existing, ...allocations]);
      }
    }
  }

  return result;
};

/**
 * Ordre métier des catégories :
 * 1, 15/15, 20/20, 20/30, 20/40, 25/40, toutes les catégories 30/30, 30/60,
 * toutes les catégories 40/40, toutes les catégories 60/60, 60/120, 120/120, 2, puis autres.
 */
export const getCategorySortInfo = (category) => {
  const raw = String(category || '').trim();
  if (!raw) return { rank: 100, norm: '' };

  const upper = raw.toUpperCase().replace(/\s+/g, ' ');
  const dim = upper.replace(/\s*[X*×-]\s*/g, '/').replace(/\s*\/\s*/g, '/');

  if (/^0?1(?:\s|$)(?![/0-9])/.test(dim) || dim === '1') return { rank: 1, norm: dim };
  if (/(?:^|\D)15\/15(?:$|\D)/.test(dim)) return { rank: 2, norm: dim };
  if (/(?:^|\D)20\/20(?:$|\D)/.test(dim)) return { rank: 3, norm: dim };
  if (/(?:^|\D)20\/30(?:$|\D)/.test(dim)) return { rank: 4, norm: dim };
  if (/(?:^|\D)20\/40(?:$|\D)/.test(dim)) return { rank: 5, norm: dim };
  if (/(?:^|\D)25\/40(?:$|\D)/.test(dim)) return { rank: 6, norm: dim };
  if (/(?:^|\D)30\/30(?:$|\D)/.test(dim)) return { rank: 7, norm: dim };
  if (/(?:^|\D)30\/60(?:$|\D)/.test(dim)) return { rank: 8, norm: dim };
  if (/(?:^|\D)40\/40(?:$|\D)/.test(dim)) return { rank: 9, norm: dim };
  if (/(?:^|\D)60\/60(?:$|\D)/.test(dim)) return { rank: 10, norm: dim };
  if (/(?:^|\D)60\/120(?:$|\D)/.test(dim)) return { rank: 11, norm: dim };
  if (/(?:^|\D)120\/120(?:$|\D)/.test(dim)) return { rank: 12, norm: dim };
  if (/^0?2(?:\s|$)(?![/0-9])/.test(dim) || dim === '2') return { rank: 13, norm: dim };

  return { rank: 50, norm: dim };
};

export const compareCategoriesByTileOrder = (catA, catB) => {
  const infoA = getCategorySortInfo(catA);
  const infoB = getCategorySortInfo(catB);
  if (infoA.rank !== infoB.rank) return infoA.rank - infoB.rank;
  return infoA.norm.localeCompare(infoB.norm, 'fr', { numeric: true, sensitivity: 'base' });
};

export const compareProductsByTileOrder = (a, b) => {
  const catCmp = compareCategoriesByTileOrder(a?.category, b?.category);
  if (catCmp !== 0) return catCmp;
  const labelA = String(a?.name || a?.designation || '').trim();
  const labelB = String(b?.name || b?.designation || '').trim();
  return labelA.localeCompare(labelB, 'fr', { numeric: true, sensitivity: 'base' });
};

/**
 * Agrège les quantités déjà retournées / échangées (`type === 'return'`)
 * rattachées à une facture d'origine (`originalInvoiceNumber`).
 */
export const getSaleReturnedQuantitiesMap = (sale, allSales = []) => {
  const map = new Map();
  const invNum = String(sale?.invoiceNumber || '').trim();
  if (!invNum || !Array.isArray(allSales)) return map;

  for (const r of allSales) {
    if (!r || r.type !== 'return' || r.status === 'cancelled') continue;
    if (String(r.originalInvoiceNumber || '').trim() !== invNum) continue;

    for (const it of r.items || []) {
      const qty = Math.abs(Number(it.quantity || 0));
      if (qty <= 0) continue;
      const pid = String(it.productId || it.product_id || '');
      const sid = String(it.storeId || it.store_id || r.storeId || sale?.storeId || '');
      const nameNorm = String(it.name || '').trim().toLowerCase();

      if (pid) {
        const keyPidStore = `pid:${pid}::store:${sid}`;
        map.set(keyPidStore, (map.get(keyPidStore) || 0) + qty);
        const keyPidOnly = `pid:${pid}`;
        map.set(keyPidOnly, (map.get(keyPidOnly) || 0) + qty);
      }
      if (nameNorm) {
        const keyNameStore = `name:${nameNorm}::store:${sid}`;
        map.set(keyNameStore, (map.get(keyNameStore) || 0) + qty);
        const keyNameOnly = `name:${nameNorm}`;
        map.set(keyNameOnly, (map.get(keyNameOnly) || 0) + qty);
      }
    }
  }
  return map;
};

/**
 * Calcule l'état réel de livraison et de retour d'une ligne de facture :
 * - Si un client échange un article AVANT livraison (`deliveredQty = 0`),
 *   `netTargetQty` diminue d'autant et `remainingToDeliver` tombe à 0
 *   (le magasinier ne verra plus cet article à livrer).
 */
export const getItemDeliveryMetrics = (item, sale, returnedMap = new Map()) => {
  const orderedQty = Math.abs(Number(item?.quantity || 0));
  const deliveredQty = item?.isDelivered
    ? orderedQty
    : Math.max(0, Number(item?.quantityDelivered || 0));

  const pid = String(item?.productId || item?.product_id || '');
  const sid = String(item?.storeId || item?.store_id || sale?.storeId || '');
  const nameNorm = String(item?.name || '').trim().toLowerCase();

  let returnedQty = 0;
  if (returnedMap && returnedMap.size > 0) {
    if (pid && returnedMap.has(`pid:${pid}::store:${sid}`)) {
      returnedQty = returnedMap.get(`pid:${pid}::store:${sid}`);
    } else if (pid && returnedMap.has(`pid:${pid}`)) {
      returnedQty = returnedMap.get(`pid:${pid}`);
    } else if (nameNorm && returnedMap.has(`name:${nameNorm}::store:${sid}`)) {
      returnedQty = returnedMap.get(`name:${nameNorm}::store:${sid}`);
    } else if (nameNorm && returnedMap.has(`name:${nameNorm}`)) {
      returnedQty = returnedMap.get(`name:${nameNorm}`);
    }
  }

  const clampedReturned = Math.min(orderedQty, returnedQty);
  const netTargetQty = Math.max(deliveredQty, orderedQty - clampedReturned);
  const remainingToDeliver = Math.max(0, netTargetQty - deliveredQty);
  const maxReturnable = Math.max(0, orderedQty - clampedReturned);
  const undeliveredReturnable = Math.max(0, orderedQty - deliveredQty - clampedReturned);
  const isDone = remainingToDeliver <= 0;

  return {
    orderedQty,
    deliveredQty,
    returnedQty: clampedReturned,
    netTargetQty,
    remainingToDeliver,
    maxReturnable,
    undeliveredReturnable,
    isDone,
  };
};

