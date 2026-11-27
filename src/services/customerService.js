/**
 * customerService.js
 * Customer accounts, deposits and refund API calls.
 */
import api from './api';
import { hasSupabaseSession, fetchCustomers as sbCustomers, fetchCustomerTransactions as sbCustomerTransactions, createCustomer as sbCreateCustomer, addCustomerDeposit as sbAddDeposit, refundCustomer as sbRefundCustomer, cancelCustomerDeposit as sbCancelDeposit } from './supabaseData';

const simulateDelay = (ms = 200) => new Promise((r) => setTimeout(r, ms));

export const fetchCustomers = async () => {
  if (await hasSupabaseSession()) return sbCustomers();
  if (import.meta.env.VITE_API_URL) {
    const response = await api.get('/customers');
    return response.data;
  }
  await simulateDelay();
  return null;
};

export const createCustomer = async (customerData) => {
  if (await hasSupabaseSession()) return sbCreateCustomer(customerData);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.post('/customers', customerData);
    return response.data;
  }
  await simulateDelay();
  return { ...customerData, id: Date.now(), balance: 0, totalSpent: 0 };
};

export const fetchCustomerTransactions = async (customerId) => {
  if (await hasSupabaseSession()) return sbCustomerTransactions();
  if (import.meta.env.VITE_API_URL) {
    const endpoint = customerId
      ? `/customers/${customerId}/transactions`
      : '/customers/transactions';
    const response = await api.get(endpoint);
    return response.data;
  }
  await simulateDelay();
  return null;
};

export const addDeposit = async (customerId, amount, method, reference, meta = {}) => {
  if (await hasSupabaseSession()) return sbAddDeposit(customerId, amount, method, reference, meta);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.post(`/customers/${customerId}/deposit`, { amount, method, reference, ...meta });
    return response.data;
  }
  await simulateDelay();
  return {
    id: Date.now(),
    customerId,
    storeId: meta.storeId,
    cashier: meta.cashier,
    type: 'deposit',
    amount,
    method,
    date: new Date().toISOString(),
    reference: reference || `DEP-${Math.floor(1000 + Math.random() * 9000)}`,
  };
};

export const refundCustomer = async (customerId, amount, reference, meta = {}) => {
  if (await hasSupabaseSession()) return sbRefundCustomer(customerId, amount, reference, meta);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.post(`/customers/${customerId}/refund`, { amount, reference, ...meta });
    return response.data;
  }
  await simulateDelay();
  return {
    id: Date.now(),
    customerId,
    storeId: meta.storeId,
    cashier: meta.cashier,
    type: 'refund',
    amount: -amount,
    method: 'Espèces',
    date: new Date().toISOString(),
    reference: reference || meta.fallbackReference || 'REM-0001',
  };
};

export const cancelCustomerDeposit = async (txnId, meta = {}) => {
  if (await hasSupabaseSession()) return sbCancelDeposit(txnId, meta);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.patch(`/customers/transactions/${txnId}/cancel`, meta);
    return response.data;
  }
  await simulateDelay();
  return { id: txnId, status: 'cancelled', cancelledAt: new Date().toISOString(), cancelledBy: meta.cancelledBy || '' };
};
