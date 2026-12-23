import { Link } from 'react-router-dom';
import { ShieldAlert, ArrowLeft } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function UnauthorizedPage() {
  const { user } = useAuth();

  return (
    <div className="full-center" style={{ padding: 24 }}>
      <div className="card" style={{ maxWidth: 440, width: '100%', padding: 32, textAlign: 'center' }}>
        <div
          className="stat-icon"
          style={{
            margin: '0 auto 16px',
            background: 'var(--danger-bg)',
            color: 'var(--danger-text)',
            width: 56,
            height: 56,
          }}
        >
          <ShieldAlert size={28} />
        </div>
        <h1 style={{ margin: '0 0 8px', fontSize: '1.45rem' }}>Access Denied</h1>
        <p style={{ margin: '0 0 22px', color: 'var(--text-secondary)', fontSize: '0.94rem' }}>
          Your current role (<strong>{user?.roleDisplayName || user?.role || 'Guest'}</strong>) does not have permission
          to view this page. Contact a Super Admin if you need access.
        </p>
        <Link to="/dashboard" className="btn btn-primary">
          <ArrowLeft size={16} />
          Return to Dashboard
        </Link>
      </div>
    </div>
  );
}
