import { useCallback, useEffect, useState } from 'react';
import {
  FileSpreadsheet, Download, Printer, AlertTriangle, CheckCircle2, BarChart3, BookOpen, Wallet, Users,
} from 'lucide-react';
import AppLayout from '../components/AppLayout';
import ToastContainer from '../components/Toast';
import { DoughnutChart, HorizontalBarChart, CHART_PALETTE } from '../components/AnalyticsCharts';
import { gstService, buildQs } from '../services/gstService';
import { accountingService } from '../services/accountingService';
import { inventoryService } from '../services/inventoryService';
import { customerService } from '../services/posService';
import { formatDate, formatMoney } from '../utils/validation';

const TABS = [
  ['dashboard', 'GST Dashboard'],
  ['gstr1', 'GSTR-1'],
  ['gstr3b', 'GSTR-3B'],
  ['hsn', 'HSN/SAC Summary'],
  ['docs', 'Document Register'],
  ['analytics', 'Branch Analytics'],
  ['daybook', 'Day Book'],
  ['cashbook', 'Cash Book'],
  ['ledger', 'Customer Ledger'],
  ['exports', 'Exports'],
];

const SOURCE_TYPES = ['POS_BILL', 'POS_RETURN', 'CATERING_INVOICE', 'CATERING_PAYMENT', 'CUSTOMER_PAYMENT', 'PURCHASE_INVOICE', 'SUPPLIER_PAYMENT', 'EXPENSE', 'CONTRA_VOUCHER', 'PRODUCTION_BATCH', 'OPENING_STOCK', 'STOCK_ADJUSTMENT', 'MANUAL', 'REVERSAL'];

