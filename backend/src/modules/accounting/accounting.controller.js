const { sendSuccess } = require('../../utils/response');
const accountingService = require('./accounting.service');

async function getDashboard(req, res, next) {
  try {
    const data = await accountingService.getDashboard({
      branchId: req.query.branch_id,
      fromDate: req.query.from_date,
      toDate: req.query.to_date,
    });
    return sendSuccess(res, 200, 'Accounting dashboard loaded.', data);
  } catch (err) { return next(err); }
}

async function listCategories(req, res, next) {
  try {
    const categories = await accountingService.listCategories();
    return sendSuccess(res, 200, 'Account categories retrieved.', { categories });
  } catch (err) { return next(err); }
}

async function listAccounts(req, res, next) {
  try {
    const accounts = await accountingService.listAccounts({
      categoryCode: req.query.category_code,
      subtype: req.query.subtype,
      activeOnly: req.query.active_only === 'true',
    });
    return sendSuccess(res, 200, 'Accounts retrieved.', { accounts });
  } catch (err) { return next(err); }
}

async function getAccountById(req, res, next) {
  try {
    const data = await accountingService.getAccountById(req.params.id);
    return sendSuccess(res, 200, 'Account details retrieved.', data);
  } catch (err) { return next(err); }
}

async function createAccount(req, res, next) {
  try {
    const account = await accountingService.createAccount(req.body);
    return sendSuccess(res, 201, 'Account created.', { account });
  } catch (err) { return next(err); }
}

async function updateAccount(req, res, next) {
  try {
    const account = await accountingService.updateAccount(req.params.id, req.body);
    return sendSuccess(res, 200, 'Account updated.', { account });
  } catch (err) { return next(err); }
}

async function updateAccountStatus(req, res, next) {
  try {
    const account = await accountingService.updateAccountStatus(req.params.id, req.body.is_active);
    return sendSuccess(res, 200, 'Account status updated.', { account });
  } catch (err) { return next(err); }
}

async function createJournal(req, res, next) {
  try {
    const journal = await accountingService.createJournal(req.body, req.user);
    return sendSuccess(res, 201, 'Journal entry created.', { journal });
  } catch (err) { return next(err); }
}

async function listJournals(req, res, next) {
  try {
    const journals = await accountingService.listJournals(req.query);
    return sendSuccess(res, 200, 'Journal entries retrieved.', { journals });
  } catch (err) { return next(err); }
}

async function getJournalById(req, res, next) {
  try {
    const journal = await accountingService.getJournalById(req.params.id);
    return sendSuccess(res, 200, 'Journal entry retrieved.', { journal });
  } catch (err) { return next(err); }
}

async function postJournal(req, res, next) {
  try {
    const journal = await accountingService.postJournal(req.params.id, req.user);
    return sendSuccess(res, 200, 'Journal entry posted.', { journal });
  } catch (err) { return next(err); }
}

async function reverseJournal(req, res, next) {
  try {
    const journal = await accountingService.reverseJournal(req.params.id, req.body?.reason, req.user);
    return sendSuccess(res, 200, 'Journal entry reversed.', { journal });
  } catch (err) { return next(err); }
}

async function createExpense(req, res, next) {
  try {
    const expense = await accountingService.createExpense(req.body, req.user);
    return sendSuccess(res, 201, 'Expense created.', { expense });
  } catch (err) { return next(err); }
}

async function listExpenses(req, res, next) {
  try {
    const expenses = await accountingService.listExpenses(req.query);
    return sendSuccess(res, 200, 'Expenses retrieved.', { expenses });
  } catch (err) { return next(err); }
}

async function getExpenseById(req, res, next) {
  try {
    const expense = await accountingService.getExpenseById(req.params.id);
    return sendSuccess(res, 200, 'Expense retrieved.', { expense });
  } catch (err) { return next(err); }
}

async function updateExpense(req, res, next) {
  try {
    const expense = await accountingService.updateExpense(req.params.id, req.body);
    return sendSuccess(res, 200, 'Expense updated.', { expense });
  } catch (err) { return next(err); }
}

async function submitExpense(req, res, next) {
  try {
    const expense = await accountingService.submitExpense(req.params.id, req.user);
    return sendSuccess(res, 200, 'Expense submitted for approval.', { expense });
  } catch (err) { return next(err); }
}

async function approveExpense(req, res, next) {
  try {
    const expense = await accountingService.approveExpense(req.params.id, req.body || {}, req.user);
    return sendSuccess(res, 200, 'Expense approved.', { expense });
  } catch (err) { return next(err); }
}

async function rejectExpense(req, res, next) {
  try {
    const expense = await accountingService.rejectExpense(req.params.id, req.body?.reason, req.user);
    return sendSuccess(res, 200, 'Expense rejected.', { expense });
  } catch (err) { return next(err); }
}

