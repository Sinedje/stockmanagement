/**
 * useStores.js
 * Manages store, transfer, and stock-entry state.
 * Calls storeService for API operations; local state managed by StoreContext.
 */
import { useState, useCallback } from 'react';
import {
  createStore as apiCreateStore,
  updateStore as apiUpdateStore,
  deleteStore as apiDeleteStore,
  createTransfer as apiCreateTransfer,
  receiveTransfer as apiReceiveTransfer,
} from '../services/storeService';
import { hasSupabaseSession } from '../services/supabaseData';
import { useStore } from '../context/StoreContext';

const useStores = () => {
  const {
    stores,
    activeStoreId,
    activeStore,
    switchStore,
    addStore: storeAddStore,
    updateStore: storeUpdateStore,
    deleteStore: storeDeleteStore,
    transfers,
    createTransfer: storeCreateTransfer,
    receiveTransfer: storeReceiveTransfer,
    stockEntries,
    cancelStockEntry,
    breakages,
    declareBreakage,
    repackagings,
    createRepackaging,
    refreshProducts,
    refreshTransfers,
    currentUser,
  } = useStore();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const addStore = useCallback(async (storeData) => {
    setLoading(true);
    setError(null);
    try {
      const saved = await apiCreateStore(storeData);
      storeAddStore(saved || storeData);
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, [storeAddStore]);

  const updateStore = useCallback(async (id, updates) => {
    setError(null);
    try {
      const saved = await apiUpdateStore(id, updates);
      storeUpdateStore(id, saved || updates);
    } catch (err) {
      setError(err.message);
    }
  }, [storeUpdateStore]);

  const deleteStore = useCallback(async (id) => {
    setError(null);
    try {
      await apiDeleteStore(id);
      storeDeleteStore(id);
    } catch (err) {
      setError(err.message);
    }
  }, [storeDeleteStore]);

  const createTransfer = useCallback(async (toStoreId, items, notes, fromStoreIdOverride = null) => {
    setLoading(true);
    setError(null);
    const effectiveFromStoreId = fromStoreIdOverride || activeStoreId;
    try {
      const liveSupabase = await hasSupabaseSession();
      if (liveSupabase) {
        const saved = await apiCreateTransfer({
          reference: `TRF-${String((transfers?.length || 0) + 1).padStart(4, '0')}`,
          date: new Date().toISOString(),
          fromStoreId: effectiveFromStoreId,
          toStoreId,
          items,
          initiatedBy: currentUser?.name || 'Inconnu',
          notes: notes || '',
        });
        await Promise.all([refreshProducts(), refreshTransfers()]);
        return saved;
      }

      const result = storeCreateTransfer(toStoreId, items, notes, effectiveFromStoreId);
      await apiCreateTransfer(result);
      await Promise.all([refreshProducts(), refreshTransfers()]);
      return result;
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, [activeStoreId, currentUser, transfers?.length, storeCreateTransfer, refreshProducts, refreshTransfers]);

  const receiveTransfer = useCallback(async (transferId) => {
    setLoading(true);
    setError(null);
    const receivedBy = currentUser?.name || 'Inconnu';
    try {
      const liveSupabase = await hasSupabaseSession();
      await apiReceiveTransfer(transferId, receivedBy);
      if (liveSupabase) {
        // En mode Supabase, receive_transfer met déjà à jour le stock destination et le transfert :
        // on recharge directement depuis la base sans re-appliquer storeReceiveTransfer (qui doublerait les quantités).
        await Promise.all([refreshProducts(), refreshTransfers()]);
      } else {
        await Promise.all([refreshProducts(), refreshTransfers()]);
        storeReceiveTransfer(transferId);
      }
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, [currentUser, storeReceiveTransfer, refreshProducts, refreshTransfers]);

  return {
    stores,
    activeStoreId,
    activeStore,
    switchStore,
    addStore,
    updateStore,
    deleteStore,
    transfers,
    createTransfer,
    receiveTransfer,
    stockEntries,
    cancelStockEntry,
    currentUser,
    breakages,
    declareBreakage,
    repackagings,
    createRepackaging,
    loading,
    error,
  };
};

export default useStores;
