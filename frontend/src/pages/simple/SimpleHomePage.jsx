import { Fragment, useCallback, useEffect, useState } from 'react';
import {
  IndianRupee, Banknote, Smartphone, Receipt, Store, ChefHat, ChevronDown, ChevronRight, RefreshCw, Clock,
} from 'lucide-react';
import AppLayout from '../../components/AppLayout';
import ToastContainer from '../../components/Toast';
import { simpleService } from '../../services/simpleService';
import '../../styles/simple.css';

const PERIODS = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['week', 'Last 7 Days'],
  ['all', 'All Time'],
];

function money(n) {
  return `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function qty(n) {
  return Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export default function SimpleHomePage() {
  const [period, setPeriod] = useState('today');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState({});
  const [toasts, setToasts] = useState([]);

  const pushToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((p) => [...p, { id, message, type }]);
    setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 3500);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await simpleService.getOverview(period);
      setData(res.data);
    } catch (err) {
      pushToast(err.message || 'Could not load dashboard.', 'error');
    } finally {
      setLoading(false);
    }
  }, [period, pushToast]);

  useEffect(() => { load(); }, [load]);

  const s = data?.summary || {};
  const shops = data?.shops || [];
  const rawMaterials = data?.rawMaterials || [];
  const activity = data?.recentActivity || [];

  return (
    <AppLayout title="Home">
      <div className="sm-hero">
        <div>
          <h1>Welcome to Rasapoorna Foods</h1>
          <p>Simple daily view: what arrived, what sold, what is remaining, and money collected.</p>
        </div>
        <div className="sm-period-bar">
          {PERIODS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`sm-pill ${period === key ? 'active' : ''}`}
              onClick={() => setPeriod(key)}
            >
              {label}
            </button>
          ))}
          <button type="button" className="sm-pill" onClick={load} title="Refresh">
            <RefreshCw size={14} style={{ verticalAlign: 'middle' }} />
          </button>
        </div>
      </div>

      {/* 4 Big Money Cards */}
      <div className="sm-kpi-grid">
        <div className="sm-kpi">
          <div className="sm-kpi-icon" style={{ background: '#EAF5FF', color: '#1756A9' }}><IndianRupee size={24} /></div>
          <div>
            <div className="sm-kpi-label">Total Money Collected</div>
            <div className="sm-kpi-value">{money(s.totalMoney)}</div>
          </div>
        </div>
        <div className="sm-kpi">
          <div className="sm-kpi-icon" style={{ background: '#E9F8F2', color: '#167652' }}><Banknote size={24} /></div>
          <div>
            <div className="sm-kpi-label">Cash</div>
            <div className="sm-kpi-value">{money(s.cashTotal)}</div>
          </div>
        </div>
        <div className="sm-kpi">
          <div className="sm-kpi-icon" style={{ background: '#F3EEFF', color: '#6D28D9' }}><Smartphone size={24} /></div>
          <div>
            <div className="sm-kpi-label">UPI / Online</div>
            <div className="sm-kpi-value">{money(s.upiTotal)}</div>
          </div>
        </div>
        <div className="sm-kpi">
          <div className="sm-kpi-icon" style={{ background: '#FFF5E6', color: '#B56506' }}><Receipt size={24} /></div>
          <div>
            <div className="sm-kpi-label">Total Bills</div>
            <div className="sm-kpi-value">{s.billCount || 0}</div>
          </div>
        </div>
      </div>

      {/* Shop & Counter Report — Arrived | Sold | Remaining | Cash | UPI | Total */}
      <div className="sm-card">
        <div className="sm-card-head">
          <h2><Store size={19} color="#2477D4" /> All Shops &amp; Counters</h2>
          <span style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>Click any row to see item-by-item stock</span>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Shop &amp; Counter</th>
                <th className="text-right">Stock Arrived</th>
                <th className="text-right">Sold</th>
                <th className="text-right">Remaining</th>
                <th className="text-right">Cash</th>
                <th className="text-right">UPI</th>
                <th className="text-right">Total Money</th>
              </tr>
            </thead>
            <tbody>
              {loading && !data ? (
                <tr><td colSpan={7} className="empty-state">Loading…</td></tr>
              ) : shops.length === 0 ? (
                <tr><td colSpan={7} className="empty-state">No shops found.</td></tr>
              ) : shops.map((sh) => {
                const isOpen = Boolean(expanded[sh.counterId]);
                return (
                  <Fragment key={sh.counterId}>
                    <tr
                      className="sm-shop-row"
                      onClick={() => setExpanded((p) => ({ ...p, [sh.counterId]: !p[sh.counterId] }))}
                    >
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {isOpen ? <ChevronDown size={16} color="#2477D4" /> : <ChevronRight size={16} color="#8797A9" />}
                          <div>
                            <strong>{sh.branchName}</strong>
                            <div className="user-cell-sub">{sh.counterName} · {sh.brandName}</div>
                          </div>
                        </div>
                      </td>
                      <td className="text-right sm-num-big">{qty(sh.arrivedQty)}</td>
                      <td className="text-right sm-num-orange">{qty(sh.soldQty)}</td>
                      <td className="text-right sm-num-green">{qty(sh.remainingQty)}</td>
                      <td className="text-right money">{money(sh.cashTotal)}</td>
                      <td className="text-right money">{money(sh.upiTotal)}</td>
                      <td className="text-right sm-num-blue">{money(sh.totalMoney)}</td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={7} style={{ padding: 0 }}>
                          <div className="sm-sub-table">
                            <table className="data-table" style={{ background: '#FFFFFF' }}>
                              <thead>
                                <tr>
                                  <th>Item Name</th>
                                  <th className="text-right">Arrived</th>
                                  <th className="text-right">Sold</th>
                                  <th className="text-right">Remaining</th>
                                </tr>
                              </thead>
                              <tbody>
                                {sh.items.length === 0 ? (
                                  <tr><td colSpan={4} className="empty-state">No items in this shop yet.</td></tr>
                                ) : sh.items.map((it) => (
                                  <tr key={it.productId}>
                                    <td><strong>{it.productName}</strong></td>
                                    <td className="text-right">{qty(it.arrivedQty)} {it.unit}</td>
                                    <td className="text-right sm-num-orange">{qty(it.soldQty)} {it.unit}</td>
                                    <td className="text-right sm-num-green">{qty(it.remainingQty)} {it.unit}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bottom 2 Columns: Kitchen Raw Materials + Recent Updates */}
      <div className="split-2">
        <div className="sm-card">
          <div className="sm-card-head">
            <h2><ChefHat size={19} color="#1E9E6E" /> Kitchen Raw Materials</h2>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Material</th>
                  <th className="text-right">Bought</th>
                  <th className="text-right">Used</th>
                  <th className="text-right">Remaining</th>
                </tr>
              </thead>
              <tbody>
                {rawMaterials.length === 0 ? (
                  <tr><td colSpan={4} className="empty-state">No raw materials yet.</td></tr>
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
            <h2><Clock size={19} color="#2477D4" /> Recent Activity</h2>
          </div>
          {activity.length === 0 ? (
            <div className="empty-state" style={{ padding: 28 }}>No activity yet.</div>
          ) : activity.map((a) => (
            <div key={a.id} className="sm-activity-item">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className={`sm-dot ${a.kind}`} />
                <span>{a.text}</span>
              </div>
              <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                {new Date(a.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>
          ))}
        </div>
      </div>

      <ToastContainer toasts={toasts} />
    </AppLayout>
  );
}
