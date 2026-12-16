/**
 * saleService.js
 * All sales, invoices, expenses, versements and returns API calls.
 */
import api from './api';
import { hasSupabaseSession, fetchSales as sbSales, fetchExpenses as sbExpenses, fetchVersements as sbVersements, fetchCashReports as sbCashReports, createCashReport as sbCreateCashReport, createExpense as sbCreateExpense, deleteExpense as sbDeleteExpense, createVersement as sbCreateVersement, deleteVersement as sbDeleteVersement, createSale as sbCreateSale, cancelSale as sbCancelSale, recordPayment as sbRecordPayment, deliverPartial as sbDeliverPartial, repatriateSaleItems as sbRepatriateSaleItems, assignPreorderToStore as sbAssignPreorderToStore, processReturn as sbProcessReturn } from './supabaseData';

const simulateDelay = (ms = 200) => new Promise((r) => setTimeout(r, ms));

export const fetchSales = async (filters = {}) => {
  if (await hasSupabaseSession()) return sbSales();
  if (import.meta.env.VITE_API_URL) {
    const response = await api.get('/sales', { params: filters });
    return response.data;
  }
  await simulateDelay();
  return null;
};

export const createSale = async (saleData) => {
  if (await hasSupabaseSession()) return sbCreateSale(saleData);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.post('/sales', saleData);
    return response.data;
  }
  await simulateDelay();
  return { ...saleData, id: Date.now() };
};

export const createInvoiceSale = async (saleData) => {
  if (await hasSupabaseSession()) return sbCreateSale(saleData);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.post('/sales/invoice', saleData);
    return response.data;
  }
  await simulateDelay();
  return { ...saleData, id: Date.now() };
};

export const cancelSale = async (saleId) => {
  if (await hasSupabaseSession()) return sbCancelSale(saleId);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.patch(`/sales/${saleId}/cancel`);
    return response.data;
  }
  await simulateDelay();
  return { id: saleId, status: 'cancelled' };
};

export const recordPayment = async (saleId, amount, method) => {
  if (await hasSupabaseSession()) return sbRecordPayment(saleId, { amount, method });
  if (import.meta.env.VITE_API_URL) {
    const response = await api.post(`/sales/${saleId}/payment`, { amount, method });
    return response.data;
  }
  await simulateDelay();
  return { saleId, amount, method };
};

export const processReturn = async (originalSale, itemsToReturn, options = {}) => {
  if (await hasSupabaseSession()) return sbProcessReturn(originalSale, itemsToReturn, options);
  const originalSaleId = originalSale?.id || originalSale;
  if (import.meta.env.VITE_API_URL) {
    const response = await api.post(`/sales/${originalSaleId}/return`, { items: itemsToReturn, ...options });
    return response.data;
  }
  await simulateDelay();
  return { originalSaleId, itemsToReturn, ...options };
};

export const deliverSale = async (saleId, storeId) => {
  if (import.meta.env.VITE_API_URL) {
    const response = await api.patch(`/sales/${saleId}/deliver`, { storeId });
    return response.data;
  }
  await simulateDelay();
  return { saleId, storeId };
};

export const deliverPartial = async (saleId, storeId, deliveries) => {
  if (await hasSupabaseSession()) return sbDeliverPartial(saleId, storeId, deliveries);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.patch(`/sales/${saleId}/deliver-partial`, { storeId, deliveries });
    return response.data;
  }
  await simulateDelay();
  return { saleId, storeId, deliveries };
};

export const repatriateSaleItems = async (saleId, payload) => {
  if (await hasSupabaseSession()) return sbRepatriateSaleItems(saleId, payload);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.patch(`/sales/${saleId}/repatriate`, payload);
    return response.data;
  }
  await simulateDelay();
  return { saleId, ...payload };
};

export const assignPreorderToStore = async (saleId, itemId, payload) => {
  if (await hasSupabaseSession()) return sbAssignPreorderToStore(saleId, itemId, payload);
  await simulateDelay();
  return { saleId, itemId, ...payload };
};

export const unlockDelivery = async (saleId) => {
  if (import.meta.env.VITE_API_URL) {
    const response = await api.patch(`/sales/${saleId}/unlock-delivery`);
    return response.data;
  }
  await simulateDelay();
  return { saleId };
};

// ── Expenses ──────────────────────────────────────────────────
export const fetchExpenses = async () => {
  if (await hasSupabaseSession()) return sbExpenses();
  if (import.meta.env.VITE_API_URL) {
    const response = await api.get('/expenses');
    return response.data;
  }
  await simulateDelay();
  return [];
};

export const createExpense = async (expenseData) => {
  if (await hasSupabaseSession()) return sbCreateExpense(expenseData);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.post('/expenses', expenseData);
    return response.data;
  }
  await simulateDelay();
  return { ...expenseData, id: Date.now() };
};

export const deleteExpense = async (id) => {
  if (await hasSupabaseSession()) return sbDeleteExpense(id);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.delete(`/expenses/${id}`);
    return response.data;
  }
  await simulateDelay();
  return { id };
};

// ── Versements (cash handover) ────────────────────────────────
export const fetchVersements = async () => {
  if (await hasSupabaseSession()) return sbVersements();
  if (import.meta.env.VITE_API_URL) {
    const response = await api.get('/versements');
    return response.data;
  }
  await simulateDelay();
  return [];
};

export const createVersement = async (versementData) => {
  if (await hasSupabaseSession()) return sbCreateVersement(versementData);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.post('/versements', versementData);
    return response.data;
  }
  await simulateDelay();
  return { ...versementData, id: Date.now() };
};

export const deleteVersement = async (id) => {
  if (await hasSupabaseSession()) return sbDeleteVersement(id);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.delete(`/versements/${id}`);
    return response.data;
  }
  await simulateDelay();
  return { id };
};

// ── Cash session ──────────────────────────────────────────────
export const fetchCashReports = async () => {
  if (await hasSupabaseSession()) return sbCashReports();
  if (import.meta.env.VITE_API_URL) {
    const response = await api.get('/cash/reports');
    return response.data;
  }
  await simulateDelay();
  return [];
};

export const initCashFund = async (payload) => {
  // Le fonds de caisse initial est propre au poste et vit dans le navigateur :
  // aucune table ne le porte, il n'y a donc rien à écrire côté Supabase.
  if (await hasSupabaseSession()) return payload;
  if (import.meta.env.VITE_API_URL) {
    const response = await api.post('/cash/init', payload);
    return response.data;
  }
  await simulateDelay();
  return payload;
};

export const closeCashSession = async (payload) => {
  if (await hasSupabaseSession()) return sbCreateCashReport(payload);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.post('/cash/close', payload);
    return response.data;
  }
  await simulateDelay();
  return payload;
};
