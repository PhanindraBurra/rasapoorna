import { api } from './api';

function qs(params = {}) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') sp.append(k, String(v));
  });
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const inventoryService = {
  getLocations: () => api.get('/inventory/locations'),
  getUoms: () => api.get('/inventory/uoms'),
  getSummary: () => api.get('/inventory/summary'),
  getBalances: (params) => api.get(`/inventory/balances${qs(params)}`),
  getMovements: (params) => api.get(`/inventory/movements${qs(params)}`),
  getLowStock: (params) => api.get(`/inventory/low-stock${qs(params)}`),
  getExpiryAlerts: (params) => api.get(`/inventory/expiry-alerts${qs(params)}`),

  listOpeningStock: () => api.get('/inventory/opening-stock'),
  createOpeningStock: (body) => api.post('/inventory/opening-stock', body),
  postOpeningStock: (id) => api.post(`/inventory/opening-stock/${id}/post`, {}),

  listWastage: (params) => api.get(`/inventory/wastage${qs(params)}`),
  createWastage: (body) => api.post('/inventory/wastage', body),
  approveWastage: (id) => api.post(`/inventory/wastage/${id}/approve`, {}),

  listStockCounts: (params) => api.get(`/inventory/stock-counts${qs(params)}`),
  createStockCount: (body) => api.post('/inventory/stock-counts', body),
  approveStockCount: (id) => api.post(`/inventory/stock-counts/${id}/approve`, {}),

  listAdjustments: (params) => api.get(`/inventory/adjustments${qs(params)}`),
  approveAdjustment: (id) => api.post(`/inventory/adjustments/${id}/approve`, {}),
};

export const mastersService = {
  listItems: (params) => api.get(`/items${qs(params)}`),
  getItemBatches: (id, branchId) => api.get(`/items/${id}/batches${qs({ branch_id: branchId })}`),
  createItem: (body) => api.post('/items', body),
  updateItem: (id, body) => api.put(`/items/${id}`, body),
  setItemStatus: (id, isActive) => api.patch(`/items/${id}/status`, { is_active: isActive }),

  listSuppliers: (params) => api.get(`/suppliers${qs(params)}`),
  createSupplier: (body) => api.post('/suppliers', body),
  updateSupplier: (id, body) => api.put(`/suppliers/${id}`, body),
  getSupplierPurchases: (id) => api.get(`/suppliers/${id}/purchases`),
  getSupplierLedger: (id) => api.get(`/suppliers/${id}/ledger`),

  getCompanyProfile: () => api.get('/company-profile'),
  updateCompanyProfile: (body) => api.put('/company-profile', body),

  listVehicles: (activeOnly = false) => api.get(`/vehicles${qs({ active_only: activeOnly ? 'true' : '' })}`),
  createVehicle: (body) => api.post('/vehicles', body),
  updateVehicle: (id, body) => api.put(`/vehicles/${id}`, body),
  setVehicleStatus: (id, isActive) => api.patch(`/vehicles/${id}/status`, { is_active: isActive }),
};

export const purchasesService = {
  list: (params) => api.get(`/purchases${qs(params)}`),
  getById: (id) => api.get(`/purchases/${id}`),
  getSummary: (params) => api.get(`/purchases/reports/summary${qs(params)}`),
  create: (body) => api.post('/purchases', body),
  update: (id, body) => api.put(`/purchases/${id}`, body),
  approve: (id) => api.post(`/purchases/${id}/approve`, {}),
  receive: (id, body) => api.post(`/purchases/${id}/receive`, body || {}),
  post: (id) => api.post(`/purchases/${id}/post`, {}),
  cancel: (id, reason) => api.post(`/purchases/${id}/cancel`, { reason }),
  getJournal: (id) => api.get(`/purchases/${id}/journal`),
};
