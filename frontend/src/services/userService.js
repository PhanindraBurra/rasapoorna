import { api } from './api';

function toQueryString(params = {}) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      qs.set(key, String(value));
    }
  });
  const str = qs.toString();
  return str ? `?${str}` : '';
}

export const userService = {
  list: (filters) => api.get(`/users${toQueryString(filters)}`),
  getById: (id) => api.get(`/users/${id}`),
  create: (payload) => api.post('/users', payload),
  update: (id, payload) => api.put(`/users/${id}`, payload),
  updateStatus: (id, is_active) => api.patch(`/users/${id}/status`, { is_active }),
  resetPin: (id, pin) => api.patch(`/users/${id}/reset-pin`, { pin }),
  resetPassword: (id, password) => api.patch(`/users/${id}/reset-password`, { password }),
  getActivity: (id, params) => api.get(`/users/${id}/activity${toQueryString(params)}`),
};
