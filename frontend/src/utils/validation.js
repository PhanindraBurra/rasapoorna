export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,50}$/;
export const PHONE_REGEX = /^[0-9+\-\s()]{7,20}$/;
export const PIN_REGEX = /^\d{4,6}$/;

export function isStrongPassword(password) {
  if (typeof password !== 'string') return false;
  if (password.length < 8 || password.length > 128) return false;
  return /[A-Z]/.test(password) && /[a-z]/.test(password) && /\d/.test(password) && /[^A-Za-z0-9]/.test(password);
}

export function getInitials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatDateTime(isoString) {
  if (!isoString) return 'Never';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDate(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatMoney(val) {
  const n = Number(val || 0);
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function amountToWordsINR(amount) {
  const num = Math.round(Math.abs(Number(amount || 0)) * 100);
  const rupees = Math.floor(num / 100);
  const paise = num % 100;
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const twoDigits = (n) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`);
  const convert = (n) => {
    if (n === 0) return 'Zero';
    let out = '';
    const cr = Math.floor(n / 10000000);
    if (cr) { out += `${convert(cr)} Crore `; n %= 10000000; }
    const lk = Math.floor(n / 100000);
    if (lk) { out += `${twoDigits(lk)} Lakh `; n %= 100000; }
    const th = Math.floor(n / 1000);
    if (th) { out += `${twoDigits(th)} Thousand `; n %= 1000; }
    const hu = Math.floor(n / 100);
    if (hu) { out += `${ones[hu]} Hundred `; n %= 100; }
    if (n) out += `${twoDigits(n)} `;
    return out.trim();
  };
  let res = `Rupees ${convert(rupees)}`;
  if (paise > 0) res += ` and ${twoDigits(paise)} Paise`;
  return `${res} Only`;
}
