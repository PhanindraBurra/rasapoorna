import { useCallback, useEffect, useState } from 'react';
import { UtensilsCrossed, Plus, Banknote, CheckCircle2 } from 'lucide-react';
import AppLayout from '../../components/AppLayout';
import Modal from '../../components/Modal';
import ToastContainer from '../../components/Toast';
import { simpleService } from '../../services/simpleService';
import { formatDate } from '../../utils/validation';
import '../../styles/simple.css';

function money(n) {
  return `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export default function SimpleCateringPage() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toasts, setToasts] = useState([]);

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    customer_name: '',
    phone: '',
    event_date: new Date().toISOString().slice(0, 10),
    event_type: 'Wedding / Function',
    advance_amount: '',
    payment_method: 'UPI',
    items: [{ item_name: '', quantity: '10', unit_price: '500' }],
  });

  const [payOrder, setPayOrder] = useState(null);
  const [payForm, setPayForm] = useState({ amount: '', payment_method_code: 'CASH' });

  const pushToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((p) => [...p, { id, message, type }]);
    setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 3500);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await simpleService.getCateringOrders();
      setOrders(res.data?.orders || []);
    } catch (err) {
      pushToast(err.message || 'Could not load catering orders.', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => { load(); }, [load]);

  const formTotal = form.items.reduce((s, it) => s + (Number(it.quantity) || 0) * (Number(it.unit_price) || 0), 0);
  const formBalance = Math.max(0, formTotal - (Number(form.advance_amount) || 0));

  const handleSaveOrder = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await simpleService.createQuickCateringOrder({
        ...form,
        advance_amount: Number(form.advance_amount) || 0,
        items: form.items.map((it) => ({
          item_name: it.item_name,
          quantity: Number(it.quantity) || 1,
          unit_price: Number(it.unit_price) || 0,
        })),
      });
      pushToast(res.message || 'Catering order saved!');
      setCreateOpen(false);
      setForm({
        customer_name: '',
        phone: '',
        event_date: new Date().toISOString().slice(0, 10),
        event_type: 'Wedding / Function',
        advance_amount: '',
        payment_method: 'UPI',
        items: [{ item_name: '', quantity: '10', unit_price: '500' }],
      });
      load();
    } catch (err) {
      pushToast(err.message || 'Could not save order.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCollect = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await simpleService.collectCateringBalance(payOrder.id, {
        payment_type: Number(payForm.amount) >= Number(payOrder.balanceAmount) ? 'FINAL' : 'ADDITIONAL',
        payment_method_code: payForm.payment_method_code,
        amount: Number(payForm.amount),
      });
      pushToast('Payment recorded!');
      setPayOrder(null);
      load();
    } catch (err) {
      pushToast(err.message || 'Could not record payment.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDelivered = async (o) => {
    try {
      await simpleService.markCateringDelivered(o.id);
      pushToast(`Marked delivered for ${o.customerName}!`);
      load();
    } catch (err) {
      pushToast(err.message || 'Could not update status.', 'error');
    }
  };

  const totalPending = orders.reduce((s, o) => s + Number(o.balanceAmount || 0), 0);
  const totalCollected = orders.reduce((s, o) => s + Number(o.paidAmount || 0), 0);

  return (
    <AppLayout title="Catering">
      <div className="sm-hero">
        <div>
          <h1>Catering Orders</h1>
          <p>One simple form — save customer order, advance paid, and remaining balance.</p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          style={{ background: '#FFFFFF', color: '#1756A9', fontWeight: 700 }}
          onClick={() => setCreateOpen(true)}
        >
          <Plus size={18} /> New Catering Order
        </button>
      </div>

      <div className="sm-kpi-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        <div className="sm-kpi">
          <div className="sm-kpi-icon" style={{ background: '#EAF5FF', color: '#1756A9' }}><UtensilsCrossed size={22} /></div>
          <div><div className="sm-kpi-label">Total Orders</div><div className="sm-kpi-value">{orders.length}</div></div>
        </div>
        <div className="sm-kpi">
          <div className="sm-kpi-icon" style={{ background: '#E9F8F2', color: '#167652' }}><Banknote size={22} /></div>
          <div><div className="sm-kpi-label">Money Received</div><div className="sm-kpi-value">{money(totalCollected)}</div></div>
        </div>
        <div className="sm-kpi">
          <div className="sm-kpi-icon" style={{ background: '#FFF5E6', color: '#B56506' }}><CheckCircle2 size={22} /></div>
          <div><div className="sm-kpi-label">Balance to Collect</div><div className="sm-kpi-value">{money(totalPending)}</div></div>
        </div>
      </div>

      <div className="sm-card">
        <div className="sm-card-head">
          <h2>All Catering Orders</h2>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Event Date</th>
                <th>Customer</th>
                <th>Phone</th>
                <th>Event</th>
                <th className="text-right">Total</th>
                <th className="text-right">Paid</th>
                <th className="text-right">Balance Left</th>
                <th className="text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="empty-state">Loading…</td></tr>
              ) : orders.length === 0 ? (
                <tr><td colSpan={8} className="empty-state">No catering orders yet. Click <strong>New Catering Order</strong>!</td></tr>
              ) : orders.map((o) => (
                <tr key={o.id}>
                  <td>{formatDate(o.eventDate)}</td>
                  <td><strong>{o.customerName}</strong></td>
                  <td>{o.phone || '—'}</td>
                  <td>{o.eventType}</td>
                  <td className="text-right money">{money(o.totalAmount)}</td>
                  <td className="text-right sm-num-green">{money(o.paidAmount)}</td>
                  <td className="text-right" style={{ fontWeight: 800, color: o.balanceAmount > 0 ? '#B56506' : '#167652' }}>
                    {money(o.balanceAmount)}
                  </td>
                  <td className="text-right">
                    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                      {o.balanceAmount > 0 && o.status !== 'CANCELLED' && (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => { setPayOrder(o); setPayForm({ amount: String(o.balanceAmount), payment_method_code: 'UPI' }); }}
                        >
                          Collect Balance
                        </button>
                      )}
                      {!['DELIVERED', 'COMPLETED', 'CANCELLED'].includes(o.status) && (
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleDelivered(o)}>
                          Mark Delivered
                        </button>
                      )}
                      {['DELIVERED', 'COMPLETED'].includes(o.status) && (
                        <span className="badge badge-success">Delivered</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 1 Simple Form Modal */}
      <Modal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Catering Order"
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button type="submit" form="sm-cat-form" className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save Order'}
            </button>
          </>
        )}
      >
        <form id="sm-cat-form" className="form-stack" onSubmit={handleSaveOrder}>
          <div className="form-grid-2">
            <div className="field">
              <label className="field-label">Customer Name *</label>
              <input className="input" value={form.customer_name} onChange={(e) => setForm((p) => ({ ...p, customer_name: e.target.value }))} placeholder="e.g. Ramesh Babu" required />
            </div>
            <div className="field">
              <label className="field-label">Phone Number</label>
              <input className="input" value={form.phone} onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))} placeholder="98480 12345" />
            </div>
          </div>
          <div className="form-grid-2">
            <div className="field">
              <label className="field-label">Event Date *</label>
              <input type="date" className="input" value={form.event_date} onChange={(e) => setForm((p) => ({ ...p, event_date: e.target.value }))} required />
            </div>
            <div className="field">
              <label className="field-label">Event Type</label>
              <input className="input" value={form.event_type} onChange={(e) => setForm((p) => ({ ...p, event_type: e.target.value }))} placeholder="Wedding / Birthday" />
            </div>
          </div>

          <div className="field">
            <label className="field-label">Items Ordered</label>
            {form.items.map((it, idx) => (
              <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1.6fr 0.75fr 0.9fr auto', gap: 8, marginBottom: 10, alignItems: 'end' }}>
                <div className="field">
                  <label className="field-label" style={{ fontSize: '0.75rem' }}>Item Name *</label>
                  <input className="input" placeholder="e.g. Sweet Box" value={it.item_name} onChange={(e) => setForm((p) => ({ ...p, items: p.items.map((x, i) => (i === idx ? { ...x, item_name: e.target.value } : x)) }))} required />
                </div>
                <div className="field">
                  <label className="field-label" style={{ fontSize: '0.75rem' }}>Qty (Boxes / Plates) *</label>
                  <input type="number" min="1" className="input" placeholder="10" value={it.quantity} onChange={(e) => setForm((p) => ({ ...p, items: p.items.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x)) }))} required />
                </div>
                <div className="field">
                  <label className="field-label" style={{ fontSize: '0.75rem' }}>Rate per Box (₹) *</label>
                  <input type="number" min="0" className="input" placeholder="500" value={it.unit_price} onChange={(e) => setForm((p) => ({ ...p, items: p.items.map((x, i) => (i === idx ? { ...x, unit_price: e.target.value } : x)) }))} required />
                </div>
                <div style={{ paddingBottom: 10, fontSize: '0.84rem', fontWeight: 700, color: '#1756A9', minWidth: 66, textAlign: 'right' }}>
                  {money((Number(it.quantity) || 0) * (Number(it.unit_price) || 0))}
                </div>
              </div>
            ))}
            <button type="button" className="btn btn-secondary btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setForm((p) => ({ ...p, items: [...p.items, { item_name: '', quantity: '1', unit_price: '0' }] }))}>
              + Add Another Item
            </button>
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label className="field-label">Advance Paid Now (₹)</label>
              <input type="number" min="0" max={formTotal || undefined} className="input" placeholder="0" value={form.advance_amount} onChange={(e) => setForm((p) => ({ ...p, advance_amount: e.target.value }))} />
            </div>
            <div className="field">
              <label className="field-label">Paid By</label>
              <select className="select" value={form.payment_method} onChange={(e) => setForm((p) => ({ ...p, payment_method: e.target.value }))}>
                <option value="UPI">UPI / PhonePe / GPay</option>
                <option value="CASH">Cash</option>
                <option value="CARD">Card</option>
              </select>
            </div>
          </div>

          <div style={{ background: '#F4F9FF', border: '1px solid #DCE7F2', borderRadius: 10, padding: 14, display: 'flex', justifyContent: 'space-between' }}>
            <div><span style={{ fontSize: '0.82rem', color: '#61748A' }}>Total Amount</span><div style={{ fontSize: '1.2rem', fontWeight: 800 }}>{money(formTotal)}</div></div>
            <div style={{ textAlign: 'right' }}><span style={{ fontSize: '0.82rem', color: '#61748A' }}>Balance Left</span><div style={{ fontSize: '1.2rem', fontWeight: 800, color: '#B56506' }}>{money(formBalance)}</div></div>
          </div>
        </form>
      </Modal>

      {/* Collect Balance Modal */}
      <Modal
        isOpen={Boolean(payOrder)}
        onClose={() => setPayOrder(null)}
        title={`Collect Money — ${payOrder?.customerName || ''}`}
        size="sm"
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setPayOrder(null)}>Cancel</button>
            <button type="submit" form="sm-cat-pay" className="btn btn-primary" disabled={busy}>Save Payment</button>
          </>
        )}
      >
        <form id="sm-cat-pay" className="form-stack" onSubmit={handleCollect}>
          <div className="alert alert-info">Balance Left: <strong>{money(payOrder?.balanceAmount)}</strong></div>
          <div className="field">
            <label className="field-label">Amount Received (₹) *</label>
            <input type="number" min="1" max={payOrder?.balanceAmount} step="0.01" className="input" value={payForm.amount} onChange={(e) => setPayForm((p) => ({ ...p, amount: e.target.value }))} required />
          </div>
          <div className="field">
            <label className="field-label">Paid By</label>
            <select className="select" value={payForm.payment_method_code} onChange={(e) => setPayForm((p) => ({ ...p, payment_method_code: e.target.value }))}>
              <option value="UPI">UPI / PhonePe / GPay</option>
              <option value="CASH">Cash</option>
              <option value="CARD">Card</option>
            </select>
          </div>
        </form>
      </Modal>

      <ToastContainer toasts={toasts} />
    </AppLayout>
  );
}
