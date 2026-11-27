/**
 * useProducts.js
 * Manages product and category state.
 *
 * Toutes les opérations passent par productService / storeService, qui
 * routent vers Supabase si une session existe. Le mode hors-ligne (state
 * local uniquement) n'est utilisé qu'en dernier recours.
 */
import { useState, useCallback } from 'react';
import {
  createProduct as apiCreateProduct,
  updateProduct as apiUpdateProduct,
  deleteProduct as apiDeleteProduct,
  createCategory as apiCreateCategory,
  renameCategory as apiRenameCategory,
  deleteCategoryByName as apiDeleteCategoryByName,
  importProducts as apiImportProducts,
  bulkUpdateProductPrices as apiBulkUpdateProductPrices,
} from '../services/productService';
import { createStockEntry as supabaseCreateStockEntry } from '../services/storeService';
import { hasSupabaseSession } from '../services/supabaseData';
import { useStore } from '../context/StoreContext';

const useProducts = () => {
  const {
    products,
    allProducts,
    categories,
    addProduct: storeAddProduct,
    updateProduct: storeUpdateProduct,
    bulkUpdateProductPrices: storeBulkUpdateProductPrices,
    deleteProduct: storeDeleteProduct,
    bulkUpdateStock: storeBulkUpdateStock,
    addStockEntry: storeAddStockEntry,
    refreshProducts: storeRefreshProducts,
    addCategory: storeAddCategory,
    renameCategory: storeRenameCategory,
    removeCategory: storeRemoveCategory,
    lowStockProducts,
    totalStockValue,
    activeStoreId,
    stores,
    replicateStoreProducts: storeReplicateStoreProducts,
  } = useStore();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // ── Créer un produit ────────────────────────────────────────────────────
  const addProduct = useCallback(async (productData) => {
    setLoading(true);
    setError(null);
    try {
      const targetStoreId = productData.storeId || activeStoreId;
      const payload = { ...productData, storeId: targetStoreId };
      // apiCreateProduct route déjà vers Supabase si session existe
      const saved = await apiCreateProduct(payload);
      if (saved?.id) {
        storeAddProduct(saved);
      } else {
        storeAddProduct(payload);
      }

      // Créer également le produit dans tous les autres magasins avec stock = 0
      const otherStores = (stores || []).filter(s => String(s.id) !== String(targetStoreId));
      for (const s of otherStores) {
        try {
          const zeroStockPayload = {
            ...productData,
            storeId: s.id,
            stock: productData.isNonInventory ? 0 : 0,
            physicalStock: productData.isNonInventory ? 0 : 0,
          };
          await apiCreateProduct(zeroStockPayload);
        } catch (e) {
          console.warn(`Création auto magasin ${s.name} ignorée/échouée :`, e.message);
        }
      }

      // Rafraîchir pour avoir les vrais IDs UUID de la BDD
      await storeRefreshProducts();
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, [storeAddProduct, storeRefreshProducts, activeStoreId, stores]);

  // ── Import Excel ────────────────────────────────────────────────────────
  const importProducts = useCallback(async (productsData) => {
    setLoading(true);
    setError(null);
    try {
      const targetStoreId = activeStoreId;
      // Produits pour le magasin actif
      const mainPayload = productsData.map(p => ({
        ...p,
        storeId: p.storeId || targetStoreId,
        stock: Number(p.stock) || 0,
        physicalStock: Number(p.physicalStock ?? p.stock) || 0,
      }));
      
      // Produits pour tous les autres magasins avec stock = 0
      const otherStores = (stores || []).filter(s => String(s.id) !== String(targetStoreId));
      const extraPayload = [];
      otherStores.forEach(s => {
        productsData.forEach(p => {
          extraPayload.push({
            ...p,
            storeId: s.id,
            stock: p.isNonInventory ? 0 : 0,
            physicalStock: p.isNonInventory ? 0 : 0,
          });
        });
      });

      const fullPayload = [...mainPayload, ...extraPayload];
      await apiImportProducts(fullPayload);
      await storeRefreshProducts();
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, [storeRefreshProducts, activeStoreId, stores]);

  // ── Modifier un produit ─────────────────────────────────────────────────
  const updateProduct = useCallback(async (id, updates, options = {}) => {
    setLoading(true);
    setError(null);
    try {
      const saved = await apiUpdateProduct(id, updates, options);
      storeUpdateProduct(id, saved || updates, options);
      if (options.applyToAllStores || updates.image !== undefined) {
        await storeRefreshProducts();
      }
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, [storeUpdateProduct, storeRefreshProducts]);

  // ── Mise à jour groupée des prix (multi-articles / multi-magasins) ────────
  const bulkUpdatePrices = useCallback(async ({ productNames, storeIds, categories, priceUpdates }) => {
    setLoading(true);
    setError(null);
    try {
      const isOnline = await hasSupabaseSession();
      if (isOnline) {
        const res = await apiBulkUpdateProductPrices({ productNames, storeIds, categories, priceUpdates });
        if (res?.updatedProducts) {
          storeBulkUpdateProductPrices(res.updatedProducts);
        }
        await storeRefreshProducts();
        return res;
      } else {
        // Mode hors-ligne / local : mise à jour directe dans le state local
        const targetStores = storeIds && storeIds.length > 0 ? storeIds.map(String) : [];
        const targetNames = productNames && productNames.length > 0 ? new Set(productNames) : null;
        const targetCats = categories && categories.length > 0 && !categories.includes('Tous') ? new Set(categories) : null;

        const updatedProducts = [];
        for (const p of (allProducts || [])) {
          const matchStore = targetStores.length === 0 || targetStores.includes(String(p.storeId));
          const matchName = !targetNames || targetNames.has(p.name);
          const matchCat = !targetCats || targetCats.has(p.category);

          if (matchStore && matchName && matchCat) {
            let newCost = Number(p.cost) || 0;
            let newPrice = Number(p.price) || 0;

            if (priceUpdates?.updateCost) {
              if (priceUpdates.costMode === 'fixed') {
                newCost = Math.max(0, Number(priceUpdates.costValue) || 0);
              } else if (priceUpdates.costMode === 'percent') {
                const pct = Number(priceUpdates.costValue) || 0;
                newCost = Math.max(0, Math.round(newCost * (1 + pct / 100)));
              } else if (priceUpdates.costMode === 'offset') {
                const offset = Number(priceUpdates.costValue) || 0;
                newCost = Math.max(0, newCost + offset);
              }
            }

            if (priceUpdates?.updatePrice) {
              if (priceUpdates.priceMode === 'fixed') {
                newPrice = Math.max(0, Number(priceUpdates.priceValue) || 0);
              } else if (priceUpdates.priceMode === 'percent') {
                const pct = Number(priceUpdates.priceValue) || 0;
                newPrice = Math.max(0, Math.round(newPrice * (1 + pct / 100)));
              } else if (priceUpdates.priceMode === 'margin_percent') {
                const marginPct = Number(priceUpdates.priceValue) || 0;
                newPrice = Math.max(0, Math.round(newCost * (1 + marginPct / 100)));
              } else if (priceUpdates.priceMode === 'margin_fixed') {
                const marginFix = Number(priceUpdates.priceValue) || 0;
                newPrice = Math.max(0, newCost + marginFix);
              }
            }

            updatedProducts.push({
              ...p,
              cost: newCost,
              price: newPrice,
              minPrice: newPrice,
            });
          }
        }

        if (updatedProducts.length > 0) {
          storeBulkUpdateProductPrices(updatedProducts);
        }
        return { count: updatedProducts.length, updatedProducts };
      }
    } catch (err) {
      console.error('Erreur bulkUpdatePrices:', err);
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, [allProducts, storeBulkUpdateProductPrices, storeRefreshProducts]);

  // ── Supprimer un produit ────────────────────────────────────────────────
  const deleteProduct = useCallback(async (id) => {
    setLoading(true);
    setError(null);
    try {
      await apiDeleteProduct(id);
      storeDeleteProduct(id);
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, [storeDeleteProduct]);

  // ── Mise à jour de stock en masse (legacy) ──────────────────────────────
  const bulkUpdateStock = useCallback(async (items, entryMeta) => {
    setLoading(true);
    setError(null);
    try {
      storeBulkUpdateStock(items, entryMeta);
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, [storeBulkUpdateStock]);

  // ── Entrée de stock (réception) ─────────────────────────────────────────
  const receiveStock = useCallback(async (items, entryMeta) => {
    setLoading(true);
    setError(null);
    try {
      const isOnline = await hasSupabaseSession();
      if (isOnline) {
        const computedTotalCost = items.reduce(
          (sum, item) => sum + (Number(item.quantity || 0) * Number(item.cost || 0)),
          0
        );
        const payload = {
          supplier: entryMeta.supplier,
          noteNumber: entryMeta.noteNumber,
          storeId: entryMeta.storeId || activeStoreId,
          reference: entryMeta.reference || entryMeta.noteNumber,
          createdBy: entryMeta.createdBy,
          totalCost: computedTotalCost,
          items,
        };
        const savedEntry = await supabaseCreateStockEntry(payload);
        if (savedEntry) {
          storeAddStockEntry({
            ...payload,
            ...savedEntry,
            id: savedEntry.id || Date.now(),
          });
          await storeRefreshProducts();
        }
      } else {
        storeBulkUpdateStock(items, entryMeta);
      }
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, [storeBulkUpdateStock, storeAddStockEntry, storeRefreshProducts, activeStoreId]);

  // ── Ajouter une catégorie ───────────────────────────────────────────────
  const addCategory = useCallback(async (name) => {
    const trimmed = String(name || '').trim();
    if (!trimmed) return;
    setError(null);
    try {
      await apiCreateCategory(trimmed);
      storeAddCategory(trimmed);
    } catch (err) {
      setError(err.message);
      throw err;
    }
  }, [storeAddCategory]);

  // ── Renommer une catégorie (tous les magasins) ──────────────────────────
  const renameCategory = useCallback(async (oldName, newName) => {
    const oldTrimmed = String(oldName || '').trim();
    const newTrimmed = String(newName || '').trim();
    if (!oldTrimmed || !newTrimmed || oldTrimmed === newTrimmed) return;
    setLoading(true);
    setError(null);
    try {
      await apiRenameCategory(oldTrimmed, newTrimmed);
      storeRenameCategory(oldTrimmed, newTrimmed);
      if (await hasSupabaseSession()) {
        await storeRefreshProducts();
      }
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, [storeRenameCategory, storeRefreshProducts]);

  // ── Supprimer une catégorie (avec réaffectation optionnelle) ────────────
  const removeCategory = useCallback(async (catName, reassignTo = '') => {
    const catTrimmed = String(catName || '').trim();
    const nextCat = String(reassignTo || '').trim();
    if (!catTrimmed) return;
    setLoading(true);
    setError(null);
    try {
      await apiDeleteCategoryByName(catTrimmed, nextCat);
      storeRemoveCategory(catTrimmed, nextCat);
      if (await hasSupabaseSession()) {
        await storeRefreshProducts();
      }
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, [storeRemoveCategory, storeRefreshProducts]);

  return {
    products,
    allProducts,
    categories,
    lowStockProducts,
    totalStockValue,
    loading,
    error,
    addProduct,
    importProducts,
    updateProduct,
    bulkUpdatePrices,
    deleteProduct,
    bulkUpdateStock,
    receiveStock,
    addCategory,
    renameCategory,
    removeCategory,
    replicateStoreProducts: storeReplicateStoreProducts,
    refreshProducts: storeRefreshProducts,
  };
};

export default useProducts;

