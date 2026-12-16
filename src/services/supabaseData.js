/**
 * supabaseData.js
 * Lectures métier sur Supabase, pour les comptes authentifiés par Supabase.
 *
 * L'API Express signe ses jetons avec son propre JWT_SECRET : un jeton Supabase
 * lui est étranger et toutes ses routes répondent 401. Un compte migré pouvait
 * donc se connecter sans jamais voir une seule ligne. Ces fonctions prennent le
 * relais lorsqu'une session Supabase est ouverte.
 *
 * Aucun filtre `company_id` ici : la Row Level Security s'en charge côté
 * PostgreSQL. Le rajouter ne sécuriserait rien et masquerait une politique
 * absente le jour où il en manquerait une.
 */
import { supabase } from '../lib/supabase';
import { getNextSequentialRefundNumber } from '../utils/businessRules';
import { mergePriceHistories, readLocalPriceHistory, recordPriceChangesLocal } from '../utils/priceHistory';

const BUCKET = 'product-images';

/** Vraie si une session Supabase est ouverte — l'app doit alors lire ici. */
export const hasSupabaseSession = async () => {
  if (!supabase) return false;
  const { data: { session } } = await supabase.auth.getSession();
  return Boolean(session);
};

const toCamel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

/** `physical_stock` → `physicalStock`, sur toute la ligne. */
const camelize = (row) =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [toCamel(k), v]));

/**
 * PostgREST plafonne une réponse à 1000 lignes. Sans pagination, un catalogue
 * qui dépasse ce seuil serait tronqué en silence — le pire des défauts, parce
 * qu'il ressemble à des données correctes.
 */
const selectAll = async (table, columns = '*', tweak = (q) => q) => {
  const rows = [];
  const SIZE = 1000;
  for (let from = 0; ; from += SIZE) {
    let q = supabase.from(table).select(columns).range(from, from + SIZE - 1);
    const { data, error } = await tweak(q);
    if (error) throw new Error(`${table} : ${error.message}`);
    rows.push(...(data || []));
    if (!data || data.length < SIZE) return rows;
  }
};

const list = async (table, tweak) => (await selectAll(table, '*', tweak)).map(camelize);

/* ── Magasins, catalogue, équipe ─────────────────────────────────────────── */

export const fetchStores = () => list('stores');

/** Les catégories voyagent en objets côté Mongo ; l'app n'en lit que le nom. */
export const fetchCategories = () => list('categories');

export const resolveImageUrl = (path) => {
  if (!path) return '';
  if (path.startsWith('http://') || path.startsWith('https://') || path.startsWith('data:') || path.startsWith('/')) {
    return path;
  }
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
};

export const fetchProducts = async (storeId) => {
  const rows = await list('products', (q) => (storeId ? q.eq('store_id', storeId) : q));
  return rows.map(({ imagePath, image_path, ...p }) => {
    const rawPath = imagePath || image_path || null;
    return {
      ...p,
      image_path: rawPath,
      image: resolveImageUrl(rawPath),
    };
  });
};

export const fetchProductPriceHistory = async () => {
  const local = readLocalPriceHistory();
  if (!supabase) return mergePriceHistories([], local);
  try {
    const rows = await list('product_price_history', (q) => q.order('changed_at', { ascending: true }));
    return mergePriceHistories(rows, local);
  } catch {
    // Table non encore migrée (0028) : repli transparent sur l'historique local
    return mergePriceHistories([], local);
  }
};

/** Les comptes vivent dans `profiles` ; l'app les appelle « utilisateurs ». */
export const fetchUsers = async () => {
  const rows = await list('profiles');
  return rows.map((p) => ({ ...p, isActive: p.isActive !== false }));
};

/* ── Ventes ──────────────────────────────────────────────────────────────── */

/**
 * Une vente porte ses lignes et ses règlements. Les charger en trois requêtes
 * puis recomposer coûte moins qu'une jointure imbriquée par vente.
 */
export const fetchSales = async () => {
  const sales = await list('sales');
  if (!sales.length) return [];
  const [items, payments, rapTransfers] = await Promise.all([
    list('sale_items'),
    list('sale_payments'),
    supabase
      ? supabase
        .from('transfers')
        .select('id, reference, from_store_id, to_store_id, created_by, date, transfer_items(name, quantity)')
        .ilike('reference', 'RAP-%')
        .then(({ data }) => data || [])
        .catch(() => [])
      : Promise.resolve([]),
  ]);

  // Indexer les bons de rapatriement RAP-<FACTURE>-<CODE> pour enrichir les lignes même sans migration 0026
  const rapByInvoice = new Map();
  (rapTransfers || []).forEach((tr) => {
    const ref = String(tr.reference || '');
    const m = ref.match(/^RAP-(.+)-[A-Z0-9]{4}$/i);
    if (!m) return;
    const inv = m[1];
    if (!rapByInvoice.has(inv)) rapByInvoice.set(inv, []);
    rapByInvoice.get(inv).push(tr);
  });

  const by = (rows, key) => rows.reduce((m, r) => ((m[r[key]] ||= []).push(r), m), {});
  const itemsBySale = by(items, 'saleId');
  const paymentsBySale = by(payments, 'saleId');
  return sales.map((s) => {
    const rawItems = itemsBySale[s.id] || [];
    const saleRaps = s.invoiceNumber ? (rapByInvoice.get(s.invoiceNumber) || []) : [];
    const saleItems = rawItems.map((it) => {
      if (it.repatriatedAt || it.originStoreId || !saleRaps.length) return it;
      const matchedTr = saleRaps.find(
        (tr) =>
          String(tr.to_store_id) === String(it.storeId) &&
          (tr.transfer_items || []).some((ti) => String(ti.name || '').toLowerCase() === String(it.name || '').toLowerCase())
      );
      if (!matchedTr) return it;
      const matchedLine = (matchedTr.transfer_items || []).find(
        (ti) => String(ti.name || '').toLowerCase() === String(it.name || '').toLowerCase()
      );
      return {
        ...it,
        originStoreId: matchedTr.from_store_id,
        repatriatedAt: matchedTr.date,
        repatriatedBy: matchedTr.created_by || '',
        repatriatedQty: Number(matchedLine?.quantity || it.quantity || 0),
      };
    });

    let deliveryStatus = s.deliveryStatus;
    if (saleItems.length > 0) {
      const allDelivered = saleItems.every((i) => i.isDelivered || (i.quantityDelivered || 0) >= i.quantity);
      if (allDelivered) {
        deliveryStatus = 'delivered';
      } else if (saleItems.some((i) => i.isDelivered || (i.quantityDelivered || 0) > 0)) {
        deliveryStatus = 'partially_delivered';
      } else {
        deliveryStatus = 'pending';
      }
    }
    return {
      ...s,
      deliveryStatus,
      items: saleItems,
      payments: paymentsBySale[s.id] || [],
    };
  });
};

/* ── Clients ─────────────────────────────────────────────────────────────── */

export const fetchCustomers = () => list('customers');
export const fetchCustomerTransactions = () => list('customer_transactions');

/* ── Mouvements de stock ─────────────────────────────────────────────────── */

const withLines = async (parentTable, lineTable, fk, parentTweak) => {
  const parents = await list(parentTable, parentTweak);
  if (!parents.length) return [];
  const lines = await list(lineTable);
  const byParent = lines.reduce((m, l) => ((m[l[fk]] ||= []).push(l), m), {});
  return parents.map((p) => ({ ...p, items: byParent[p.id] || [] }));
};

export const fetchTransfers = () => withLines('transfers', 'transfer_items', 'transferId', (q) => q.order('date', { ascending: false }));
const ENTRY_MIN_PRICE_CACHE_KEY = 'stockEntryMinPrices_v1';

const readEntryMinPriceCache = () => {
  try {
    return JSON.parse(localStorage.getItem(ENTRY_MIN_PRICE_CACHE_KEY) || '{}');
  } catch {
    return {};
  }
};

export const fetchStockEntries = async () => {
  const entries = await withLines('stock_entries', 'stock_entry_items', 'stockEntryId', (q) => q.order('date', { ascending: false }));
  const minPriceCache = readEntryMinPriceCache();
  return entries.map((entry) => {
    const entryCache = minPriceCache[entry.id] || {};
    const items = (entry.items || []).map((item) => {
      const dbMin = Number(item.minSellingPrice ?? item.min_selling_price ?? 0);
      const cachedMin = Number(entryCache[item.productId] ?? entryCache[item.name] ?? 0);
      return {
        ...item,
        minSellingPrice: dbMin > 0 ? dbMin : cachedMin,
      };
    });
    const computedTotalCost = items.reduce(
      (sum, item) => sum + (Number(item.quantity || 0) * Number(item.cost || 0)),
      0
    );
    return {
      ...entry,
      items,
      totalCost:
        entry.totalCost && Number(entry.totalCost) > 0
          ? Number(entry.totalCost)
          : computedTotalCost,
    };
  });
};

export const fetchBreakages = () => list('breakages');
export const fetchRepackagings = () => list('repackagings');

/* ── Caisse et comptabilité ──────────────────────────────────────────────── */

export const fetchExpenses = () => list('expenses');
export const fetchVersements = () => list('versements');
export const fetchCashReports = () => list('cash_reports');

/* ── Paramètres ──────────────────────────────────────────────────────────── */

/**
 * L'app attend l'objet de réglages d'entreprise ; côté Supabase ces champs
 * vivent sur la ligne `companies`, que la RLS restreint déjà à la sienne.
 */
export const fetchCompanySettings = async () => {
  const { data, error } = await supabase.from('companies').select('*').limit(1).maybeSingle();
  if (error) throw new Error(`companies : ${error.message}`);
  return data ? camelize(data) : null;
};

/* ═══ Écritures ══════════════════════════════════════════════════════════════
 *
 * Les tables métier exigent `company_id` : la RLS vérifie qu'il correspond à
 * celui de l'appelant, mais ne le renseigne pas. Il est résolu une fois puis
 * conservé — il ne change pas au cours d'une session.
 */

let cachedCompanyId;

const currentCompanyId = async () => {
  if (cachedCompanyId !== undefined) return cachedCompanyId;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return (cachedCompanyId = null);
  const { data } = await supabase.from('profiles').select('company_id').eq('id', user.id).single();
  return (cachedCompanyId = data?.company_id ?? null);
};

/** À la déconnexion : l'entreprise du suivant n'est pas celle du précédent. */
export const forgetCompany = () => { cachedCompanyId = undefined; };

const toSnake = (s) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());

/**
 * `physicalStock` → `physical_stock`, en écartant les champs que l'application
 * transporte sans qu'ils existent en base (`items`, `image`, `id`…).
 */
const snakeize = (obj, drop = []) =>
  Object.fromEntries(
    Object.entries(obj)
      .filter(([k, v]) => v !== undefined && !drop.includes(k))
      .map(([k, v]) => [toSnake(k), v])
  );

const insertRow = async (table, row, { withCompany = true, drop = [] } = {}) => {
  const payload = snakeize(row, ['id', '_id', ...drop]);
  if (withCompany) payload.company_id = await currentCompanyId();
  const { data, error } = await supabase.from(table).insert(payload).select().single();
  if (error) throw new Error(error.message);
  return camelize(data);
};

const updateRow = async (table, id, patch, { drop = [] } = {}) => {
  const { data, error } = await supabase
    .from(table).update(snakeize(patch, ['id', '_id', 'companyId', ...drop])).eq('id', id).select().single();
  if (error) throw new Error(error.message);
  return camelize(data);
};

const deleteRow = async (table, id) => {
  const { error } = await supabase.from(table).delete().eq('id', id);
  if (error) throw new Error(error.message);
  return { id };
};

/* ── Catalogue ───────────────────────────────────────────────────────────── */

/**
 * Handles product image for storage:
 * - If base64 data URL → uploads via server endpoint /api/upload-image (or Supabase fallback), returns the path.
 * - If already a Supabase Storage public URL → extracts and returns the existing path (no re-upload).
 * - If an external URL (http/https) or local url (/uploads/...) → returns it directly.
 * - Otherwise → returns null.
 */
