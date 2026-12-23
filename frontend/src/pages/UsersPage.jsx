import { useCallback, useEffect, useState } from 'react';
import {
  Plus,
  Search,
  Edit3,
  KeyRound,
  Lock,
  Power,
  Activity,
  Users as UsersIcon,
  AlertCircle,
} from 'lucide-react';
import AppLayout from '../components/AppLayout';
import UserFormModal from '../components/users/UserFormModal';
import ResetPinModal from '../components/users/ResetPinModal';
import ResetPasswordModal from '../components/users/ResetPasswordModal';
import UserActivityModal from '../components/users/UserActivityModal';
import ConfirmDialog from '../components/ConfirmDialog';
import ToastContainer from '../components/Toast';
import { userService } from '../services/userService';
import { metaService } from '../services/metaService';
import { useAuth } from '../context/AuthContext';
import { formatDate, formatDateTime, getInitials } from '../utils/validation';

export default function UsersPage() {
  const { user: currentUser } = useAuth();

  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [branches, setBranches] = useState([]);
  const [counters, setCounters] = useState([]);

  const [filters, setFilters] = useState({
    search: '',
    role_id: '',
    branch_id: '',
    is_active: '',
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Modal states
  const [formOpen, setFormOpen] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [pinUser, setPinUser] = useState(null);
  const [passwordUser, setPasswordUser] = useState(null);
  const [activityUser, setActivityUser] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null);
  const [statusSubmitting, setStatusSubmitting] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState([]);

  const pushToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3500);
  }, []);

  const loadMeta = useCallback(async () => {
    try {
      const [rolesRes, branchesRes, countersRes] = await Promise.all([
        metaService.getRoles(),
        metaService.getBranches(),
        metaService.getCounters(),
      ]);
      setRoles(rolesRes.data?.roles || []);
      setBranches(branchesRes.data?.branches || []);
      setCounters(countersRes.data?.counters || []);
    } catch (err) {
      pushToast(err.message || 'Failed to load reference data.', 'error');
    }
  }, [pushToast]);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await userService.list(filters);
      setUsers(res.data?.users || []);
    } catch (err) {
      setError(err.message || 'Unable to load users.');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadUsers();
    }, filters.search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [loadUsers, filters.search]);

  const handleCreateOrEdit = async (payload) => {
    if (editingUser) {
      await userService.update(editingUser.id, payload);
      pushToast(`Updated user ${payload.username}.`);
    } else {
      await userService.create(payload);
      pushToast(`Created user ${payload.username}.`);
    }
    await loadUsers();
  };

  const handleConfirmStatus = async () => {
    if (!statusTarget) return;
    setStatusSubmitting(true);
    try {
      const nextActive = !statusTarget.isActive;
      await userService.updateStatus(statusTarget.id, nextActive);
      pushToast(`${statusTarget.username} ${nextActive ? 'activated' : 'deactivated'}.`);
      setStatusTarget(null);
      await loadUsers();
    } catch (err) {
      pushToast(err.message || 'Failed to update account status.', 'error');
    } finally {
      setStatusSubmitting(false);
    }
  };

  const handleResetPin = async (userId, pin) => {
    await userService.resetPin(userId, pin);
    pushToast('POS PIN reset successfully.');
    await loadUsers();
  };

  const handleResetPassword = async (userId, password) => {
    await userService.resetPassword(userId, password);
    pushToast('Password reset successfully.');
    await loadUsers();
  };

  const updateFilter = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <AppLayout title="User Management">
      <div className="page-header">
        <div>
          <h1>Users &amp; Access Control</h1>
          <p>Manage administrators, POS cashiers, branch assignments, PINs, and account status.</p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setEditingUser(null);
            setFormOpen(true);
          }}
        >
          <Plus size={17} />
          Add User
        </button>
      </div>

      <div className="card">
        <div className="filters-bar">
          <div className="input-icon-left">
            <Search size={16} />
            <input
              type="search"
              className="input"
              placeholder="Search name, username, email, phone…"
              value={filters.search}
              onChange={(e) => updateFilter('search', e.target.value)}
            />
          </div>

          <select
            className="select"
            aria-label="Filter by role"
            value={filters.role_id}
            onChange={(e) => updateFilter('role_id', e.target.value)}
          >
            <option value="">All Roles</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.displayName}
              </option>
            ))}
          </select>

          <select
            className="select"
            aria-label="Filter by branch"
            value={filters.branch_id}
            onChange={(e) => updateFilter('branch_id', e.target.value)}
          >
            <option value="">All Branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.branchName}
              </option>
            ))}
          </select>

          <select
            className="select"
            aria-label="Filter by status"
            value={filters.is_active}
            onChange={(e) => updateFilter('is_active', e.target.value)}
          >
            <option value="">All Statuses</option>
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </select>
        </div>

        {error && (
          <div style={{ padding: 16 }}>
            <div className="alert alert-error">
              <AlertCircle size={18} />
              <span>{error}</span>
            </div>
          </div>
        )}

        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 48 }}>
            <div className="spinner spinner-dark spinner-lg" />
          </div>
        ) : users.length === 0 ? (
          <div className="empty-state">
            <UsersIcon size={34} />
            <h3>No users found</h3>
            <p>Try adjusting your filters or click &ldquo;Add User&rdquo; to create an account.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Branch &amp; Counter</th>
                  <th>Status</th>
                  <th>Last Login</th>
                  <th>Created</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const isSelf = u.id === currentUser?.id;
                  const isAdminRole = u.role === 'SUPER_ADMIN';
                  return (
                    <tr key={u.id}>
                      <td>
                        <div className="user-cell">
                          <div className="user-avatar">{getInitials(u.fullName)}</div>
                          <div>
                            <div className="user-cell-name">
                              {u.fullName}{' '}
                              {isSelf && <span className="badge badge-neutral" style={{ marginLeft: 4 }}>You</span>}
                            </div>
                            <div className="user-cell-sub">
                              @{u.username}
                              {u.email ? ` · ${u.email}` : ''}
                              {u.phone ? ` · ${u.phone}` : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className={`badge ${isAdminRole ? 'badge-brand' : 'badge-neutral'}`}>
                          {u.roleDisplayName || u.role}
                        </span>
                      </td>
                      <td>
                        {u.branchName ? (
                          <div>
                            <div style={{ fontWeight: 500 }}>{u.branchName}</div>
                            {u.posCounterName && (
                              <div className="user-cell-sub">
                                {u.posCounterName} ({u.posCounterCode})
                              </div>
                            )}
                          </div>
                        ) : (
                          <span style={{ color: 'var(--text-muted)' }}>All Branches</span>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                          <span className={`badge ${u.isActive ? 'badge-success' : 'badge-danger'}`}>
                            {u.isActive ? 'Active' : 'Inactive'}
                          </span>
                          {u.isLocked && <span className="badge badge-warning">Locked</span>}
                        </div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                        {formatDateTime(u.lastLoginAt)}
                      </td>
                      <td style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                        {formatDate(u.createdAt)}
                      </td>
                      <td>
                        <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            title="Edit user"
                            aria-label={`Edit ${u.username}`}
                            onClick={() => {
                              setEditingUser(u);
                              setFormOpen(true);
                            }}
                          >
                            <Edit3 size={16} />
                          </button>

                          {!isAdminRole && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              title="Reset PIN"
                              aria-label={`Reset PIN for ${u.username}`}
                              onClick={() => setPinUser(u)}
                            >
                              <KeyRound size={16} />
                            </button>
                          )}

                          {(isAdminRole || u.hasPassword) && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              title="Reset password"
                              aria-label={`Reset password for ${u.username}`}
                              onClick={() => setPasswordUser(u)}
                            >
                              <Lock size={16} />
                            </button>
                          )}

                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            title="View activity"
                            aria-label={`View activity for ${u.username}`}
                            onClick={() => setActivityUser(u)}
                          >
                            <Activity size={16} />
                          </button>

                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            title={u.isActive ? 'Deactivate user' : 'Activate user'}
                            aria-label={`${u.isActive ? 'Deactivate' : 'Activate'} ${u.username}`}
                            disabled={isSelf && u.isActive}
                            onClick={() => setStatusTarget(u)}
                            style={{ color: u.isActive ? 'var(--danger-text)' : 'var(--success-text)' }}
                          >
                            <Power size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <UserFormModal
        isOpen={formOpen}
        onClose={() => setFormOpen(false)}
        onSubmit={handleCreateOrEdit}
        editingUser={editingUser}
        roles={roles}
        branches={branches}
        counters={counters}
      />

      <ResetPinModal
        isOpen={Boolean(pinUser)}
        onClose={() => setPinUser(null)}
        user={pinUser}
        onSubmit={handleResetPin}
      />

      <ResetPasswordModal
        isOpen={Boolean(passwordUser)}
        onClose={() => setPasswordUser(null)}
        user={passwordUser}
        onSubmit={handleResetPassword}
      />

      <UserActivityModal
        isOpen={Boolean(activityUser)}
        onClose={() => setActivityUser(null)}
        user={activityUser}
      />

      <ConfirmDialog
        isOpen={Boolean(statusTarget)}
        onClose={() => setStatusTarget(null)}
        onConfirm={handleConfirmStatus}
        loading={statusSubmitting}
        variant={statusTarget?.isActive ? 'danger' : 'primary'}
        title={statusTarget?.isActive ? 'Deactivate User Account' : 'Activate User Account'}
        confirmLabel={statusTarget?.isActive ? 'Deactivate' : 'Activate'}
        message={
          statusTarget?.isActive
            ? `Deactivating ${statusTarget.fullName} (@${statusTarget.username}) will immediately revoke their active sessions and block future logins.`
            : `Re-activating ${statusTarget?.fullName} (@${statusTarget?.username}) will restore their access and clear any failed-login lockout.`
        }
      />

      <ToastContainer toasts={toasts} />
    </AppLayout>
  );
}
