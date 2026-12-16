/**
 * Règles métier du déplacement interne (rapatriement vers la boutique de facturation)
 * et du suivi des colis clients en attente de retrait (alerte après 7 jours).
 */

export const PICKUP_ALERT_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Détermine la boutique de facturation d'une vente (magasin de la caisse). */
export const getBillingStoreId = (sale, users = []) => {
  if (!sale) return null;
  if (Array.isArray(users) && users.length > 0 && sale.cashier) {
    const cashierUser = users.find((u) => u.name === sale.cashier);
    if (cashierUser?.storeId) return cashierUser.storeId;
  }
  return sale.storeId || null;
};

/** Quantité restant à remettre au client sur une ligne de facture. */
export const getItemRemainingQty = (item) => {
  if (!item) return 0;
  const ordered = Number(item.quantity) || 0;
  const delivered = item.isDelivered ? ordered : (Number(item.quantityDelivered) || 0);
  return Math.max(0, ordered - delivered);
};

/**
 * Quantité éligible au déplacement interne sur une ligne d'un autre magasin :
 * - Si la ligne n'a pas encore été déplacée en boutique (`!repatriatedAt && !originStoreId`),
 *   toute la quantité de la ligne (`ordered`) est déplaçable — y compris la part que le magasin
 *   de départ aurait déjà marquée « sortie / livrée » par erreur alors que le personnel l'a
 *   simplement transportée vers la boutique de facturation !
 */
export const getItemRepatriatableQty = (item) => {
  if (!item) return 0;
  const ordered = Number(item.quantity) || 0;
  if (ordered <= 0) return 0;
  const alreadyRepatriated = Boolean(item.repatriatedAt || item.originStoreId || (Number(item.repatriatedQty) || 0) > 0);
  if (alreadyRepatriated) {
    return getItemRemainingQty(item);
  }
  return ordered;
};

/** Indique si la ligne a déjà été marquée sortie/livrée au magasin source avant déplacement interne. */
export const hasOriginAlreadyMarkedDelivered = (item) => {
  if (!item) return false;
  const alreadyRepatriated = Boolean(item.repatriatedAt || item.originStoreId || (Number(item.repatriatedQty) || 0) > 0);
  if (alreadyRepatriated) return false;
  const delivered = item.isDelivered ? (Number(item.quantity) || 0) : (Number(item.quantityDelivered) || 0);
  return delivered > 0;
};

/**
 * Retourne les lignes d'une facture qui se trouvent encore rattachées à un autre magasin
 * que la boutique de destination (`destStoreId`, par défaut la boutique de facturation),
 * MÊME si le magasinier du magasin source les a déjà marquées « livrées » lors de l'enlèvement interne.
 */
export const getRepatriatableItems = (sale, users = [], opts = {}) => {
  if (!sale || sale.status === 'cancelled' || sale.type === 'return') return [];
  const destStoreId = opts.destStoreId ?? getBillingStoreId(sale, users);
  if (!destStoreId) return [];
  const filterFromStoreId = opts.fromStoreId ?? null;
  const includeAlreadyMarkedDelivered = opts.includeAlreadyMarkedDelivered !== false;

  return (sale.items || []).filter((item) => {
    const itemStoreId = item.storeId || sale.storeId;
    if (!itemStoreId || String(itemStoreId) === String(destStoreId)) return false;
    if (filterFromStoreId && String(itemStoreId) !== String(filterFromStoreId)) return false;

    if (!includeAlreadyMarkedDelivered) {
      return getItemRemainingQty(item) > 0;
    }
    return getItemRepatriatableQty(item) > 0;
  });
};

/** Indique si une ligne a été rapatriée en boutique et attend toujours le retrait du client. */
export const isRepatriatedWaitingClient = (item) => {
  if (!item) return false;
  if (getItemRemainingQty(item) <= 0) return false;
  return Boolean(item.repatriatedAt || item.originStoreId || (Number(item.repatriatedQty) || 0) > 0);
};

/** Calcule le nombre de jours d'attente en boutique depuis le rapatriement. */
export const getRepatriatedWaitingDays = (item, sale = null, nowMs = Date.now()) => {
  const ref = item?.repatriatedAt || sale?.date;
  if (!ref) return 0;
  const ts = new Date(ref).getTime();
  if (Number.isNaN(ts)) return 0;
  return Math.max(0, Math.floor((nowMs - ts) / DAY_MS));
};

export const isRepatriatedOverdue = (item, sale = null, nowMs = Date.now()) =>
  isRepatriatedWaitingClient(item) && getRepatriatedWaitingDays(item, sale, nowMs) >= PICKUP_ALERT_DAYS;
