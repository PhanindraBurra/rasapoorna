import { useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  ShieldCheck,
  KeyRound,
  Eye,
  EyeOff,
  AlertCircle,
  Delete,
  Store,
  User as UserIcon,
  Receipt,
  Package,
  BookOpen,
  FileSpreadsheet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { metaService } from '../services/metaService';
import { PIN_REGEX } from '../utils/validation';

export default function LoginPage() {
  const { isAuthenticated, loading, sessionMessage, clearSessionMessage, adminLogin, posLogin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [mode, setMode] = useState('admin'); // 'admin' | 'pos'
  const [posInputMode, setPosInputMode] = useState('counter'); // 'counter' | 'username'

  // Admin state
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // POS state
  const [branches, setBranches] = useState([]);
  const [counters, setCounters] = useState([]);
  const [selectedBranchId, setSelectedBranchId] = useState('');
  const [selectedCounterId, setSelectedCounterId] = useState('');
  const [cashierUsername, setCashierUsername] = useState('');
  const [pin, setPin] = useState('');
  const [optionsLoading, setOptionsLoading] = useState(false);

  // Shared state
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const from = location.state?.from?.pathname || '/dashboard';

  useEffect(() => {
    if (mode !== 'pos' || branches.length > 0) return;
    let active = true;
    setOptionsLoading(true);
    metaService
      .getPublicLoginOptions()
      .then((res) => {
        if (!active) return;
        const bList = res.data?.branches || [];
        const cList = res.data?.counters || [];
        setBranches(bList);
        setCounters(cList);
      })
      .catch(() => {
        if (active) setError('Could not load branch and counter options. Check backend connectivity.');
      })
      .finally(() => {
        if (active) setOptionsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mode, branches.length]);

  const branchCounters = useMemo(() => {
    if (!selectedBranchId) return [];
    return counters.filter((c) => String(c.branchId) === String(selectedBranchId));
  }, [counters, selectedBranchId]);

  if (!loading && isAuthenticated) {
    return <Navigate to={from} replace />;
  }

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError('');
    clearSessionMessage();
  };

  const handleAdminSubmit = async (e) => {
    e.preventDefault();
    setError('');
    clearSessionMessage();

    if (!identifier.trim()) {
      setError('Please enter your username or email.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      await adminLogin({ identifier: identifier.trim(), password });
      navigate(from, { replace: true });
    } catch (err) {
      setError(err.message || 'Invalid credentials. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePosSubmit = async (e) => {
    e.preventDefault();
    setError('');
    clearSessionMessage();

    if (posInputMode === 'counter') {
      if (!selectedBranchId) {
        setError('Please select your branch.');
        return;
      }
      if (!selectedCounterId) {
        setError('Please select your POS counter.');
        return;
      }
    } else if (!cashierUsername.trim()) {
      setError('Please enter your cashier username.');
      return;
    }

    if (!PIN_REGEX.test(pin)) {
      setError('PIN must be 4 to 6 numeric digits.');
      return;
    }

    setSubmitting(true);
    try {
      await posLogin({
        username: posInputMode === 'username' ? cashierUsername.trim() : undefined,
        branch_id: selectedBranchId ? Number(selectedBranchId) : undefined,
        pos_counter_id: selectedCounterId ? Number(selectedCounterId) : undefined,
        pin,
      });
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err.message || 'Invalid PIN. Please try again.');
      setPin('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleKeyPress = (digit) => {
    if (pin.length < 6) {
      setPin((prev) => prev + digit);
      setError('');
    }
  };

  const handleBackspace = () => {
    setPin((prev) => prev.slice(0, -1));
  };

  const handleClearPin = () => {
    setPin('');
    setError('');
  };

  const displayError = error || sessionMessage;

  return (
    <div className="login-shell">
      <section className="login-hero">
        <div className="login-hero-pattern" aria-hidden="true" />
        <div className="login-brand">
          <div className="brand-mark">R</div>
          <div>
            <div className="login-brand-title">RasaPOS Cloud</div>
            <div className="login-brand-sub">Rasapoorna Foods Pvt. Ltd.</div>
          </div>
        </div>

        <div className="login-hero-copy">
          <div className="login-eyebrow">
            <ShieldCheck size={14} /> Enterprise Billing &amp; Operations Suite
          </div>
          <h1>One bright platform for every branch, kitchen &amp; counter</h1>
          <p>
            Fast, GST-ready billing, central kitchen production, batch-tracked stock transfers, catering advances,
            and balanced double-entry accounting — built for Rasapoorna Foods.
          </p>

          <div className="login-feature-grid">
            <div className="login-feature-card">
              <div className="login-feature-icon"><Receipt size={16} /></div>
              <span>6-Counter POS &amp; Invoices</span>
            </div>
            <div className="login-feature-card">
              <div className="login-feature-icon"><Package size={16} /></div>
              <span>Inventory &amp; Transfers</span>
            </div>
            <div className="login-feature-card">
              <div className="login-feature-icon"><BookOpen size={16} /></div>
              <span>Double-Entry Accounting</span>
            </div>
            <div className="login-feature-card">
              <div className="login-feature-icon"><FileSpreadsheet size={16} /></div>
              <span>GSTR-1 / 3B &amp; Analytics</span>
            </div>
          </div>

          <div className="login-pills">
            <span className="login-pill">Tilak Road</span>
            <span className="login-pill">Syamala Theatre</span>
            <span className="login-pill">Syamala Nagar</span>
            <span className="login-pill">Central Kitchen</span>
          </div>
        </div>

        <div className="login-hero-footer">
          <span>3 Sales Branches · 6 POS Counters · 3 Brands</span>
          <span>All 9 Modules Live</span>
        </div>
      </section>

      <section className="login-panel">
        <div className="login-card">
          <div className="login-card-header">
            <h2>{mode === 'admin' ? 'Admin Sign In' : 'POS Counter Login'}</h2>
            <p>
              {mode === 'admin'
                ? 'Sign in with your administrator credentials.'
                : 'Select your assigned counter and enter your secure PIN.'}
            </p>
          </div>

          <div className="auth-tabs" role="tablist" aria-label="Login type">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'admin'}
              className={`auth-tab ${mode === 'admin' ? 'active' : ''}`}
              onClick={() => switchMode('admin')}
            >
              <ShieldCheck size={16} />
              Super Admin
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'pos'}
              className={`auth-tab ${mode === 'pos' ? 'active' : ''}`}
              onClick={() => switchMode('pos')}
            >
              <KeyRound size={16} />
              POS PIN
            </button>
          </div>

          {displayError && (
            <div className="alert alert-error" style={{ marginBottom: 16 }} role="alert">
              <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{displayError}</span>
            </div>
          )}

          {mode === 'admin' ? (
            <form className="form-stack" onSubmit={handleAdminSubmit} noValidate>
              <div className="field">
                <label className="field-label" htmlFor="admin-identifier">
                  Username or Email
                </label>
                <div className="input-icon-left">
                  <UserIcon size={17} />
                  <input
                    id="admin-identifier"
                    type="text"
                    className="input"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="Enter username or email"
                    autoComplete="username"
                    autoFocus
                  />
                </div>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="admin-password">
                  Password
                </label>
                <div className="input-group">
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    className="input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    className="input-group-btn"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              <button type="submit" className="btn btn-primary btn-block" disabled={submitting} style={{ marginTop: 4 }}>
                {submitting && <span className="spinner" />}
                {submitting ? 'Signing In…' : 'Sign In to RasaPOS'}
              </button>
            </form>
          ) : (
            <form className="form-stack" onSubmit={handlePosSubmit} noValidate>
              {posInputMode === 'counter' ? (
                <div className="form-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="pos-branch">
                      Branch
                    </label>
                    <select
                      id="pos-branch"
                      className="select"
                      value={selectedBranchId}
                      onChange={(e) => {
                        setSelectedBranchId(e.target.value);
                        setSelectedCounterId('');
                      }}
                      disabled={optionsLoading}
                    >
                      <option value="">{optionsLoading ? 'Loading…' : 'Select branch'}</option>
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.branchName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="field">
                    <label className="field-label" htmlFor="pos-counter">
                      POS Counter
                    </label>
                    <select
                      id="pos-counter"
                      className="select"
                      value={selectedCounterId}
                      onChange={(e) => setSelectedCounterId(e.target.value)}
                      disabled={!selectedBranchId}
                    >
                      <option value="">{selectedBranchId ? 'Select counter' : 'Select branch'}</option>
                      {branchCounters.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.counterName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : (
                <div className="field">
                  <label className="field-label" htmlFor="pos-username">
                    Cashier Username
                  </label>
                  <div className="input-icon-left">
                    <Store size={17} />
                    <input
                      id="pos-username"
                      type="text"
                      className="input"
                      value={cashierUsername}
                      onChange={(e) => setCashierUsername(e.target.value)}
                      placeholder="e.g., cashier_tr1"
                      autoComplete="username"
                    />
                  </div>
                </div>
              )}

              <div className="mode-link-row">
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setPosInputMode((m) => (m === 'counter' ? 'username' : 'counter'));
                    setError('');
                  }}
                >
                  {posInputMode === 'counter' ? 'Sign in with cashier username instead' : 'Select branch & counter instead'}
                </button>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="pos-pin">
                  Security PIN (4–6 digits)
                </label>
                <div className="pin-dots" aria-label={`Entered ${pin.length} digits`}>
                  {[0, 1, 2, 3, 4, 5].map((index) => (
                    <span key={index} className={`pin-dot ${index < pin.length ? 'filled' : ''}`} />
                  ))}
                </div>
                <input
                  id="pos-pin"
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  className="input"
                  style={{ textAlign: 'center', letterSpacing: '0.25em', marginTop: 6 }}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Type or tap PIN"
                  autoComplete="one-time-code"
                />
              </div>

              <div className="pin-keypad" aria-label="Numeric PIN keypad">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                  <button
                    key={digit}
                    type="button"
                    className="pin-key"
                    onClick={() => handleKeyPress(digit)}
                  >
                    {digit}
                  </button>
                ))}
                <button type="button" className="pin-key pin-key-action" onClick={handleClearPin}>
                  Clear
                </button>
                <button type="button" className="pin-key" onClick={() => handleKeyPress('0')}>
                  0
                </button>
                <button
                  type="button"
                  className="pin-key pin-key-action"
                  onClick={handleBackspace}
                  aria-label="Backspace"
                >
                  <Delete size={18} style={{ display: 'inline', verticalAlign: 'middle' }} />
                </button>
              </div>

              <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
                {submitting && <span className="spinner" />}
                {submitting ? 'Verifying PIN…' : 'Open POS Counter'}
              </button>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
