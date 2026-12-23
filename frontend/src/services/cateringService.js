import { api } from './api';

function qs(params = {}) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  });
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const cateringService = {
  // Reports
  getDashboard: () => api.get('/catering/reports/dashboard'),
  getUpcomingOrders: () => api.get('/catering/reports/upcoming-orders'),
  getPendingPayments: () => api.get('/catering/reports/pending-payments'),
  getSalesReport: (params) => api.get(`/catering/reports/sales${qs(params)}`),

  // Enquiries
  createEnquiry: (payload) => api.post('/catering/enquiries', payload),
  listEnquiries: (params) => api.get(`/catering/enquiries${qs(params)}`),
  getEnquiry: (id) => api.get(`/catering/enquiries/${id}`),
  updateEnquiryStatus: (id, status, notes) => api.patch(`/catering/enquiries/${id}/status`, { status, notes }),
  addFollowUp: (id, payload) => api.post(`/catering/enquiries/${id}/follow-ups`, payload),

  // Quotations
  createQuotation: (payload) => api.post('/catering/quotations', payload),
  listQuotations: (params) => api.get(`/catering/quotations${qs(params)}`),
  getQuotation: (id) => api.get(`/catering/quotations/${id}`),
  sendQuotation: (id) => api.post(`/catering/quotations/${id}/send`, {}),
  approveQuotation: (id, decision, notes) => api.patch(`/catering/quotations/${id}/approval`, { decision, notes }),

  // Bookings
  createBooking: (payload) => api.post('/catering/bookings', payload),
  listBookings: (params) => api.get(`/catering/bookings${qs(params)}`),
  getBooking: (id) => api.get(`/catering/bookings/${id}`),
  updateBookingStatus: (id, payload) => api.patch(`/catering/bookings/${id}/status`, payload),
  recordPayment: (id, payload) => api.post(`/catering/bookings/${id}/payments`, payload),
  getAdvanceReceipt: (id, paymentId) => api.get(`/catering/bookings/${id}/payments/${paymentId}/receipt`),
  updatePreparation: (id, items) => api.patch(`/catering/bookings/${id}/preparation`, { items }),
  dispatchBooking: (id, payload) => api.post(`/catering/bookings/${id}/dispatch`, payload),
  updateDelivery: (id, payload) => api.patch(`/catering/bookings/${id}/delivery`, payload),
  generateInvoice: (id) => api.post(`/catering/bookings/${id}/invoice`, {}),
};
