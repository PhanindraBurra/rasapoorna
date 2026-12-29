import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Search, Barcode, Banknote, Smartphone, CreditCard, Trash2, Minus, Plus, Printer, Receipt, ShoppingCart,
} from 'lucide-react';
import AppLayout from '../../components/AppLayout';
import Modal from '../../components/Modal';
import ToastContainer from '../../components/Toast';
import { simpleService } from '../../services/simpleService';
import '../../styles/simple.css';

function money(n) {
  return `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export default function SimplePosPage() {
  const [ctx, setCtx] = useState(null);
  const [counterId, setCounterId] = useState('');
  const [search, setSearch] = useState('');
  const [barcode, setBarcode] = useState('');
  const [cart, setCart] = useState([]);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const [showBills, setShowBills] = useState(false);
  const [toasts, setToasts] = useState([]);

  const pushToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((p) => [...p, { id, message, type }]);
    setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 3200);
  }, []);

  const load = useCallback(async (cid) => {
    setLoading(true);
    try {
      const res = await simpleService.getPosContext(cid || undefined);
      setCtx(res.data);
      if (res.data?.activeCounter && !cid) {
        setCounterId(String(res.data.activeCounter.id));
      }
    } catch (err) {
      pushToast(err.message || 'Could not load shop counter.', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => { load(); }, [load]);

  const products = useMemo(() => {
    const list = ctx?.products || [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((p) => p.productName.toLowerCase().includes(q) || (p.brandName || '').toLowerCase().includes(q));
  }, [ctx, search]);

  const addToCart = (prod) => {
    if (prod.stockQty <= 0) {
      pushToast(`${prod.productName} is out of stock.`, 'error');
      return;
    }
    setCart((prev) => {
      const ex = prev.find((i) => i.id === prod.id);
      if (ex) {
        if (ex.qty + 1 > prod.stockQty) {
          pushToast(`Only ${prod.stockQty} left.`, 'error');
          return prev;
        }
        return prev.map((i) => (i.id === prod.id ? { ...i, qty: i.qty + 1 } : i));
      }
      return [...prev, { id: prod.id, name: prod.productName, unit: prod.unit, price: prod.price, maxQty: prod.stockQty, qty: 1 }];
    });
  };

  const changeQty = (id, delta) => {
    setCart((prev) =>
      prev
        .map((i) => (i.id === id ? { ...i, qty: Math.min(i.maxQty, i.qty + delta) } : i))
        .filter((i) => i.qty > 0)
    );
  };

  const handleBarcodeEnter = (e) => {
    e.preventDefault();
    const code = barcode.trim().toLowerCase();
    if (!code) return;
    const found = (ctx?.products || []).find((p) => (p.barcode || '').toLowerCase() === code || p.productName.toLowerCase().includes(code));
    if (found) {
      addToCart(found);
      setBarcode('');
    } else {
      pushToast('No item found for that barcode.', 'error');
    }
  };

  const total = cart.reduce((s, i) => s + i.price * i.qty, 0);

  const handlePay = async (mode) => {
    if (cart.length === 0 || paying) return;
    setPaying(true);
    try {
      const res = await simpleService.createQuickBill({
        pos_counter_id: ctx?.activeCounter?.id,
        payment_mode: mode,
        items: cart.map((i) => ({ product_id: i.id, quantity: i.qty })),
      });
      setReceipt(res.data.receipt);
      setCart([]);
      pushToast(`Bill saved (${mode})!`);
      load(ctx?.activeCounter?.id);
    } catch (err) {
      pushToast(err.message || 'Could not save bill.', 'error');
    } finally {
      setPaying(false);
    }
  };

  const handleCancelBill = async (bill) => {
    try {
      await simpleService.cancelBill(bill.id, 'Cancelled from Quick Bill');
      pushToast(`Bill ${bill.invoiceNumber} cancelled.`);
      load(ctx?.activeCounter?.id);
    } catch (err) {
      pushToast(err.message || 'Could not cancel bill.', 'error');
    }
  };

  const active = ctx?.activeCounter;
  const today = ctx?.today || {};

  return (
    <AppLayout title="Quick Bill">
      <div className="sm-hero" style={{ padding: '16px 22px', marginBottom: 16 }}>
        <div>
          <h1 style={{ fontSize: '1.32rem' }}>
            {active ? `${active.branch_name} — ${active.counter_name}` : 'Quick Bill'}
          </h1>
          <p>
            {active?.brand_name ? `${active.brand_name} · ` : ''}
            Today: <strong>{money(today.totalMoney)}</strong> ({today.billCount || 0} bills · Cash {money(today.cashTotal)} · UPI {money(today.upiTotal)})
          </p>
        </div>
        <div className="sm-period-bar">
          {ctx?.isAdmin && (ctx.counters || []).length > 1 && (
            <select
              className="select"
              style={{ width: 220, background: '#FFFFFF', color: '#172B45', fontWeight: 600 }}
              value={counterId}
              onChange={(e) => { setCounterId(e.target.value); setCart([]); load(e.target.value); }}
            >
              {ctx.counters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.branch_name} · {c.counter_name}
                </option>
              ))}
            </select>
          )}
          <button type="button" className={`sm-pill ${showBills ? 'active' : ''}`} onClick={() => setShowBills((v) => !v)}>
            <Receipt size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
            Today&apos;s Bills ({(ctx?.todayBills || []).length})
          </button>
        </div>
      </div>

      {showBills && (
        <div className="sm-card" style={{ marginBottom: 16 }}>
          <div className="sm-card-head">
            <h2>Today&apos;s Bills</h2>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowBills(false)}>Close</button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Bill #</th><th>Time</th><th>Paid By</th><th className="text-right">Amount</th><th>Status</th><th className="text-right">Action</th></tr></thead>
              <tbody>
                {(ctx?.todayBills || []).length === 0 ? (
                  <tr><td colSpan={6} className="empty-state">No bills today yet.</td></tr>
                ) : ctx.todayBills.map((b) => (
                  <tr key={b.id}>
                    <td><strong>{b.invoiceNumber}</strong></td>
                    <td>{new Date(b.billedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</td>
                    <td>{b.mode}</td>
                    <td className="text-right sm-num-blue">{money(b.total)}</td>
                    <td><span className={`badge ${b.status === 'COMPLETED' ? 'badge-success' : 'badge-danger'}`}>{b.status === 'COMPLETED' ? 'Paid' : 'Cancelled'}</span></td>
                    <td className="text-right">
                      {b.status === 'COMPLETED' && (
                        <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--danger-text)' }} onClick={() => handleCancelBill(b)}>
                          Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="sm-pos-layout">
        {/* Left: Search + Big Product Cards */}
        <div>
          <div style={{ display: 'flex', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', flex: '1 1 220px' }}>
              <Search size={17} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#8797A9' }} />
              <input className="input" style={{ paddingLeft: 38 }} placeholder="Search sweet or snack…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <form onSubmit={handleBarcodeEnter} style={{ position: 'relative', flex: '1 1 200px' }}>
              <Barcode size={17} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#8797A9' }} />
              <input className="input" style={{ paddingLeft: 38 }} placeholder="Scan barcode + Enter" value={barcode} onChange={(e) => setBarcode(e.target.value)} />
            </form>
          </div>

          {loading ? (
            <div className="empty-state" style={{ padding: 48 }}>Loading items…</div>
          ) : products.length === 0 ? (
            <div className="empty-state" style={{ padding: 48 }}>No items in this shop yet.</div>
          ) : (
            <div className="sm-pos-grid">
              {products.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="sm-pos-card"
                  disabled={p.stockQty <= 0}
                  onClick={() => addToCart(p)}
                >
                  <div className="sm-pos-name">{p.productName}</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: 6 }}>
                    <span className="sm-pos-price">{money(p.price)}</span>
                    <span className={`sm-pos-left ${p.stockQty <= 0 ? 'out' : ''}`}>
                      {p.stockQty <= 0 ? 'Empty' : `${p.stockQty} left`}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right: Simple Cart + 3 Big Payment Buttons */}
        <div className="sm-card" style={{ position: 'sticky', top: 82 }}>
          <div className="sm-card-head">
            <h2><ShoppingCart size={18} color="#2477D4" /> Current Bill</h2>
            {cart.length > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCart([])}>Clear</button>
            )}
          </div>

          <div style={{ padding: '10px 16px', maxHeight: 320, overflowY: 'auto' }}>
            {cart.length === 0 ? (
              <div className="empty-state" style={{ padding: 32 }}>
                Tap any item on the left to add it to the bill.
              </div>
            ) : cart.map((item) => (
              <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '10px 0', borderBottom: '1px solid #EDF2F7' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>{item.name}</div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{money(item.price)} each</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button type="button" className="btn btn-secondary btn-icon btn-sm" onClick={() => changeQty(item.id, -1)}><Minus size={14} /></button>
                  <strong style={{ minWidth: 22, textAlign: 'center' }}>{item.qty}</strong>
                  <button type="button" className="btn btn-secondary btn-icon btn-sm" onClick={() => changeQty(item.id, 1)}><Plus size={14} /></button>
                  <button type="button" className="btn btn-ghost btn-icon btn-sm" style={{ color: 'var(--danger-text)' }} onClick={() => changeQty(item.id, -item.qty)}><Trash2 size={14} /></button>
                </div>
                <strong className="money" style={{ minWidth: 66, textAlign: 'right' }}>{money(item.price * item.qty)}</strong>
              </div>
            ))}
          </div>

          <div style={{ padding: 16, background: '#F4F9FF', borderTop: '1px solid #DCE7F2' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }}>
              <span style={{ fontSize: '1rem', fontWeight: 700, color: '#172B45' }}>TOTAL</span>
              <span style={{ fontSize: '1.8rem', fontWeight: 800, color: '#1756A9', fontVariantNumeric: 'tabular-nums' }}>{money(total)}</span>
            </div>
            <div className="sm-pay-grid">
              <button type="button" className="sm-pay-btn cash" disabled={cart.length === 0 || paying} onClick={() => handlePay('CASH')}>
                <Banknote size={19} /> CASH
              </button>
              <button type="button" className="sm-pay-btn upi" disabled={cart.length === 0 || paying} onClick={() => handlePay('UPI')}>
                <Smartphone size={19} /> UPI
              </button>
              <button type="button" className="sm-pay-btn card" disabled={cart.length === 0 || paying} onClick={() => handlePay('CARD')}>
                <CreditCard size={18} /> CARD
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Simple Clean Receipt Popup */}
      <Modal
        isOpen={Boolean(receipt)}
        onClose={() => setReceipt(null)}
        title="Bill Saved!"
        size="sm"
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
              <Printer size={15} /> Print
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setReceipt(null)}>
              New Bill
            </button>
          </>
        )}
      >
        {receipt && (
          <div className="receipt-paper" style={{ maxWidth: 320, margin: '0 auto', textAlign: 'center' }}>
            <h3 style={{ margin: '0 0 2px' }}>Rasapoorna Foods</h3>
            <div style={{ fontSize: '0.82rem', color: '#4B5563' }}>{receipt.shopName} · {receipt.counterName}</div>
            <div style={{ fontSize: '0.78rem', color: '#6B7280', marginBottom: 10 }}>
              Bill: {receipt.billNumber} · {new Date(receipt.billedAt).toLocaleString('en-IN')}
            </div>
            <div style={{ borderTop: '1px dashed #9CA3AF', borderBottom: '1px dashed #9CA3AF', padding: '8px 0', textAlign: 'left', fontSize: '0.86rem' }}>
              {receipt.items.map((it, idx) => (
                <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                  <span>{it.name} × {it.qty}</span>
                  <strong>{money(it.total)}</strong>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.15rem', fontWeight: 800, marginTop: 10 }}>
              <span>TOTAL</span>
              <span>{money(receipt.total)}</span>
            </div>
            <div style={{ marginTop: 6, fontSize: '0.86rem', color: '#167652', fontWeight: 700 }}>
              Paid by {receipt.paymentMode}
            </div>
            <div style={{ marginTop: 8, fontSize: '0.76rem', color: '#6B7280' }}>Thank you! Visit again.</div>
          </div>
        )}
      </Modal>

      <ToastContainer toasts={toasts} />
    </AppLayout>
  );
}
