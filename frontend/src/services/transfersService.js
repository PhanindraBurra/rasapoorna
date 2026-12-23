import { api } from './api';

function qs(params = {}) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') sp.append(k, String(v));
  });
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const driversService = {
  list: (params) => api.get(`/drivers${qs(params)}`),
  getById: (id) => api.get(`/drivers/${id}`),
  create: (body) => api.post('/drivers', body),
  update: (id, body) => api.put(`/drivers/${id}`, body),
  setStatus: (id, isActive) => api.patch(`/drivers/${id}/status`, { is_active: isActive }),
};

export const transfersService = {
  getDashboard: () => api.get('/stock-transfers/dashboard'),
  list: (params) => api.get(`/stock-transfers${qs(params)}`),
  getById: (id) => api.get(`/stock-transfers/${id}`),
  create: (body) => api.post('/stock-transfers', body),
  prepare: (id) => api.post(`/stock-transfers/${id}/prepare`, {}),
  dispatch: (id, body) => api.post(`/stock-transfers/${id}/dispatch`, body),
  receive: (id, body) => api.post(`/stock-transfers/${id}/receive`, body),
  cancel: (id, reason) => api.post(`/stock-transfers/${id}/cancel`, { reason }),
  getChallan: (id) => api.get(`/stock-transfers/${id}/challan`),
  reprintChallan: (id) => api.post(`/stock-transfers/${id}/challan/reprint`, {}),
  getVehicleMovements: (params) => api.get(`/reports/vehicle-movements${qs(params)}`),
};
