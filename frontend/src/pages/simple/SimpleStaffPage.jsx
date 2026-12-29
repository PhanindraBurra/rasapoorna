import { useCallback, useEffect, useState } from 'react';
import { Store, Plus, KeyRound, Package } from 'lucide-react';
import AppLayout from '../../components/AppLayout';
import Modal from '../../components/Modal';
import ToastContainer from '../../components/Toast';
import { simpleService } from '../../services/simpleService';
import { userService } from '../../services/userService';
import '../../styles/simple.css';

function money(n) {
  return `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export default function SimpleStaffPage() {
  const [users, setUsers] = useState([]);
  const [refs, setRefs] = useState({});
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [toasts, setToasts] = useState([]);

  const [pinUser, setPinUser] = useState(null);
  const [newPin, setNewPin] = useState('');

  const [addItemOpen, setAddItemOpen] = useState(false);
  const [itemForm, setItemForm] = useState({ product_name: '', item_type: 'FINISHED_GOOD', brand_id: '', unit: 'KG', price: '' });

  const pushToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((p) => [...p, { id, message, type }]);
    setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 3500);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ovRes, uRes] = await Promise.all([
        simpleService.getOverview('today'),
        userService.list({}).catch(() => ({ data: { users: [] } })),
      ]);
      const r = ovRes.data?.refs || {};
      setRefs(r);
      setItems([...(r.finishedGoodsList || []), ...(r.rawMaterialList || [])]);
      setUsers(uRes.data?.users || []);
    } catch (err) {
      pushToast(err.message || 'Could not load shops & staff.', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => { load(); }, [load]);

  const handleSavePin = async (e) => {
    e.preventDefault();
    if (!/^\d{4,6}$/.test(newPin)) {
      pushToast('Enter a 4 to 6 digit PIN.', 'error');
      return;
    }
    try {
      await userService.resetPin(pinUser.id, newPin);
      pushToast(`PIN updated for ${pinUser.username}!`);
      setPinUser(null);
      setNewPin('');
    } catch (err) {
      pushToast(err.message || 'Could not update PIN.', 'error');
    }
  };

  const handleAddItem = async (e) => {
    e.preventDefault();
    try {
      const res = await simpleService.quickAddItem({
        product_name: itemForm.product_name,
        item_type: itemForm.item_type,
        brand_id: itemForm.brand_id ? Number(itemForm.brand_id) : undefined,
        unit: itemForm.unit,
        price: Number(itemForm.price) || 0,
      });
      pushToast(res.message || 'Item added!');
      setAddItemOpen(false);
      setItemForm({ product_name: '', item_type: 'FINISHED_GOOD', brand_id: '', unit: 'KG', price: '' });
      load();
    } catch (err) {
      pushToast(err.message || 'Could not add item.', 'error');
    }
  };

  return (
    <AppLayout title="Shops & Staff">
      <div className="sm-hero">
        <div>
          <h1>Shops &amp; Staff</h1>
          <p>Manage your 6 counter PINs and add simple items &amp; prices.</p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          style={{ background: '#FFFFFF', color: '#1756A9', fontWeight: 700 }}
          onClick={() => {
            setItemForm({
              product_name: '',
              item_type: 'FINISHED_GOOD',
              brand_id: refs.brands?.[0]?.id ? String(refs.brands[0].id) : '',
              unit: 'KG',
              price: '',
            });
            setAddItemOpen(true);
          }}
        >
          <Plus size={18} /> Add Item / Sweet
        </button>
      </div>

      {/* 6 Counter Logins */}
      <div className="sm-card">
        <div className="sm-card-head">
          <h2><Store size={19} color="#2477D4" /> Shop Counter Logins</h2>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Username</th>
                <th>Shop &amp; Counter</th>
                <th>Role</th>
                <th className="text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5} className="empty-state">Loading…</td></tr>
              ) : users.map((u) => (
                <tr key={u.id}>
                  <td><strong>{u.fullName}</strong></td>
                  <td><code>{u.username}</code></td>
                  <td>{u.branchName || 'All Shops'}{u.posCounterName ? ` · ${u.posCounterName}` : ''}</td>
                  <td><span className="badge badge-brand">{u.roleDisplayName || u.role}</span></td>
                  <td className="text-right">
                    {u.role !== 'SUPER_ADMIN' && (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setPinUser(u); setNewPin(''); }}>
                        <KeyRound size={14} /> Change PIN
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Simple Items & Prices List */}
      <div className="sm-card">
        <div className="sm-card-head">
          <h2><Package size={19} color="#1E9E6E" /> Items &amp; Prices</h2>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Item Name</th>
                <th>Type</th>
                <th>Brand</th>
                <th>Unit</th>
                <th className="text-right">Price</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.id}>
                  <td><strong>{it.product_name}</strong></td>
                  <td>
                    <span className={`badge ${it.item_type === 'RAW_MATERIAL' ? 'badge-warning' : 'badge-success'}`}>
                      {it.item_type === 'RAW_MATERIAL' ? 'Raw Material' : 'Sweet / Food'}
                    </span>
                  </td>
                  <td>{it.brand_name || 'Kitchen'}</td>
                  <td>{it.unit}</td>
                  <td className="text-right money">
                    <strong>{money(it.item_type === 'RAW_MATERIAL' ? it.cost_price : (it.selling_price || it.mrp))}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Change PIN Modal */}
      <Modal
        isOpen={Boolean(pinUser)}
        onClose={() => setPinUser(null)}
        title={`Change PIN — ${pinUser?.username || ''}`}
        size="sm"
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setPinUser(null)}>Cancel</button>
            <button type="submit" form="sm-pin-form" className="btn btn-primary">Save PIN</button>
          </>
        )}
      >
        <form id="sm-pin-form" className="form-stack" onSubmit={handleSavePin}>
          <div className="field">
            <label className="field-label">New 4-Digit PIN *</label>
            <input type="text" inputMode="numeric" maxLength={6} className="input" placeholder="e.g. 1234" value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))} required />
          </div>
        </form>
      </Modal>

      {/* Quick Add Item Modal */}
      <Modal
        isOpen={addItemOpen}
        onClose={() => setAddItemOpen(false)}
        title="Add New Item / Sweet"
        size="sm"
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setAddItemOpen(false)}>Cancel</button>
            <button type="submit" form="sm-item-form" className="btn btn-primary">Save Item</button>
          </>
        )}
      >
        <form id="sm-item-form" className="form-stack" onSubmit={handleAddItem}>
          <div className="field">
            <label className="field-label">Item Name *</label>
            <input className="input" placeholder="e.g. Sunnundalu" value={itemForm.product_name} onChange={(e) => setItemForm((p) => ({ ...p, product_name: e.target.value }))} required />
          </div>
          <div className="form-grid-2">
            <div className="field">
              <label className="field-label">Type *</label>
              <select className="select" value={itemForm.item_type} onChange={(e) => setItemForm((p) => ({ ...p, item_type: e.target.value }))}>
                <option value="FINISHED_GOOD">Sweet / Food</option>
                <option value="RAW_MATERIAL">Raw Material</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">Unit *</label>
              <select className="select" value={itemForm.unit} onChange={(e) => setItemForm((p) => ({ ...p, unit: e.target.value }))}>
                {['KG', 'BOX', 'PKT', 'PCS', 'LTR', 'GRAM'].map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
          </div>
          {itemForm.item_type === 'FINISHED_GOOD' && (
            <div className="field">
              <label className="field-label">Brand</label>
              <select className="select" value={itemForm.brand_id} onChange={(e) => setItemForm((p) => ({ ...p, brand_id: e.target.value }))}>
                {(refs.brands || []).map((b) => <option key={b.id} value={b.id}>{b.brand_name}</option>)}
              </select>
            </div>
          )}
          <div className="field">
            <label className="field-label">Price (₹) *</label>
            <input type="number" min="0" step="0.01" className="input" placeholder="e.g. 320" value={itemForm.price} onChange={(e) => setItemForm((p) => ({ ...p, price: e.target.value }))} required />
          </div>
        </form>
      </Modal>

      <ToastContainer toasts={toasts} />
    </AppLayout>
  );
}
