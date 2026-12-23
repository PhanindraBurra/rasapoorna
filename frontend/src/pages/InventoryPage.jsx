import { useCallback, useEffect, useState } from 'react';
import { Download, Plus, CheckCircle2, AlertTriangle, Package } from 'lucide-react';
import AppLayout from '../components/AppLayout';
import Modal from '../components/Modal';
import ToastContainer from '../components/Toast';
import { ItemsTab, SuppliersTab, CompanyProfileTab, VehiclesTab } from '../components/inventory/MastersTabs';
import PurchasesTab from '../components/inventory/PurchasesTab';
import { inventoryService, mastersService } from '../services/inventoryService';
import { posService } from '../services/posService';
import { metaService } from '../services/metaService';
import { useAuth } from '../context/AuthContext';
import { formatDate, formatDateTime } from '../utils/validation';

const fmt = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function InventoryPage() {
  const { hasPermission } = useAuth();
  const canManageMasters = hasPermission('masters:manage');
  const canManageSuppliers = hasPermission('suppliers:manage');
  const canManageVehicles = hasPermission('vehicles:manage');
  const canCreatePurchase = hasPermission('purchases:create');
  const canApprovePurchase = hasPermission('purchases:approve');
  const canAdjustStock = hasPermission('inventory:adjust');
  const canManageInv = hasPermission('inventory:manage');

  const [tab, setTab] = useState('dashboard');
  const [toasts, setToasts] = useState([]);
  const [locations, setLocations] = useState([]);
  const [uoms, setUoms] = useState([]);
  const [categories, setCategories] = useState([]);
  const [brands, setBrands] = useState([]);
  const [items, setItems] = useState([]);
  const [suppliers, setSuppliers] = useState([]);

  // Tab data
  const [summary, setSummary] = useState(null);
  const [balances, setBalances] = useState([]);
  const [locFilter, setLocFilter] = useState('');
  const [stockSearch, setStockSearch] = useState('');
  const [movements, setMovements] = useState([]);
  const [movSearch, setMovSearch] = useState('');
  const [movType, setMovType] = useState('');
  const [openingDocs, setOpeningDocs] = useState([]);
  const [wastageList, setWastageList] = useState([]);
  const [countList, setCountList] = useState([]);
  const [lowStock, setLowStock] = useState([]);
  const [expiry, setExpiry] = useState({ counts: { expired: 0, within7Days: 0, within15Days: 0, within30Days: 0 }, alerts: [] });
  const [expiryDays, setExpiryDays] = useState('30');

  // Modals
  const [openModal, setOpenModal] = useState(false);
  const [opForm, setOpForm] = useState({ branch_id: '', opening_date: new Date().toISOString().slice(0, 10), notes: '', post_immediately: true, items: [{ product_id: '', batch_number: '', quantity: '10', unit_cost: '0', best_before_date: '' }] });
  const [wastageModal, setWastageModal] = useState(false);
  const [wForm, setWForm] = useState({ branch_id: '', adjustment_type: 'WASTAGE', reason: '', auto_approve: true, items: [{ product_id: '', quantity: '1' }] });
  const [countModal, setCountModal] = useState(false);
  const [cForm, setCForm] = useState({ branch_id: '', reason: '', auto_approve: false, items: [{ product_id: '', physical_qty: '0' }] });

  const pushToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((p) => [...p, { id, message, type }]);
    setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 3500);
  }, []);

  const loadRefs = useCallback(async () => {
    try {
      const [locRes, uomRes, catRes, brRes, itRes, supRes] = await Promise.all([
        inventoryService.getLocations(),
        inventoryService.getUoms(),
        posService.getCategories(),
        metaService.getBrands(),
        mastersService.listItems({ limit: 200 }),
        hasPermission('suppliers:view') ? mastersService.listSuppliers() : Promise.resolve({ data: { suppliers: [] } }),
      ]);
      setLocations(locRes.data?.locations || []);
      setUoms(uomRes.data?.uoms || []);
      setCategories(catRes.data?.categories || []);
      setBrands(brRes.data?.brands || []);
      setItems(itRes.data?.items || []);
      setSuppliers(supRes.data?.suppliers || []);
    } catch (err) { pushToast(err.message, 'error'); }
  }, [hasPermission, pushToast]);

  const loadTabData = useCallback(async () => {
    try {
      if (tab === 'dashboard') {
        const r = await inventoryService.getSummary();
        setSummary(r.data);
      } else if (tab === 'stock') {
        const r = await inventoryService.getBalances({ branch_id: locFilter, search: stockSearch });
        setBalances(r.data?.balances || []);
      } else if (tab === 'ledger') {
        const r = await inventoryService.getMovements({ branch_id: locFilter, search: movSearch, movement_type: movType });
        setMovements(r.data?.movements || []);
      } else if (tab === 'opening') {
        const r = await inventoryService.listOpeningStock();
        setOpeningDocs(r.data?.documents || []);
      } else if (tab === 'wastage') {
        const r = await inventoryService.listWastage();
        setWastageList(r.data?.records || []);
      } else if (tab === 'counts') {
        const r = await inventoryService.listStockCounts();
        setCountList(r.data?.records || []);
      } else if (tab === 'low-stock') {
        const r = await inventoryService.getLowStock({ branch_id: locFilter });
        setLowStock(r.data?.alerts || []);
      } else if (tab === 'expiry') {
        const r = await inventoryService.getExpiryAlerts({ branch_id: locFilter, days: expiryDays });
        setExpiry(r.data);
      }
    } catch (err) { pushToast(err.message, 'error'); }
  }, [tab, locFilter, stockSearch, movSearch, movType, expiryDays, pushToast]);

  useEffect(() => { loadRefs(); }, [loadRefs]);
  useEffect(() => { loadTabData(); }, [loadTabData]);

  const tabs = [
    ['dashboard', 'Dashboard'],
    ['purchases', 'Purchases'],
    ['stock', 'Stock Overview'],
    ['ledger', 'Stock Ledger'],
    ['items', 'Items / RM'],
    ['suppliers', 'Suppliers'],
    ['opening', 'Opening Stock'],
    ['wastage', 'Wastage'],
    ['counts', 'Stock Count'],
    ['low-stock', 'Low Stock'],
    ['expiry', 'Expiry Alerts'],
    ['vehicles', 'Vehicles'],
    ['company', 'Company'],
  ];

  return (
    <AppLayout title="Inventory & Purchases">
      <ToastContainer toasts={toasts} />

      <div className="page-header no-print">
        <div>
          <h2 className="page-title"><Package size={20} style={{ verticalAlign: 'middle', marginRight: 8 }} />Inventory & Purchases</h2>
          <p className="page-subtitle">Central Kitchen, 3 Sales Branches &amp; In Transit — batch tracking, GST ITC purchases &amp; stock control.</p>
        </div>
      </div>

      <div className="tab-bar no-print" style={{ flexWrap: 'wrap' }}>
        {tabs.map(([k, label]) => (
          <button key={k} type="button" className={`tab-btn ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {tab === 'dashboard' && summary && (
        <div className="form-stack">
          <div className="stat-grid">
            <div className="card card-body"><div className="stat-label">Total Products</div><div className="stat-value">{summary.totalProducts}</div><div className="user-cell-sub">{summary.rawMaterials} RM · {summary.finishedGoods} FG</div></div>
            <div className="card card-body"><div className="stat-label">Stock Value (Cost)</div><div className="stat-value money">{fmt(summary.totalStockValue)}</div><div className="user-cell-sub">{summary.totalUnits} total units</div></div>
            <div className="card card-body"><div className="stat-label">Low Stock Alerts</div><div className="stat-value" style={{ color: summary.lowStockCount > 0 ? 'var(--danger-text)' : undefined }}>{summary.lowStockCount}</div></div>
            <div className="card card-body"><div className="stat-label">Expiry Risk (30d)</div><div className="stat-value" style={{ color: (summary.expiredBatchCount + summary.expiringBatchCount) > 0 ? 'var(--warning-text)' : undefined }}>{summary.expiringBatchCount}</div><div className="user-cell-sub">{summary.expiredBatchCount} expired</div></div>
          </div>

          <div className="split-2">
            <div className="card">
              <div className="card-header"><strong>Stock by Location</strong></div>
              <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Location</th><th>Type</th><th className="text-right">SKUs</th><th className="text-right">Qty</th><th className="text-right">Value</th></tr></thead>
                <tbody>
                  {summary.locations.map((l) => (
                    <tr key={l.id}><td><strong>{l.branchName}</strong></td><td><span className="badge badge-neutral">{l.branchType}</span></td><td className="text-right">{l.skuCount}</td><td className="text-right money">{l.totalQty}</td><td className="text-right money">{fmt(l.totalValue)}</td></tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
            <div className="card">
              <div className="card-header"><strong>Recent Stock Movements</strong></div>
              <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Item</th><th>Location</th><th>Type</th><th className="text-right">Delta</th></tr></thead>
                <tbody>
                  {summary.recentMovements.length === 0 ? <tr><td colSpan={4} className="empty-state">No movements yet.</td></tr> : summary.recentMovements.map((m) => (
                    <tr key={m.id}><td>{m.productName}</td><td>{m.branchName}</td><td>{m.movementType}</td><td className="text-right money" style={{ color: m.quantityDelta >= 0 ? 'var(--success-text)' : 'var(--danger-text)' }}>{m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}</td></tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'purchases' && (
        <PurchasesTab suppliers={suppliers} items={items} locations={locations} canCreate={canCreatePurchase} canApprove={canApprovePurchase} pushToast={pushToast} onStockChanged={loadTabData} />
      )}

      {tab === 'items' && <ItemsTab categories={categories} brands={brands} uoms={uoms} canManage={canManageMasters} pushToast={pushToast} onItemsChanged={loadRefs} />}
      {tab === 'suppliers' && <SuppliersTab canManage={canManageSuppliers} pushToast={pushToast} onSuppliersChanged={loadRefs} />}
      {tab === 'vehicles' && <VehiclesTab canManage={canManageVehicles} pushToast={pushToast} />}
      {tab === 'company' && <CompanyProfileTab canManage={canManageMasters} pushToast={pushToast} />}

      {tab === 'stock' && (
        <div className="card">
          <div className="card-header">
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <select className="select" style={{ width: 200 }} value={locFilter} onChange={(e) => setLocFilter(e.target.value)}>
                <option value="">All Locations</option>
                {locations.map((l) => <option key={l.id} value={l.id}>{l.branchName}</option>)}
              </select>
              <input className="input" style={{ width: 220 }} placeholder="Search item / SKU / batch" value={stockSearch} onChange={(e) => setStockSearch(e.target.value)} />
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Location</th><th>Item</th><th>Batch</th><th className="text-right">Qty</th><th className="text-right">Cost</th><th className="text-right">Value</th><th>Expiry</th><th>Status</th></tr></thead>
              <tbody>
                {balances.length === 0 ? <tr><td colSpan={8} className="empty-state">No stock balances found.</td></tr> : balances.map((b, i) => (
                  <tr key={`${b.branchId}-${b.productId}-${b.batchId || i}`}>
                    <td>{b.branchName}</td>
                    <td><strong>{b.productName}</strong><div className="user-cell-sub">{b.productCode} · {b.itemType}</div></td>
                    <td>{b.batchNumber || '—'}</td>
                    <td className="text-right money">{b.quantity} {b.unit}</td>
                    <td className="text-right money">{fmt(b.unitCost)}</td>
                    <td className="text-right money">{fmt(b.stockValue)}</td>
                    <td>{formatDate(b.bestBeforeDate)}</td>
                    <td><span className={`badge ${b.stockStatus === 'OK' ? 'badge-success' : b.stockStatus === 'EXPIRED' ? 'badge-danger' : 'badge-warning'}`}>{b.stockStatus}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'ledger' && (
        <div className="card">
          <div className="card-header">
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <select className="select" style={{ width: 180 }} value={locFilter} onChange={(e) => setLocFilter(e.target.value)}>
                <option value="">All Locations</option>
                {locations.map((l) => <option key={l.id} value={l.id}>{l.branchName}</option>)}
              </select>
              <select className="select" style={{ width: 180 }} value={movType} onChange={(e) => setMovType(e.target.value)}>
                <option value="">All Types</option>
                {['OPENING', 'PURCHASE', 'SALE', 'RETURN', 'CANCEL_RESTORE', 'CATERING', 'WASTAGE', 'COUNT_CORRECTION', 'ADJUSTMENT'].map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <input className="input" style={{ width: 200 }} placeholder="Search item / batch / ref" value={movSearch} onChange={(e) => setMovSearch(e.target.value)} />
            </div>
            <a className="btn btn-secondary btn-sm" href={`/api/inventory/movements?format=csv&branch_id=${locFilter}&movement_type=${movType}`}><Download size={14} /> Export CSV</a>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Date</th><th>Ref</th><th>Item</th><th>Batch</th><th>Location</th><th>Type</th><th className="text-right">In</th><th className="text-right">Out</th><th>Reason</th></tr></thead>
              <tbody>
                {movements.length === 0 ? <tr><td colSpan={9} className="empty-state">No movements found.</td></tr> : movements.map((m) => (
                  <tr key={m.id}>
                    <td>{formatDateTime(m.createdAt)}</td>
                    <td>{m.referenceType}#{m.referenceId}</td>
                    <td><strong>{m.productName}</strong></td>
                    <td>{m.batchNumber || '—'}</td>
                    <td>{m.branchName}</td>
                    <td><span className="badge badge-neutral">{m.movementType}</span></td>
                    <td className="text-right money" style={{ color: 'var(--success-text)' }}>{m.quantityIn || '—'}</td>
                    <td className="text-right money" style={{ color: 'var(--danger-text)' }}>{m.quantityOut || '—'}</td>
                    <td>{m.reason || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'opening' && (
        <div className="card">
          <div className="card-header"><strong>Opening Stock Documents</strong>{canAdjustStock && <button type="button" className="btn btn-primary btn-sm" onClick={() => { setOpForm({ branch_id: locations[0] ? String(locations[0].id) : '', opening_date: new Date().toISOString().slice(0, 10), notes: '', post_immediately: true, items: [{ product_id: '', batch_number: '', quantity: '10', unit_cost: '0', best_before_date: '' }] }); setOpenModal(true); }}><Plus size={14} /> New Opening Stock</button>}</div>
          <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Doc #</th><th>Date</th><th>Location</th><th className="text-right">Items</th><th className="text-right">Value</th><th>Status</th><th>Journal</th><th className="text-right">Action</th></tr></thead>
            <tbody>
              {openingDocs.length === 0 ? <tr><td colSpan={8} className="empty-state">No opening stock entries yet.</td></tr> : openingDocs.map((d) => (
                <tr key={d.id}><td><strong>{d.documentNumber}</strong></td><td>{formatDate(d.openingDate)}</td><td>{d.branchName}</td><td className="text-right">{d.itemCount}</td><td className="text-right money">{fmt(d.totalValue)}</td><td><span className={`badge ${d.status === 'POSTED' ? 'badge-success' : 'badge-warning'}`}>{d.status}</span></td><td>{d.journalNumber || '—'}</td><td className="text-right">{canAdjustStock && d.status === 'DRAFT' && <button type="button" className="btn btn-primary btn-sm" onClick={async () => { await inventoryService.postOpeningStock(d.id); pushToast('Posted.'); loadTabData(); }}>Post</button>}</td></tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {tab === 'wastage' && (
        <div className="card">
          <div className="card-header"><strong>Wastage / Spoilage / Damaged</strong>{canManageInv && <button type="button" className="btn btn-primary btn-sm" onClick={() => { setWForm({ branch_id: locations[0] ? String(locations[0].id) : '', adjustment_type: 'WASTAGE', reason: '', auto_approve: canAdjustStock, items: [{ product_id: '', quantity: '1' }] }); setWastageModal(true); }}><Plus size={14} /> Record Wastage</button>}</div>
          <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Ref #</th><th>Date</th><th>Location</th><th>Type</th><th>Reason</th><th className="text-right">Cost Impact</th><th>Status</th><th className="text-right">Action</th></tr></thead>
            <tbody>
              {wastageList.length === 0 ? <tr><td colSpan={8} className="empty-state">No wastage records yet.</td></tr> : wastageList.map((w) => (
                <tr key={w.id}><td><strong>{w.adjustmentNumber}</strong></td><td>{formatDate(w.adjustmentDate)}</td><td>{w.branchName}</td><td>{w.adjustmentType}</td><td>{w.reason}</td><td className="text-right money">{fmt(w.totalCostImpact)}</td><td><span className={`badge ${w.status === 'POSTED' ? 'badge-success' : 'badge-warning'}`}>{w.status}</span></td><td className="text-right">{canAdjustStock && w.status === 'DRAFT' && <button type="button" className="btn btn-primary btn-sm" onClick={async () => { await inventoryService.approveWastage(w.id); pushToast('Approved & posted.'); loadTabData(); }}><CheckCircle2 size={14} /> Approve</button>}</td></tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {tab === 'counts' && (
        <div className="card">
          <div className="card-header"><strong>Physical Stock Counts & Adjustments</strong>{canManageInv && <button type="button" className="btn btn-primary btn-sm" onClick={() => { setCForm({ branch_id: locations[0] ? String(locations[0].id) : '', reason: '', auto_approve: false, items: [{ product_id: '', physical_qty: '0' }] }); setCountModal(true); }}><Plus size={14} /> New Stock Count</button>}</div>
          <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Ref #</th><th>Date</th><th>Location</th><th>Reason</th><th className="text-right">Cost Impact</th><th>Status</th><th className="text-right">Action</th></tr></thead>
            <tbody>
              {countList.length === 0 ? <tr><td colSpan={7} className="empty-state">No stock counts yet.</td></tr> : countList.map((c) => (
                <tr key={c.id}><td><strong>{c.adjustmentNumber}</strong></td><td>{formatDate(c.adjustmentDate)}</td><td>{c.branchName}</td><td>{c.reason}</td><td className="text-right money">{fmt(c.totalCostImpact)}</td><td><span className={`badge ${c.status === 'POSTED' ? 'badge-success' : 'badge-warning'}`}>{c.status}</span></td><td className="text-right">{canAdjustStock && c.status === 'DRAFT' && <button type="button" className="btn btn-primary btn-sm" onClick={async () => { await inventoryService.approveStockCount(c.id); pushToast('Approved & posted.'); loadTabData(); }}><CheckCircle2 size={14} /> Approve</button>}</td></tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {tab === 'low-stock' && (
        <div className="card">
          <div className="card-header"><strong><AlertTriangle size={16} style={{ verticalAlign: 'middle', marginRight: 6 }} />Low Stock Alerts</strong></div>
          <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Location</th><th>SKU</th><th>Product</th><th className="text-right">Available</th><th className="text-right">Reorder Level</th><th className="text-right">Suggested Order</th></tr></thead>
            <tbody>
              {lowStock.length === 0 ? <tr><td colSpan={6} className="empty-state">All stocked items are above reorder thresholds.</td></tr> : lowStock.map((a) => (
                <tr key={`${a.branchId}-${a.productId}`}><td>{a.branchName}</td><td>{a.productCode}</td><td><strong>{a.productName}</strong></td><td className="text-right money" style={{ color: 'var(--danger-text)' }}>{a.availableQty} {a.unit}</td><td className="text-right">{a.reorderLevel}</td><td className="text-right money"><strong>{a.suggestedReorderQty} {a.unit}</strong></td></tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {tab === 'expiry' && (
        <div className="card">
          <div className="card-header">
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <strong>Expiry Alerts</strong>
              <span className="badge badge-danger">Expired: {expiry.counts.expired}</span>
              <span className="badge badge-warning">≤7d: {expiry.counts.within7Days}</span>
              <span className="badge badge-neutral">≤15d: {expiry.counts.within15Days}</span>
              <span className="badge badge-neutral">≤30d: {expiry.counts.within30Days}</span>
            </div>
            <select className="select" style={{ width: 140 }} value={expiryDays} onChange={(e) => setExpiryDays(e.target.value)}>
              <option value="7">Next 7 days</option>
              <option value="15">Next 15 days</option>
              <option value="30">Next 30 days</option>
              <option value="90">Next 90 days</option>
            </select>
          </div>
          <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Product</th><th>Batch</th><th>Location</th><th className="text-right">Qty</th><th>Expiry</th><th className="text-right">Days Left</th><th className="text-right">Value at Risk</th><th>Bucket</th></tr></thead>
            <tbody>
              {expiry.alerts.length === 0 ? <tr><td colSpan={8} className="empty-state">No expiring batches in this window.</td></tr> : expiry.alerts.map((a) => (
                <tr key={a.batchId}><td><strong>{a.productName}</strong></td><td>{a.batchNumber}</td><td>{a.branchName}</td><td className="text-right">{a.quantity} {a.unit}</td><td>{formatDate(a.bestBeforeDate)}</td><td className="text-right">{a.daysRemaining}</td><td className="text-right money">{fmt(a.valueAtRisk)}</td><td><span className={`badge ${a.bucket === 'EXPIRED' ? 'badge-danger' : 'badge-warning'}`}>{a.bucket}</span></td></tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* Opening Stock Modal */}
      <Modal isOpen={openModal} onClose={() => setOpenModal(false)} title="Opening Stock Entry"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setOpenModal(false)}>Cancel</button><button type="submit" form="op-form" className="btn btn-primary">Save Opening Stock</button></>}>
        <form id="op-form" className="form-stack" onSubmit={async (e) => {
          e.preventDefault();
          try { await inventoryService.createOpeningStock(opForm); pushToast('Opening stock saved.'); setOpenModal(false); loadTabData(); } catch (err) { pushToast(err.message, 'error'); }
        }}>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Location *</label><select className="select" required value={opForm.branch_id} onChange={(e) => setOpForm((p) => ({ ...p, branch_id: e.target.value }))}>{locations.map((l) => <option key={l.id} value={l.id}>{l.branchName}</option>)}</select></div>
            <div className="field"><label className="field-label">Date</label><input type="date" className="input" value={opForm.opening_date} onChange={(e) => setOpForm((p) => ({ ...p, opening_date: e.target.value }))} /></div>
          </div>
          {opForm.items.map((it, idx) => (
            <div key={idx} className="card card-body" style={{ padding: 12, background: 'var(--bg-subtle)' }}>
              <div className="form-grid-2" style={{ gap: 10 }}>
                <div className="field">
                  <label className="field-label">Item *</label>
                  <select className="select" required value={it.product_id} onChange={(e) => setOpForm((p) => ({ ...p, items: p.items.map((x, i) => i === idx ? { ...x, product_id: e.target.value } : x) }))}><option value="">Select Item</option>{items.map((x) => <option key={x.id} value={x.id}>{x.productName}</option>)}</select>
                </div>
                <div className="field">
                  <label className="field-label">Batch #</label>
                  <input className="input" placeholder="e.g. OPEN-001" value={it.batch_number} onChange={(e) => setOpForm((p) => ({ ...p, items: p.items.map((x, i) => i === idx ? { ...x, batch_number: e.target.value } : x) }))} />
                </div>
                <div className="field">
                  <label className="field-label">Quantity *</label>
                  <input type="number" min="0.001" step="0.001" className="input" placeholder="e.g. 10" value={it.quantity} onChange={(e) => setOpForm((p) => ({ ...p, items: p.items.map((x, i) => i === idx ? { ...x, quantity: e.target.value } : x) }))} required />
                </div>
                <div className="field">
                  <label className="field-label">Unit Cost (₹)</label>
                  <input type="number" min="0" step="0.01" className="input" placeholder="e.g. 580" value={it.unit_cost} onChange={(e) => setOpForm((p) => ({ ...p, items: p.items.map((x, i) => i === idx ? { ...x, unit_cost: e.target.value } : x) }))} />
                </div>
              </div>
            </div>
          ))}
        </form>
      </Modal>

      {/* Wastage Modal */}
      <Modal isOpen={wastageModal} onClose={() => setWastageModal(false)} title="Record Wastage / Spoilage"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setWastageModal(false)}>Cancel</button><button type="submit" form="wst-form" className="btn btn-danger">Submit Wastage</button></>}>
        <form id="wst-form" className="form-stack" onSubmit={async (e) => {
          e.preventDefault();
          try { await inventoryService.createWastage(wForm); pushToast('Wastage recorded.'); setWastageModal(false); loadTabData(); } catch (err) { pushToast(err.message, 'error'); }
        }}>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Location *</label><select className="select" required value={wForm.branch_id} onChange={(e) => setWForm((p) => ({ ...p, branch_id: e.target.value }))}>{locations.map((l) => <option key={l.id} value={l.id}>{l.branchName}</option>)}</select></div>
            <div className="field"><label className="field-label">Type</label><select className="select" value={wForm.adjustment_type} onChange={(e) => setWForm((p) => ({ ...p, adjustment_type: e.target.value }))}><option value="WASTAGE">Wastage</option><option value="SPOILAGE">Spoilage</option><option value="DAMAGED">Damaged</option><option value="EXPIRED">Expired</option></select></div>
          </div>
          <div className="form-grid-2">
            <select className="select" required value={wForm.items[0].product_id} onChange={(e) => setWForm((p) => ({ ...p, items: [{ ...p.items[0], product_id: e.target.value }] }))}><option value="">Select Item</option>{items.map((x) => <option key={x.id} value={x.id}>{x.productName}</option>)}</select>
            <input type="number" min="0.001" step="0.001" className="input" placeholder="Quantity" value={wForm.items[0].quantity} onChange={(e) => setWForm((p) => ({ ...p, items: [{ ...p.items[0], quantity: e.target.value }] }))} required />
          </div>
          <div className="field"><label className="field-label">Reason *</label><input className="input" required value={wForm.reason} onChange={(e) => setWForm((p) => ({ ...p, reason: e.target.value }))} placeholder="Explain wastage reason" /></div>
        </form>
      </Modal>

      {/* Stock Count Modal */}
      <Modal isOpen={countModal} onClose={() => setCountModal(false)} title="Physical Stock Count"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setCountModal(false)}>Cancel</button><button type="submit" form="cnt-form" className="btn btn-primary">Save Count</button></>}>
        <form id="cnt-form" className="form-stack" onSubmit={async (e) => {
          e.preventDefault();
          try { await inventoryService.createStockCount(cForm); pushToast('Stock count saved for approval.'); setCountModal(false); loadTabData(); } catch (err) { pushToast(err.message, 'error'); }
        }}>
          <div className="field"><label className="field-label">Location *</label><select className="select" required value={cForm.branch_id} onChange={(e) => setCForm((p) => ({ ...p, branch_id: e.target.value }))}>{locations.map((l) => <option key={l.id} value={l.id}>{l.branchName}</option>)}</select></div>
          <div className="form-grid-2">
            <select className="select" required value={cForm.items[0].product_id} onChange={(e) => setCForm((p) => ({ ...p, items: [{ ...p.items[0], product_id: e.target.value }] }))}><option value="">Select Item</option>{items.map((x) => <option key={x.id} value={x.id}>{x.productName}</option>)}</select>
            <input type="number" min="0" step="0.001" className="input" placeholder="Physical Qty" value={cForm.items[0].physical_qty} onChange={(e) => setCForm((p) => ({ ...p, items: [{ ...p.items[0], physical_qty: e.target.value }] }))} required />
          </div>
          <div className="field"><label className="field-label">Reason *</label><input className="input" required value={cForm.reason} onChange={(e) => setCForm((p) => ({ ...p, reason: e.target.value }))} placeholder="Monthly physical stock count" /></div>
        </form>
      </Modal>
    </AppLayout>
  );
}
