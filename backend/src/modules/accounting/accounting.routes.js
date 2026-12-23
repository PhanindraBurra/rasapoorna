const express = require('express');
const accountingController = require('./accounting.controller');
const { authenticate } = require('../../middleware/authMiddleware');
const { requirePermission } = require('../../middleware/rbacMiddleware');

const router = express.Router();
router.use(authenticate);

// Dashboard
router.get('/dashboard', requirePermission('accounting:view'), accountingController.getDashboard);

// Chart of Accounts
router.get('/account-categories', requirePermission('accounting:view'), accountingController.listCategories);
router.post('/accounts', requirePermission('accounting:accounts'), accountingController.createAccount);
router.get('/accounts', requirePermission('accounting:view'), accountingController.listAccounts);
router.get('/accounts/:id', requirePermission('accounting:view'), accountingController.getAccountById);
router.put('/accounts/:id', requirePermission('accounting:accounts'), accountingController.updateAccount);
router.patch('/accounts/:id/status', requirePermission('accounting:accounts'), accountingController.updateAccountStatus);

// Journal Entries
router.post('/journals', requirePermission('accounting:journals'), accountingController.createJournal);
router.get('/journals', requirePermission('accounting:view'), accountingController.listJournals);
router.get('/journals/:id', requirePermission('accounting:view'), accountingController.getJournalById);
router.patch('/journals/:id/post', requirePermission('accounting:journals'), accountingController.postJournal);
router.post('/journals/:id/reverse', requirePermission('accounting:journals'), accountingController.reverseJournal);

// Expenses
router.post('/expenses', requirePermission('accounting:expenses'), accountingController.createExpense);
router.get('/expenses', requirePermission('accounting:view'), accountingController.listExpenses);
router.get('/expenses/:id', requirePermission('accounting:view'), accountingController.getExpenseById);
router.put('/expenses/:id', requirePermission('accounting:expenses'), accountingController.updateExpense);
router.patch('/expenses/:id/submit', requirePermission('accounting:expenses'), accountingController.submitExpense);
router.patch('/expenses/:id/approve', requirePermission('accounting:approve'), accountingController.approveExpense);
router.patch('/expenses/:id/reject', requirePermission('accounting:approve'), accountingController.rejectExpense);

// Vouchers
router.post('/payment-vouchers', requirePermission('accounting:vouchers'), accountingController.createPaymentVoucher);
router.get('/payment-vouchers', requirePermission('accounting:view'), accountingController.listPaymentVouchers);
router.post('/receipt-vouchers', requirePermission('accounting:vouchers'), accountingController.createReceiptVoucher);
router.get('/receipt-vouchers', requirePermission('accounting:view'), accountingController.listReceiptVouchers);
router.post('/contra-vouchers', requirePermission('accounting:contra'), accountingController.createContraVoucher);
router.get('/contra-vouchers', requirePermission('accounting:view'), accountingController.listContraVouchers);

// Receivables & Payables
router.get('/customer-outstanding', requirePermission('accounting:view'), accountingController.getCustomerOutstanding);
router.post('/customer-payments', requirePermission('accounting:vouchers'), accountingController.recordCustomerPayment);
router.get('/supplier-outstanding', requirePermission('accounting:view'), accountingController.getSupplierOutstanding);
router.post('/supplier-payments', requirePermission('accounting:vouchers'), accountingController.recordSupplierPayment);

// Bank Accounts & Reconciliations
router.get('/bank-accounts', requirePermission('accounting:view'), accountingController.listBankAccounts);
router.post('/bank-reconciliations', requirePermission('accounting:reconcile'), accountingController.createBankReconciliation);
router.get('/bank-reconciliations', requirePermission('accounting:view'), accountingController.listBankReconciliations);

// Reports
router.get('/reports/trial-balance', requirePermission('accounting:reports'), accountingController.getTrialBalance);
router.get('/reports/profit-loss', requirePermission('accounting:reports'), accountingController.getProfitAndLoss);
router.get('/reports/balance-sheet', requirePermission('accounting:reports'), accountingController.getBalanceSheet);
router.get('/reports/day-book', requirePermission('accounting:reports'), accountingController.getDayBook);
router.get('/reports/cash-book', requirePermission('accounting:reports'), accountingController.getCashBook);
router.get('/reports/bank-book', requirePermission('accounting:reports'), accountingController.getBankBook);
router.get('/reports/customer-ledger/:customerId', requirePermission('accounting:reports'), accountingController.getCustomerPartyLedger);
router.get('/reports/expenses', requirePermission('accounting:reports'), accountingController.getExpenseReport);
router.get('/reports/customer-outstanding', requirePermission('accounting:reports'), accountingController.getCustomerOutstanding);
router.get('/reports/supplier-outstanding', requirePermission('accounting:reports'), accountingController.getSupplierOutstanding);
router.get('/reports/sales-summary', requirePermission('accounting:reports'), accountingController.getSalesSummary);

module.exports = router;
