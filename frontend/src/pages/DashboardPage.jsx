import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ShoppingCart,
  FileText,
  Wallet,
  Smartphone,
  CreditCard,
  TrendingUp,
  TrendingDown,
  ArrowRight,
  Store,
  Calendar,
  AlertTriangle,
  Package,
  Truck,
  ChefHat,
  UtensilsCrossed,
  BarChart3,
  Users,
  Plus,
  Zap,
  RefreshCw,
} from 'lucide-react';
import AppLayout from '../components/AppLayout';
import PosTerminalIllustration from '../components/PosTerminalIllustration';
import {
  AreaLineChart,
  DoughnutChart,
  HorizontalBarChart,
  MiniSparkline,
  PAYMENT_COLORS,
} from '../components/AnalyticsCharts';
import { useAuth } from '../context/AuthContext';
import { analyticsService } from '../services/analyticsService';
import { inventoryService } from '../services/inventoryService';
import { formatDateTime, formatMoney } from '../utils/validation';
import '../styles/dashboard-bi.css';

const PERIODS = [
  ['today', 'Today'],
  ['week', 'This Week'],
  ['month', 'This Month'],
  ['last30', 'Last 30d'],
  ['custom', 'Custom'],
];

const PAYMENT_LABELS = {
  CASH: 'Cash',
  UPI: 'UPI',
  CARD: 'Card',
  BANK_TRANSFER: 'Bank',
  CREDIT: 'Credit',
  OTHER: 'Other',
};

