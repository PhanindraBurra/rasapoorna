import { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard, ListTree, BookOpenText, Wallet, FileSpreadsheet,
  Landmark, ArrowLeftRight, Plus, CheckCircle2, RotateCcw, Printer,
} from 'lucide-react';
import AppLayout from '../components/AppLayout';
import Modal from '../components/Modal';
import ToastContainer from '../components/Toast';
import { accountingService } from '../services/accountingService';
import { posService } from '../services/posService';
import { metaService } from '../services/metaService';
import { formatDate } from '../utils/validation';

function fmt(n) {
  return `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function AccountingPage() {
  const [tab, setTab] = useState('dashboard'); // dashboard | accounts | journals | expenses | vouchers | outstanding | bank | reports
  const [toasts, setToasts] = useState([]);

  const [dashboard, setDashboard] = useState(null);
  const [categories, setCategories] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [branches, setBranches] = useState([]);
  const [paymentMethods, setPaymentMethods] = useState([]);

  const [journals, setJournals] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [paymentVouchers, setPaymentVouchers] = useState([]);
  const [receiptVouchers, setReceiptVouchers] = useState([]);
  const [contraVouchers, setContraVouchers] = useState([]);
  const [receivables, setReceivables] = useState([]);
  const [payables, setPayables] = useState([]);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [reconciliations, setReconciliations] = useState([]);

  // Reports
  const [reportType, setReportType] = useState('trial-balance');
  const [reportData, setReportData] = useState(null);

  // Modals
  const [accModal, setAccModal] = useState(false);
  const [accForm, setAccForm] = useState({ account_code: '', account_name: '', category_id: '', account_subtype: 'EXPENSE', description: '' });
  const [accountDetail, setAccountDetail] = useState(null);
  const [journalDetail, setJournalDetail] = useState(null);

  const [dashFilter, setDashFilter] = useState({ branch_id: '', from_date: '', to_date: '' });

  const [jrnModal, setJrnModal] = useState(false);
  const [jrnForm, setJrnForm] = useState({ description: '', entry_date: new Date().toISOString().slice(0, 10), post_immediately: true, lines: [{ account_id: '', debit_amount: '', credit_amount: '' }, { account_id: '', debit_amount: '', credit_amount: '' }] });

  const [expModal, setExpModal] = useState(false);
  const [expForm, setExpForm] = useState({ account_id: '', branch_id: '', amount: '', tax_amount: '0', description: '', expense_date: new Date().toISOString().slice(0, 10) });

  const [voucherModal, setVoucherModal] = useState(null); // 'payment' | 'receipt'
  const [vForm, setVForm] = useState({ party: '', debit_account_id: '', credit_account_id: '', payment_method_id: '', amount: '', description: '' });

  const [supPayModal, setSupPayModal] = useState(null);
  const [supPayAmt, setSupPayAmt] = useState('');

  const [custPayModal, setCustPayModal] = useState(null);
  const [custPayForm, setCustPayForm] = useState({ amount: '', payment_method_code: 'CASH', reference_number: '', notes: '' });

  const [contraModal, setContraModal] = useState(false);
  const [contraForm, setContraForm] = useState({ from_account_id: '', to_account_id: '', branch_id: '', amount: '', narration: '', voucher_date: new Date().toISOString().slice(0, 10), reference_number: '' });

  const [recModal, setRecModal] = useState(false);
  const [recForm, setRecForm] = useState({ bank_account_id: '', statement_start_date: new Date().toISOString().slice(0, 10), statement_end_date: new Date().toISOString().slice(0, 10), opening_balance: '0', closing_balance: '0', notes: '' });

  const pushToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((p) => [...p, { id, message, type }]);
    setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 3500);
  }, []);

  const loadBase = useCallback(async () => {
    try {
      const [cRes, aRes, bRes, pmRes] = await Promise.all([
        accountingService.getCategories(),
        accountingService.listAccounts(),
        metaService.getBranches(),
        posService.getPaymentMethods(),
      ]);
      setCategories(cRes.data?.categories || []);
      setAccounts(aRes.data?.accounts || []);
      setBranches(bRes.data?.branches || []);
      setPaymentMethods(pmRes.data?.paymentMethods || []);
    } catch (err) {
      pushToast(err.message || 'Failed to load accounting metadata.', 'error');
    }
  }, [pushToast]);

  const loadTab = useCallback(async () => {
    try {
      if (tab === 'dashboard') {
        const r = await accountingService.getDashboard(dashFilter);
        setDashboard(r.data);
      } else if (tab === 'accounts') {
        const r = await accountingService.listAccounts();
        setAccounts(r.data?.accounts || []);
      } else if (tab === 'journals') {
        const r = await accountingService.listJournals();
        setJournals(r.data?.journals || []);
      } else if (tab === 'expenses') {
        const r = await accountingService.listExpenses();
        setExpenses(r.data?.expenses || []);
      } else if (tab === 'vouchers') {
        const [pv, rv, cv] = await Promise.all([
          accountingService.listPaymentVouchers(),
          accountingService.listReceiptVouchers(),
          accountingService.listContraVouchers(),
        ]);
        setPaymentVouchers(pv.data?.vouchers || []);
        setReceiptVouchers(rv.data?.vouchers || []);
        setContraVouchers(cv.data?.vouchers || []);
      } else if (tab === 'outstanding') {
        const [cr, sp] = await Promise.all([accountingService.getCustomerOutstanding(), accountingService.getSupplierOutstanding()]);
        setReceivables(cr.data?.receivables || []);
        setPayables(sp.data?.payables || []);
      } else if (tab === 'bank') {
        const [ba, br] = await Promise.all([accountingService.listBankAccounts(), accountingService.listBankReconciliations()]);
        setBankAccounts(ba.data?.bankAccounts || []);
        setReconciliations(br.data?.reconciliations || []);
      }
    } catch (err) {
      pushToast(err.message || 'Failed to load data.', 'error');
    }
  }, [tab, dashFilter, pushToast]);

  const loadReport = useCallback(async (type) => {
    try {
      let r;
      if (type === 'trial-balance') r = await accountingService.getTrialBalance();
      else if (type === 'profit-loss') r = await accountingService.getProfitAndLoss();
      else if (type === 'balance-sheet') r = await accountingService.getBalanceSheet();
      else if (type === 'cash-book') r = await accountingService.getCashBook();
      else if (type === 'bank-book') r = await accountingService.getBankBook();
      else if (type === 'sales-summary') r = await accountingService.getSalesSummary();
      setReportData(r?.data || null);
    } catch (err) {
      pushToast(err.message, 'error');
    }
  }, [pushToast]);

  useEffect(() => { loadBase(); }, [loadBase]);
  useEffect(() => { loadTab(); }, [loadTab]);
  useEffect(() => { if (tab === 'reports') loadReport(reportType); }, [tab, reportType, loadReport]);

  const handleCreateAccount = async (e) => {
    e.preventDefault();
    try {
      await accountingService.createAccount({ ...accForm, category_id: Number(accForm.category_id) });
      setAccModal(false);
      pushToast('Ledger account created.');
      loadTab(); loadBase();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const handleCreateJournal = async (e) => {
    e.preventDefault();
    try {
      await accountingService.createJournal({
        ...jrnForm,
        lines: jrnForm.lines.map((l) => ({
          account_id: Number(l.account_id),
          debit_amount: Number(l.debit_amount) || 0,
          credit_amount: Number(l.credit_amount) || 0,
        })),
      });
      setJrnModal(false);
      pushToast('Journal entry saved.');
      loadTab();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const handleCreateExpense = async (e) => {
    e.preventDefault();
    try {
      await accountingService.createExpense({
        ...expForm,
        account_id: Number(expForm.account_id),
        branch_id: Number(expForm.branch_id),
        amount: Number(expForm.amount),
        tax_amount: Number(expForm.tax_amount) || 0,
      });
      setExpModal(false);
      pushToast('Expense drafted.');
      loadTab();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const handleCreateVoucher = async (e) => {
    e.preventDefault();
    try {
      const common = {
        debit_account_id: Number(vForm.debit_account_id),
        credit_account_id: Number(vForm.credit_account_id),
        payment_method_id: Number(vForm.payment_method_id),
        amount: Number(vForm.amount),
        description: vForm.description,
      };
      if (voucherModal === 'payment') {
        await accountingService.createPaymentVoucher({ ...common, paid_to: vForm.party });
        pushToast('Payment voucher posted.');
      } else {
        await accountingService.createReceiptVoucher({ ...common, received_from: vForm.party });
        pushToast('Receipt voucher posted.');
      }
      setVoucherModal(null);
      loadTab();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const handleSupplierPayment = async (e) => {
    e.preventDefault();
    try {
      await accountingService.recordSupplierPayment({
        purchase_invoice_id: supPayModal.id,
        amount: Number(supPayAmt),
        payment_method_code: 'BANK_TRANSFER',
      });
      setSupPayModal(null);
      pushToast('Supplier payment posted to ledger.');
      loadTab();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const handleReconcile = async (e) => {
    e.preventDefault();
    try {
      await accountingService.createBankReconciliation({
        ...recForm,
        bank_account_id: Number(recForm.bank_account_id),
        opening_balance: Number(recForm.opening_balance),
        closing_balance: Number(recForm.closing_balance),
      });
      setRecModal(false);
      pushToast('Bank reconciliation recorded.');
      loadTab();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const jrnDebitSum = jrnForm.lines.reduce((s, l) => s + (Number(l.debit_amount) || 0), 0);
  const jrnCreditSum = jrnForm.lines.reduce((s, l) => s + (Number(l.credit_amount) || 0), 0);

  return (
    <AppLayout title="Accounting & Finance">
      <div className="page-header no-print">
        <div>
          <h1>Double-Entry Accounting</h1>
          <p>Centralized ledgers, auto-posted POS &amp; Catering entries, expenses, vouchers, payables, and financial statements.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary" onClick={() => setExpModal(true)}><Wallet size={16} /> Add Expense</button>
          <button type="button" className="btn btn-primary" onClick={() => setJrnModal(true)}><Plus size={16} /> New Journal</button>
        </div>
      </div>

      <div className="tab-bar no-print">
        <button type="button" className={`tab-btn ${tab === 'dashboard' ? 'active' : ''}`} onClick={() => setTab('dashboard')}><LayoutDashboard size={16} /> Dashboard</button>
        <button type="button" className={`tab-btn ${tab === 'accounts' ? 'active' : ''}`} onClick={() => setTab('accounts')}><ListTree size={16} /> Chart of Accounts</button>
        <button type="button" className={`tab-btn ${tab === 'journals' ? 'active' : ''}`} onClick={() => setTab('journals')}><BookOpenText size={16} /> Journals</button>
        <button type="button" className={`tab-btn ${tab === 'expenses' ? 'active' : ''}`} onClick={() => setTab('expenses')}><Wallet size={16} /> Expenses</button>
        <button type="button" className={`tab-btn ${tab === 'vouchers' ? 'active' : ''}`} onClick={() => setTab('vouchers')}><ArrowLeftRight size={16} /> Vouchers</button>
        <button type="button" className={`tab-btn ${tab === 'outstanding' ? 'active' : ''}`} onClick={() => setTab('outstanding')}><FileSpreadsheet size={16} /> AR / AP</button>
        <button type="button" className={`tab-btn ${tab === 'bank' ? 'active' : ''}`} onClick={() => setTab('bank')}><Landmark size={16} /> Bank &amp; Recon</button>
        <button type="button" className={`tab-btn ${tab === 'reports' ? 'active' : ''}`} onClick={() => setTab('reports')}><Printer size={16} /> Financial Reports</button>
      </div>

      {tab === 'dashboard' && dashboard && (
        <>
          <div className="card no-print" style={{ marginBottom: 18 }}>
            <div className="filters-bar" style={{ gridTemplateColumns: '1fr 1fr 1fr auto', borderBottom: 'none' }}>
              <select className="select" value={dashFilter.branch_id} onChange={(e) => setDashFilter((p) => ({ ...p, branch_id: e.target.value }))}>
                <option value="">All Branches</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.branchName}</option>)}
              </select>
              <input type="date" className="input" value={dashFilter.from_date} onChange={(e) => setDashFilter((p) => ({ ...p, from_date: e.target.value }))} />
              <input type="date" className="input" value={dashFilter.to_date} onChange={(e) => setDashFilter((p) => ({ ...p, to_date: e.target.value }))} />
              <button type="button" className="btn btn-secondary" onClick={() => setDashFilter({ branch_id: '', from_date: '', to_date: '' })}>Reset</button>
            </div>
          </div>
          <div className="stats-grid">
            <div className="stat-card"><div><div className="stat-label">Total Income</div><div className="stat-value money" style={{ fontSize: '1.35rem', color: 'var(--success-text)' }}>{fmt(dashboard.totalIncome)}</div></div></div>
            <div className="stat-card"><div><div className="stat-label">Total Expenses</div><div className="stat-value money" style={{ fontSize: '1.35rem', color: 'var(--danger-text)' }}>{fmt(dashboard.totalExpenses)}</div></div></div>
            <div className="stat-card"><div><div className="stat-label">Net Profit / Loss</div><div className="stat-value money" style={{ fontSize: '1.35rem' }}>{fmt(dashboard.netProfit)}</div></div></div>
            <div className="stat-card"><div><div className="stat-label">Cash Balance (1010)</div><div className="stat-value money" style={{ fontSize: '1.35rem' }}>{fmt(dashboard.cashBalance)}</div></div></div>
            <div className="stat-card"><div><div className="stat-label">Bank Balance (1020)</div><div className="stat-value money" style={{ fontSize: '1.35rem' }}>{fmt(dashboard.bankBalance)}</div></div></div>
            <div className="stat-card"><div><div className="stat-label">Customer Receivables</div><div className="stat-value money" style={{ fontSize: '1.35rem' }}>{fmt(dashboard.customerReceivables)}</div></div></div>
            <div className="stat-card"><div><div className="stat-label">Supplier Payables</div><div className="stat-value money" style={{ fontSize: '1.35rem' }}>{fmt(dashboard.supplierPayables)}</div></div></div>
            <div className="stat-card"><div><div className="stat-label">Total Purchases</div><div className="stat-value money" style={{ fontSize: '1.35rem' }}>{fmt(dashboard.totalPurchaseValue)}</div></div></div>
          </div>

          <div className="dashboard-grid">
            <div className="card">
              <div className="card-header"><strong>Recent Posted Journal Entries</strong></div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Journal #</th><th>Date</th><th>Description</th><th>Source</th><th className="text-right">Amount</th></tr></thead>
                  <tbody>
                    {dashboard.recentTransactions.length === 0 ? <tr><td colSpan={5} className="empty-state">No journal entries yet.</td></tr> : dashboard.recentTransactions.map((t) => (
                      <tr key={t.id}><td><strong>{t.journalNumber}</strong></td><td>{formatDate(t.entryDate)}</td><td>{t.description}</td><td><span className="badge badge-neutral">{t.sourceType}</span></td><td className="text-right money">{fmt(t.amount)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="card">
              <div className="card-header"><strong>Branch Sales Summary</strong></div>
              <div className="card-body">
                {dashboard.branchSummary.map((b) => (
                  <div key={b.branchName} className="activity-item">
                    <strong>{b.branchName}</strong>
                    <span className="money"><strong>{fmt(b.salesTotal)}</strong></span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {tab === 'accounts' && (
        <div className="card">
          <div className="card-header">
            <strong>Chart of Accounts</strong>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setAccModal(true)}><Plus size={14} /> Add Account</button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Code</th><th>Account Name</th><th>Category</th><th>Subtype</th><th className="text-right">Balance</th><th>Status</th></tr></thead>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.id} style={{ cursor: 'pointer' }} onClick={async () => {
                    try {
                      const r = await accountingService.getAccount(a.id);
                      setAccountDetail(r.data);
                    } catch (err) { pushToast(err.message, 'error'); }
                  }}>
                    <td><strong>{a.accountCode}</strong></td>
                    <td>{a.accountName}</td>
                    <td><span className="badge badge-neutral">{a.categoryCode}</span></td>
                    <td>{a.accountSubtype}</td>
                    <td className="text-right money"><strong>{fmt(a.balance)}</strong></td>
                    <td><span className={`badge ${a.isActive ? 'badge-success' : 'badge-danger'}`}>{a.isActive ? 'Active' : 'Inactive'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'journals' && (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Journal #</th><th>Date</th><th>Description</th><th>Source</th><th className="text-right">Debit</th><th className="text-right">Credit</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {journals.length === 0 ? <tr><td colSpan={8} className="empty-state">No journal entries yet.</td></tr> : journals.map((j) => (
                  <tr key={j.id}>
                    <td>
                      <button type="button" className="link-btn" onClick={async () => {
                        try {
                          const r = await accountingService.getJournal(j.id);
                          setJournalDetail(r.data.journal);
                        } catch (err) { pushToast(err.message, 'error'); }
                      }}><strong>{j.journalNumber}</strong></button>
                    </td>
                    <td>{formatDate(j.entryDate)}</td>
                    <td>{j.description}</td>
                    <td><span className="badge badge-neutral">{j.sourceType}</span></td>
                    <td className="text-right money">{fmt(j.totalDebit)}</td>
                    <td className="text-right money">{fmt(j.totalCredit)}</td>
                    <td><span className={`badge ${j.status === 'POSTED' ? 'badge-success' : j.status === 'REVERSED' ? 'badge-danger' : 'badge-warning'}`}>{j.status}</span></td>
                    <td className="text-right">
                      {j.status === 'DRAFT' && <button type="button" className="btn btn-primary btn-sm" onClick={async () => { await accountingService.postJournal(j.id); pushToast('Posted.'); loadTab(); }}>Post</button>}
                      {j.status === 'POSTED' && j.sourceType !== 'REVERSAL' && (
                        <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--danger-text)' }} onClick={async () => {
                          await accountingService.reverseJournal(j.id, 'Manual reversal'); pushToast('Journal reversed.'); loadTab();
                        }}><RotateCcw size={13} /> Reverse</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'expenses' && (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Expense #</th><th>Date</th><th>Account</th><th>Branch</th><th>Description</th><th className="text-right">Total</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {expenses.length === 0 ? <tr><td colSpan={8} className="empty-state">No expenses recorded yet.</td></tr> : expenses.map((e) => (
                  <tr key={e.id}>
                    <td><strong>{e.expenseNumber}</strong></td>
                    <td>{formatDate(e.expenseDate)}</td>
                    <td>{e.expenseAccountName}</td>
                    <td>{e.branchName}</td>
                    <td>{e.description}</td>
                    <td className="text-right money"><strong>{fmt(e.totalAmount)}</strong></td>
                    <td><span className={`badge ${e.status === 'PAID' || e.status === 'APPROVED' ? 'badge-success' : e.status === 'REJECTED' ? 'badge-danger' : 'badge-warning'}`}>{e.status}</span></td>
                    <td className="text-right">
                      <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
                        {['DRAFT','REJECTED'].includes(e.status) && <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { await accountingService.submitExpense(e.id); pushToast('Submitted.'); loadTab(); }}>Submit</button>}
                        {e.status === 'SUBMITTED' && (
                          <>
                            <button type="button" className="btn btn-primary btn-sm" onClick={async () => { await accountingService.approveExpense(e.id, { mark_paid: true }); pushToast('Approved & posted.'); loadTab(); }}><CheckCircle2 size={13} /> Approve &amp; Pay</button>
                            <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--danger-text)' }} onClick={async () => { await accountingService.rejectExpense(e.id, 'Rejected by reviewer'); pushToast('Rejected.'); loadTab(); }}>Reject</button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'vouchers' && (
        <div className="form-stack">
          <div className="split-2">
            <div className="card">
              <div className="card-header"><strong>Payment Vouchers</strong><button type="button" className="btn btn-primary btn-sm" onClick={() => setVoucherModal('payment')}>+ Payment</button></div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Voucher</th><th>Paid To</th><th>Account</th><th className="text-right">Amount</th></tr></thead>
                  <tbody>{paymentVouchers.length === 0 ? <tr><td colSpan={4} className="empty-state">No payment vouchers.</td></tr> : paymentVouchers.map((v) => <tr key={v.id}><td><strong>{v.voucher_number}</strong></td><td>{v.paid_to}</td><td>{v.debit_account_name}</td><td className="text-right money">{fmt(v.amount)}</td></tr>)}</tbody>
                </table>
              </div>
            </div>
            <div className="card">
              <div className="card-header"><strong>Receipt Vouchers</strong><button type="button" className="btn btn-primary btn-sm" onClick={() => setVoucherModal('receipt')}>+ Receipt</button></div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Voucher</th><th>Received From</th><th>Account</th><th className="text-right">Amount</th></tr></thead>
                  <tbody>{receiptVouchers.length === 0 ? <tr><td colSpan={4} className="empty-state">No receipt vouchers.</td></tr> : receiptVouchers.map((v) => <tr key={v.id}><td><strong>{v.voucher_number}</strong></td><td>{v.received_from}</td><td>{v.credit_account_name}</td><td className="text-right money">{fmt(v.amount)}</td></tr>)}</tbody>
                </table>
              </div>
            </div>
          </div>
          <div className="card">
            <div className="card-header">
              <strong><ArrowLeftRight size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />Contra Vouchers (Cash ↔ Bank Transfers)</strong>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => {
                const cashBank = accounts.filter((a) => ['CASH', 'BANK'].includes(a.accountSubtype) && a.isActive);
                setContraForm({ from_account_id: String(cashBank[0]?.id || ''), to_account_id: String(cashBank[1]?.id || ''), branch_id: String(branches[0]?.id || ''), amount: '', narration: '', voucher_date: new Date().toISOString().slice(0, 10), reference_number: '' });
                setContraModal(true);
              }}>+ Contra Voucher</button>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Voucher #</th><th>Date</th><th>From Account</th><th>To Account</th><th>Narration</th><th>Journal #</th><th className="text-right">Amount</th></tr></thead>
                <tbody>{contraVouchers.length === 0 ? <tr><td colSpan={7} className="empty-state">No contra vouchers yet.</td></tr> : contraVouchers.map((v) => (
                  <tr key={v.id}><td><strong>{v.voucherNumber}</strong></td><td>{formatDate(v.voucherDate)}</td><td>{v.fromAccountName}</td><td>{v.toAccountName}</td><td>{v.narration}</td><td>{v.journalNumber || '—'}</td><td className="text-right money"><strong>{fmt(v.amount)}</strong></td></tr>
                ))}</tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'outstanding' && (
        <div className="split-2">
          <div className="card">
            <div className="card-header"><strong>Customer Receivables (1100 AR)</strong></div>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Invoice</th><th>Customer</th><th className="text-right">Balance</th><th className="text-right">Collect</th></tr></thead>
                <tbody>{receivables.length === 0 ? <tr><td colSpan={4} className="empty-state">No customer dues.</td></tr> : receivables.map((r) => (
                  <tr key={r.id}>
                    <td><strong>{r.invoiceNumber}</strong><div className="user-cell-sub">Inv: {fmt(r.invoiceAmount)}</div></td>
                    <td>{r.customerName}</td>
                    <td className="text-right money" style={{ color: 'var(--danger-text)' }}><strong>{fmt(r.balanceAmount)}</strong></td>
                    <td className="text-right"><button type="button" className="btn btn-primary btn-sm" onClick={() => { setCustPayModal(r); setCustPayForm({ amount: String(r.balanceAmount), payment_method_code: 'CASH', reference_number: '', notes: '' }); }}>Collect</button></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </div>
          <div className="card">
            <div className="card-header"><strong>Supplier Payables</strong></div>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Invoice</th><th>Supplier</th><th className="text-right">Balance</th><th className="text-right">Pay</th></tr></thead>
                <tbody>{payables.length === 0 ? <tr><td colSpan={4} className="empty-state">No supplier invoices.</td></tr> : payables.map((p) => <tr key={p.id}><td><strong>{p.invoiceNumber}</strong></td><td>{p.supplierName}</td><td className="text-right money"><strong>{fmt(p.balanceAmount)}</strong></td><td className="text-right">{p.balanceAmount > 0 ? <button type="button" className="btn btn-primary btn-sm" onClick={() => { setSupPayModal(p); setSupPayAmt(String(p.balanceAmount)); }}>Pay</button> : <span className="badge badge-success">Paid</span>}</td></tr>)}</tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'bank' && (
        <div className="split-2">
          <div className="card">
            <div className="card-header"><strong>Bank Accounts</strong></div>
            <div className="card-body">
              {bankAccounts.map((b) => (
                <div key={b.id} className="activity-item">
                  <div><strong>{b.bankName}</strong><div className="user-cell-sub">{b.accountNumberMasked} · IFSC {b.ifscCode}</div></div>
                  <strong className="money">{fmt(b.balance)}</strong>
                </div>
              ))}
            </div>
          </div>
          <div className="card">
            <div className="card-header"><strong>Bank Reconciliations</strong><button type="button" className="btn btn-primary btn-sm" onClick={() => { setRecForm((p) => ({ ...p, bank_account_id: bankAccounts[0] ? String(bankAccounts[0].id) : '' })); setRecModal(true); }}>+ Reconcile</button></div>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Ref</th><th>Period</th><th className="text-right">Stmt / Sys</th><th>Status</th></tr></thead>
                <tbody>{reconciliations.length === 0 ? <tr><td colSpan={4} className="empty-state">No reconciliations yet.</td></tr> : reconciliations.map((r) => <tr key={r.id}><td><strong>{r.reconciliation_number}</strong></td><td>{formatDate(r.statement_end_date)}</td><td className="text-right money">{fmt(r.closing_balance)} / {fmt(r.system_closing_balance)}</td><td><span className={`badge ${r.status === 'RECONCILED' ? 'badge-success' : 'badge-warning'}`}>{r.status}</span></td></tr>)}</tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'reports' && (
        <div className="card">
          <div className="card-header no-print">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {[
                ['trial-balance', 'Trial Balance'],
                ['profit-loss', 'Profit & Loss'],
                ['balance-sheet', 'Balance Sheet'],
                ['cash-book', 'Cash Book'],
                ['bank-book', 'Bank Book'],
                ['sales-summary', 'Sales Summary'],
              ].map(([k, label]) => (
                <button key={k} type="button" className={`btn btn-sm ${reportType === k ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setReportType(k)}>{label}</button>
              ))}
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => window.print()}><Printer size={14} /> Print</button>
          </div>
          <div className="card-body">
            {reportType === 'trial-balance' && reportData && (
              <>
                <div style={{ marginBottom: 12 }}><strong>Trial Balance</strong> — <span className={`badge ${reportData.isBalanced ? 'badge-success' : 'badge-danger'}`}>{reportData.isBalanced ? 'Balanced' : 'Unbalanced'}</span></div>
                <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Code</th><th>Account</th><th className="text-right">Debit</th><th className="text-right">Credit</th></tr></thead>
                  <tbody>
                    {(reportData.rows || []).map((r) => <tr key={r.accountId}><td>{r.accountCode}</td><td>{r.accountName}</td><td className="text-right money">{r.debitBalance ? fmt(r.debitBalance) : '—'}</td><td className="text-right money">{r.creditBalance ? fmt(r.creditBalance) : '—'}</td></tr>)}
                    <tr><td colSpan={2}><strong>Total</strong></td><td className="text-right money"><strong>{fmt(reportData.totalDebit)}</strong></td><td className="text-right money"><strong>{fmt(reportData.totalCredit)}</strong></td></tr>
                  </tbody>
                </table>
                </div>
              </>
            )}
            {reportType === 'profit-loss' && reportData && (
              <div className="totals-box" style={{ background: 'transparent', border: 'none' }}>
                <div className="totals-row"><span>Total Income</span><strong className="money">{fmt(reportData.totalIncome)}</strong></div>
                <div className="totals-row"><span>Cost of Goods Sold</span><strong className="money">{fmt(reportData.totalCogs)}</strong></div>
                <div className="totals-row"><span>Gross Profit</span><strong className="money">{fmt(reportData.grossProfit)}</strong></div>
                <div className="totals-row"><span>Operating Expenses</span><strong className="money">{fmt(reportData.totalExpenses)}</strong></div>
                <div className="totals-row grand"><span>Net Profit / Loss</span><strong className="money">{fmt(reportData.netProfit)}</strong></div>
              </div>
            )}
            {reportType === 'balance-sheet' && reportData && (
              <div className="form-stack">
                <div><strong>Balance Sheet</strong> — <span className={`badge ${reportData.isBalanced ? 'badge-success' : 'badge-danger'}`}>{reportData.isBalanced ? 'Balanced' : 'Unbalanced'}</span></div>
                <div className="split-2">
                  <div><strong>Assets ({fmt(reportData.totalAssets)})</strong>{(reportData.assets || []).map((a) => <div key={a.accountCode} className="activity-item"><span>{a.accountName}</span><span className="money">{fmt(a.amount)}</span></div>)}</div>
                  <div><strong>Liabilities + Equity ({fmt(reportData.totalLiabilitiesAndEquity)})</strong>{[...(reportData.liabilities || []), ...(reportData.equity || [])].map((a) => <div key={a.accountCode} className="activity-item"><span>{a.accountName}</span><span className="money">{fmt(a.amount)}</span></div>)}</div>
                </div>
              </div>
            )}
            {(reportType === 'cash-book' || reportType === 'bank-book') && reportData && (
              <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Date</th><th>Journal</th><th>Description</th><th className="text-right">Received</th><th className="text-right">Paid</th><th className="text-right">Balance</th></tr></thead>
                <tbody>
                  {(reportData.entries || []).length === 0 ? <tr><td colSpan={6} className="empty-state">No entries.</td></tr> : reportData.entries.map((e, i) => (
                    <tr key={i}><td>{formatDate(e.entryDate)}</td><td>{e.journalNumber}</td><td>{e.description}</td><td className="text-right money">{e.received ? fmt(e.received) : '—'}</td><td className="text-right money">{e.paid ? fmt(e.paid) : '—'}</td><td className="text-right money"><strong>{fmt(e.runningBalance)}</strong></td></tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
            {reportType === 'sales-summary' && reportData && (
              <div className="split-2">
                <div><strong>By Branch &amp; Source</strong>{(reportData.byBranchAndSource || []).map((r, i) => <div key={i} className="activity-item"><span>{r.branchName} · {r.sourceType} ({r.billCount})</span><strong className="money">{fmt(r.total)}</strong></div>)}</div>
                <div><strong>By Payment Method</strong>{(reportData.byPaymentMethod || []).map((r, i) => <div key={i} className="activity-item"><span>{r.methodCode}</span><strong className="money">{fmt(r.total)}</strong></div>)}</div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modals */}
      <Modal isOpen={accModal} onClose={() => setAccModal(false)} title="Create Ledger Account" size="sm"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setAccModal(false)}>Cancel</button><button type="submit" form="acc-form" className="btn btn-primary">Create</button></>}>
        <form id="acc-form" className="form-stack" onSubmit={handleCreateAccount}>
          <div className="field"><label className="field-label">Account Code *</label><input className="input" value={accForm.account_code} onChange={(e) => setAccForm((p) => ({ ...p, account_code: e.target.value }))} placeholder="e.g., 5120" required /></div>
          <div className="field"><label className="field-label">Account Name *</label><input className="input" value={accForm.account_name} onChange={(e) => setAccForm((p) => ({ ...p, account_name: e.target.value }))} required /></div>
          <div className="field"><label className="field-label">Category *</label><select className="select" value={accForm.category_id} onChange={(e) => setAccForm((p) => ({ ...p, category_id: e.target.value }))} required><option value="">Select</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.category_name}</option>)}</select></div>
        </form>
      </Modal>

      <Modal isOpen={jrnModal} onClose={() => setJrnModal(false)} title="New Journal Entry"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setJrnModal(false)}>Cancel</button><button type="submit" form="jrn-form" className="btn btn-primary">Save Journal</button></>}>
        <form id="jrn-form" className="form-stack" onSubmit={handleCreateJournal}>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Date *</label><input type="date" className="input" value={jrnForm.entry_date} onChange={(e) => setJrnForm((p) => ({ ...p, entry_date: e.target.value }))} required /></div>
            <div className="field"><label className="field-label">Post Immediately</label><select className="select" value={jrnForm.post_immediately ? 'true' : 'false'} onChange={(e) => setJrnForm((p) => ({ ...p, post_immediately: e.target.value === 'true' }))}><option value="true">Yes (POSTED)</option><option value="false">Save as DRAFT</option></select></div>
          </div>
          <div className="field"><label className="field-label">Description *</label><input className="input" value={jrnForm.description} onChange={(e) => setJrnForm((p) => ({ ...p, description: e.target.value }))} required /></div>
          {jrnForm.lines.map((l, idx) => (
            <div key={idx} className="form-grid-3">
              <select className="select" value={l.account_id} onChange={(e) => setJrnForm((p) => ({ ...p, lines: p.lines.map((x, i) => i === idx ? { ...x, account_id: e.target.value } : x) }))} required>
                <option value="">Account</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.accountCode} - {a.accountName}</option>)}
              </select>
              <input type="number" min="0" step="0.01" className="input" placeholder="Debit" value={l.debit_amount} onChange={(e) => setJrnForm((p) => ({ ...p, lines: p.lines.map((x, i) => i === idx ? { ...x, debit_amount: e.target.value, credit_amount: '' } : x) }))} />
              <input type="number" min="0" step="0.01" className="input" placeholder="Credit" value={l.credit_amount} onChange={(e) => setJrnForm((p) => ({ ...p, lines: p.lines.map((x, i) => i === idx ? { ...x, credit_amount: e.target.value, debit_amount: '' } : x) }))} />
            </div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setJrnForm((p) => ({ ...p, lines: [...p.lines, { account_id: '', debit_amount: '', credit_amount: '' }] }))}>+ Line</button>
            <span>Dr: <strong>{fmt(jrnDebitSum)}</strong> | Cr: <strong>{fmt(jrnCreditSum)}</strong></span>
          </div>
        </form>
      </Modal>

      <Modal isOpen={expModal} onClose={() => setExpModal(false)} title="Record Expense" size="sm"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setExpModal(false)}>Cancel</button><button type="submit" form="exp-form" className="btn btn-primary">Save Draft</button></>}>
        <form id="exp-form" className="form-stack" onSubmit={handleCreateExpense}>
          <div className="field"><label className="field-label">Expense Account *</label><select className="select" value={expForm.account_id} onChange={(e) => setExpForm((p) => ({ ...p, account_id: e.target.value }))} required><option value="">Select</option>{accounts.filter((a) => a.categoryCode === 'EXPENSE').map((a) => <option key={a.id} value={a.id}>{a.accountName}</option>)}</select></div>
          <div className="field"><label className="field-label">Branch *</label><select className="select" value={expForm.branch_id} onChange={(e) => setExpForm((p) => ({ ...p, branch_id: e.target.value }))} required><option value="">Select</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.branchName}</option>)}</select></div>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Amount (₹) *</label><input type="number" min="0.01" step="0.01" className="input" value={expForm.amount} onChange={(e) => setExpForm((p) => ({ ...p, amount: e.target.value }))} required /></div>
            <div className="field"><label className="field-label">GST (₹)</label><input type="number" min="0" step="0.01" className="input" value={expForm.tax_amount} onChange={(e) => setExpForm((p) => ({ ...p, tax_amount: e.target.value }))} /></div>
          </div>
          <div className="field"><label className="field-label">Description *</label><input className="input" value={expForm.description} onChange={(e) => setExpForm((p) => ({ ...p, description: e.target.value }))} required /></div>
        </form>
      </Modal>

      <Modal isOpen={Boolean(voucherModal)} onClose={() => setVoucherModal(null)} title={voucherModal === 'payment' ? 'New Payment Voucher' : 'New Receipt Voucher'} size="sm"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setVoucherModal(null)}>Cancel</button><button type="submit" form="v-form" className="btn btn-primary">Post Voucher</button></>}>
        <form id="v-form" className="form-stack" onSubmit={handleCreateVoucher}>
          <div className="field"><label className="field-label">{voucherModal === 'payment' ? 'Paid To *' : 'Received From *'}</label><input className="input" value={vForm.party} onChange={(e) => setVForm((p) => ({ ...p, party: e.target.value }))} required /></div>
          <div className="field"><label className="field-label">Debit Account *</label><select className="select" value={vForm.debit_account_id} onChange={(e) => setVForm((p) => ({ ...p, debit_account_id: e.target.value }))} required><option value="">Select</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.accountCode} - {a.accountName}</option>)}</select></div>
          <div className="field"><label className="field-label">Credit Account *</label><select className="select" value={vForm.credit_account_id} onChange={(e) => setVForm((p) => ({ ...p, credit_account_id: e.target.value }))} required><option value="">Select</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.accountCode} - {a.accountName}</option>)}</select></div>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Method *</label><select className="select" value={vForm.payment_method_id} onChange={(e) => setVForm((p) => ({ ...p, payment_method_id: e.target.value }))} required><option value="">Select</option>{paymentMethods.map((m) => <option key={m.id} value={m.id}>{m.methodName}</option>)}</select></div>
            <div className="field"><label className="field-label">Amount (₹) *</label><input type="number" min="0.01" step="0.01" className="input" value={vForm.amount} onChange={(e) => setVForm((p) => ({ ...p, amount: e.target.value }))} required /></div>
          </div>
          <div className="field"><label className="field-label">Description</label><input className="input" value={vForm.description} onChange={(e) => setVForm((p) => ({ ...p, description: e.target.value }))} /></div>
        </form>
      </Modal>

      <Modal isOpen={Boolean(supPayModal)} onClose={() => setSupPayModal(null)} title={`Pay Supplier — ${supPayModal?.invoiceNumber || ''}`} size="sm"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setSupPayModal(null)}>Cancel</button><button type="submit" form="sp-form" className="btn btn-primary">Record Payment</button></>}>
        <form id="sp-form" className="form-stack" onSubmit={handleSupplierPayment}>
          <div className="field"><label className="field-label">Amount (₹)</label><input type="number" min="0.01" max={supPayModal?.balanceAmount} step="0.01" className="input" value={supPayAmt} onChange={(e) => setSupPayAmt(e.target.value)} required /></div>
        </form>
      </Modal>

      <Modal isOpen={Boolean(custPayModal)} onClose={() => setCustPayModal(null)} title={`Collect AR — ${custPayModal?.invoiceNumber || ''}`} size="sm"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setCustPayModal(null)}>Cancel</button><button type="submit" form="cp-ar-form" className="btn btn-primary">Post Collection</button></>}>
        <form id="cp-ar-form" className="form-stack" onSubmit={async (e) => {
          e.preventDefault();
          try {
            await accountingService.recordCustomerPayment({
              invoice_id: custPayModal.id,
              amount: Number(custPayForm.amount),
              payment_method_code: custPayForm.payment_method_code,
              reference_number: custPayForm.reference_number || undefined,
              notes: custPayForm.notes || undefined,
            });
            pushToast('Customer AR payment collected & posted to 1100 AR.');
            setCustPayModal(null);
            loadTab();
          } catch (err) { pushToast(err.message, 'error'); }
        }}>
          <div className="alert alert-info">Customer: <strong>{custPayModal?.customerName}</strong> · Balance: <strong>{fmt(custPayModal?.balanceAmount)}</strong></div>
          <div className="field"><label className="field-label">Payment Method</label>
            <select className="select" value={custPayForm.payment_method_code} onChange={(e) => setCustPayForm((p) => ({ ...p, payment_method_code: e.target.value }))}>
              {paymentMethods.filter((m) => m.methodCode !== 'CREDIT').map((m) => <option key={m.id} value={m.methodCode}>{m.methodName}</option>)}
            </select>
          </div>
          <div className="field"><label className="field-label">Amount (₹) *</label><input type="number" min="0.01" max={custPayModal?.balanceAmount} step="0.01" className="input" value={custPayForm.amount} onChange={(e) => setCustPayForm((p) => ({ ...p, amount: e.target.value }))} required /></div>
          <div className="field"><label className="field-label">Reference #</label><input className="input" value={custPayForm.reference_number} onChange={(e) => setCustPayForm((p) => ({ ...p, reference_number: e.target.value }))} /></div>
        </form>
      </Modal>

      <Modal isOpen={contraModal} onClose={() => setContraModal(false)} title="New Contra Voucher (Cash ↔ Bank)" size="sm"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setContraModal(false)}>Cancel</button><button type="submit" form="contra-form" className="btn btn-primary">Post Contra</button></>}>
        <form id="contra-form" className="form-stack" onSubmit={async (e) => {
          e.preventDefault();
          try {
            const r = await accountingService.createContraVoucher({
              ...contraForm,
              from_account_id: Number(contraForm.from_account_id),
              to_account_id: Number(contraForm.to_account_id),
              branch_id: contraForm.branch_id ? Number(contraForm.branch_id) : undefined,
              amount: Number(contraForm.amount),
            });
            pushToast(`Contra voucher ${r.data.voucher.voucher_number} posted.`);
            setContraModal(false);
            loadTab();
          } catch (err) { pushToast(err.message, 'error'); }
        }}>
          <div className="field"><label className="field-label">From Account (Credit) *</label>
            <select className="select" value={contraForm.from_account_id} onChange={(e) => setContraForm((p) => ({ ...p, from_account_id: e.target.value }))} required>
              {accounts.filter((a) => ['CASH', 'BANK'].includes(a.accountSubtype) && a.isActive).map((a) => <option key={a.id} value={a.id}>{a.accountCode} - {a.accountName}</option>)}
            </select>
          </div>
          <div className="field"><label className="field-label">To Account (Debit) *</label>
            <select className="select" value={contraForm.to_account_id} onChange={(e) => setContraForm((p) => ({ ...p, to_account_id: e.target.value }))} required>
              {accounts.filter((a) => ['CASH', 'BANK'].includes(a.accountSubtype) && a.isActive).map((a) => <option key={a.id} value={a.id}>{a.accountCode} - {a.accountName}</option>)}
            </select>
          </div>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Amount (₹) *</label><input type="number" min="0.01" step="0.01" className="input" value={contraForm.amount} onChange={(e) => setContraForm((p) => ({ ...p, amount: e.target.value }))} required /></div>
            <div className="field"><label className="field-label">Date</label><input type="date" className="input" value={contraForm.voucher_date} onChange={(e) => setContraForm((p) => ({ ...p, voucher_date: e.target.value }))} /></div>
          </div>
          <div className="field"><label className="field-label">Branch</label>
            <select className="select" value={contraForm.branch_id} onChange={(e) => setContraForm((p) => ({ ...p, branch_id: e.target.value }))}>
              <option value="">HQ / Unspecified</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.branchName}</option>)}
            </select>
          </div>
          <div className="field"><label className="field-label">Narration *</label><input className="input" value={contraForm.narration} onChange={(e) => setContraForm((p) => ({ ...p, narration: e.target.value }))} placeholder="e.g. Daily cash deposit to bank" required /></div>
        </form>
      </Modal>

      <Modal isOpen={recModal} onClose={() => setRecModal(false)} title="New Bank Reconciliation" size="sm"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setRecModal(false)}>Cancel</button><button type="submit" form="rec-form" className="btn btn-primary">Save</button></>}>
        <form id="rec-form" className="form-stack" onSubmit={handleReconcile}>
          <div className="field"><label className="field-label">Bank Account *</label><select className="select" value={recForm.bank_account_id} onChange={(e) => setRecForm((p) => ({ ...p, bank_account_id: e.target.value }))} required>{bankAccounts.map((b) => <option key={b.id} value={b.id}>{b.bankName}</option>)}</select></div>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Start Date</label><input type="date" className="input" value={recForm.statement_start_date} onChange={(e) => setRecForm((p) => ({ ...p, statement_start_date: e.target.value }))} /></div>
            <div className="field"><label className="field-label">End Date</label><input type="date" className="input" value={recForm.statement_end_date} onChange={(e) => setRecForm((p) => ({ ...p, statement_end_date: e.target.value }))} /></div>
          </div>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Opening Balance</label><input type="number" step="0.01" className="input" value={recForm.opening_balance} onChange={(e) => setRecForm((p) => ({ ...p, opening_balance: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Statement Closing Balance</label><input type="number" step="0.01" className="input" value={recForm.closing_balance} onChange={(e) => setRecForm((p) => ({ ...p, closing_balance: e.target.value }))} /></div>
          </div>
          <div className="field"><label className="field-label">Notes</label><input className="input" value={recForm.notes} onChange={(e) => setRecForm((p) => ({ ...p, notes: e.target.value }))} /></div>
        </form>
      </Modal>

      <Modal isOpen={Boolean(accountDetail)} onClose={() => setAccountDetail(null)} title={`Ledger — ${accountDetail?.account?.accountCode || ''} ${accountDetail?.account?.accountName || ''}`}
        footer={<button type="button" className="btn btn-secondary" onClick={() => setAccountDetail(null)}>Close</button>}>
        {accountDetail && (
          <div className="form-stack">
            <div className="alert alert-info" style={{ justifyContent: 'space-between' }}>
              <span>Current Balance ({accountDetail.account.normalBalance} normal)</span>
              <strong className="money">{fmt(accountDetail.account.balance)}</strong>
            </div>
            <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Date</th><th>Journal</th><th>Description</th><th className="text-right">Debit</th><th className="text-right">Credit</th></tr></thead>
              <tbody>
                {accountDetail.ledger.length === 0 ? <tr><td colSpan={5} className="empty-state">No posted ledger entries.</td></tr> : accountDetail.ledger.map((l, i) => (
                  <tr key={i}><td>{formatDate(l.entryDate)}</td><td>{l.journalNumber}</td><td>{l.description}</td><td className="text-right money">{l.debit ? fmt(l.debit) : '—'}</td><td className="text-right money">{l.credit ? fmt(l.credit) : '—'}</td></tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        )}
      </Modal>

      <Modal isOpen={Boolean(journalDetail)} onClose={() => setJournalDetail(null)} title={`Journal ${journalDetail?.journalNumber || ''}`}
        footer={<button type="button" className="btn btn-secondary" onClick={() => setJournalDetail(null)}>Close</button>}>
        {journalDetail && (
          <div className="form-stack">
            <div><strong>{journalDetail.description}</strong><div className="user-cell-sub">{formatDate(journalDetail.entryDate)} · Status: {journalDetail.status} · Source: {journalDetail.sourceType}</div></div>
            <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Account</th><th className="text-right">Debit</th><th className="text-right">Credit</th></tr></thead>
              <tbody>
                {journalDetail.lines.map((l) => (
                  <tr key={l.id}><td>{l.accountCode} - {l.accountName}<div className="user-cell-sub">{l.description}</div></td><td className="text-right money">{l.debit ? fmt(l.debit) : '—'}</td><td className="text-right money">{l.credit ? fmt(l.credit) : '—'}</td></tr>
                ))}
                <tr><td><strong>Totals</strong></td><td className="text-right money"><strong>{fmt(journalDetail.totalDebit)}</strong></td><td className="text-right money"><strong>{fmt(journalDetail.totalCredit)}</strong></td></tr>
              </tbody>
            </table>
            </div>
          </div>
        )}
      </Modal>

      <ToastContainer toasts={toasts} />
    </AppLayout>
  );
}
