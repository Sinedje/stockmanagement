/**
 * productService.js
 * All product and category API calls.
 *
 * When VITE_API_URL is set, real HTTP requests are made via the Axios instance.
 * Otherwise, operations are simulated in-memory (local state is managed by the hook).
 */
import api from './api';
import {
  hasSupabaseSession,
  fetchProducts as sbProducts,
  fetchCategories as sbCategories,
  createProduct as sbCreateProduct,
  importProducts as sbImportProducts,
  updateProduct as sbUpdateProduct,
  deleteProduct as sbDeleteProduct,
  createCategory as sbCreateCategory,
  renameCategory as sbRenameCategory,
  deleteCategoryByName as sbDeleteCategoryByName,
  bulkUpdateProductPrices as sbBulkUpdateProductPrices,
  syncProductImagesAcrossStores as sbSyncProductImagesAcrossStores,
} from './supabaseData';

const simulateDelay = (ms = 200) => new Promise((r) => setTimeout(r, ms));

export const fetchProducts = async (storeId) => {
  if (await hasSupabaseSession()) return sbProducts(storeId);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.get('/products', { params: { storeId } });
    return response.data;
  }
  await simulateDelay();
  return null; // Hook uses its own local state when null
};

export const createProduct = async (productData) => {
  if (await hasSupabaseSession()) return sbCreateProduct(productData);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.post('/products', productData);
    return response.data;
  }
  await simulateDelay();
  return { ...productData, id: Date.now() };
};

export const importProducts = async (productsData) => {
  if (await hasSupabaseSession()) return sbImportProducts(productsData);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.post('/products/import', { products: productsData });
    return response.data;
  }
  await simulateDelay();
  return { message: "Mock import successful" };
};

export const updateProduct = async (id, updates, options = {}) => {
  if (await hasSupabaseSession()) return sbUpdateProduct(id, updates, options);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.put(`/products/${id}`, { ...updates, options });
    return response.data;
  }
  await simulateDelay();
  return { id, ...updates };
};

export const bulkUpdateProductPrices = async (params) => {
  if (await hasSupabaseSession()) return sbBulkUpdateProductPrices(params);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.post('/products/bulk-update-prices', params);
    return response.data;
  }
  await simulateDelay();
  return { count: 0, updatedProducts: [] };
};

export const syncProductImagesAcrossStores = async () => {
  if (await hasSupabaseSession()) return sbSyncProductImagesAcrossStores();
  return { count: 0 };
};

export const deleteProduct = async (id) => {
  if (await hasSupabaseSession()) return sbDeleteProduct(id);
  if (import.meta.env.VITE_API_URL) {
    await api.delete(`/products/${id}`);
  }
  await simulateDelay();
  return { id };
};

export const bulkUpdateStock = async (items, entryMeta) => {
  if (import.meta.env.VITE_API_URL) {
    // Map items to the format the backend expects: { id, quantity }
    const updates = items.map(item => ({ id: item.productId, quantity: item.quantity }));
    const response = await api.post('/products/bulk-update', { updates });
    return response.data;
  }
  await simulateDelay();
  return { items, entryMeta };
};

export const fetchCategories = async () => {
  if (await hasSupabaseSession()) return sbCategories();
  if (import.meta.env.VITE_API_URL) {
    const response = await api.get('/categories');
    return response.data;
  }
  await simulateDelay();
  return null; // Hook manages locally
};

export const createCategory = async (name) => {
  if (await hasSupabaseSession()) return sbCreateCategory(name);
  if (import.meta.env.VITE_API_URL) {
    const response = await api.post('/categories', { name });
    return response.data;
  }
  await simulateDelay();
  return { name };
};

export const renameCategory = async (oldName, newName) => {
  if (await hasSupabaseSession()) return sbRenameCategory(oldName, newName);
  await simulateDelay();
  return { oldName, newName };
};

export const deleteCategoryByName = async (catName, reassignTo = '') => {
  if (await hasSupabaseSession()) return sbDeleteCategoryByName(catName, reassignTo);
  await simulateDelay();
  return { deleted: catName, reassignedTo: reassignTo };
};
