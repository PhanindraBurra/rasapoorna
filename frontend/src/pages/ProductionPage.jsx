import { useCallback, useEffect, useState } from 'react';
import {
  ChefHat, Plus, Eye, CheckCircle2, Play, RotateCcw, Copy, Trash2, XCircle,
} from 'lucide-react';
import AppLayout from '../components/AppLayout';
import Modal from '../components/Modal';
import ToastContainer from '../components/Toast';
import { recipesService, productionService } from '../services/productionService';
import { mastersService, inventoryService } from '../services/inventoryService';
import { useAuth } from '../context/AuthContext';
import { formatDate } from '../utils/validation';

const fmt = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function ProductionPage() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('production:manage');
  const canApprove = hasPermission('production:approve');
  const canCosting = hasPermission('production:costing');

  const [tab, setTab] = useState('dashboard');
  const [toasts, setToasts] = useState([]);

  const [fgItems, setFgItems] = useState([]);
  const [rmItems, setRmItems] = useState([]);
  const [uoms, setUoms] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [summary, setSummary] = useState(null);
  const [orders, setOrders] = useState([]);
  const [batches, setBatches] = useState([]);
  const [costingRows, setCostingRows] = useState([]);
  const [wastageRows, setWastageRows] = useState([]);

  // Modals
  const [recipeModal, setRecipeModal] = useState(false);
  const [versionSource, setVersionSource] = useState(null);
  const [recipeDetail, setRecipeDetail] = useState(null);
  const [rForm, setRForm] = useState({
    recipe_code: '', recipe_name: '', finished_product_id: '', standard_batch_yield: '10',
    yield_unit: 'KG', expected_wastage_percent: '2', estimated_labour_cost: '0', estimated_overhead_cost: '0',
    preparation_instructions: '', ingredients: [{ raw_material_id: '', required_qty: '1', unit: 'KG' }],
  });

  const [orderModal, setOrderModal] = useState(false);
  const [oForm, setOForm] = useState({ recipe_id: '', planned_qty: '10', production_date: new Date().toISOString().slice(0, 10), priority: 'NORMAL', remarks: '' });
  const [orderDetail, setOrderDetail] = useState(null);

  const [execModal, setExecModal] = useState(null);
  const [execForm, setExecForm] = useState({
    mfg_date: new Date().toISOString().slice(0, 10), best_before_date: '', actual_qty: '', accepted_qty: '',
    rejected_qty: '0', labour_cost: '0', overhead_cost: '0', rejection_reason: '', remarks: '', consumptions: [],
  });

  const [batchDetail, setBatchDetail] = useState(null);

  const pushToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((p) => [...p, { id, message, type }]);
    setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 3500);
  }, []);

  const loadRefs = useCallback(async () => {
    try {
      const [fgRes, rmRes, uomRes, recRes] = await Promise.all([
        mastersService.listItems({ item_type: 'FINISHED_GOOD', limit: 200 }),
        mastersService.listItems({ item_type: 'RAW_MATERIAL', limit: 200 }),
        inventoryService.getUoms(),
        recipesService.list(),
      ]);
      setFgItems(fgRes.data?.items || []);
      setRmItems(rmRes.data?.items || []);
      setUoms(uomRes.data?.uoms || []);
      setRecipes(recRes.data?.recipes || []);
    } catch (err) { pushToast(err.message, 'error'); }
  }, [pushToast]);

  const loadTab = useCallback(async () => {
    try {
      if (tab === 'dashboard') {
        const r = await productionService.getSummary();
        setSummary(r.data);
      } else if (tab === 'recipes') {
        const r = await recipesService.list();
        setRecipes(r.data?.recipes || []);
      } else if (tab === 'orders') {
        const r = await productionService.listOrders();
        setOrders(r.data?.orders || []);
      } else if (tab === 'batches') {
        const r = await productionService.listBatches();
        setBatches(r.data?.batches || []);
      } else if (tab === 'costing' && canCosting) {
        const r = await productionService.getCosting();
        setCostingRows(r.data?.rows || []);
      } else if (tab === 'wastage') {
        const r = await productionService.getWastage();
        setWastageRows(r.data?.rows || []);
      }
    } catch (err) { pushToast(err.message, 'error'); }
  }, [tab, canCosting, pushToast]);

  useEffect(() => { loadRefs(); }, [loadRefs]);
  useEffect(() => { loadTab(); }, [loadTab]);

  const openOrderDetail = async (id) => {
    try {
      const r = await productionService.getOrder(id);
      setOrderDetail(r.data?.order);
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const openExecute = (order) => {
    const mfg = new Date().toISOString().slice(0, 10);
    let bb = '';
    if (order.shelfLifeDays) {
      const d = new Date(mfg);
      d.setDate(d.getDate() + Number(order.shelfLifeDays));
      bb = d.toISOString().slice(0, 10);
    }
    setExecForm({
      mfg_date: mfg,
      best_before_date: bb,
      actual_qty: String(order.plannedQty),
      accepted_qty: String(order.plannedQty),
      rejected_qty: '0',
      labour_cost: String(order.materialPlan?.estimatedLabourCost || 0),
      overhead_cost: String(order.materialPlan?.estimatedOverheadCost || 0),
      rejection_reason: '',
      remarks: '',
      consumptions: (order.materialPlan?.requirements || []).map((req) => ({
        raw_material_id: req.rawMaterialId,
        rawMaterialName: req.rawMaterialName,
        plannedQty: req.requiredStockQty,
        actual_qty: String(req.requiredStockQty),
        wastage_qty: '0',
        unit: req.stockUnit,
        source_batch_id: req.availableBatches?.[0]?.id ? String(req.availableBatches[0].id) : '',
        availableBatches: req.availableBatches || [],
      })),
    });
    setExecModal(order);
  };

  const handleComplete = async (e) => {
    e.preventDefault();
    try {
      const r = await productionService.completeOrder(execModal.id, {
        ...execForm,
        idempotency_key: crypto.randomUUID(),
        consumptions: execForm.consumptions.map((c) => ({
          raw_material_id: c.raw_material_id,
          source_batch_id: c.source_batch_id || null,
          actual_qty: Number(c.actual_qty),
          wastage_qty: Number(c.wastage_qty || 0),
          unit: c.unit,
        })),
      });
      pushToast(`Batch ${r.data.batch.batchNumber} completed! Added to Central Kitchen stock.`);
      setExecModal(null);
      setOrderDetail(null);
      setBatchDetail(r.data.batch);
      loadTab();
    } catch (err) { pushToast(err.message, 'error'); }
  };

  const badgeOf = (s) => {
    if (s === 'COMPLETED' || s === 'ACTIVE') return 'badge-success';
    if (s === 'IN_PROGRESS' || s === 'APPROVED') return 'badge-brand';
    if (s === 'CANCELLED' || s === 'REVERSED' || s === 'ARCHIVED') return 'badge-danger';
    return 'badge-warning';
  };

  return (
    <AppLayout title="Production & Recipes">
      <ToastContainer toasts={toasts} />

      <div className="page-header no-print">
        <div>
          <h2 className="page-title"><ChefHat size={20} style={{ verticalAlign: 'middle', marginRight: 8 }} />Production &amp; Recipes</h2>
          <p className="page-subtitle">Central Kitchen BOM recipes, version history, batch traceability &amp; costing.</p>
        </div>
      </div>

      <div className="tab-bar no-print" style={{ flexWrap: 'wrap' }}>
        {[
          ['dashboard', 'Dashboard'],
          ['orders', 'Production Orders'],
          ['batches', 'Batch History'],
          ['recipes', 'Recipes (BOM)'],
          ...(canCosting ? [['costing', 'Costing Report']] : []),
          ['wastage', 'Wastage'],
        ].map(([k, label]) => (
          <button key={k} type="button" className={`tab-btn ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {tab === 'dashboard' && summary && (
        <div className="form-stack">
          <div className="stat-grid">
            <div className="card card-body"><div className="stat-label">Today&apos;s Orders</div><div className="stat-value">{summary.todayOrders}</div><div className="user-cell-sub">{summary.pendingApprovals} pending approval</div></div>
            <div className="card card-body"><div className="stat-label">In Progress</div><div className="stat-value">{summary.inProgress}</div></div>
            <div className="card card-body"><div className="stat-label">Completed Batches</div><div className="stat-value">{summary.completedBatches}</div><div className="user-cell-sub">{summary.actualQty} produced · {summary.rejectedQty} rejected</div></div>
            <div className="card card-body"><div className="stat-label">Total Production Cost</div><div className="stat-value money">{fmt(summary.totalCost)}</div></div>
          </div>
          <div className="split-2">
            <div className="card">
              <div className="card-header"><strong>Recent Production Orders</strong></div>
              <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Order #</th><th>Product</th><th className="text-right">Qty</th><th>Status</th></tr></thead>
                <tbody>{summary.recentOrders.length === 0 ? <tr><td colSpan={4} className="empty-state">No orders yet.</td></tr> : summary.recentOrders.map((o) => <tr key={o.id}><td><strong>{o.orderNumber}</strong></td><td>{o.productName}</td><td className="text-right">{o.plannedQty} {o.unit}</td><td><span className={`badge ${badgeOf(o.status)}`}>{o.status}</span></td></tr>)}</tbody>
              </table>
              </div>
            </div>
            <div className="card">
              <div className="card-header"><strong>Recent Completed Batches</strong></div>
              <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Batch #</th><th>Product</th><th className="text-right">Accepted</th><th className="text-right">Unit Cost</th></tr></thead>
                <tbody>{summary.recentBatches.length === 0 ? <tr><td colSpan={4} className="empty-state">No batches yet.</td></tr> : summary.recentBatches.map((b) => <tr key={b.id}><td><strong>{b.batchNumber}</strong></td><td>{b.productName}</td><td className="text-right">{b.acceptedQty} {b.unit}</td><td className="text-right money">{fmt(b.costPerUnit)}</td></tr>)}</tbody>
              </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'recipes' && (
        <div className="card">
          <div className="card-header">
            <strong>Versioned Recipes (Bill of Materials)</strong>
            {canManage && <button type="button" className="btn btn-primary btn-sm" onClick={() => {
              setVersionSource(null);
              setRForm({ recipe_code: '', recipe_name: '', finished_product_id: fgItems[0] ? String(fgItems[0].id) : '', standard_batch_yield: '10', yield_unit: fgItems[0]?.unit || 'KG', expected_wastage_percent: '2', estimated_labour_cost: '0', estimated_overhead_cost: '0', preparation_instructions: '', ingredients: [{ raw_material_id: rmItems[0] ? String(rmItems[0].id) : '', required_qty: '1', unit: rmItems[0]?.unit || 'KG' }] });
              setRecipeModal(true);
            }}><Plus size={14} /> New Recipe</button>}
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Code</th><th>Recipe Name</th><th>Finished Good</th><th className="text-right">Yield</th><th className="text-right">Est. Cost / Unit</th><th>Version</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {recipes.length === 0 ? <tr><td colSpan={8} className="empty-state">No recipes found.</td></tr> : recipes.map((r) => (
                  <tr key={r.id}>
                    <td><strong>{r.recipeCode}</strong></td>
                    <td>{r.recipeName}</td>
                    <td>{r.finishedProductName}</td>
                    <td className="text-right">{r.standardBatchYield} {r.yieldUnit}</td>
                    <td className="text-right money">{fmt(r.costSummary.estimatedUnitCost)}</td>
                    <td>v{r.versionNumber}</td>
                    <td><span className={`badge ${badgeOf(r.status)}`}>{r.status}</span></td>
                    <td className="text-right">
                      <button type="button" className="btn btn-ghost btn-icon" title="View BOM" onClick={async () => { const res = await recipesService.getById(r.id); setRecipeDetail(res.data.recipe); }}><Eye size={15} /></button>
                      {canManage && r.isActive && <button type="button" className="btn btn-ghost btn-icon" title="Create New Version" onClick={async () => {
                        const res = await recipesService.getById(r.id);
                        const rec = res.data.recipe;
                        setVersionSource(rec);
                        setRForm({
                          recipe_code: rec.recipeCode, recipe_name: rec.recipeName, finished_product_id: String(rec.finishedProductId),
                          standard_batch_yield: String(rec.standardBatchYield), yield_unit: rec.yieldUnit,
                          expected_wastage_percent: String(rec.expectedWastagePercent), estimated_labour_cost: String(rec.estimatedLabourCost),
                          estimated_overhead_cost: String(rec.estimatedOverheadCost), preparation_instructions: rec.preparationInstructions || '',
                          ingredients: rec.ingredients.map((i) => ({ raw_material_id: String(i.rawMaterialId), required_qty: String(i.requiredQty), unit: i.unit })),
                        });
                        setRecipeModal(true);
                      }}><Copy size={15} /></button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'orders' && (
        <div className="card">
          <div className="card-header">
            <strong>Production Orders</strong>
            {canManage && <button type="button" className="btn btn-primary btn-sm" onClick={() => {
              const activeRec = recipes.find((r) => r.isActive);
              setOForm({ recipe_id: activeRec ? String(activeRec.id) : '', planned_qty: activeRec ? String(activeRec.standardBatchYield) : '10', production_date: new Date().toISOString().slice(0, 10), priority: 'NORMAL', remarks: '' });
              setOrderModal(true);
            }}><Plus size={14} /> New Production Order</button>}
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Order #</th><th>Date</th><th>Finished Good</th><th>Recipe</th><th className="text-right">Planned Qty</th><th>Priority</th><th>Status</th><th className="text-right">View</th></tr></thead>
              <tbody>
                {orders.length === 0 ? <tr><td colSpan={8} className="empty-state">No production orders yet.</td></tr> : orders.map((o) => (
                  <tr key={o.id}>
                    <td><strong>{o.orderNumber}</strong></td>
                    <td>{formatDate(o.productionDate)}</td>
                    <td>{o.productName}</td>
                    <td>{o.recipeCode} (v{o.recipeVersion})</td>
                    <td className="text-right">{o.plannedQty} {o.unit}</td>
                    <td>{o.priority}</td>
                    <td><span className={`badge ${badgeOf(o.status)}`}>{o.status}</span></td>
                    <td className="text-right"><button type="button" className="btn btn-ghost btn-icon" onClick={() => openOrderDetail(o.id)}><Eye size={15} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'batches' && (
        <div className="card">
          <div className="card-header"><strong>Completed Production Batches (Traceable)</strong></div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Batch #</th><th>Barcode</th><th>Product</th><th>Mfg / BB</th><th className="text-right">Accepted / Rej</th><th className="text-right">Total Cost</th><th className="text-right">Unit Cost</th><th>Journal</th><th>Status</th><th className="text-right">View</th></tr></thead>
              <tbody>
                {batches.length === 0 ? <tr><td colSpan={10} className="empty-state">No batches yet.</td></tr> : batches.map((b) => (
                  <tr key={b.id}>
                    <td><strong>{b.batchNumber}</strong></td>
                    <td>{b.finishedBarcode || '—'}</td>
                    <td>{b.productName}</td>
                    <td>{formatDate(b.mfgDate)}<div className="user-cell-sub">BB: {formatDate(b.bestBeforeDate)}</div></td>
                    <td className="text-right">{b.acceptedQty} / {b.rejectedQty} {b.unit}</td>
                    <td className="text-right money">{fmt(b.totalCost)}</td>
                    <td className="text-right money"><strong>{fmt(b.costPerUnit)}</strong></td>
                    <td>{b.journalNumber || '—'}</td>
                    <td><span className={`badge ${badgeOf(b.status)}`}>{b.status}</span></td>
                    <td className="text-right"><button type="button" className="btn btn-ghost btn-icon" onClick={async () => { const r = await productionService.getBatch(b.id); setBatchDetail(r.data.batch); }}><Eye size={15} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'costing' && (
        <div className="card">
          <div className="card-header"><strong>Recipe &amp; Batch Costing Variance</strong></div>
          <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Batch #</th><th>Product</th><th>Recipe</th><th className="text-right">Planned Mat.</th><th className="text-right">Actual Mat.</th><th className="text-right">Variance</th><th className="text-right">Labour + OH</th><th className="text-right">Total</th><th className="text-right">Unit Cost</th></tr></thead>
            <tbody>{costingRows.length === 0 ? <tr><td colSpan={9} className="empty-state">No completed batches yet.</td></tr> : costingRows.map((c) => <tr key={c.batchNumber}><td><strong>{c.batchNumber}</strong></td><td>{c.productName}</td><td>{c.recipeCode} v{c.recipeVersion}</td><td className="text-right money">{fmt(c.plannedMaterialCost)}</td><td className="text-right money">{fmt(c.actualMaterialCost)}</td><td className="text-right money" style={{ color: c.variance > 0 ? 'var(--danger-text)' : 'var(--success-text)' }}>{fmt(c.variance)}</td><td className="text-right money">{fmt(c.labourCost + c.overheadCost)}</td><td className="text-right money">{fmt(c.totalCost)}</td><td className="text-right money"><strong>{fmt(c.costPerUnit)}</strong></td></tr>)}</tbody>
          </table>
          </div>
        </div>
      )}

      {tab === 'wastage' && (
        <div className="card">
          <div className="card-header"><strong>Production Wastage &amp; Rejections</strong></div>
          <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Batch #</th><th>Date</th><th>Product</th><th className="text-right">Rejected Output</th><th className="text-right">RM Wastage</th><th>Reason</th><th>Recorded By</th></tr></thead>
            <tbody>{wastageRows.length === 0 ? <tr><td colSpan={7} className="empty-state">No production wastage recorded.</td></tr> : wastageRows.map((w) => <tr key={w.batch_number}><td><strong>{w.batch_number}</strong></td><td>{formatDate(w.mfg_date)}</td><td>{w.product_name}</td><td className="text-right">{w.rejected_qty} {w.unit}</td><td className="text-right">{w.rm_wastage_qty}</td><td>{w.rejection_reason || '—'}</td><td>{w.recorded_by}</td></tr>)}</tbody>
          </table>
          </div>
        </div>
      )}

      {/* Create Recipe / New Version Modal */}
      <Modal isOpen={recipeModal} onClose={() => setRecipeModal(false)} title={versionSource ? `New Version of ${versionSource.recipeCode}` : 'Create Recipe (BOM)'}
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setRecipeModal(false)}>Cancel</button><button type="submit" form="rcp-form" className="btn btn-primary">{versionSource ? 'Save New Version' : 'Create Recipe'}</button></>}>
        <form id="rcp-form" className="form-stack" onSubmit={async (e) => {
          e.preventDefault();
          try {
            if (versionSource) await recipesService.createVersion(versionSource.id, rForm);
            else await recipesService.create(rForm);
            pushToast(versionSource ? 'New recipe version created.' : 'Recipe created.');
            setRecipeModal(false);
            loadRefs();
            loadTab();
          } catch (err) { pushToast(err.message, 'error'); }
        }}>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Recipe Code *</label><input className="input" disabled={Boolean(versionSource)} value={rForm.recipe_code} onChange={(e) => setRForm((p) => ({ ...p, recipe_code: e.target.value.toUpperCase() }))} required /></div>
            <div className="field"><label className="field-label">Recipe Name *</label><input className="input" value={rForm.recipe_name} onChange={(e) => setRForm((p) => ({ ...p, recipe_name: e.target.value }))} required /></div>
          </div>
          <div className="form-grid-3">
            <div className="field"><label className="field-label">Finished Product *</label><select className="select" disabled={Boolean(versionSource)} value={rForm.finished_product_id} onChange={(e) => {
              const fp = fgItems.find((x) => String(x.id) === e.target.value);
              setRForm((p) => ({ ...p, finished_product_id: e.target.value, yield_unit: fp?.unit || p.yield_unit }));
            }} required>{fgItems.map((x) => <option key={x.id} value={x.id}>{x.productName} ({x.unit})</option>)}</select></div>
            <div className="field"><label className="field-label">Standard Yield *</label><input type="number" min="0.001" step="0.001" className="input" value={rForm.standard_batch_yield} onChange={(e) => setRForm((p) => ({ ...p, standard_batch_yield: e.target.value }))} required /></div>
            <div className="field"><label className="field-label">Yield Unit</label><input className="input" value={rForm.yield_unit} readOnly /></div>
          </div>
          <div className="form-grid-2">
            <div className="field"><label className="field-label">Est. Labour Cost (₹)</label><input type="number" min="0" step="0.01" className="input" value={rForm.estimated_labour_cost} onChange={(e) => setRForm((p) => ({ ...p, estimated_labour_cost: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Est. Overhead Cost (₹)</label><input type="number" min="0" step="0.01" className="input" value={rForm.estimated_overhead_cost} onChange={(e) => setRForm((p) => ({ ...p, estimated_overhead_cost: e.target.value }))} /></div>
          </div>
          <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: 10 }}>
            <strong>Ingredients (BOM)</strong>
            {rForm.ingredients.map((it, idx) => (
              <div key={idx} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr auto', gap: 6, marginTop: 8 }}>
                <select className="select" required value={it.raw_material_id} onChange={(e) => setRForm((p) => ({ ...p, ingredients: p.ingredients.map((x, i) => i === idx ? { ...x, raw_material_id: e.target.value } : x) }))}>
                  <option value="">Raw Material</option>
                  {rmItems.map((rm) => <option key={rm.id} value={rm.id}>{rm.productName} ({rm.unit})</option>)}
                </select>
                <input type="number" min="0.001" step="0.001" className="input" value={it.required_qty} onChange={(e) => setRForm((p) => ({ ...p, ingredients: p.ingredients.map((x, i) => i === idx ? { ...x, required_qty: e.target.value } : x) }))} required />
                <select className="select" value={it.unit} onChange={(e) => setRForm((p) => ({ ...p, ingredients: p.ingredients.map((x, i) => i === idx ? { ...x, unit: e.target.value } : x) }))}>
                  {uoms.map((u) => <option key={u.uomCode} value={u.uomCode}>{u.uomCode}</option>)}
                </select>
                <button type="button" className="btn btn-ghost btn-icon" disabled={rForm.ingredients.length === 1} onClick={() => setRForm((p) => ({ ...p, ingredients: p.ingredients.filter((_, i) => i !== idx) }))}><Trash2 size={14} /></button>
              </div>
            ))}
            <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} onClick={() => setRForm((p) => ({ ...p, ingredients: [...p.ingredients, { raw_material_id: '', required_qty: '1', unit: 'KG' }] }))}><Plus size={14} /> Add Ingredient</button>
          </div>
        </form>
      </Modal>

      {/* Recipe Detail Modal */}
      <Modal isOpen={Boolean(recipeDetail)} onClose={() => setRecipeDetail(null)} title={`Recipe ${recipeDetail?.recipeCode || ''} (v${recipeDetail?.versionNumber || ''})`}>
        {recipeDetail && (
          <div className="form-stack">
            <div><strong>{recipeDetail.recipeName}</strong> → {recipeDetail.finishedProductName} (Yield: {recipeDetail.standardBatchYield} {recipeDetail.yieldUnit})</div>
            <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Raw Material</th><th className="text-right">BOM Qty</th><th className="text-right">Stock Qty</th><th className="text-right">Est. Cost</th></tr></thead>
              <tbody>{recipeDetail.ingredients.map((i) => <tr key={i.id}><td>{i.rawMaterialName}</td><td className="text-right">{i.requiredQty} {i.unit}</td><td className="text-right">{i.stockQtyRequired} {i.stockUnit}</td><td className="text-right money">{fmt(i.estimatedCost)}</td></tr>)}</tbody>
            </table>
            </div>
            <div className="totals-box">
              <div className="totals-row"><span>Raw Material Cost</span><span className="money">{fmt(recipeDetail.costSummary.rawMaterialCost)}</span></div>
              <div className="totals-row"><span>Labour + Overhead</span><span className="money">{fmt(recipeDetail.costSummary.labourCost + recipeDetail.costSummary.overheadCost)}</span></div>
              <div className="totals-row grand"><span>Est. Cost / {recipeDetail.yieldUnit}</span><span className="money">{fmt(recipeDetail.costSummary.estimatedUnitCost)}</span></div>
            </div>
          </div>
        )}
      </Modal>

      {/* Create Order Modal */}
      <Modal isOpen={orderModal} onClose={() => setOrderModal(false)} title="Create Production Order"
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setOrderModal(false)}>Cancel</button><button type="submit" form="po-form" className="btn btn-primary">Create Order</button></>}>
        <form id="po-form" className="form-stack" onSubmit={async (e) => {
          e.preventDefault();
          try {
            const r = await productionService.createOrder(oForm);
            pushToast(`Order ${r.data.order.orderNumber} created.`);
            setOrderModal(false);
            loadTab();
            setOrderDetail(r.data.order);
          } catch (err) { pushToast(err.message, 'error'); }
        }}>
          <div className="field"><label className="field-label">Active Recipe *</label><select className="select" required value={oForm.recipe_id} onChange={(e) => {
            const rec = recipes.find((r) => String(r.id) === e.target.value);
            setOForm((p) => ({ ...p, recipe_id: e.target.value, planned_qty: rec ? String(rec.standardBatchYield) : p.planned_qty }));
          }}>{recipes.filter((r) => r.isActive).map((r) => <option key={r.id} value={r.id}>{r.recipeName} (v{r.versionNumber}, std {r.standardBatchYield} {r.yieldUnit})</option>)}</select></div>
          <div className="form-grid-3">
            <div className="field"><label className="field-label">Planned Qty *</label><input type="number" min="0.001" step="0.001" className="input" value={oForm.planned_qty} onChange={(e) => setOForm((p) => ({ ...p, planned_qty: e.target.value }))} required /></div>
            <div className="field"><label className="field-label">Production Date</label><input type="date" className="input" value={oForm.production_date} onChange={(e) => setOForm((p) => ({ ...p, production_date: e.target.value }))} /></div>
            <div className="field"><label className="field-label">Priority</label><select className="select" value={oForm.priority} onChange={(e) => setOForm((p) => ({ ...p, priority: e.target.value }))}><option value="LOW">Low</option><option value="NORMAL">Normal</option><option value="HIGH">High</option><option value="URGENT">Urgent</option></select></div>
          </div>
          <div className="field"><label className="field-label">Remarks</label><input className="input" value={oForm.remarks} onChange={(e) => setOForm((p) => ({ ...p, remarks: e.target.value }))} /></div>
        </form>
      </Modal>

      {/* Order Detail Modal */}
      <Modal isOpen={Boolean(orderDetail)} onClose={() => setOrderDetail(null)} title={`Production Order ${orderDetail?.orderNumber || ''}`}>
        {orderDetail && (
          <div className="form-stack">
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div><strong>{orderDetail.productName}</strong> ({orderDetail.plannedQty} {orderDetail.unit}) — Multiplier: <strong>{orderDetail.materialPlan.multiplier}x</strong><div className="user-cell-sub">{orderDetail.recipeCode} v{orderDetail.recipeVersion} · {orderDetail.branchName}</div></div>
              <span className={`badge ${badgeOf(orderDetail.status)}`}>{orderDetail.status}</span>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {canApprove && orderDetail.status === 'DRAFT' && <button type="button" className="btn btn-primary btn-sm" onClick={async () => { try { const r = await productionService.approveOrder(orderDetail.id); setOrderDetail(r.data.order); pushToast('Approved.'); loadTab(); } catch (err) { pushToast(err.message, 'error'); } }}><CheckCircle2 size={14} /> Approve</button>}
              {canManage && orderDetail.status === 'APPROVED' && <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { try { const r = await productionService.startOrder(orderDetail.id); setOrderDetail(r.data.order); pushToast('Production started.'); loadTab(); } catch (err) { pushToast(err.message, 'error'); } }}><Play size={14} /> Start</button>}
              {canManage && ['APPROVED', 'IN_PROGRESS'].includes(orderDetail.status) && <button type="button" className="btn btn-primary btn-sm" onClick={() => openExecute(orderDetail)}><CheckCircle2 size={14} /> Execute &amp; Complete Batch</button>}
              {canApprove && ['DRAFT', 'APPROVED', 'IN_PROGRESS'].includes(orderDetail.status) && <button type="button" className="btn btn-danger btn-sm" onClick={async () => { try { const r = await productionService.cancelOrder(orderDetail.id, 'Cancelled by manager'); setOrderDetail(r.data.order); pushToast('Cancelled.'); loadTab(); } catch (err) { pushToast(err.message, 'error'); } }}><XCircle size={14} /> Cancel</button>}
            </div>
            <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Raw Material</th><th className="text-right">Required</th><th className="text-right">Available (CK)</th><th className="text-right">Shortage</th><th className="text-right">Est. Cost</th></tr></thead>
              <tbody>
                {orderDetail.materialPlan.requirements.map((req) => (
                  <tr key={req.rawMaterialId}>
                    <td><strong>{req.rawMaterialName}</strong><div className="user-cell-sub">{req.requiredRecipeQty} {req.recipeUnit} → {req.requiredStockQty} {req.stockUnit}</div></td>
                    <td className="text-right">{req.requiredStockQty} {req.stockUnit}</td>
                    <td className="text-right">{req.availableQty} {req.stockUnit}</td>
                    <td className="text-right" style={{ color: req.shortageQty > 0 ? 'var(--danger-text)' : 'var(--success-text)' }}>{req.shortageQty > 0 ? `${req.shortageQty}` : 'OK'}</td>
                    <td className="text-right money">{fmt(req.estimatedCost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        )}
      </Modal>

      {/* Execute & Complete Batch Modal */}
      <Modal isOpen={Boolean(execModal)} onClose={() => setExecModal(null)} title={`Execute Batch — ${execModal?.orderNumber || ''}`}
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setExecModal(null)}>Cancel</button><button type="submit" form="exec-form" className="btn btn-primary">Confirm &amp; Complete Batch</button></>}>
        {execModal && (
          <form id="exec-form" className="form-stack" onSubmit={handleComplete}>
            <div className="form-grid-3">
              <div className="field"><label className="field-label">Mfg Date *</label><input type="date" className="input" value={execForm.mfg_date} onChange={(e) => setExecForm((p) => ({ ...p, mfg_date: e.target.value }))} required /></div>
              <div className="field"><label className="field-label">Best Before Date</label><input type="date" className="input" value={execForm.best_before_date} onChange={(e) => setExecForm((p) => ({ ...p, best_before_date: e.target.value }))} /></div>
              <div className="field"><label className="field-label">Actual Produced</label><input type="number" min="0" step="0.001" className="input" value={execForm.actual_qty} onChange={(e) => {
                const v = e.target.value;
                setExecForm((p) => ({ ...p, actual_qty: v, accepted_qty: String(Math.max(0, Number(v) - Number(p.rejected_qty || 0))) }));
              }} required /></div>
            </div>
            <div className="form-grid-4">
              <div className="field"><label className="field-label">Accepted Qty</label><input type="number" min="0" step="0.001" className="input" value={execForm.accepted_qty} onChange={(e) => setExecForm((p) => ({ ...p, accepted_qty: e.target.value }))} required /></div>
              <div className="field"><label className="field-label">Rejected Qty</label><input type="number" min="0" step="0.001" className="input" value={execForm.rejected_qty} onChange={(e) => setExecForm((p) => ({ ...p, rejected_qty: e.target.value }))} /></div>
              <div className="field"><label className="field-label">Labour Cost (₹)</label><input type="number" min="0" step="0.01" className="input" value={execForm.labour_cost} onChange={(e) => setExecForm((p) => ({ ...p, labour_cost: e.target.value }))} /></div>
              <div className="field"><label className="field-label">Overhead Cost (₹)</label><input type="number" min="0" step="0.01" className="input" value={execForm.overhead_cost} onChange={(e) => setExecForm((p) => ({ ...p, overhead_cost: e.target.value }))} /></div>
            </div>
            <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: 10 }}>
              <strong>Actual Raw Material Consumption (with Batch Traceability)</strong>
              {execForm.consumptions.map((c, idx) => (
                <div key={c.raw_material_id} style={{ display: 'grid', gridTemplateColumns: '1.5fr 1.5fr 0.8fr 0.8fr', gap: 6, marginTop: 8, alignItems: 'center' }}>
                  <div><strong style={{ fontSize: '0.84rem' }}>{c.rawMaterialName}</strong><div className="user-cell-sub">Plan: {c.plannedQty} {c.unit}</div></div>
                  <select className="select" value={c.source_batch_id} onChange={(e) => setExecForm((p) => ({ ...p, consumptions: p.consumptions.map((x, i) => i === idx ? { ...x, source_batch_id: e.target.value } : x) }))}>
                    <option value="">Auto (FEFO)</option>
                    {c.availableBatches.map((b) => <option key={b.id} value={b.id}>{b.batchNumber} ({b.quantityOnHand})</option>)}
                  </select>
                  <input type="number" min="0" step="0.001" className="input" title="Actual Consumed" value={c.actual_qty} onChange={(e) => setExecForm((p) => ({ ...p, consumptions: p.consumptions.map((x, i) => i === idx ? { ...x, actual_qty: e.target.value } : x) }))} />
                  <input type="number" min="0" step="0.001" className="input" title="RM Wastage" placeholder="Wst" value={c.wastage_qty} onChange={(e) => setExecForm((p) => ({ ...p, consumptions: p.consumptions.map((x, i) => i === idx ? { ...x, wastage_qty: e.target.value } : x) }))} />
                </div>
              ))}
            </div>
          </form>
        )}
      </Modal>

      {/* Batch Detail & Traceability Modal */}
      <Modal isOpen={Boolean(batchDetail)} onClose={() => setBatchDetail(null)} title={`Batch ${batchDetail?.batchNumber || ''}`}>
        {batchDetail && (
          <div className="form-stack">
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div><strong>{batchDetail.productName}</strong> — Barcode: <code>{batchDetail.finishedBarcode || '—'}</code><div className="user-cell-sub">Mfg: {formatDate(batchDetail.mfgDate)} · BB: {formatDate(batchDetail.bestBeforeDate)} · Journal: {batchDetail.journalNumber || 'Disabled'}</div></div>
              <span className={`badge ${badgeOf(batchDetail.status)}`}>{batchDetail.status}</span>
            </div>
            <div className="form-grid-4">
              <div className="card card-body" style={{ padding: 10 }}><div className="stat-label">Accepted</div><strong>{batchDetail.acceptedQty} {batchDetail.unit}</strong></div>
              <div className="card card-body" style={{ padding: 10 }}><div className="stat-label">Rejected</div><strong>{batchDetail.rejectedQty} {batchDetail.unit}</strong></div>
              <div className="card card-body" style={{ padding: 10 }}><div className="stat-label">Total Cost</div><strong className="money">{fmt(batchDetail.totalCost)}</strong></div>
              <div className="card card-body" style={{ padding: 10 }}><div className="stat-label">Cost / Unit</div><strong className="money">{fmt(batchDetail.costPerUnit)}</strong></div>
            </div>
            <strong>Raw Material Traceability</strong>
            <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Raw Material</th><th>Source Batch</th><th className="text-right">Planned</th><th className="text-right">Consumed</th><th className="text-right">Wastage</th><th className="text-right">Cost</th></tr></thead>
              <tbody>{batchDetail.consumptions.map((c) => <tr key={c.id}><td>{c.rmName}</td><td>{c.sourceBatchNumber || '—'}</td><td className="text-right">{c.plannedQty}</td><td className="text-right">{c.actualQty} {c.unit}</td><td className="text-right">{c.wastageQty}</td><td className="text-right money">{fmt(c.totalCost)}</td></tr>)}</tbody>
            </table>
            </div>
            {canApprove && batchDetail.status === 'COMPLETED' && (
              <div><button type="button" className="btn btn-danger btn-sm" onClick={async () => {
                try {
                  const r = await productionService.reverseBatch(batchDetail.id, 'Reversed by manager');
                  setBatchDetail(r.data.batch);
                  pushToast('Batch reversed & stock restored.');
                  loadTab();
                } catch (err) { pushToast(err.message, 'error'); }
              }}><RotateCcw size={14} /> Reverse Batch</button></div>
            )}
          </div>
        )}
      </Modal>
    </AppLayout>
  );
}
