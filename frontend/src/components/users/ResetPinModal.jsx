import { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import Modal from '../Modal';
import { PIN_REGEX } from '../../utils/validation';

export default function ResetPinModal({ isOpen, onClose, user, onSubmit }) {
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setPin('');
      setConfirmPin('');
      setError('');
    }
  }, [isOpen]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!PIN_REGEX.test(pin)) {
      setError('PIN must be 4 to 6 numeric digits.');
      return;
    }
    if (pin !== confirmPin) {
      setError('PIN confirmation does not match.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      await onSubmit(user.id, pin);
      onClose();
    } catch (err) {
      setError(err.message || 'Unable to reset PIN.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Reset PIN — ${user?.fullName || ''}`}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button type="submit" form="reset-pin-form" className="btn btn-primary" disabled={submitting}>
            {submitting && <span className="spinner" />}
            Reset PIN
          </button>
        </>
      }
    >
      <form id="reset-pin-form" className="form-stack" onSubmit={handleSubmit} noValidate>
        <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
          Assign a new 4–6 digit PIN for <strong>{user?.username}</strong>. Any active sessions for this user will be
          signed out immediately.
        </p>

        {error && (
          <div className="alert alert-error">
            <AlertCircle size={17} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        <div className="field">
          <label className="field-label" htmlFor="rp-new-pin">
            New PIN
          </label>
          <input
            id="rp-new-pin"
            type="password"
            inputMode="numeric"
            maxLength={6}
            className="input"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="Enter 4–6 digits"
            autoComplete="new-password"
          />
        </div>

        <div className="field">
          <label className="field-label" htmlFor="rp-confirm-pin">
            Confirm New PIN
          </label>
          <input
            id="rp-confirm-pin"
            type="password"
            inputMode="numeric"
            maxLength={6}
            className="input"
            value={confirmPin}
            onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="Re-enter PIN"
            autoComplete="new-password"
          />
        </div>
      </form>
    </Modal>
  );
}