export const uploadProductImage = async (imageData) => {
  if (!imageData) return null;

  // Case 1: Already a Supabase Storage public URL — extract the path
  const storageMarker = `/object/public/${BUCKET}/`;
  if (imageData.includes(storageMarker)) {
    const path = imageData.split(storageMarker)[1];
    return path || null;
  }

  // Case 2: External URL (http:// or https://) or local path (/uploads/...) — keep as is
  if (imageData.startsWith('http://') || imageData.startsWith('https://') || imageData.startsWith('/uploads/')) {
    return imageData;
  }

  // Case 3: New base64 image — convert and upload
  if (imageData.startsWith('data:')) {
    // 3a. Tentative d'upload via l'endpoint serveur /api/upload-image (utilise service_role sans blocage RLS)
    try {
      const res = await fetch('/api/upload-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: imageData, prefix: 'prod' }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.imagePath) {
          return json.imagePath;
        }
      }
    } catch (err) {
      console.warn('Upload via /api/upload-image non disponible, repli sur client Supabase:', err.message);
    }

    // 3b. Repli : upload direct via client Supabase
    try {
      const [header, base64] = imageData.split(',');
      const mime = header.match(/:(.*?);/)?.[1] || 'image/jpeg';
      const ext = (mime.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: mime });

      const path = `products/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
      const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { upsert: true, contentType: mime });
      if (!error) return path;
      console.warn('Repli client Supabase Storage échoué:', error.message);
    } catch (err) {
      console.warn('Exception repli client Supabase Storage:', err.message);
    }

    // 3c. Si ni l'API ni le client n'ont pu enregistrer le fichier distant,
    // on renvoie la chaîne pour ne pas perdre la saisie de l'utilisateur.
    return imageData;
  }

  return null;
};

export const createProduct = async (p) => {
  let imagePath = null;
  if (p.image) {
    imagePath = await uploadProductImage(p.image).catch(() => null);
  }
  const row = imagePath ? { ...p, imagePath } : p;
  const stockVal = Number(row.stock) || 0;
  const physVal = row.physicalStock !== undefined && row.physicalStock !== null
    ? Number(row.physicalStock) || 0
    : (Number(row.physical_stock) || stockVal);
  const inserted = await insertRow('products', { ...row, stock: stockVal, physicalStock: physVal }, { drop: ['image', 'minPrice', 'min_price'] });

  // Si l'article créé a une image, on s'assure que les autres magasins ayant déjà cet article en bénéficient
  if (imagePath && p.name) {
    try {
      const companyId = await currentCompanyId();
      let q = supabase.from('products').update({
        image_path: imagePath,
        updated_at: new Date().toISOString()
      }).eq('name', p.name).is('image_path', null);
      if (companyId) q = q.eq('company_id', companyId);
      await q;
    } catch (e) {
      console.warn('Propagation auto de la nouvelle image:', e.message);
    }
  }

  return {
    ...inserted,
    image_path: inserted.imagePath || null,
    image: resolveImageUrl(inserted.imagePath),
  };
};

export const updateProduct = async (id, p, options = {}) => {
  let imagePath = undefined;
  if (p.image === '' || p.image === null) {
    imagePath = null; // Clear image
  } else if (p.image !== undefined) {
    imagePath = await uploadProductImage(p.image).catch(() => null);
  }

  const patch = imagePath !== undefined ? { ...p, imagePath } : p;

  // Mémoriser les anciens prix avant modification (pour l'historique local de Surveillance Prix Bas)
  let previousPriceRows = [];
  if (supabase && patch.price !== undefined) {
    try {
      const companyId = await currentCompanyId();
      if (options.applyToAllStores && p.name) {
        let prevQ = supabase.from('products').select('id, name, store_id, price').eq('name', p.name);
        if (companyId) prevQ = prevQ.eq('company_id', companyId);
        const { data } = await prevQ;
        previousPriceRows = data || [];
      } else {
        const { data } = await supabase.from('products').select('id, name, store_id, price').eq('id', id).maybeSingle();
        if (data) previousPriceRows = [data];
      }
    } catch {
      // ignore
    }
  }

  // 1. PROPAGATION AUTOMATIQUE DE L'IMAGE :
  // L'image d'un article est un attribut catalogue universel. Si une image est ajoutée,
  // modifiée ou supprimée dans un magasin (ex: Mokolo), elle s'applique AUTOMATIQUEMENT
  // à tous les autres magasins de l'entreprise qui possèdent déjà cet article (même nom/référence).
  if (imagePath !== undefined && p.name) {
    try {
      const companyId = await currentCompanyId();
      let imgQuery = supabase.from('products').update({
        image_path: imagePath,
        updated_at: new Date().toISOString()
      }).eq('name', p.name);
      if (companyId) imgQuery = imgQuery.eq('company_id', companyId);
      const { error: imgErr } = await imgQuery;
      if (imgErr) console.warn('Propagation de l\'image aux autres magasins:', imgErr.message);
    } catch (e) {
      console.warn('Erreur propagation automatique image:', e.message);
    }
  }

  // 2. Propagation des prix, coûts et catégories uniquement si "applyToAllStores" est coché
  if (options.applyToAllStores && p.name) {
    const companyId = await currentCompanyId();
    const fieldsToPropagate = {};
    if (patch.price !== undefined) fieldsToPropagate.price = Number(patch.price);
    if (patch.cost !== undefined) fieldsToPropagate.cost = Number(patch.cost);
    if (patch.designation !== undefined) fieldsToPropagate.designation = patch.designation;
    if (patch.category !== undefined) fieldsToPropagate.category = patch.category;
    if (imagePath !== undefined) fieldsToPropagate.image_path = imagePath;
    fieldsToPropagate.updated_at = new Date().toISOString();

    let q = supabase.from('products').update(fieldsToPropagate).eq('name', p.name);
    if (companyId) q = q.eq('company_id', companyId);
    const { error } = await q;
    if (error) console.warn('Propagation aux autres magasins:', error.message);
  }

  const updated = await updateRow('products', id, patch, { drop: ['image', 'minPrice', 'min_price'] });

  if (patch.price !== undefined && previousPriceRows.length > 0) {
    const nextPrice = Number(patch.price);
    recordPriceChangesLocal(
      previousPriceRows
        .filter((row) => Number(row.price || 0) !== nextPrice)
        .map((row) => ({
          productId: row.id,
          productName: row.name || p.name || updated?.name || '',
          storeId: row.store_id,
          oldPrice: Number(row.price || 0),
          newPrice: nextPrice,
        }))
    );
  }

  return {
    ...updated,
    image_path: updated.imagePath || null,
    image: resolveImageUrl(updated.imagePath),
  };
};

/**
 * Synchronise les images existantes entre magasins :
 * Si un article a une photo dans un magasin (ex: Mokolo), cette fonction
 * copie la référence image_path à tous les magasins de l'entreprise pour ce même article.
 */
export const syncProductImagesAcrossStores = async () => {
  const companyId = await currentCompanyId();
  if (!supabase || !companyId) return { count: 0 };

  const { data: withImg, error: err1 } = await supabase
    .from('products')
    .select('name, image_path')
    .eq('company_id', companyId)
    .not('image_path', 'is', null);

  if (err1 || !withImg || withImg.length === 0) return { count: 0 };

  const imgByName = new Map();
  for (const p of withImg) {
    if (p.name && p.image_path && !imgByName.has(p.name)) {
      imgByName.set(p.name, p.image_path);
    }
  }

  let updatedCount = 0;
  for (const [name, path] of imgByName.entries()) {
    const { data: updated, error } = await supabase
      .from('products')
      .update({ image_path: path, updated_at: new Date().toISOString() })
      .eq('company_id', companyId)
      .eq('name', name)
      .is('image_path', null)
      .select('id');

    if (!error && updated) {
      updatedCount += updated.length;
    }
  }

  return { count: updatedCount };
};

export const deleteProduct = (id) => deleteRow('products', id);

/**
 * Mise à jour groupée des prix (prix d'entrée et/ou prix de vente)
 * sur une sélection d'articles ou de catégories et sur un ensemble de magasins.
 */
export const bulkUpdateProductPrices = async ({
  productNames,
  storeIds,
  categories,
  priceUpdates,
}) => {
  if (!supabase) throw new Error('Supabase non initialisé');

  const companyId = await currentCompanyId();
  let query = supabase.from('products').select('*');
  if (companyId) query = query.eq('company_id', companyId);
  if (storeIds && storeIds.length > 0) query = query.in('store_id', storeIds);
  if (productNames && productNames.length > 0) query = query.in('name', productNames);
  if (categories && categories.length > 0 && !categories.includes('Tous') && !categories.includes('Toutes')) {
    query = query.in('category', categories);
  }

  const { data: matchedProducts, error: fetchErr } = await query;
  if (fetchErr) throw new Error(`Erreur récupération produits: ${fetchErr.message}`);
  if (!matchedProducts || matchedProducts.length === 0) return { count: 0, updatedProducts: [] };

  const updatedList = [];
  for (const prod of matchedProducts) {
    let newCost = Number(prod.cost) || 0;
    let newPrice = Number(prod.price) || 0;

    // Mise à jour du prix d'entrée (coût fournisseur)
    if (priceUpdates?.updateCost) {
      if (priceUpdates.costMode === 'fixed') {
        newCost = Math.max(0, Number(priceUpdates.costValue) || 0);
      } else if (priceUpdates.costMode === 'percent') {
        const pct = Number(priceUpdates.costValue) || 0;
        newCost = Math.max(0, Math.round(prod.cost * (1 + pct / 100)));
      } else if (priceUpdates.costMode === 'offset') {
        const offset = Number(priceUpdates.costValue) || 0;
        newCost = Math.max(0, prod.cost + offset);
      }
    }

    // Mise à jour du prix de vente (catalogue / min)
    if (priceUpdates?.updatePrice) {
      if (priceUpdates.priceMode === 'fixed') {
        newPrice = Math.max(0, Number(priceUpdates.priceValue) || 0);
      } else if (priceUpdates.priceMode === 'percent') {
        const pct = Number(priceUpdates.priceValue) || 0;
        newPrice = Math.max(0, Math.round(prod.price * (1 + pct / 100)));
      } else if (priceUpdates.priceMode === 'margin_percent') {
        const marginPct = Number(priceUpdates.priceValue) || 0;
        newPrice = Math.max(0, Math.round(newCost * (1 + marginPct / 100)));
      } else if (priceUpdates.priceMode === 'margin_fixed') {
        const marginFix = Number(priceUpdates.priceValue) || 0;
        newPrice = Math.max(0, newCost + marginFix);
      }
    }

    updatedList.push({
      ...prod,
      _oldPrice: Number(prod.price) || 0,
      cost: newCost,
      price: newPrice,
      updated_at: new Date().toISOString(),
    });
  }

  // Enregistrer les changements de prix dans l'historique local (le trigger SQL le fait côté base si 0028 est appliqué)
  recordPriceChangesLocal(
    updatedList
      .filter((p) => Number(p._oldPrice) !== Number(p.price))
      .map((p) => ({
        productId: p.id,
        productName: p.name,
        storeId: p.store_id,
        oldPrice: Number(p._oldPrice),
        newPrice: Number(p.price),
      }))
  );

  // Mise à jour par lots de 100
  const CHUNK_SIZE = 100;
  for (let i = 0; i < updatedList.length; i += CHUNK_SIZE) {
    const chunk = updatedList.slice(i, i + CHUNK_SIZE).map(p => ({
      id: p.id,
      company_id: p.company_id,
      store_id: p.store_id,
      name: p.name,
      designation: p.designation,
      category: p.category,
      price: p.price,
      cost: p.cost,
      stock: p.stock,
      physical_stock: p.physical_stock,
      min_stock: p.min_stock,
      image_path: p.image_path,
      supplier: p.supplier,
      delivery_note: p.delivery_note,
      is_non_inventory: p.is_non_inventory,
      updated_at: p.updated_at,
    }));

    const { error: upsertErr } = await supabase
      .from('products')
      .upsert(chunk, { onConflict: 'id' });

    if (upsertErr) {
      throw new Error(`Erreur lors de la mise à jour groupée : ${upsertErr.message}`);
    }
  }

  return { count: updatedList.length, updatedProducts: updatedList.map(camelize) };
};

/** Import en lot avec dé-duplication stricte et découpage par paquets */
export const importProducts = async (rows) => {
  const companyId = await currentCompanyId();

  // Dé-duplication stricte par (store_id, name)
  // Évite l'erreur PostgreSQL : "ON CONFLICT DO UPDATE command cannot affect row a second time"
  const map = new Map();
  for (const p of rows) {
    if (!p.name) continue;
    const cleanName = String(p.name).trim();
    if (!cleanName) continue;
    const storeKey = String(p.storeId || p.store_id || '');
    const key = `${storeKey}:::${cleanName.toLowerCase()}`;
    map.set(key, { ...p, name: cleanName });
  }

  const uniqueRows = Array.from(map.values());

  // Téléverser les images (une seule fois par nom pour éviter les doublons entre magasins)
  const imageCache = new Map();
  for (const p of uniqueRows) {
    if (p.image && !imageCache.has(p.name)) {
      try {
        const path = await uploadProductImage(p.image);
        if (path) imageCache.set(p.name, path);
      } catch (err) {
        console.warn('Image import failed for', p.name, err);
      }
    }
  }

  const payload = uniqueRows.map((p) => {
    const s = snakeize(p, ['id', '_id', 'image', 'minPrice', 'min_price']);
    const stockVal = Number(s.stock) || 0;
    const physVal = s.physical_stock !== undefined && s.physical_stock !== null
      ? Number(s.physical_stock) || 0
      : stockVal;
    const resolvedPath = p.imagePath || p.image_path || imageCache.get(p.name) || null;
    return {
      ...s,
      image_path: resolvedPath,
      company_id: companyId,
      stock: stockVal,
      physical_stock: physVal,
    };
  });

  // Découpage en lots de 100 pour respecter les limites de requêtes PostgREST
  const CHUNK_SIZE = 100;
  const results = [];
  for (let i = 0; i < payload.length; i += CHUNK_SIZE) {
    const chunk = payload.slice(i, i + CHUNK_SIZE);
    const { data, error } = await supabase
      .from('products')
      .upsert(chunk, { onConflict: 'store_id,name' })
      .select();
    if (error) throw new Error(error.message);
    if (data) results.push(...data);
  }

  return results.map(row => {
    const c = camelize(row);
    return {
      ...c,
      image_path: c.imagePath || null,
      image: resolveImageUrl(c.imagePath),
    };
  });
};

export const createCategory = (c) =>
  insertRow('categories', typeof c === 'string' ? { name: c } : c);
export const deleteCategory = (id) => deleteRow('categories', id);

/**
 * Renomme une catégorie dans `public.categories` ET sur tous les articles
 * (`public.products`) de l'entreprise dans tous les magasins.
 */
export const renameCategory = async (oldName, newName) => {
  if (!supabase) throw new Error('Supabase non initialisé');
  const oldTrimmed = String(oldName || '').trim();
  const newTrimmed = String(newName || '').trim();
  if (!oldTrimmed || !newTrimmed) throw new Error('Nom de catégorie invalide.');
  if (oldTrimmed === newTrimmed) return { oldName: oldTrimmed, newName: newTrimmed };

  const companyId = await currentCompanyId();
  const nowIso = new Date().toISOString();

  // 1. Mettre à jour tous les produits portant l'ancienne catégorie
  let prodQuery = supabase
    .from('products')
    .update({ category: newTrimmed, updated_at: nowIso })
    .eq('category', oldTrimmed);
  if (companyId) prodQuery = prodQuery.eq('company_id', companyId);
  const { error: prodErr } = await prodQuery;
  if (prodErr) throw new Error(prodErr.message);

  // 2. Synchroniser la table `categories` sans conflit d'unicité `(company_id, name)`
  let checkQuery = supabase.from('categories').select('id').eq('name', newTrimmed);
  if (companyId) checkQuery = checkQuery.eq('company_id', companyId);
  const { data: existingNew } = await checkQuery.maybeSingle();

  if (existingNew?.id) {
    let delOld = supabase.from('categories').delete().eq('name', oldTrimmed);
    if (companyId) delOld = delOld.eq('company_id', companyId);
    await delOld.then(() => { }).catch(() => { });
  } else {
    let updCat = supabase
      .from('categories')
      .update({ name: newTrimmed })
      .eq('name', oldTrimmed);
    if (companyId) updCat = updCat.eq('company_id', companyId);
    const { data: updatedCats } = await updCat.select('id');
    if (!updatedCats || updatedCats.length === 0) {
      await supabase
        .from('categories')
        .insert({ company_id: companyId, name: newTrimmed })
        .then(() => { })
        .catch(() => { });
    }
  }

  return { oldName: oldTrimmed, newName: newTrimmed };
};

/**
 * Supprime une catégorie obsolète de `public.categories` et met à jour les articles
 * qui l'utilisaient vers `reassignTo` (ou sans catégorie `''` par défaut).
 */
export const deleteCategoryByName = async (catName, reassignTo = '') => {
  if (!supabase) throw new Error('Supabase non initialisé');
  const catTrimmed = String(catName || '').trim();
  if (!catTrimmed) throw new Error('Catégorie introuvable.');
  const nextCat = String(reassignTo || '').trim();
  if (nextCat === catTrimmed) {
    throw new Error('La catégorie de remplacement doit être différente de celle supprimée.');
  }

  const companyId = await currentCompanyId();
  const nowIso = new Date().toISOString();

  // 1. Réaffecter ou vider la catégorie sur les produits existants afin qu'elle ne réapparaisse pas au rechargement
  let prodQuery = supabase
    .from('products')
    .update({ category: nextCat, updated_at: nowIso })
    .eq('category', catTrimmed);
  if (companyId) prodQuery = prodQuery.eq('company_id', companyId);
  const { error: prodErr } = await prodQuery;
  if (prodErr) throw new Error(prodErr.message);

  // 2. Supprimer l'entrée dans `categories`
  let delQuery = supabase.from('categories').delete().eq('name', catTrimmed);
  if (companyId) delQuery = delQuery.eq('company_id', companyId);
  const { error: delErr } = await delQuery;
  if (delErr) {
    console.warn('deleteCategoryByName (table categories):', delErr.message);
  }

  return { deleted: catTrimmed, reassignedTo: nextCat };
};

/* ── Magasins ────────────────────────────────────────────────────────────── */

export const createStore = (s) => insertRow('stores', s);
export const updateStore = (id, s) => updateRow('stores', id, s);
export const deleteStore = (id) => deleteRow('stores', id);

/* ── Équipe ──────────────────────────────────────────────────────────────── */

/** Le compte Auth ne bouge pas ici : seul le profil est modifiable sans la clé service. */
export const updateUser = async (id, patch = {}) => {
  if (!supabase) throw new Error('Supabase non initialisé');

  const allowedPatch = {};
  if (patch.name !== undefined) allowedPatch.name = String(patch.name).trim();
  if (patch.role !== undefined) allowedPatch.role = patch.role;
  if (patch.storeId !== undefined) allowedPatch.storeId = patch.storeId || null;
  if (patch.isActive !== undefined) allowedPatch.isActive = Boolean(patch.isActive);

  // 1. Chemin RPC security definer (migration 0019) : fonctionne immédiatement pour CEO et Manager
  try {
    const { data: rpcRow, error: rpcErr } = await supabase.rpc('admin_update_staff_profile', {
      p_profile_id: id,
      p_name: allowedPatch.name ?? null,
      p_role: allowedPatch.role ?? null,
      p_store_id: allowedPatch.storeId ?? null,
      p_clear_store: patch.storeId !== undefined && !patch.storeId,
      p_is_active: allowedPatch.isActive ?? null,
    });
    if (!rpcErr && rpcRow) {
      const c = camelize(rpcRow);
      return { ...c, isActive: c.isActive !== false };
    }
    if (rpcErr && /Seuls le Directeur|n'appartient pas|ne peut pas modifier/i.test(rpcErr.message || '')) {
      throw new Error(rpcErr.message);
    }
  } catch (e) {
    if (/Seuls le Directeur|n'appartient pas|ne peut pas modifier/i.test(e?.message || '')) {
      throw e;
    }
  }

  // 2. Mise à jour directe de `profiles` avec `.maybeSingle()` (évite l'erreur PostgREST PGRST116)
  const { data: directRow, error: directErr } = await supabase
    .from('profiles')
    .update(snakeize(allowedPatch, ['id', '_id', 'companyId']))
    .eq('id', id)
    .select()
    .maybeSingle();

  if (directErr) throw new Error(directErr.message);
  if (directRow) {
    const c = camelize(directRow);
    return { ...c, isActive: c.isActive !== false };
  }

  // 3. Repli via l'Edge Function `manage-member` si déployée avec l'action `update`
  try {
    const { updateMemberProfile } = await import('./memberService');
    const fnRow = await updateMemberProfile(id, allowedPatch);
    if (fnRow) {
      const c = camelize(fnRow);
      return { ...c, isActive: c.isActive !== false };
    }
  } catch {
    // ignore if edge function not yet redeployed with 'update'
  }

  throw new Error(
    "Mise à jour bloquée par les permissions Supabase (RLS). Exécutez le script SQL supabase/migrations/0019_profiles_manager_staff_update.sql dans le SQL Editor de Supabase (ou connectez-vous avec le compte Directeur Général / CEO)."
  );
};

export const toggleUserStatus = async (id) => {
  if (!supabase) throw new Error('Supabase non initialisé');
  const { data: cur, error: fetchErr } = await supabase
    .from('profiles')
    .select('is_active')
    .eq('id', id)
    .maybeSingle();
  if (fetchErr) throw new Error(fetchErr.message);
  if (!cur) throw new Error('Compte introuvable dans Supabase.');
  const nextActive = !(cur.is_active !== false);
  return updateUser(id, { isActive: nextActive });
};

/* ── Clients ─────────────────────────────────────────────────────────────── */

export const createCustomer = (c) => insertRow('customers', c);
export const createCustomerTransaction = (tx) => insertRow('customer_transactions', tx);

export const addCustomerDeposit = async (customerId, amount, method, reference, meta = {}) => {
  if (!supabase) throw new Error('Supabase non initialisé');
  const companyId = await currentCompanyId();
  const tx = {
    company_id: companyId,
    customer_id: customerId,
    store_id: meta.storeId || null,
    cashier: meta.cashier || '',
    type: 'deposit',
    amount: amount,
    method: method || 'Espèces',
    reference: reference || `DEP-${Math.floor(1000 + Math.random() * 9000)}`
  };

  // Update balance
  const { data: customer } = await supabase.from('customers').select('balance').eq('id', customerId).single();
  await supabase.from('customers').update({ balance: (Number(customer?.balance) || 0) + Number(amount) }).eq('id', customerId);

  const { data, error } = await supabase.from('customer_transactions').insert(tx).select().single();
  if (error) throw new Error(error.message);
  return camelize(data);
};

export const refundCustomer = async (customerId, amount, reference, meta = {}) => {
  if (!supabase) throw new Error('Supabase non initialisé');

  // 1. Chemin atomique recommandé (migration 0017) : séquence globale `REM-0001`, `REM-0002`, ...
  //    partagée entre toutes les caisses de l'entreprise.
  try {
    const data = await rpc('create_customer_refund', {
      p_customer_id: customerId,
      p_amount: Number(amount),
      p_store_id: meta.storeId || null,
      p_cashier: meta.cashier || '',
      p_reference: reference || null,
    });
    if (data) return camelize(data);
  } catch (rpcErr) {
    if (/Solde insuffisant|Client introuvable|montant/i.test(rpcErr?.message || '')) {
      throw rpcErr;
    }
  }

  // 2. Repli si la migration 0017 n'a pas encore été exécutée sur Supabase
  const companyId = await currentCompanyId();
  let nextRef = reference;
  if (!nextRef) {
    const { data: existingRefunds } = await supabase
      .from('customer_transactions')
      .select('reference, type')
      .eq('type', 'refund');
    nextRef = getNextSequentialRefundNumber(existingRefunds || []);
  }

  const tx = {
    company_id: companyId,
    customer_id: customerId,
    store_id: meta.storeId || null,
    cashier: meta.cashier || '',
    type: 'refund',
    amount: -Math.abs(Number(amount)), // Negative for refund
    method: 'Espèces',
    reference: nextRef,
  };

  // Update balance
  const { data: customer } = await supabase.from('customers').select('balance').eq('id', customerId).single();
  await supabase.from('customers').update({ balance: Math.max(0, (Number(customer?.balance) || 0) - Number(amount)) }).eq('id', customerId);

  const { data, error } = await supabase.from('customer_transactions').insert(tx).select().single();
  if (error) throw new Error(error.message);
  return camelize(data);
};

export const cancelCustomerDeposit = async (txnId, { cancelledBy = '' } = {}) => {
  if (!supabase) throw new Error('Supabase non initialisé');
  try {
    await rpc('cancel_customer_deposit', {
      p_txn_id: txnId,
      p_cancelled_by: cancelledBy,
    });
    return { id: txnId, status: 'cancelled', cancelledAt: new Date().toISOString(), cancelledBy };
  } catch (rpcErr) {
    // Si l'erreur est une règle métier explicite (ex: solde déjà utilisé), la remonter telle quelle
    if (/solde disponible|introuvable|Seules les factures/i.test(rpcErr.message || '')) {
      throw rpcErr;
    }

    // Repli direct si la migration 0014 n'a pas encore été exécutée sur Supabase
    const { data: txn, error: fetchErr } = await supabase
      .from('customer_transactions')
      .select('*')
      .eq('id', txnId)
      .single();

    if (fetchErr || !txn) throw new Error('Facture de dépôt introuvable');
    if (txn.status === 'cancelled' || /\[ANNUL[ÉE]/i.test(txn.reference || '')) {
      return { id: txnId, status: 'cancelled' };
    }

    const { data: customer } = await supabase
      .from('customers')
      .select('balance')
      .eq('id', txn.customer_id)
      .single();

    const currentBalance = Number(customer?.balance) || 0;
    const depositAmount = Math.abs(Number(txn.amount) || 0);

    if (currentBalance < depositAmount) {
      throw new Error(
        `Impossible d'annuler ce dépôt : une partie du montant a déjà été utilisée par le client (solde disponible : ${currentBalance.toLocaleString('fr-FR')} FCFA).`
      );
    }

    const nowIso = new Date().toISOString();
    // Tenter la mise à jour via colonne `status`
    const { error: statusErr } = await supabase
      .from('customer_transactions')
      .update({
        status: 'cancelled',
        cancelled_at: nowIso,
        cancelled_by: cancelledBy || 'Utilisateur',
      })
      .eq('id', txnId);

    if (statusErr) {
      // Si la colonne `status` n'existe pas encore, marquer la référence sans jamais supprimer la ligne
      const taggedRef = `${txn.reference} [ANNULÉ${cancelledBy ? ` par ${cancelledBy}` : ''}]`;
      const { error: refErr } = await supabase
        .from('customer_transactions')
        .update({ reference: taggedRef })
        .eq('id', txnId);
      if (refErr) throw new Error(refErr.message);
    }

    // Déduire le montant du solde client
    const { error: balErr } = await supabase
      .from('customers')
      .update({
        balance: Math.max(0, currentBalance - depositAmount),
        updated_at: nowIso,
      })
      .eq('id', txn.customer_id);

    if (balErr) throw new Error(balErr.message);

    return { id: txnId, status: 'cancelled', cancelledAt: nowIso, cancelledBy };
  }
};

