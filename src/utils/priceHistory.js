/**
 * Suivi de l'historique des changements de prix catalogue (prix minimum de vente).
 * Permet à « Surveillance Prix Bas » de connaître le prix minimum qui était en vigueur
 * à la date exacte d'une facture, afin qu'une hausse ultérieure des prix ne fasse pas
 * apparaître les anciennes factures comme vendues sous le prix minimum.
 */

const LOCAL_PRICE_HISTORY_KEY = 'stock_expert_price_history_v1';
const MAX_LOCAL_ENTRIES = 2000;

export const readLocalPriceHistory = () => {
  try {
    const raw = localStorage.getItem(LOCAL_PRICE_HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const recordPriceChangesLocal = (changes = []) => {
  const valid = (changes || []).filter(
    (c) => c && Number(c.oldPrice) !== Number(c.newPrice)
  );
  if (valid.length === 0) return;

  try {
    const existing = readLocalPriceHistory();
    const nowIso = new Date().toISOString();
    const stamped = valid.map((c) => ({
      productId: c.productId ? String(c.productId) : null,
      productName: String(c.productName || c.name || '').trim(),
      storeId: c.storeId ? String(c.storeId) : null,
      oldPrice: Number(c.oldPrice || 0),
      newPrice: Number(c.newPrice || 0),
      changedAt: c.changedAt || nowIso,
    }));
    const merged = [...existing, ...stamped].slice(-MAX_LOCAL_ENTRIES);
    localStorage.setItem(LOCAL_PRICE_HISTORY_KEY, JSON.stringify(merged));
  } catch {
    // ignore storage quota errors
  }
};

/**
 * Fusionne l'historique distant (Supabase) et local sans doublons évidents.
 */
export const mergePriceHistories = (remote = [], local = []) => {
  const all = [...(remote || []), ...(local || [])].map((h) => ({
    productId: h.productId || h.product_id ? String(h.productId || h.product_id) : null,
    productName: String(h.productName || h.product_name || h.name || '').trim(),
    storeId: h.storeId || h.store_id ? String(h.storeId || h.store_id) : null,
    oldPrice: Number(h.oldPrice ?? h.old_price ?? 0),
    newPrice: Number(h.newPrice ?? h.new_price ?? 0),
    changedAt: h.changedAt || h.changed_at || '',
  })).filter((h) => h.changedAt && !Number.isNaN(new Date(h.changedAt).getTime()));

  // Tri chronologique croissant pour pouvoir trouver le premier changement après la date de vente
  all.sort((a, b) => new Date(a.changedAt).getTime() - new Date(b.changedAt).getTime());

  // Déduplication légère (même produit + mêmes prix dans une fenêtre de 5 secondes)
  const deduped = [];
  for (const h of all) {
    const ts = new Date(h.changedAt).getTime();
    const dup = deduped.some(
      (d) =>
        Math.abs(new Date(d.changedAt).getTime() - ts) < 5000 &&
        d.oldPrice === h.oldPrice &&
        d.newPrice === h.newPrice &&
        ((d.productId && h.productId && d.productId === h.productId) ||
          (d.productName.toLowerCase() === h.productName.toLowerCase() && d.storeId === h.storeId))
    );
    if (!dup) deduped.push(h);
  }
  return deduped;
};

/**
 * Résout le prix minimum de vente qui était réellement en vigueur à la date de la facture :
 * 1. Si `item.minPrice` a été figé au moment de la vente (> 0), on l'utilise directement.
 * 2. Sinon, on retrouve l'article dans le catalogue et on vérifie si son prix a changé
 *    APRÈS la date de la facture : si oui, le prix minimum à la date de la facture était
 *    l'`oldPrice` du premier changement survenu après `saleDate`.
 * 3. S'il n'y a eu aucun changement de prix après `saleDate`, on utilise le prix catalogue actuel.
 */
export const resolveEffectiveMinPrice = ({
  item,
  saleDate,
  saleStoreId,
  productLookup,
  priceHistory = [],
}) => {
  const explicitMin = Number(item?.minPrice ?? item?.min_price ?? 0);
  if (explicitMin > 0) return explicitMin;

  const normName = String(item?.name || '').toLowerCase().trim();
  const itemStore = item?.storeId || saleStoreId;
  const prod =
    (item?.productId ? productLookup?.byId?.get(String(item.productId)) : null) ||
    (normName && itemStore ? productLookup?.byStoreAndName?.get(`${itemStore}:${normName}`) : null) ||
    (normName ? productLookup?.byName?.get(normName) : null);

  if (!prod || prod.isNonInventory) return 0;

  const saleTs = saleDate ? new Date(saleDate).getTime() : NaN;
  if (!Number.isNaN(saleTs) && Array.isArray(priceHistory) && priceHistory.length > 0) {
    const targetPid = String(item?.productId || prod.id || prod._id || '');
    const targetStore = itemStore ? String(itemStore) : (prod.storeId ? String(prod.storeId) : '');

    // Premier changement de prix survenu STRICTEMENT APRÈS la date de la vente
    const firstChangeAfterSale = priceHistory.find((h) => {
      const changeTs = new Date(h.changedAt).getTime();
      if (Number.isNaN(changeTs) || changeTs <= saleTs) return false;

      if (targetPid && h.productId && h.productId === targetPid) return true;
      if (normName && h.productName && h.productName.toLowerCase().trim() === normName) {
        if (!targetStore || !h.storeId || h.storeId === targetStore) return true;
      }
      return false;
    });

    if (firstChangeAfterSale && firstChangeAfterSale.oldPrice > 0) {
      return firstChangeAfterSale.oldPrice;
    }
  }

  return Number(prod.minPrice ?? prod.price ?? 0);
};
