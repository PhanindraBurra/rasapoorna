import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Users, UserCheck, Store, MonitorSmartphone, ArrowRight, ShieldCheck, Clock } from 'lucide-react';
import AppLayout from '../components/AppLayout';
import { useAuth } from '../context/AuthContext';
import { metaService } from '../services/metaService';
import { formatDateTime } from '../utils/validation';

export default function DashboardPage() {
  const { user, hasPermission } = useAuth();
  const isAdmin = hasPermission('dashboard:view_overall');

  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    metaService
      .getDashboardSummary()
      .then((res) => {
        if (active) setSummary(res.data);
      })
      .catch(() => {
        if (active) setSummary(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (!isAdmin) {
    return (
      <AppLayout title="POS Dashboard">
        <div className="page-header">
          <div>
            <h1>Welcome, {user?.fullName}</h1>
            <p>
              Signed in to <strong>{user?.branchName || 'Assigned Branch'}</strong>
              {user?.posCounterName ? ` · ${user.posCounterName}` : ''}.
            </p>
          </div>
          <span className="badge badge-success">Active Counter Session</span>
        </div>

        <div className="stats-grid">
          <div className="stat-card">
            <div>
              <div className="stat-label">Assigned Branch</div>
              <div className="stat-value" style={{ fontSize: '1.25rem' }}>
                {user?.branchName || '—'}
              </div>
            </div>
            <div className="stat-icon">
              <Store size={22} />
            </div>
          </div>

          <div className="stat-card">
            <div>
              <div className="stat-label">POS Counter</div>
              <div className="stat-value" style={{ fontSize: '1.25rem' }}>
                {user?.posCounterName || '—'}
              </div>
            </div>
            <div className="stat-icon">
              <MonitorSmartphone size={22} />
            </div>
          </div>

          <div className="stat-card">
            <div>
              <div className="stat-label">Role</div>
              <div className="stat-value" style={{ fontSize: '1.25rem' }}>
                {user?.roleDisplayName || user?.role}
              </div>
            </div>
            <div className="stat-icon">
              <ShieldCheck size={22} />
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <strong>Counter Workspace</strong>
            <span className="badge badge-success">Active</span>
          </div>
          <div className="card-body">
            <div className="module-grid">
              <Link
                to="/pos"
                className="module-tile"
                style={{
                  background: 'var(--brand-primary-soft)',
                  borderColor: 'var(--brand-primary-border)',
                  borderStyle: 'solid',
                }}
              >
                <strong>POS Billing Counter</strong>
                <span>Open day session, scan barcodes, bill, hold/resume &amp; print receipts.</span>
              </Link>
              <Link
                to="/pos"
                className="module-tile"
                style={{ borderStyle: 'solid', background: 'var(--bg-surface)' }}
              >
                <strong>Branch Sales &amp; History</strong>
                <span>Search completed bills and reprints scoped to {user?.branchName}.</span>
              </Link>
              <Link
                to="/pos"
                className="module-tile"
                style={{ borderStyle: 'solid', background: 'var(--bg-surface)' }}
              >
                <strong>Day Opening &amp; Closing</strong>
                <span>Count drawer cash and close shift sessions for {user?.posCounterName}.</span>
              </Link>
            </div>
          </div>
        </div>
      </AppLayout>
    );
  }

  const metrics = summary?.metrics || {};
  const recentActivity = summary?.recentActivity || [];

  return (
    <AppLayout title="Admin Dashboard">
      <div className="page-header">
        <div>
          <h1>Welcome back, {user?.fullName}</h1>
          <p>Centralized access overview for Rasapoorna Foods across all branches and POS counters.</p>
        </div>
        <Link to="/users" className="btn btn-primary">
          <Users size={16} />
          Manage Users
          <ArrowRight size={16} />
        </Link>
      </div>

      {loading ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 48 }}>
          <div className="spinner spinner-dark spinner-lg" />
        </div>
      ) : (
        <>
          <div className="stats-grid">
            <div className="stat-card">
              <div>
                <div className="stat-label">Total Users</div>
                <div className="stat-value">{metrics.totalUsers ?? '—'}</div>
              </div>
              <div className="stat-icon">
                <Users size={22} />
              </div>
            </div>

            <div className="stat-card">
              <div>
                <div className="stat-label">Active Cashiers</div>
                <div className="stat-value">{metrics.activeCashiers ?? '—'}</div>
              </div>
              <div className="stat-icon">
                <UserCheck size={22} />
              </div>
            </div>

            <div className="stat-card">
              <div>
                <div className="stat-label">Sales Branches</div>
                <div className="stat-value">{metrics.activeBranches ?? '—'}</div>
              </div>
              <div className="stat-icon">
                <Store size={22} />
              </div>
            </div>

            <div className="stat-card">
              <div>
                <div className="stat-label">POS Counters</div>
                <div className="stat-value">{metrics.activeCounters ?? '—'}</div>
              </div>
              <div className="stat-icon">
                <MonitorSmartphone size={22} />
              </div>
            </div>
          </div>

          <div className="dashboard-grid">
            <div className="card">
              <div className="card-header">
                <strong>Connected Platform Modules</strong>
                <span className="badge badge-success">Modules 1–4 Active</span>
              </div>
              <div className="card-body">
                <div className="module-grid">
                  <Link to="/users" className="module-tile" style={{ background: 'var(--brand-primary-soft)', borderColor: 'var(--brand-primary-border)', borderStyle: 'solid' }}>
                    <strong>1. Auth &amp; User Management</strong>
                    <span>Active — RBAC, PIN &amp; password auth, branch scoping, audit logs.</span>
                  </Link>
                  <Link to="/pos" className="module-tile" style={{ background: 'var(--brand-primary-soft)', borderColor: 'var(--brand-primary-border)', borderStyle: 'solid' }}>
                    <strong>2. POS Billing System</strong>
                    <span>Active — Sessions, billing, split payments, held bills, returns &amp; prints.</span>
                  </Link>
                  <Link to="/catering" className="module-tile" style={{ background: 'var(--brand-primary-soft)', borderColor: 'var(--brand-primary-border)', borderStyle: 'solid' }}>
                    <strong>3. Catering Management</strong>
                    <span>Active — Enquiries, quotations, bookings, advances, prep &amp; dispatch.</span>
                  </Link>
                  <Link to="/accounting" className="module-tile" style={{ background: 'var(--brand-primary-soft)', borderColor: 'var(--brand-primary-border)', borderStyle: 'solid' }}>
                    <strong>4. Accounting &amp; Finance</strong>
                    <span>Active — Double-entry ledgers, expenses, vouchers, AR/AP &amp; reports.</span>
                  </Link>
                  <div className="module-tile">
                    <strong>Inventory &amp; Transfers</strong>
                    <span>Upcoming — integrates with shared stock_movements table.</span>
                  </div>
                  <div className="module-tile">
                    <strong>Production Kitchen &amp; GST</strong>
                    <span>Upcoming — plugs into catering prep &amp; GST ledger accounts.</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <strong>Recent Security Activity</strong>
                <Clock size={16} color="var(--text-muted)" />
              </div>
              <div className="card-body">
                {recentActivity.length === 0 ? (
                  <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.9rem' }}>
                    No recent activity recorded yet.
                  </p>
                ) : (
                  <div className="activity-list">
                    {recentActivity.map((item) => (
                      <div className="activity-item" key={item.id}>
                        <div>
                          <div style={{ fontWeight: 600, fontSize: '0.84rem' }}>
                            {item.fullName || item.username || 'System'}
                          </div>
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
        </>
      )}
    </AppLayout>
  );
}
