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
  Lock,
  LogIn,
  ShoppingCart,
  Box,
  Calculator,
  BarChart3,
  MonitorSmartphone,
  Building2,
  Sun,
  Moon,
  Globe,
  Cloud,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { metaService } from '../services/metaService';
import { PIN_REGEX } from '../utils/validation';
import PosTerminalIllustration from '../components/PosTerminalIllustration';
import '../styles/login-hero.css';

const COPY = {
  en: {
    welcome: 'Welcome Back!',
    signInSub: 'Sign in to continue to your account',
    posSub: 'Select your assigned counter and enter your secure PIN',
    signInBtn: 'Sign In to RasaPOS',
    signingIn: 'Signing In…',
    remember: 'Remember Me',
    forgot: 'Forgot Password?',
    tagline: 'Smarter Billing. Stronger Business.',
    footerScript: 'Together for a Better Business',
  },
  te: {
    welcome: 'స్వాగతం!',
    signInSub: 'మీ ఖాతాలోకి కొనసాగడానికి సైన్ ఇన్ చేయండి',
    posSub: 'మీ కౌంటర్ ఎంచుకుని PIN నమోదు చేయండి',
    signInBtn: 'RasaPOS లోకి సైన్ ఇన్',
    signingIn: 'సైన్ ఇన్ అవుతోంది…',
    remember: 'నన్ను గుర్తుంచుకో',
    forgot: 'పాస్‌వర్డ్ మర్చిపోయారా?',
    tagline: 'స్మార్టర్ బిల్లింగ్. బలమైన వ్యాపారం.',
    footerScript: 'Together for a Better Business',
  },
  hi: {
    welcome: 'वापस स्वागत है!',
    signInSub: 'जारी रखने के लिए अपने खाते में साइन इन करें',
    posSub: 'अपना काउंटर चुनें और सुरक्षित PIN दर्ज करें',
    signInBtn: 'RasaPOS में साइन इन करें',
    signingIn: 'साइन इन हो रहा है…',
    remember: 'मुझे याद रखें',
    forgot: 'पासवर्ड भूल गए?',
    tagline: 'स्मार्ट बिलिंग। मजबूत व्यापार।',
    footerScript: 'Together for a Better Business',
  },
};

