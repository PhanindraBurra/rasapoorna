import { useCallback, useEffect, useState } from 'react';
import { Plus, Eye, CheckCircle2, PackageCheck, BookOpenCheck, XCircle, Trash2 } from 'lucide-react';
import Modal from '../Modal';
import { purchasesService } from '../../services/inventoryService';
import { formatDate } from '../../utils/validation';

const fmt = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function PurchasesTab({ suppliers, items, locations, canCreate, canApprove, pushToast, onStockChanged }) {
  const [purchases, setPurchases] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  const [journal, setJournal] = useState(null);

  const [form, setForm] = useState({
    supplier_id: '', branch_id: '', supplier_invoice_no: '', invoice_date: new Date().toISOString().slice(0, 10),
    supply_type: 'INTRA_STATE', itc_eligibility: 'ELIGIBLE', other_charges: '0', notes: '',
    items: [{ product_id: '', batch_number: '', ordered_qty: '1', unit_price: '0', gst_percent: '5', discount_amount: '0', best_before_date: '' }],
  });

  const load = useCallback(async () => {
    try {
      const r = await purchasesService.list({ status: statusFilter, search });
      setPurchases(r.data?.purchases || []);
    } catch (err) { pushToast(err.message, 'error'); }
  }, [statusFilter, search, pushToast]);

  useEffect(() => { load(); }, [load]);

  const openDetail = async (id) => {
    try {
      const [pRes, jRes] = await Promise.all([purchasesService.getById(id), purchasesService.getJournal(id)]);
      setDetail(pRes.data?.purchase);
      setJournal(jRes.data?.journal);
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const previewTotals = form.items.reduce((acc, it) => {
    const qty = Number(it.ordered_qty) || 0;
    const rate = Number(it.unit_price) || 0;
    const disc = Number(it.discount_amount) || 0;
    const taxable = Math.max(0, qty * rate - disc);
    const tax = (taxable * (Number(it.gst_percent) || 0)) / 100;
    return { taxable: acc.taxable + taxable, tax: acc.tax + tax };
  }, { taxable: 0, tax: 0 });
  const grandPreview = previewTotals.taxable + previewTotals.tax + (Number(form.other_charges) || 0);

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      const r = await purchasesService.create({ ...form, idempotency_key: crypto.randomUUID() });
      pushToast(`Purchase draft ${r.data.purchase.invoiceNumber} created.`);
      setCreateOpen(false);
      load();
      openDetail(r.data.purchase.id);
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const doAction = async (label, fn) => {
    try {
      const r = await fn();
      pushToast(label);
      setDetail(r.data.purchase);
      const j = await purchasesService.getJournal(r.data.purchase.id);
      setJournal(j.data?.journal);
      load();
      onStockChanged?.();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const statusBadge = (s) => {
    if (s === 'POSTED') return 'badge-success';
    if (s === 'RECEIVED' || s === 'APPROVED') return 'badge-brand';
    if (s === 'CANCELLED') return 'badge-danger';
    return 'badge-warning';
  };

  return (
    <div className="card">
      <div className="card-header">
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <input className="input" style={{ width: 220 }} placeholder="Search invoice / supplier" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className="select" style={{ width: 170 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All Statuses</option>
            {['DRAFT', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'POSTED', 'CANCELLED'].map((st) => <option key={st} value={st}>{st}</option>)}
          </select>
        </div>
        {canCreate && <button type="button" className="btn btn-primary btn-sm" onClick={() => {
          setForm({
            supplier_id: suppliers[0] ? String(suppliers[0].id) : '',
            branch_id: locations.find((l) => l.branchType === 'PRODUCTION_KITCHEN')?.id ? String(locations.find((l) => l.branchType === 'PRODUCTION_KITCHEN').id) : (locations[0] ? String(locations[0].id) : ''),
            supplier_invoice_no: '', invoice_date: new Date().toISOString().slice(0, 10),
            supply_type: 'INTRA_STATE', itc_eligibility: 'ELIGIBLE', other_charges: '0', notes: '',
            items: [{ product_id: '', batch_number: '', ordered_qty: '1', unit_price: '0', gst_percent: '5', discount_amount: '0', best_before_date: '' }],
          });
          setCreateOpen(true);
        }}><Plus size={15} /> Create Purchase</button>}
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Invoice #</th><th>Date</th><th>Supplier</th><th>Location</th><th className="text-right">Taxable</th><th className="text-right">GST</th><th className="text-right">Total</th><th>Status</th><th>Journal</th><th className="text-right">View</th></tr></thead>
          <tbody>
            {purchases.length === 0 ? <tr><td colSpan={10} className="empty-state">No purchases yet.</td></tr> : purchases.map((p) => (
              <tr key={p.id}>
                <td><strong>{p.invoiceNumber}</strong>{p.supplierInvoiceNo && <div className="user-cell-sub">Bill: {p.supplierInvoiceNo}</div>}</td>
                <td>{formatDate(p.invoiceDate)}</td>
                <td>{p.supplierName}</td>
                <td>{p.branchName}</td>
                <td className="text-right money">{fmt(p.taxableAmount)}</td>
                <td className="text-right money">{fmt(p.taxAmount)}</td>
                <td className="text-right money"><strong>{fmt(p.totalAmount)}</strong></td>
                <td><span className={`badge ${statusBadge(p.status)}`}>{p.status}</span></td>
                <td>{p.journalNumber || '—'}</td>
                <td className="text-right"><button type="button" className="btn btn-ghost btn-icon" onClick={() => openDetail(p.id)}><Eye size={15} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Create Purchase Modal */}
      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Create Purchase Invoice (Draft)"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>Cancel</button><button type="submit" form="pur-form" className="btn btn-primary">Save Draft</button></>}>
        <form id="pur-form" className="form-stack" onSubmit={handleCreate}>
          <div className="form-grid-3">
            <div className="field"><label className="field-label">Supplier *</label><select className="select" value={form.supplier_id} onChange={(e) => setForm((p) => ({ ...p, supplier_id: e.target.value }))} required><option value="">Select</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.supplierName}</option>)}</select></div>
            <div className="field"><label className="field-label">Receiving Location *</label><select className="select" value={form.branch_id} onChange={(e) => setForm((p) => ({ ...p, branch_id: e.target.value }))} required>{locations.filter((l) => l.branchType !== 'IN_TRANSIT').map((l) => <option key={l.id} value={l.id}>{l.branchName}</option>)}</select></div>
            <div className="field"><label className="field-label">Supplier Bill No.</label><input className="input" value={form.supplier_invoice_no} onChange={(e) => setForm((p) => ({ ...p, supplier_invoice_no: e.target.value }))} /></div>
          </div>
          <div className="form-grid-3">
            <div className="field"><label className="field-label">Invoice Date</label><input type="date" className="input" value={form.invoice_date} onChange={(e) => setForm((p) => ({ ...p, invoice_date: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Supply Type</label><select className="select" value={form.supply_type} onChange={(e) => setForm((p) => ({ ...p, supply_type: e.target.value }))}><option value="INTRA_STATE">Intra-State (CGST + SGST)</option><option value="INTER_STATE">Inter-State (IGST)</option></select></div>
            <div className="field"><label className="field-label">ITC Eligibility</label><select className="select" value={form.itc_eligibility} onChange={(e) => setForm((p) => ({ ...p, itc_eligibility: e.target.value }))}><option value="ELIGIBLE">Eligible</option><option value="INELIGIBLE">Ineligible (Capitalize)</option><option value="PENDING_REVIEW">Pending Review</option></select></div>
          </div>

          <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: 10 }}>
            <strong style={{ fontSize: '0.88rem' }}>Line Items</strong>
            {form.items.map((it, idx) => (
              <div key={idx} className="card card-body" style={{ padding: 12, marginTop: 8, background: 'var(--bg-subtle)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <strong style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Line Item #{idx + 1}</strong>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ color: 'var(--danger-text)', minHeight: 28, padding: '0 8px' }}
                    disabled={form.items.length === 1}
                    onClick={() => setForm((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }))}
                    title="Remove line item"
                  >
                    <Trash2 size={14} /> Remove
                  </button>
                </div>
                <div className="form-grid-2" style={{ gap: 10 }}>
                  <div className="field">
                    <label className="field-label">Item / Raw Material *</label>
                    <select className="select" required value={it.product_id} onChange={(e) => {
                      const chosen = items.find((x) => String(x.id) === e.target.value);
                      setForm((p) => ({ ...p, items: p.items.map((row, i) => i === idx ? { ...row, product_id: e.target.value, unit_price: chosen ? String(chosen.costPrice) : row.unit_price, gst_percent: chosen ? String(chosen.taxPercent) : row.gst_percent } : row) }));
                    }}>
                      <option value="">Select Item</option>
                      {items.map((x) => <option key={x.id} value={x.id}>{x.productName} ({x.unit})</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label className="field-label">Batch # (optional)</label>
                    <input className="input" placeholder="e.g. GHEE-001" value={it.batch_number} onChange={(e) => setForm((p) => ({ ...p, items: p.items.map((row, i) => i === idx ? { ...row, batch_number: e.target.value } : row) }))} />
                  </div>
                </div>
                <div className="form-grid-3" style={{ gap: 10, marginTop: 10 }}>
                  <div className="field">
                    <label className="field-label">Quantity *</label>
                    <input type="number" min="0.001" step="0.001" className="input" placeholder="e.g. 10" value={it.ordered_qty} onChange={(e) => setForm((p) => ({ ...p, items: p.items.map((row, i) => i === idx ? { ...row, ordered_qty: e.target.value } : row) }))} required />
                  </div>
                  <div className="field">
                    <label className="field-label">Unit Price (₹) *</label>
                    <input type="number" min="0" step="0.01" className="input" placeholder="e.g. 580" value={it.unit_price} onChange={(e) => setForm((p) => ({ ...p, items: p.items.map((row, i) => i === idx ? { ...row, unit_price: e.target.value } : row) }))} required />
                  </div>
                  <div className="field">
                    <label className="field-label">GST Rate (%)</label>
                    <input type="number" min="0" max="100" step="0.01" className="input" placeholder="e.g. 12" value={it.gst_percent} onChange={(e) => setForm((p) => ({ ...p, items: p.items.map((row, i) => i === idx ? { ...row, gst_percent: e.target.value } : row) }))} />
                  </div>
                </div>
              </div>
            ))}
            <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} onClick={() => setForm((p) => ({ ...p, items: [...p.items, { product_id: '', batch_number: '', ordered_qty: '1', unit_price: '0', gst_percent: '5', discount_amount: '0', best_before_date: '' }] }))}><Plus size={14} /> Add Line</button>
          </div>

          <div className="totals-box">
            <div className="totals-row"><span>Taxable Value (preview)</span><span className="money">{fmt(previewTotals.taxable)}</span></div>
            <div className="totals-row"><span>{form.supply_type === 'INTER_STATE' ? 'IGST' : 'CGST + SGST'}</span><span className="money">{fmt(previewTotals.tax)}</span></div>
            <div className="totals-row grand"><span>Estimated Total (recomputed on server)</span><span className="money">{fmt(grandPreview)}</span></div>
          </div>
        </form>
      </Modal>

      {/* Purchase Detail Modal */}
      <Modal isOpen={Boolean(detail)} onClose={() => setDetail(null)} title={`Purchase ${detail?.invoiceNumber || ''}`}
        footer={<button type="button" className="btn btn-secondary" onClick={() => setDetail(null)}>Close</button>}>
        {detail && (
          <div className="form-stack">
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div><strong>{detail.supplierName}</strong> → {detail.branchName}<div className="user-cell-sub">{formatDate(detail.invoiceDate)} · {detail.supplyType} · ITC: {detail.itcEligibility}</div></div>
              <span className={`badge ${statusBadge(detail.status)}`}>{detail.status}</span>
            </div>
            <div className="form-grid-4">
              <div className="card card-body" style={{ padding: 10 }}><div className="stat-label">Taxable</div><strong className="money">{fmt(detail.taxableAmount)}</strong></div>
              <div className="card card-body" style={{ padding: 10 }}><div className="stat-label">CGST / SGST</div><strong className="money">{fmt(detail.cgstAmount)} / {fmt(detail.sgstAmount)}</strong></div>
              <div className="card card-body" style={{ padding: 10 }}><div className="stat-label">IGST</div><strong className="money">{fmt(detail.igstAmount)}</strong></div>
              <div className="card card-body" style={{ padding: 10 }}><div className="stat-label">Grand Total</div><strong className="money">{fmt(detail.totalAmount)}</strong></div>
            </div>
            {canApprove && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {detail.status === 'DRAFT' && <button type="button" className="btn btn-primary btn-sm" onClick={() => doAction('Purchase approved.', () => purchasesService.approve(detail.id))}><CheckCircle2 size={14} /> Approve</button>}
                {['APPROVED', 'PARTIALLY_RECEIVED'].includes(detail.status) && <button type="button" className="btn btn-primary btn-sm" onClick={() => doAction('Goods received into inventory.', () => purchasesService.receive(detail.id, { idempotency_key: crypto.randomUUID() }))}><PackageCheck size={14} /> Receive Goods</button>}
                {['RECEIVED', 'PARTIALLY_RECEIVED'].includes(detail.status) && <button type="button" className="btn btn-primary btn-sm" onClick={() => doAction('Purchase posted to accounting.', () => purchasesService.post(detail.id))}><BookOpenCheck size={14} /> Post to Accounting</button>}
                {detail.status !== 'CANCELLED' && detail.paidAmount === 0 && <button type="button" className="btn btn-danger btn-sm" onClick={() => doAction('Purchase cancelled.', () => purchasesService.cancel(detail.id, 'Cancelled by user'))}><XCircle size={14} /> Cancel</button>}
              </div>
            )}
            <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Item</th><th>Batch</th><th className="text-right">Ord / Rcv</th><th className="text-right">Rate</th><th className="text-right">GST</th><th className="text-right">Total</th></tr></thead>
              <tbody>
                {detail.items.map((it) => (
                  <tr key={it.id}><td>{it.productName}</td><td>{it.batchNumber || '—'}</td><td className="text-right">{it.orderedQty} / {it.receivedQty}</td><td className="text-right money">{fmt(it.unitPrice)}</td><td className="text-right">{it.gstPercent}%</td><td className="text-right money">{fmt(it.lineTotal)}</td></tr>
                ))}
              </tbody>
            </table>
            </div>
            {journal && (
              <div className="alert alert-info" style={{ flexDirection: 'column', gap: 6 }}>
                <strong>Accounting Journal: {journal.journal_number} ({journal.status})</strong>
                <div className="table-wrap">
                <table className="data-table" style={{ fontSize: '0.82rem' }}>
                  <thead><tr><th>Account</th><th className="text-right">Debit</th><th className="text-right">Credit</th></tr></thead>
                  <tbody>
                    {journal.lines.map((l) => <tr key={l.id}><td>{l.account_code} - {l.account_name}</td><td className="text-right money">{Number(l.debit_amount) ? fmt(l.debit_amount) : '—'}</td><td className="text-right money">{Number(l.credit_amount) ? fmt(l.credit_amount) : '—'}</td></tr>)}
                  </tbody>
                </table>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