/* ── Caisse ──────────────────────────────────────────────────────────────── */

export const createExpense = (e) => insertRow('expenses', {
  label: e.label,
  amount: Number(e.amount || 0),
  cashier: e.cashier || 'Inconnu',
  storeId: e.storeId,
  ...(e.date ? { date: e.date } : {}),
});
export const deleteExpense = (id) => deleteRow('expenses', id);
export const createVersement = (v) => insertRow('versements', {
  amount: Number(v.amount || 0),
  cashier: v.cashier || 'Inconnu',
  storeId: v.storeId,
  ...(v.date ? { date: v.date } : {}),
});
export const deleteVersement = (id) => deleteRow('versements', id);
export const createCashReport = (r) => insertRow('cash_reports', {
  storeId: r.storeId,
  cashier: r.cashier || 'Inconnu',
  initialFund: Number(r.initialFund || 0),
  cashSales: Number(r.cashSales || 0),
  totalExpenses: Number(r.totalExpenses || 0),
  totalVersements: Number(r.totalVersements || 0),
  finalBalance: Number(r.finalBalance || 0),
  discrepancy: Number(r.discrepancy || 0),
  notes: r.notes || '',
  invoiceRange: r.invoiceRange || '',
  invoicesList: Array.isArray(r.invoicesList) ? r.invoicesList : [],
  expensesList: Array.isArray(r.expensesList) ? r.expensesList : [],
  ...(r.date ? { date: r.date } : {}),
});
export const updateCashReport = (id, r) => updateRow('cash_reports', id, r);