async function createPaymentVoucher(req, res, next) {
  try {
    const voucher = await accountingService.createPaymentVoucher(req.body, req.user);
    return sendSuccess(res, 201, 'Payment voucher created and posted.', { voucher });
  } catch (err) { return next(err); }
}

async function listPaymentVouchers(req, res, next) {
  try {
    const vouchers = await accountingService.listPaymentVouchers();
    return sendSuccess(res, 200, 'Payment vouchers retrieved.', { vouchers });
  } catch (err) { return next(err); }
}

async function createReceiptVoucher(req, res, next) {
  try {
    const voucher = await accountingService.createReceiptVoucher(req.body, req.user);
    return sendSuccess(res, 201, 'Receipt voucher created and posted.', { voucher });
  } catch (err) { return next(err); }
}

async function listReceiptVouchers(req, res, next) {
  try {
    const vouchers = await accountingService.listReceiptVouchers();
    return sendSuccess(res, 200, 'Receipt vouchers retrieved.', { vouchers });
  } catch (err) { return next(err); }
}

async function getCustomerOutstanding(req, res, next) {
  try {
    const receivables = await accountingService.getCustomerOutstanding();
    return sendSuccess(res, 200, 'Customer outstanding retrieved.', { receivables });
  } catch (err) { return next(err); }
}

async function getSupplierOutstanding(req, res, next) {
  try {
    const payables = await accountingService.getSupplierOutstanding();
    return sendSuccess(res, 200, 'Supplier outstanding retrieved.', { payables });
  } catch (err) { return next(err); }
}

async function recordSupplierPayment(req, res, next) {
  try {
    const payment = await accountingService.recordSupplierPayment(req.body, req.user);
    return sendSuccess(res, 201, 'Supplier payment recorded and posted.', { payment });
  } catch (err) { return next(err); }
}

async function listBankAccounts(req, res, next) {
  try {
    const bankAccounts = await accountingService.listBankAccounts();
    return sendSuccess(res, 200, 'Bank accounts retrieved.', { bankAccounts });
  } catch (err) { return next(err); }
}

async function createBankReconciliation(req, res, next) {
  try {
    const reconciliation = await accountingService.createBankReconciliation(req.body, req.user);
    return sendSuccess(res, 201, 'Bank reconciliation saved.', { reconciliation });
  } catch (err) { return next(err); }
}

async function listBankReconciliations(req, res, next) {
  try {
    const reconciliations = await accountingService.listBankReconciliations();
    return sendSuccess(res, 200, 'Bank reconciliations retrieved.', { reconciliations });
  } catch (err) { return next(err); }
}

async function getTrialBalance(req, res, next) {
  try {
    const report = await accountingService.getTrialBalance({
      fromDate: req.query.from_date, toDate: req.query.to_date, branchId: req.query.branch_id,
    });
    return sendSuccess(res, 200, 'Trial balance generated.', report);
  } catch (err) { return next(err); }
}

async function getProfitAndLoss(req, res, next) {
  try {
    const report = await accountingService.getProfitAndLoss({
      fromDate: req.query.from_date, toDate: req.query.to_date, branchId: req.query.branch_id,
    });
    return sendSuccess(res, 200, 'Profit and loss statement generated.', report);
  } catch (err) { return next(err); }
}

async function getBalanceSheet(req, res, next) {
  try {
    const report = await accountingService.getBalanceSheet({
      toDate: req.query.to_date, branchId: req.query.branch_id,
    });
    return sendSuccess(res, 200, 'Balance sheet generated.', report);
  } catch (err) { return next(err); }
}

async function createContraVoucher(req, res, next) {
  try {
    const voucher = await accountingService.createContraVoucher(req.body, req.user);
    return sendSuccess(res, 201, 'Contra voucher posted.', { voucher });
  } catch (err) { return next(err); }
}

async function listContraVouchers(req, res, next) {
  try {
    const vouchers = await accountingService.listContraVouchers(req.query);
    return sendSuccess(res, 200, 'Contra vouchers retrieved.', { vouchers });
  } catch (err) { return next(err); }
}

async function recordCustomerPayment(req, res, next) {
  try {
    const payment = await accountingService.recordCustomerPayment(req.body, req.user);
    return sendSuccess(res, 201, 'Customer payment collected and posted to AR.', { payment });
  } catch (err) { return next(err); }
}

