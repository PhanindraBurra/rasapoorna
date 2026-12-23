import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Barcode, Plus, Printer, RotateCcw, Eye, CheckSquare, History, Search, RefreshCw,
} from 'lucide-react';
import AppLayout from '../components/AppLayout';
import Modal from '../components/Modal';
import ToastContainer from '../components/Toast';
import BarcodeSvg from '../components/BarcodeSvg';
import { barcodesService } from '../services/barcodesService';
import { mastersService } from '../services/inventoryService';
import { metaService } from '../services/metaService';
import { useAuth } from '../context/AuthContext';
import { formatDate, formatDateTime } from '../utils/validation';

function fmtMrp(n) {
  return n !== null && n !== undefined ? `₹${Number(n).toFixed(2)}` : '—';
}

function LabelContent({ label, layout }) {
  const isThermal = layout === 'THERMAL_50X25';
  return (
    <>
      <div className="lbl-top">
        <span>{label.brandName || 'Rasapoorna'}</span>
        <span>MRP {fmtMrp(label.mrp)}</span>
      </div>
      <div className="lbl-name" title={label.productName}>
        {label.productName}{label.packSize ? ` (${label.packSize})` : ''}
      </div>
      <div className="lbl-svg-wrap">
        <BarcodeSvg
          value={label.barcodeValue}
          format={label.barcodeType}
          width={isThermal ? 1.05 : 1.35}
          height={isThermal ? 22 : 34}
          fontSize={isThermal ? 7 : 9}
          margin={1}
        />
      </div>
      <div className="lbl-meta">
        <span>B: {label.batchNumber || 'ITEM'}</span>
        <span>{label.mfgDate ? `M:${formatDate(label.mfgDate)}` : ''}</span>
      </div>
      <div className="lbl-meta">
        <span>{label.bestBeforeDate ? `BB:${formatDate(label.bestBeforeDate)}` : ''}</span>
        <span>{label.fssaiNo ? `FSSAI:${label.fssaiNo}` : ''}</span>
      </div>
    </>
  );
}