/* ── Casses et reconditionnement ─────────────────────────────────────────── */

export const createBreakage = async (b) => {
  if (!supabase) throw new Error('Supabase non initialisé');
  const companyId = await currentCompanyId();
  const qty = Math.max(1, parseInt(b.quantity, 10) || 1);
  const storeId = b.storeId || b.store_id;
  const productId = b.productId || b.product_id;

  // 1. Déduire du produit d'origine et créer/incrémenter la variante [Casse] en base
  if (productId) {
    const { data: srcProd } = await supabase
      .from('products')
      .select('*')
      .eq('id', productId)
      .maybeSingle();

    if (srcProd) {
      await supabase
        .from('products')
        .update({
          stock: Math.max(0, Number(srcProd.stock || 0) - qty),
          physical_stock: Math.max(0, Number(srcProd.physical_stock ?? srcProd.stock ?? 0) - qty),
          updated_at: new Date().toISOString(),
        })
        .eq('id', srcProd.id);

      const casseName = `[Casse] ${srcProd.name}`;
      const { data: existingCasse } = await supabase
        .from('products')
        .select('*')
        .eq('store_id', storeId || srcProd.store_id)
        .eq('name', casseName)
        .maybeSingle();

      if (existingCasse) {
        await supabase
          .from('products')
          .update({
            stock: Number(existingCasse.stock || 0) + qty,
            physical_stock: Number(existingCasse.physical_stock ?? existingCasse.stock ?? 0) + qty,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingCasse.id);
      } else {
        await supabase.from('products').insert({
          company_id: companyId,
          store_id: storeId || srcProd.store_id,
          name: casseName,
          designation: `[Casse] ${srcProd.designation || srcProd.name}`,
          category: 'Cartons Cassés',
          price: Number(srcProd.price || 0),
          cost: Number(srcProd.cost || 0),
          stock: qty,
          physical_stock: qty,
          min_stock: 0,
          supplier: srcProd.supplier || '',
          is_non_inventory: false,
        });
      }
    }
  }

  const { data, error } = await supabase
    .from('breakages')
    .insert({
      company_id: companyId,
      store_id: storeId,
      product_id: productId || null,
      product_name: b.productName || '',
      quantity: qty,
      reason: b.reason || 'Manutention',
      date: b.date || new Date().toISOString(),
    })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return {
    ...camelize(data),
    createdBy: b.createdBy || '',
    costValue: b.costValue || 0,
  };
};

export const createRepackaging = async (r) => {
  if (!supabase) throw new Error('Supabase non initialisé');
  const companyId = await currentCompanyId();
  const newProductName = (r.newProductName || r.targetProductName || '').trim();
  const newProductQty = Math.max(1, parseInt(r.newProductQty ?? r.targetQuantity, 10) || 1);
  const defaultPrice = Number(r.defaultPrice || 0);
  const storeId = r.storeId || r.store_id;

  const rawSources = Array.isArray(r.sources) && r.sources.length > 0
    ? r.sources
    : (r.brokenProductId || r.sourceProductId)
      ? [{
        productId: r.brokenProductId || r.sourceProductId,
        name: r.brokenProductName || r.sourceProductName || '',
        quantity: Math.max(1, parseInt(r.brokenQty ?? r.sourceQuantity, 10) || 1),
      }]
      : [];

  let totalCost = 0;
  let totalBrokenQty = 0;
  let resolvedStoreId = storeId || null;
  const deductedSources = [];

  // 1. Déduire chaque article source sélectionné (1 ou plusieurs références groupées)
  for (const src of rawSources) {
    const pid = src.productId || src.id;
    const qty = Math.max(1, parseInt(src.quantity, 10) || 1);
    if (!pid || qty <= 0) continue;

    const { data: srcProd } = await supabase
      .from('products')
      .select('*')
      .eq('id', pid)
      .maybeSingle();

    if (srcProd) {
      if (!resolvedStoreId) resolvedStoreId = srcProd.store_id;
      await supabase
        .from('products')
        .update({
          stock: Math.max(0, Number(srcProd.stock || 0) - qty),
          physical_stock: Math.max(0, Number(srcProd.physical_stock ?? srcProd.stock ?? 0) - qty),
          updated_at: new Date().toISOString(),
        })
        .eq('id', srcProd.id);

      totalCost += Number(srcProd.cost || 0) * qty;
      totalBrokenQty += qty;
      deductedSources.push({
        productId: srcProd.id,
        name: src.name || srcProd.name,
        quantity: qty,
      });
    }
  }

  let newProductId = null;

  // 2. Effectuer une seule entrée groupée dans le stock de "sac de casse carreaux"
  if (deductedSources.length > 0 && resolvedStoreId && newProductName) {
    const unitCost = newProductQty > 0 ? Math.round((totalCost / newProductQty) * 100) / 100 : 0;

    const { data: storeMatches } = await supabase
      .from('products')
      .select('*')
      .eq('store_id', resolvedStoreId)
      .ilike('name', newProductName)
      .limit(1);
    const existingTarget = storeMatches?.[0] || null;

    if (existingTarget) {
      newProductId = existingTarget.id;
      await supabase
        .from('products')
        .update({
          stock: Number(existingTarget.stock || 0) + newProductQty,
          physical_stock: Number(existingTarget.physical_stock ?? existingTarget.stock ?? 0) + newProductQty,
          ...(defaultPrice > 0 ? { price: defaultPrice } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', existingTarget.id);
    } else {
      // Réutiliser l'article "sac de casse carreaux" d'un autre magasin de l'entreprise s'il existe
      const { data: companyMatches } = await supabase
        .from('products')
        .select('*')
        .ilike('name', newProductName)
        .limit(1);
      const templateProd = companyMatches?.[0] || null;

      const { data: createdTarget, error: targetErr } = await supabase
        .from('products')
        .insert({
          company_id: companyId,
          store_id: resolvedStoreId,
          name: templateProd?.name || newProductName,
          designation: templateProd?.designation || templateProd?.name || newProductName,
          category: templateProd?.category || 'Sacs de casses',
          price: defaultPrice > 0 ? defaultPrice : Number(templateProd?.price || 0),
          cost: unitCost > 0 ? unitCost : Number(templateProd?.cost || 0),
          stock: newProductQty,
          physical_stock: newProductQty,
          min_stock: Number(templateProd?.min_stock || 0),
          image_path: templateProd?.image_path || null,
          is_non_inventory: false,
        })
        .select()
        .single();
      if (!targetErr && createdTarget) {
        newProductId = createdTarget.id;
      }
    }
  }

  const brokenName = deductedSources.length === 1
    ? deductedSources[0].name
    : deductedSources.length > 1
      ? deductedSources.map(s => `${s.quantity}× ${s.name}`).join(' + ')
      : (r.brokenProductName || r.sourceProductName || '');
  const finalBrokenQty = totalBrokenQty > 0
    ? totalBrokenQty
    : Math.max(1, parseInt(r.brokenQty ?? r.sourceQuantity, 10) || 1);
  const firstBrokenId = deductedSources[0]?.productId || r.brokenProductId || r.sourceProductId || null;

  const { data, error } = await supabase
    .from('repackagings')
    .insert({
      company_id: companyId,
      store_id: resolvedStoreId || storeId,
      broken_product_id: firstBrokenId,
      broken_product_name: brokenName,
      broken_qty: finalBrokenQty,
      new_product_id: newProductId,
      new_product_name: newProductName,
      new_product_qty: newProductQty,
      date: r.date || new Date().toISOString(),
    })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return {
    ...camelize(data),
    sourceProductName: brokenName,
    sourceQuantity: finalBrokenQty,
    targetProductName: newProductName,
    targetQuantity: newProductQty,
    createdBy: r.createdBy || '',
  };
};

/* ── Paramètres d'entreprise ─────────────────────────────────────────────── */

export const updateCompanySettings = async (patch) => {
  const companyId = await currentCompanyId();
  // `language` est une préférence individuelle depuis 0008 : elle n'a rien à
  // faire dans la fiche entreprise, où elle écraserait le choix de chacun.
  return updateRow('companies', companyId, patch, { drop: ['language', 'slug', 'status'] });
};

/* ═══ Opérations composées ═══════════════════════════════════════════════════
 *
 * Vente, entrée de stock et transfert touchent plusieurs tables et le stock.
 * Enchaînées depuis le navigateur, elles ne sont pas atomiques : une coupure
 * réseau laisse une vente sans lignes, ou un stock décrémenté pour une vente
 * qui n'existe pas. Elles passent donc par les fonctions de la migration 0010,
 * où tout passe ou rien.
 */

const rpc = async (fn, args) => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
};

/** Les lignes imbriquées passent en snake_case comme le reste de la charge. */
const snakeDeep = (v) =>
  Array.isArray(v) ? v.map(snakeDeep)
    : v && typeof v === 'object' && !(v instanceof Date)
      ? Object.fromEntries(Object.entries(v)
        .filter(([, x]) => x !== undefined)
        .map(([k, x]) => [toSnake(k), snakeDeep(x)]))
      : v;

export const createSale = async (sale) => {
  // La fonction SQL lit `payments` : sans cela, la répartition du règlement (espèces / dépôt client)
  // n'était pas conservée et ne pouvait plus être retrouvée dans le bilan de caisse.
  const paymentsList = sale.payments || sale.paymentHistory || [];
  // Pour les lignes en précommande (rupture de stock), envoyer product_id/store_id à null afin que
  // la RPC `create_sale` ne crée aucun stock négatif : le stock sera réservé lors de l'affectation au réappro.
  const preparedItems = (sale.items || []).map((it) =>
    it.isPreorder ? { ...it, productId: null, storeId: null } : it
  );
  const payload = { ...sale, items: preparedItems, payments: paymentsList };
  const id = await rpc('create_sale', { p_sale: snakeDeep(payload) });

  // Marquer explicitement `is_preorder = true` sur les lignes précommandées (si migration 0027 appliquée)
  const preorderNames = (sale.items || []).filter((it) => it.isPreorder).map((it) => it.name).filter(Boolean);
  if (supabase && id && preorderNames.length > 0) {
    await supabase
      .from('sale_items')
      .update({ is_preorder: true })
      .eq('sale_id', id)
      .is('product_id', null)
      .in('name', preorderNames)
      .then(() => {})
      .catch(() => {});
  }

  // Figer `min_price` sur chaque ligne de la vente (si migration 0028 appliquée)
  if (supabase && id && Array.isArray(sale.items) && sale.items.length > 0) {
    for (const it of sale.items) {
      const frozenMin = Number(it.minPrice ?? it.min_price ?? 0);
      if (!(frozenMin > 0)) continue;
      let q = supabase.from('sale_items').update({ min_price: frozenMin }).eq('sale_id', id);
      if (it.productId && !it.isPreorder) {
        q = q.eq('product_id', it.productId);
      } else if (it.name) {
        q = q.eq('name', it.name);
      }
      await q.then(() => {}).catch(() => {});
    }
  }

  // S'assurer que l'utilisation d'un dépôt client met immédiatement à jour `customers.balance`,
  // `customers.total_spent` et `customer_transactions` dans Supabase (pour la synchro temps réel
  // sur TOUS les tableaux de bord), même si la migration 0016 n'a pas encore été exécutée.
  const customerId = sale.customerId || sale.customer_id;
  if (supabase && customerId) {
    try {
      const total = Number(sale.total || 0);
      const depositFromAccount = sale.accountPayment !== undefined && sale.accountPayment !== null
        ? Math.min(Number(sale.accountPayment || 0), total)
        : Math.min(
          paymentsList
            .filter(p => p.method === 'Compte Client')
            .reduce((sum, p) => sum + Number(p.amount || 0), 0) ||
          (sale.paymentMethod === 'Compte Client' ? Number(sale.amountPaid ?? total) : 0),
          total
        );

      const invRef = sale.invoiceNumber || sale.invoice_number || `VENTE-${id}`;
      let alreadyHandledByRpc = false;

      if (depositFromAccount > 0) {
        const { data: existingTx } = await supabase
          .from('customer_transactions')
          .select('id')
          .eq('customer_id', customerId)
          .eq('reference', invRef)
          .eq('type', 'sale')
          .maybeSingle();

        if (existingTx?.id) {
          alreadyHandledByRpc = true;
        } else {
          const companyId = await currentCompanyId();
          await supabase.from('customer_transactions').insert({
            company_id: companyId,
            customer_id: customerId,
            store_id: sale.storeId || sale.store_id || null,
            type: 'sale',
            amount: -Math.abs(depositFromAccount),
            method: 'Compte Client',
            reference: invRef,
            cashier: sale.cashier || '',
            date: sale.date || new Date().toISOString(),
          });
        }
      }

      if (!alreadyHandledByRpc) {
        const { data: curCust } = await supabase
          .from('customers')
          .select('balance, total_spent')
          .eq('id', customerId)
          .single();

        if (curCust) {
          const nextBalance = depositFromAccount > 0
            ? Math.max(0, Number(curCust.balance || 0) - depositFromAccount)
            : Number(curCust.balance || 0);
          const nextTotalSpent = Number(curCust.total_spent || 0) + total;

          await supabase
            .from('customers')
            .update({
              balance: nextBalance,
              total_spent: nextTotalSpent,
              updated_at: new Date().toISOString(),
            })
            .eq('id', customerId);
        }
      }
    } catch (syncErr) {
      console.warn('Synchronisation du dépôt client lors de la vente :', syncErr.message);
    }
  }

  return { ...sale, id };
};

export const cancelSale = async (saleId) => {
  // Lire les infos de la vente avant annulation pour restaurer le dépôt client si applicable
  let preSale = null;
  let prePayments = [];
  if (supabase && saleId) {
    const [{ data: sData }, { data: pData }] = await Promise.all([
      supabase.from('sales').select('id, customer_id, store_id, invoice_number, total, amount_paid, payment_method, status').eq('id', saleId).maybeSingle(),
      supabase.from('sale_payments').select('amount, method').eq('sale_id', saleId),
    ]);
    preSale = sData;
    prePayments = pData || [];
  }

  await rpc('cancel_sale', { p_sale_id: saleId });

  // Si la vente utilisait un dépôt client et que la RPC n'a pas encore retiré la transaction `sale`
  if (supabase && preSale && preSale.status !== 'cancelled' && preSale.customer_id) {
    try {
      const invRef = preSale.invoice_number || '';
      const { data: txRows } = invRef
        ? await supabase
          .from('customer_transactions')
          .select('id, amount')
          .eq('customer_id', preSale.customer_id)
          .eq('reference', invRef)
          .eq('type', 'sale')
        : { data: [] };

      const txDepositUsed = (txRows || []).reduce((sum, r) => sum + Math.abs(Number(r.amount || 0)), 0);
      const pmtDepositUsed = prePayments
        .filter(p => p.method === 'Compte Client')
        .reduce((sum, p) => sum + Number(p.amount || 0), 0);
      const fallbackDeposit = preSale.payment_method === 'Compte Client'
        ? Number(preSale.amount_paid ?? preSale.total ?? 0)
        : 0;
      const depositToRestore = txDepositUsed || pmtDepositUsed || fallbackDeposit;

      // Si txRows existe encore après cancel_sale, la migration 0016 n'est pas encore active : on nettoie et on restaure
      if ((txRows && txRows.length > 0) || (!txDepositUsed && depositToRestore > 0)) {
        if (txRows && txRows.length > 0) {
          await supabase
            .from('customer_transactions')
            .delete()
            .in('id', txRows.map(r => r.id));
        }

        const { data: curCust } = await supabase
          .from('customers')
          .select('balance, total_spent')
          .eq('id', preSale.customer_id)
          .single();

        if (curCust) {
          await supabase
            .from('customers')
            .update({
              balance: Number(curCust.balance || 0) + depositToRestore,
              total_spent: Math.max(0, Number(curCust.total_spent || 0) - Number(preSale.total || 0)),
              updated_at: new Date().toISOString(),
            })
            .eq('id', preSale.customer_id);
        }
      }
    } catch (restoreErr) {
      console.warn('Restauration du solde dépôt après annulation vente :', restoreErr.message);
    }
  }
};

export const recordPayment = async (saleId, { amount, method, cashier, reference }) => {
  await rpc('record_payment', {
    p_sale_id: saleId, p_amount: amount, p_method: method || 'cash',
    p_cashier: cashier || '', p_reference: reference || '',
  });

  // Si un règlement de créance est effectué via le Dépôt Client (`Compte Client`), déduire du solde client
  if (supabase && method === 'Compte Client' && Number(amount) > 0) {
    try {
      const { data: saleRow } = await supabase
        .from('sales')
        .select('customer_id, store_id, invoice_number')
        .eq('id', saleId)
        .maybeSingle();

      if (saleRow?.customer_id) {
        const companyId = await currentCompanyId();
        const refCode = reference || saleRow.invoice_number || `REG-${saleId}`;
        await supabase.from('customer_transactions').insert({
          company_id: companyId,
          customer_id: saleRow.customer_id,
          store_id: saleRow.store_id || null,
          type: 'sale',
          amount: -Math.abs(Number(amount)),
          method: 'Compte Client',
          reference: refCode,
          cashier: cashier || '',
          date: new Date().toISOString(),
        });

        const { data: curCust } = await supabase
          .from('customers')
          .select('balance')
          .eq('id', saleRow.customer_id)
          .single();

        if (curCust) {
          await supabase
            .from('customers')
            .update({
              balance: Math.max(0, Number(curCust.balance || 0) - Number(amount)),
              updated_at: new Date().toISOString(),
            })
            .eq('id', saleRow.customer_id);
        }
      }
    } catch (err) {
      console.warn('Déduction dépôt sur règlement facture :', err.message);
    }
  }
};

/**
 * Réconcilie en arrière-plan `customers.balance` dans Supabase si des ventes antérieures
 * avaient utilisé un dépôt sans mettre à jour le solde en base.
 */
export const reconcileCustomerBalancesInDb = async (updates = []) => {
  if (!supabase || !Array.isArray(updates) || updates.length === 0) return;
  const nowIso = new Date().toISOString();
  for (const u of updates) {
    if (!u.id) continue;
    await supabase
      .from('customers')
      .update({
        balance: Number(u.balance || 0),
        ...(u.totalSpent !== undefined ? { total_spent: Number(u.totalSpent || 0) } : {}),
        updated_at: nowIso,
      })
      .eq('id', u.id);
  }
};

export const createStockEntry = async (entry) => {
  // Sauvegarder les prix actuels du catalogue avant la RPC afin de ne jamais les écraser
  // (même si l'ancienne migration 0015 est encore active sur l'instance Supabase).
  const catalogSnapshot = new Map();
  if (supabase && Array.isArray(entry.items) && entry.items.length > 0) {
    const pids = [...new Set(entry.items.map(i => i.productId || i.product_id).filter(Boolean))];
    if (pids.length > 0) {
      const { data: existingProducts } = await supabase
        .from('products')
        .select('id, cost, price')
        .in('id', pids);
      (existingProducts || []).forEach(p => {
        catalogSnapshot.set(String(p.id), { cost: p.cost, price: p.price });
      });
    }
  }

  const id = await rpc('create_stock_entry', { p_entry: snakeDeep(entry) });

  // Conserver les prix d'entrée sur le bon (stock_entry_items + cache) sans modifier les prix du catalogue
  if (supabase && Array.isArray(entry.items) && entry.items.length > 0) {
    const cache = readEntryMinPriceCache();
    cache[id] = cache[id] || {};

    for (const item of entry.items) {
      const pid = item.productId || item.product_id;
      const minSell = Number(item.minSellingPrice ?? item.min_selling_price ?? 0);

      if (minSell > 0) {
        if (pid) cache[id][pid] = minSell;
        if (item.name) cache[id][item.name] = minSell;
      }

      if (pid) {
        // Restaurer les prix catalogue si l'ancienne RPC les a modifiés
        const prev = catalogSnapshot.get(String(pid));
        if (prev) {
          await supabase
            .from('products')
            .update({ cost: prev.cost, price: prev.price })
            .eq('id', pid)
            .then(() => { })
            .catch(() => { });
        }

        // Sauvegarder min_selling_price uniquement sur la ligne du bon d'entrée
        if (minSell > 0) {
          await supabase
            .from('stock_entry_items')
            .update({ min_selling_price: minSell })
            .eq('stock_entry_id', id)
            .eq('product_id', pid)
            .then(() => { })
            .catch(() => { });
        }
      }
    }

    // Aussi persister created_by / total_cost sur stock_entries si les colonnes existent
    if (entry.createdBy || entry.totalCost) {
      await supabase
        .from('stock_entries')
        .update({
          ...(entry.createdBy ? { created_by: entry.createdBy } : {}),
          ...(entry.totalCost ? { total_cost: Number(entry.totalCost) } : {}),
        })
        .eq('id', id)
        .then(() => { })
        .catch(() => { });
    }

    try {
      localStorage.setItem(ENTRY_MIN_PRICE_CACHE_KEY, JSON.stringify(cache));
    } catch {
      // ignore quota
    }
  }

  return { ...entry, id };
};

export const cancelStockEntry = async (entryId, { cancelledBy } = {}) => {
  try {
    await rpc('cancel_stock_entry', {
      p_entry_id: entryId,
      p_cancelled_by: cancelledBy || '',
    });
    return { id: entryId, status: 'cancelled' };
  } catch (err) {
    console.warn('Fallback cancelStockEntry via direct update:', err.message);
    // Repli direct si la RPC n'a pas encore été migrée sur l'instance Supabase
    if (supabase) {
      const { error: updateErr } = await supabase
        .from('stock_entries')
        .update({
          status: 'cancelled',
          cancelled_at: new Date().toISOString(),
          cancelled_by: cancelledBy || '',
        })
        .eq('id', entryId);

      if (updateErr) {
        throw new Error(
          `Impossible d'enregistrer l'annulation en base (${updateErr.message}). Vérifiez que la migration 0013_cancel_stock_entry.sql est bien appliquée sur Supabase.`
        );
      }

      // Déduire les quantités des articles dans Supabase si la RPC n'a pas tourné
      try {
        const { data: items } = await supabase
          .from('stock_entry_items')
          .select('product_id, quantity')
          .eq('stock_entry_id', entryId);

        if (items && items.length > 0) {
          for (const it of items) {
            if (it.product_id) {
              const { data: prod } = await supabase
                .from('products')
                .select('stock, physical_stock')
                .eq('id', it.product_id)
                .maybeSingle();

              if (prod) {
                const qty = Number(it.quantity) || 0;
                await supabase
                  .from('products')
                  .update({
                    stock: Math.max(0, (Number(prod.stock) || 0) - qty),
                    physical_stock: Math.max(0, (Number(prod.physical_stock ?? prod.stock) || 0) - qty),
                    updated_at: new Date().toISOString(),
                  })
                  .eq('id', it.product_id);
              }
            }
          }
        }
      } catch (deductErr) {
        console.warn('Fallback stock deduction error:', deductErr.message);
      }
    }
    return { id: entryId, status: 'cancelled' };
  }
};

export const createTransfer = async (transfer) => {
  // Garantir une référence unique (TRF-0001, ...) même si deux postes envoient en parallèle
  let ref = transfer.reference;
  if (supabase) {
    const { data: existingRefs } = await supabase
      .from('transfers')
      .select('reference');
    const usedNums = new Set();
    let maxNum = 0;
    (existingRefs || []).forEach((r) => {
      const m = String(r.reference || '').trim().match(/^TRF-(\d+)$/i);
      if (m) {
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n)) {
          usedNums.add(n);
          if (n > maxNum) maxNum = n;
        }
      }
    });
    const mCur = String(ref || '').trim().match(/^TRF-(\d+)$/i);
    if (!ref || (mCur && usedNums.has(parseInt(mCur[1], 10)))) {
      ref = `TRF-${String(maxNum + 1).padStart(4, '0')}`;
    }
  }

  const payload = { ...transfer, reference: ref };
  const id = await rpc('create_transfer', { p_transfer: snakeDeep(payload) });

  // Si la migration 0018 est déjà en place, unit_price/unit_cost sont enregistrés par la RPC ;
  // sinon cet update silencieux ne bloque pas l'opération.
  if (supabase && id && Array.isArray(transfer.items)) {
    for (const it of transfer.items) {
      if (it.unitPrice || it.unitCost) {
        await supabase
          .from('transfer_items')
          .update({
            unit_price: Number(it.unitPrice || 0),
            unit_cost: Number(it.unitCost || 0),
          })
          .eq('transfer_id', id)
          .eq('name', it.name)
          .then(() => { })
          .catch(() => { });
      }
    }
  }

  return { ...payload, id };
};

export const receiveTransfer = (transferId, receivedBy) =>
  rpc('receive_transfer', { p_transfer_id: transferId, p_received_by: receivedBy || '' });

/**
 * Sortie de stock physique par le magasinier.
 * deliveries = [{ productId, qtyNow }]
 *
 * Pour chaque article :
 *   1. Déduit qtyNow du physical_stock (le stock théorique a déjà été touché
 *      lors de la création de la vente — la sortie physique ne touche que
 *      physical_stock).
 *   2. Marque l'article comme livré (is_delivered = true) dans sale_items et
 *      enregistre la quantité livrée.
 *   3. Met à jour le delivery_status de la vente.
 */
export const deliverPartial = async (saleId, storeId, deliveries) => {
  if (!supabase) throw new Error('Supabase non initialisé');

  // Récupérer les lignes actuelles de la vente (avec store_id pour distinguer les magasins)
  const { data: currentSaleItems, error: fetchErr } = await supabase
    .from('sale_items')
    .select('id, product_id, store_id, quantity, quantity_delivered, is_delivered')
    .eq('sale_id', saleId);

  if (fetchErr) {
    throw new Error(`Erreur lecture articles de vente : ${fetchErr.message}`);
  }

  const saleItemsList = currentSaleItems || [];

  const findMatchingItem = (d) => {
    // 1. Correspondance exacte par ID de ligne de vente
    if (d.itemId) {
      const byId = saleItemsList.find((it) => String(it.id) === String(d.itemId));
      if (byId) return byId;
    }
    // 2. Correspondance par product_id ET store_id (évite toute collision multi-magasin)
    if (storeId) {
      const byProdAndStore = saleItemsList.find(
        (it) =>
          (String(it.product_id) === String(d.productId) || String(it.id) === String(d.productId)) &&
          (!it.store_id || String(it.store_id) === String(storeId))
      );
      if (byProdAndStore) return byProdAndStore;
    }
    // 3. Repli par product_id ou id
    return saleItemsList.find(
      (it) => String(it.product_id) === String(d.productId) || String(it.id) === String(d.productId)
    );
  };

  // 1. Déduire le stock physique pour chaque produit livré
  for (const delivery of deliveries) {
    const { productId, qtyNow } = delivery;
    if ((!productId && !delivery.itemId) || qtyNow <= 0) continue;

    const matchingItem = findMatchingItem(delivery);
    const actualProductId = matchingItem ? matchingItem.product_id : productId;

    if (actualProductId) {
      const { error } = await supabase.rpc('deliver_partial_stock', {
        p_product_id: actualProductId,
        p_qty: qtyNow,
      });
      // Si la RPC n'existe pas encore ou retourne une erreur, fallback direct
      if (error) {
        const { data: prod } = await supabase.from('products').select('physical_stock').eq('id', actualProductId).single();
        if (prod) {
          await supabase.from('products')
            .update({ physical_stock: Math.max(0, (prod.physical_stock || 0) - qtyNow), updated_at: new Date().toISOString() })
            .eq('id', actualProductId);
        }
      }
    }
  }

  // 2. Marquer les articles comme partiellement ou totalement livrés
  for (const delivery of deliveries) {
    const { productId, qtyNow } = delivery;
    if ((!productId && !delivery.itemId) || qtyNow <= 0) continue;

    const matchingItem = findMatchingItem(delivery);

    if (matchingItem) {
      const alreadyDelivered = matchingItem.quantity_delivered || 0;
      const newDelivered = Math.min(matchingItem.quantity, alreadyDelivered + qtyNow);
      const isNowDelivered = newDelivered >= matchingItem.quantity;

      const { error: itemErr } = await supabase
        .from('sale_items')
        .update({ is_delivered: isNowDelivered, quantity_delivered: newDelivered })
        .eq('id', matchingItem.id);

      if (itemErr) {
        console.error('Erreur mise à jour sale_item:', itemErr);
        throw new Error(`Erreur mise à jour article livré : ${itemErr.message}`);
      } else {
        matchingItem.quantity_delivered = newDelivered;
        matchingItem.is_delivered = isNowDelivered;
      }
    }
  }

  // 3. Déterminer le nouveau statut de livraison global de la vente
  const { data: allItems } = await supabase
    .from('sale_items')
    .select('is_delivered, quantity_delivered, quantity')
    .eq('sale_id', saleId);

  const itemsList = (allItems && allItems.length > 0) ? allItems : saleItemsList;
  const allDelivered = itemsList.length > 0 && itemsList.every(i => i.is_delivered || (i.quantity_delivered || 0) >= i.quantity);
  const anyDelivered = itemsList.some(i => (i.quantity_delivered || 0) > 0 || i.is_delivered);
  const newStatus = allDelivered ? 'delivered' : anyDelivered ? 'partially_delivered' : 'pending';
  const now = new Date().toISOString();

  // Ne pas tenter d'écrire 'delivery_date' car la colonne n'existe pas dans la table sales
  const { error: saleErr } = await supabase
    .from('sales')
    .update({ delivery_status: newStatus, updated_at: now })
    .eq('id', saleId);

  if (saleErr) {
    console.error('Erreur mise à jour sales.delivery_status:', saleErr);
    throw new Error(`Erreur mise à jour statut vente : ${saleErr.message}`);
  }

  return { saleId, storeId, deliveries, deliveryStatus: newStatus };
};

/**
 * Déplacement interne (rapatriement) d'articles non livrés depuis leur magasin de stock
 * vers la boutique de facturation (ou boutique de retrait), SANS marquer la facture « Livrée ».
 *
 * Effets comptables et physiques :
 *  1. Magasin source : `physical_stock` diminue de `qty` (le `stock` théorique a déjà été déduit à la vente).
 *  2. Boutique destination : `physical_stock` augmente de `qty`, SANS toucher au `stock` théorique vendable
 *     (le colis est physiquement au sol en boutique pour l'inventaire, mais réservé au client).
 *  3. `sale_items` : la ligne (ou la fraction rapatriée) pointe désormais sur la boutique destination
 *     avec les métadonnées `origin_store_id`, `repatriated_at`, `repatriated_by`, `repatriated_qty`.
 *  4. Trace un transfert interne complété `RAP-<FACTURE>-<CODE>` dans `transfers` + `transfer_items`.
 */
export const repatriateSaleItems = async (saleId, { destStoreId, performedBy = '', items = [] } = {}) => {
  if (!supabase) throw new Error('Supabase non initialisé');
  if (!saleId || !destStoreId) throw new Error('Facture ou boutique de destination manquante.');
  if (!Array.isArray(items) || items.length === 0) throw new Error('Aucun article à déplacer.');

  const companyId = await currentCompanyId();
  const nowIso = new Date().toISOString();

  const [{ data: saleRow }, { data: currentSaleItems, error: fetchErr }] = await Promise.all([
    supabase.from('sales').select('id, invoice_number, store_id').eq('id', saleId).maybeSingle(),
    supabase.from('sale_items').select('*').eq('sale_id', saleId),
  ]);
  if (fetchErr) throw new Error(`Erreur lecture articles : ${fetchErr.message}`);

  const saleItemsList = currentSaleItems || [];
  const invoiceNum = saleRow?.invoice_number || String(saleId).slice(0, 8);
  const byFromStore = new Map();

  for (const req of items) {
    const reqQty = Number(req.qtyNow) || 0;
    if (reqQty <= 0) continue;

    const matchingItem = saleItemsList.find((it) =>
      (req.itemId && String(it.id) === String(req.itemId)) ||
      (!req.itemId && String(it.product_id) === String(req.productId) && (!req.fromStoreId || String(it.store_id) === String(req.fromStoreId)))
    );
    if (!matchingItem) continue;

    const fromStoreId = matchingItem.store_id || req.fromStoreId;
    if (!fromStoreId || String(fromStoreId) === String(destStoreId)) continue;

    const ordered = Number(matchingItem.quantity || 0);
    const alreadyDelivered = matchingItem.is_delivered
      ? ordered
      : Number(matchingItem.quantity_delivered || 0);
    const undeliveredAtOrigin = Math.max(0, ordered - alreadyDelivered);
    const qty = Math.min(reqQty, ordered);
    if (qty <= 0) continue;

    // Seule la part non encore marquée sortie au magasin d'origine doit être déduite du physical_stock source
    // (si le magasinier source avait déjà cliqué « Livré », son physical_stock a déjà été débité).
    const deductFromOriginPhys = Math.min(qty, undeliveredAtOrigin);

    // 1. Lire le produit source et déduire son physical_stock uniquement si nécessaire
    let srcProd = null;
    if (matchingItem.product_id) {
      const { data: sp } = await supabase
        .from('products')
        .select('*')
        .eq('id', matchingItem.product_id)
        .maybeSingle();
      srcProd = sp;
    }
    if (srcProd && !srcProd.is_non_inventory && deductFromOriginPhys > 0) {
      const curPhys = Number(srcProd.physical_stock ?? srcProd.stock ?? 0);
      await supabase
        .from('products')
        .update({
          physical_stock: Math.max(0, curPhys - deductFromOriginPhys),
          updated_at: nowIso,
        })
        .eq('id', srcProd.id);
    }

    // 2. Trouver (ou créer) le produit correspondant dans la boutique de destination et augmenter uniquement son physical_stock
    const itemName = matchingItem.name || srcProd?.name || 'Article';
    const { data: destCandidates } = await supabase
      .from('products')
      .select('*')
      .eq('store_id', destStoreId)
      .ilike('name', itemName);

    let destProd = (destCandidates || []).find(
      (p) => String(p.name || '').trim().toLowerCase() === String(itemName).trim().toLowerCase()
    ) || (destCandidates || [])[0] || null;

    if (destProd) {
      if (!destProd.is_non_inventory) {
        const destPhys = Number(destProd.physical_stock ?? destProd.stock ?? 0);
        await supabase
          .from('products')
          .update({
            physical_stock: destPhys + qty,
            updated_at: nowIso,
          })
          .eq('id', destProd.id);
      }
    } else {
      const { data: createdProd, error: createErr } = await supabase
        .from('products')
        .insert({
          company_id: companyId,
          store_id: destStoreId,
          name: itemName,
          category: srcProd?.category || 'Divers',
          price: Number(srcProd?.price ?? matchingItem.price ?? 0),
          cost: Number(srcProd?.cost ?? 0),
          stock: 0,
          physical_stock: srcProd?.is_non_inventory ? 0 : qty,
          min_stock: Number(srcProd?.min_stock ?? 5),
          image_path: srcProd?.image_path || null,
          is_non_inventory: Boolean(srcProd?.is_non_inventory),
        })
        .select('*')
        .single();
      if (!createErr && createdProd) destProd = createdProd;
    }

    const destProductId = destProd?.id || matchingItem.product_id;

    // 3. Mettre à jour sale_items (déplacement complet de la ligne ou scission si partiel)
    const metaCols = {
      origin_store_id: fromStoreId,
      repatriated_at: nowIso,
      repatriated_by: performedBy || '',
      repatriated_qty: qty,
    };

    if (qty >= ordered) {
      const { error: upFullErr } = await supabase
        .from('sale_items')
        .update({
          store_id: destStoreId,
          product_id: destProductId,
          is_delivered: false,
          quantity_delivered: 0,
          ...metaCols,
        })
        .eq('id', matchingItem.id);

      // Repli si la migration 0026 n'a pas encore été exécutée sur Supabase
      if (upFullErr) {
        await supabase
          .from('sale_items')
          .update({
            store_id: destStoreId,
            product_id: destProductId,
            is_delivered: false,
            quantity_delivered: 0,
          })
          .eq('id', matchingItem.id);
      }
    } else {
      const newSrcQty = Math.max(1, ordered - qty);
      const convertedFromDelivered = Math.max(0, qty - undeliveredAtOrigin);
      const newSrcDelivered = Math.max(0, alreadyDelivered - convertedFromDelivered);
      const srcNowDone = newSrcDelivered >= newSrcQty && newSrcQty > 0;
      await supabase
        .from('sale_items')
        .update({
          quantity: newSrcQty,
          quantity_delivered: newSrcDelivered,
          is_delivered: srcNowDone,
        })
        .eq('id', matchingItem.id);

      const baseNewLine = {
        sale_id: saleId,
        product_id: destProductId,
        store_id: destStoreId,
        name: itemName,
        price: Number(matchingItem.price || 0),
        quantity: qty,
        is_delivered: false,
        quantity_delivered: 0,
      };
      const { error: insErr } = await supabase
        .from('sale_items')
        .insert({ ...baseNewLine, ...metaCols });
      if (insErr) {
        await supabase.from('sale_items').insert(baseNewLine);
      }
    }

    // 4. Regrouper par magasin source pour enregistrer un bon de mouvement interne RAP-...
    const fKey = String(fromStoreId);
    if (!byFromStore.has(fKey)) byFromStore.set(fKey, []);
    byFromStore.get(fKey).push({
      product_id: srcProd?.id || matchingItem.product_id || null,
      name: itemName,
      quantity: qty,
      unit_cost: Number(srcProd?.cost || 0),
      unit_price: Number(matchingItem.price || srcProd?.price || 0),
    });
  }

  // Enregistrer le(s) bon(s) de déplacement interne RAP-<FACTURE>-<CODE>
  for (const [fromStoreId, trLines] of byFromStore.entries()) {
    const shortCode = Math.random().toString(36).slice(2, 6).toUpperCase();
    const ref = `RAP-${invoiceNum}-${shortCode}`;
    const { data: trRow } = await supabase
      .from('transfers')
      .insert({
        company_id: companyId,
        reference: ref,
        from_store_id: fromStoreId,
        to_store_id: destStoreId,
        status: 'completed',
        created_by: performedBy || 'Système',
        received_by: performedBy || 'Système',
        date: nowIso,
        received_at: nowIso,
      })
      .select('id')
      .maybeSingle();

    if (trRow?.id) {
      const linesWithCost = trLines.map((l) => ({
        transfer_id: trRow.id,
        product_id: l.product_id,
        name: l.name,
        quantity: l.quantity,
        unit_cost: l.unit_cost,
        unit_price: l.unit_price,
      }));
      const { error: tiErr } = await supabase.from('transfer_items').insert(linesWithCost);
      if (tiErr) {
        await supabase.from('transfer_items').insert(
          trLines.map((l) => ({
            transfer_id: trRow.id,
            product_id: l.product_id,
            name: l.name,
            quantity: l.quantity,
          }))
        );
      }
    }
  }

  // 5. Recalculer le statut de livraison global de la facture (remet en attente / partiel si un article marqué livré au départ a été converti en déplacement interne)
  const { data: refreshedItems } = await supabase
    .from('sale_items')
    .select('is_delivered, quantity_delivered, quantity')
    .eq('sale_id', saleId);

  if (refreshedItems && refreshedItems.length > 0) {
    const allDel = refreshedItems.every((i) => i.is_delivered || (Number(i.quantity_delivered) || 0) >= Number(i.quantity || 0));
    const anyDel = refreshedItems.some((i) => i.is_delivered || (Number(i.quantity_delivered) || 0) > 0);
    const nextDeliveryStatus = allDel ? 'delivered' : anyDel ? 'partially_delivered' : 'pending';
    await supabase
      .from('sales')
      .update({ delivery_status: nextDeliveryStatus, updated_at: nowIso })
      .eq('id', saleId);
  }

  return { saleId, destStoreId, repatriatedAt: nowIso };
};

/**
 * Affecte une ligne de précommande (en attente de réapprovisionnement) au magasin
 * qui vient de recevoir la marchandise :
 *  1. Déduit la quantité du Stock Théorique (`stock`) du produit dans ce magasin (réservation client),
 *     sans toucher au Stock Physique (`physical_stock`) qui descendra à la remise réelle au client.
 *  2. Rattache `sale_items.store_id` et `sale_items.product_id` à ce magasin (`is_preorder = false`).
 */
export const assignPreorderToStore = async (saleId, itemId, { storeId, productId } = {}) => {
  if (!supabase) throw new Error('Supabase non initialisé');
  if (!saleId || !itemId || !storeId || !productId) {
    throw new Error('Paramètres manquants pour affecter la précommande au stock.');
  }

  const [{ data: line, error: lineErr }, { data: prod, error: prodErr }] = await Promise.all([
    supabase.from('sale_items').select('*').eq('id', itemId).maybeSingle(),
    supabase.from('products').select('id, name, stock, physical_stock, is_non_inventory').eq('id', productId).maybeSingle(),
  ]);
  if (lineErr || !line) throw new Error('Ligne de précommande introuvable.');
  if (prodErr || !prod) throw new Error('Article cible introuvable dans ce magasin.');

  const ordered = Number(line.quantity || 0);
  const delivered = line.is_delivered ? ordered : Number(line.quantity_delivered || 0);
  const remaining = Math.max(0, ordered - delivered);
  if (remaining <= 0) throw new Error('Cette ligne est déjà entièrement livrée.');

  const availStock = Number(prod.stock || 0);
  if (!prod.is_non_inventory && availStock < remaining) {
    throw new Error(
      `Stock théorique insuffisant dans ce magasin (${availStock} disponible pour ${remaining} commandé(s)).`
    );
  }

  const nowIso = new Date().toISOString();

  // 1. Réserver sur le Stock Théorique du magasin (laisser physical_stock intact)
  if (!prod.is_non_inventory) {
    const { error: upProdErr } = await supabase
      .from('products')
      .update({
        stock: Math.max(0, availStock - remaining),
        updated_at: nowIso,
      })
      .eq('id', prod.id);
    if (upProdErr) throw new Error(`Erreur réservation stock : ${upProdErr.message}`);
  }

  // 2. Rattacher la ligne de facture au magasin et au produit
  const { error: upLineErr } = await supabase
    .from('sale_items')
    .update({
      store_id: storeId,
      product_id: prod.id,
      is_preorder: false,
    })
    .eq('id', itemId);

  if (upLineErr) {
    const { error: fallbackErr } = await supabase
      .from('sale_items')
      .update({
        store_id: storeId,
        product_id: prod.id,
      })
      .eq('id', itemId);
    if (fallbackErr) throw new Error(`Erreur mise à jour ligne : ${fallbackErr.message}`);
  }

  return { saleId, itemId, storeId, productId: prod.id, reservedQty: remaining };
};

/**
 * Enregistre un retour ou un échange de marchandise :
 *  1. Réintègre les quantités retournées dans `products` (`stock` et `physical_stock`).
 *  2. Trace l'écriture de retour (`type = 'return'`) dans `sales` + `sale_items`.
 *  3. Selon `options.mode` :
 *     - `'exchange_credit'` (par défaut — Échange d'articles) : crée/retrouve le client et crédite
 *       un Avoir (`method = 'Avoir Échange'`, `reference = AVOIR-...`) sur son compte dépôt pour
 *       permettre de facturer les nouveaux articles sans fausser les espèces en caisse.
 *     - `'cash_refund'` (Retour contre remboursement espèces) : génère en plus une sortie de caisse
 *       séquentielle `REM-XXXX` via `refundCustomer`.
 */
export const processReturn = async (originalSale, itemsToReturn = [], options = {}) => {
  if (!supabase) throw new Error('Supabase non initialisé');
  if (!Array.isArray(itemsToReturn) || itemsToReturn.length === 0) {
    throw new Error('Aucun article à retourner.');
  }

  const companyId = await currentCompanyId();
  const mode = options.mode || 'exchange_credit';
  const cashier = options.cashier || originalSale?.cashier || 'Inconnu';
  const storeId = options.storeId || originalSale?.storeId;
  const computedLinesTotal = Math.round(
    itemsToReturn.reduce(
      (sum, it) => sum + Number(it.returnUnitPrice ?? it.price ?? 0) * Math.abs(Number(it.quantity || 0)),
      0
    ) * 100
  ) / 100;
  const returnTotal = (options.overrideTotal !== undefined && options.overrideTotal !== null && Number.isFinite(Number(options.overrideTotal)))
    ? Math.max(0, Math.round(Number(options.overrideTotal) * 100) / 100)
    : computedLinesTotal;

  const suffix = String(Date.now()).slice(-4);
  const returnRef = `RET-${originalSale?.invoiceNumber || 'FACT'}-${suffix}`;
  const nowIso = new Date().toISOString();

  // 1. Lire l'état réel des lignes de la facture d'origine et des retours précédents
  let origItemsDb = [];
  if (originalSale?.id) {
    const { data: sItems } = await supabase
      .from('sale_items')
      .select('id, product_id, store_id, name, quantity, quantity_delivered, is_delivered')
      .eq('sale_id', originalSale.id);
    origItemsDb = sItems || [];
  }

  const prevReturnedByPid = new Map();
  if (originalSale?.invoiceNumber) {
    const { data: prevRets } = await supabase
      .from('sales')
      .select('id, status, sale_items(product_id, store_id, name, quantity)')
      .eq('type', 'return')
      .eq('original_invoice_number', originalSale.invoiceNumber)
      .neq('status', 'cancelled');

    for (const r of prevRets || []) {
      for (const ri of r.sale_items || []) {
        const q = Math.abs(Number(ri.quantity || 0));
        if (ri.product_id) {
          const k = String(ri.product_id);
          prevReturnedByPid.set(k, (prevReturnedByPid.get(k) || 0) + q);
        }
      }
    }
  }

  // Groupes de transferts automatiques déjà réceptionnés : clé = `${originStoreId}:::${returnStoreId}`
  const autoTransferGroups = new Map();

  // Réintégrer les stocks en magasin pour chaque article retourné :
  // - Partie non encore livrée (`fromUndelivered`) -> +stock théorique uniquement dans le magasin d'origine (`+0` sur physical_stock)
  // - Partie déjà livrée et ramenée physiquement (`fromDelivered`) :
  //     • même magasin -> +stock théorique ET +physical_stock dans le magasin d'origine
  //     • autre magasin choisi (`returnStoreId !== originStoreId`) -> +stock théorique ET +physical_stock dans `returnStoreId`
  //       + génération automatique d'un Bon de Transfert déjà réceptionné (`TRF-...`) de `originStoreId` vers `returnStoreId` au prix d'achat
  for (const item of itemsToReturn) {
    const pid = item.productId || item.product_id;
    const qty = Math.abs(Number(item.quantity || 0));
    if (!pid || qty <= 0) continue;

    const { data: prod } = await supabase
      .from('products')
      .select('*')
      .eq('id', pid)
      .maybeSingle();

    if (prod && !prod.is_non_inventory) {
      const dbLine = origItemsDb.find(li => String(li.product_id) === String(pid));
      const origOrdered = dbLine
        ? Math.abs(Number(dbLine.quantity || 0))
        : Math.abs(Number(item.origQuantity ?? item.quantity ?? qty));
      const origDelivered = dbLine
        ? (dbLine.is_delivered ? origOrdered : Math.max(0, Number(dbLine.quantity_delivered || 0)))
        : (item.isDelivered ? origOrdered : Math.max(0, Number(item.quantityDelivered || 0)));
      const alreadyReturnedBefore = prevReturnedByPid.get(String(pid)) || Number(item.alreadyReturned || 0);

      const undeliveredRemaining = Math.max(0, origOrdered - origDelivered - alreadyReturnedBefore);
      const fromUndelivered = Math.min(qty, undeliveredRemaining);
      const fromDelivered = Math.max(0, qty - fromUndelivered);

      const originStoreId = dbLine?.store_id || prod.store_id || item.originStoreId || item.storeId || originalSale?.storeId;
      const chosenReturnStoreId = item.returnStoreId || originStoreId;
      const isCrossStore = fromDelivered > 0 && originStoreId && chosenReturnStoreId && String(chosenReturnStoreId) !== String(originStoreId);

      if (!isCrossStore) {
        // Retour dans le magasin d'origine (ou annulation de non-livré)
        await supabase
          .from('products')
          .update({
            stock: Number(prod.stock || 0) + qty,
            physical_stock: Number(prod.physical_stock ?? prod.stock ?? 0) + fromDelivered,
            updated_at: nowIso,
          })
          .eq('id', prod.id);
      } else {
        // 1) S'il y avait aussi une partie non livrée sur cette ligne, réintégrer uniquement son stock théorique au magasin d'origine
        if (fromUndelivered > 0) {
          await supabase
            .from('products')
            .update({
              stock: Number(prod.stock || 0) + fromUndelivered,
              updated_at: nowIso,
            })
            .eq('id', prod.id);
        }

        // 2) Ajouter la partie ramenée physiquement (`fromDelivered`) dans le magasin de retour choisi (`chosenReturnStoreId`)
        const { data: destMatches } = await supabase
          .from('products')
          .select('*')
          .eq('store_id', chosenReturnStoreId)
          .ilike('name', prod.name)
          .limit(1);
        const destProd = destMatches?.[0] || null;

        if (destProd) {
          await supabase
            .from('products')
            .update({
              stock: Number(destProd.stock || 0) + fromDelivered,
              physical_stock: Number(destProd.physical_stock ?? destProd.stock ?? 0) + fromDelivered,
              updated_at: nowIso,
            })
            .eq('id', destProd.id);
        } else {
          await supabase
            .from('products')
            .insert({
              company_id: companyId,
              store_id: chosenReturnStoreId,
              name: prod.name,
              designation: prod.designation || prod.name,
              category: prod.category || '',
              price: Number(prod.price || 0),
              cost: Number(prod.cost || 0),
              stock: fromDelivered,
              physical_stock: fromDelivered,
              min_stock: Number(prod.min_stock || 0),
              image_path: prod.image_path || null,
              supplier: prod.supplier || '',
              is_non_inventory: false,
            });
        }

        // 3) Préparer le Bon de Transfert automatique déjà réceptionné (`originStoreId -> chosenReturnStoreId`) au prix d'achat
        const pairKey = `${originStoreId}:::${chosenReturnStoreId}`;
        if (!autoTransferGroups.has(pairKey)) {
          autoTransferGroups.set(pairKey, {
            fromStoreId: originStoreId,
            toStoreId: chosenReturnStoreId,
            items: [],
          });
        }
        autoTransferGroups.get(pairKey).items.push({
          productId: prod.id,
          name: prod.name,
          quantity: fromDelivered,
          unitCost: Number(prod.cost || 0),
          unitPrice: Number(prod.price || 0),
        });
      }
    }
  }

  // Générer les Bons de Transfert automatiques déjà réceptionnés (`TRF-XXXX`) pour chaque paire de magasins
  const createdAutoTransfers = [];
  if (autoTransferGroups.size > 0) {
    let maxTrfNum = 0;
    const { data: existingTrfs } = await supabase.from('transfers').select('reference');
    (existingTrfs || []).forEach(row => {
      const m = String(row.reference || '').trim().match(/^TRF-(\d+)$/i);
      if (m) {
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxTrfNum) maxTrfNum = n;
      }
    });

    for (const grp of autoTransferGroups.values()) {
      maxTrfNum += 1;
      const trfRef = `TRF-${String(maxTrfNum).padStart(4, '0')}`;
      const trfNotes = `[Retour Client] Retour ${returnRef} sur facture #${originalSale?.invoiceNumber || ''}`;

      const { data: savedTrf, error: trfErr } = await supabase
        .from('transfers')
        .insert({
          company_id: companyId,
          reference: trfRef,
          from_store_id: grp.fromStoreId,
          to_store_id: grp.toStoreId,
          status: 'completed',
          initiated_by: cashier,
          received_by: cashier,
          received_date: nowIso,
          notes: trfNotes,
          date: nowIso,
        })
        .select()
        .single();

      if (!trfErr && savedTrf?.id) {
        const richItems = grp.items.map(ti => ({
          transfer_id: savedTrf.id,
          product_id: ti.productId,
          name: ti.name,
          quantity: ti.quantity,
          unit_cost: ti.unitCost,
          unit_price: ti.unitPrice,
        }));

        const { error: richErr } = await supabase.from('transfer_items').insert(richItems);
        if (richErr) {
          // Repli si les colonnes unit_cost / unit_price (migration 0018) n'existent pas encore en base
          await supabase.from('transfer_items').insert(
            grp.items.map(ti => ({
              transfer_id: savedTrf.id,
              product_id: ti.productId,
              name: ti.name,
              quantity: ti.quantity,
            }))
          );
        }
        createdAutoTransfers.push({ ...camelize(savedTrf), items: grp.items });
      }
    }
  }

  // 2. Créer l'écriture de retour dans `sales` (numéro unique `RET-...`)
  const { data: retSale, error: retErr } = await supabase
    .from('sales')
    .insert({
      company_id: companyId,
      store_id: storeId,
      customer_id: originalSale?.customerId || null,
      invoice_number: returnRef,
      date: nowIso,
      total: -returnTotal,
      items_total: -computedLinesTotal,
      payment_method: mode === 'exchange_credit' ? 'Avoir Échange' : 'Remboursement Espèces',
      cashier,
      customer_name: options.customerName || originalSale?.customerName || '',
      customer_phone: options.customerPhone || originalSale?.customerPhone || '',
      amount_paid: -returnTotal,
      amount_due: 0,
      payment_status: 'fully_paid',
      delivery_status: 'delivered',
      status: 'completed',
      type: 'return',
      original_invoice_number: originalSale?.invoiceNumber || '',
    })
    .select()
    .single();

  if (retErr) throw new Error(retErr.message);

  if (retSale?.id) {
    const retItems = itemsToReturn.map(it => {
      const pid = it.productId || it.product_id || null;
      const dbLine = origItemsDb.find(li => String(li.product_id) === String(pid));
      // Conserver le store_id d'origine sur sale_items pour équilibrer le suivi du magasin d'origine face au transfert automatique
      const origSid = dbLine?.store_id || it.originStoreId || it.storeId || originalSale?.storeId || storeId || null;
      return {
        sale_id: retSale.id,
        product_id: pid,
        store_id: origSid,
        name: it.name || '',
        price: Number(it.returnUnitPrice ?? it.price ?? 0),
        quantity: -Math.abs(Number(it.quantity || 0)),
        is_delivered: true,
        quantity_delivered: -Math.abs(Number(it.quantity || 0)),
      };
    });
    await supabase.from('sale_items').insert(retItems);
  }

  // Mettre à jour le statut de livraison de la facture d'origine si tous les articles restants sont déjà livrés
  if (originalSale?.id && origItemsDb.length > 0) {
    const newReturnedByPid = new Map(prevReturnedByPid);
    for (const it of itemsToReturn) {
      const pid = String(it.productId || it.product_id || '');
      const qty = Math.abs(Number(it.quantity || 0));
      if (pid && qty > 0) {
        newReturnedByPid.set(pid, (newReturnedByPid.get(pid) || 0) + qty);
      }
    }
    const allRemainingDone = origItemsDb.every(li => {
      const ord = Math.abs(Number(li.quantity || 0));
      const del = li.is_delivered ? ord : Math.max(0, Number(li.quantity_delivered || 0));
      const ret = newReturnedByPid.get(String(li.product_id || '')) || 0;
      const netTarget = Math.max(del, ord - ret);
      return del >= netTarget;
    });
    const anyDelivered = origItemsDb.some(li => li.is_delivered || Number(li.quantity_delivered || 0) > 0);
    const nextDelStatus = allRemainingDone ? 'delivered' : anyDelivered ? 'partially_delivered' : 'pending';
    await supabase
      .from('sales')
      .update({ delivery_status: nextDelStatus, updated_at: new Date().toISOString() })
      .eq('id', originalSale.id)
      .then(() => { })
      .catch(() => { });
  }

  // 3. Résoudre ou créer la fiche client pour créditer l'avoir (ou tracer le remboursement)
  let targetCustomerId = originalSale?.customerId || options.customerId || null;
  const custName = String(options.customerName || originalSale?.customerName || '').trim() || `Client Facture ${originalSale?.invoiceNumber || ''}`;
  const custPhone = String(options.customerPhone || originalSale?.customerPhone || '').trim();

  if (!targetCustomerId) {
    const { data: existingCust } = await supabase
      .from('customers')
      .select('*')
      .ilike('name', custName)
      .limit(1)
      .maybeSingle();

    if (existingCust?.id) {
      targetCustomerId = existingCust.id;
    } else {
      const { data: createdCust, error: custErr } = await supabase
        .from('customers')
        .insert({
          company_id: companyId,
          name: custName,
          phone: custPhone,
          balance: 0,
          total_spent: 0,
        })
        .select()
        .single();
      if (!custErr && createdCust?.id) {
        targetCustomerId = createdCust.id;
      }
    }
  }

  let creditTxn = null;
  let refundTxn = null;

  if (targetCustomerId && returnTotal > 0) {
    // Créditer le solde client avec un Avoir d'Échange (n'ajoute pas d'espèces physiques en caisse)
    const { data: curCust } = await supabase
      .from('customers')
      .select('balance')
      .eq('id', targetCustomerId)
      .single();

    await supabase
      .from('customers')
      .update({
        balance: (Number(curCust?.balance) || 0) + returnTotal,
        updated_at: new Date().toISOString(),
      })
      .eq('id', targetCustomerId);

    const avoirRef = `AVOIR-${originalSale?.invoiceNumber || 'RET'}-${suffix}`;
    const { data: cTx } = await supabase
      .from('customer_transactions')
      .insert({
        company_id: companyId,
        customer_id: targetCustomerId,
        store_id: storeId || null,
        cashier,
        type: 'deposit',
        amount: returnTotal,
        method: 'Avoir Échange',
        reference: avoirRef,
      })
      .select()
      .single();

    if (cTx) creditTxn = camelize(cTx);

    // Si le client demande un remboursement en espèces au lieu d'un échange,
    // émettre immédiatement la facture de remboursement séquentielle REM-XXXX
    if (mode === 'cash_refund') {
      refundTxn = await refundCustomer(targetCustomerId, returnTotal, undefined, {
        storeId,
        cashier,
      });
    }
  }

  return {
    returnSale: camelize(retSale),
    customerId: targetCustomerId,
    customerName: custName,
    creditTxn,
    refundTxn,
    returnTotal,
    autoTransfers: createdAutoTransfers,
    mode,
  };
};

