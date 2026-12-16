// Suivi des "ruptures" sur factures non livrées (reprise d'une entreprise existante).
// Les décisions du gérant (ex. « Attendre réappro ») sont mémorisées par poste.
const KEY = 'stockShortageResolutions:v1';
export const SHORTAGE_EVENT = 'shortage-resolutions-changed';

export const lineKey = (saleId, productId) => `${saleId}:${productId}`;

export const loadShortageResolutions = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  } catch {
    return {};
  }
};

export const saveShortageResolution = (saleId, productId, data) => {
  const all = loadShortageResolutions();
  all[lineKey(saleId, productId)] = { ...data, updatedAt: new Date().toISOString() };
  localStorage.setItem(KEY, JSON.stringify(all));
  window.dispatchEvent(new Event(SHORTAGE_EVENT));
};

export const clearShortageResolution = (saleId, productId) => {
  const all = loadShortageResolutions();
  delete all[lineKey(saleId, productId)];
  localStorage.setItem(KEY, JSON.stringify(all));
  window.dispatchEvent(new Event(SHORTAGE_EVENT));
};

const sameId = (a, b) => a != null && b != null && String(a) === String(b);

/**
 * Retourne les lignes non livrées dont le stock PHYSIQUE du magasin d'origine
 * est insuffisant pour honorer le reste à livrer.
 */
export const computeShortages = (sales = [], products = []) => {
  const out = [];
  for (const sale of sales) {
    if (!sale || sale.status === 'cancelled' || sale.type === 'return') continue;
    for (const item of sale.items || []) {
      const ordered = Number(item.quantity) || 0;
      const delivered = Number(item.quantityDelivered ?? (item.isDelivered ? ordered : 0)) || 0;
      const remaining = Math.max(0, ordered - delivered);
      if (remaining <= 0) continue;
      const storeId = item.storeId || sale.storeId;
      const pid = item.productId || item.id;
      const prod = products.find(p => sameId(p.id, pid) && sameId(p.storeId, storeId))
        || products.find(p => sameId(p._id, pid) && sameId(p.storeId, storeId))
        || products.find(p => p.name === item.name && sameId(p.storeId, storeId));
      if (!prod || prod.isNonInventory) continue;
      const physical = Number(prod.physicalStock ?? prod.stock ?? 0) || 0;
      if (physical >= remaining) continue;
      out.push({
        key: lineKey(sale.id, pid),
        sale,
        item,
        productId: pid,
        storeId,
        remaining,
        available: physical,
        missing: remaining - physical,
        unitPrice: Number(item.price) || 0,
      });
    }
  }
  return out;
};
