/**
 * useCustomers.js
 * Manages customer accounts and transactions state.
 * Calls customerService for API operations; local state managed by StoreContext.
 * Pattern: API first → use server response (with real _id → id) to update local state.
 */
import { useState, useCallback } from 'react';
import {
  createCustomer as apiCreateCustomer,
  addDeposit as apiAddDeposit,
  refundCustomer as apiRefundCustomer,
} from '../services/customerService';
import { useStore } from '../context/StoreContext';

const useCustomers = () => {
  const {
    customers,
    customerTransactions,
    globalDepositStats,
    addCustomer: storeAddCustomer,
    addCustomerDeposit: storeAddDeposit,
    refundCustomer: storeRefundCustomer,
    cancelCustomerDeposit: storeCancelDeposit,
    nextDepositNumber,
    nextRefundNumber,
    activeStoreId,
    currentUser,
  } = useStore();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const addCustomer = useCallback(async (customerData) => {
    setLoading(true);
    setError(null);
    try {
      const saved = await apiCreateCustomer(customerData);
      return storeAddCustomer(saved || customerData);
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, [storeAddCustomer]);

  const addCustomerDeposit = useCallback(async (customerId, amount, method) => {
    setError(null);
    try {
      const saved = await apiAddDeposit(customerId, amount, method, nextDepositNumber, {
        storeId: activeStoreId,
        cashier: currentUser?.name || 'Inconnu',
      });
      return storeAddDeposit(customerId, amount, method, nextDepositNumber, saved);
    } catch (err) {
      console.error('Supabase deposit error:', err);
      setError(err.message);
      return { error: err.message };
    }
  }, [storeAddDeposit, nextDepositNumber, activeStoreId, currentUser]);

  const refundCustomer = useCallback(async (customerId, amount) => {
    setError(null);
    try {
      const saved = await apiRefundCustomer(customerId, amount, undefined, {
        storeId: activeStoreId,
        cashier: currentUser?.name || 'Inconnu',
        fallbackReference: nextRefundNumber,
      });
      return storeRefundCustomer(customerId, amount, saved);
    } catch (err) {
      setError(err.message);
      return { error: err.message };
    }
  }, [storeRefundCustomer, activeStoreId, currentUser, nextRefundNumber]);

  const cancelCustomerDeposit = useCallback(async (txnId, options = {}) => {
    setError(null);
    try {
      await storeCancelDeposit(txnId, options);
      return { success: true };
    } catch (err) {
      setError(err.message);
      throw err;
    }
  }, [storeCancelDeposit]);

  return {
    customers,
    customerTransactions,
    globalDepositStats,
    loading,
    error,
    addCustomer,
    addCustomerDeposit,
    refundCustomer,
    cancelCustomerDeposit,
  };
};

export default useCustomers;
