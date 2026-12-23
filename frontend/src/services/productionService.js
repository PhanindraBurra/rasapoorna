import { api } from './api';

function qs(params = {}) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') sp.append(k, String(v));
  });
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const recipesService = {
  list: (params) => api.get(`/recipes${qs(params)}`),
  getById: (id) => api.get(`/recipes/${id}`),
  getVersions: (id) => api.get(`/recipes/${id}/versions`),
  create: (body) => api.post('/recipes', body),
  update: (id, body) => api.put(`/recipes/${id}`, body),
  createVersion: (id, body) => api.post(`/recipes/${id}/versions`, body),
  setStatus: (id, isActive) => api.patch(`/recipes/${id}/status`, { is_active: isActive }),
};

export const productionService = {
  getSummary: () => api.get('/production/reports/summary'),
  getCosting: () => api.get('/production/reports/costing'),
  getWastage: () => api.get('/production/reports/wastage'),

  listOrders: (params) => api.get(`/production/orders${qs(params)}`),
  getOrder: (id) => api.get(`/production/orders/${id}`),
  createOrder: (body) => api.post('/production/orders', body),
  approveOrder: (id, body) => api.post(`/production/orders/${id}/approve`, body || {}),
  startOrder: (id) => api.post(`/production/orders/${id}/start`, {}),
  completeOrder: (id, body) => api.post(`/production/orders/${id}/complete`, body),
  cancelOrder: (id, reason) => api.post(`/production/orders/${id}/cancel`, { reason }),

  listBatches: (params) => api.get(`/production/batches${qs(params)}`),
  getBatch: (id) => api.get(`/production/batches/${id}`),
  reverseBatch: (id, reason) => api.post(`/production/batches/${id}/reverse`, { reason }),
};