async function getDayBook(req, res, next) {
  try {
    const report = await accountingService.getDayBook({
      fromDate: req.query.from_date,
      toDate: req.query.to_date,
      branchId: req.query.branch_id,
      sourceType: req.query.source_type,
      accountId: req.query.account_id,
    });
    if (String(req.query.format || '').toLowerCase() === 'csv') {
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const header = ['Date', 'Journal #', 'Reference #', 'Type', 'Account Code', 'Account Name', 'Branch', 'Narration', 'Debit', 'Credit'];
      const lines = report.rows.map((r) => [
        r.entryDate, r.journalNumber, r.referenceNumber || '', r.sourceType || '',
        r.accountCode, r.accountName, r.branchName || '', r.narration || '',
        r.debit.toFixed(2), r.credit.toFixed(2),
      ].map(esc).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="day-book.csv"');
      return res.send([header.join(','), ...lines].join('\n'));
    }
    return sendSuccess(res, 200, 'Day book generated.', report);
  } catch (err) { return next(err); }
}

async function getCustomerPartyLedger(req, res, next) {
  try {
    const report = await accountingService.getCustomerPartyLedger(req.params.customerId, {
      fromDate: req.query.from_date,
      toDate: req.query.to_date,
      branchId: req.query.branch_id,
    });
    if (String(req.query.format || '').toLowerCase() === 'csv') {
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const header = ['Date', 'Journal #', 'Reference #', 'Type', 'Branch', 'Description', 'Debit', 'Credit', 'Balance'];
      const lines = report.entries.map((r) => [
        r.entryDate, r.journalNumber, r.referenceNumber || '', r.sourceType || '',
        r.branchName || '', r.description || '', r.debit.toFixed(2), r.credit.toFixed(2), r.runningBalance.toFixed(2),
      ].map(esc).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="customer-ledger-${report.customer.customerCode}.csv"`);
      return res.send([header.join(','), ...lines].join('\n'));
    }
    return sendSuccess(res, 200, 'Customer party ledger generated.', report);
  } catch (err) { return next(err); }
}

async function getCashBook(req, res, next) {
  try {
    const report = await accountingService.getAccountBook('1010', {
      fromDate: req.query.from_date,
      toDate: req.query.to_date,
      branchId: req.query.branch_id,
      posCounterId: req.query.pos_counter_id,
      cashierUserId: req.query.cashier_user_id,
    });
    if (String(req.query.format || '').toLowerCase() === 'csv') {
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const header = ['Date', 'Journal #', 'Reference #', 'Source', 'Branch', 'Counter', 'User', 'Description', 'Received', 'Paid', 'Running Balance'];
      const lines = report.entries.map((r) => [
        r.entryDate, r.journalNumber, r.referenceNumber || '', r.sourceType || '',
        r.branchName || '', r.counterName || '', r.createdByName || '', r.description || '',
        r.received.toFixed(2), r.paid.toFixed(2), r.runningBalance.toFixed(2),
      ].map(esc).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="cash-book.csv"');
      return res.send([header.join(','), ...lines].join('\n'));
    }
    return sendSuccess(res, 200, 'Cash book generated.', report);
  } catch (err) { return next(err); }
}

async function getBankBook(req, res, next) {
  try {
    const report = await accountingService.getAccountBook(req.query.account_code || '1020', {
      fromDate: req.query.from_date, toDate: req.query.to_date, branchId: req.query.branch_id,
    });
    return sendSuccess(res, 200, 'Bank book generated.', report);
  } catch (err) { return next(err); }
}

async function getExpenseReport(req, res, next) {
  try {
    const expenses = await accountingService.listExpenses(req.query);
    return sendSuccess(res, 200, 'Expense report generated.', { expenses });
  } catch (err) { return next(err); }
}

async function getSalesSummary(req, res, next) {
  try {
    const report = await accountingService.getSalesSummary({
      fromDate: req.query.from_date, toDate: req.query.to_date, branchId: req.query.branch_id,
    });
    return sendSuccess(res, 200, 'Sales summary generated.', report);
  } catch (err) { return next(err); }
}

module.exports = {
  getDashboard,
  listCategories, listAccounts, getAccountById, createAccount, updateAccount, updateAccountStatus,
  createJournal, listJournals, getJournalById, postJournal, reverseJournal,
  createExpense, listExpenses, getExpenseById, updateExpense, submitExpense, approveExpense, rejectExpense,
  createPaymentVoucher, listPaymentVouchers, createReceiptVoucher, listReceiptVouchers,
  createContraVoucher, listContraVouchers, recordCustomerPayment,
  getCustomerOutstanding, getSupplierOutstanding, recordSupplierPayment,
  listBankAccounts, createBankReconciliation, listBankReconciliations,
  getTrialBalance, getProfitAndLoss, getBalanceSheet, getDayBook, getCashBook, getBankBook, getCustomerPartyLedger, getExpenseReport, getSalesSummary,
};
