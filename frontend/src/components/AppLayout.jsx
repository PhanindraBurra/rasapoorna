import { useEffect, useRef, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  LogOut,
  Menu,
  X,
  Store,
  Receipt,
  Package,
  ChefHat,
  Barcode,
  Truck,
  BookOpen,
  FileSpreadsheet,
  Building2,
  UtensilsCrossed,
  Search,
  Calendar,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { posService } from '../services/posService';
import { getInitials, formatMoney } from '../utils/validation';
import '../styles/dashboard-bi.css';

export default function AppLayout({ title, children }) {
  const { user, logout, hasPermission } = useAuth();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [quickSearch, setQuickSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchResults, setSearchResults] = useState({ products: [], bills: [] });
  const [searching, setSearching] = useState(false);
  const searchInputRef = useRef(null);
  const searchWrapRef = useRef(null);

  // Ctrl+K / Cmd+K focuses global quick search; Esc closes
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
      }
    };
    const onClickOut = (e) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target)) {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClickOut);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClickOut);
    };
  }, []);

  // Debounced live search across products & invoices
  useEffect(() => {
    const q = quickSearch.trim();
    if (!q || q.length < 2) {
      setSearchResults({ products: [], bills: [] });
      setSearching(false);
      return;
    }
    let active = true;
    setSearching(true);
    const t = setTimeout(() => {
      Promise.all([
        posService.listProducts({ search: q }).catch(() => ({ data: { products: [] } })),
        posService.listBills({ search: q }).catch(() => ({ data: { bills: [] } })),
      ])
        .then(([pRes, bRes]) => {
          if (!active) return;
          setSearchResults({
            products: (pRes.data?.products || []).slice(0, 5),
            bills: (bRes.data?.bills || []).slice(0, 5),
          });
        })
        .finally(() => { if (active) setSearching(false); });
    }, 220);
    return () => { active = false; clearTimeout(t); };
  }, [quickSearch]);

  const canManageUsers = hasPermission('users:view');
  const canUsePos = hasPermission('pos:billing') || hasPermission('pos:view_all_branches');
  const canUseCatering = hasPermission('catering:view');
  const canUseAccounting = hasPermission('accounting:view');
  const canUseInventory = hasPermission('inventory:view');
  const canUseProduction = hasPermission('production:view');
  const canUseBarcodes = hasPermission('barcodes:view');
  const canUseTransfers = hasPermission('transfers:view');
  const canUseGst = hasPermission('gst:view');

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="app-shell">
      <div
        className={`sidebar-overlay ${sidebarOpen ? 'open' : ''}`}
        onClick={() => setSidebarOpen(false)}
      />

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <div className="brand-mark brand-mark-sm">R</div>
          <div>
            <div className="sidebar-brand-name">RasaPOS Cloud</div>
            <div className="sidebar-brand-sub">Rasapoorna Foods</div>
          </div>
          <button
            type="button"
            className="btn-ghost"
            style={{ marginLeft: 'auto', display: sidebarOpen ? 'flex' : 'none', color: 'var(--text-primary)', padding: 6, border: 'none', borderRadius: 8, cursor: 'pointer' }}
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="sidebar-nav">
          <div className="sidebar-section-label">Core</div>
          <NavLink
            to="/dashboard"
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            onClick={() => setSidebarOpen(false)}
          >
            <LayoutDashboard size={18} />
            <span>Dashboard</span>
          </NavLink>

          {canManageUsers && (
            <NavLink
              to="/users"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              onClick={() => setSidebarOpen(false)}
            >
              <Users size={18} />
              <span>User Management</span>
            </NavLink>
          )}

          <div className="sidebar-section-label" style={{ marginTop: 10 }}>
            Operations
          </div>
          {canUsePos && (
            <NavLink
              to="/pos"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              onClick={() => setSidebarOpen(false)}
            >
              <Receipt size={18} />
              <span>POS Billing</span>
            </NavLink>
          )}
          {canUseCatering && (
            <NavLink
              to="/catering"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              onClick={() => setSidebarOpen(false)}
            >
              <UtensilsCrossed size={18} />
              <span>Catering</span>
            </NavLink>
          )}
          {canUseAccounting && (
            <NavLink
              to="/accounting"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              onClick={() => setSidebarOpen(false)}
            >
              <BookOpen size={18} />
              <span>Accounting</span>
            </NavLink>
          )}
          {canUseInventory && (
            <NavLink
              to="/inventory"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              onClick={() => setSidebarOpen(false)}
            >
              <Package size={18} />
              <span>Inventory &amp; Purchases</span>
            </NavLink>
          )}
          {canUseProduction && (
            <NavLink
              to="/production"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              onClick={() => setSidebarOpen(false)}
            >
              <ChefHat size={18} />
              <span>Production Kitchen</span>
            </NavLink>
          )}
          {canUseBarcodes && (
            <NavLink
              to="/barcodes"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              onClick={() => setSidebarOpen(false)}
            >
              <Barcode size={18} />
              <span>Barcode Labels</span>
            </NavLink>
          )}
          {canUseTransfers && (
            <NavLink
              to="/transfers"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              onClick={() => setSidebarOpen(false)}
            >
              <Truck size={18} />
              <span>Stock Transfers</span>
            </NavLink>
          )}
          {canUseGst && (
            <NavLink
              to="/gst-reports"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              onClick={() => setSidebarOpen(false)}
            >
              <FileSpreadsheet size={18} />
              <span>GST &amp; Reports</span>
            </NavLink>
          )}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-promo">
            <strong>Smart Business, Better Tomorrow</strong>
            <span>RasaPOS Cloud · v2.0</span>
          </div>
          <div className="sidebar-user">
            <div className="user-avatar user-avatar-dark">{getInitials(user?.fullName)}</div>
            <div className="sidebar-user-meta">
              <div className="sidebar-user-name">{user?.fullName}</div>
              <div className="sidebar-user-role">{user?.roleDisplayName || user?.role}</div>
            </div>
          </div>
          <button type="button" className="sidebar-logout" onClick={handleLogout}>
            <LogOut size={16} />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
            >
              <Menu size={20} />
            </button>
            <h1 className="topbar-title">{title}</h1>
          </div>

          <div className="topbar-search" ref={searchWrapRef}>
            <Search size={15} />
            <input
              ref={searchInputRef}
              type="text"
              className="topbar-search-input"
              placeholder="Search invoices, items, customers…"
              value={quickSearch}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => { setQuickSearch(e.target.value); setSearchOpen(true); }}
            />
            <span className="topbar-kbd">Ctrl+K</span>

            {searchOpen && quickSearch.trim().length >= 2 && (
              <div className="topbar-search-dropdown">
                {searching ? (
                  <div className="topbar-search-empty">Searching…</div>
                ) : searchResults.products.length === 0 && searchResults.bills.length === 0 ? (
                  <div className="topbar-search-empty">No matching products or invoices.</div>
                ) : (
                  <>
                    {searchResults.products.length > 0 && (
                      <div className="topbar-search-group">
                        <div className="topbar-search-heading">Products</div>
                        {searchResults.products.map((p) => (
                          <button
                            key={`p-${p.id}`}
                            type="button"
                            className="topbar-search-item"
                            onClick={() => { setSearchOpen(false); setQuickSearch(''); navigate('/pos'); }}
                          >
                            <span><strong>{p.productName}</strong> <small>({p.productCode})</small></span>
                            <span className="money">{formatMoney(p.sellingPrice)}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.bills.length > 0 && (
                      <div className="topbar-search-group">
                        <div className="topbar-search-heading">Invoices</div>
                        {searchResults.bills.map((b) => (
                          <button
                            key={`b-${b.id}`}
                            type="button"
                            className="topbar-search-item"
                            onClick={() => { setSearchOpen(false); setQuickSearch(''); navigate('/pos'); }}
                          >
                            <span><strong>{b.invoiceNumber}</strong> <small>· {b.customerName}</small></span>
                            <span className="money">{formatMoney(b.grandTotal)}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="topbar-right">
            {user?.branchName ? (
              <span className="badge badge-neutral">
                <Store size={13} />
                {user.branchName}
                {user.posCounterName ? ` · ${user.posCounterName}` : ''}
              </span>
            ) : (
              <span className="badge badge-brand">
                <Building2 size={13} />
                All Branches
              </span>
            )}
            <span className="badge badge-neutral" style={{ display: 'inline-flex' }}>
              <Calendar size={12} />
              {new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
            </span>
          </div>
        </header>

        <main className="page-content">{children}</main>
      </div>
    </div>
  );
}