export default function BarcodesPage() {
  const { hasPermission } = useAuth();
  const canPrint = hasPermission('barcodes:print');
  const canRegen = hasPermission('barcodes:regenerate');

  const [tab, setTab] = useState('dashboard');
  const [toasts, setToasts] = useState([]);

  const [dashboard, setDashboard] = useState(null);
  const [barcodes, setBarcodes] = useState([]);
  const [batches, setBatches] = useState([]);
  const [products, setProducts] = useState([]);
  const [brands, setBrands] = useState([]);
  const [printLogs, setPrintLogs] = useState([]);

  // Filters
  const [search, setSearch] = useState('');
  const [brandFilter, setBrandFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('ACTIVE');
  const [scopeFilter, setScopeFilter] = useState('');

  // Bulk selection
  const [selectedBatchIds, setSelectedBatchIds] = useState([]);
  const [bulkReport, setBulkReport] = useState(null);

  // Modals
  const [genModal, setGenModal] = useState(false);
  const [genForm, setGenForm] = useState({ scope_type: 'BATCH', inventory_batch_id: '', product_id: '', barcode_type: 'CODE128' });

  const [previewLabel, setPreviewLabel] = useState(null);
  const [printLayout, setPrintLayout] = useState('A4_24');
  const [printCopies, setPrintCopies] = useState(4);
  const [startPosition, setStartPosition] = useState(1);

  const [regenModal, setRegenModal] = useState(null);
  const [regenReason, setRegenReason] = useState('');

  const [historyModal, setHistoryModal] = useState(null);

  // Scan lookup test bar
  const [lookupInput, setLookupInput] = useState('');
  const [lookupResult, setLookupResult] = useState(null);

  const pushToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((p) => [...p, { id, message, type }]);
    setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 3500);
  }, []);

  const loadRefs = useCallback(async () => {
    try {
      const [brRes, itRes] = await Promise.all([
        metaService.getBrands(),
        mastersService.listItems({ limit: 200 }),
      ]);
      setBrands(brRes.data?.brands || []);
      setProducts(itRes.data?.items || []);
    } catch (err) {
      pushToast(err.message, 'error');
    }
  }, [pushToast]);

  const loadTab = useCallback(async () => {
    try {
      if (tab === 'dashboard') {
        const r = await barcodesService.getDashboard();
        setDashboard(r.data);
      } else if (tab === 'registry') {
        const r = await barcodesService.list({
          search,
          brand_id: brandFilter,
          status: statusFilter,
          scope_type: scopeFilter,
        });
        setBarcodes(r.data?.barcodes || []);
      } else if (tab === 'bulk') {
        const r = await barcodesService.listBatches();
        setBatches(r.data?.batches || []);
      } else if (tab === 'history') {
        const r = await barcodesService.getPrintHistory();
        setPrintLogs(r.data?.logs || []);
      }
    } catch (err) {
      pushToast(err.message, 'error');
    }
  }, [tab, search, brandFilter, statusFilter, scopeFilter, pushToast]);

  useEffect(() => { loadRefs(); }, [loadRefs]);
  useEffect(() => { loadTab(); }, [loadTab]);

  // Build A4 pages (24 labels per sheet, respecting starting position)
  const a4Pages = useMemo(() => {
    if (!previewLabel) return [];
    const copies = Math.max(1, Math.min(240, Number(printCopies) || 1));
    const offset = Math.max(0, Math.min(23, (Number(startPosition) || 1) - 1));
    const slots = [
      ...Array.from({ length: offset }, () => null),
      ...Array.from({ length: copies }, () => previewLabel),
    ];
    const pages = [];
    for (let i = 0; i < slots.length; i += 24) {
      const slice = slots.slice(i, i + 24);
      while (slice.length < 24) slice.push(null);
      pages.push(slice);
    }
    return pages;
  }, [previewLabel, printCopies, startPosition]);

  const openPreview = async (id, defaultLayout = 'A4_24') => {
    try {
      const r = await barcodesService.getLabelData(id);
      setPreviewLabel(r.data.label);
      setPrintLayout(defaultLayout);
      setPrintCopies(defaultLayout === 'A4_24' ? 8 : 1);
      setStartPosition(1);
    } catch (err) {
      pushToast(err.message, 'error');
    }
  };

  const handlePrint = async (isReprint = false) => {
    if (!previewLabel) return;
    try {
      const payload = {
        barcode_id: previewLabel.barcodeId,
        print_layout: printLayout,
        copies: Number(printCopies) || 1,
        start_position: printLayout === 'A4_24' ? Number(startPosition) || 1 : 1,
      };
      const res = isReprint
        ? await barcodesService.reprint(previewLabel.barcodeId, payload)
        : await barcodesService.printRequest(payload);
      setPreviewLabel(res.data.label);
      pushToast('Print request recorded (PRINT_REQUESTED). Opening browser print dialog.');
      // Dynamically inject exact @page rule so thermal prints 50x25mm and A4 prints 210x297mm
      const styleId = 'barcode-dynamic-page-style';
      let tag = document.getElementById(styleId);
      if (!tag) {
        tag = document.createElement('style');
        tag.id = styleId;
        document.head.appendChild(tag);
      }
      tag.textContent = printLayout === 'THERMAL_50X25'
        ? '@media print { @page { size: 50mm 25mm; margin: 0; } }'
        : '@media print { @page { size: A4 portrait; margin: 0; } }';

      document.body.classList.add('printing-barcodes');
      const cleanup = () => {
        document.body.classList.remove('printing-barcodes');
        window.removeEventListener('afterprint', cleanup);
      };
      window.addEventListener('afterprint', cleanup);
      setTimeout(() => {
        window.print();
        // Safety fallback in case browser doesn't fire afterprint
        setTimeout(cleanup, 1000);
      }, 150);
      loadTab();
    } catch (err) {
      pushToast(err.message, 'error');
    }
  };

  const handleGenerate = async (e) => {
    e.preventDefault();
    try {
      const res = await barcodesService.generate(genForm);
      pushToast(res.data.alreadyExists ? 'Existing active barcode reused.' : 'Barcode generated!');
      setGenModal(false);
      setPreviewLabel(res.data.barcode);
      loadTab();
    } catch (err) {
      pushToast(err.message, 'error');
    }
  };

  const handleBulkGenerate = async () => {
    if (selectedBatchIds.length === 0) return;
    try {
      const res = await barcodesService.bulkGenerate(selectedBatchIds);
      setBulkReport(res.data);
      setSelectedBatchIds([]);
      pushToast(`Bulk complete: ${res.data.succeeded.length} created, ${res.data.skipped.length} skipped, ${res.data.failed.length} failed.`);
      loadTab();
    } catch (err) {
      pushToast(err.message, 'error');
    }
  };

  const handleLookup = async (e) => {
    e.preventDefault();
    if (!lookupInput.trim()) return;
    try {
      const res = await barcodesService.lookup(lookupInput.trim());
      setLookupResult(res.data.product);
      pushToast(`Resolved ${res.data.product.matchType}: ${res.data.product.productName}`);
    } catch (err) {
      setLookupResult(null);
      pushToast(err.message, 'error');
    }
  };

  return (
    <AppLayout title="Barcode Labels">
      <ToastContainer toasts={toasts} />

      <div className="page-header no-print">
        <div>
          <h2 className="page-title"><Barcode size={20} style={{ verticalAlign: 'middle', marginRight: 8 }} />Barcode Labels</h2>
          <p className="page-subtitle">Code-128 SVG labels for Production &amp; Purchase batches — A4 (24/page) and 50 × 25 mm thermal roll.</p>
        </div>
        {canPrint && (
          <button type="button" className="btn btn-primary btn-sm" onClick={async () => {
            const r = await barcodesService.listBatches();
            const list = r.data?.batches || [];
            setBatches(list);
            setGenForm({ scope_type: 'BATCH', inventory_batch_id: list[0] ? String(list[0].id) : '', product_id: products[0] ? String(products[0].id) : '', barcode_type: 'CODE128' });
            setGenModal(true);
          }}><Plus size={15} /> Generate Barcode</button>
        )}
      </div>

      <div className="tab-bar no-print" style={{ flexWrap: 'wrap' }}>
        {[
          ['dashboard', 'Dashboard'],
          ['registry', 'Barcode Registry'],
          ['bulk', 'Batches / Bulk Generate'],
          ['history', 'Print History'],
        ].map(([k, label]) => (
          <button key={k} type="button" className={`tab-btn ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {/* Quick Scanner Test Bar */}
      <div className={`card ${previewLabel ? 'no-print' : ''}`} style={{ marginBottom: 16 }}>
        <form className="card-body" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: 12 }} onSubmit={handleLookup}>
          <Search size={16} />
          <input className="input" style={{ flex: 1, minWidth: 220 }} placeholder="Test barcode scanner lookup (batch or product barcode) + Enter" value={lookupInput} onChange={(e) => setLookupInput(e.target.value)} />
          <button type="submit" className="btn btn-secondary btn-sm">Resolve</button>
          {lookupResult && (
            <span className="badge badge-success">
              {lookupResult.matchType}: {lookupResult.productName}
              {lookupResult.batchNumber ? ` · Batch ${lookupResult.batchNumber}` : ''}
              {lookupResult.bestBeforeDate ? ` · BB ${formatDate(lookupResult.bestBeforeDate)}` : ''}
              {lookupResult.mrp ? ` · MRP ${fmtMrp(lookupResult.mrp)}` : ''}
            </span>
          )}
        </form>
      </div>

      {tab === 'dashboard' && dashboard && (
        <div className={`form-stack ${previewLabel ? 'no-print' : ''}`}>
          <div className="stat-grid">
            <div className="card card-body"><div className="stat-label">Active Barcodes</div><div className="stat-value">{dashboard.totalActive}</div></div>
            <div className="card card-body"><div className="stat-label">Batch Barcodes</div><div className="stat-value">{dashboard.batchBarcodes}</div><div className="user-cell-sub">{dashboard.productBarcodes} product-level</div></div>
            <div className="card card-body"><div className="stat-label">Total Labels Requested</div><div className="stat-value">{dashboard.totalLabelsPrinted}</div></div>
            <div className="card card-body"><div className="stat-label">Batches Missing Barcodes</div><div className="stat-value" style={{ color: dashboard.batchesWithoutBarcodes > 0 ? 'var(--warning-text)' : undefined }}>{dashboard.batchesWithoutBarcodes}</div></div>
          </div>
          <div className="card">
            <div className="card-header"><strong>Recent Print Requests</strong></div>
            <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Barcode</th><th>Product</th><th>Batch</th><th>Layout</th><th className="text-right">Labels</th><th>Status</th><th>Requested At</th></tr></thead>
              <tbody>
                {dashboard.recentPrints.length === 0 ? <tr><td colSpan={7} className="empty-state">No print requests yet.</td></tr> : dashboard.recentPrints.map((l) => (
                  <tr key={l.id}>
                    <td><code>{l.barcode_value}</code></td>
                    <td>{l.product_name}</td>
                    <td>{l.batch_number || '—'}</td>
                    <td>{l.print_layout}</td>
                    <td className="text-right">{l.labels_count}</td>
                    <td><span className="badge badge-brand">{l.status}</span></td>
                    <td>{formatDateTime(l.requested_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'registry' && (
        <div className={`card ${previewLabel ? 'no-print' : ''}`}>
          <div className="card-header">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input className="input" style={{ width: 220 }} placeholder="Search item / SKU / batch / barcode" value={search} onChange={(e) => setSearch(e.target.value)} />
              <select className="select" style={{ width: 150 }} value={brandFilter} onChange={(e) => setBrandFilter(e.target.value)}>
                <option value="">All Brands</option>
                {brands.map((b) => <option key={b.id} value={b.id}>{b.brandName}</option>)}
              </select>
              <select className="select" style={{ width: 130 }} value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value)}>
                <option value="">All Scopes</option>
                <option value="BATCH">Batch</option>
                <option value="PRODUCT">Product</option>
              </select>
              <select className="select" style={{ width: 130 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="ACTIVE">Active</option>
                <option value="SUPERSEDED">Superseded</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Barcode</th><th>Item / Brand</th><th>Batch</th><th>Pack / MRP</th><th>Mfg / BB</th><th className="text-right">Prints</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {barcodes.length === 0 ? <tr><td colSpan={8} className="empty-state">No barcodes found.</td></tr> : barcodes.map((b) => (
                  <tr key={b.id}>
                    <td><strong><code>{b.barcodeValue}</code></strong><div className="user-cell-sub">{b.barcodeType} · {b.scopeType}</div></td>
                    <td>{b.productName}<div className="user-cell-sub">{b.brandName || '—'} · {b.productCode}</div></td>
                    <td>{b.batchNumber || '—'}<div className="user-cell-sub">{b.branchName || ''}</div></td>
                    <td>{b.packSize || '—'}<div className="user-cell-sub">{fmtMrp(b.mrp)}</div></td>
                    <td>{formatDate(b.mfgDate)}<div className="user-cell-sub">BB: {formatDate(b.bestBeforeDate)}</div></td>
                    <td className="text-right">{b.printCount}</td>
                    <td><span className={`badge ${b.status === 'ACTIVE' ? 'badge-success' : 'badge-danger'}`}>{b.status}</span></td>
                    <td className="text-right">
                      <button type="button" className="btn btn-ghost btn-icon" title="Preview & Print Label" onClick={() => openPreview(b.id, 'A4_24')}><Eye size={15} /></button>
                      <button type="button" className="btn btn-ghost btn-icon" title="Print History" onClick={async () => {
                        const r = await barcodesService.getPrintHistory(b.id);
                        setHistoryModal({ barcode: b, logs: r.data?.logs || [] });
                      }}><History size={15} /></button>
                      {canRegen && b.status === 'ACTIVE' && (
                        <button type="button" className="btn btn-ghost btn-icon" title="Regenerate Identifier" onClick={() => { setRegenReason(''); setRegenModal(b); }}><RefreshCw size={15} /></button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'bulk' && (
        <div className={`card ${previewLabel ? 'no-print' : ''}`}>
          <div className="card-header">
            <strong>Available Inventory Batches (Select to Bulk Generate)</strong>
            {canPrint && (
              <button type="button" className="btn btn-primary btn-sm" disabled={selectedBatchIds.length === 0} onClick={handleBulkGenerate}>
                <CheckSquare size={14} /> Generate for {selectedBatchIds.length} Selected
              </button>
            )}
          </div>
          {bulkReport && (
            <div className="card-body" style={{ paddingBottom: 0 }}>
              <div className="alert alert-info" style={{ flexDirection: 'column', gap: 4 }}>
                <strong>Bulk Result:</strong> Created {bulkReport.succeeded.length} · Skipped {bulkReport.skipped.length} · Failed {bulkReport.failed.length}
                {bulkReport.failed.map((f, i) => <div key={i} style={{ color: 'var(--danger-text)', fontSize: '0.82rem' }}>Batch #{f.batchId}: {f.reason}</div>)}
              </div>
            </div>
          )}
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th></th><th>Batch</th><th>Product</th><th>Location</th><th>Pack / MRP</th><th>Mfg / BB</th><th className="text-right">Qty</th><th>Barcode</th></tr></thead>
              <tbody>
                {batches.length === 0 ? <tr><td colSpan={8} className="empty-state">No inventory batches found.</td></tr> : batches.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <input
                        type="checkbox"
                        checked={selectedBatchIds.includes(b.id)}
                        onChange={(e) => setSelectedBatchIds((prev) => e.target.checked ? [...prev, b.id] : prev.filter((x) => x !== b.id))}
                      />
                    </td>
                    <td><strong>{b.batch_number}</strong></td>
                    <td>{b.product_name}<div className="user-cell-sub">{b.brand_name || '—'}</div></td>
                    <td>{b.branch_name}</td>
                    <td>{b.pack_size || b.product_pack_size || <span className="badge badge-danger">Missing</span>}<div className="user-cell-sub">{fmtMrp(b.mrp ?? b.product_mrp)}</div></td>
                    <td>{formatDate(b.mfg_date)}<div className="user-cell-sub">BB: {formatDate(b.best_before_date)}</div></td>
                    <td className="text-right">{b.quantity_on_hand}</td>
                    <td>{b.barcode_value ? (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => openPreview(b.barcode_record_id, 'THERMAL_50X25')}>{b.barcode_value}</button>
                    ) : <span className="badge badge-warning">Pending</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className={`card ${previewLabel ? 'no-print' : ''}`}>
          <div className="card-header"><strong>Print Request Audit Trail</strong><span className="user-cell-sub">Browser print requests are logged honestly as PRINT_REQUESTED</span></div>
          <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Time</th><th>Barcode</th><th>Product</th><th>Batch</th><th>Layout</th><th className="text-right">Copies</th><th>Start Pos</th><th>Status</th><th>Requested By</th></tr></thead>
            <tbody>
              {printLogs.length === 0 ? <tr><td colSpan={9} className="empty-state">No print history yet.</td></tr> : printLogs.map((l) => (
                <tr key={l.id}>
                  <td>{formatDateTime(l.requested_at)}</td>
                  <td><code>{l.barcode_value}</code></td>
                  <td>{l.product_name}</td>
                  <td>{l.batch_number || '—'}</td>
                  <td>{l.print_layout}</td>
                  <td className="text-right">{l.copies}</td>
                  <td>{l.start_position}</td>
                  <td><span className="badge badge-brand">{l.status}</span></td>
                  <td>{l.requested_by_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* Generate Single Barcode Modal */}
      <Modal isOpen={genModal} onClose={() => setGenModal(false)} title="Generate Code-128 Barcode"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setGenModal(false)}>Cancel</button><button type="submit" form="gen-bc-form" className="btn btn-primary">Generate</button></>}>
        <form id="gen-bc-form" className="form-stack" onSubmit={handleGenerate}>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Scope</label><select className="select" value={genForm.scope_type} onChange={(e) => setGenForm((p) => ({ ...p, scope_type: e.target.value }))}><option value="BATCH">Batch-Level (recommended)</option><option value="PRODUCT">Product-Level</option></select></div>
            <div className="field"><label className="field-label">Symbology</label><select className="select" value={genForm.barcode_type} onChange={(e) => setGenForm((p) => ({ ...p, barcode_type: e.target.value }))}><option value="CODE128">Code-128</option><option value="EAN13">EAN-13</option></select></div>
          </div>
          {genForm.scope_type === 'BATCH' ? (
            <div className="field"><label className="field-label">Select Batch *</label><select className="select" required value={genForm.inventory_batch_id} onChange={(e) => setGenForm((p) => ({ ...p, inventory_batch_id: e.target.value }))}>
              <option value="">Choose batch</option>
              {batches.map((b) => <option key={b.id} value={b.id}>{b.batch_number} — {b.product_name} ({b.branch_name}, qty {b.quantity_on_hand})</option>)}
            </select></div>
          ) : (
            <div className="field"><label className="field-label">Select Product *</label><select className="select" required value={genForm.product_id} onChange={(e) => setGenForm((p) => ({ ...p, product_id: e.target.value }))}>
              <option value="">Choose product</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.productName} ({p.productCode})</option>)}
            </select></div>
          )}
        </form>
      </Modal>

      {/* Label Preview & Print Modal (A4 24/page + 50x25mm Thermal) */}
      <Modal isOpen={Boolean(previewLabel)} onClose={() => setPreviewLabel(null)} title={`Label Preview — ${previewLabel?.barcodeValue || ''}`}
        footer={<>
          <button type="button" className="btn btn-secondary" onClick={() => setPreviewLabel(null)}>Close</button>
          {canPrint && (
            <>
              <button type="button" className="btn btn-secondary" onClick={() => handlePrint(true)}><RotateCcw size={14} /> Reprint</button>
              <button type="button" className="btn btn-primary" onClick={() => handlePrint(false)}><Printer size={14} /> Print Labels</button>
            </>
          )}
        </>}>
        {previewLabel && (
          <div className="form-stack">
            <div className="form-grid-3 no-print">
              <div className="field"><label className="field-label">Layout</label><select className="select" value={printLayout} onChange={(e) => setPrintLayout(e.target.value)}><option value="A4_24">A4 Sheet (24 labels / page)</option><option value="THERMAL_50X25">Thermal Roll (50 × 25 mm)</option></select></div>
              <div className="field"><label className="field-label">Copies</label><input type="number" min="1" max="240" className="input" value={printCopies} onChange={(e) => setPrintCopies(e.target.value)} /></div>
              {printLayout === 'A4_24' && (
                <div className="field"><label className="field-label">Start Slot (1–24)</label><input type="number" min="1" max="24" className="input" value={startPosition} onChange={(e) => setStartPosition(e.target.value)} /></div>
              )}
            </div>

            {printLayout === 'THERMAL_50X25' ? (
              <div className="barcode-thermal-stack" style={{ overflowX: 'auto', padding: 8 }}>
                {Array.from({ length: Math.max(1, Math.min(500, Number(printCopies) || 1)) }).map((_, i) => (
                  <div key={i} className="barcode-thermal-label">
                    <LabelContent label={previewLabel} layout="THERMAL_50X25" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="barcode-a4-preview-wrap">
                {a4Pages.map((page, pIdx) => (
                  <div key={pIdx} className="barcode-a4-sheet">
                    {page.map((cell, cIdx) => (
                      <div key={cIdx} className={`barcode-label-card ${cell ? '' : 'empty'}`}>
                        {cell && <LabelContent label={cell} layout="A4_24" />}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Regenerate Modal */}
      <Modal isOpen={Boolean(regenModal)} onClose={() => setRegenModal(null)} title={`Regenerate ${regenModal?.barcodeValue || ''}`} size="sm"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setRegenModal(null)}>Cancel</button><button type="submit" form="regen-form" className="btn btn-danger">Supersede &amp; Regenerate</button></>}>
        <form id="regen-form" className="form-stack" onSubmit={async (e) => {
          e.preventDefault();
          try {
            const res = await barcodesService.regenerate(regenModal.id, regenReason);
            pushToast(`Old barcode superseded. New barcode: ${res.data.barcode.barcodeValue}`);
            setRegenModal(null);
            setPreviewLabel(res.data.barcode);
            loadTab();
          } catch (err) { pushToast(err.message, 'error'); }
        }}>
          <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)' }}>The existing barcode will be marked <strong>SUPERSEDED</strong> (kept for audit history) and a new Code-128 value will be issued.</p>
          <div className="field"><label className="field-label">Reason *</label><input className="input" required value={regenReason} onChange={(e) => setRegenReason(e.target.value)} placeholder="e.g., Damaged label roll series" /></div>
        </form>
      </Modal>

      {/* Per-Barcode Print History */}
      <Modal isOpen={Boolean(historyModal)} onClose={() => setHistoryModal(null)} title={`Print History — ${historyModal?.barcode.barcodeValue || ''}`}>
        {historyModal && (
          <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Time</th><th>Layout</th><th className="text-right">Copies</th><th>Status</th><th>User</th></tr></thead>
            <tbody>{historyModal.logs.length === 0 ? <tr><td colSpan={5} className="empty-state">No prints logged.</td></tr> : historyModal.logs.map((l) => <tr key={l.id}><td>{formatDateTime(l.requested_at)}</td><td>{l.print_layout}</td><td className="text-right">{l.copies}</td><td>{l.status}</td><td>{l.requested_by_name}</td></tr>)}</tbody>
          </table>
          </div>
        )}
      </Modal>
    </AppLayout>
  );
}
