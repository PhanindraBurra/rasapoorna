import { useCallback, useEffect, useState } from 'react';
import { Plus, Edit3, Power, Layers, Building2, Truck, Eye, Save } from 'lucide-react';
import Modal from '../Modal';
import { mastersService } from '../../services/inventoryService';
import { formatDate } from '../../utils/validation';

const fmt = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function ItemsTab({ categories, brands, uoms, canManage, pushToast, onItemsChanged }) {
  const [items, setItems] = useState([]);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [batchesModal, setBatchesModal] = useState(null);
  const [form, setForm] = useState({
    product_code: '', product_name: '', item_type: 'RAW_MATERIAL', category_id: '', brand_id: '',
    unit: 'KG', pack_size: '', hsn_sac_code: '', barcode: '', cost_price: '0', selling_price: '0',
    mrp: '', tax_percent: '5', reorder_level: '10', shelf_life_days: '', batch_tracking_enabled: true, expiry_tracking_enabled: false,
  });

  const load = useCallback(async () => {
    try {
      const r = await mastersService.listItems({ search, item_type: typeFilter, limit: 200 });
      setItems(r.data?.items || []);
    } catch (err) { pushToast(err.message, 'error'); }
  }, [search, typeFilter, pushToast]);

  useEffect(() => { load(); }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      product_code: '', product_name: '', item_type: 'RAW_MATERIAL', category_id: '', brand_id: '',
      unit: 'KG', pack_size: '', hsn_sac_code: '', barcode: '', cost_price: '0', selling_price: '0',
      mrp: '', tax_percent: '5', reorder_level: '10', shelf_life_days: '', batch_tracking_enabled: true, expiry_tracking_enabled: false,
    });
    setModalOpen(true);
  };

  const openEdit = (it) => {
    setEditing(it);
    setForm({
      product_code: it.productCode || '', product_name: it.productName || '', item_type: it.itemType || 'FINISHED_GOOD',
      category_id: it.categoryId ? String(it.categoryId) : '', brand_id: it.brandId ? String(it.brandId) : '',
      unit: it.unit || 'KG', pack_size: it.packSize || '', hsn_sac_code: it.hsnSacCode || '', barcode: it.barcode || '',
      cost_price: String(it.costPrice ?? 0), selling_price: String(it.sellingPrice ?? 0),
      mrp: it.mrp !== null ? String(it.mrp) : '', tax_percent: String(it.taxPercent ?? 0),
      reorder_level: String(it.reorderLevel ?? 0), shelf_life_days: it.shelfLifeDays ? String(it.shelfLifeDays) : '',
      batch_tracking_enabled: Boolean(it.batchTrackingEnabled), expiry_tracking_enabled: Boolean(it.expiryTrackingEnabled),
    });
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      if (editing) await mastersService.updateItem(editing.id, form);
      else await mastersService.createItem(form);
      pushToast(editing ? 'Item updated.' : 'Item created.');
      setModalOpen(false);
      load();
      onItemsChanged?.();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  return (
    <div className="card">
      <div className="card-header">
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <input className="input" style={{ width: 220 }} placeholder="Search SKU / name / HSN" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className="select" style={{ width: 170 }} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">All Types</option>
            <option value="RAW_MATERIAL">Raw Materials</option>
            <option value="FINISHED_GOOD">Finished Goods</option>
            <option value="PACKAGING">Packaging</option>
            <option value="SERVICE">Service</option>
          </select>
        </div>
        {canManage && <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}><Plus size={15} /> Add Item</button>}
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>SKU</th><th>Item Name</th><th>Type</th><th>Brand</th><th>Unit</th><th>HSN</th><th className="text-right">Cost / Sell</th><th className="text-right">GST</th><th className="text-right">Total Stock</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
          <tbody>
            {items.length === 0 ? <tr><td colSpan={11} className="empty-state">No items found.</td></tr> : items.map((it) => (
              <tr key={it.id}>
                <td><strong>{it.productCode}</strong></td>
                <td>{it.productName}{it.packSize && <div className="user-cell-sub">{it.packSize}</div>}</td>
                <td><span className="badge badge-neutral">{it.itemType}</span></td>
                <td>{it.brandName || '—'}</td>
                <td>{it.unit}</td>
                <td>{it.hsnSacCode || '—'}</td>
                <td className="text-right money">{fmt(it.costPrice)} / {fmt(it.sellingPrice)}</td>
                <td className="text-right">{it.taxPercent}%</td>
                <td className="text-right money">{it.totalStock} {it.unit}</td>
                <td><span className={`badge ${it.isActive ? 'badge-success' : 'badge-danger'}`}>{it.isActive ? 'Active' : 'Inactive'}</span></td>
                <td className="text-right">
                  <button type="button" className="btn btn-ghost btn-icon" title="Batches" onClick={async () => {
                    const r = await mastersService.getItemBatches(it.id);
                    setBatchesModal({ item: it, batches: r.data?.batches || [] });
                  }}><Layers size={15} /></button>
                  {canManage && <>
                    <button type="button" className="btn btn-ghost btn-icon" title="Edit" onClick={() => openEdit(it)}><Edit3 size={15} /></button>
                    <button type="button" className="btn btn-ghost btn-icon" title="Toggle Status" onClick={async () => {
                      try { await mastersService.setItemStatus(it.id, !it.isActive); pushToast('Status updated.'); load(); } catch (err) { pushToast(err.message, 'error'); }
                    }}><Power size={15} /></button>
                  </>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `Edit Item ${editing.productCode}` : 'Add Item / Raw Material'}
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button><button type="submit" form="item-form" className="btn btn-primary">Save Item</button></>}>
        <form id="item-form" className="form-stack" onSubmit={handleSave}>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">SKU / Code *</label><input className="input" value={form.product_code} onChange={(e) => setForm((p) => ({ ...p, product_code: e.target.value }))} required /></div>
            <div className="field"><label className="field-label">Item Name *</label><input className="input" value={form.product_name} onChange={(e) => setForm((p) => ({ ...p, product_name: e.target.value }))} required /></div>
          </div>
          <div className="form-grid-3">
            <div className="field"><label className="field-label">Item Type</label><select className="select" value={form.item_type} onChange={(e) => setForm((p) => ({ ...p, item_type: e.target.value }))}><option value="RAW_MATERIAL">Raw Material</option><option value="FINISHED_GOOD">Finished Good</option><option value="PACKAGING">Packaging</option><option value="SERVICE">Service</option></select></div>
            <div className="field"><label className="field-label">Unit</label><select className="select" value={form.unit} onChange={(e) => setForm((p) => ({ ...p, unit: e.target.value }))}>{uoms.map((u) => <option key={u.uomCode} value={u.uomCode}>{u.uomCode} ({u.uomName})</option>)}</select></div>
            <div className="field"><label className="field-label">HSN / SAC</label><input className="input" value={form.hsn_sac_code} onChange={(e) => setForm((p) => ({ ...p, hsn_sac_code: e.target.value }))} placeholder="e.g. 21069099" /></div>
          </div>
          <div className="form-grid-3">
            <div className="field"><label className="field-label">Category</label><select className="select" value={form.category_id} onChange={(e) => setForm((p) => ({ ...p, category_id: e.target.value }))}><option value="">None</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.categoryName}</option>)}</select></div>
            <div className="field"><label className="field-label">Brand</label><select className="select" value={form.brand_id} onChange={(e) => setForm((p) => ({ ...p, brand_id: e.target.value }))}><option value="">None</option>{brands.map((b) => <option key={b.id} value={b.id}>{b.brandName}</option>)}</select></div>
            <div className="field"><label className="field-label">Pack Size</label><input className="input" value={form.pack_size} onChange={(e) => setForm((p) => ({ ...p, pack_size: e.target.value }))} placeholder="500g / 1 kg" /></div>
          </div>
          <div className="form-grid-4">
            <div className="field"><label className="field-label">Cost Price (₹)</label><input type="number" min="0" step="0.01" className="input" value={form.cost_price} onChange={(e) => setForm((p) => ({ ...p, cost_price: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Sell Price (₹)</label><input type="number" min="0" step="0.01" className="input" value={form.selling_price} onChange={(e) => setForm((p) => ({ ...p, selling_price: e.target.value }))} /></div>
            <div className="field"><label className="field-label">GST %</label><input type="number" min="0" max="100" step="0.01" className="input" value={form.tax_percent} onChange={(e) => setForm((p) => ({ ...p, tax_percent: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Reorder Level</label><input type="number" min="0" step="0.001" className="input" value={form.reorder_level} onChange={(e) => setForm((p) => ({ ...p, reorder_level: e.target.value }))} /></div>
          </div>
          <div className="form-grid-3">
            <div className="field"><label className="field-label">Barcode</label><input className="input" value={form.barcode} onChange={(e) => setForm((p) => ({ ...p, barcode: e.target.value }))} /></div>
            <div className="field"><label className="field-label">MRP (₹)</label><input type="number" min="0" step="0.01" className="input" value={form.mrp} onChange={(e) => setForm((p) => ({ ...p, mrp: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Shelf Life (days)</label><input type="number" min="1" className="input" value={form.shelf_life_days} onChange={(e) => setForm((p) => ({ ...p, shelf_life_days: e.target.value }))} /></div>
          </div>
          <div style={{ display: 'flex', gap: 18 }}>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={form.batch_tracking_enabled} onChange={(e) => setForm((p) => ({ ...p, batch_tracking_enabled: e.target.checked }))} /> Batch Tracking</label>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={form.expiry_tracking_enabled} onChange={(e) => setForm((p) => ({ ...p, expiry_tracking_enabled: e.target.checked }))} /> Expiry Tracking</label>
          </div>
        </form>
      </Modal>

      <Modal isOpen={Boolean(batchesModal)} onClose={() => setBatchesModal(null)} title={`Batches — ${batchesModal?.item.productName || ''}`}>
        {batchesModal && (
          <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Batch</th><th>Location</th><th>Barcode</th><th className="text-right">Qty</th><th>Expiry</th></tr></thead>
            <tbody>
              {batchesModal.batches.length === 0 ? <tr><td colSpan={5} className="empty-state">No batches found.</td></tr> : batchesModal.batches.map((b) => (
                <tr key={b.id}><td><strong>{b.batchNumber}</strong></td><td>{b.branchName}</td><td>{b.barcode || '—'}</td><td className="text-right money">{b.quantityOnHand}</td><td>{formatDate(b.bestBeforeDate)}{b.isExpired && <span className="badge badge-danger" style={{ marginLeft: 6 }}>Expired</span>}</td></tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </Modal>
    </div>
  );
}

export function SuppliersTab({ canManage, pushToast, onSuppliersChanged }) {
  const [suppliers, setSuppliers] = useState([]);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [detailModal, setDetailModal] = useState(null);
  const [form, setForm] = useState({ supplier_name: '', contact_person: '', phone: '', email: '', address: '', city: '', state_name: 'Andhra Pradesh', state_code: '37', pin_code: '', gstin: '', payment_terms: 'Net 30', opening_balance: '0' });

  const load = useCallback(async () => {
    try {
      const r = await mastersService.listSuppliers({ search });
      setSuppliers(r.data?.suppliers || []);
    } catch (err) { pushToast(err.message, 'error'); }
  }, [search, pushToast]);

  useEffect(() => { load(); }, [load]);

  const openDetail = async (sup) => {
    try {
      const [purRes, ledRes] = await Promise.all([
        mastersService.getSupplierPurchases(sup.id),
        mastersService.getSupplierLedger(sup.id),
      ]);
      setDetailModal({ supplier: sup, purchases: purRes.data?.purchases || [], ledger: ledRes.data });
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      if (editing) await mastersService.updateSupplier(editing.id, form);
      else await mastersService.createSupplier(form);
      pushToast(editing ? 'Supplier updated.' : 'Supplier created.');
      setModalOpen(false);
      load();
      onSuppliersChanged?.();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  return (
    <div className="card">
      <div className="card-header">
        <input className="input" style={{ width: 240 }} placeholder="Search supplier / GSTIN" value={search} onChange={(e) => setSearch(e.target.value)} />
        {canManage && <button type="button" className="btn btn-primary btn-sm" onClick={() => { setEditing(null); setForm({ supplier_name: '', contact_person: '', phone: '', email: '', address: '', city: '', state_name: 'Andhra Pradesh', state_code: '37', pin_code: '', gstin: '', payment_terms: 'Net 30', opening_balance: '0' }); setModalOpen(true); }}><Plus size={15} /> Add Supplier</button>}
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Code</th><th>Supplier</th><th>GSTIN</th><th>Phone</th><th className="text-right">Purchases</th><th className="text-right">Outstanding</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
          <tbody>
            {suppliers.length === 0 ? <tr><td colSpan={8} className="empty-state">No suppliers found.</td></tr> : suppliers.map((s) => (
              <tr key={s.id}>
                <td><strong>{s.supplierCode}</strong></td>
                <td>{s.supplierName}{s.contactPerson && <div className="user-cell-sub">{s.contactPerson}</div>}</td>
                <td>{s.gstin || '—'}</td>
                <td>{s.phone || '—'}</td>
                <td className="text-right">{s.purchaseCount}</td>
                <td className="text-right money"><strong>{fmt(s.outstandingBalance)}</strong></td>
                <td><span className={`badge ${s.isActive ? 'badge-success' : 'badge-danger'}`}>{s.isActive ? 'Active' : 'Inactive'}</span></td>
                <td className="text-right">
                  <button type="button" className="btn btn-ghost btn-icon" title="Ledger & History" onClick={() => openDetail(s)}><Eye size={15} /></button>
                  {canManage && <button type="button" className="btn btn-ghost btn-icon" title="Edit" onClick={() => { setEditing(s); setForm({ supplier_name: s.supplierName || '', contact_person: s.contactPerson || '', phone: s.phone || '', email: s.email || '', address: s.address || '', city: s.city || '', state_name: s.stateName || 'Andhra Pradesh', state_code: s.stateCode || '37', pin_code: s.pinCode || '', gstin: s.gstin || '', payment_terms: s.paymentTerms || '', opening_balance: String(s.openingBalance || 0) }); setModalOpen(true); }}><Edit3 size={15} /></button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit Supplier' : 'Add Supplier'}
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button><button type="submit" form="sup-form" className="btn btn-primary">Save</button></>}>
        <form id="sup-form" className="form-stack" onSubmit={handleSave}>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Supplier Name *</label><input className="input" value={form.supplier_name} onChange={(e) => setForm((p) => ({ ...p, supplier_name: e.target.value }))} required /></div>
            <div className="field"><label className="field-label">Contact Person</label><input className="input" value={form.contact_person} onChange={(e) => setForm((p) => ({ ...p, contact_person: e.target.value }))} /></div>
          </div>
          <div className="form-grid-3">
            <div className="field"><label className="field-label">Phone</label><input className="input" value={form.phone} onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Email</label><input type="email" className="input" value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} /></div>
            <div className="field"><label className="field-label">GSTIN</label><input className="input" value={form.gstin} onChange={(e) => setForm((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))} placeholder="37AAAAA0000A1Z5" /></div>
          </div>
          <div className="form-grid-3">
            <div className="field"><label className="field-label">State</label><input className="input" value={form.state_name} onChange={(e) => setForm((p) => ({ ...p, state_name: e.target.value }))} /></div>
            <div className="field"><label className="field-label">State Code</label><input className="input" value={form.state_code} onChange={(e) => setForm((p) => ({ ...p, state_code: e.target.value }))} placeholder="37" /></div>
            <div className="field"><label className="field-label">Opening Balance (₹)</label><input type="number" step="0.01" className="input" value={form.opening_balance} onChange={(e) => setForm((p) => ({ ...p, opening_balance: e.target.value }))} /></div>
          </div>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Payment Terms</label><input className="input" value={form.payment_terms} onChange={(e) => setForm((p) => ({ ...p, payment_terms: e.target.value }))} /></div>
            <div className="field"><label className="field-label">City</label><input className="input" value={form.city} onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))} /></div>
          </div>
          <div className="field"><label className="field-label">Address</label><input className="input" value={form.address} onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))} /></div>
        </form>
      </Modal>

      <Modal isOpen={Boolean(detailModal)} onClose={() => setDetailModal(null)} title={`Supplier Ledger — ${detailModal?.supplier.supplierName || ''}`}>
        {detailModal && (
          <div className="form-stack">
            <div className="form-grid-3">
              <div className="card card-body" style={{ padding: 12 }}><div className="stat-label">Opening Balance</div><strong className="money">{fmt(detailModal.ledger.openingBalance)}</strong></div>
              <div className="card card-body" style={{ padding: 12 }}><div className="stat-label">Total Purchased</div><strong className="money">{fmt(detailModal.supplier.totalPurchased)}</strong></div>
              <div className="card card-body" style={{ padding: 12 }}><div className="stat-label">Closing Payable</div><strong className="money" style={{ color: 'var(--danger-text)' }}>{fmt(detailModal.ledger.closingBalance)}</strong></div>
            </div>
            <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Date</th><th>Ref</th><th>Type</th><th className="text-right">Debit (Paid)</th><th className="text-right">Credit (Bill)</th><th className="text-right">Balance</th></tr></thead>
              <tbody>
                {detailModal.ledger.entries.length === 0 ? <tr><td colSpan={6} className="empty-state">No ledger transactions yet.</td></tr> : detailModal.ledger.entries.map((e, i) => (
                  <tr key={i}><td>{formatDate(e.date)}</td><td><strong>{e.reference}</strong></td><td>{e.type}</td><td className="text-right money">{e.debit ? fmt(e.debit) : '—'}</td><td className="text-right money">{e.credit ? fmt(e.credit) : '—'}</td><td className="text-right money"><strong>{fmt(e.runningBalance)}</strong></td></tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export function CompanyProfileTab({ canManage, pushToast }) {
  const [form, setForm] = useState(null);

  useEffect(() => {
    mastersService.getCompanyProfile().then((r) => {
      const p = r.data?.profile;
      if (p) setForm({
        legal_name: p.legalName || '', trade_name: p.tradeName || '', gstin: p.gstin || '', fssai_no: p.fssaiNo || '',
        pan_no: p.panNo || '', state_name: p.stateName || '', state_code: p.stateCode || '', pin_code: p.pinCode || '',
        registered_address: p.registeredAddress || '', phone: p.phone || '', email: p.email || '',
        default_currency: p.defaultCurrency || 'INR', timezone: p.timezone || 'Asia/Kolkata', invoice_footer: p.invoiceFooter || '',
        is_test_data: Boolean(p.isTestData),
      });
    }).catch((err) => pushToast(err.message, 'error'));
  }, [pushToast]);

  if (!form) return <div className="card card-body">Loading company profile...</div>;

  return (
    <div className="card">
      <div className="card-header"><strong><Building2 size={16} style={{ verticalAlign: 'middle', marginRight: 6 }} />Company Profile & Statutory Settings</strong>{form.is_test_data && <span className="badge badge-warning">TEST DATA</span>}</div>
      <form className="card-body form-stack" onSubmit={async (e) => {
        e.preventDefault();
        try { await mastersService.updateCompanyProfile(form); pushToast('Company profile saved.'); } catch (err) { pushToast(err.message, 'error'); }
      }}>
        <div className="form-grid-2">
          <div className="field"><label className="field-label">Legal Name *</label><input className="input" disabled={!canManage} value={form.legal_name} onChange={(e) => setForm((p) => ({ ...p, legal_name: e.target.value }))} required /></div>
          <div className="field"><label className="field-label">Trade Name</label><input className="input" disabled={!canManage} value={form.trade_name} onChange={(e) => setForm((p) => ({ ...p, trade_name: e.target.value }))} /></div>
        </div>
        <div className="form-grid-3">
          <div className="field"><label className="field-label">GSTIN</label><input className="input" disabled={!canManage} value={form.gstin} onChange={(e) => setForm((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))} /></div>
          <div className="field"><label className="field-label">FSSAI License No.</label><input className="input" disabled={!canManage} value={form.fssai_no} onChange={(e) => setForm((p) => ({ ...p, fssai_no: e.target.value }))} /></div>
          <div className="field"><label className="field-label">PAN</label><input className="input" disabled={!canManage} value={form.pan_no} onChange={(e) => setForm((p) => ({ ...p, pan_no: e.target.value.toUpperCase() }))} /></div>
        </div>
        <div className="form-grid-3">
          <div className="field"><label className="field-label">State</label><input className="input" disabled={!canManage} value={form.state_name} onChange={(e) => setForm((p) => ({ ...p, state_name: e.target.value }))} /></div>
          <div className="field"><label className="field-label">State Code</label><input className="input" disabled={!canManage} value={form.state_code} onChange={(e) => setForm((p) => ({ ...p, state_code: e.target.value }))} /></div>
          <div className="field"><label className="field-label">PIN Code</label><input className="input" disabled={!canManage} value={form.pin_code} onChange={(e) => setForm((p) => ({ ...p, pin_code: e.target.value }))} /></div>
        </div>
        <div className="field"><label className="field-label">Registered Address</label><input className="input" disabled={!canManage} value={form.registered_address} onChange={(e) => setForm((p) => ({ ...p, registered_address: e.target.value }))} /></div>
        <div className="form-grid-2">
          <div className="field"><label className="field-label">Phone</label><input className="input" disabled={!canManage} value={form.phone} onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))} /></div>
          <div className="field"><label className="field-label">Email</label><input className="input" disabled={!canManage} value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} /></div>
        </div>
        <div className="field"><label className="field-label">Invoice Footer</label><input className="input" disabled={!canManage} value={form.invoice_footer} onChange={(e) => setForm((p) => ({ ...p, invoice_footer: e.target.value }))} /></div>
        {canManage && <div><button type="submit" className="btn btn-primary"><Save size={15} /> Save Profile</button></div>}
      </form>
    </div>
  );
}

export function VehiclesTab({ canManage, pushToast }) {
  const [vehicles, setVehicles] = useState([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ registration_no: '', vehicle_type: 'DELIVERY_VAN', description: '', driver_name: '', driver_phone: '', capacity: '' });

  const load = useCallback(async () => {
    try { const r = await mastersService.listVehicles(); setVehicles(r.data?.vehicles || []); } catch (err) { pushToast(err.message, 'error'); }
  }, [pushToast]);
  useEffect(() => { load(); }, [load]);

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      if (editing) await mastersService.updateVehicle(editing.id, form);
      else await mastersService.createVehicle(form);
      pushToast(editing ? 'Vehicle updated.' : 'Vehicle added.');
      setModalOpen(false);
      load();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  return (
    <div className="card">
      <div className="card-header">
        <strong><Truck size={16} style={{ verticalAlign: 'middle', marginRight: 6 }} />Vehicles (Shared w/ Stock Transfers)</strong>
        {canManage && <button type="button" className="btn btn-primary btn-sm" onClick={() => { setEditing(null); setForm({ registration_no: '', vehicle_type: 'DELIVERY_VAN', description: '', driver_name: '', driver_phone: '', capacity: '' }); setModalOpen(true); }}><Plus size={15} /> Add Vehicle</button>}
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Reg. No.</th><th>Type</th><th>Description</th><th>Driver</th><th>Capacity</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
          <tbody>
            {vehicles.length === 0 ? <tr><td colSpan={7} className="empty-state">No vehicles configured.</td></tr> : vehicles.map((v) => (
              <tr key={v.id}>
                <td><strong>{v.registrationNo}</strong></td>
                <td>{v.vehicleType}</td>
                <td>{v.description || '—'}</td>
                <td>{v.driverName || '—'}{v.driverPhone && <div className="user-cell-sub">{v.driverPhone}</div>}</td>
                <td>{v.capacity || '—'}</td>
                <td><span className={`badge ${v.isActive ? 'badge-success' : 'badge-danger'}`}>{v.isActive ? 'Active' : 'Inactive'}</span></td>
                <td className="text-right">
                  {canManage && <>
                    <button type="button" className="btn btn-ghost btn-icon" onClick={() => { setEditing(v); setForm({ registration_no: v.registrationNo, vehicle_type: v.vehicleType, description: v.description || '', driver_name: v.driverName || '', driver_phone: v.driverPhone || '', capacity: v.capacity || '' }); setModalOpen(true); }}><Edit3 size={15} /></button>
                    <button type="button" className="btn btn-ghost btn-icon" onClick={async () => { await mastersService.setVehicleStatus(v.id, !v.isActive); load(); }}><Power size={15} /></button>
                  </>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit Vehicle' : 'Add Vehicle'}
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button><button type="submit" form="veh-form" className="btn btn-primary">Save</button></>}>
        <form id="veh-form" className="form-stack" onSubmit={handleSave}>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Registration No. *</label><input className="input" value={form.registration_no} onChange={(e) => setForm((p) => ({ ...p, registration_no: e.target.value.toUpperCase() }))} required /></div>
            <div className="field"><label className="field-label">Vehicle Type</label><select className="select" value={form.vehicle_type} onChange={(e) => setForm((p) => ({ ...p, vehicle_type: e.target.value }))}><option value="DELIVERY_VAN">Delivery Van</option><option value="THREE_WHEELER">Three Wheeler</option><option value="TWO_WHEELER">Two Wheeler</option><option value="TRUCK">Truck</option></select></div>
          </div>
          <div className="field"><label className="field-label">Description</label><input className="input" value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} /></div>
          <div className="form-grid-3">
            <div className="field"><label className="field-label">Driver Name</label><input className="input" value={form.driver_name} onChange={(e) => setForm((p) => ({ ...p, driver_name: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Driver Phone</label><input className="input" value={form.driver_phone} onChange={(e) => setForm((p) => ({ ...p, driver_phone: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Capacity</label><input className="input" value={form.capacity} onChange={(e) => setForm((p) => ({ ...p, capacity: e.target.value }))} /></div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