export default function LoginPage() {
  const { isAuthenticated, loading, sessionMessage, clearSessionMessage, adminLogin, posLogin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [mode, setMode] = useState('admin'); // 'admin' | 'pos'
  const [posInputMode, setPosInputMode] = useState('counter'); // 'counter' | 'username'
  const [darkHero, setDarkHero] = useState(false);
  const [lang, setLang] = useState('en');
  const [rememberMe, setRememberMe] = useState(false);
  const [forgotInfo, setForgotInfo] = useState(false);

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

  const t = COPY[lang] || COPY.en;
  const from = location.state?.from?.pathname || '/dashboard';

  useEffect(() => {
    const saved = localStorage.getItem('rasapos_remember_user');
    if (saved) {
      setIdentifier(saved);
      setRememberMe(true);
    }
  }, []);

  useEffect(() => {
    if (mode !== 'pos' || branches.length > 0) return;
    let active = true;
    setOptionsLoading(true);
    metaService
      .getPublicLoginOptions()
      .then((res) => {
        if (!active) return;
        setBranches(res.data?.branches || []);
        setCounters(res.data?.counters || []);
      })
      .catch(() => {
        if (active) setError('Could not load branch and counter options. Check backend connectivity.');
      })
      .finally(() => {
        if (active) setOptionsLoading(false);
      });
    return () => { active = false; };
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
    setForgotInfo(false);
    clearSessionMessage();
  };

  const handleAdminSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setForgotInfo(false);
    clearSessionMessage();

    if (!identifier.trim()) { setError('Please enter your username or email.'); return; }
    if (!password) { setError('Please enter your password.'); return; }

    setSubmitting(true);
    try {
      await adminLogin({ identifier: identifier.trim(), password });
      if (rememberMe) localStorage.setItem('rasapos_remember_user', identifier.trim());
      else localStorage.removeItem('rasapos_remember_user');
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
      if (!selectedBranchId) { setError('Please select your branch.'); return; }
      if (!selectedCounterId) { setError('Please select your POS counter.'); return; }
    } else if (!cashierUsername.trim()) {
      setError('Please enter your cashier username.');
      return;
    }

    if (!PIN_REGEX.test(pin)) { setError('PIN must be 4 to 6 numeric digits.'); return; }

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
    if (pin.length < 6) { setPin((prev) => prev + digit); setError(''); }
  };

  const displayError = error || sessionMessage;

  return (
    <div className={`rp-login-page ${darkHero ? 'rp-dark' : ''}`}>
      {/* Sweeping blue wave background */}
      <div className="rp-wave-bg" aria-hidden="true">
        <div className="rp-wave-arc" />
        <svg className="rp-leaf-deco" viewBox="0 0 100 120" fill="none">
          <path d="M88 118C76 74 62 46 28 24C44 50 56 76 62 118" stroke="#6aa9e9" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M62 72C76 58 92 52 94 38C78 40 66 52 62 72Z" fill="#9bc7f4" />
          <path d="M48 48C34 36 18 32 10 18C26 18 40 30 48 48Z" fill="#9bc7f4" />
          <path d="M72 98C84 86 96 82 98 70C84 72 74 82 72 98Z" fill="#9bc7f4" />
        </svg>
      </div>

      {/* Pure coded POS touchscreen terminal & thermal printer illustration */}
      <div className="rp-hero-photo-wrap" aria-hidden="true">
        <PosTerminalIllustration />
      </div>

      {/* Top-right theme & language utility pills */}
      <div className="rp-topbar-controls">
        <div className="rp-util-pill" role="group" aria-label="Appearance toggle">
          <button
            type="button"
            className={`rp-theme-btn ${!darkHero ? 'active' : ''}`}
            onClick={() => setDarkHero(false)}
            aria-label="Light mode"
          >
            <Sun size={15} />
          </button>
          <button
            type="button"
            className={`rp-theme-btn ${darkHero ? 'active-moon' : ''}`}
            onClick={() => setDarkHero(true)}
            aria-label="Dark mode"
          >
            <Moon size={14} />
          </button>
        </div>

        <div className="rp-util-pill">
          <Globe size={14} />
          <select
            className="rp-lang-select"
            aria-label="Language"
            value={lang}
            onChange={(e) => setLang(e.target.value)}
          >
            <option value="en">English</option>
            <option value="te">తెలుగు</option>
            <option value="hi">हिन्दी</option>
          </select>
        </div>
      </div>

      {/* Main Split Content */}
      <main className="rp-login-main">
        {/* Left Hero Column */}
        <section className="rp-left-col">
          <div className="rp-brand-row">
            <div className="rp-logo-tile">R</div>
            <div>
              <div className="rp-brand-name">RasaPOS Cloud</div>
              <div className="rp-brand-sub">Rasapoorna Foods Pvt. Ltd.</div>
            </div>
          </div>

          <div>
            <h1 className="rp-headline">
              One bright platform for{' '}
              <span className="rp-headline-accent">every branch, kitchen &amp;</span>{' '}
              counter
            </h1>
            <svg className="rp-underline-svg" viewBox="0 0 140 10" fill="none" aria-hidden="true">
              <path d="M2 7.5C40 2 96 1.5 138 6" stroke="#2f85e4" strokeWidth="3.2" strokeLinecap="round" />
            </svg>
          </div>

          <p className="rp-description">
            Fast, GST-ready billing, central kitchen production, batch-tracked stock transfers, catering
            advances, and balanced double-entry accounting — built for Rasapoorna Foods.
          </p>

          <div className="rp-features">
            <div className="rp-feature-pill">
              <div className="rp-feature-ico"><ShoppingCart size={17} /></div>
              <span>6-Counter POS &amp; Invoices</span>
            </div>
            <div className="rp-feature-pill">
              <div className="rp-feature-ico"><Box size={17} /></div>
              <span>Inventory &amp; Transfers</span>
            </div>
            <div className="rp-feature-pill">
              <div className="rp-feature-ico"><Calculator size={17} /></div>
              <span>Double-Entry Accounting</span>
            </div>
            <div className="rp-feature-pill">
              <div className="rp-feature-ico"><BarChart3 size={17} /></div>
              <span>GSTR-1 / 3B &amp; Analytics</span>
            </div>
          </div>

          <div className="rp-tagline">
            <span className="rp-tagline-text">{t.tagline}</span>
            <svg width="210" height="8" viewBox="0 0 210 8" fill="none" aria-hidden="true">
              <path d="M2 6C65 1.5 142 1 208 4.5" stroke="#1f76d6" strokeWidth="2.8" strokeLinecap="round" />
            </svg>
          </div>
        </section>

        {/* Right Floating Sign-In Card */}
        <section className="rp-card-col">
          <div className="rp-login-card">
            <div className="rp-card-emblem-row">
              <svg className="rp-card-emblem-wave" viewBox="0 0 360 20" fill="none" aria-hidden="true">
                <path d="M4 12C50 2 90 18 140 10" stroke="#c3defa" strokeWidth="3.5" strokeLinecap="round" />
                <path d="M220 10C270 18 310 2 356 12" stroke="#c3defa" strokeWidth="3.5" strokeLinecap="round" />
              </svg>
              <div className="rp-card-emblem">R</div>
            </div>

            <h2 className="rp-card-title">{t.welcome}</h2>
            <p className="rp-card-sub">{mode === 'admin' ? t.signInSub : t.posSub}</p>

            <div className="rp-mode-toggle" role="tablist" aria-label="Login type">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'admin'}
                className={`rp-mode-btn ${mode === 'admin' ? 'active' : ''}`}
                onClick={() => switchMode('admin')}
              >
                <ShieldCheck size={15} />
                Super Admin
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'pos'}
                className={`rp-mode-btn ${mode === 'pos' ? 'active' : ''}`}
                onClick={() => switchMode('pos')}
              >
                <KeyRound size={15} />
                POS PIN
              </button>
            </div>

            {displayError && (
              <div className="alert alert-error" style={{ marginBottom: 14 }} role="alert">
                <AlertCircle size={17} />
                <span>{displayError}</span>
              </div>
            )}

            {forgotInfo && (
              <div className="alert alert-info" style={{ marginBottom: 14 }}>
                <ShieldCheck size={17} />
                <span>For security, password resets are performed by your Super Admin in User Management.</span>
              </div>
            )}

            {mode === 'admin' ? (
              <form className="form-stack" onSubmit={handleAdminSubmit} noValidate>
                <div className="field">
                  <label className="field-label" htmlFor="admin-identifier">Username or Email</label>
                  <div className="input-icon-left">
                    <UserIcon size={16} />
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
                  <label className="field-label" htmlFor="admin-password">Password</label>
                  <div className="input-icon-left input-group">
                    <Lock size={16} />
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
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                </div>

                <div className="rp-remember-row">
                  <label className="rp-remember-label">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                    />
                    <span>{t.remember}</span>
                  </label>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => setForgotInfo((v) => !v)}
                  >
                    {t.forgot}
                  </button>
                </div>

                <button type="submit" className="btn btn-primary btn-block rp-submit-btn" disabled={submitting}>
                  {submitting ? <span className="spinner" /> : <LogIn size={17} />}
                  {submitting ? t.signingIn : t.signInBtn}
                </button>

                <div className="rp-or-row">or</div>
                <div className="rp-version-note">
                  <Cloud size={15} color="#2477d4" /> RasaPOS Cloud · v2.0
                </div>
              </form>
            ) : (
              <form className="form-stack" onSubmit={handlePosSubmit} noValidate>
                {posInputMode === 'counter' ? (
                  <div className="form-grid-2">
                    <div className="field">
                      <label className="field-label" htmlFor="pos-branch">Branch</label>
                      <select
                        id="pos-branch"
                        className="select"
                        value={selectedBranchId}
                        onChange={(e) => { setSelectedBranchId(e.target.value); setSelectedCounterId(''); }}
                        disabled={optionsLoading}
                      >
                        <option value="">{optionsLoading ? 'Loading…' : 'Select branch'}</option>
                        {branches.map((b) => <option key={b.id} value={b.id}>{b.branchName}</option>)}
                      </select>
                    </div>
                    <div className="field">
                      <label className="field-label" htmlFor="pos-counter">POS Counter</label>
                      <select
                        id="pos-counter"
                        className="select"
                        value={selectedCounterId}
                        onChange={(e) => setSelectedCounterId(e.target.value)}
                        disabled={!selectedBranchId}
                      >
                        <option value="">{selectedBranchId ? 'Select counter' : 'Select branch'}</option>
                        {branchCounters.map((c) => <option key={c.id} value={c.id}>{c.counterName}</option>)}
                      </select>
                    </div>
                  </div>
                ) : (
                  <div className="field">
                    <label className="field-label" htmlFor="pos-username">Cashier Username</label>
                    <div className="input-icon-left">
                      <Store size={16} />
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
                    onClick={() => { setPosInputMode((m) => (m === 'counter' ? 'username' : 'counter')); setError(''); }}
                  >
                    {posInputMode === 'counter' ? 'Sign in with cashier username instead' : 'Select branch & counter instead'}
                  </button>
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="pos-pin">Security PIN (4–6 digits)</label>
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
                    style={{ textAlign: 'center', letterSpacing: '0.25em', marginTop: 4 }}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="Type or tap PIN"
                    autoComplete="one-time-code"
                  />
                </div>

                <div className="pin-keypad" aria-label="Numeric PIN keypad">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                    <button key={digit} type="button" className="pin-key" onClick={() => handleKeyPress(digit)}>{digit}</button>
                  ))}
                  <button type="button" className="pin-key pin-key-action" onClick={() => { setPin(''); setError(''); }}>Clear</button>
                  <button type="button" className="pin-key" onClick={() => handleKeyPress('0')}>0</button>
                  <button type="button" className="pin-key pin-key-action" onClick={() => setPin((p) => p.slice(0, -1))} aria-label="Backspace">
                    <Delete size={17} style={{ display: 'inline', verticalAlign: 'middle' }} />
                  </button>
                </div>

                <button type="submit" className="btn btn-primary btn-block rp-submit-btn" disabled={submitting}>
                  {submitting && <span className="spinner" />}
                  {submitting ? 'Verifying PIN…' : 'Open POS Counter'}
                </button>
              </form>
            )}
          </div>
        </section>
      </main>

      {/* Bottom Stats Ribbon */}
      <footer className="rp-stats-bar">
        <div className="rp-stats-inner">
          <div className="rp-stats-group">
            <div className="rp-stat-item">
              <div className="rp-stat-ico"><Store size={18} /></div>
              <div>
                <div className="rp-stat-num">3</div>
                <div className="rp-stat-lbl">Sales Branches</div>
              </div>
            </div>
            <div className="rp-stat-item">
              <div className="rp-stat-ico"><MonitorSmartphone size={18} /></div>
              <div>
                <div className="rp-stat-num">6</div>
                <div className="rp-stat-lbl">POS Counters</div>
              </div>
            </div>
            <div className="rp-stat-item">
              <div className="rp-stat-ico"><Building2 size={18} /></div>
              <div>
                <div className="rp-stat-num">3</div>
                <div className="rp-stat-lbl">Brands</div>
              </div>
            </div>
            <div className="rp-stat-item">
              <div className="rp-stat-ico green"><ShieldCheck size={18} /></div>
              <div>
                <div className="rp-stat-lbl" style={{ color: 'inherit', fontWeight: 700, fontSize: '0.82rem' }}>
                  Trusted by<br />Rasapoorna Foods
                </div>
              </div>
            </div>
          </div>

          <div className="rp-footer-script">
            <span>{t.footerScript}</span>
            <svg width="160" height="7" viewBox="0 0 160 7" fill="none" aria-hidden="true">
              <path d="M2 5.5C50 1 110 1 158 4" stroke="#237fe2" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          </div>
        </div>
      </footer>
    </div>
  );
}
