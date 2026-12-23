import { useCallback, useEffect, useState } from 'react';
import {
  Truck, Plus, Eye, Send, PackageCheck, Printer, XCircle, Download, Barcode, Trash2, Edit3, Power, CheckCircle2,
} from 'lucide-react';
import AppLayout from '../components/AppLayout';
import Modal from '../components/Modal';
import ToastContainer from '../components/Toast';
import { transfersService, driversService } from '../services/transfersService';
import { mastersService, inventoryService } from '../services/inventoryService';
import { barcodesService } from '../services/barcodesService';
import { useAuth } from '../context/AuthContext';
import { formatDate, formatDateTime } from '../utils/validation';

const REASONS = ['Missing during transit', 'Packaging damaged', 'Product damaged', 'Quantity mismatch', 'Other'];

export default function TransfersPage() {
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('transfers:create');
  const canDispatch = hasPermission('transfers:dispatch');
  const canReceive = hasPermission('transfers:receive');
  const canCancel = hasPermission('transfers:cancel');
  const canManageDrivers = hasPermission('drivers:manage');

  const [tab, setTab] = useState('dashboard');
  const [toasts, setToasts] = useState([]);

  const [locations, setLocations] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [dashboard, setDashboard] = useState(null);
  const [transfers, setTransfers] = useState([]);
  const [pendingReceipts, setPendingReceipts] = useState([]);
  const [movementRows, setMovementRows] = useState([]);
  const [movFilter, setMovFilter] = useState({ vehicle_id: '', driver_id: '', from_date: '', to_date: '' });

  // Create Transfer Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [availableBatches, setAvailableBatches] = useState([]);
  const [scanInput, setScanInput] = useState('');
  const [tForm, setTForm] = useState({ source_branch_id: '', destination_branch_id: '', remarks: '', items: [] });

  // Detail, Dispatch, Receive, Challan Modals
  const [detail, setDetail] = useState(null);
  const [dispatchModal, setDispatchModal] = useState(null);
  const [dForm, setDForm] = useState({ vehicle_id: '', driver_id: '', odometer_start_km: '' });

  const [receiveModal, setReceiveModal] = useState(null);
  const [rForm, setRForm] = useState({ odometer_end_km: '', receipt_remarks: '', items: [] });

  const [challanModal, setChallanModal] = useState(null);

  // Driver Modal
  const [driverModal, setDriverModal] = useState(false);
  const [editingDriver, setEditingDriver] = useState(null);
  const [drvForm, setDrvForm] = useState({ driver_name: '', mobile_number: '', license_number: '', license_expiry_date: '', address: '', notes: '' });

  const pushToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((p) => [...p, { id, message, type }]);
    setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 3500);
  }, []);

  const loadRefs = useCallback(async () => {
    try {
      const [locRes, vehRes, drvRes] = await Promise.all([
        inventoryService.getLocations(),
        hasPermission('vehicles:view') ? mastersService.listVehicles() : Promise.resolve({ data: { vehicles: [] } }),
        hasPermission('drivers:view') ? driversService.list() : Promise.resolve({ data: { drivers: [] } }),
      ]);
      setLocations(locRes.data?.locations || []);
      setVehicles(vehRes.data?.vehicles || []);
      setDrivers(drvRes.data?.drivers || []);
    } catch (err) { pushToast(err.message, 'error'); }
  }, [hasPermission, pushToast]);

  const loadTab = useCallback(async () => {
    try {
      if (tab === 'dashboard') {
        const r = await transfersService.getDashboard();
        setDashboard(r.data);
      } else if (tab === 'transfers') {
        const r = await transfersService.list();
        setTransfers(r.data?.transfers || []);
      } else if (tab === 'receive') {
        const r = await transfersService.list({ pending_receipt: 'true' });
        setPendingReceipts(r.data?.transfers || []);
      } else if (tab === 'drivers') {
        const r = await driversService.list();
        setDrivers(r.data?.drivers || []);
      } else if (tab === 'movements') {
        const r = await transfersService.getVehicleMovements(movFilter);
        setMovementRows(r.data?.rows || []);
      }
    } catch (err) { pushToast(err.message, 'error'); }
  }, [tab, movFilter, pushToast]);

  useEffect(() => { loadRefs(); }, [loadRefs]);
  useEffect(() => { loadTab(); }, [loadTab]);

  const openCreate = async () => {
    const ck = locations.find((l) => l.branchType === 'PRODUCTION_KITCHEN');
    const firstSales = locations.find((l) => l.branchType === 'SALES');
    const srcId = ck?.id || locations[0]?.id || '';
    setTForm({ source_branch_id: String(srcId), destination_branch_id: String(firstSales?.id || ''), remarks: '', items: [] });
    try {
      const bRes = await inventoryService.getBalances({ branch_id: srcId });
      setAvailableBatches((bRes.data?.balances || []).filter((b) => b.batchId && b.quantity > 0));
    } catch { setAvailableBatches([]); }
    setCreateOpen(true);
  };

  const handleScanAdd = async (e) => {
    e.preventDefault();
    if (!scanInput.trim()) return;
    try {
      const r = await barcodesService.lookup(scanInput.trim(), { branch_id: tForm.source_branch_id });
      const p = r.data.product;
      if (!p.batchId) {
        pushToast('Scan a batch-level barcode for stock transfers.', 'error');
        return;
      }
      if (p.stockQty <= 0) {
        pushToast(`No available stock for batch ${p.batchNumber} at source location.`, 'error');
        return;
      }
      setTForm((prev) => {
        const exists = prev.items.find((x) => x.inventory_batch_id === p.batchId);
        if (exists) {
          const next = Math.min(p.stockQty, Number(exists.dispatched_quantity) + 1);
          return { ...prev, items: prev.items.map((x) => x.inventory_batch_id === p.batchId ? { ...x, dispatched_quantity: String(next) } : x) };
        }
        return {
          ...prev,
          items: [...prev.items, {
            inventory_batch_id: p.batchId, productName: p.productName, batchNumber: p.batchNumber,
            barcode: p.barcode, availableQty: p.stockQty, unit: p.unit, dispatched_quantity: '1',
          }],
        };
      });
      pushToast(`Added ${p.productName} (Batch ${p.batchNumber})`);
      setScanInput('');
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const openDetail = async (id) => {
    try {
      const r = await transfersService.getById(id);
      setDetail(r.data.transfer);
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const openDispatch = (trf) => {
    setDForm({
      vehicle_id: vehicles.find((v) => v.isActive)?.id ? String(vehicles.find((v) => v.isActive).id) : '',
      driver_id: drivers.find((d) => d.isActive)?.id ? String(drivers.find((d) => d.isActive).id) : '',
      odometer_start_km: '',
    });
    setDispatchModal(trf);
  };

  const openReceive = (trf) => {
    setRForm({
      odometer_end_km: trf.odometerStartKm !== null ? String(trf.odometerStartKm) : '',
      receipt_remarks: '',
      items: trf.items
        .filter((i) => i.pendingInTransitQty > 0)
        .map((i) => ({
          transfer_item_id: i.id, productName: i.productName, batchNumber: i.batchNumber,
          unit: i.unit, pending: i.pendingInTransitQty,
          accepted_quantity: String(i.pendingInTransitQty), damaged_quantity: '0', shortage_quantity: '0',
          discrepancy_reason: '', remarks: '',
        })),
    });
    setReceiveModal(trf);
  };

  const openChallan = async (id) => {
    try {
      const r = await transfersService.getChallan(id);
      setChallanModal(r.data);
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const printChallanNow = async () => {
    if (!challanModal) return;
    try {
      const r = await transfersService.reprintChallan(challanModal.transfer.id);
      setChallanModal((p) => ({ ...p, transfer: r.data.transfer }));
      const styleId = 'challan-page-style';
      let tag = document.getElementById(styleId);
      if (!tag) { tag = document.createElement('style'); tag.id = styleId; document.head.appendChild(tag); }
      tag.textContent = '@media print { @page { size: A4 portrait; margin: 10mm; } }';
      document.body.classList.add('printing-barcodes');
      const cleanup = () => { document.body.classList.remove('printing-barcodes'); window.removeEventListener('afterprint', cleanup); };
      window.addEventListener('afterprint', cleanup);
      setTimeout(() => { window.print(); setTimeout(cleanup, 1000); }, 120);
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const badgeOf = (s) => {
    if (s === 'RECEIVED') return 'badge-success';
    if (s === 'IN_TRANSIT' || s === 'DISPATCHED' || s === 'READY_FOR_DISPATCH') return 'badge-brand';
    if (s === 'CANCELLED') return 'badge-danger';
    return 'badge-warning';
  };

  const hideBg = challanModal ? 'no-print' : '';

  return (
    <AppLayout title="Stock Transfers & Vehicles">
      <ToastContainer toasts={toasts} />

      <div className="page-header no-print">
        <div>
          <h2 className="page-title"><Truck size={20} style={{ verticalAlign: 'middle', marginRight: 8 }} />Stock Transfers &amp; Vehicles</h2>
          <p className="page-subtitle">Central Kitchen → In Transit → Branch receipt with barcode scan, Delivery Challans &amp; trip log.</p>
        </div>
        {canCreate && <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}><Plus size={15} /> New Stock Transfer</button>}
      </div>

      <div className="tab-bar no-print" style={{ flexWrap: 'wrap' }}>
        {[
          ['dashboard', 'Dashboard'],
          ['transfers', 'All Transfers'],
          ['receive', 'Pending Branch Receipts'],
          ['drivers', 'Drivers'],
          ['movements', 'Vehicle Movement Log'],
        ].map(([k, label]) => (
          <button key={k} type="button" className={`tab-btn ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {tab === 'dashboard' && dashboard && (
        <div className={`form-stack ${hideBg}`}>
          <div className="stat-grid">
            <div className="card card-body"><div className="stat-label">Draft / Ready</div><div className="stat-value">{dashboard.counts.draft + dashboard.counts.ready_for_dispatch}</div><div className="user-cell-sub">{dashboard.counts.ready_for_dispatch} ready</div></div>
            <div className="card card-body"><div className="stat-label">In Transit</div><div className="stat-value">{dashboard.counts.in_transit}</div><div className="user-cell-sub">{dashboard.counts.partially_received} partial receipts</div></div>
            <div className="card card-body"><div className="stat-label">Completed</div><div className="stat-value">{dashboard.counts.received}</div></div>
            <div className="card card-body"><div className="stat-label">Shortages / Damage</div><div className="stat-value" style={{ color: (dashboard.counts.withShortages + dashboard.counts.withDamage) > 0 ? 'var(--danger-text)' : undefined }}>{dashboard.counts.withShortages} / {dashboard.counts.withDamage}</div></div>
          </div>
          <div className="card">
            <div className="card-header"><strong>Recent Transfers</strong></div>
            <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Transfer #</th><th>Challan #</th><th>Route</th><th>Vehicle / Driver</th><th>Status</th><th className="text-right">View</th></tr></thead>
              <tbody>{dashboard.recentTransfers.length === 0 ? <tr><td colSpan={6} className="empty-state">No transfers yet.</td></tr> : dashboard.recentTransfers.map((t) => (
                <tr key={t.id}><td><strong>{t.transferNumber}</strong></td><td>{t.deliveryChallanNumber || '—'}</td><td>{t.sourceBranchName} → {t.destinationBranchName}</td><td>{t.vehicleReg || '—'}{t.driverName ? ` · ${t.driverName}` : ''}</td><td><span className={`badge ${badgeOf(t.status)}`}>{t.status}</span></td><td className="text-right"><button type="button" className="btn btn-ghost btn-icon" onClick={() => openDetail(t.id)}><Eye size={15} /></button></td></tr>
              ))}</tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {(tab === 'transfers' || tab === 'receive') && (
        <div className={`card ${hideBg}`}>
          <div className="card-header"><strong>{tab === 'receive' ? 'Pending Branch Receipts (In Transit)' : 'All Stock Transfers'}</strong></div>
          <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Transfer #</th><th>Challan</th><th>From → To</th><th>Vehicle</th><th>Items</th><th>Status</th><th className="text-right">Action</th></tr></thead>
            <tbody>
              {(tab === 'receive' ? pendingReceipts : transfers).length === 0 ? <tr><td colSpan={7} className="empty-state">No transfers found.</td></tr> : (tab === 'receive' ? pendingReceipts : transfers).map((t) => (
                <tr key={t.id}>
                  <td><strong>{t.transferNumber}</strong><div className="user-cell-sub">{formatDate(t.dispatchDate || t.createdAt)}</div></td>
                  <td>{t.deliveryChallanNumber || '—'}</td>
                  <td>{t.sourceBranchName} → {t.destinationBranchName}</td>
                  <td>{t.vehicleReg || '—'}<div className="user-cell-sub">{t.driverName || ''}</div></td>
                  <td>{t.itemCount} batch(es) · {t.totalDispatchedQty}</td>
                  <td><span className={`badge ${badgeOf(t.status)}`}>{t.status}</span></td>
                  <td className="text-right"><button type="button" className="btn btn-ghost btn-icon" onClick={() => openDetail(t.id)}><Eye size={15} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {tab === 'drivers' && (
        <div className={`card ${hideBg}`}>
          <div className="card-header">
            <strong>Driver Master</strong>
            {canManageDrivers && <button type="button" className="btn btn-primary btn-sm" onClick={() => { setEditingDriver(null); setDrvForm({ driver_name: '', mobile_number: '', license_number: '', license_expiry_date: '', address: '', notes: '' }); setDriverModal(true); }}><Plus size={14} /> Add Driver</button>}
          </div>
          <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Driver Name</th><th>Mobile</th><th>License No.</th><th>License Expiry</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
            <tbody>{drivers.length === 0 ? <tr><td colSpan={6} className="empty-state">No drivers found.</td></tr> : drivers.map((d) => (
              <tr key={d.id}>
                <td><strong>{d.driverName}</strong></td><td>{d.mobileNumber || '—'}</td><td>{d.licenseNumber || '—'}</td><td>{formatDate(d.licenseExpiryDate)}</td>
                <td><span className={`badge ${d.isActive ? 'badge-success' : 'badge-danger'}`}>{d.isActive ? 'Active' : 'Inactive'}</span></td>
                <td className="text-right">{canManageDrivers && <>
                  <button type="button" className="btn btn-ghost btn-icon" onClick={() => { setEditingDriver(d); setDrvForm({ driver_name: d.driverName, mobile_number: d.mobileNumber || '', license_number: d.licenseNumber || '', license_expiry_date: d.licenseExpiryDate ? d.licenseExpiryDate.slice(0, 10) : '', address: d.address || '', notes: d.notes || '' }); setDriverModal(true); }}><Edit3 size={15} /></button>
                  <button type="button" className="btn btn-ghost btn-icon" onClick={async () => { await driversService.setStatus(d.id, !d.isActive); loadTab(); }}><Power size={15} /></button>
                </>}</td>
              </tr>
            ))}</tbody>
          </table>
          </div>
        </div>
      )}

      {tab === 'movements' && (
        <div className={`card ${hideBg}`}>
          <div className="card-header">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <select className="select" style={{ width: 160 }} value={movFilter.vehicle_id} onChange={(e) => setMovFilter((p) => ({ ...p, vehicle_id: e.target.value }))}><option value="">All Vehicles</option>{vehicles.map((v) => <option key={v.id} value={v.id}>{v.registrationNo}</option>)}</select>
              <select className="select" style={{ width: 160 }} value={movFilter.driver_id} onChange={(e) => setMovFilter((p) => ({ ...p, driver_id: e.target.value }))}><option value="">All Drivers</option>{drivers.map((d) => <option key={d.id} value={d.id}>{d.driverName}</option>)}</select>
              <input type="date" className="input" style={{ width: 145 }} value={movFilter.from_date} onChange={(e) => setMovFilter((p) => ({ ...p, from_date: e.target.value }))} />
              <input type="date" className="input" style={{ width: 145 }} value={movFilter.to_date} onChange={(e) => setMovFilter((p) => ({ ...p, to_date: e.target.value }))} />
            </div>
            <a className="btn btn-secondary btn-sm" href={`/api/reports/vehicle-movements?format=csv&vehicle_id=${movFilter.vehicle_id}&driver_id=${movFilter.driver_id}&from_date=${movFilter.from_date}&to_date=${movFilter.to_date}`}><Download size={14} /> CSV</a>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Date</th><th>Transfer / Challan</th><th>Vehicle</th><th>Driver</th><th>Route</th><th className="text-right">Start → End KM</th><th className="text-right">Distance</th><th>Status</th></tr></thead>
              <tbody>{movementRows.length === 0 ? <tr><td colSpan={8} className="empty-state">No trips recorded yet.</td></tr> : movementRows.map((r) => (
                <tr key={r.id}>
                  <td>{formatDate(r.tripDate)}</td>
                  <td><strong>{r.transferNumber}</strong><div className="user-cell-sub">{r.challanNumber || '—'}</div></td>
                  <td>{r.vehicleReg || '—'}</td>
                  <td>{r.driverName || '—'}</td>
                  <td>{r.sourceName} → {r.destinationName}</td>
                  <td className="text-right money">{r.odometerStartKm ?? '—'} → {r.odometerEndKm ?? '—'}</td>
                  <td className="text-right money"><strong>{r.distanceKm !== null ? `${r.distanceKm} km` : '—'}</strong></td>
                  <td><span className={`badge ${badgeOf(r.status)}`}>{r.status}</span></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create Transfer Modal */}
      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Create Stock Transfer (Central Kitchen → Branch)"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>Cancel</button><button type="submit" form="trf-form" className="btn btn-primary">Save Draft</button></>}>
        <div className="form-stack">
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Source Location</label><select className="select" value={tForm.source_branch_id} onChange={async (e) => {
              const sid = e.target.value;
              setTForm((p) => ({ ...p, source_branch_id: sid, items: [] }));
              const r = await inventoryService.getBalances({ branch_id: sid });
              setAvailableBatches((r.data?.balances || []).filter((b) => b.batchId && b.quantity > 0));
            }}>{locations.filter((l) => l.branchType !== 'IN_TRANSIT').map((l) => <option key={l.id} value={l.id}>{l.branchName}</option>)}</select></div>
            <div className="field"><label className="field-label">Destination Branch *</label><select className="select" value={tForm.destination_branch_id} onChange={(e) => setTForm((p) => ({ ...p, destination_branch_id: e.target.value }))}>{locations.filter((l) => l.branchType === 'SALES').map((l) => <option key={l.id} value={l.id}>{l.branchName}</option>)}</select></div>
          </div>
          <form onSubmit={handleScanAdd} style={{ display: 'flex', gap: 8 }}>
            <div className="input-icon-left" style={{ flex: 1 }}>
              <Barcode size={16} />
              <input className="input" placeholder="Scan batch barcode + Enter" value={scanInput} onChange={(e) => setScanInput(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-secondary btn-sm">Add</button>
          </form>
          <select className="select" value="" onChange={(e) => {
            const b = availableBatches.find((x) => String(x.batchId) === e.target.value);
            if (!b) return;
            setTForm((p) => p.items.some((x) => x.inventory_batch_id === b.batchId) ? p : ({
              ...p, items: [...p.items, { inventory_batch_id: b.batchId, productName: b.productName, batchNumber: b.batchNumber, barcode: b.batchBarcode, availableQty: b.quantity, unit: b.unit, dispatched_quantity: '1' }],
            }));
          }}>
            <option value="">+ Or pick an available source batch manually</option>
            {availableBatches.map((b) => <option key={b.batchId} value={b.batchId}>{b.productName} — {b.batchNumber} (avail: {b.quantity} {b.unit})</option>)}
          </select>
          <form id="trf-form" className="form-stack" onSubmit={async (e) => {
            e.preventDefault();
            if (tForm.items.length === 0) { pushToast('Add at least one batch item.', 'error'); return; }
            try {
              const r = await transfersService.create(tForm);
              pushToast(`Transfer ${r.data.transfer.transferNumber} created.`);
              setCreateOpen(false);
              setDetail(r.data.transfer);
              loadTab();
            } catch (err) { pushToast(err.message, 'error'); }
          }}>
            {tForm.items.map((it, idx) => (
              <div key={it.inventory_batch_id} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr auto', gap: 8, alignItems: 'center' }}>
                <div><strong>{it.productName}</strong><div className="user-cell-sub">Batch {it.batchNumber} · Avail {it.availableQty} {it.unit}</div></div>
                <input type="number" min="0.001" step="0.001" max={it.availableQty} className="input" value={it.dispatched_quantity} onChange={(e) => setTForm((p) => ({ ...p, items: p.items.map((x, i) => i === idx ? { ...x, dispatched_quantity: e.target.value } : x) }))} required />
                <button type="button" className="btn btn-ghost btn-icon" onClick={() => setTForm((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }))}><Trash2 size={14} /></button>
              </div>
            ))}
            <div className="field"><label className="field-label">Remarks</label><input className="input" value={tForm.remarks} onChange={(e) => setTForm((p) => ({ ...p, remarks: e.target.value }))} /></div>
          </form>
        </div>
      </Modal>

      {/* Transfer Detail Modal */}
      <Modal isOpen={Boolean(detail)} onClose={() => setDetail(null)} title={`Transfer ${detail?.transferNumber || ''}`}>
        {detail && (
          <div className="form-stack">
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div><strong>{detail.sourceBranchName} → {detail.destinationBranchName}</strong><div className="user-cell-sub">Challan: {detail.deliveryChallanNumber || 'Pending'} · Vehicle: {detail.vehicleReg || '—'} · Driver: {detail.driverName || '—'}</div></div>
              <span className={`badge ${badgeOf(detail.status)}`}>{detail.status}</span>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {canCreate && detail.status === 'DRAFT' && <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { const r = await transfersService.prepare(detail.id); setDetail(r.data.transfer); loadTab(); }}><CheckCircle2 size={14} /> Mark Ready</button>}
              {canDispatch && ['DRAFT', 'READY_FOR_DISPATCH'].includes(detail.status) && <button type="button" className="btn btn-primary btn-sm" onClick={() => openDispatch(detail)}><Send size={14} /> Dispatch</button>}
              {detail.deliveryChallanNumber && <button type="button" className="btn btn-secondary btn-sm" onClick={() => openChallan(detail.id)}><Printer size={14} /> Delivery Challan</button>}
              {canReceive && ['DISPATCHED', 'IN_TRANSIT', 'PARTIALLY_RECEIVED'].includes(detail.status) && <button type="button" className="btn btn-primary btn-sm" onClick={() => openReceive(detail)}><PackageCheck size={14} /> Receive at Branch</button>}
              {canCancel && ['DRAFT', 'READY_FOR_DISPATCH', 'DISPATCHED', 'IN_TRANSIT'].includes(detail.status) && <button type="button" className="btn btn-danger btn-sm" onClick={async () => { try { const r = await transfersService.cancel(detail.id, 'Cancelled by authorized staff'); setDetail(r.data.transfer); pushToast('Transfer cancelled.'); loadTab(); } catch (err) { pushToast(err.message, 'error'); } }}><XCircle size={14} /> Cancel</button>}
            </div>
            <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Product / Batch</th><th className="text-right">Disp</th><th className="text-right">Accepted</th><th className="text-right">Damaged</th><th className="text-right">Short</th><th className="text-right">In Transit</th></tr></thead>
              <tbody>{detail.items.map((i) => <tr key={i.id}><td><strong>{i.productName}</strong><div className="user-cell-sub">{i.batchNumber} · {i.barcodeValue || '—'}</div></td><td className="text-right">{i.dispatchedQty}</td><td className="text-right">{i.acceptedQty}</td><td className="text-right">{i.damagedQty}</td><td className="text-right">{i.shortageQty}</td><td className="text-right"><strong>{i.pendingInTransitQty}</strong></td></tr>)}</tbody>
            </table>
            </div>
          </div>
        )}
      </Modal>

      {/* Dispatch Modal */}
      <Modal isOpen={Boolean(dispatchModal)} onClose={() => setDispatchModal(null)} title={`Dispatch ${dispatchModal?.transferNumber || ''}`} size="sm"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setDispatchModal(null)}>Cancel</button><button type="submit" form="disp-form" className="btn btn-primary">Confirm Dispatch</button></>}>
        <form id="disp-form" className="form-stack" onSubmit={async (e) => {
          e.preventDefault();
          try {
            const r = await transfersService.dispatch(dispatchModal.id, { ...dForm, idempotency_key: crypto.randomUUID() });
            pushToast(`Dispatched! Challan: ${r.data.transfer.deliveryChallanNumber}`);
            setDispatchModal(null);
            setDetail(r.data.transfer);
            loadTab();
          } catch (err) { pushToast(err.message, 'error'); }
        }}>
          <div className="field"><label className="field-label">Active Vehicle *</label><select className="select" required value={dForm.vehicle_id} onChange={(e) => setDForm((p) => ({ ...p, vehicle_id: e.target.value }))}>{vehicles.filter((v) => v.isActive).map((v) => <option key={v.id} value={v.id}>{v.registrationNo} ({v.vehicleType})</option>)}</select></div>
          <div className="field"><label className="field-label">Active Driver *</label><select className="select" required value={dForm.driver_id} onChange={(e) => setDForm((p) => ({ ...p, driver_id: e.target.value }))}>{drivers.filter((d) => d.isActive).map((d) => <option key={d.id} value={d.id}>{d.driverName} ({d.mobileNumber || '—'})</option>)}</select></div>
          <div className="field"><label className="field-label">Odometer Start KM</label><input type="number" min="0" step="0.1" className="input" value={dForm.odometer_start_km} onChange={(e) => setDForm((p) => ({ ...p, odometer_start_km: e.target.value }))} placeholder="e.g. 12450" /></div>
        </form>
      </Modal>

      {/* Branch Receive Modal */}
      <Modal isOpen={Boolean(receiveModal)} onClose={() => setReceiveModal(null)} title={`Receive Transfer ${receiveModal?.transferNumber || ''}`}
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setReceiveModal(null)}>Cancel</button><button type="submit" form="rcv-form" className="btn btn-primary">Confirm Receipt</button></>}>
        <form id="rcv-form" className="form-stack" onSubmit={async (e) => {
          e.preventDefault();
          try {
            const r = await transfersService.receive(receiveModal.id, rForm);
            pushToast(`Receipt recorded (status: ${r.data.transfer.status}).`);
            setReceiveModal(null);
            setDetail(r.data.transfer);
            loadTab();
          } catch (err) { pushToast(err.message, 'error'); }
        }}>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Odometer End KM</label><input type="number" min="0" step="0.1" className="input" value={rForm.odometer_end_km} onChange={(e) => setRForm((p) => ({ ...p, odometer_end_km: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Receipt Remarks</label><input className="input" value={rForm.receipt_remarks} onChange={(e) => setRForm((p) => ({ ...p, receipt_remarks: e.target.value }))} /></div>
          </div>
          {rForm.items.map((it, idx) => (
            <div key={it.transfer_item_id} className="card card-body" style={{ padding: 10 }}>
              <div><strong>{it.productName}</strong> — Batch {it.batchNumber} (In Transit: <strong>{it.pending} {it.unit}</strong>)</div>
              <div className="form-grid-4" style={{ marginTop: 8 }}>
                <div className="field"><label className="field-label">Accepted</label><input type="number" min="0" step="0.001" className="input" value={it.accepted_quantity} onChange={(e) => setRForm((p) => ({ ...p, items: p.items.map((x, i) => i === idx ? { ...x, accepted_quantity: e.target.value } : x) }))} /></div>
                <div className="field"><label className="field-label">Damaged</label><input type="number" min="0" step="0.001" className="input" value={it.damaged_quantity} onChange={(e) => setRForm((p) => ({ ...p, items: p.items.map((x, i) => i === idx ? { ...x, damaged_quantity: e.target.value } : x) }))} /></div>
                <div className="field"><label className="field-label">Shortage</label><input type="number" min="0" step="0.001" className="input" value={it.shortage_quantity} onChange={(e) => setRForm((p) => ({ ...p, items: p.items.map((x, i) => i === idx ? { ...x, shortage_quantity: e.target.value } : x) }))} /></div>
                <div className="field"><label className="field-label">Reason</label><select className="select" value={it.discrepancy_reason} onChange={(e) => setRForm((p) => ({ ...p, items: p.items.map((x, i) => i === idx ? { ...x, discrepancy_reason: e.target.value } : x) }))}><option value="">None</option>{REASONS.map((rs) => <option key={rs} value={rs}>{rs}</option>)}</select></div>
              </div>
            </div>
          ))}
        </form>
      </Modal>

      {/* Printable Delivery Challan Modal */}
      <Modal isOpen={Boolean(challanModal)} onClose={() => setChallanModal(null)} title={`Delivery Challan ${challanModal?.transfer.deliveryChallanNumber || ''}`}
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setChallanModal(null)}>Close</button><button type="button" className="btn btn-primary" onClick={printChallanNow}><Printer size={14} /> Print Challan</button></>}>
        {challanModal && (
          <div className="receipt-paper">
            <div className="receipt-header">
              <h4>{challanModal.company?.legal_name || 'Rasapoorna Foods Private Limited'} — DELIVERY CHALLAN</h4>
              <div>{challanModal.company?.registered_address}</div>
              <div>GSTIN: {challanModal.company?.gstin || '—'} · FSSAI: {challanModal.company?.fssai_no || '—'}</div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: '0.84rem', margin: '10px 0' }}>
              <div><strong>Challan #:</strong> {challanModal.transfer.deliveryChallanNumber}<br /><strong>Transfer #:</strong> {challanModal.transfer.transferNumber}<br /><strong>Route:</strong> {challanModal.transfer.sourceBranchName} → {challanModal.transfer.destinationBranchName}</div>
              <div><strong>Vehicle:</strong> {challanModal.transfer.vehicleReg}<br /><strong>Driver:</strong> {challanModal.transfer.driverName} ({challanModal.transfer.driverPhone || '—'})<br /><strong>Start KM:</strong> {challanModal.transfer.odometerStartKm ?? '—'} · <strong>Departure:</strong> {formatDateTime(challanModal.transfer.departureTime)}</div>
            </div>
            <div className="table-wrap">
            <table className="data-table" style={{ fontSize: '0.82rem' }}>
              <thead><tr><th>#</th><th>Product / Brand</th><th>Batch / Barcode</th><th>Mfg / BB</th><th className="text-right">Qty</th></tr></thead>
              <tbody>{challanModal.transfer.items.map((it, idx) => (
                <tr key={it.id}><td>{idx + 1}</td><td>{it.productName}<div className="user-cell-sub">{it.brandName || ''}</div></td><td>{it.batchNumber}<div className="user-cell-sub">{it.barcodeValue || ''}</div></td><td>{formatDate(it.mfgDate)} / {formatDate(it.bestBeforeDate)}</td><td className="text-right">{it.dispatchedQty} {it.unit}</td></tr>
              ))}</tbody>
            </table>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginTop: 28, fontSize: '0.78rem', textAlign: 'center' }}>
              <div>________________<br />Prepared By</div>
              <div>________________<br />Dispatched By</div>
              <div>________________<br />Driver Sign</div>
              <div>________________<br />Received By</div>
            </div>
            <div style={{ fontSize: '0.72rem', marginTop: 10, color: 'var(--text-muted)' }}>Internal Stock Transfer Delivery Challan (Not a Tax Invoice). Prints: {challanModal.transfer.challanPrintCount}</div>
          </div>
        )}
      </Modal>

      {/* Driver Add/Edit Modal */}
      <Modal isOpen={driverModal} onClose={() => setDriverModal(false)} title={editingDriver ? 'Edit Driver' : 'Add Driver'} size="sm"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setDriverModal(false)}>Cancel</button><button type="submit" form="drv-form" className="btn btn-primary">Save</button></>}>
        <form id="drv-form" className="form-stack" onSubmit={async (e) => {
          e.preventDefault();
          try {
            if (editingDriver) await driversService.update(editingDriver.id, drvForm);
            else await driversService.create(drvForm);
            pushToast(editingDriver ? 'Driver updated.' : 'Driver added.');
            setDriverModal(false);
            loadTab();
          } catch (err) { pushToast(err.message, 'error'); }
        }}>
          <div className="field"><label className="field-label">Driver Name *</label><input className="input" required value={drvForm.driver_name} onChange={(e) => setDrvForm((p) => ({ ...p, driver_name: e.target.value }))} /></div>
          <div className="field"><label className="field-label">Mobile Number</label><input className="input" value={drvForm.mobile_number} onChange={(e) => setDrvForm((p) => ({ ...p, mobile_number: e.target.value }))} /></div>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">License No.</label><input className="input" value={drvForm.license_number} onChange={(e) => setDrvForm((p) => ({ ...p, license_number: e.target.value.toUpperCase() }))} /></div>
            <div className="field"><label className="field-label">License Expiry</label><input type="date" className="input" value={drvForm.license_expiry_date} onChange={(e) => setDrvForm((p) => ({ ...p, license_expiry_date: e.target.value }))} /></div>
          </div>
        </form>
      </Modal>
    </AppLayout>
  );
}
