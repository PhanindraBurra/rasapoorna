import { useEffect, useState } from 'react';
import { Clock, AlertCircle } from 'lucide-react';
import Modal from '../Modal';
import { userService } from '../../services/userService';
import { formatDateTime } from '../../utils/validation';

function badgeForActivity(type = '') {
  if (type.includes('SUCCESS') || type.includes('ACTIVATED') || type.includes('CREATED') || type.includes('BOOTSTRAPPED')) {
    return 'badge-success';
  }
  if (type.includes('FAILED') || type.includes('LOCKED') || type.includes('DENIED') || type.includes('DEACTIVATED') || type.includes('BLOCKED')) {
    return 'badge-danger';
  }
  if (type.includes('RESET')) {
    return 'badge-warning';
  }
  return 'badge-neutral';
}

export default function UserActivityModal({ isOpen, onClose, user }) {
  const [activities, setActivities] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen || !user) return;
    let active = true;
    setLoading(true);
    setError('');
    userService
      .getActivity(user.id, { limit: 25 })
      .then((res) => {
        if (active) setActivities(res.data?.activities || []);
      })
      .catch((err) => {
        if (active) setError(err.message || 'Unable to load activity logs.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, user]);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Activity Log — ${user?.fullName || ''}`}
      footer={
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Close
        </button>
      }
    >
      {user && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            padding: '10px 14px',
            background: 'var(--bg-subtle)',
            borderRadius: 'var(--radius-md)',
            marginBottom: 16,
            fontSize: '0.84rem',
          }}
        >
          <span>
            <strong>Last Login:</strong> {formatDateTime(user.lastLoginAt)}
          </span>
          <span>
            <strong>Status:</strong> {user.isActive ? 'Active' : 'Inactive'}
          </span>
        </div>
      )}

      {loading && (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 28 }}>
          <div className="spinner spinner-dark spinner-lg" />
        </div>
      )}

      {!loading && error && (
        <div className="alert alert-error">
          <AlertCircle size={17} />
          <span>{error}</span>
        </div>
      )}

      {!loading && !error && activities.length === 0 && (
        <div className="empty-state" style={{ padding: 28 }}>
          <Clock size={26} />
          <p>No activity recorded for this user yet.</p>
        </div>
      )}

      {!loading && !error && activities.length > 0 && (
        <div className="activity-list">
          {activities.map((item) => (
            <div className="activity-item" key={item.id}>
              <div>
                <span className={`badge ${badgeForActivity(item.activityType)}`}>
                  {item.activityType.replace(/_/g, ' ')}
                </span>
                <p className="activity-desc">{item.description}</p>
              </div>
              <div className="activity-time">{formatDateTime(item.createdAt)}</div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
