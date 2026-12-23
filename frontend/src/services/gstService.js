import { api } from './api';

export function buildQs(params = {}) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  });
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const gstService = {
  getDashboard: (params) => api.get(`/gst/dashboard${buildQs(params)}`),
  getGstr1: (params) => api.get(`/gst/gstr1${buildQs(params)}`),
  getGstr3b: (params) => api.get(`/gst/gstr3b${buildQs(params)}`),
  getHsnSummary: (params) => api.get(`/gst/hsn-summary${buildQs(params)}`),
  getDocumentRegister: (params) => api.get(`/gst/document-register${buildQs(params)}`),
  getBranchBrand: (params) => api.get(`/gst/analytics/branch-brand${buildQs(params)}`),
  getBranchItem: (params) => api.get(`/gst/analytics/branch-item${buildQs(params)}`),
  getBranchPaymentMode: (params) => api.get(`/gst/analytics/branch-payment-mode${buildQs(params)}`),
  exportUrl: (endpoint, params = {}, format = 'csv') => `/api${endpoint}${buildQs({ ...params, format })}`,
};
