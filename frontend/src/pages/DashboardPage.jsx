import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  Store,
  MonitorSmartphone,
  ShieldCheck,
  Clock,
  Receipt,
  UtensilsCrossed,
  BookOpen,
  Package,
  ChefHat,
  Barcode,
  Truck,
  FileSpreadsheet,
  Wallet,
  TrendingUp,
  ArrowRight,
  Calendar,
} from 'lucide-react';
import AppLayout from '../components/AppLayout';
import { useAuth } from '../context/AuthContext';
import { metaService } from '../services/metaService';
import { accountingService } from '../services/accountingService';
import { inventoryService } from '../services/inventoryService';
import { formatDateTime, formatMoney } from '../utils/validation';

export default function DashboardPage() {
  const { user, hasPermission } = useAuth();
  const isAdmin = hasPermission('dashboard:view_overall');
  const canViewAccounting = hasPermission('accounting:view');
  const canViewInventory = hasPermission('inventory:view');
  const canViewCatering = hasPermission('catering:view');
  const canViewProduction = hasPermission('production:view');
  const canViewBarcodes = hasPermission('barcodes:view');
  const canViewTransfers = hasPermission('transfers:view');
  const canViewGst = hasPermission('gst:view');

  const [summary, setSummary] = useState(null);
  const [accDash, setAccDash] = useState(null);
  const [invDash, setInvDash] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const tasks = [
      metaService.getDashboardSummary().catch(() => null),
      canViewAccounting ? accountingService.getDashboard().catch(() => null) : Promise.resolve(null),
      canViewInventory ? inventoryService.getDashboard().catch(() => null) : Promise.resolve(null),
    ];

    Promise.all(tasks)
      .then(([sumRes, accRes, invRes]) => {
        if (!active) return;
        setSummary(sumRes?.data || null);
        setAccDash(accRes?.data || null);
        setInvDash(invRes?.data || null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [canViewAccounting, canViewInventory]);

  const todayLabel = new Date().toLocaleDateString('en-IN', {
    weekday: 'short', day: '2-digit', month: 'short', year: 'numeric',
  });

  if (!isAdmin) {
    return (
      <AppLayout title="Counter Dashboard">
        <div className="page-header">
          <div>
            <h1>Welcome, {user?.fullName}</h1>
            <p>
              Assigned to <strong>{user?.branchName || 'Branch'}</strong>
              {user?.posCounterName ? ` · ${user.posCounterName}` : ''} · {todayLabel}
            </p>
          </div>
          <Link to="/pos" className="btn btn-primary">
            <Receipt size={16} /> Open POS Counter <ArrowRight size={15} />
          </Link>
        </div>

        <div className="stats-grid">
          <div className="stat-card">
            <div>
              <div className="stat-label">Assigned Branch</div>
              <div className="stat-value" style={{ fontSize: '1.25rem' }}>{user?.branchName || '—'}</div>
            </div>
            <div className="stat-icon"><Store size={22} /></div>
          </div>
          <div className="stat-card">
            <div>
              <div className="stat-label">POS Counter</div>
              <div className="stat-value" style={{ fontSize: '1.25rem' }}>{user?.posCounterName || '—'}</div>
            </div>
            <div className="stat-icon"><MonitorSmartphone size={22} /></div>
          </div>
          <div className="stat-card">
            <div>
              <div className="stat-label">Role</div>
              <div className="stat-value" style={{ fontSize: '1.25rem' }}>{user?.roleDisplayName || user?.role}</div>
            </div>
            <div className="stat-icon stat-icon-success"><ShieldCheck size={22} /></div>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><strong>Quick Actions</strong></div>
          <div className="card-body">
            <div className="module-grid">
              <Link to="/pos" className="module-tile">
                <strong><Receipt size={16} color="var(--brand-primary)" /> POS Billing Counter</strong>
                <span>Open day session, scan barcodes, bill, hold/resume &amp; print 80mm/A4 receipts.</span>
              </Link>
              <Link to="/pos" className="module-tile">
                <strong><Clock size={16} color="var(--brand-primary)" /> Bills &amp; Returns</strong>
                <span>Search completed bills, reprints, and process returns for {user?.branchName}.</span>
              </Link>
              <Link to="/pos" className="module-tile">
                <strong><Wallet size={16} color="var(--brand-primary)" /> Day-Close Denomination</strong>
                <span>Count Indian currency notes and close shift sessions accurately.</span>
              </Link>
            </div>
          </div>
        </div>
      </AppLayout>
    );
  }

  const metrics = summary?.metrics || {};
  const recentActivity = summary?.recentActivity || [];
  const branchSales = accDash?.branchSummary || [];
  const maxBranchSale = Math.max(1, ...branchSales.map((b) => Number(b.salesTotal || 0)));

  const platformModules = [
    { show: hasPermission('users:view'), to: '/users', icon: Users, title: 'Users & Access', desc: 'RBAC, PIN & password auth, branch scoping & audit logs.' },
    { show: true, to: '/pos', icon: Receipt, title: 'POS Billing', desc: 'TR/ST/SN FY series, split pay, denomination close, 80mm/A4.' },
    { show: canViewCatering, to: '/catering', icon: UtensilsCrossed, title: 'Catering Orders', desc: 'Enquiries, quotes, bookings, advance receipts & SAC 996334.' },
    { show: canViewAccounting, to: '/accounting', icon: BookOpen, title: 'Accounting', desc: 'Ledgers, journals, expenses, Contra vouchers & AR/AP.' },
    { show: canViewInventory, to: '/inventory', icon: Package, title: 'Inventory & Purchases', desc: 'Raw materials, suppliers, GST ITC purchases, expiry & wastage.' },
    { show: canViewProduction, to: '/production', icon: ChefHat, title: 'Production Kitchen', desc: 'Recipes/BOM, unit conversion, FEFO batches & costing.' },
    { show: canViewBarcodes, to: '/barcodes', icon: Barcode, title: 'Barcode Labels', desc: 'Code-128 batch barcodes, A4 24/page & 50×25mm thermal.' },
    { show: canViewTransfers, to: '/transfers', icon: Truck, title: 'Stock Transfers', desc: 'CK → In Transit → Branch receipt, challans & trip log.' },
    { show: canViewGst, to: '/gst-reports', icon: FileSpreadsheet, title: 'GST & Reports', desc: 'GSTR-1/3B, HSN/SAC, Doc Register, Day/Cash Book & Ledger.' },
  ].filter((m) => m.show);

  return (
    <AppLayout title="Business Overview">
      <div className="page-header">
        <div>
          <h1>Welcome back, {user?.fullName}</h1>
          <p style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Calendar size={14} /> {todayLabel} · Live overview across all Rasapoorna Foods branches and counters.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link to="/pos" className="btn btn-secondary btn-sm"><Receipt size={15} /> New POS Bill</Link>
          {canViewGst && <Link to="/gst-reports" className="btn btn-primary btn-sm"><FileSpreadsheet size={15} /> GST &amp; Reports</Link>}
        </div>
      </div>

      {loading ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 56 }}>
          <div className="spinner spinner-dark spinner-lg" />
        </div>
      ) : (
        <div className="form-stack">
          {/* Live Financial KPIs (real DB records only) */}
          <div className="stats-grid">
            <div className="stat-card">
              <div>
                <div className="stat-label">Total Sales</div>
                <div className="stat-value">{accDash ? formatMoney(accDash.totalSales) : '—'}</div>
              </div>
              <div className="stat-icon"><TrendingUp size={22} /></div>
            </div>

            <div className="stat-card">
              <div>
                <div className="stat-label">Cash &amp; Bank Balance</div>
                <div className="stat-value">{accDash ? formatMoney((accDash.cashBalance || 0) + (accDash.bankBalance || 0)) : '—'}</div>
              </div>
              <div className="stat-icon stat-icon-success"><Wallet size={22} /></div>
            </div>

            <div className="stat-card">
              <div>
                <div className="stat-label">Customer Receivables (AR)</div>
                <div className="stat-value">{accDash ? formatMoney(accDash.customerReceivables) : '—'}</div>
              </div>
              <div className="stat-icon stat-icon-warning"><BookOpen size={22} /></div>
            </div>

            <div className="stat-card">
              <div>
                <div className="stat-label">Inventory / Alerts</div>
                <div className="stat-value">{invDash?.summary ? `${invDash.summary.totalProducts ?? 0} Items` : `${metrics.activeBranches ?? 0} Branches`}</div>
                {invDash?.summary && (
                  <div className="user-cell-sub">{invDash.summary.lowStockCount ?? 0} low stock · {invDash.summary.expiredCount ?? 0} expired</div>
                )}
              </div>
              <div className="stat-icon"><Package size={22} /></div>
            </div>
          </div>

          <div className="dashboard-grid">
            {/* All 9 Live Modules */}
            <div className="card">
              <div className="card-header">
                <strong>Platform Modules</strong>
                <span className="badge badge-success">{platformModules.length} Active</span>
              </div>
              <div className="card-body">
                <div className="module-grid">
                  {platformModules.map((m) => {
                    const Icon = m.icon;
                    return (
                      <Link key={m.to} to={m.to} className="module-tile">
                        <strong><Icon size={16} color="var(--brand-primary)" /> {m.title}</strong>
                        <span>{m.desc}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right Column: Branch Sales + Recent Activity */}
            <div className="form-stack">
              {branchSales.length > 0 && (
                <div className="card">
                  <div className="card-header">
                    <strong>Branch Sales Distribution</strong>
                    <span className="badge badge-brand">{metrics.activeCounters ?? 6} Counters</span>
                  </div>
                  <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {branchSales.map((b) => (
                      <div key={b.branchName} style={{ display: 'grid', gridTemplateColumns: '125px 1fr 105px', gap: 10, alignItems: 'center', fontSize: '0.84rem' }}>
                        <strong style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{b.branchName}</strong>
                        <div style={{ background: 'var(--bg-app)', border: '1px solid var(--border-subtle)', borderRadius: 6, height: 12, overflow: 'hidden' }}>
                          <div style={{ width: `${Math.max(4, (Number(b.salesTotal || 0) / maxBranchSale) * 100)}%`, height: '100%', background: 'linear-gradient(90deg, var(--brand-secondary), var(--brand-primary))', borderRadius: 6 }} />
                        </div>
                        <span className="text-right money" style={{ fontWeight: 600 }}>{formatMoney(b.salesTotal)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="card">
                <div className="card-header">
                  <strong>Recent Activity</strong>
                  <Clock size={15} color="var(--text-muted)" />
                </div>
                <div className="card-body">
                  {recentActivity.length === 0 ? (
                    <div className="empty-state" style={{ padding: '20px 10px' }}>No recent activity recorded yet.</div>
                  ) : (
                    <div className="activity-list">
                      {recentActivity.slice(0, 6).map((item) => (
                        <div className="activity-item" key={item.id}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: '0.83rem' }}>{item.fullName || item.username || 'System'}</div>
                            <p className="activity-desc">{item.description}</p>
                          </div>
                          <span className="activity-time">{formatDateTime(item.createdAt)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </AppLayout>
  );
}
