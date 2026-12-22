import { useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, AlertCircle } from 'lucide-react';
import Modal from '../Modal';
import { EMAIL_REGEX, PHONE_REGEX, PIN_REGEX, USERNAME_REGEX, isStrongPassword } from '../../utils/validation';

export default function UserFormModal({
  isOpen,
  onClose,
  onSubmit,
  editingUser = null,
  roles = [],
  branches = [],
  counters = [],
}) {
  const isEditing = Boolean(editingUser);

  const [form, setForm] = useState({
    full_name: '',
    username: '',
    email: '',
    phone: '',
    role_id: '',
    branch_id: '',
    pos_counter_id: '',
    password: '',
    pin: '',
    is_active: true,
  });
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (editingUser) {
      setForm({
        full_name: editingUser.fullName || '',
        username: editingUser.username || '',
        email: editingUser.email || '',
        phone: editingUser.phone || '',
        role_id: editingUser.roleId ? String(editingUser.roleId) : '',
        branch_id: editingUser.branchId ? String(editingUser.branchId) : '',
        pos_counter_id: editingUser.posCounterId ? String(editingUser.posCounterId) : '',
        password: '',
        pin: '',
        is_active: editingUser.isActive,
      });
    } else {
      const cashierRole = roles.find((r) => r.roleName === 'POS_CASHIER') || roles[0];
      setForm({
        full_name: '',
        username: '',
        email: '',
        phone: '',
        role_id: cashierRole ? String(cashierRole.id) : '',
        branch_id: '',
        pos_counter_id: '',
        password: '',
        pin: '',
        is_active: true,
      });
    }
    setErrors({});
    setServerError('');
    setShowPassword(false);
  }, [isOpen, editingUser, roles]);

  const selectedRole = useMemo(
    () => roles.find((r) => String(r.id) === String(form.role_id)) || null,
    [roles, form.role_id]
  );

  const isCashierRole = selectedRole?.roleName === 'POS_CASHIER';
  const isAdminRole = selectedRole?.roleName === 'SUPER_ADMIN';

  const branchCounters = useMemo(() => {
    if (!form.branch_id) return [];
    return counters.filter((c) => String(c.branchId) === String(form.branch_id));
  }, [counters, form.branch_id]);

  const setField = (key, value) => {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'branch_id') {
        next.pos_counter_id = '';
      }
      if (key === 'role_id') {
        const nextRole = roles.find((r) => String(r.id) === String(value));
        if (nextRole?.roleName === 'SUPER_ADMIN') {
          next.pos_counter_id = '';
        }
      }
      return next;
    });
    if (errors[key]) {
      setErrors((prev) => ({ ...prev, [key]: '' }));
    }
    setServerError('');
  };

  const validate = () => {
    const nextErrors = {};
    if (!form.full_name.trim() || form.full_name.trim().length < 2) {
      nextErrors.full_name = 'Full name must be at least 2 characters.';
    }
    if (!USERNAME_REGEX.test(form.username.trim())) {
      nextErrors.username = '3–50 characters: letters, numbers, dots, underscores, or hyphens.';
    }
    if (isAdminRole && !form.email.trim()) {
      nextErrors.email = 'Email address is required for Super Admin accounts.';
    } else if (form.email.trim() && !EMAIL_REGEX.test(form.email.trim())) {
      nextErrors.email = 'Enter a valid email address.';
    }
    if (form.phone.trim() && !PHONE_REGEX.test(form.phone.trim())) {
      nextErrors.phone = 'Enter a valid phone number.';
    }
    if (!form.role_id) {
      nextErrors.role_id = 'Select a role.';
    }
    if (isCashierRole) {
      if (!form.branch_id) nextErrors.branch_id = 'Assign a branch for POS Cashier.';
      if (!form.pos_counter_id) nextErrors.pos_counter_id = 'Assign a POS counter.';
      if (!isEditing && !PIN_REGEX.test(form.pin.trim())) {
        nextErrors.pin = 'Enter a 4 to 6 digit numeric PIN.';
      }
    }
    if (isAdminRole && !isEditing && !isStrongPassword(form.password)) {
      nextErrors.password = 'Min 8 chars with uppercase, lowercase, number, and special character.';
    }
    if (!isCashierRole && !isAdminRole && !isEditing && !form.password && !form.pin) {
      nextErrors.password = 'Provide either a password or a PIN.';
    }
    if (form.password && !isStrongPassword(form.password)) {
      nextErrors.password = 'Min 8 chars with uppercase, lowercase, number, and special character.';
    }
    if (form.pin && !PIN_REGEX.test(form.pin.trim())) {
      nextErrors.pin = 'PIN must be 4 to 6 numeric digits.';
    }

    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validate()) return;

    setSubmitting(true);
    setServerError('');
    try {
      const payload = {
        full_name: form.full_name.trim(),
        username: form.username.trim(),
        email: form.email.trim() || null,
        phone: form.phone.trim() || null,
        role_id: Number(form.role_id),
        branch_id: form.branch_id ? Number(form.branch_id) : null,
        pos_counter_id: isCashierRole || (!isAdminRole && form.pos_counter_id)
          ? (form.pos_counter_id ? Number(form.pos_counter_id) : null)
          : null,
        is_active: Boolean(form.is_active),
      };

      if (!isEditing) {
        if (form.password) payload.password = form.password;
        if (form.pin) payload.pin = form.pin.trim();
      }

      await onSubmit(payload);
      onClose();
    } catch (err) {
      setServerError(err.message || 'Unable to save user.');
      if (Array.isArray(err.errors) && err.errors.length > 0) {
        const mapped = {};
        err.errors.forEach((item) => {
          if (item.field) mapped[item.field] = item.message;
        });
        setErrors((prev) => ({ ...prev, ...mapped }));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEditing ? `Edit User — ${editingUser.username}` : 'Create New User'}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button type="submit" form="user-form" className="btn btn-primary" disabled={submitting}>
            {submitting && <span className="spinner" />}
            {isEditing ? 'Save Changes' : 'Create User'}
          </button>
        </>
      }
    >
      <form id="user-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        {serverError && (
          <div className="alert alert-error">
            <AlertCircle size={18} style={{ flexShrink: 0 }} />
            <span>{serverError}</span>
          </div>
        )}

        <div className="form-grid-2">
          <div className="field">
            <label className="field-label" htmlFor="uf-full-name">
              Full Name<span className="field-required">*</span>
            </label>
            <input
              id="uf-full-name"
              className={`input ${errors.full_name ? 'has-error' : ''}`}
              value={form.full_name}
              onChange={(e) => setField('full_name', e.target.value)}
              placeholder="e.g., Srinivas Rao"
            />
            {errors.full_name && <span className="field-error">{errors.full_name}</span>}
          </div>

          <div className="field">
            <label className="field-label" htmlFor="uf-username">
              Username<span className="field-required">*</span>
            </label>
            <input
              id="uf-username"
              className={`input ${errors.username ? 'has-error' : ''}`}
              value={form.username}
              onChange={(e) => setField('username', e.target.value)}
              placeholder="e.g., cashier_tr1"
              autoComplete="off"
            />
            {errors.username && <span className="field-error">{errors.username}</span>}
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label className="field-label" htmlFor="uf-email">
              Email {isAdminRole && <span className="field-required">*</span>}
            </label>
            <input
              id="uf-email"
              type="email"
              className={`input ${errors.email ? 'has-error' : ''}`}
              value={form.email}
              onChange={(e) => setField('email', e.target.value)}
              placeholder="name@rasapoorna.com"
            />
            {errors.email && <span className="field-error">{errors.email}</span>}
          </div>

          <div className="field">
            <label className="field-label" htmlFor="uf-phone">
              Phone Number
            </label>
            <input
              id="uf-phone"
              className={`input ${errors.phone ? 'has-error' : ''}`}
              value={form.phone}
              onChange={(e) => setField('phone', e.target.value)}
              placeholder="+91 98765 43210"
            />
            {errors.phone && <span className="field-error">{errors.phone}</span>}
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label className="field-label" htmlFor="uf-role">
              Role<span className="field-required">*</span>
            </label>
            <select
              id="uf-role"
              className={`select ${errors.role_id ? 'has-error' : ''}`}
              value={form.role_id}
              onChange={(e) => setField('role_id', e.target.value)}
            >
              <option value="">Select role</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.displayName}
                </option>
              ))}
            </select>
            {errors.role_id && <span className="field-error">{errors.role_id}</span>}
          </div>

          <div className="field">
            <label className="field-label" htmlFor="uf-status">
              Account Status
            </label>
            <select
              id="uf-status"
              className="select"
              value={form.is_active ? 'true' : 'false'}
              onChange={(e) => setField('is_active', e.target.value === 'true')}
            >
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </select>
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label className="field-label" htmlFor="uf-branch">
              Assigned Branch {isCashierRole && <span className="field-required">*</span>}
            </label>
            <select
              id="uf-branch"
              className={`select ${errors.branch_id ? 'has-error' : ''}`}
              value={form.branch_id}
              onChange={(e) => setField('branch_id', e.target.value)}
            >
              <option value="">{isAdminRole ? 'All Branches (Super Admin)' : 'Select branch'}</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.branchName}
                </option>
              ))}
            </select>
            {errors.branch_id && <span className="field-error">{errors.branch_id}</span>}
          </div>

          {!isAdminRole && (
            <div className="field">
              <label className="field-label" htmlFor="uf-counter">
                POS Counter {isCashierRole && <span className="field-required">*</span>}
              </label>
              <select
                id="uf-counter"
                className={`select ${errors.pos_counter_id ? 'has-error' : ''}`}
                value={form.pos_counter_id}
                onChange={(e) => setField('pos_counter_id', e.target.value)}
                disabled={!form.branch_id}
              >
                <option value="">{form.branch_id ? 'Select POS counter' : 'Select branch first'}</option>
                {branchCounters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.counterName} ({c.counterCode})
                  </option>
                ))}
              </select>
              {errors.pos_counter_id && <span className="field-error">{errors.pos_counter_id}</span>}
            </div>
          )}
        </div>

        {!isEditing && isCashierRole && (
          <div className="field">
            <label className="field-label" htmlFor="uf-pin">
              Initial POS PIN<span className="field-required">*</span>
            </label>
            <input
              id="uf-pin"
              type="password"
              inputMode="numeric"
              maxLength={6}
              className={`input ${errors.pin ? 'has-error' : ''}`}
              value={form.pin}
              onChange={(e) => setField('pin', e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="4 to 6 numeric digits"
              autoComplete="new-password"
            />
            <span className="field-hint">Stored securely using bcrypt hashing. Never shown again.</span>
            {errors.pin && <span className="field-error">{errors.pin}</span>}
          </div>
        )}

        {!isEditing && !isCashierRole && (
          <div className="field">
            <label className="field-label" htmlFor="uf-password">
              Initial Password {isAdminRole && <span className="field-required">*</span>}
            </label>
            <div className="input-group">
              <input
                id="uf-password"
                type={showPassword ? 'text' : 'password'}
                className={`input ${errors.password ? 'has-error' : ''}`}
                value={form.password}
                onChange={(e) => setField('password', e.target.value)}
                placeholder="Min 8 chars, upper, lower, digit, symbol"
                autoComplete="new-password"
              />
              <button
                type="button"
                className="input-group-btn"
                onClick={() => setShowPassword((s) => !s)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
            <span className="field-hint">Stored securely using bcrypt hashing.</span>
            {errors.password && <span className="field-error">{errors.password}</span>}
          </div>
        )}

        {isEditing && (
          <div className="alert alert-info">
            <span>To change this user&apos;s PIN or password, use the dedicated Reset PIN / Reset Password action.</span>
          </div>
        )}
      </form>
    </Modal>
  );
}
