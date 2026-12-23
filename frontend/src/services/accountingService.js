import { api } from './api';

function qs(params = {}) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  });
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const accountingService = {
  getDashboard: (params) => api.get(`/accounting/dashboard${qs(params)}`),
  getCategories: () => api.get('/accounting/account-categories'),
  listAccounts: (params) => api.get(`/accounting/accounts${qs(params)}`),
  getAccount: (id) => api.get(`/accounting/accounts/${id}`),
  createAccount: (payload) => api.post('/accounting/accounts', payload),
  updateAccountStatus: (id, is_active) => api.patch(`/accounting/accounts/${id}/status`, { is_active }),

  listJournals: (params) => api.get(`/accounting/journals${qs(params)}`),
  getJournal: (id) => api.get(`/accounting/journals/${id}`),
  createJournal: (payload) => api.post('/accounting/journals', payload),
  postJournal: (id) => api.patch(`/accounting/journals/${id}/post`, {}),
  reverseJournal: (id, reason) => api.post(`/accounting/journals/${id}/reverse`, { reason }),

  listExpenses: (params) => api.get(`/accounting/expenses${qs(params)}`),
  createExpense: (payload) => api.post('/accounting/expenses', payload),
  submitExpense: (id) => api.patch(`/accounting/expenses/${id}/submit`, {}),
  approveExpense: (id, payload) => api.patch(`/accounting/expenses/${id}/approve`, payload || {}),
  rejectExpense: (id, reason) => api.patch(`/accounting/expenses/${id}/reject`, { reason }),

  listPaymentVouchers: () => api.get('/accounting/payment-vouchers'),
  createPaymentVoucher: (payload) => api.post('/accounting/payment-vouchers', payload),
  listReceiptVouchers: () => api.get('/accounting/receipt-vouchers'),
  createReceiptVoucher: (payload) => api.post('/accounting/receipt-vouchers', payload),
  listContraVouchers: (params) => api.get(`/accounting/contra-vouchers${qs(params)}`),
  createContraVoucher: (payload) => api.post('/accounting/contra-vouchers', payload),

  getCustomerOutstanding: () => api.get('/accounting/customer-outstanding'),
  recordCustomerPayment: (payload) => api.post('/accounting/customer-payments', payload),
  getSupplierOutstanding: () => api.get('/accounting/supplier-outstanding'),
  recordSupplierPayment: (payload) => api.post('/accounting/supplier-payments', payload),

  listBankAccounts: () => api.get('/accounting/bank-accounts'),
  listBankReconciliations: () => api.get('/accounting/bank-reconciliations'),
  createBankReconciliation: (payload) => api.post('/accounting/bank-reconciliations', payload),

  getTrialBalance: (params) => api.get(`/accounting/reports/trial-balance${qs(params)}`),
  getProfitAndLoss: (params) => api.get(`/accounting/reports/profit-loss${qs(params)}`),
  getBalanceSheet: (params) => api.get(`/accounting/reports/balance-sheet${qs(params)}`),
  getDayBook: (params) => api.get(`/accounting/reports/day-book${qs(params)}`),
  getCashBook: (params) => api.get(`/accounting/reports/cash-book${qs(params)}`),
  getBankBook: (params) => api.get(`/accounting/reports/bank-book${qs(params)}`),
  getCustomerLedger: (customerId, params) => api.get(`/accounting/reports/customer-ledger/${customerId}${qs(params)}`),
  getSalesSummary: (params) => api.get(`/accounting/reports/sales-summary${qs(params)}`),
};
