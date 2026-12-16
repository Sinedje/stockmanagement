/**
 * Règles métier des précommandes (articles vendus sur facture en rupture de stock,
 * en attente de réapprovisionnement dans n'importe quel magasin).
 */

export const isPreorderItem = (item) => {
  if (!item) return false;
  if (item.isDelivered) return false;
  const ordered = Number(item.quantity || 0);
  const delivered = Number(item.quantityDelivered || 0);
  if (ordered <= 0 || delivered >= ordered) return false;
  if (item.isPreorder) return true;
  // Repli compatible sans migration 0027 : productId et storeId tous deux null sur une ligne non livrée
  return !item.productId && !item.storeId;
};

/** Liste toutes les lignes de précommande en attente d'affectation à un magasin. */
export const getPendingPreorders = (sales = []) => {
  const out = [];
  for (const sale of sales || []) {
    if (!sale || sale.status === 'cancelled' || sale.type === 'return') continue;
    for (const item of sale.items || []) {
      if (!isPreorderItem(item)) continue;
      const ordered = Number(item.quantity || 0);
      const delivered = Number(item.quantityDelivered || 0);
      const remaining = Math.max(0, ordered - delivered);
      if (remaining <= 0) continue;
      out.push({
        key: `${sale.id}:${item.id || item.name}`,
        sale,
        item,
        remaining,
      });
    }
  }
  return out.sort((a, b) => new Date(a.sale.date) - new Date(b.sale.date));
};

/** Retrouve les précommandes en attente qui correspondent à une liste de noms d'articles reçus. */
export const findMatchingPreordersForNames = (sales = [], names = []) => {
  const nameSet = new Set(
    (names || []).map((n) => String(n || '').trim().toLowerCase()).filter(Boolean)
  );
  if (nameSet.size === 0) return [];
  return getPendingPreorders(sales).filter((p) =>
    nameSet.has(String(p.item.name || '').trim().toLowerCase())
  );
};