/**
 * Mise en service sur une entreprise déjà en activité :
 * Enregistre une ancienne facture client ayant encore des articles NON LIVRÉS au démarrage :
 *  1. Déduit la quantité uniquement du `stock` (Stock Théorique), sans toucher au `physical_stock`
 *     (puisque les cartons physiques comptés au démarrage incluent encore ces articles au dépôt).
 *  2. Crée la facture avec `payment_method = 'Reprise Antérieure'` et `cashier = 'REPRISE INITIALE'`
 *     afin de ne jamais fausser les espèces en caisse ni le chiffre d'affaires de la période courante.
 *  3. Rend la livraison immédiatement visible chez le Magasinier et dans le Suivi des livraisons.
 */
export const createLegacyUndeliveredSale = async ({
  invoiceNumber,
  invoiceDate,
  customerName,
  customerPhone = '',
  storeId,
  amountDue = 0,
  items = [],
}) => {
  if (!supabase) throw new Error('Supabase non initialisé');
  const invNum = String(invoiceNumber || '').trim();
  if (!invNum) throw new Error("Veuillez indiquer l'ancien numéro de facture.");
  if (!storeId) throw new Error('Veuillez choisir le magasin de retrait.');
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('Veuillez ajouter au moins un article non livré.');
  }

  const companyId = await currentCompanyId();

  // Vérifier l'unicité du numéro de facture
  let dupQuery = supabase
    .from('sales')
    .select('id')
    .eq('invoice_number', invNum)
    .neq('status', 'cancelled');
  if (companyId) dupQuery = dupQuery.eq('company_id', companyId);
  const { data: existingDup } = await dupQuery.maybeSingle();
  if (existingDup?.id) {
    throw new Error(`Une facture active portant le numéro "${invNum}" existe déjà.`);
  }

  const total = Math.round(
    items.reduce((sum, it) => sum + Number(it.price || 0) * Math.max(1, parseInt(it.quantity, 10) || 1), 0) * 100
  ) / 100;
  const due = Math.min(total, Math.max(0, Number(amountDue || 0)));
  const paid = Math.max(0, Math.round((total - due) * 100) / 100);
  const paymentStatus = due <= 0 ? 'fully_paid' : paid > 0 ? 'partial' : 'unpaid';

  // 1. Déduire uniquement du Stock Théorique (`stock`), laisser `physical_stock` intact
  for (const it of items) {
    const pid = it.productId || it.id;
    const qty = Math.max(1, parseInt(it.quantity, 10) || 1);
    if (!pid) continue;

    const { data: prod } = await supabase
      .from('products')
      .select('id, stock, is_non_inventory')
      .eq('id', pid)
      .maybeSingle();

    if (prod && !prod.is_non_inventory) {
      await supabase
        .from('products')
        .update({
          stock: Math.max(0, Number(prod.stock || 0) - qty),
          updated_at: new Date().toISOString(),
        })
        .eq('id', prod.id);
    }
  }

  // 2. Insérer l'en-tête de vente (hors caisse courante)
  const effectiveDateIso = invoiceDate ? new Date(invoiceDate).toISOString() : new Date().toISOString();
  const { data: savedSale, error: saleErr } = await supabase
    .from('sales')
    .insert({
      company_id: companyId,
      store_id: storeId,
      invoice_number: invNum,
      date: effectiveDateIso,
      total,
      items_total: total,
      payment_method: 'Reprise Antérieure',
      cashier: 'REPRISE INITIALE',
      customer_name: String(customerName || '').trim() || 'Client Reprise',
      customer_phone: String(customerPhone || '').trim(),
      amount_paid: paid,
      amount_due: due,
      payment_status: paymentStatus,
      delivery_status: 'pending',
      delivery_unlocked: due <= 0,
      status: 'completed',
      type: 'sale',
    })
    .select()
    .single();

  if (saleErr) throw new Error(saleErr.message);

  // 3. Insérer les articles restants à livrer
  const saleItemsPayload = items.map(it => ({
    sale_id: savedSale.id,
    product_id: it.productId || it.id || null,
    store_id: it.storeId || storeId,
    name: it.name || '',
    price: Number(it.price || 0),
    quantity: Math.max(1, parseInt(it.quantity, 10) || 1),
    is_delivered: false,
    quantity_delivered: 0,
  }));

  const { error: itemsErr } = await supabase.from('sale_items').insert(saleItemsPayload);
  if (itemsErr) throw new Error(itemsErr.message);

  return camelize(savedSale);
};