export default function GstReportsPage() {
  const [tab, setTab] = useState('dashboard');
  const [analyticsSub, setAnalyticsSub] = useState('brand');
  const [gstr1Sub, setGstr1Sub] = useState('b2b');
  const [toasts, setToasts] = useState([]);

  const [branches, setBranches] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [filters, setFilters] = useState({
    from_date: '',
    to_date: '',
    financial_year: '',
    quarter: '',
    month: '',
    branch_id: '',
    source_type: '',
    pos_counter_id: '',
    customer_id: '',
  });

  const [dash, setDash] = useState(null);
  const [gstr1, setGstr1] = useState(null);
  const [gstr3b, setGstr3b] = useState(null);
  const [hsn, setHsn] = useState(null);
  const [docs, setDocs] = useState(null);
  const [analytics, setAnalytics] = useState({ brand: [], item: [], payment: [] });
  const [dayBook, setDayBook] = useState(null);
  const [cashBook, setCashBook] = useState(null);
  const [ledger, setLedger] = useState(null);
  const [loading, setLoading] = useState(false);

  const pushToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((p) => [...p, { id, message, type }]);
    setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 3500);
  }, []);

  useEffect(() => {
    Promise.all([
      inventoryService.getLocations().catch(() => ({ data: { locations: [] } })),
      customerService.list('').catch(() => ({ data: { customers: [] } })),
    ]).then(([locRes, custRes]) => {
      setBranches((locRes.data?.locations || []).filter((l) => l.branchType !== 'IN_TRANSIT'));
      const custs = (custRes.data?.customers || []).filter((c) => !c.isWalkIn);
      setCustomers(custs);
      if (custs.length > 0) {
        setFilters((p) => (p.customer_id ? p : { ...p, customer_id: String(custs[0].id) }));
      }
    });
  }, []);

  const commonParams = {
    from_date: filters.from_date,
    to_date: filters.to_date,
    financial_year: filters.financial_year,
    quarter: filters.quarter,
    month: filters.month,
    branch_id: filters.branch_id,
    source_type: filters.source_type,
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (tab === 'dashboard') {
        const r = await gstService.getDashboard(commonParams);
        setDash(r.data);
      } else if (tab === 'gstr1') {
        const r = await gstService.getGstr1(commonParams);
        setGstr1(r.data);
      } else if (tab === 'gstr3b') {
        const r = await gstService.getGstr3b(commonParams);
        setGstr3b(r.data);
      } else if (tab === 'hsn') {
        const r = await gstService.getHsnSummary(commonParams);
        setHsn(r.data);
      } else if (tab === 'docs') {
        const r = await gstService.getDocumentRegister(commonParams);
        setDocs(r.data);
      } else if (tab === 'analytics') {
        const [br, it, pm] = await Promise.all([
          gstService.getBranchBrand(commonParams),
          gstService.getBranchItem(commonParams),
          gstService.getBranchPaymentMode(commonParams),
        ]);
        setAnalytics({ brand: br.data?.rows || [], item: it.data?.rows || [], payment: pm.data?.rows || [] });
      } else if (tab === 'daybook') {
        const r = await accountingService.getDayBook({
          from_date: filters.from_date, to_date: filters.to_date, branch_id: filters.branch_id, source_type: filters.source_type,
        });
        setDayBook(r.data);
      } else if (tab === 'cashbook') {
        const r = await accountingService.getCashBook({
          from_date: filters.from_date, to_date: filters.to_date, branch_id: filters.branch_id, pos_counter_id: filters.pos_counter_id,
        });
        setCashBook(r.data);
      } else if (tab === 'ledger' && filters.customer_id) {
        const r = await accountingService.getCustomerLedger(filters.customer_id, {
          from_date: filters.from_date, to_date: filters.to_date, branch_id: filters.branch_id,
        });
        setLedger(r.data);
      }
    } catch (err) {
      pushToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [tab, filters.from_date, filters.to_date, filters.financial_year, filters.quarter, filters.month, filters.branch_id, filters.source_type, filters.pos_counter_id, filters.customer_id, pushToast]);

  useEffect(() => { loadData(); }, [loadData]);

  const maxMonthVal = Math.max(1, ...((dash?.monthlyTrend || []).map((m) => m.taxableSales)));
  const maxBranchPay = Math.max(1, ...(analytics.payment.map((r) => r.total)));

  return (
    <AppLayout title="GST & Reports">
      <ToastContainer toasts={toasts} />

      <div className="page-header no-print">
        <div>
          <h2 className="page-title"><FileSpreadsheet size={20} style={{ verticalAlign: 'middle', marginRight: 8 }} />GST &amp; Reports</h2>
          <p className="page-subtitle">GSTR-1, GSTR-3B, HSN/SAC, Document Register, Branch Analytics, Day Book, Cash Book &amp; Customer Party Ledger.</p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => window.print()}><Printer size={14} /> Print View</button>
      </div>

      {/* Global Filter Bar */}
      <div className="card card-body no-print" style={{ marginBottom: 14, padding: 12 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div className="field" style={{ width: 130 }}><label className="field-label">FY</label>
            <select className="select" value={filters.financial_year} onChange={(e) => setFilters((p) => ({ ...p, financial_year: e.target.value, month: '', from_date: '', to_date: '' }))}>
              <option value="">All Dates</option>
              <option value="2025-26">FY 2025-26</option>
              <option value="2026-27">FY 2026-27</option>
            </select>
          </div>
          <div className="field" style={{ width: 100 }}><label className="field-label">Quarter</label>
            <select className="select" value={filters.quarter} onChange={(e) => setFilters((p) => ({ ...p, quarter: e.target.value }))}>
              <option value="">Full FY</option><option value="Q1">Q1 (Apr-Jun)</option><option value="Q2">Q2 (Jul-Sep)</option><option value="Q3">Q3 (Oct-Dec)</option><option value="Q4">Q4 (Jan-Mar)</option>
            </select>
          </div>
          <div className="field" style={{ width: 145 }}><label className="field-label">Month</label>
            <input type="month" className="input" value={filters.month} onChange={(e) => setFilters((p) => ({ ...p, month: e.target.value, financial_year: '', from_date: '', to_date: '' }))} />
          </div>
          <div className="field" style={{ width: 140 }}><label className="field-label">From</label>
            <input type="date" className="input" value={filters.from_date} onChange={(e) => setFilters((p) => ({ ...p, from_date: e.target.value, financial_year: '', month: '' }))} />
          </div>
          <div className="field" style={{ width: 140 }}><label className="field-label">To</label>
            <input type="date" className="input" value={filters.to_date} onChange={(e) => setFilters((p) => ({ ...p, to_date: e.target.value, financial_year: '', month: '' }))} />
          </div>
          <div className="field" style={{ width: 165 }}><label className="field-label">Branch</label>
            <select className="select" value={filters.branch_id} onChange={(e) => setFilters((p) => ({ ...p, branch_id: e.target.value }))}>
              <option value="">All Branches</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.branchName}</option>)}
            </select>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFilters((p) => ({ ...p, from_date: '', to_date: '', financial_year: '', quarter: '', month: '', branch_id: '', source_type: '' }))}>Clear</button>
        </div>
      </div>

      <div className="tab-bar no-print" style={{ flexWrap: 'wrap' }}>
        {TABS.map(([k, label]) => (
          <button key={k} type="button" className={`tab-btn ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {loading && <div className="card card-body">Loading live database report…</div>}

      {/* 1. GST DASHBOARD */}
      {!loading && tab === 'dashboard' && dash && (
        <div className="form-stack">
          <div className="badge badge-warning" style={{ alignSelf: 'flex-start', padding: '6px 10px' }}><AlertTriangle size={13} /> {dash.disclaimer}</div>
          <div className="stat-grid">
            <div className="card card-body"><div className="stat-label">Taxable Sales</div><div className="stat-value">{formatMoney(dash.summary.taxableSales)}</div><div className="user-cell-sub">{dash.summary.invoiceCount} completed invoices</div></div>
            <div className="card card-body"><div className="stat-label">Exempt / Nil-Rated</div><div className="stat-value">{formatMoney(dash.summary.exemptNilSales)}</div><div className="user-cell-sub">Credit notes: {dash.summary.creditNotesCount}</div></div>
            <div className="card card-body"><div className="stat-label">CGST / SGST Collected</div><div className="stat-value">{formatMoney(dash.summary.cgstCollected + dash.summary.sgstCollected)}</div><div className="user-cell-sub">{formatMoney(dash.summary.cgstCollected)} + {formatMoney(dash.summary.sgstCollected)}</div></div>
            <div className="card card-body"><div className="stat-label">IGST Collected</div><div className="stat-value">{formatMoney(dash.summary.igstCollected)}</div><div className="user-cell-sub">Net GST Liability: <strong>{formatMoney(dash.summary.netGstLiability)}</strong></div></div>
          </div>

          <div className="card">
            <div className="card-header"><strong>Branch-wise GST Summary</strong></div>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Branch</th><th>Series</th><th className="text-right">Invoices</th><th className="text-right">Taxable</th><th className="text-right">CGST</th><th className="text-right">SGST</th><th className="text-right">IGST</th><th className="text-right">Total GST</th></tr></thead>
                <tbody>{dash.branchWise.length === 0 ? <tr><td colSpan={8} className="empty-state">No invoices in this period.</td></tr> : dash.branchWise.map((b) => (
                  <tr key={b.branchName}><td><strong>{b.branchName}</strong></td><td>{b.prefix || '—'}</td><td className="text-right">{b.invoiceCount}</td><td className="text-right">{formatMoney(b.taxableSales)}</td><td className="text-right">{formatMoney(b.cgst)}</td><td className="text-right">{formatMoney(b.sgst)}</td><td className="text-right">{formatMoney(b.igst)}</td><td className="text-right"><strong>{formatMoney(b.totalGst)}</strong></td></tr>
                ))}</tbody>
              </table>
            </div>
          </div>

          <div className="split-2">
            <div className="card card-body">
              <strong style={{ display: 'block', marginBottom: 12 }}>CGST vs SGST vs IGST Breakdown</strong>
              <DoughnutChart
                segments={[
                  { label: 'CGST', value: dash.summary.cgstCollected, color: CHART_PALETTE.blue },
                  { label: 'SGST', value: dash.summary.sgstCollected, color: CHART_PALETTE.teal },
                  { label: 'IGST', value: dash.summary.igstCollected, color: CHART_PALETTE.purple },
                ].filter((s) => s.value > 0)}
                totalLabel="GST Output"
                emptyText="No GST collected in this period."
              />
            </div>
            <div className="card card-body">
              <strong style={{ display: 'block', marginBottom: 12 }}><BarChart3 size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />Monthly Taxable Sales Trend</strong>
              <HorizontalBarChart
                rows={dash.monthlyTrend.map((m) => ({ branchName: m.month, sales: m.taxableSales }))}
                labelKey="branchName"
                valueKey="sales"
                color={CHART_PALETTE.blue}
                emptyText="No monthly GST trend data yet."
              />
            </div>
          </div>
        </div>
      )}

      {/* 2. GSTR-1 */}
      {!loading && tab === 'gstr1' && gstr1 && (
        <div className="form-stack">
          <div className="card card-body" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <strong>GSTR-1 Working Draft</strong>
              <div className="user-cell-sub">{gstr1.disclaimer}</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <a className="btn btn-secondary btn-sm" href={gstService.exportUrl('/gst/gstr1', commonParams, 'csv')}><Download size={14} /> CSV</a>
              <a className="btn btn-primary btn-sm" href={gstService.exportUrl('/gst/gstr1', commonParams, 'json')}><Download size={14} /> GST JSON</a>
            </div>
          </div>

          {gstr1.warnings.length > 0 && (
            <div className="card card-body" style={{ borderColor: 'var(--warning)' }}>
              <strong style={{ color: 'var(--warning-text)' }}><AlertTriangle size={14} /> {gstr1.warnings.length} Validation Warning(s)</strong>
              <ul style={{ margin: '6px 0 0 18px', fontSize: '0.84rem' }}>
                {gstr1.warnings.slice(0, 10).map((w, i) => <li key={i}>{w.message}</li>)}
              </ul>
            </div>
          )}

          <div className="tab-bar">
            {[['b2b', `B2B (${gstr1.b2b.length})`], ['b2cl', `B2C Large (${gstr1.b2cl.length})`], ['b2cs', `B2C Small (${gstr1.b2cs.length})`], ['cdnr', `Credit Notes (${gstr1.creditNotes.length})`], ['nil', `Nil/Exempt (${gstr1.nilExempt.length})`]].map(([k, lbl]) => (
              <button key={k} type="button" className={`tab-btn ${gstr1Sub === k ? 'active' : ''}`} onClick={() => setGstr1Sub(k)}>{lbl}</button>
            ))}
          </div>

          <div className="card">
            <div className="table-wrap">
              {(gstr1Sub === 'b2b' || gstr1Sub === 'b2cl' || gstr1Sub === 'nil') && (
                <table className="data-table">
                  <thead><tr><th>Invoice #</th><th>Date</th><th>Customer</th><th>GSTIN</th><th>POS State</th><th className="text-right">Taxable</th><th className="text-right">CGST</th><th className="text-right">SGST</th><th className="text-right">IGST</th><th className="text-right">Total</th></tr></thead>
                  <tbody>
                    {(gstr1Sub === 'b2b' ? gstr1.b2b : gstr1Sub === 'b2cl' ? gstr1.b2cl : gstr1.nilExempt).length === 0
                      ? <tr><td colSpan={10} className="empty-state">No invoices in this section.</td></tr>
                      : (gstr1Sub === 'b2b' ? gstr1.b2b : gstr1Sub === 'b2cl' ? gstr1.b2cl : gstr1.nilExempt).map((r) => (
                        <tr key={r.id}><td><strong>{r.invoiceNumber}</strong></td><td>{formatDate(r.invoiceDate)}</td><td>{r.customerName}</td><td>{r.customerGstin || '—'}</td><td>{r.placeOfSupply}</td><td className="text-right">{formatMoney(r.taxableValue)}</td><td className="text-right">{formatMoney(r.cgst)}</td><td className="text-right">{formatMoney(r.sgst)}</td><td className="text-right">{formatMoney(r.igst)}</td><td className="text-right"><strong>{formatMoney(r.invoiceValue)}</strong></td></tr>
                      ))}
                  </tbody>
                </table>
              )}
              {gstr1Sub === 'b2cs' && (
                <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Supply Type</th><th>Place of Supply</th><th className="text-right">Approx Rate %</th><th className="text-right">Invoices</th><th className="text-right">Taxable</th><th className="text-right">CGST</th><th className="text-right">SGST</th><th className="text-right">IGST</th><th className="text-right">Total</th></tr></thead>
                  <tbody>{gstr1.b2cs.length === 0 ? <tr><td colSpan={9} className="empty-state">No B2CS summaries.</td></tr> : gstr1.b2cs.map((r, i) => (
                    <tr key={i}><td>{r.supplyType}</td><td>{r.placeOfSupply}</td><td className="text-right">{r.approxRate}%</td><td className="text-right">{r.invoiceCount}</td><td className="text-right">{formatMoney(r.taxableValue)}</td><td className="text-right">{formatMoney(r.cgst)}</td><td className="text-right">{formatMoney(r.sgst)}</td><td className="text-right">{formatMoney(r.igst)}</td><td className="text-right"><strong>{formatMoney(r.invoiceValue)}</strong></td></tr>
                  ))}</tbody>
                </table>
                </div>
              )}
              {gstr1Sub === 'cdnr' && (
                <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Return #</th><th>Original Inv #</th><th>Date</th><th>Customer</th><th>Reason</th><th className="text-right">Taxable</th><th className="text-right">CGST</th><th className="text-right">SGST</th><th className="text-right">IGST</th><th className="text-right">Value</th></tr></thead>
                  <tbody>{gstr1.creditNotes.length === 0 ? <tr><td colSpan={10} className="empty-state">No credit notes / returns.</td></tr> : gstr1.creditNotes.map((r) => (
                    <tr key={r.returnNumber}><td><strong>{r.returnNumber}</strong></td><td>{r.originalInvoiceNumber}</td><td>{formatDate(r.returnDate)}</td><td>{r.customerName}</td><td>{r.reason}</td><td className="text-right">{formatMoney(r.taxableValue)}</td><td className="text-right">{formatMoney(r.cgst)}</td><td className="text-right">{formatMoney(r.sgst)}</td><td className="text-right">{formatMoney(r.igst)}</td><td className="text-right"><strong>{formatMoney(r.creditValue)}</strong></td></tr>
                  ))}</tbody>
                </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3. GSTR-3B */}
      {!loading && tab === 'gstr3b' && gstr3b && (
        <div className="form-stack">
          <div className="card card-body" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div><strong>GSTR-3B Summary &amp; Ledger Reconciliation</strong><div className="user-cell-sub">{gstr3b.disclaimer}</div></div>
            <a className="btn btn-secondary btn-sm no-print" href={gstService.exportUrl('/gst/gstr3b', commonParams, 'csv')}><Download size={14} /> CSV</a>
          </div>
          <div className="card">
            <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Section</th><th className="text-right">Taxable Value</th><th className="text-right">IGST</th><th className="text-right">CGST</th><th className="text-right">SGST</th><th className="text-right">Cess</th></tr></thead>
              <tbody>
                <tr><td><strong>3.1(a) Outward Taxable Supplies</strong> (net of returns)</td><td className="text-right">{formatMoney(gstr3b.outwardSupplies.taxableValue)}</td><td className="text-right">{formatMoney(gstr3b.outwardSupplies.igst)}</td><td className="text-right">{formatMoney(gstr3b.outwardSupplies.cgst)}</td><td className="text-right">{formatMoney(gstr3b.outwardSupplies.sgst)}</td><td className="text-right">₹0.00</td></tr>
                <tr><td>3.1(c) Nil-Rated / Exempt Supplies</td><td className="text-right">{formatMoney(gstr3b.outwardSupplies.nilExemptValue)}</td><td className="text-right">₹0.00</td><td className="text-right">₹0.00</td><td className="text-right">₹0.00</td><td className="text-right">₹0.00</td></tr>
                <tr><td><strong>4(A) Eligible ITC</strong> (from posted purchases only)</td><td className="text-right">—</td><td className="text-right">{formatMoney(gstr3b.eligibleItc.igst)}</td><td className="text-right">{formatMoney(gstr3b.eligibleItc.cgst)}</td><td className="text-right">{formatMoney(gstr3b.eligibleItc.sgst)}</td><td className="text-right">₹0.00</td></tr>
                <tr><td><strong>6.1 Net Tax Payable</strong></td><td className="text-right">Total: <strong>{formatMoney(gstr3b.netTaxLiability.totalCashPayable)}</strong></td><td className="text-right"><strong>{formatMoney(gstr3b.netTaxLiability.igst)}</strong></td><td className="text-right"><strong>{formatMoney(gstr3b.netTaxLiability.cgst)}</strong></td><td className="text-right"><strong>{formatMoney(gstr3b.netTaxLiability.sgst)}</strong></td><td className="text-right">₹0.00</td></tr>
              </tbody>
            </table>
            </div>
          </div>
          <div className="stat-grid">
            <div className="card card-body">
              <div className="stat-label">Output Tax Reconciliation</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                {gstr3b.ledgerReconciliation.outputReconciled ? <CheckCircle2 size={18} color="var(--success)" /> : <AlertTriangle size={18} color="var(--warning)" />}
                <strong>{gstr3b.ledgerReconciliation.outputReconciled ? 'Reconciled' : `Diff: ${formatMoney(gstr3b.ledgerReconciliation.outputDiff)}`}</strong>
              </div>
              <div className="user-cell-sub">Sales: {formatMoney(gstr3b.ledgerReconciliation.salesOutputTotal)} · Ledger (2100–2103): {formatMoney(gstr3b.ledgerReconciliation.ledgerOutputTotal)}</div>
            </div>
            <div className="card card-body">
              <div className="stat-label">Input ITC Reconciliation</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                {gstr3b.ledgerReconciliation.itcReconciled ? <CheckCircle2 size={18} color="var(--success)" /> : <AlertTriangle size={18} color="var(--warning)" />}
                <strong>{gstr3b.ledgerReconciliation.itcReconciled ? 'Reconciled' : `Diff: ${formatMoney(gstr3b.ledgerReconciliation.itcDiff)}`}</strong>
              </div>
              <div className="user-cell-sub">Purchases: {formatMoney(gstr3b.ledgerReconciliation.purchaseItcTotal)} · Ledger (1301–1303): {formatMoney(gstr3b.ledgerReconciliation.ledgerItcTotal)}</div>
            </div>
          </div>
        </div>
      )}

      {/* 4. HSN / SAC SUMMARY */}
      {!loading && tab === 'hsn' && hsn && (
        <div className="card">
          <div className="card-header"><strong>HSN / SAC Summary</strong><a className="btn btn-secondary btn-sm no-print" href={gstService.exportUrl('/gst/hsn-summary', commonParams, 'csv')}><Download size={14} /> CSV</a></div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>HSN/SAC</th><th>Kind</th><th>Unit</th><th className="text-right">GST %</th><th className="text-right">Qty</th><th className="text-right">Taxable</th><th className="text-right">CGST</th><th className="text-right">SGST</th><th className="text-right">IGST</th><th className="text-right">Total Value</th></tr></thead>
              <tbody>{hsn.rows.length === 0 ? <tr><td colSpan={10} className="empty-state">No HSN/SAC data in period.</td></tr> : hsn.rows.map((r, i) => (
                <tr key={i}><td><strong>{r.hsnSacCode}</strong></td><td><span className={`badge ${r.supplyKind === 'SERVICE' ? 'badge-brand' : 'badge-neutral'}`}>{r.supplyKind}</span></td><td>{r.unit}</td><td className="text-right">{r.gstRate}%</td><td className="text-right">{r.totalQty}</td><td className="text-right">{formatMoney(r.taxableValue)}</td><td className="text-right">{formatMoney(r.cgst)}</td><td className="text-right">{formatMoney(r.sgst)}</td><td className="text-right">{formatMoney(r.igst)}</td><td className="text-right"><strong>{formatMoney(r.totalValue)}</strong></td></tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5. DOCUMENT REGISTER */}
      {!loading && tab === 'docs' && docs && (
        <div className="card">
          <div className="card-header"><strong>Documents Issued Per Branch Series (TR / ST / SN / Catering / Challans)</strong><a className="btn btn-secondary btn-sm no-print" href={gstService.exportUrl('/gst/document-register', commonParams, 'csv')}><Download size={14} /> CSV</a></div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Branch</th><th>Series</th><th>FY</th><th>Doc Type</th><th>First #</th><th>Last #</th><th className="text-right">Issued</th><th className="text-right">Cancelled</th><th className="text-right">Gaps</th><th className="text-right">Net Active</th></tr></thead>
              <tbody>{docs.rows.length === 0 ? <tr><td colSpan={10} className="empty-state">No documents issued in period.</td></tr> : docs.rows.map((r, i) => (
                <tr key={i}><td><strong>{r.branchName}</strong></td><td><span className="badge badge-brand">{r.seriesPrefix}</span></td><td>{r.financialYear}</td><td>{r.docType}</td><td>{r.firstNumber}</td><td>{r.lastNumber}</td><td className="text-right">{r.totalIssued}</td><td className="text-right">{r.cancelledCount}</td><td className="text-right">{r.gapCount > 0 ? <span className="badge badge-warning">{r.gapCount}</span> : 0}</td><td className="text-right"><strong>{r.netActive}</strong></td></tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}

      {/* 6. BRANCH ANALYTICS */}
      {!loading && tab === 'analytics' && (
        <div className="form-stack">
          <div className="tab-bar no-print">
            <button type="button" className={`tab-btn ${analyticsSub === 'brand' ? 'active' : ''}`} onClick={() => setAnalyticsSub('brand')}>Branch × Brand</button>
            <button type="button" className={`tab-btn ${analyticsSub === 'item' ? 'active' : ''}`} onClick={() => setAnalyticsSub('item')}>Branch × Item</button>
            <button type="button" className={`tab-btn ${analyticsSub === 'payment' ? 'active' : ''}`} onClick={() => setAnalyticsSub('payment')}>Branch × Payment Mode</button>
          </div>
          <div className="card">
            <div className="card-header">
              <strong>{analyticsSub === 'brand' ? 'Branch × Brand Sales' : analyticsSub === 'item' ? 'Branch × Item Sales' : 'Branch × Payment Mode Collections'}</strong>
              <a className="btn btn-secondary btn-sm no-print" href={gstService.exportUrl(`/gst/analytics/branch-${analyticsSub === 'payment' ? 'payment-mode' : analyticsSub}`, commonParams, 'csv')}><Download size={14} /> CSV</a>
            </div>
            <div className="table-wrap">
              {analyticsSub === 'brand' && (
                <table className="data-table">
                  <thead><tr><th>Branch</th><th>Brand</th><th className="text-right">Qty</th><th className="text-right">Gross</th><th className="text-right">Discount</th><th className="text-right">Taxable</th><th className="text-right">GST</th><th className="text-right">Net Sales</th></tr></thead>
                  <tbody>{analytics.brand.map((r, i) => <tr key={i}><td>{r.branchName}</td><td><strong>{r.brandName}</strong></td><td className="text-right">{r.totalQty}</td><td className="text-right">{formatMoney(r.grossSales)}</td><td className="text-right">{formatMoney(r.discountAmount)}</td><td className="text-right">{formatMoney(r.taxableSales)}</td><td className="text-right">{formatMoney(r.gstAmount)}</td><td className="text-right"><strong>{formatMoney(r.netSales)}</strong></td></tr>)}</tbody>
                </table>
              )}
              {analyticsSub === 'item' && (
                <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Branch</th><th>SKU</th><th>Item</th><th className="text-right">Qty</th><th className="text-right">Gross</th><th className="text-right">Discount</th><th className="text-right">Taxable</th><th className="text-right">GST</th><th className="text-right">Net Sales</th></tr></thead>
                  <tbody>{analytics.item.map((r, i) => <tr key={i}><td>{r.branchName}</td><td>{r.sku}</td><td><strong>{r.productName}</strong></td><td className="text-right">{r.totalQty}</td><td className="text-right">{formatMoney(r.grossSales)}</td><td className="text-right">{formatMoney(r.discountAmount)}</td><td className="text-right">{formatMoney(r.taxableSales)}</td><td className="text-right">{formatMoney(r.gstAmount)}</td><td className="text-right"><strong>{formatMoney(r.netSales)}</strong></td></tr>)}</tbody>
                </table>
                </div>
              )}
              {analyticsSub === 'payment' && (
                <>
                  <div className="table-wrap">
                  <table className="data-table">
                    <thead><tr><th>Branch</th><th className="text-right">Cash</th><th className="text-right">UPI</th><th className="text-right">Card</th><th className="text-right">Bank</th><th className="text-right">Credit (AR)</th><th className="text-right">Other</th><th className="text-right">Total</th></tr></thead>
                    <tbody>{analytics.payment.map((r) => <tr key={r.branchName}><td><strong>{r.branchName}</strong></td><td className="text-right">{formatMoney(r.CASH)}</td><td className="text-right">{formatMoney(r.UPI)}</td><td className="text-right">{formatMoney(r.CARD)}</td><td className="text-right">{formatMoney(r.BANK_TRANSFER)}</td><td className="text-right">{formatMoney(r.CREDIT)}</td><td className="text-right">{formatMoney(r.OTHER)}</td><td className="text-right"><strong>{formatMoney(r.total)}</strong></td></tr>)}</tbody>
                  </table>
                  </div>
                  <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {analytics.payment.map((r) => (
                      <div key={r.branchName} style={{ display: 'grid', gridTemplateColumns: '140px 1fr 120px', gap: 10, alignItems: 'center', fontSize: '0.84rem' }}>
                        <span>{r.branchName}</span>
                        <div style={{ background: 'var(--bg-subtle)', borderRadius: 6, height: 14, overflow: 'hidden' }}><div style={{ width: `${Math.max(4, (r.total / maxBranchPay) * 100)}%`, height: '100%', background: 'var(--brand)' }} /></div>
                        <strong className="text-right">{formatMoney(r.total)}</strong>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 7. DAY BOOK */}
      {!loading && tab === 'daybook' && dayBook && (
        <div className="card">
          <div className="card-header">
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <BookOpen size={16} /> <strong>Day Book</strong>
              <span className={`badge ${dayBook.isBalanced ? 'badge-success' : 'badge-danger'}`}>{dayBook.isBalanced ? 'Balanced' : 'Unbalanced'} · Dr {formatMoney(dayBook.totalDebit)} / Cr {formatMoney(dayBook.totalCredit)}</span>
              <select className="select" style={{ width: 170 }} value={filters.source_type} onChange={(e) => setFilters((p) => ({ ...p, source_type: e.target.value }))}>
                <option value="">All Voucher Types</option>
                {SOURCE_TYPES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <a className="btn btn-secondary btn-sm no-print" href={`/api/accounting/reports/day-book${buildQs({ from_date: filters.from_date, to_date: filters.to_date, branch_id: filters.branch_id, source_type: filters.source_type, format: 'csv' })}`}><Download size={14} /> CSV</a>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Date</th><th>Journal #</th><th>Type</th><th>Account</th><th>Branch</th><th>Narration</th><th className="text-right">Debit</th><th className="text-right">Credit</th></tr></thead>
              <tbody>{dayBook.rows.length === 0 ? <tr><td colSpan={8} className="empty-state">No journal lines found.</td></tr> : dayBook.rows.map((r, i) => (
                <tr key={i}><td>{formatDate(r.entryDate)}</td><td><strong>{r.journalNumber}</strong></td><td><span className="badge badge-neutral">{r.sourceType}</span></td><td>{r.accountCode} · {r.accountName}</td><td>{r.branchName || '—'}</td><td>{r.narration}</td><td className="text-right">{r.debit > 0 ? formatMoney(r.debit) : '—'}</td><td className="text-right">{r.credit > 0 ? formatMoney(r.credit) : '—'}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}

      {/* 8. CASH BOOK PER COUNTER */}
      {!loading && tab === 'cashbook' && cashBook && (
        <div className="form-stack">
          <div className="stat-grid">
            <div className="card card-body"><div className="stat-label">Opening Cash</div><div className="stat-value">{formatMoney(cashBook.openingBalance)}</div></div>
            <div className="card card-body"><div className="stat-label">Cash Sales / Collections</div><div className="stat-value">{formatMoney(cashBook.summary.cashSales + cashBook.summary.cashCollections)}</div><div className="user-cell-sub">Sales {formatMoney(cashBook.summary.cashSales)} · Coll. {formatMoney(cashBook.summary.cashCollections)}</div></div>
            <div className="card card-body"><div className="stat-label">Expenses / Transfers Out</div><div className="stat-value">{formatMoney(cashBook.summary.cashExpenses + cashBook.summary.cashTransfersOut + cashBook.summary.cashRefunds)}</div><div className="user-cell-sub">Transfers In: {formatMoney(cashBook.summary.cashTransfersIn)}</div></div>
            <div className="card card-body"><div className="stat-label">Closing Cash Balance</div><div className="stat-value">{formatMoney(cashBook.closingBalance)}</div></div>
          </div>
          <div className="card">
            <div className="card-header">
              <strong><Wallet size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />Cash Book Entries (Account 1010)</strong>
              <div style={{ display: 'flex', gap: 8 }}>
                <input type="number" className="input" style={{ width: 140 }} placeholder="Counter ID" value={filters.pos_counter_id} onChange={(e) => setFilters((p) => ({ ...p, pos_counter_id: e.target.value }))} />
                <a className="btn btn-secondary btn-sm no-print" href={`/api/accounting/reports/cash-book${buildQs({ from_date: filters.from_date, to_date: filters.to_date, branch_id: filters.branch_id, pos_counter_id: filters.pos_counter_id, format: 'csv' })}`}><Download size={14} /> CSV</a>
              </div>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Date</th><th>Journal #</th><th>Source</th><th>Branch / Counter</th><th>Description</th><th className="text-right">In (Dr)</th><th className="text-right">Out (Cr)</th><th className="text-right">Running</th></tr></thead>
                <tbody>{cashBook.entries.length === 0 ? <tr><td colSpan={8} className="empty-state">No cash entries found.</td></tr> : cashBook.entries.map((r, i) => (
                  <tr key={i}><td>{formatDate(r.entryDate)}</td><td>{r.journalNumber}</td><td>{r.sourceType}</td><td>{r.branchName || '—'}{r.counterName ? ` · ${r.counterName}` : ''}</td><td>{r.description}</td><td className="text-right">{r.received > 0 ? formatMoney(r.received) : '—'}</td><td className="text-right">{r.paid > 0 ? formatMoney(r.paid) : '—'}</td><td className="text-right"><strong>{formatMoney(r.runningBalance)}</strong></td></tr>
                ))}</tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 9. CUSTOMER PARTY LEDGER */}
      {!loading && tab === 'ledger' && (
        <div className="form-stack">
          <div className="card card-body no-print" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <Users size={16} />
            <select className="select" style={{ width: 260 }} value={filters.customer_id} onChange={(e) => setFilters((p) => ({ ...p, customer_id: e.target.value }))}>
              <option value="">Select Customer…</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.customerCode} — {c.fullName}</option>)}
            </select>
            {ledger && <a className="btn btn-secondary btn-sm" href={`/api/accounting/reports/customer-ledger/${filters.customer_id}${buildQs({ from_date: filters.from_date, to_date: filters.to_date, branch_id: filters.branch_id, format: 'csv' })}`}><Download size={14} /> CSV Statement</a>}
          </div>
          {ledger && (
            <div className="card">
              <div className="card-header">
                <div><strong>{ledger.customer.fullName}</strong> ({ledger.customer.customerCode}) {ledger.customer.gstin ? `· GSTIN: ${ledger.customer.gstin}` : ''}</div>
                <span className="badge badge-brand">Closing: {formatMoney(ledger.closingBalance)} (AR Control 1100: {formatMoney(ledger.arControlBalance)})</span>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Date</th><th>Journal #</th><th>Ref #</th><th>Type</th><th>Description</th><th className="text-right">Debit (Sale)</th><th className="text-right">Credit (Paid)</th><th className="text-right">Balance</th></tr></thead>
                  <tbody>
                    <tr><td colSpan={7}><em>Opening Balance</em></td><td className="text-right"><strong>{formatMoney(ledger.openingBalance)}</strong></td></tr>
                    {ledger.entries.length === 0 ? <tr><td colSpan={8} className="empty-state">No AR transactions for this customer.</td></tr> : ledger.entries.map((e, i) => (
                      <tr key={i}><td>{formatDate(e.entryDate)}</td><td>{e.journalNumber}</td><td>{e.referenceNumber || '—'}</td><td>{e.sourceType}</td><td>{e.description}</td><td className="text-right">{e.debit > 0 ? formatMoney(e.debit) : '—'}</td><td className="text-right">{e.credit > 0 ? formatMoney(e.credit) : '—'}</td><td className="text-right"><strong>{formatMoney(e.runningBalance)}</strong></td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 10. EXPORTS HUB */}
      {tab === 'exports' && (
        <div className="stat-grid">
          {[
            ['GSTR-1 Working Draft (CSV)', gstService.exportUrl('/gst/gstr1', commonParams, 'csv')],
            ['GSTR-1 Working Draft (JSON)', gstService.exportUrl('/gst/gstr1', commonParams, 'json')],
            ['GSTR-3B Summary (CSV)', gstService.exportUrl('/gst/gstr3b', commonParams, 'csv')],
            ['HSN / SAC Summary (CSV)', gstService.exportUrl('/gst/hsn-summary', commonParams, 'csv')],
            ['Document Register (CSV)', gstService.exportUrl('/gst/document-register', commonParams, 'csv')],
            ['Branch × Brand Analytics (CSV)', gstService.exportUrl('/gst/analytics/branch-brand', commonParams, 'csv')],
            ['Branch × Item Analytics (CSV)', gstService.exportUrl('/gst/analytics/branch-item', commonParams, 'csv')],
            ['Branch × Payment Mode (CSV)', gstService.exportUrl('/gst/analytics/branch-payment-mode', commonParams, 'csv')],
            ['Day Book (CSV)', `/api/accounting/reports/day-book${buildQs({ from_date: filters.from_date, to_date: filters.to_date, branch_id: filters.branch_id, format: 'csv' })}`],
            ['Cash Book (CSV)', `/api/accounting/reports/cash-book${buildQs({ from_date: filters.from_date, to_date: filters.to_date, branch_id: filters.branch_id, format: 'csv' })}`],
            ['Vehicle Movement Log (CSV)', `/api/reports/vehicle-movements${buildQs({ from_date: filters.from_date, to_date: filters.to_date, format: 'csv' })}`],
          ].map(([label, url]) => (
            <div key={label} className="card card-body" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <strong style={{ fontSize: '0.88rem' }}>{label}</strong>
              <a className="btn btn-primary btn-sm" href={url}><Download size={14} /> Download</a>
            </div>
          ))}
        </div>
      )}
    </AppLayout>
  );
}
