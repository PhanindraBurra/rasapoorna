import { api } from './api';

function qs(params = {}) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') sp.append(k, String(v));
  });
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const barcodesService = {
  getDashboard: () => api.get('/barcodes/dashboard'),
  list: (params) => api.get(`/barcodes${qs(params)}`),
  getById: (id) => api.get(`/barcodes/${id}`),
  getLabelData: (id) => api.get(`/barcodes/${id}/label-data`),
  listBatches: () => api.get('/barcodes/batches'),
  lookup: (barcode, params) => api.get(`/barcodes/lookup/${encodeURIComponent(barcode)}${qs(params)}`),
  generate: (body) => api.post('/barcodes/generate', body),
  bulkGenerate: (batchIds) => api.post('/barcodes/bulk-generate', { batch_ids: batchIds }),
  printRequest: (body) => api.post('/barcodes/print-request', body),
  reprint: (id, body) => api.post(`/barcodes/${id}/reprint`, body),
  regenerate: (id, reason) => api.post(`/barcodes/${id}/regenerate`, { reason }),
  getPrintHistory: (barcodeId) => api.get(`/barcodes/print-history${qs({ barcode_id: barcodeId })}`),
};
