import { useCallback, useEffect, useState } from 'react';
import {
  Plus, UtensilsCrossed, FileText, CalendarCheck, Truck, CreditCard,
  Printer, CheckCircle2, XCircle, Send, MessageSquare, FileCheck2,
} from 'lucide-react';
import AppLayout from '../components/AppLayout';
import Modal from '../components/Modal';
import ToastContainer from '../components/Toast';
import { cateringService } from '../services/cateringService';
import { customerService, posService } from '../services/posService';
import { metaService } from '../services/metaService';
import { formatDate, formatDateTime, amountToWordsINR } from '../utils/validation';

function fmt(n) {
  return `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function CateringPage() {
  const [tab, setTab] = useState('dashboard'); // dashboard | enquiries | quotations | bookings | reports
  const [toasts, setToasts] = useState([]);

  const [stats, setStats] = useState(null);
  const [enquiries, setEnquiries] = useState([]);
  const [quotations, setQuotations] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [upcoming, setUpcoming] = useState([]);
  const [pendingPays, setPendingPays] = useState([]);

  const [customers, setCustomers] = useState([]);
  const [branches, setBranches] = useState([]);
  const [products, setProducts] = useState([]);
  const [paymentMethods, setPaymentMethods] = useState([]);

  // Modals
  const [enqModal, setEnqModal] = useState(false);
  const [enqForm, setEnqForm] = useState({ customer_id: '', branch_id: '', event_type: '', event_date: '', guest_count: 50, delivery_address: '', special_instructions: '' });
  const [followUpModal, setFollowUpModal] = useState(null);
  const [followUpNotes, setFollowUpNotes] = useState('');

  const [quotModal, setQuotModal] = useState(false);
  const [quotForm, setQuotForm] = useState({ enquiry_id: '', customer_id: '', branch_id: '', event_type: '', event_date: '', guest_count: 50, delivery_charges: 0, additional_charges: 0, terms_and_conditions: '50% advance required upon confirmation.', items: [{ product_id: '', item_name: '', quantity: 10, unit_price: 0, tax_percent: 5 }] });
  const [quotPreview, setQuotPreview] = useState(null);

  const [bookingDetail, setBookingDetail] = useState(null);
  const [payModal, setPayModal] = useState(null);
  const [payForm, setPayForm] = useState({ payment_type: 'ADVANCE', payment_method_code: 'UPI', amount: '', reference_number: '', notes: '' });

  const [dispatchModal, setDispatchModal] = useState(null);
  const [dispForm, setDispForm] = useState({ vehicle_number: '', driver_name: '', driver_phone: '', remarks: '' });
  const [advReceipt, setAdvReceipt] = useState(null);
  const [catInvoice, setCatInvoice] = useState(null);

  const pushToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((p) => [...p, { id, message, type }]);
    setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 3500);
  }, []);

  const loadMeta = useCallback(async () => {
    try {
      const [cRes, bRes, pRes, pmRes] = await Promise.all([
        customerService.list(''),
        metaService.getBranches(),
        posService.listProducts({}),
        posService.getPaymentMethods(),
      ]);
      const cs = (cRes.data?.customers || []).filter((c) => !c.isWalkIn);
      setCustomers(cs);
      setBranches(bRes.data?.branches || []);
      setProducts(pRes.data?.products || []);
      setPaymentMethods(pmRes.data?.paymentMethods || []);
    } catch { /* ignore */ }
  }, []);

  const loadData = useCallback(async () => {
    try {
      if (tab === 'dashboard' || tab === 'reports') {
        const [dRes, uRes, ppRes] = await Promise.all([
          cateringService.getDashboard(),
          cateringService.getUpcomingOrders(),
          cateringService.getPendingPayments(),
        ]);
        setStats(dRes.data);
        setUpcoming(uRes.data?.orders || []);
        setPendingPays(ppRes.data?.pendingBookings || []);
      }
      if (tab === 'enquiries') {
        const r = await cateringService.listEnquiries();
        setEnquiries(r.data?.enquiries || []);
      }
      if (tab === 'quotations') {
        const r = await cateringService.listQuotations();
        setQuotations(r.data?.quotations || []);
      }
      if (tab === 'bookings') {
        const r = await cateringService.listBookings();
        setBookings(r.data?.bookings || []);
      }
    } catch (err) {
      pushToast(err.message || 'Failed to load catering data.', 'error');
    }
  }, [tab, pushToast]);

  useEffect(() => { loadMeta(); }, [loadMeta]);
  useEffect(() => { loadData(); }, [loadData]);

  const handleCreateEnquiry = async (e) => {
    e.preventDefault();
    try {
      await cateringService.createEnquiry({
        ...enqForm,
        customer_id: Number(enqForm.customer_id),
        branch_id: Number(enqForm.branch_id),
        guest_count: Number(enqForm.guest_count),
      });
      setEnqModal(false);
      setEnqForm({ customer_id: '', branch_id: '', event_type: '', event_date: '', guest_count: 50, delivery_address: '', special_instructions: '' });
      pushToast('Catering enquiry created.');
      setTab('enquiries');
      loadData();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const handleCreateQuotation = async (e) => {
    e.preventDefault();
    try {
      await cateringService.createQuotation({
        ...quotForm,
        enquiry_id: quotForm.enquiry_id ? Number(quotForm.enquiry_id) : undefined,
        customer_id: Number(quotForm.customer_id),
        branch_id: Number(quotForm.branch_id),
        guest_count: Number(quotForm.guest_count),
        delivery_charges: Number(quotForm.delivery_charges) || 0,
        additional_charges: Number(quotForm.additional_charges) || 0,
        items: quotForm.items.map((i) => ({
          product_id: i.product_id ? Number(i.product_id) : undefined,
          item_name: i.item_name,
          quantity: Number(i.quantity),
          unit_price: Number(i.unit_price),
          tax_percent: Number(i.tax_percent),
        })),
      });
      setQuotModal(false);
      setQuotForm({ enquiry_id: '', customer_id: '', branch_id: '', event_type: '', event_date: '', guest_count: 50, delivery_charges: 0, additional_charges: 0, terms_and_conditions: '50% advance required upon confirmation.', items: [{ product_id: '', item_name: '', quantity: 10, unit_price: 0, tax_percent: 5 }] });
      pushToast('Quotation drafted.');
      setTab('quotations');
      loadData();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const openQuotationFromEnquiry = (enq) => {
    setQuotForm({
      enquiry_id: String(enq.id),
      customer_id: String(enq.customerId),
      branch_id: String(enq.branchId),
      event_type: enq.eventType,
      event_date: String(enq.eventDate).slice(0, 10),
      guest_count: enq.guestCount,
      delivery_charges: 0,
      additional_charges: 0,
      terms_and_conditions: '50% advance required upon booking confirmation.',
      items: [{ product_id: '', item_name: '', quantity: enq.guestCount, unit_price: 250, tax_percent: 5 }],
    });
    setQuotModal(true);
  };

  const handleConvertToBooking = async (qId) => {
    try {
      const res = await cateringService.createBooking({ quotation_id: qId });
      pushToast(`Booking ${res.data.booking.bookingNumber} confirmed!`);
      setTab('bookings');
      loadData();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const openBooking = async (id) => {
    try {
      const res = await cateringService.getBooking(id);
      setBookingDetail(res.data.booking);
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    try {
      const res = await cateringService.recordPayment(payModal.id, {
        ...payForm,
        amount: Number(payForm.amount),
      });
      setPayModal(null);
      setBookingDetail(res.data.booking);
      pushToast('Payment recorded & posted to ledger.');
      loadData();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const handlePrepStatus = async (booking, itemId, nextStatus) => {
    try {
      const res = await cateringService.updatePreparation(booking.id, [{ id: itemId, preparation_status: nextStatus }]);
      setBookingDetail(res.data.booking);
      pushToast('Preparation status updated.');
      loadData();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const handleDispatch = async (e) => {
    e.preventDefault();
    try {
      const res = await cateringService.dispatchBooking(dispatchModal.id, dispForm);
      setDispatchModal(null);
      setBookingDetail(res.data.booking);
      pushToast('Order dispatched.');
      loadData();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const handleMarkDelivered = async (bookingId) => {
    try {
      const res = await cateringService.updateDelivery(bookingId, { status: 'DELIVERED', remarks: 'Delivered successfully' });
      setBookingDetail(res.data.booking);
      pushToast('Order marked delivered.');
      loadData();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const handleGenerateInvoice = async (bookingId) => {
    try {
      const res = await cateringService.generateInvoice(bookingId);
      setBookingDetail(res.data.booking);
      pushToast(`Final invoice ${res.data.invoice.invoice_number} generated & posted!`);
      loadData();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  return (
    <AppLayout title="Catering Management">
      <div className="page-header no-print">
        <div>
          <h1>Catering Orders &amp; Operations</h1>
          <p>Enquiries → Quotations → Bookings → Advances → Preparation → Delivery → Final Invoice.</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-secondary" onClick={() => setQuotModal(true)}><FileText size={16} /> New Quotation</button>
          <button type="button" className="btn btn-primary" onClick={() => setEnqModal(true)}><Plus size={16} /> New Enquiry</button>
        </div>
      </div>

      <div className="tab-bar no-print">
        <button type="button" className={`tab-btn ${tab === 'dashboard' ? 'active' : ''}`} onClick={() => setTab('dashboard')}><UtensilsCrossed size={16} /> Dashboard</button>
        <button type="button" className={`tab-btn ${tab === 'enquiries' ? 'active' : ''}`} onClick={() => setTab('enquiries')}><MessageSquare size={16} /> Enquiries</button>
        <button type="button" className={`tab-btn ${tab === 'quotations' ? 'active' : ''}`} onClick={() => setTab('quotations')}><FileText size={16} /> Quotations</button>
        <button type="button" className={`tab-btn ${tab === 'bookings' ? 'active' : ''}`} onClick={() => setTab('bookings')}><CalendarCheck size={16} /> Bookings</button>
        <button type="button" className={`tab-btn ${tab === 'reports' ? 'active' : ''}`} onClick={() => setTab('reports')}><Truck size={16} /> Dispatch &amp; Pending</button>
      </div>

      {tab === 'dashboard' && stats && (
        <>
          <div className="stats-grid">
            <div className="stat-card"><div><div className="stat-label">Total Enquiries</div><div className="stat-value">{stats.totalEnquiries}</div><div className="user-cell-sub">{stats.newEnquiries} new</div></div></div>
            <div className="stat-card"><div><div className="stat-label">Pending Quotations</div><div className="stat-value">{stats.pendingQuotations}</div></div></div>
            <div className="stat-card"><div><div className="stat-label">Confirmed Bookings</div><div className="stat-value">{stats.confirmedBookings}</div><div className="user-cell-sub">{stats.upcomingOrders} upcoming</div></div></div>
            <div className="stat-card"><div><div className="stat-label">In Prep / Ready</div><div className="stat-value">{stats.ordersInPreparation} / {stats.ordersReadyForDispatch}</div></div></div>
            <div className="stat-card"><div><div className="stat-label">Total Catering Sales</div><div className="stat-value money" style={{ fontSize: '1.35rem' }}>{fmt(stats.totalCateringSales)}</div></div></div>
            <div className="stat-card"><div><div className="stat-label">Advance Received</div><div className="stat-value money" style={{ fontSize: '1.35rem', color: 'var(--success-text)' }}>{fmt(stats.advanceReceived)}</div></div></div>
            <div className="stat-card"><div><div className="stat-label">Pending Balance</div><div className="stat-value money" style={{ fontSize: '1.35rem', color: 'var(--warning-text)' }}>{fmt(stats.pendingPayments)}</div></div></div>
            <div className="stat-card"><div><div className="stat-label">Delivered / Cancelled</div><div className="stat-value">{stats.deliveredOrders} / {stats.cancelledOrders}</div></div></div>
          </div>
        </>
      )}

      {tab === 'enquiries' && (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Enquiry #</th><th>Customer</th><th>Event</th><th>Date</th><th>Guests</th><th>Branch</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {enquiries.length === 0 ? <tr><td colSpan={8} className="empty-state">No catering enquiries yet.</td></tr> : enquiries.map((e) => (
                  <tr key={e.id}>
                    <td><strong>{e.enquiryNumber}</strong></td>
                    <td>{e.customerName}<div className="user-cell-sub">{e.customerPhone}</div></td>
                    <td>{e.eventType}</td>
                    <td>{formatDate(e.eventDate)}</td>
                    <td>{e.guestCount}</td>
                    <td>{e.branchName}</td>
                    <td><span className="badge badge-neutral">{e.status}</span></td>
                    <td className="text-right">
                      <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setFollowUpModal(e); setFollowUpNotes(''); }}>Follow-up</button>
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => openQuotationFromEnquiry(e)}>Quote</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'quotations' && (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Quotation #</th><th>Customer</th><th>Event</th><th>Date</th><th className="text-right">Grand Total</th><th>Ver.</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {quotations.length === 0 ? <tr><td colSpan={8} className="empty-state">No quotations yet.</td></tr> : quotations.map((q) => (
                  <tr key={q.id}>
                    <td><strong>{q.quotationNumber}</strong></td>
                    <td>{q.customerName}</td>
                    <td>{q.eventType}</td>
                    <td>{formatDate(q.eventDate)}</td>
                    <td className="text-right money"><strong>{fmt(q.grandTotal)}</strong></td>
                    <td>v{q.versionNumber}</td>
                    <td><span className={`badge ${q.status === 'APPROVED' || q.status === 'CONVERTED' ? 'badge-success' : q.status === 'REJECTED' ? 'badge-danger' : 'badge-warning'}`}>{q.status}</span></td>
                    <td className="text-right">
                      <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
                        <button type="button" className="btn btn-ghost btn-icon" title="Preview / Print" onClick={async () => {
                          const r = await cateringService.getQuotation(q.id);
                          setQuotPreview(r.data.quotation);
                        }}><Printer size={15} /></button>
                        {q.status === 'DRAFT' && (
                          <button type="button" className="btn btn-secondary btn-sm" onClick={async () => {
                            await cateringService.sendQuotation(q.id); pushToast('Quotation marked sent.'); loadData();
                          }}><Send size={13} /> Send</button>
                        )}
                        {['DRAFT', 'SENT'].includes(q.status) && (
                          <>
                            <button type="button" className="btn btn-primary btn-sm" onClick={async () => {
                              await cateringService.approveQuotation(q.id, 'APPROVED', 'Approved by customer'); pushToast('Quotation approved.'); loadData();
                            }}><CheckCircle2 size={13} /> Approve</button>
                            <button type="button" className="btn btn-ghost btn-icon" style={{ color: 'var(--danger-text)' }} onClick={async () => {
                              await cateringService.approveQuotation(q.id, 'REJECTED', 'Rejected'); pushToast('Quotation rejected.'); loadData();
                            }}><XCircle size={15} /></button>
                          </>
                        )}
                        {q.status === 'APPROVED' && (
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => handleConvertToBooking(q.id)}>Book Order</button>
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

      {tab === 'bookings' && (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Booking #</th><th>Customer</th><th>Event</th><th>Date</th><th className="text-right">Total</th><th className="text-right">Paid / Balance</th><th>Status</th><th className="text-right">Manage</th></tr></thead>
              <tbody>
                {bookings.length === 0 ? <tr><td colSpan={8} className="empty-state">No catering bookings yet.</td></tr> : bookings.map((b) => (
                  <tr key={b.id}>
                    <td><strong>{b.bookingNumber}</strong>{b.finalInvoiceNumber && <div className="user-cell-sub">{b.finalInvoiceNumber}</div>}</td>
                    <td>{b.customerName}</td>
                    <td>{b.eventType}</td>
                    <td>{formatDate(b.eventDate)}</td>
                    <td className="text-right money"><strong>{fmt(b.totalAmount)}</strong></td>
                    <td className="text-right money">{fmt(b.paidAmount)} / <span style={{ color: b.balanceAmount > 0 ? 'var(--danger-text)' : 'var(--success-text)' }}>{fmt(b.balanceAmount)}</span></td>
                    <td><span className={`badge ${b.status === 'CANCELLED' ? 'badge-danger' : ['DELIVERED','COMPLETED'].includes(b.status) ? 'badge-success' : 'badge-brand'}`}>{b.status}</span></td>
                    <td className="text-right">
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => openBooking(b.id)}>Open</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'reports' && (
        <div className="split-2">
          <div className="card">
            <div className="card-header"><strong>Upcoming Orders</strong></div>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Booking</th><th>Event Date</th><th>Customer</th><th>Status</th></tr></thead>
                <tbody>
                  {upcoming.length === 0 ? <tr><td colSpan={4} className="empty-state">No upcoming orders.</td></tr> : upcoming.map((u) => (
                    <tr key={u.id}><td><strong>{u.bookingNumber}</strong></td><td>{formatDate(u.eventDate)}</td><td>{u.customerName}</td><td><span className="badge badge-brand">{u.status}</span></td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="card">
            <div className="card-header"><strong>Pending Payments</strong></div>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Booking</th><th>Customer</th><th className="text-right">Balance</th></tr></thead>
                <tbody>
                  {pendingPays.length === 0 ? <tr><td colSpan={3} className="empty-state">All catering orders settled!</td></tr> : pendingPays.map((p) => (
                    <tr key={p.id}><td><strong>{p.bookingNumber}</strong></td><td>{p.customerName}</td><td className="text-right money" style={{ color: 'var(--danger-text)' }}><strong>{fmt(p.balanceAmount)}</strong></td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* New Enquiry Modal */}
      <Modal isOpen={enqModal} onClose={() => setEnqModal(false)} title="New Catering Enquiry"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setEnqModal(false)}>Cancel</button><button type="submit" form="enq-form" className="btn btn-primary">Create Enquiry</button></>}>
        <form id="enq-form" className="form-stack" onSubmit={handleCreateEnquiry}>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Customer *</label>
              <select className="select" value={enqForm.customer_id} onChange={(e) => setEnqForm((p) => ({ ...p, customer_id: e.target.value }))} required>
                <option value="">Select customer</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.fullName}</option>)}
              </select>
            </div>
            <div className="field"><label className="field-label">Branch *</label>
              <select className="select" value={enqForm.branch_id} onChange={(e) => setEnqForm((p) => ({ ...p, branch_id: e.target.value }))} required>
                <option value="">Select branch</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.branchName}</option>)}
              </select>
            </div>
          </div>
          <div className="form-grid-3">
            <div className="field"><label className="field-label">Event Type *</label><input className="input" placeholder="Wedding / Birthday" value={enqForm.event_type} onChange={(e) => setEnqForm((p) => ({ ...p, event_type: e.target.value }))} required /></div>
            <div className="field"><label className="field-label">Event Date *</label><input type="date" className="input" value={enqForm.event_date} onChange={(e) => setEnqForm((p) => ({ ...p, event_date: e.target.value }))} required /></div>
            <div className="field"><label className="field-label">Guests *</label><input type="number" min="1" className="input" value={enqForm.guest_count} onChange={(e) => setEnqForm((p) => ({ ...p, guest_count: e.target.value }))} required /></div>
          </div>
          <div className="field"><label className="field-label">Delivery Address</label><input className="input" value={enqForm.delivery_address} onChange={(e) => setEnqForm((p) => ({ ...p, delivery_address: e.target.value }))} /></div>
          <div className="field"><label className="field-label">Special Instructions</label><input className="input" value={enqForm.special_instructions} onChange={(e) => setEnqForm((p) => ({ ...p, special_instructions: e.target.value }))} /></div>
        </form>
      </Modal>

      {/* Follow-up Modal */}
      <Modal isOpen={Boolean(followUpModal)} onClose={() => setFollowUpModal(null)} title={`Follow-up — ${followUpModal?.enquiryNumber || ''}`} size="sm"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setFollowUpModal(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={!followUpNotes.trim()} onClick={async () => {
          await cateringService.addFollowUp(followUpModal.id, { notes: followUpNotes });
          setFollowUpModal(null); pushToast('Follow-up saved.');
        }}>Save Follow-up</button></>}>
        <div className="field"><label className="field-label">Follow-up Notes *</label><input className="input" value={followUpNotes} onChange={(e) => setFollowUpNotes(e.target.value)} placeholder="Customer confirmed menu call" /></div>
      </Modal>

      {/* Quotation Modal */}
      <Modal isOpen={quotModal} onClose={() => setQuotModal(false)} title="Create Catering Quotation"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setQuotModal(false)}>Cancel</button><button type="submit" form="quot-form" className="btn btn-primary">Save Draft Quotation</button></>}>
        <form id="quot-form" className="form-stack" onSubmit={handleCreateQuotation}>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Customer *</label>
              <select className="select" value={quotForm.customer_id} onChange={(e) => setQuotForm((p) => ({ ...p, customer_id: e.target.value }))} required>
                <option value="">Select customer</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.fullName}</option>)}
              </select>
            </div>
            <div className="field"><label className="field-label">Branch *</label>
              <select className="select" value={quotForm.branch_id} onChange={(e) => setQuotForm((p) => ({ ...p, branch_id: e.target.value }))} required>
                <option value="">Select branch</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.branchName}</option>)}
              </select>
            </div>
          </div>
          <div className="form-grid-3">
            <div className="field"><label className="field-label">Event Type *</label><input className="input" value={quotForm.event_type} onChange={(e) => setQuotForm((p) => ({ ...p, event_type: e.target.value }))} required /></div>
            <div className="field"><label className="field-label">Event Date *</label><input type="date" className="input" value={quotForm.event_date} onChange={(e) => setQuotForm((p) => ({ ...p, event_date: e.target.value }))} required /></div>
            <div className="field"><label className="field-label">Guests</label><input type="number" min="1" className="input" value={quotForm.guest_count} onChange={(e) => setQuotForm((p) => ({ ...p, guest_count: e.target.value }))} /></div>
          </div>
          <div className="field">
            <label className="field-label">Items / Catering Packages</label>
            {quotForm.items.map((it, idx) => (
              <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1.2fr 1.3fr 0.65fr 0.85fr', gap: 8, alignItems: 'end', marginBottom: 10 }}>
                <div className="field">
                  <label className="field-label" style={{ fontSize: '0.72rem' }}>Catalog Product</label>
                  <select className="select" value={it.product_id} onChange={(e) => {
                    const pObj = products.find((p) => String(p.id) === e.target.value);
                    setQuotForm((prev) => ({
                      ...prev,
                      items: prev.items.map((x, i) => i === idx ? {
                        ...x, product_id: e.target.value,
                        item_name: pObj ? pObj.productName : x.item_name,
                        unit_price: pObj ? pObj.sellingPrice : x.unit_price,
                        tax_percent: pObj ? pObj.taxPercent : x.tax_percent,
                      } : x),
                    }));
                  }}>
                    <option value="">Custom Item</option>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.productName}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label className="field-label" style={{ fontSize: '0.72rem' }}>Item / Service Name *</label>
                  <input className="input" placeholder="e.g. Buffet Package" value={it.item_name} onChange={(e) => setQuotForm((prev) => ({ ...prev, items: prev.items.map((x, i) => i === idx ? { ...x, item_name: e.target.value } : x) }))} required />
                </div>
                <div className="field">
                  <label className="field-label" style={{ fontSize: '0.72rem' }}>Qty (Plates)</label>
                  <input type="number" min="1" className="input" placeholder="Qty" value={it.quantity} onChange={(e) => setQuotForm((prev) => ({ ...prev, items: prev.items.map((x, i) => i === idx ? { ...x, quantity: e.target.value } : x) }))} />
                </div>
                <div className="field">
                  <label className="field-label" style={{ fontSize: '0.72rem' }}>Rate (₹)</label>
                  <input type="number" min="0" className="input" placeholder="Rate" value={it.unit_price} onChange={(e) => setQuotForm((prev) => ({ ...prev, items: prev.items.map((x, i) => i === idx ? { ...x, unit_price: e.target.value } : x) }))} />
                </div>
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <button type="button" className="btn btn-secondary btn-sm"
                onClick={() => setQuotForm((p) => ({ ...p, items: [...p.items, { product_id: '', item_name: '', quantity: 1, unit_price: 0, tax_percent: 5 }] }))}>
                <Plus size={14} /> Add Item
              </button>
              <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                Est. Total (incl. GST &amp; charges): <strong className="money" style={{ color: 'var(--text-primary)' }}>{fmt(
                  quotForm.items.reduce((s, it) => {
                    const base = (Number(it.quantity) || 0) * (Number(it.unit_price) || 0);
                    return s + base + (base * (Number(it.tax_percent) || 0)) / 100;
                  }, 0) + (Number(quotForm.delivery_charges) || 0) + (Number(quotForm.additional_charges) || 0)
                )}</strong>
              </span>
            </div>
          </div>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Delivery Charges (₹)</label><input type="number" min="0" className="input" value={quotForm.delivery_charges} onChange={(e) => setQuotForm((p) => ({ ...p, delivery_charges: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Additional Charges (₹)</label><input type="number" min="0" className="input" value={quotForm.additional_charges} onChange={(e) => setQuotForm((p) => ({ ...p, additional_charges: e.target.value }))} /></div>
          </div>
        </form>
      </Modal>

      {/* Quotation Print Preview */}
      <Modal isOpen={Boolean(quotPreview)} onClose={() => setQuotPreview(null)} title={`Quotation ${quotPreview?.quotationNumber || ''}`}
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setQuotPreview(null)}>Close</button><button type="button" className="btn btn-primary" onClick={() => window.print()}><Printer size={16} /> Print</button></>}>
        {quotPreview && (
          <div className="receipt-paper">
            <div className="receipt-header">
              <h4>Rasapoorna Foods — Catering Quotation</h4>
              <div><strong>{quotPreview.quotationNumber}</strong> (v{quotPreview.versionNumber}) · {quotPreview.eventType} on {formatDate(quotPreview.eventDate)}</div>
              <div>Customer: {quotPreview.customerName} · {quotPreview.guestCount} Guests</div>
            </div>
            <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Item</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Tax</th><th className="text-right">Total</th></tr></thead>
              <tbody>{quotPreview.items.map((i) => <tr key={i.id}><td>{i.itemName}</td><td className="text-right">{i.quantity}</td><td className="text-right money">{fmt(i.unitPrice)}</td><td className="text-right money">{fmt(i.taxAmount)}</td><td className="text-right money">{fmt(i.lineTotal)}</td></tr>)}</tbody>
            </table>
            </div>
            <div className="totals-box" style={{ background: 'transparent' }}>
              <div className="totals-row"><span>Delivery + Additional</span><span className="money">{fmt(quotPreview.deliveryCharges + quotPreview.additionalCharges)}</span></div>
              <div className="totals-row grand"><span>Grand Total</span><span className="money">{fmt(quotPreview.grandTotal)}</span></div>
              <div style={{ fontSize: '0.78rem', marginTop: 8 }}><strong>Terms:</strong> {quotPreview.termsAndConditions}</div>
              {quotPreview.revisions?.length > 0 && (
                <div style={{ fontSize: '0.76rem', marginTop: 10, borderTop: '1px dashed #ccc', paddingTop: 8 }}>
                  <strong>Revision History:</strong>
                  {quotPreview.revisions.map((r) => (
                    <div key={r.id}>v{r.version_number} — {r.change_summary} ({formatDateTime(r.created_at)})</div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Booking Detail Modal */}
      <Modal isOpen={Boolean(bookingDetail)} onClose={() => setBookingDetail(null)} title={`Booking ${bookingDetail?.bookingNumber || ''}`}
        footer={<button type="button" className="btn btn-secondary" onClick={() => setBookingDetail(null)}>Close</button>}>
        {bookingDetail && (
          <div className="form-stack">
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <strong>{bookingDetail.customerName}</strong> — {bookingDetail.eventType} ({formatDate(bookingDetail.eventDate)})
                <div className="user-cell-sub">{bookingDetail.branchName} · {bookingDetail.guestCount} guests</div>
              </div>
              <span className="badge badge-brand">{bookingDetail.status}</span>
            </div>

            <div className="form-grid-3">
              <div className="card card-body" style={{ padding: 12 }}><div className="stat-label">Total</div><strong className="money">{fmt(bookingDetail.totalAmount)}</strong></div>
              <div className="card card-body" style={{ padding: 12 }}><div className="stat-label">Paid</div><strong className="money" style={{ color: 'var(--success-text)' }}>{fmt(bookingDetail.paidAmount)}</strong></div>
              <div className="card card-body" style={{ padding: 12 }}><div className="stat-label">Balance</div><strong className="money" style={{ color: 'var(--danger-text)' }}>{fmt(bookingDetail.balanceAmount)}</strong></div>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {bookingDetail.balanceAmount > 0 && bookingDetail.status !== 'CANCELLED' && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => {
                  setPayForm({ payment_type: bookingDetail.paidAmount === 0 ? 'ADVANCE' : 'FINAL', payment_method_code: 'UPI', amount: String(bookingDetail.balanceAmount), reference_number: '', notes: '' });
                  setPayModal(bookingDetail);
                }}><CreditCard size={14} /> Record Payment</button>
              )}
              {['CONFIRMED','PREPARATION_PENDING','IN_PREPARATION','READY_FOR_DISPATCH'].includes(bookingDetail.status) && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDispatchModal(bookingDetail)}><Truck size={14} /> Dispatch Order</button>
              )}
              {bookingDetail.status === 'DISPATCHED' && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => handleMarkDelivered(bookingDetail.id)}><CheckCircle2 size={14} /> Mark Delivered</button>
              )}
              {!bookingDetail.finalInvoiceId && bookingDetail.status !== 'CANCELLED' && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleGenerateInvoice(bookingDetail.id)}><FileCheck2 size={14} /> Generate Final Invoice</button>
              )}
              {['DRAFT','CONFIRMED','ADVANCE_PENDING','PREPARATION_PENDING','IN_PREPARATION','READY_FOR_DISPATCH'].includes(bookingDetail.status) && (
                <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--danger-text)' }} onClick={async () => {
                  try {
                    const r = await cateringService.updateBookingStatus(bookingDetail.id, { status: 'CANCELLED', reason: 'Cancelled by staff' });
                    setBookingDetail(r.data.booking);
                    pushToast('Booking cancelled.');
                    loadData();
                  } catch (err) { pushToast(err.message, 'error'); }
                }}><XCircle size={14} /> Cancel Booking</button>
              )}
              {bookingDetail.finalInvoiceNumber && (
                <button type="button" className="btn btn-primary btn-sm" onClick={async () => {
                  try {
                    const invRes = await posService.getBillById(bookingDetail.finalInvoiceId);
                    setCatInvoice(invRes.data.invoice);
                  } catch (err) { pushToast(err.message, 'error'); }
                }}><Printer size={14} /> View SAC 996334 Invoice ({bookingDetail.finalInvoiceNumber})</button>
              )}
            </div>

            <div>
              <strong style={{ fontSize: '0.86rem' }}>Preparation Tracking</strong>
              <div className="table-wrap">
              <table className="data-table" style={{ marginTop: 6 }}>
                <thead><tr><th>Item</th><th>Qty</th><th>Status</th><th>Update</th></tr></thead>
                <tbody>
                  {bookingDetail.items.map((it) => (
                    <tr key={it.id}>
                      <td>{it.itemName}</td>
                      <td>{it.quantity} {it.unit}</td>
                      <td><span className="badge badge-neutral">{it.preparationStatus}</span></td>
                      <td>
                        <select className="select" style={{ padding: '4px 8px', fontSize: '0.78rem' }} value={it.preparationStatus}
                          onChange={(e) => handlePrepStatus(bookingDetail, it.id, e.target.value)}>
                          <option value="PENDING">PENDING</option>
                          <option value="IN_PROGRESS">IN_PROGRESS</option>
                          <option value="COMPLETED">COMPLETED</option>
                          <option value="SHORTAGE">SHORTAGE</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>

            {bookingDetail.payments.length > 0 && (
              <div>
                <strong style={{ fontSize: '0.86rem' }}>Payments</strong>
                {bookingDetail.payments.map((p) => (
                  <div key={p.id} className="activity-item">
                    <span><strong>{p.paymentReference}</strong> · {p.paymentType} ({p.paymentMethodCode})</span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="money"><strong>{fmt(p.amount)}</strong> · {formatDateTime(p.paymentDate)}</span>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={async () => {
                        try {
                          const r = await cateringService.getAdvanceReceipt(bookingDetail.id, p.id);
                          setAdvReceipt(r.data.receipt);
                        } catch (err) { pushToast(err.message, 'error'); }
                      }}><Printer size={12} /> Receipt</button>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Printable Catering Advance Receipt Modal */}
      <Modal isOpen={Boolean(advReceipt)} onClose={() => setAdvReceipt(null)} title={`Advance Receipt ${advReceipt?.receiptNumber || ''}`}
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setAdvReceipt(null)}>Close</button><button type="button" className="btn btn-primary" onClick={() => window.print()}><Printer size={14} /> Print Receipt</button></>}>
        {advReceipt && (
          <div className="receipt-paper">
            <div className="receipt-header">
              <h4>{advReceipt.company?.legal_name || 'Rasapoorna Foods Pvt. Ltd.'} — {advReceipt.paymentType} RECEIPT</h4>
              <div>{advReceipt.branch.branchName} · {advReceipt.branch.address}</div>
              <div style={{ fontSize: '0.76rem' }}>GSTIN: {advReceipt.branch.gstin || '—'} · FSSAI: {advReceipt.branch.fssaiNo || '—'}</div>
            </div>
            <div style={{ fontSize: '0.84rem', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, margin: '10px 0' }}>
              <div><strong>Receipt #:</strong> {advReceipt.receiptNumber}<br /><strong>Date:</strong> {formatDateTime(advReceipt.paymentDate)}<br /><strong>Customer:</strong> {advReceipt.customer.fullName}<br /><strong>Phone:</strong> {advReceipt.customer.phone || '—'}</div>
              <div><strong>Order #:</strong> {advReceipt.booking.bookingNumber}<br /><strong>Event:</strong> {advReceipt.booking.eventType} ({formatDate(advReceipt.booking.eventDate)})<br /><strong>SAC Code:</strong> {advReceipt.booking.sacCode}<br /><strong>Mode:</strong> {advReceipt.paymentMethodName}</div>
            </div>
            <div className="totals-box" style={{ background: 'transparent' }}>
              <div className="totals-row"><span>Order Total</span><span className="money">{fmt(advReceipt.booking.totalAmount)}</span></div>
              <div className="totals-row grand"><span>Amount Received Now</span><span className="money">{fmt(advReceipt.amountReceived)}</span></div>
              <div style={{ fontSize: '0.76rem', fontStyle: 'italic', marginTop: 4 }}>{amountToWordsINR(advReceipt.amountReceived)}</div>
              <div className="totals-row"><span>Total Paid to Date</span><span className="money">{fmt(advReceipt.booking.paidAmount)}</span></div>
              <div className="totals-row"><span>Remaining Balance</span><strong className="money">{fmt(advReceipt.booking.balanceAmount)}</strong></div>
              <div className="totals-row"><span>Received By</span><span>{advReceipt.receivedByName || 'Staff'}</span></div>
            </div>
          </div>
        )}
      </Modal>

      {/* Printable SAC 996334 Catering Tax Invoice Modal */}
      <Modal isOpen={Boolean(catInvoice)} onClose={() => setCatInvoice(null)} title={`SAC 996334 Tax Invoice ${catInvoice?.invoiceNumber || ''}`}
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setCatInvoice(null)}>Close</button><button type="button" className="btn btn-primary" onClick={() => window.print()}><Printer size={14} /> Print A4 Invoice</button></>}>
        {catInvoice && (
          <div className="receipt-paper">
            <div className="receipt-header">
              <h4>{catInvoice.company?.legal_name || 'Rasapoorna Foods Pvt. Ltd.'} — TAX INVOICE (CATERING SERVICES)</h4>
              <div style={{ fontSize: '0.78rem' }}>SAC Code: <strong>{catInvoice.sacCode || '996334'}</strong> · {catInvoice.branchName}</div>
              <div style={{ fontSize: '0.74rem' }}>Seller GSTIN: {catInvoice.branchGstin || '—'} · FSSAI: {catInvoice.branchFssai || '—'}</div>
              <div style={{ fontSize: '0.76rem', marginTop: 4 }}>Invoice #: <strong>{catInvoice.invoiceNumber}</strong> · Date: {formatDateTime(catInvoice.billedAt)} · {catInvoice.supplyType} ({catInvoice.placeOfSupply})</div>
              <div style={{ fontSize: '0.76rem' }}>Customer: {catInvoice.customerName}{catInvoice.customerGstin ? ` · GSTIN: ${catInvoice.customerGstin}` : ''}</div>
            </div>
            <div className="table-wrap">
            <table className="data-table" style={{ fontSize: '0.8rem' }}>
              <thead><tr><th>Service Description</th><th>SAC</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Tax</th><th className="text-right">Total</th></tr></thead>
              <tbody>{catInvoice.items.map((it) => (
                <tr key={it.id}><td>{it.productName}</td><td>{it.hsnSacCode || '996334'}</td><td className="text-right">{it.quantity} {it.unit}</td><td className="text-right">{fmt(it.unitPrice)}</td><td className="text-right">{fmt(it.taxAmount)}</td><td className="text-right">{fmt(it.lineTotal)}</td></tr>
              ))}</tbody>
            </table>
            </div>
            <div className="totals-box" style={{ background: 'transparent' }}>
              <div className="totals-row"><span>Taxable Value</span><span className="money">{fmt(catInvoice.taxableAmount)}</span></div>
              {catInvoice.supplyType === 'INTER_STATE'
                ? <div className="totals-row"><span>IGST</span><span className="money">{fmt(catInvoice.igstAmount)}</span></div>
                : <><div className="totals-row"><span>CGST</span><span className="money">{fmt(catInvoice.cgstAmount || catInvoice.taxAmount / 2)}</span></div><div className="totals-row"><span>SGST</span><span className="money">{fmt(catInvoice.sgstAmount || catInvoice.taxAmount / 2)}</span></div></>}
              <div className="totals-row grand"><span>Grand Total</span><span className="money">{fmt(catInvoice.grandTotal)}</span></div>
              <div style={{ fontSize: '0.74rem', fontStyle: 'italic' }}>{amountToWordsINR(catInvoice.grandTotal)}</div>
              <div className="totals-row"><span>Paid / Advances Applied</span><span className="money">{fmt(catInvoice.paidAmount)}</span></div>
              <div className="totals-row"><span>Balance Receivable</span><strong className="money">{fmt(catInvoice.balanceDue)}</strong></div>
            </div>
          </div>
        )}
      </Modal>

      {/* Record Payment Modal */}
      <Modal isOpen={Boolean(payModal)} onClose={() => setPayModal(null)} title="Record Catering Payment" size="sm"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setPayModal(null)}>Cancel</button><button type="submit" form="cpay-form" className="btn btn-primary">Save Payment</button></>}>
        <form id="cpay-form" className="form-stack" onSubmit={handleRecordPayment}>
          <div className="field"><label className="field-label">Payment Type</label>
            <select className="select" value={payForm.payment_type} onChange={(e) => setPayForm((p) => ({ ...p, payment_type: e.target.value }))}>
              <option value="ADVANCE">Advance</option>
              <option value="ADDITIONAL">Additional</option>
              <option value="FINAL">Final Settlement</option>
            </select>
          </div>
          <div className="field"><label className="field-label">Method</label>
            <select className="select" value={payForm.payment_method_code} onChange={(e) => setPayForm((p) => ({ ...p, payment_method_code: e.target.value }))}>
              {paymentMethods.map((m) => <option key={m.id} value={m.methodCode}>{m.methodName}</option>)}
            </select>
          </div>
          <div className="field"><label className="field-label">Amount (₹) *</label><input type="number" min="0.01" step="0.01" className="input" value={payForm.amount} onChange={(e) => setPayForm((p) => ({ ...p, amount: e.target.value }))} required /></div>
          <div className="field"><label className="field-label">Reference #</label><input className="input" value={payForm.reference_number} onChange={(e) => setPayForm((p) => ({ ...p, reference_number: e.target.value }))} /></div>
        </form>
      </Modal>

      {/* Dispatch Modal */}
      <Modal isOpen={Boolean(dispatchModal)} onClose={() => setDispatchModal(null)} title="Dispatch Catering Order" size="sm"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setDispatchModal(null)}>Cancel</button><button type="submit" form="disp-form" className="btn btn-primary">Confirm Dispatch</button></>}>
        <form id="disp-form" className="form-stack" onSubmit={handleDispatch}>
          <div className="field"><label className="field-label">Vehicle Number</label><input className="input" value={dispForm.vehicle_number} onChange={(e) => setDispForm((p) => ({ ...p, vehicle_number: e.target.value }))} placeholder="AP 39 XX 1234" /></div>
          <div className="field"><label className="field-label">Driver Name</label><input className="input" value={dispForm.driver_name} onChange={(e) => setDispForm((p) => ({ ...p, driver_name: e.target.value }))} /></div>
          <div className="field"><label className="field-label">Driver Phone</label><input className="input" value={dispForm.driver_phone} onChange={(e) => setDispForm((p) => ({ ...p, driver_phone: e.target.value }))} /></div>
          <div className="field"><label className="field-label">Remarks</label><input className="input" value={dispForm.remarks} onChange={(e) => setDispForm((p) => ({ ...p, remarks: e.target.value }))} /></div>
        </form>
      </Modal>

      <ToastContainer toasts={toasts} />
    </AppLayout>
  );
}
