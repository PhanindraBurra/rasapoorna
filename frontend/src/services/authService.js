import { api } from './api';

export const authService = {
  adminLogin: ({ identifier, password }) =>
    api.post('/auth/admin-login', { identifier, password }, { skipAuthRedirect: true }),

  posLogin: ({ username, branch_id, pos_counter_id, pin }) =>
    api.post('/auth/pos-login', { username, branch_id, pos_counter_id, pin }, { skipAuthRedirect: true }),

  logout: () => api.post('/auth/logout', {}, { skipAuthRedirect: true }),

  getMe: () => api.get('/auth/me', { skipAuthRedirect: true }),
};
