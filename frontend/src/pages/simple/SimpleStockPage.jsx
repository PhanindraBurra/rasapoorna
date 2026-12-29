import { useCallback, useEffect, useState } from 'react';
import { ShoppingBag, ChefHat, Truck, Package } from 'lucide-react';
import AppLayout from '../../components/AppLayout';
import Modal from '../../components/Modal';
import ToastContainer from '../../components/Toast';
import { simpleService } from '../../services/simpleService';
import '../../styles/simple.css';

function qty(n) {
  return Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export default function SimpleStockPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toasts, setToasts] = useState([]);

  const [buyOpen, setBuyOpen] = useState(false);
  const [buyForm, setBuyForm] = useState({ product_id: '', quantity: '', total_cost: '', supplier_id: '' });

  const [makeOpen, setMakeOpen] = useState(false);
  const [makeForm, setMakeForm] = useState({ mode: 'recipe', recipe_id: '', product_id: '', quantity: '' });

  const [sendOpen, setSendOpen] = useState(false);
  const [sendForm, setSendForm] = useState({ product_id: '', destination_branch_id: '', quantity: '' });

  const pushToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((p) => [...p, { id, message, type }]);
    setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 3500);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await simpleService.getOverview('all');
      setData(res.data);
    } catch (err) {
      pushToast(err.message || 'Could not load kitchen stock.', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => { load(); }, [load]);

  const refs = data?.refs || {};
  const rawMaterials = data?.rawMaterials || [];
  const kitchenSweets = data?.kitchenSweets || [];
  const recipes = refs.recipes || [];
  const selectedRecipe = recipes.find((r) => String(r.id) === String(makeForm.recipe_id));
  const selectedSweetToSend = kitchenSweets.find((s) => String(s.productId) === String(sendForm.product_id));

  const handleBuy = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await simpleService.buyRawMaterial({
        product_id: Number(buyForm.product_id),
        quantity: Number(buyForm.quantity),
        total_cost: buyForm.total_cost !== '' ? Number(buyForm.total_cost) : undefined,
        supplier_id: buyForm.supplier_id ? Number(buyForm.supplier_id) : undefined,
      });
      pushToast(res.message || 'Saved!');
      setBuyOpen(false);
      load();
    } catch (err) {
      pushToast(err.message || 'Could not save.', 'error');
    } finally { setBusy(false); }
  };

  const handleMake = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = makeForm.mode === 'recipe' && makeForm.recipe_id
        ? { recipe_id: Number(makeForm.recipe_id), quantity: Number(makeForm.quantity) }
        : { product_id: Number(makeForm.product_id), quantity: Number(makeForm.quantity) };
      const res = await simpleService.makeSweets(payload);
      pushToast(res.message || 'Made successfully!');
      setMakeOpen(false);
      load();
    } catch (err) {
      pushToast(err.message || 'Could not save.', 'error');
    } finally { setBusy(false); }
  };

  const handleSend = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await simpleService.sendToShop({
        product_id: Number(sendForm.product_id),
        destination_branch_id: Number(sendForm.destination_branch_id),
        quantity: Number(sendForm.quantity),
      });
      pushToast(res.message || 'Sent to shop!');
      setSendOpen(false);
      load();
    } catch (err) {
      pushToast(err.message || 'Could not send.', 'error');
    } finally { setBusy(false); }
  };

  return (
    <AppLayout title="Kitchen & Stock">
      <div className="sm-hero">
        <div>
          <h1>Kitchen &amp; Stock</h1>
          <p>Just 3 buttons — buy raw materials, make sweets, and send them to your shops.</p>
        </div>
      </div>

      {/* The 3 Big Simple Buttons */}
      <div className="sm-action-grid">
        <button
          type="button"
          className="sm-big-action buy"
          onClick={() => {
            setBuyForm({
              product_id: refs.rawMaterialList?.[0]?.id ? String(refs.rawMaterialList[0].id) : '',
              quantity: '10',
              total_cost: '',
              supplier_id: refs.suppliers?.[0]?.id ? String(refs.suppliers[0].id) : '',
            });
            setBuyOpen(true);
          }}
        >
          <div className="sm-big-action-icon"><ShoppingBag size={26} /></div>
          <div>
            <strong>+ Buy Raw Material</strong>
            <span>Add ghee, sugar, flour to kitchen</span>
          </div>
        </button>

        <button
          type="button"
          className="sm-big-action make"
          onClick={() => {
            setMakeForm({
              mode: recipes.length > 0 ? 'recipe' : 'direct',
              recipe_id: recipes[0]?.id ? String(recipes[0].id) : '',
              product_id: refs.finishedGoodsList?.[0]?.id ? String(refs.finishedGoodsList[0].id) : '',
              quantity: recipes[0]?.standard_yield_qty ? String(recipes[0].standard_yield_qty) : '10',
            });
            setMakeOpen(true);
          }}
        >
          <div className="sm-big-action-icon"><ChefHat size={26} /></div>
          <div>
            <strong>+ Make Sweets</strong>
            <span>Cook items &amp; auto-deduct materials</span>
          </div>
        </button>

        <button
          type="button"
          className="sm-big-action send"
          onClick={() => {
            const avail = kitchenSweets.find((s) => s.remainingQty > 0) || kitchenSweets[0];
            setSendForm({
              product_id: avail ? String(avail.productId) : '',
              destination_branch_id: refs.branches?.[0]?.id ? String(refs.branches[0].id) : '',
              quantity: '5',
            });
            setSendOpen(true);
          }}
        >
          <div className="sm-big-action-icon"><Truck size={26} /></div>
          <div>
            <strong>+ Send to Shop</strong>
            <span>Move made sweets to any branch</span>
          </div>
        </button>
      </div>

      {/* Two Simple Stock Tables */}
      <div className="split-2">
        <div className="sm-card">
          <div className="sm-card-head">
            <h2><Package size={18} color="#2477D4" /> Raw Materials in Kitchen</h2>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="text-right">Bought</th>
                  <th className="text-right">Used</th>
                  <th className="text-right">Remaining</th>
                </tr>
              </thead>
              <tbody>
                {loading && !data ? (
                  <tr><td colSpan={4} className="empty-state">Loading…</td></tr>
                ) : rawMaterials.map((r) => (
                  <tr key={r.productId}>
                    <td><strong>{r.productName}</strong></td>
                    <td className="text-right">{qty(r.boughtQty)} {r.unit}</td>
                    <td className="text-right sm-num-orange">{qty(r.usedQty)} {r.unit}</td>
                    <td className="text-right sm-num-green">{qty(r.remainingQty)} {r.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="sm-card">
          <div className="sm-card-head">
            <h2><ChefHat size={18} color="#1E9E6E" /> Sweets Ready in Kitchen</h2>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="text-right">Made</th>
                  <th className="text-right">Sent</th>
                  <th className="text-right">Remaining</th>
                </tr>
              </thead>
              <tbody>
                {loading && !data ? (
                  <tr><td colSpan={4} className="empty-state">Loading…</td></tr>
                ) : kitchenSweets.map((s) => (
                  <tr key={s.productId}>
                    <td><strong>{s.productName}</strong><div className="user-cell-sub">{s.brandName}</div></td>
                    <td className="text-right">{qty(s.madeQty)} {s.unit}</td>
                    <td className="text-right sm-num-orange">{qty(s.sentQty)} {s.unit}</td>
                    <td className="text-right sm-num-green">{qty(s.remainingQty)} {s.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Modal 1: Buy Raw Material (1 Click Save) */}
      <Modal
        isOpen={buyOpen}
        onClose={() => setBuyOpen(false)}
        title="Buy Raw Material"
        size="sm"
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setBuyOpen(false)}>Cancel</button>
            <button type="submit" form="sm-buy-form" className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save to Kitchen'}
            </button>
          </>
        )}
      >
        <form id="sm-buy-form" className="form-stack" onSubmit={handleBuy}>
          <div className="field">
            <label className="field-label">Which Item? *</label>
            <select className="select" value={buyForm.product_id} onChange={(e) => setBuyForm((p) => ({ ...p, product_id: e.target.value }))} required>
              {(refs.rawMaterialList || []).map((r) => (
                <option key={r.id} value={r.id}>{r.product_name} ({r.unit})</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label">Quantity Bought *</label>
            <input type="number" min="0.01" step="0.01" className="input" value={buyForm.quantity} onChange={(e) => setBuyForm((p) => ({ ...p, quantity: e.target.value }))} required />
          </div>
          <div className="field">
            <label className="field-label">Total Cost (₹) — optional</label>
            <input type="number" min="0" step="0.01" className="input" placeholder="e.g. 5800" value={buyForm.total_cost} onChange={(e) => setBuyForm((p) => ({ ...p, total_cost: e.target.value }))} />
          </div>
          <div className="field">
            <label className="field-label">Bought From (optional)</label>
            <select className="select" value={buyForm.supplier_id} onChange={(e) => setBuyForm((p) => ({ ...p, supplier_id: e.target.value }))}>
              {(refs.suppliers || []).map((s) => (
                <option key={s.id} value={s.id}>{s.supplier_name}</option>
              ))}
            </select>
          </div>
        </form>
      </Modal>

      {/* Modal 2: Make Sweets (1 Click Save) */}
      <Modal
        isOpen={makeOpen}
        onClose={() => setMakeOpen(false)}
        title="Make Sweets in Kitchen"
        size="sm"
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setMakeOpen(false)}>Cancel</button>
            <button type="submit" form="sm-make-form" className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save Made Item'}
            </button>
          </>
        )}
      >
        <form id="sm-make-form" className="form-stack" onSubmit={handleMake}>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className={`btn btn-sm ${makeForm.mode === 'recipe' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setMakeForm((p) => ({ ...p, mode: 'recipe' }))}>
              From Recipe
            </button>
            <button type="button" className={`btn btn-sm ${makeForm.mode === 'direct' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setMakeForm((p) => ({ ...p, mode: 'direct' }))}>
              Any Sweet (Quick)
            </button>
          </div>

          {makeForm.mode === 'recipe' ? (
            <div className="field">
              <label className="field-label">Which Recipe? *</label>
              <select className="select" value={makeForm.recipe_id} onChange={(e) => setMakeForm((p) => ({ ...p, recipe_id: e.target.value }))} required>
                {recipes.map((r) => (
                  <option key={r.id} value={r.id}>{r.recipe_name}</option>
                ))}
              </select>
            </div>
          ) : (
            <div className="field">
              <label className="field-label">Which Sweet / Item? *</label>
              <select className="select" value={makeForm.product_id} onChange={(e) => setMakeForm((p) => ({ ...p, product_id: e.target.value }))} required>
                {(refs.finishedGoodsList || []).map((fg) => (
                  <option key={fg.id} value={fg.id}>{fg.product_name} ({fg.unit})</option>
                ))}
              </select>
            </div>
          )}

          <div className="field">
            <label className="field-label">How Much Made? *</label>
            <input type="number" min="0.01" step="0.01" className="input" value={makeForm.quantity} onChange={(e) => setMakeForm((p) => ({ ...p, quantity: e.target.value }))} required />
          </div>

          {makeForm.mode === 'recipe' && selectedRecipe && Number(makeForm.quantity) > 0 && (
            <div style={{ background: '#F4F9FF', border: '1px solid #DCE7F2', borderRadius: 10, padding: 12, fontSize: '0.84rem' }}>
              <strong style={{ display: 'block', marginBottom: 6 }}>Raw materials that will be used:</strong>
              {(selectedRecipe.ingredients || []).map((ing, i) => {
                const factor = Number(makeForm.quantity) / Number(selectedRecipe.standard_yield_qty || 1);
                return (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
                    <span>{ing.rawMaterialName}</span>
                    <strong>{qty(Number(ing.quantity) * factor)} {ing.unit}</strong>
                  </div>
                );
              })}
            </div>
          )}
        </form>
      </Modal>

      {/* Modal 3: Send to Shop (1 Click Send) */}
      <Modal
        isOpen={sendOpen}
        onClose={() => setSendOpen(false)}
        title="Send Sweets to Shop"
        size="sm"
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setSendOpen(false)}>Cancel</button>
            <button type="submit" form="sm-send-form" className="btn btn-primary" disabled={busy}>
              {busy ? 'Sending…' : 'Send Now'}
            </button>
          </>
        )}
      >
        <form id="sm-send-form" className="form-stack" onSubmit={handleSend}>
          <div className="field">
            <label className="field-label">Which Sweet? *</label>
            <select className="select" value={sendForm.product_id} onChange={(e) => setSendForm((p) => ({ ...p, product_id: e.target.value }))} required>
              {kitchenSweets.map((s) => (
                <option key={s.productId} value={s.productId}>
                  {s.productName} ({qty(s.remainingQty)} {s.unit} ready)
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label">Send to Which Shop? *</label>
            <select className="select" value={sendForm.destination_branch_id} onChange={(e) => setSendForm((p) => ({ ...p, destination_branch_id: e.target.value }))} required>
              {(refs.branches || []).map((b) => (
                <option key={b.id} value={b.id}>{b.branch_name}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label">
              Quantity to Send * {selectedSweetToSend ? `(Max: ${qty(selectedSweetToSend.remainingQty)} ${selectedSweetToSend.unit})` : ''}
            </label>
            <input type="number" min="0.01" step="0.01" className="input" value={sendForm.quantity} onChange={(e) => setSendForm((p) => ({ ...p, quantity: e.target.value }))} required />
          </div>
        </form>
      </Modal>

      <ToastContainer toasts={toasts} />
    </AppLayout>
  );
}