/**
 * Mise en service sur une entreprise déjà en activité :
 * Enregistre une ancienne créance client (facture antérieure impayée ou partiellement payée
 * dont la marchandise a déjà été livrée avant la mise en service de l'application) :
 *  1. Ne modifie NI le stock théorique NI le stock physique (`delivery_status = 'delivered'`).
 *  2. Utilise `payment_method = 'Reprise Antérieure'` afin de ne pas gonfler le CA ni la caisse du jour.
 *  3. Rend la créance immédiatement visible dans Créances, Suivi des factures et encaissable via « Payer ».
 */
export const createLegacyReceivableSale = async ({
  invoiceNumber,
  invoiceDate,
  customerId = null,
  customerName,
  customerPhone = '',
  storeId,
  description = '',
  totalAmount,
  amountPaid = 0,
  createdBy = 'REPRISE CRÉANCE',
}) => {
  if (!supabase) throw new Error('Supabase non initialisé');
  const invNum = String(invoiceNumber || '').trim();
  if (!invNum) throw new Error("Veuillez indiquer le numéro ou la référence de l'ancienne facture.");
  if (!String(customerName || '').trim()) throw new Error('Veuillez indiquer le nom du client.');
  if (!storeId) throw new Error('Veuillez choisir le magasin concerné.');

  const total = Math.round(Math.max(0, Number(totalAmount || 0)) * 100) / 100;
  const paid = Math.min(total, Math.round(Math.max(0, Number(amountPaid || 0)) * 100) / 100);
  const due = Math.round((total - paid) * 100) / 100;
  if (due <= 0) {
    throw new Error('Le reste à recouvrer (créance) doit être strictement supérieur à 0 FCFA.');
  }

  const companyId = await currentCompanyId();

  let dupQuery = supabase
    .from('sales')
    .select('id')
    .eq('invoice_number', invNum)
    .neq('status', 'cancelled');
  if (companyId) dupQuery = dupQuery.eq('company_id', companyId);
  const { data: existingDup } = await dupQuery.maybeSingle();
  if (existingDup?.id) {
    throw new Error(`Une facture active portant le numéro "${invNum}" existe déjà.`);
  }

  const paymentStatus = paid > 0 ? 'partial' : 'unpaid';
  const effectiveDateIso = invoiceDate ? new Date(invoiceDate).toISOString() : new Date().toISOString();

  const { data: savedSale, error: saleErr } = await supabase
    .from('sales')
    .insert({
      company_id: companyId,
      store_id: storeId,
      customer_id: customerId || null,
      invoice_number: invNum,
      date: effectiveDateIso,
      total,
      items_total: total,
      payment_method: 'Reprise Antérieure',
      cashier: String(createdBy || 'REPRISE CRÉANCE').trim(),
      customer_name: String(customerName).trim(),
      customer_phone: String(customerPhone || '').trim(),
      amount_paid: paid,
      amount_due: due,
      payment_status: paymentStatus,
      delivery_status: 'delivered',
      delivery_unlocked: true,
      status: 'completed',
      type: 'sale',
    })
    .select()
    .single();

  if (saleErr) throw new Error(saleErr.message);

  const label = String(description || '').trim() || `Ancienne créance (reprise #${invNum})`;
  const { error: itemErr } = await supabase.from('sale_items').insert({
    sale_id: savedSale.id,
    product_id: null,
    store_id: storeId,
    name: label,
    price: total,
    quantity: 1,
    is_delivered: true,
    quantity_delivered: 1,
  });
  if (itemErr) throw new Error(itemErr.message);

  return camelize(savedSale);
};
