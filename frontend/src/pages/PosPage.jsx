import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search, Barcode, ShoppingCart, Plus, Minus, Trash2, PauseCircle,
  Play, Receipt, Printer, RotateCcw, Ban, DoorOpen, DoorClosed,
  CheckCircle2, UserPlus, Clock, AlertCircle, X,
} from 'lucide-react';
import AppLayout from '../components/AppLayout';
import Modal from '../components/Modal';
import ToastContainer from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { posService, customerService } from '../services/posService';
import { metaService } from '../services/metaService';
import { formatDate, formatDateTime, amountToWordsINR } from '../utils/validation';

function fmt(n) {
  return `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function PosPage() {
  const { user, hasPermission } = useAuth();
  const canCancel = hasPermission('pos:bill_cancel');
  const canReturn = hasPermission('pos:return_process');
  const canReviewSession = hasPermission('pos:session_review');
  const canReopenSession = hasPermission('pos:session_reopen');
  const isAllBranchUser = hasPermission('branch:access_all') || hasPermission('pos:view_all_branches');

  const [tab, setTab] = useState('billing'); // billing | held | bills | sessions
  const [clock, setClock] = useState(() => new Date());
  const [toasts, setToasts] = useState([]);

  // Meta & dashboard
  const [dashboard, setDashboard] = useState(null);
  const [branches, setBranches] = useState([]);
  const [counters, setCounters] = useState([]);
  const [selectedBranchId, setSelectedBranchId] = useState(user?.branchId ? String(user.branchId) : '');
  const [selectedCounterId, setSelectedCounterId] = useState(user?.posCounterId ? String(user.posCounterId) : '');

  const [categories, setCategories] = useState([]);
  const [brands, setBrands] = useState([]);
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [customers, setCustomers] = useState([]);

  // Products
  const [products, setProducts] = useState([]);
  const [search, setSearch] = useState('');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [brandFilter, setBrandFilter] = useState('');
  const [loadingProducts, setLoadingProducts] = useState(false);

  // Cart
  const [cart, setCart] = useState([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [cartDiscount, setCartDiscount] = useState('0');
  const [activeHeldBillId, setActiveHeldBillId] = useState(null);
  const idempotencyRef = useRef(crypto.randomUUID());

  // Held / Bills / Sessions lists
  const [heldBills, setHeldBills] = useState([]);
  const [bills, setBills] = useState([]);
  const [billSearch, setBillSearch] = useState('');
  const [sessions, setSessions] = useState([]);

  // Modals
  const [openSessionModal, setOpenSessionModal] = useState(false);
  const [openingCash, setOpeningCash] = useState('1000');
  const [closeSessionModal, setCloseSessionModal] = useState(false);
  const [actualCash, setActualCash] = useState('');
  const [closingNotes, setClosingNotes] = useState('');
  const [denoms, setDenoms] = useState({ 500: '', 200: '', 100: '', 50: '', 20: '', 10: '', 5: '', 2: '', 1: '', coins: '' });
  const [printFormat, setPrintFormat] = useState('80mm'); // '80mm' | 'a4'
  const [placeOfSupply, setPlaceOfSupply] = useState('Andhra Pradesh');

  const [paymentModal, setPaymentModal] = useState(false);
  const [payments, setPayments] = useState([{ methodCode: 'CASH', amount: '', referenceNumber: '' }]);
  const [paying, setPaying] = useState(false);

  const [receiptModal, setReceiptModal] = useState(null);
  const [newCustomerModal, setNewCustomerModal] = useState(false);
  const [custForm, setCustForm] = useState({ full_name: '', phone: '', email: '', billing_address: '' });

  const [cancelModal, setCancelModal] = useState(null);
  const [cancelReason, setCancelReason] = useState('');

  const [returnModal, setReturnModal] = useState(null);
  const [returnQtys, setReturnQtys] = useState({});
  const [returnReason, setReturnReason] = useState('');
  const [returnMethod, setReturnMethod] = useState('CASH');

  const pushToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((p) => [...p, { id, message, type }]);
    setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 3500);
  }, []);

  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  const loadMeta = useCallback(async () => {
    try {
      const [catRes, brandRes, pmRes, custRes, brRes, cntRes] = await Promise.all([
        posService.getCategories(),
        metaService.getBrands(),
        posService.getPaymentMethods(),
        customerService.list(''),
        metaService.getBranches(),
        metaService.getCounters(),
      ]);
      setCategories(catRes.data?.categories || []);
      setBrands(brandRes.data?.brands || []);
      setPaymentMethods(pmRes.data?.paymentMethods || []);
      const custList = custRes.data?.customers || [];
      setCustomers(custList);
      const walkIn = custList.find((c) => c.isWalkIn);
      if (walkIn) setSelectedCustomerId((prev) => prev || String(walkIn.id));
      const brList = brRes.data?.branches || [];
      const cntList = cntRes.data?.counters || [];
      setBranches(brList);
      setCounters(cntList);
      if (!selectedBranchId && brList.length > 0) setSelectedBranchId(String(brList[0].id));
      if (!selectedCounterId && cntList.length > 0) {
        const match = cntList.find((c) => String(c.branchId) === String(selectedBranchId || brList[0]?.id));
        if (match) setSelectedCounterId(String(match.id));
      }
    } catch (err) {
      pushToast(err.message || 'Failed to load POS metadata.', 'error');
    }
  }, [pushToast, selectedBranchId, selectedCounterId]);

  const loadDashboard = useCallback(async () => {
    try {
      const res = await posService.getDashboard({
        branch_id: selectedBranchId || undefined,
        pos_counter_id: selectedCounterId || undefined,
      });
      setDashboard(res.data);
    } catch {
      setDashboard(null);
    }
  }, [selectedBranchId, selectedCounterId]);

  const loadProducts = useCallback(async () => {
    setLoadingProducts(true);
    try {
      const res = await posService.listProducts({
        branch_id: selectedBranchId || undefined,
        search,
        category_id: catFilter,
        brand_id: brandFilter,
      });
      setProducts(res.data?.products || []);
    } catch (err) {
      pushToast(err.message || 'Failed to load products.', 'error');
    } finally {
      setLoadingProducts(false);
    }
  }, [selectedBranchId, search, catFilter, brandFilter, pushToast]);

  const loadHeld = useCallback(async () => {
    try {
      const res = await posService.listHeldBills();
      setHeldBills(res.data?.heldBills || []);
    } catch (err) {
      pushToast(err.message, 'error');
    }
  }, [pushToast]);

  const loadBills = useCallback(async () => {
    try {
      const res = await posService.listBills({ search: billSearch, branch_id: isAllBranchUser ? undefined : selectedBranchId });
      setBills(res.data?.bills || []);
    } catch (err) {
      pushToast(err.message, 'error');
    }
  }, [billSearch, isAllBranchUser, selectedBranchId, pushToast]);

  const loadSessions = useCallback(async () => {
    try {
      const res = await posService.listSessions();
      setSessions(res.data?.sessions || []);
    } catch (err) {
      pushToast(err.message, 'error');
    }
  }, [pushToast]);

  useEffect(() => { loadMeta(); }, [loadMeta]);
  useEffect(() => { loadDashboard(); }, [loadDashboard]);
  useEffect(() => { loadProducts(); }, [loadProducts]);
  useEffect(() => {
    if (tab === 'held') loadHeld();
    if (tab === 'bills') loadBills();
    if (tab === 'sessions') loadSessions();
  }, [tab, loadHeld, loadBills, loadSessions]);

  const branchCounters = useMemo(
    () => counters.filter((c) => !selectedBranchId || String(c.branchId) === String(selectedBranchId)),
    [counters, selectedBranchId]
  );

  // Cart calculations (preview only — backend strictly recomputes & verifies!)
  const totals = useMemo(() => {
    let subtotal = 0;
    let lineDiscount = 0;
    cart.forEach((item) => {
      const gross = item.unitPrice * item.quantity;
      const disc = (gross * (Number(item.discountPercent) || 0)) / 100;
      subtotal += gross;
      lineDiscount += disc;
    });
    const afterLine = Math.max(0, subtotal - lineDiscount);
    const cDisc = Math.min(afterLine, Math.max(0, Number(cartDiscount) || 0));
    let taxAmount = 0;
    cart.forEach((item) => {
      const gross = item.unitPrice * item.quantity;
      const net = gross - (gross * (Number(item.discountPercent) || 0)) / 100;
      const share = afterLine > 0 ? (cDisc * net) / afterLine : 0;
      const taxable = Math.max(0, net - share);
      taxAmount += (taxable * item.taxPercent) / 100;
    });
    const taxableAmount = Math.max(0, afterLine - cDisc);
    const grandTotal = taxableAmount + taxAmount;
    return {
      subtotal,
      discountAmount: lineDiscount + cDisc,
      taxableAmount,
      taxAmount,
      grandTotal: Math.round(grandTotal * 100) / 100,
    };
  }, [cart, cartDiscount]);

  const addToCart = (prod) => {
    if (!prod.isActive) return;
    setCart((prev) => {
      const existing = prev.find((i) => i.productId === prod.id);
      if (existing) {
        if (prod.trackInventory && existing.quantity + 1 > prod.stockQty) {
          pushToast(`Only ${prod.stockQty} ${prod.unit} available in stock.`, 'error');
          return prev;
        }
        return prev.map((i) => (i.productId === prod.id ? { ...i, quantity: i.quantity + 1 } : i));
      }
      if (prod.trackInventory && prod.stockQty < 1) {
        pushToast(`${prod.productName} is out of stock.`, 'error');
        return prev;
      }
      return [
        ...prev,
        {
          productId: prod.id,
          productCode: prod.productCode,
          productName: prod.productName,
          unit: prod.unit,
          unitPrice: prod.sellingPrice,
          taxPercent: prod.taxPercent,
          trackInventory: prod.trackInventory,
          stockQty: prod.stockQty,
          quantity: 1,
          discountPercent: 0,
        },
      ];
    });
  };

  const handleBarcodeSubmit = async (e) => {
    e.preventDefault();
    if (!barcodeInput.trim()) return;
    try {
      const res = await posService.getProductByBarcode(barcodeInput.trim(), selectedBranchId);
      const p = res.data.product;
      addToCart(p);
      if (p.batchNumber) {
        pushToast(`Added ${p.productName} (Batch ${p.batchNumber}${p.bestBeforeDate ? `, BB ${p.bestBeforeDate.slice(0, 10)}` : ''})`);
      }
      setBarcodeInput('');
    } catch (err) {
      pushToast(err.message || 'Product not found.', 'error');
    }
  };

  const updateCartQty = (productId, nextQty) => {
    const qty = Number(nextQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      setCart((prev) => prev.filter((i) => i.productId !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((i) => {
        if (i.productId !== productId) return i;
        if (i.trackInventory && qty > i.stockQty) {
          pushToast(`Max available: ${i.stockQty} ${i.unit}`, 'error');
          return i;
        }
        return { ...i, quantity: qty };
      })
    );
  };

  const updateCartDisc = (productId, val) => {
    const pct = Math.min(100, Math.max(0, Number(val) || 0));
    setCart((prev) => prev.map((i) => (i.productId === productId ? { ...i, discountPercent: pct } : i)));
  };

  const clearCart = () => {
    setCart([]);
    setCartDiscount('0');
    setActiveHeldBillId(null);
    idempotencyRef.current = crypto.randomUUID();
  };

  const handleHoldBill = async () => {
    if (cart.length === 0) return;
    try {
      await posService.holdBill({
        branch_id: selectedBranchId ? Number(selectedBranchId) : undefined,
        pos_counter_id: selectedCounterId ? Number(selectedCounterId) : undefined,
        customer_id: selectedCustomerId ? Number(selectedCustomerId) : null,
        items: cart,
        cart_discount_amount: Number(cartDiscount) || 0,
      });
      clearCart();
      pushToast('Bill placed on hold.');
      loadDashboard();
    } catch (err) {
      pushToast(err.message || 'Unable to hold bill.', 'error');
    }
  };

  const handleResumeHeld = (hb) => {
    setCart(Array.isArray(hb.items) ? hb.items : []);
    setCartDiscount(String(hb.cartDiscountAmount || 0));
    if (hb.customerId) setSelectedCustomerId(String(hb.customerId));
    setActiveHeldBillId(hb.id);
    idempotencyRef.current = crypto.randomUUID();
    setTab('billing');
    pushToast(`Resumed held bill ${hb.holdReference}.`);
  };

  const openCheckout = () => {
    if (cart.length === 0) return;
    if (!dashboard?.currentSession) {
      pushToast('Please open a POS day session first.', 'error');
      setOpenSessionModal(true);
      return;
    }
    setPayments([{ methodCode: 'CASH', amount: totals.grandTotal.toFixed(2), referenceNumber: '' }]);
    setPaymentModal(true);
  };

  const paymentTotal = payments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const cashChange = Math.max(0, paymentTotal - totals.grandTotal);

  const handleCompleteBill = async () => {
    setPaying(true);
    try {
      const res = await posService.createBill({
        branch_id: selectedBranchId ? Number(selectedBranchId) : undefined,
        pos_counter_id: selectedCounterId ? Number(selectedCounterId) : undefined,
        customer_id: selectedCustomerId ? Number(selectedCustomerId) : null,
        held_bill_id: activeHeldBillId,
        idempotency_key: idempotencyRef.current,
        place_of_supply: placeOfSupply,
        cart_discount_amount: Number(cartDiscount) || 0,
        items: cart.map((i) => ({
          product_id: i.productId,
          quantity: i.quantity,
          discount_percent: Number(i.discountPercent) || 0,
        })),
        payments: payments.map((p) => ({
          method_code: p.methodCode,
          amount: Number(p.amount) || 0,
          reference_number: p.referenceNumber || undefined,
        })),
      });
      setPaymentModal(false);
      setReceiptModal(res.data.invoice);
      clearCart();
      pushToast(`Invoice ${res.data.invoice.invoiceNumber} generated!`);
      loadDashboard();
      loadProducts();
    } catch (err) {
      pushToast(err.message || 'Payment failed.', 'error');
    } finally {
      setPaying(false);
    }
  };

  const handleOpenSession = async (e) => {
    e.preventDefault();
    try {
      await posService.openSession({
        branch_id: selectedBranchId ? Number(selectedBranchId) : undefined,
        pos_counter_id: selectedCounterId ? Number(selectedCounterId) : undefined,
        opening_cash: Number(openingCash) || 0,
      });
      setOpenSessionModal(false);
      pushToast('POS session opened.');
      loadDashboard();
    } catch (err) {
      pushToast(err.message, 'error');
    }
  };

  const denomTotal = [500, 200, 100, 50, 20, 10, 5, 2, 1].reduce(
    (sum, d) => sum + d * (Math.max(0, Math.floor(Number(denoms[d]) || 0))),
    0
  ) + (Math.max(0, Number(denoms.coins) || 0));
  const hasDenomInput = Object.values(denoms).some((v) => v !== '' && Number(v) > 0);

  const handleCloseSession = async (e) => {
    e.preventDefault();
    if (!dashboard?.currentSession) return;
    try {
      const effectiveActual = hasDenomInput ? denomTotal : Number(actualCash);
      await posService.closeSession(dashboard.currentSession.id, {
        actual_cash: effectiveActual,
        denomination_json: hasDenomInput ? denoms : undefined,
        closing_notes: closingNotes,
      });
      setCloseSessionModal(false);
      setActualCash('');
      setClosingNotes('');
      setDenoms({ 500: '', 200: '', 100: '', 50: '', 20: '', 10: '', 5: '', 2: '', 1: '', coins: '' });
      pushToast('POS session closed with denomination tally.');
      loadDashboard();
      if (tab === 'sessions') loadSessions();
    } catch (err) {
      pushToast(err.message, 'error');
    }
  };

  const handleAddCustomer = async (e) => {
    e.preventDefault();
    try {
      const res = await customerService.create(custForm);
      const created = res.data.customer;
      setCustomers((p) => [...p, created]);
      setSelectedCustomerId(String(created.id));
      setCustForm({ full_name: '', phone: '', email: '', billing_address: '' });
      setNewCustomerModal(false);
      pushToast('Customer added.');
    } catch (err) {
      pushToast(err.message, 'error');
    }
  };

  const openBillDetail = async (billId) => {
    try {
      const res = await posService.getBillById(billId);
      setReceiptModal(res.data.invoice);
    } catch (err) {
      pushToast(err.message, 'error');
    }
  };

  const openReturn = async (billId) => {
    try {
      const res = await posService.getBillById(billId);
      setReturnModal(res.data.invoice);
      setReturnQtys({});
      setReturnReason('');
      setReturnMethod('CASH');
    } catch (err) {
      pushToast(err.message, 'error');
    }
  };

  const handleProcessReturn = async () => {
    if (!returnModal) return;
    const items = Object.entries(returnQtys)
      .filter(([, q]) => Number(q) > 0)
      .map(([invItemId, q]) => ({ invoice_item_id: Number(invItemId), quantity: Number(q) }));
    if (items.length === 0) {
      pushToast('Select at least one item quantity to return.', 'error');
      return;
    }
    try {
      const res = await posService.createReturn({
        original_invoice_id: returnModal.id,
        reason: returnReason,
        refund_payment_method_code: returnMethod,
        items,
        restock_inventory: true,
      });
      setReturnModal(null);
      pushToast(`Return ${res.data.salesReturn.returnNumber} processed (${fmt(res.data.salesReturn.refundAmount)}).`);
      loadBills();
      loadDashboard();
      loadProducts();
    } catch (err) {
      pushToast(err.message, 'error');
    }
  };

  const handleCancelBill = async () => {
    if (!cancelModal) return;
    try {
      await posService.cancelBill(cancelModal.id, cancelReason);
      setCancelModal(null);
      setCancelReason('');
      pushToast('Bill cancelled and ledger reversed.');
      loadBills();
      loadDashboard();
      loadProducts();
    } catch (err) {
      pushToast(err.message, 'error');
    }
  };

  const handleReprint = async (inv) => {
    try {
      await posService.reprintBill(inv.id, 'Receipt print');
    } catch {
      // Allow browser print even if reprint audit fails
    }
    window.print();
  };

  const activeSession = dashboard?.currentSession;

  return (
    <AppLayout title="POS Billing System">
      {/* Compact POS Status Header */}
      <div className="page-header no-print">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            POS Counter Workspace
            {activeSession ? (
              <span className="badge badge-success">Session Open: {activeSession.sessionNumber}</span>
            ) : (
              <span className="badge badge-warning">Session Closed</span>
            )}
          </h1>
          <p style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
            <span><strong>Cashier:</strong> {user?.fullName}</span>
            <span><strong>Time:</strong> {clock.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span>
            <span><strong>Today:</strong> {fmt(dashboard?.todaySales)} ({dashboard?.completedBills || 0} bills)</span>
            <span><strong>Held:</strong> {dashboard?.heldBillsCount || 0}</span>
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {isAllBranchUser && (
            <>
              <select className="select" style={{ width: 'auto' }} value={selectedBranchId} onChange={(e) => {
                setSelectedBranchId(e.target.value);
                const nextCnt = counters.find((c) => String(c.branchId) === e.target.value);
                setSelectedCounterId(nextCnt ? String(nextCnt.id) : '');
              }}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.branchName}</option>)}
              </select>
              <select className="select" style={{ width: 'auto' }} value={selectedCounterId} onChange={(e) => setSelectedCounterId(e.target.value)}>
                {branchCounters.map((c) => <option key={c.id} value={c.id}>{c.counterName}</option>)}
              </select>
            </>
          )}
          {activeSession ? (
            <button type="button" className="btn btn-secondary" onClick={() => setCloseSessionModal(true)}>
              <DoorClosed size={16} /> Close Day
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => setOpenSessionModal(true)}>
              <DoorOpen size={16} /> Open Day Session
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="tab-bar no-print">
        <button type="button" className={`tab-btn ${tab === 'billing' ? 'active' : ''}`} onClick={() => setTab('billing')}>
          <ShoppingCart size={16} /> Billing Counter
        </button>
        <button type="button" className={`tab-btn ${tab === 'held' ? 'active' : ''}`} onClick={() => setTab('held')}>
          <PauseCircle size={16} /> Held Bills ({dashboard?.heldBillsCount || 0})
        </button>
        <button type="button" className={`tab-btn ${tab === 'bills' ? 'active' : ''}`} onClick={() => setTab('bills')}>
          <Receipt size={16} /> Bills &amp; Returns
        </button>
        <button type="button" className={`tab-btn ${tab === 'sessions' ? 'active' : ''}`} onClick={() => setTab('sessions')}>
          <Clock size={16} /> Day Sessions
        </button>
      </div>

      {/* ==================== BILLING TAB ==================== */}
      {tab === 'billing' && (
        <div className="pos-layout">
          <div className="card">
            <div className="filters-bar" style={{ gridTemplateColumns: '1.4fr 1.2fr 1fr 1fr' }}>
              <div className="input-icon-left">
                <Search size={16} />
                <input className="input" placeholder="Search name or SKU…" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              <form onSubmit={handleBarcodeSubmit} className="input-icon-left">
                <Barcode size={16} />
                <input className="input" placeholder="Scan barcode + Enter" value={barcodeInput} onChange={(e) => setBarcodeInput(e.target.value)} />
              </form>
              <select className="select" value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
                <option value="">All Categories</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.categoryName}</option>)}
              </select>
              <select className="select" value={brandFilter} onChange={(e) => setBrandFilter(e.target.value)}>
                <option value="">All Brands</option>
                {brands.map((b) => <option key={b.id} value={b.id}>{b.brandName}</option>)}
              </select>
            </div>

            {loadingProducts ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: 48 }}><div className="spinner spinner-dark spinner-lg" /></div>
            ) : products.length === 0 ? (
              <div className="empty-state"><h3>No matching products</h3></div>
            ) : (
              <div className="pos-products-grid">
                {products.map((p) => {
                  const outOfStock = p.trackInventory && p.stockQty <= 0;
                  return (
                    <button key={p.id} type="button" className="pos-product-card" disabled={outOfStock} onClick={() => addToCart(p)}>
                      <div>
                        <div className="pos-product-name">{p.productName}</div>
                        <div className="pos-product-meta">{p.productCode} · {p.brandName || 'General'}</div>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 6 }}>
                        <div>
                          <div className="pos-product-price money">{fmt(p.sellingPrice)}</div>
                          <div className="pos-product-meta">per {p.unit} · GST {p.taxPercent}%</div>
                        </div>
                        <span className={`badge ${outOfStock ? 'badge-danger' : 'badge-success'}`} style={{ fontSize: '0.68rem' }}>
                          {p.trackInventory ? `${p.stockQty} left` : 'Open'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Cart */}
          <div className="card pos-cart">
            <div className="card-header">
              <strong>Current Bill ({cart.reduce((s, i) => s + i.quantity, 0)} items)</strong>
              {cart.length > 0 && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={clearCart}>Clear</button>
              )}
            </div>

            <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-color)', display: 'flex', gap: 8 }}>
              <select className="select" value={selectedCustomerId} onChange={(e) => setSelectedCustomerId(e.target.value)} aria-label="Customer">
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.fullName}{c.phone ? ` (${c.phone})` : ''}</option>
                ))}
              </select>
              <button type="button" className="btn btn-secondary btn-icon" title="Add Customer" onClick={() => setNewCustomerModal(true)}>
                <UserPlus size={16} />
              </button>
            </div>

            <div className="pos-cart-items">
              {cart.length === 0 ? (
                <div className="empty-state" style={{ padding: 28 }}>
                  <ShoppingCart size={28} />
                  <p style={{ margin: '8px 0 0' }}>Tap a product or scan a barcode to start billing.</p>
                </div>
              ) : cart.map((item) => {
                const gross = item.unitPrice * item.quantity;
                const net = gross - (gross * item.discountPercent) / 100;
                const tax = (net * item.taxPercent) / 100;
                return (
                  <div className="cart-item" key={item.productId}>
                    <div className="cart-item-top">
                      <div>
                        <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>{item.productName}</div>
                        <div className="pos-product-meta">{fmt(item.unitPrice)} / {item.unit} · GST {item.taxPercent}%</div>
                      </div>
                      <button type="button" className="btn btn-ghost btn-icon" onClick={() => updateCartQty(item.productId, 0)} aria-label="Remove">
                        <Trash2 size={14} color="var(--danger-text)" />
                      </button>
                    </div>
                    <div className="cart-item-controls">
                      <div className="qty-stepper">
                        <button type="button" onClick={() => updateCartQty(item.productId, item.quantity - 1)}><Minus size={12} /></button>
                        <input type="number" min="1" step="1" value={item.quantity} onChange={(e) => updateCartQty(item.productId, e.target.value)} />
                        <button type="button" onClick={() => updateCartQty(item.productId, item.quantity + 1)}><Plus size={12} /></button>
                      </div>
                      <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                        Disc%
                        <input type="number" min="0" max="100" className="input" style={{ width: 56, padding: '3px 6px', fontSize: '0.78rem' }}
                          value={item.discountPercent} onChange={(e) => updateCartDisc(item.productId, e.target.value)} />
                      </label>
                      <strong className="money">{fmt(net + tax)}</strong>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="totals-box">
              <div className="totals-row"><span>Subtotal</span><span className="money">{fmt(totals.subtotal)}</span></div>
              <div className="totals-row">
                <span>Bill Discount (₹)</span>
                <input type="number" min="0" className="input" style={{ width: 90, padding: '3px 8px', fontSize: '0.82rem', textAlign: 'right' }}
                  value={cartDiscount} onChange={(e) => setCartDiscount(e.target.value)} />
              </div>
              <div className="totals-row"><span>Total Discount</span><span className="money">-{fmt(totals.discountAmount)}</span></div>
              <div className="totals-row"><span>Taxable Amount</span><span className="money">{fmt(totals.taxableAmount)}</span></div>
              <div className="totals-row"><span>GST Tax</span><span className="money">{fmt(totals.taxAmount)}</span></div>
              <div className="totals-row grand"><span>Grand Total</span><span className="money">{fmt(totals.grandTotal)}</span></div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr', gap: 8, marginTop: 10 }}>
                <button type="button" className="btn btn-secondary" disabled={cart.length === 0} onClick={handleHoldBill}>
                  <PauseCircle size={16} /> Hold
                </button>
                <button type="button" className="btn btn-primary" disabled={cart.length === 0} onClick={openCheckout}>
                  <Receipt size={16} /> Pay {fmt(totals.grandTotal)}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== HELD BILLS TAB ==================== */}
      {tab === 'held' && (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Ref</th><th>Branch / Counter</th><th>Customer</th><th>Items</th><th>Held By</th><th>Held At</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {heldBills.length === 0 ? (
                  <tr><td colSpan={7} className="empty-state">No held bills at the moment.</td></tr>
                ) : heldBills.map((h) => (
                  <tr key={h.id}>
                    <td><strong>{h.holdReference}</strong></td>
                    <td>{h.branchName} · {h.posCounterName}</td>
                    <td>{h.customerName}</td>
                    <td>{Array.isArray(h.items) ? h.items.length : 0} item(s)</td>
                    <td>{h.cashierName}</td>
                    <td>{formatDateTime(h.createdAt)}</td>
                    <td className="text-right">
                      <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => handleResumeHeld(h)}><Play size={14} /> Resume</button>
                        <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--danger-text)' }} onClick={async () => {
                          await posService.deleteHeldBill(h.id);
                          pushToast('Held bill removed.');
                          loadHeld();
                          loadDashboard();
                        }}>Cancel</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== BILLS & RETURNS TAB ==================== */}
      {tab === 'bills' && (
        <div className="card">
          <div className="filters-bar" style={{ gridTemplateColumns: '1fr auto' }}>
            <div className="input-icon-left">
              <Search size={16} />
              <input className="input" placeholder="Search invoice number or customer…" value={billSearch} onChange={(e) => setBillSearch(e.target.value)} />
            </div>
            <button type="button" className="btn btn-secondary" onClick={loadBills}>Search</button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Invoice</th><th>Source</th><th>Branch</th><th>Customer</th><th className="text-right">Total</th><th>Status</th><th>Date</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {bills.length === 0 ? (
                  <tr><td colSpan={8} className="empty-state">No invoices found.</td></tr>
                ) : bills.map((b) => (
                  <tr key={b.id}>
                    <td><strong>{b.invoiceNumber}</strong></td>
                    <td><span className="badge badge-neutral">{b.sourceType}</span></td>
                    <td>{b.branchName}</td>
                    <td>{b.customerName}</td>
                    <td className="text-right money"><strong>{fmt(b.grandTotal)}</strong></td>
                    <td>
                      <span className={`badge ${b.status === 'CANCELLED' ? 'badge-danger' : b.paymentStatus.includes('REFUND') ? 'badge-warning' : 'badge-success'}`}>
                        {b.status === 'CANCELLED' ? 'Cancelled' : b.paymentStatus}
                      </span>
                    </td>
                    <td>{formatDateTime(b.billedAt)}</td>
                    <td className="text-right">
                      <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
                        <button type="button" className="btn btn-ghost btn-icon" title="View / Print" onClick={() => openBillDetail(b.id)}><Printer size={15} /></button>
                        {canReturn && b.status === 'COMPLETED' && (
                          <button type="button" className="btn btn-ghost btn-icon" title="Sales Return" onClick={() => openReturn(b.id)}><RotateCcw size={15} /></button>
                        )}
                        {canCancel && b.status === 'COMPLETED' && (
                          <button type="button" className="btn btn-ghost btn-icon" title="Cancel Bill" style={{ color: 'var(--danger-text)' }} onClick={() => { setCancelModal(b); setCancelReason(''); }}><Ban size={15} /></button>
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

      {/* ==================== SESSIONS TAB ==================== */}
      {tab === 'sessions' && (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Session</th><th>Counter</th><th>Cashier</th><th className="text-right">Opening</th><th className="text-right">Cash / UPI / Card</th><th className="text-right">Expected / Actual</th><th>Status</th><th className="text-right">Action</th></tr></thead>
              <tbody>
                {sessions.length === 0 ? (
                  <tr><td colSpan={8} className="empty-state">No POS sessions recorded yet.</td></tr>
                ) : sessions.map((s) => (
                  <tr key={s.id}>
                    <td><strong>{s.sessionNumber}</strong><div className="user-cell-sub">{formatDateTime(s.openedAt)}</div></td>
                    <td>{s.branchName} · {s.posCounterName}</td>
                    <td>{s.cashierName}</td>
                    <td className="text-right money">{fmt(s.openingCash)}</td>
                    <td className="text-right money">{fmt(s.totalCashSales)} / {fmt(s.totalUpiSales)} / {fmt(s.totalCardSales)}</td>
                    <td className="text-right money">
                      {s.expectedCash !== null ? `${fmt(s.expectedCash)} / ${fmt(s.actualCash)}` : '—'}
                      {s.cashDifference !== null && s.cashDifference !== 0 && (
                        <div className="user-cell-sub" style={{ color: 'var(--danger-text)' }}>Diff: {fmt(s.cashDifference)}</div>
                      )}
                    </td>
                    <td><span className={`badge ${s.status === 'OPEN' ? 'badge-success' : s.status === 'REVIEWED' ? 'badge-brand' : 'badge-neutral'}`}>{s.status}</span></td>
                    <td className="text-right">
                      <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
                        {canReviewSession && s.status === 'CLOSED' && (
                          <button type="button" className="btn btn-secondary btn-sm" onClick={async () => {
                            await posService.reviewSession(s.id);
                            pushToast('Session reviewed.');
                            loadSessions();
                          }}><CheckCircle2 size={14} /> Review</button>
                        )}
                        {canReopenSession && ['CLOSED', 'REVIEWED'].includes(s.status) && (
                          <button type="button" className="btn btn-ghost btn-sm" onClick={async () => {
                            const reason = window.prompt('Enter reason to reopen this closed POS session:');
                            if (!reason || !reason.trim()) return;
                            try {
                              await posService.reopenSession(s.id, reason.trim());
                              pushToast('Session reopened with audit log.');
                              loadSessions();
                              loadDashboard();
                            } catch (err) { pushToast(err.message, 'error'); }
                          }}><RotateCcw size={13} /> Reopen</button>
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

      {/* ==================== MODALS ==================== */}
      <Modal isOpen={openSessionModal} onClose={() => setOpenSessionModal(false)} title="Open POS Day Session" size="sm"
        footer={<>
          <button type="button" className="btn btn-secondary" onClick={() => setOpenSessionModal(false)}>Cancel</button>
          <button type="submit" form="open-sess-form" className="btn btn-primary">Open Session</button>
        </>}>
        <form id="open-sess-form" className="form-stack" onSubmit={handleOpenSession}>
          <div className="field">
            <label className="field-label">Opening Cash Amount (₹)</label>
            <input type="number" min="0" step="0.01" className="input" value={openingCash} onChange={(e) => setOpeningCash(e.target.value)} required />
          </div>
        </form>
      </Modal>

      <Modal isOpen={closeSessionModal} onClose={() => setCloseSessionModal(false)} title="Close POS Day Session"
        footer={<>
          <button type="button" className="btn btn-secondary" onClick={() => setCloseSessionModal(false)}>Cancel</button>
          <button type="submit" form="close-sess-form" className="btn btn-danger">Close Session</button>
        </>}>
        {activeSession && (
          <form id="close-sess-form" className="form-stack" onSubmit={handleCloseSession}>
            <div className="alert alert-info" style={{ flexDirection: 'column', gap: 4 }}>
              <div><strong>Opening Cash:</strong> {fmt(activeSession.openingCash)} · <strong>Bills:</strong> {activeSession.completedBillCount}</div>
              <div><strong>Cash / UPI / Card Sales:</strong> {fmt(activeSession.totalCashSales)} / {fmt(activeSession.totalUpiSales)} / {fmt(activeSession.totalCardSales)}</div>
              <div><strong>Refunds:</strong> {fmt(activeSession.totalRefunds)} · <strong>Expected Drawer Cash:</strong> {fmt(activeSession.expectedCash)}</div>
            </div>
            <div>
              <strong style={{ fontSize: '0.84rem', display: 'block', marginBottom: 6 }}>Indian Currency Denomination Count</strong>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6 }}>
                {[500, 200, 100, 50, 20, 10, 5, 2, 1].map((d) => (
                  <div key={d} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.82rem' }}>
                    <span style={{ width: 42, fontWeight: 600 }}>₹{d}</span>
                    <input type="number" min="0" step="1" className="input" style={{ padding: '4px 8px' }} placeholder="Qty"
                      value={denoms[d]} onChange={(e) => setDenoms((p) => ({ ...p, [d]: e.target.value }))} />
                    <span style={{ width: 72, textAlign: 'right', color: 'var(--text-muted)' }}>{fmt(d * (Number(denoms[d]) || 0))}</span>
                  </div>
                ))}
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.82rem' }}>
                  <span style={{ width: 42, fontWeight: 600 }}>Coins</span>
                  <input type="number" min="0" step="0.5" className="input" style={{ padding: '4px 8px' }} placeholder="₹"
                    value={denoms.coins} onChange={(e) => setDenoms((p) => ({ ...p, coins: e.target.value }))} />
                  <span style={{ width: 72, textAlign: 'right', color: 'var(--text-muted)' }}>{fmt(Number(denoms.coins) || 0)}</span>
                </div>
              </div>
            </div>
            <div className="field">
              <label className="field-label">{hasDenomInput ? 'Total Physical Cash (from Denomination Count)' : 'Actual Cash Counted (₹)'}</label>
              <input type="number" min="0" step="0.01" className="input"
                value={hasDenomInput ? denomTotal.toFixed(2) : actualCash}
                onChange={(e) => setActualCash(e.target.value)}
                readOnly={hasDenomInput} required={!hasDenomInput} />
              {(hasDenomInput || actualCash !== '') && (
                <span className="field-hint">
                  Variance: <strong>{fmt((hasDenomInput ? denomTotal : Number(actualCash)) - Number(activeSession.expectedCash || 0))}</strong>
                </span>
              )}
            </div>
            <div className="field">
              <label className="field-label">Closing Notes</label>
              <input className="input" value={closingNotes} onChange={(e) => setClosingNotes(e.target.value)} placeholder="Optional remarks" />
            </div>
          </form>
        )}
      </Modal>

      <Modal isOpen={paymentModal} onClose={() => setPaymentModal(false)} title="Collect Payment"
        footer={<>
          <button type="button" className="btn btn-secondary" onClick={() => setPaymentModal(false)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={paying || paymentTotal + 0.001 < totals.grandTotal} onClick={handleCompleteBill}>
            {paying && <span className="spinner" />} Complete Bill
          </button>
        </>}>
        <div className="form-stack">
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: 12, background: 'var(--brand-primary-soft)', borderRadius: 10 }}>
            <strong>Total Payable</strong>
            <strong className="money" style={{ fontSize: '1.25rem', color: 'var(--brand-primary)' }}>{fmt(totals.grandTotal)}</strong>
          </div>
          <div className="field">
            <label className="field-label">Place of Supply (determines CGST+SGST vs IGST)</label>
            <select className="select" value={placeOfSupply} onChange={(e) => setPlaceOfSupply(e.target.value)}>
              {['Andhra Pradesh', 'Telangana', 'Karnataka', 'Tamil Nadu', 'Maharashtra', 'Kerala', 'Odisha', 'Delhi'].map((st) => (
                <option key={st} value={st}>{st} {st === 'Andhra Pradesh' ? '(Intra-State: CGST+SGST)' : '(Inter-State: IGST)'}</option>
              ))}
            </select>
          </div>

          {payments.map((p, idx) => (
            <div key={idx} className="form-grid-3" style={{ alignItems: 'end' }}>
              <div className="field">
                <label className="field-label">Method</label>
                <select className="select" value={p.methodCode} onChange={(e) => {
                  const v = e.target.value;
                  setPayments((prev) => prev.map((x, i) => i === idx ? { ...x, methodCode: v } : x));
                }}>
                  {paymentMethods.map((m) => <option key={m.id} value={m.methodCode}>{m.methodName}</option>)}
                </select>
              </div>
              <div className="field">
                <label className="field-label">Amount (₹)</label>
                <input type="number" min="0" step="0.01" className="input" value={p.amount} onChange={(e) => {
                  const v = e.target.value;
                  setPayments((prev) => prev.map((x, i) => i === idx ? { ...x, amount: v } : x));
                }} />
              </div>
              <div className="field" style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                <input className="input" placeholder="UPI/Card ref #" value={p.referenceNumber} onChange={(e) => {
                  const v = e.target.value;
                  setPayments((prev) => prev.map((x, i) => i === idx ? { ...x, referenceNumber: v } : x));
                }} />
                {payments.length > 1 && (
                  <button type="button" className="btn btn-ghost btn-icon" onClick={() => setPayments((prev) => prev.filter((_, i) => i !== idx))}><X size={16} /></button>
                )}
              </div>
            </div>
          ))}

          <button type="button" className="btn btn-secondary btn-sm" style={{ alignSelf: 'flex-start' }}
            onClick={() => setPayments((prev) => [...prev, { methodCode: 'UPI', amount: Math.max(0, totals.grandTotal - paymentTotal).toFixed(2), referenceNumber: '' }])}>
            <Plus size={14} /> Add Split Payment
          </button>

          <div className="totals-box" style={{ borderRadius: 10, border: '1px solid var(--border-color)' }}>
            <div className="totals-row"><span>Total Paid</span><strong className="money">{fmt(paymentTotal)}</strong></div>
            <div className="totals-row"><span>Cash Change / Balance</span><strong className="money" style={{ color: 'var(--success-text)' }}>{fmt(cashChange)}</strong></div>
          </div>
        </div>
      </Modal>

      <Modal isOpen={Boolean(receiptModal)} onClose={() => setReceiptModal(null)} title={`Invoice ${receiptModal?.invoiceNumber || ''}`}
        footer={<>
          <div style={{ display: 'flex', gap: 6, marginRight: 'auto' }}>
            <button type="button" className={`btn btn-sm ${printFormat === '80mm' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setPrintFormat('80mm')}>80mm Thermal</button>
            <button type="button" className={`btn btn-sm ${printFormat === 'a4' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setPrintFormat('a4')}>A4 Tax Invoice</button>
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => setReceiptModal(null)}>Close</button>
          <button type="button" className="btn btn-primary" onClick={() => handleReprint(receiptModal)}>
            <Printer size={16} /> Print ({printFormat.toUpperCase()})
          </button>
        </>}>
        {receiptModal && (
          <div className={printFormat === '80mm' ? 'receipt-paper' : 'invoice-a4-paper'} style={printFormat === '80mm' ? { maxWidth: 320, margin: '0 auto' } : { padding: 14, border: '1px solid var(--border-color)', borderRadius: 8 }}>
            <div className="receipt-header">
              <h4>{receiptModal.company?.legal_name || 'Rasapoorna Foods Pvt. Ltd.'}</h4>
              <div style={{ fontSize: '0.78rem' }}>{receiptModal.branchName}{receiptModal.posCounterName ? ` · ${receiptModal.posCounterName}` : ''}</div>
              {receiptModal.branchAddress && <div style={{ fontSize: '0.74rem' }}>{receiptModal.branchAddress}</div>}
              <div style={{ fontSize: '0.74rem' }}>GSTIN: {receiptModal.branchGstin || receiptModal.company?.gstin || '—'} · FSSAI: {receiptModal.branchFssai || receiptModal.company?.fssai_no || '—'}</div>
              <div style={{ marginTop: 4 }}><strong>{receiptModal.sourceType === 'CATERING' ? 'TAX INVOICE (SAC 996334)' : 'TAX INVOICE'}: {receiptModal.invoiceNumber}</strong></div>
              <div style={{ fontSize: '0.76rem' }}>{formatDateTime(receiptModal.billedAt)} · {receiptModal.supplyType} · POS: {receiptModal.placeOfSupply}</div>
              <div style={{ fontSize: '0.76rem' }}>Customer: {receiptModal.customerName}{receiptModal.customerGstin ? ` · GSTIN: ${receiptModal.customerGstin}` : ''}</div>
            </div>
            <div className="table-wrap">
            <table className="data-table" style={{ fontSize: printFormat === '80mm' ? '0.72rem' : '0.8rem' }}>
              <thead><tr><th>Item</th>{printFormat === 'a4' && <th>HSN/SAC</th>}<th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Tax</th><th className="text-right">Total</th></tr></thead>
              <tbody>
                {receiptModal.items.map((it) => (
                  <tr key={it.id}>
                    <td>{it.productName}</td>
                    {printFormat === 'a4' && <td>{it.hsnSacCode || receiptModal.sacCode || '—'}</td>}
                    <td className="text-right">{it.quantity}</td>
                    <td className="text-right money">{fmt(it.unitPrice)}</td>
                    <td className="text-right money">{fmt(it.taxAmount)}</td>
                    <td className="text-right money">{fmt(it.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <div className="totals-box" style={{ background: 'transparent', fontSize: printFormat === '80mm' ? '0.76rem' : '0.84rem' }}>
              <div className="totals-row"><span>Subtotal</span><span className="money">{fmt(receiptModal.subtotal)}</span></div>
              <div className="totals-row"><span>Discount</span><span className="money">-{fmt(receiptModal.discountAmount)}</span></div>
              <div className="totals-row"><span>Taxable Value</span><span className="money">{fmt(receiptModal.taxableAmount)}</span></div>
              {receiptModal.supplyType === 'INTER_STATE' ? (
                <div className="totals-row"><span>IGST</span><span className="money">{fmt(receiptModal.igstAmount)}</span></div>
              ) : (
                <>
                  <div className="totals-row"><span>CGST</span><span className="money">{fmt(receiptModal.cgstAmount || receiptModal.taxAmount / 2)}</span></div>
                  <div className="totals-row"><span>SGST</span><span className="money">{fmt(receiptModal.sgstAmount || receiptModal.taxAmount / 2)}</span></div>
                </>
              )}
              <div className="totals-row grand"><span>Grand Total</span><span className="money">{fmt(receiptModal.grandTotal)}</span></div>
              <div style={{ fontSize: '0.74rem', marginTop: 4, fontStyle: 'italic' }}>{amountToWordsINR(receiptModal.grandTotal)}</div>
              <div className="totals-row"><span>Paid</span><span>{fmt(receiptModal.paidAmount)} ({receiptModal.paymentStatus})</span></div>
              {receiptModal.balanceDue > 0 && <div className="totals-row" style={{ color: 'var(--danger-text)' }}><strong>Balance Due (1100 AR)</strong><strong>{fmt(receiptModal.balanceDue)}</strong></div>}
              {receiptModal.changeAmount > 0 && <div className="totals-row"><span>Change Returned</span><span className="money">{fmt(receiptModal.changeAmount)}</span></div>}
              <div className="totals-row"><span>Mode</span><span>{receiptModal.payments.map((p) => `${p.paymentMethodCode}: ${fmt(p.amount)}`).join(', ')}</span></div>
            </div>
            <div style={{ textAlign: 'center', fontSize: '0.7rem', marginTop: 8, color: 'var(--text-muted)' }}>{receiptModal.company?.invoice_footer || 'Thank you for visiting Rasapoorna Foods!'}</div>
          </div>
        )}
      </Modal>

      <Modal isOpen={newCustomerModal} onClose={() => setNewCustomerModal(false)} title="Add Customer" size="sm"
        footer={<>
          <button type="button" className="btn btn-secondary" onClick={() => setNewCustomerModal(false)}>Cancel</button>
          <button type="submit" form="cust-form" className="btn btn-primary">Save Customer</button>
        </>}>
        <form id="cust-form" className="form-stack" onSubmit={handleAddCustomer}>
          <div className="field"><label className="field-label">Name *</label><input className="input" value={custForm.full_name} onChange={(e) => setCustForm((p) => ({ ...p, full_name: e.target.value }))} required /></div>
          <div className="field"><label className="field-label">Phone</label><input className="input" value={custForm.phone} onChange={(e) => setCustForm((p) => ({ ...p, phone: e.target.value }))} /></div>
          <div className="field"><label className="field-label">Email</label><input className="input" type="email" value={custForm.email} onChange={(e) => setCustForm((p) => ({ ...p, email: e.target.value }))} /></div>
          <div className="field"><label className="field-label">Address</label><input className="input" value={custForm.billing_address} onChange={(e) => setCustForm((p) => ({ ...p, billing_address: e.target.value }))} /></div>
        </form>
      </Modal>

      <Modal isOpen={Boolean(cancelModal)} onClose={() => setCancelModal(null)} title={`Cancel Bill ${cancelModal?.invoiceNumber || ''}`} size="sm"
        footer={<>
          <button type="button" className="btn btn-secondary" onClick={() => setCancelModal(null)}>Close</button>
          <button type="button" className="btn btn-danger" disabled={!cancelReason.trim()} onClick={handleCancelBill}>Confirm Cancel</button>
        </>}>
        <div className="form-stack">
          <div className="alert alert-warning"><AlertCircle size={18} /><span>This voids payments, restores stock, and reverses the posted accounting entry.</span></div>
          <div className="field"><label className="field-label">Cancellation Reason *</label><input className="input" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Enter reason" /></div>
        </div>
      </Modal>

      <Modal isOpen={Boolean(returnModal)} onClose={() => setReturnModal(null)} title={`Sales Return — ${returnModal?.invoiceNumber || ''}`}
        footer={<>
          <button type="button" className="btn btn-secondary" onClick={() => setReturnModal(null)}>Close</button>
          <button type="button" className="btn btn-primary" disabled={!returnReason.trim()} onClick={handleProcessReturn}>Process Return</button>
        </>}>
        {returnModal && (
          <div className="form-stack">
            <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Product</th><th className="text-right">Returnable</th><th className="text-right">Return Qty</th></tr></thead>
              <tbody>
                {returnModal.items.map((it) => (
                  <tr key={it.id}>
                    <td>{it.productName}</td>
                    <td className="text-right">{it.returnableQty}</td>
                    <td className="text-right">
                      <input type="number" min="0" max={it.returnableQty} step="1" className="input" style={{ width: 80, textAlign: 'right' }}
                        value={returnQtys[it.id] || ''} onChange={(e) => setReturnQtys((p) => ({ ...p, [it.id]: e.target.value }))} disabled={it.returnableQty <= 0} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <div className="form-grid-2">
              <div className="field"><label className="field-label">Refund Method</label>
                <select className="select" value={returnMethod} onChange={(e) => setReturnMethod(e.target.value)}>
                  {paymentMethods.map((m) => <option key={m.id} value={m.methodCode}>{m.methodName}</option>)}
                </select>
              </div>
              <div className="field"><label className="field-label">Return Reason *</label><input className="input" value={returnReason} onChange={(e) => setReturnReason(e.target.value)} /></div>
            </div>
          </div>
        )}
      </Modal>

      <ToastContainer toasts={toasts} />
    </AppLayout>
  );
}