export default function DashboardPage() {
  const { user, hasPermission } = useAuth();
  const navigate = useNavigate();

  const canAllBranches = hasPermission('branch:access_all') || user?.role === 'SUPER_ADMIN';
  const canViewCatering = hasPermission('catering:view');
  const canViewInventory = hasPermission('inventory:view');
  const canViewGst = hasPermission('gst:view');
  const canViewUsers = hasPermission('users:view');

  const [period, setPeriod] = useState('month');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [branchId, setBranchId] = useState('');
  const [branches, setBranches] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!canAllBranches) return;
    inventoryService.getLocations()
      .then((res) => {
        setBranches((res.data?.locations || []).filter((l) => l.branchType === 'SALES'));
      })
      .catch(() => {});
  }, [canAllBranches]);

  const loadAnalytics = useCallback(async () => {
    if (period === 'custom' && (!customFrom || !customTo)) return;
    setLoading(true);
    setError('');
    try {
      const res = await analyticsService.getDashboard({
        period,
        from_date: period === 'custom' ? customFrom : undefined,
        to_date: period === 'custom' ? customTo : undefined,
        branch_id: branchId || undefined,
      });
      setData(res.data);
    } catch (err) {
      setError(err.message || 'Could not load dashboard analytics.');
    } finally {
      setLoading(false);
    }
  }, [period, customFrom, customTo, branchId]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const k = data?.kpis || {};
  const series = data?.salesSeries || [];
  const alerts = data?.alerts || {};
  const recentTx = data?.recentTransactions || [];

  const donutSegments = (data?.paymentDistribution || []).map((p) => ({
    label: PAYMENT_LABELS[p.mode] || p.mode,
    mode: p.mode,
    value: p.amount,
    percent: p.percent,
    color: PAYMENT_COLORS[p.mode] || '#8797A9',
  }));

  const deltaBadge = (pct) => {
    if (pct === null || pct === undefined) {
      return <span className="bi-delta flat">Current period</span>;
    }
    const isUp = pct >= 0;
    return (
      <span className={`bi-delta ${isUp ? 'up' : 'down'}`}>
        {isUp ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
        {isUp ? `+${pct}%` : `${pct}%`}
      </span>
    );
  };

  const todayLabel = new Date().toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });

  const quickActions = [
    { show: true, to: '/pos', icon: ShoppingCart, label: 'New POS Bill' },
    { show: canViewCatering, to: '/catering', icon: UtensilsCrossed, label: 'Catering Order' },
    { show: canViewInventory, to: '/inventory', icon: Package, label: 'Manage Inventory' },
    { show: canViewGst, to: '/gst-reports', icon: BarChart3, label: 'GST & Reports' },
    { show: hasPermission('transfers:view'), to: '/transfers', icon: Truck, label: 'Stock Transfers' },
    { show: canViewUsers, to: '/users', icon: Users, label: 'Manage Users' },
  ].filter((q) => q.show);

  const pmPillClass = (modes = '') => {
    const m = String(modes).toUpperCase();
    if (m.includes('UPI')) return 'upi';
    if (m.includes('CASH')) return 'cash';
    if (m.includes('CARD')) return 'card';
    if (m.includes('CREDIT')) return 'credit';
    return '';
  };

  return (
    <AppLayout title="Dashboard">
      <div className="form-stack">
        {/* Welcome Hero Banner */}
        <section className="bi-hero-banner">
          <div className="bi-hero-copy">
            <h1>Welcome back, {user?.fullName}!</h1>
            <p>Manage your business smarter with RasaPOS Cloud — live analytics backed by PostgreSQL.</p>
            <div className="bi-hero-meta">
              <span className="bi-hero-chip"><Store size={13} /> {user?.branchName || 'All Branches'}</span>
              <span className="bi-hero-chip"><Calendar size={13} /> {todayLabel}</span>
              {data?.financialYear && <span className="bi-hero-chip">FY {data.financialYear}</span>}
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <Link to="/pos" className="btn btn-primary btn-sm">
                <Plus size={15} /> Start New Bill <ArrowRight size={14} />
              </Link>
              {canViewGst && (
                <Link to="/gst-reports" className="btn btn-secondary btn-sm">
                  Explore Reports <ArrowRight size={14} />
                </Link>
              )}
              <button type="button" className="btn btn-ghost btn-sm" onClick={loadAnalytics} title="Refresh live data">
                <RefreshCw size={14} /> Refresh
              </button>
            </div>
          </div>

          <div className="bi-hero-visual" aria-hidden="true">
            <div className="bi-hero-mini-device">
              <PosTerminalIllustration />
            </div>
            <div className="bi-hero-script">
              Smart Billing.<br />Smarter Business.
            </div>
          </div>
        </section>

        {/* Live Business Alerts (only shown when real alerts exist) */}
        {(alerts.lowStockCount > 0 || alerts.expiredBatches > 0 || alerts.expiring7d > 0 || alerts.inTransitTransfers > 0 || alerts.pendingProduction > 0) && (
          <div className="bi-alerts-strip">
            {alerts.lowStockCount > 0 && (
              <Link to="/inventory" className="bi-alert-chip warn"><AlertTriangle size={14} /> {alerts.lowStockCount} Low Stock Item(s)</Link>
            )}
            {alerts.expiredBatches > 0 && (
              <Link to="/inventory" className="bi-alert-chip danger"><AlertTriangle size={14} /> {alerts.expiredBatches} Expired Batch(es)</Link>
            )}
            {alerts.expiring7d > 0 && (
              <Link to="/inventory" className="bi-alert-chip warn"><Package size={14} /> {alerts.expiring7d} Expiring in 7d</Link>
            )}
            {alerts.inTransitTransfers > 0 && (
              <Link to="/transfers" className="bi-alert-chip info"><Truck size={14} /> {alerts.inTransitTransfers} Transfer(s) In Transit</Link>
            )}
            {alerts.pendingProduction > 0 && (
              <Link to="/production" className="bi-alert-chip info"><ChefHat size={14} /> {alerts.pendingProduction} Production Order(s) Pending</Link>
            )}
          </div>
        )}

        {error && <div className="alert alert-error">{error}</div>}

        {loading && !data ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 56 }}>
            <div className="spinner spinner-dark spinner-lg" />
          </div>
        ) : (
          <>
            {/* 5-Column KPI Strip with Real Sparklines */}
            <div className="bi-kpi-grid">
              <div className="bi-kpi-card">
                <div className="bi-kpi-top">
                  <div className="bi-kpi-icon blue"><ShoppingCart size={19} /></div>
                  <div style={{ minWidth: 0 }}>
                    <div className="bi-kpi-label">Sales ({PERIODS.find(([p]) => p === period)?.[1]})</div>
                    <div className="bi-kpi-value">{formatMoney(k.totalSales)}</div>
                  </div>
                </div>
                <div className="bi-kpi-bottom">
                  {deltaBadge(k.salesDeltaPct)}
                  <MiniSparkline id="sales" values={series.map((s) => s.sales)} color="#2477D4" />
                </div>
              </div>

              <div className="bi-kpi-card">
                <div className="bi-kpi-top">
                  <div className="bi-kpi-icon purple"><FileText size={19} /></div>
                  <div style={{ minWidth: 0 }}>
                    <div className="bi-kpi-label">Total Invoices</div>
                    <div className="bi-kpi-value">{k.invoiceCount ?? 0}</div>
                  </div>
                </div>
                <div className="bi-kpi-bottom">
                  {deltaBadge(k.invoiceDeltaPct)}
                  <MiniSparkline id="inv" values={series.map((s) => s.invoiceCount)} color="#8970D6" />
                </div>
              </div>

              <div className="bi-kpi-card">
                <div className="bi-kpi-top">
                  <div className="bi-kpi-icon green"><Wallet size={19} /></div>
                  <div style={{ minWidth: 0 }}>
                    <div className="bi-kpi-label">Cash Collection</div>
                    <div className="bi-kpi-value">{formatMoney(k.cashCollection)}</div>
                  </div>
                </div>
                <div className="bi-kpi-bottom">
                  <span className="bi-delta flat">Net of change</span>
                  <MiniSparkline id="cash" values={series.map((s) => s.cash)} color="#39A879" />
                </div>
              </div>

              <div className="bi-kpi-card">
                <div className="bi-kpi-top">
                  <div className="bi-kpi-icon amber"><Smartphone size={19} /></div>
                  <div style={{ minWidth: 0 }}>
                    <div className="bi-kpi-label">UPI Collection</div>
                    <div className="bi-kpi-value">{formatMoney(k.upiCollection)}</div>
                  </div>
                </div>
                <div className="bi-kpi-bottom">
                  <span className="bi-delta flat">Digital intake</span>
                  <MiniSparkline id="upi" values={series.map((s) => s.upi)} color="#E9AE49" />
                </div>
              </div>

              <div className="bi-kpi-card">
                <div className="bi-kpi-top">
                  <div className="bi-kpi-icon teal"><CreditCard size={19} /></div>
                  <div style={{ minWidth: 0 }}>
                    <div className="bi-kpi-label">Credit / AR Due</div>
                    <div className="bi-kpi-value">{formatMoney(k.outstandingReceivables)}</div>
                  </div>
                </div>
                <div className="bi-kpi-bottom">
                  <span className="bi-delta flat">Inv. credit: {formatMoney(k.creditSales)}</span>
                  <MiniSparkline id="cred" values={series.map((s) => s.credit)} color="#28A7A1" />
                </div>
              </div>
            </div>

            {/* Sales Overview Area Chart + Payment Summary Doughnut */}
            <div className="bi-main-grid">
              <div className="card">
                <div className="card-header">
                  <strong><BarChart3 size={16} color="var(--brand-primary)" /> Sales Overview</strong>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    {canAllBranches && branches.length > 0 && (
                      <select
                        className="select"
                        style={{ minHeight: 32, padding: '4px 10px', width: 150, fontSize: '0.78rem' }}
                        value={branchId}
                        onChange={(e) => setBranchId(e.target.value)}
                      >
                        <option value="">All Branches</option>
                        {branches.map((b) => <option key={b.id} value={b.id}>{b.branchName}</option>)}
                      </select>
                    )}
                    <div className="bi-period-pills">
                      {PERIODS.map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          className={`bi-period-btn ${period === key ? 'active' : ''}`}
                          onClick={() => setPeriod(key)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="card-body">
                  {period === 'custom' && (
                    <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                      <input type="date" className="input" style={{ width: 155, minHeight: 34 }} value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
                      <input type="date" className="input" style={{ width: 155, minHeight: 34 }} value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
                    </div>
                  )}
                  <AreaLineChart
                    data={series}
                    xKey="label"
                    yKey="sales"
                    emptyText="No completed sales recorded for the selected period & branch."
                  />
                </div>
              </div>

              <div className="card">
                <div className="card-header">
                  <strong><Wallet size={16} color="var(--brand-primary)" /> Payment Summary</strong>
                  {canViewGst && <Link to="/gst-reports" className="link-btn">Details →</Link>}
                </div>
                <div className="card-body">
                  <DoughnutChart
                    segments={donutSegments}
                    totalLabel="Total"
                    onSegmentClick={canViewGst ? () => navigate('/gst-reports') : undefined}
                  />
                </div>
              </div>
            </div>

            {/* Branch Performance + Quick Actions */}
            <div className="bi-bottom-grid">
              <div className="card">
                <div className="card-header">
                  <strong><Store size={16} color="var(--brand-primary)" /> Branch Performance</strong>
                  <span className="badge badge-brand">Live DB</span>
                </div>
                <div className="card-body">
                  <HorizontalBarChart
                    rows={data?.branchPerformance || []}
                    labelKey="branchName"
                    valueKey="sales"
                    emptyText="No branch sales recorded in this period."
                  />
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10, marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border-subtle)', fontSize: '0.8rem' }}>
                    <div><div className="user-cell-sub">Purchases (Period)</div><strong className="money">{formatMoney(k.totalPurchases)}</strong></div>
                    <div><div className="user-cell-sub">Inventory Value</div><strong className="money">{formatMoney(k.inventoryValue)}</strong></div>
                    <div><div className="user-cell-sub">Active Catering</div><strong>{k.activeCateringOrders ?? 0} ({formatMoney(k.cateringAdvances)})</strong></div>
                  </div>
                </div>
              </div>

              <div className="card">
                <div className="card-header">
                  <strong><Zap size={16} color="var(--brand-primary)" /> Quick Actions</strong>
                </div>
                <div className="card-body">
                  <div className="bi-qa-grid">
                    {quickActions.map((qa) => {
                      const Icon = qa.icon;
                      return (
                        <Link key={qa.to} to={qa.to} className="bi-qa-tile">
                          <Icon size={22} />
                          <span>{qa.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Recent Transactions Table */}
            <div className="card">
              <div className="card-header">
                <strong><FileText size={16} color="var(--brand-primary)" /> Recent Transactions</strong>
                <Link to="/pos" className="link-btn">View All →</Link>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Invoice No.</th>
                      <th>Customer</th>
                      <th>Branch</th>
                      <th>Date &amp; Time</th>
                      <th>Payment Mode</th>
                      <th className="text-right">Amount</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentTx.length === 0 ? (
                      <tr><td colSpan={7} className="empty-state">No invoices recorded yet.</td></tr>
                    ) : recentTx.map((tx) => (
                      <tr key={tx.id}>
                        <td><strong>{tx.invoiceNumber}</strong></td>
                        <td>{tx.customerName}</td>
                        <td>{tx.branchName}</td>
                        <td>{formatDateTime(tx.billedAt)}</td>
                        <td><span className={`pm-pill ${pmPillClass(tx.paymentModes)}`}>{tx.paymentModes}</span></td>
                        <td className="text-right money"><strong>{formatMoney(tx.amount)}</strong></td>
                        <td>
                          <span className={`badge ${tx.status === 'CANCELLED' ? 'badge-danger' : tx.paymentStatus === 'PAID' ? 'badge-success' : 'badge-warning'}`}>
                            {tx.status === 'CANCELLED' ? 'Cancelled' : tx.paymentStatus}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </AppLayout>
  );
}
