/**
 * Monetary and quantity rounding utilities.
 * Uses integer paise comparisons to prevent floating-point balance errors.
 */
function roundMoney(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function toPaise(value) {
  return Math.round(roundMoney(value) * 100);
}

function fromPaise(paise) {
  return paise / 100;
}

function roundQty(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 1000) / 1000;
}

function formatDateYMD(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

module.exports = {
  roundMoney,
  toPaise,
  fromPaise,
  roundQty,
  formatDateYMD,
};
