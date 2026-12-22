import { api } from './api';

export const metaService = {
  getPublicLoginOptions: () => api.get('/meta/public-login-options', { skipAuthRedirect: true }),
  getRoles: () => api.get('/meta/roles'),
  getBranches: () => api.get('/meta/branches'),
  getCounters: (branchId) => api.get(branchId ? `/meta/counters?branch_id=${branchId}` : '/meta/counters'),
  getBrands: () => api.get('/meta/brands'),
  getDashboardSummary: () => api.get('/meta/dashboard-summary'),
};
