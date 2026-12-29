import { api } from './api';

export const simpleService = {
  getOverview: (period = 'today', date = '') => {
    const q = new URLSearchParams({ period });
    if (date) q.set('date', date);
    return api.get(`/simple/overview?${q.toString()}`);
  },
  buyRawMaterial: (payload) => api.post('/simple/buy', payload),
  makeSweets: (payload) => api.post('/simple/make', payload),
  sendToShop: (payload) => api.post('/simple/send', payload),

  getMadeFoodForBarcodes: () => api.get('/simple/barcodes/made-food'),
  generateBarcodes: (batchIds) => api.post('/simple/barcodes/generate', { batchIds }),

  getCateringOrders: () => api.get('/simple/catering/orders'),
  createQuickCateringOrder: (payload) => api.post('/simple/catering/quick-order', payload),
  collectCateringBalance: (bookingId, payload) => api.post(`/catering/bookings/${bookingId}/payments`, payload),
  markCateringDelivered: (bookingId) => api.patch(`/catering/bookings/${bookingId}/delivery`, { status: 'DELIVERED' }),

  getPosContext: (counterId) => api.get(`/simple/pos/context${counterId ? `?counter_id=${counterId}` : ''}`),
  createQuickBill: (payload) => api.post('/simple/pos/quick-bill', payload),
  cancelBill: (invoiceId, reason) => api.post(`/pos/bills/${invoiceId}/cancel`, { reason }),

  quickAddItem: (payload) => api.post('/simple/items/quick-add', payload),
};
