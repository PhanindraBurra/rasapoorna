import { api } from './api';

function qs(params = {}) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  });
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const posService = {
  getDashboard: (params) => api.get(`/pos/dashboard${qs(params)}`),
  getCategories: () => api.get('/pos/categories'),
  getPaymentMethods: () => api.get('/pos/payment-methods'),
  listProducts: (params) => api.get(`/pos/products${qs(params)}`),
  getProductByBarcode: (barcode, branchId) =>
    api.get(`/pos/products/barcode/${encodeURIComponent(barcode)}${qs({ branch_id: branchId })}`),

  // Sessions
  openSession: (payload) => api.post('/pos/sessions/open', payload),
  getCurrentSession: (counterId) => api.get(`/pos/sessions/current${qs({ pos_counter_id: counterId })}`),
  closeSession: (id, payload) => api.post(`/pos/sessions/${id}/close`, payload),
  reopenSession: (id, reason) => api.post(`/pos/sessions/${id}/reopen`, { reason }),
  reviewSession: (id) => api.patch(`/pos/sessions/${id}/review`, {}),
  listSessions: (params) => api.get(`/pos/sessions${qs(params)}`),

  // Bills
  createBill: (payload) => api.post('/pos/bills', payload),
  listBills: (params) => api.get(`/pos/bills${qs(params)}`),
  getBillById: (id) => api.get(`/pos/bills/${id}`),
  getBillByNumber: (num) => api.get(`/pos/bills/number/${encodeURIComponent(num)}`),
  reprintBill: (id, reason) => api.post(`/pos/bills/${id}/reprint`, { reason }),
  cancelBill: (id, reason) => api.patch(`/pos/bills/${id}/cancel`, { reason }),

  // Held Bills
  holdBill: (payload) => api.post('/pos/held-bills', payload),
  listHeldBills: () => api.get('/pos/held-bills'),
  getHeldBill: (id) => api.get(`/pos/held-bills/${id}`),
  deleteHeldBill: (id) => api.delete(`/pos/held-bills/${id}`),

  // Returns
  createReturn: (payload) => api.post('/pos/returns', payload),
  listReturns: () => api.get('/pos/returns'),
};

export const customerService = {
  list: (search) => api.get(`/customers${qs({ search })}`),
  create: (payload) => api.post('/customers', payload),
};
