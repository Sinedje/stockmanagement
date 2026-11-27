/**
 * useBreakages.js
 * Manages breakages (casses) and repackagings (reconditionnements).
 * Calls breakageService for API operations; local state managed by StoreContext.
 * Pattern: API first → use server response (with real _id → id) to update local state.
 */
import { useState, useCallback } from 'react';
import {
  createBreakage as apiCreateBreakage,
  createRepackaging as apiCreateRepackaging,
} from '../services/breakageService';
import { useStore } from '../context/StoreContext';

const useBreakages = () => {
  const {
    breakages,
    declareBreakage: storeDeclareBreakage,
    repackagings,
    createRepackaging: storeCreateRepackaging,
    refreshProducts,
  } = useStore();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const declareBreakage = useCallback(async (productId, quantity, reason, storeIdOverride = null) => {
    setLoading(true);
    setError(null);
    try {
      const record = storeDeclareBreakage(productId, quantity, reason, storeIdOverride);
      if (record) {
        const saved = await apiCreateBreakage(record);
        await refreshProducts();
        return saved || record;
      }
      return record;
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, [storeDeclareBreakage, refreshProducts]);

  const createRepackaging = useCallback(async (arg1, brokenQty, newProductName, newProductQty, defaultPrice, storeIdOverride = null) => {
    setLoading(true);
    setError(null);
    try {
      const isBatchObj = arg1 && typeof arg1 === 'object' && !Array.isArray(arg1);
      const effectiveDefaultPrice = isBatchObj ? arg1.defaultPrice : defaultPrice;
      const record = storeCreateRepackaging(arg1, brokenQty, newProductName, newProductQty, defaultPrice, storeIdOverride);
      if (record) {
        const saved = await apiCreateRepackaging({
          ...record,
          ...(isBatchObj && Array.isArray(arg1.sources) ? { sources: arg1.sources } : {}),
          defaultPrice: effectiveDefaultPrice,
        });
        await refreshProducts();
        return saved || record;
      }
      return record;
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, [storeCreateRepackaging, refreshProducts]);

  return {
    breakages,
    repackagings,
    loading,
    error,
    declareBreakage,
    createRepackaging,
  };
};

export default useBreakages;
