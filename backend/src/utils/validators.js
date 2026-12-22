const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,50}$/;
const PHONE_REGEX = /^[0-9+\-\s()]{7,20}$/;
const PIN_REGEX = /^\d{4,6}$/;

function isStrongPassword(password) {
  if (typeof password !== 'string') return false;
  if (password.length < 8 || password.length > 128) return false;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /\d/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);
  return hasUpper && hasLower && hasDigit && hasSpecial;
}

function normalizeString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function parsePositiveInt(value) {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

function validateAdminLogin(body = {}) {
  const errors = [];
  const identifier = normalizeString(body.identifier || body.username || body.email);
  const password = typeof body.password === 'string' ? body.password : '';

  if (!identifier) {
    errors.push({ field: 'identifier', message: 'Username or email is required.' });
  }
  if (!password) {
    errors.push({ field: 'password', message: 'Password is required.' });
  }
  return errors;
}

function validatePosLogin(body = {}) {
  const errors = [];
  const pin = typeof body.pin === 'string' ? body.pin.trim() : String(body.pin ?? '').trim();
  const username = normalizeString(body.username);
  const branchId = body.branch_id !== undefined && body.branch_id !== '' ? parsePositiveInt(body.branch_id) : null;
  const posCounterId =
    body.pos_counter_id !== undefined && body.pos_counter_id !== ''
      ? parsePositiveInt(body.pos_counter_id)
      : null;

  if (!username && (!branchId || !posCounterId)) {
    errors.push({
      field: 'counter',
      message: 'Select your branch and POS counter, or enter your cashier username.',
    });
  }
  if (body.branch_id !== undefined && body.branch_id !== '' && !branchId) {
    errors.push({ field: 'branch_id', message: 'Invalid branch selected.' });
  }
  if (body.pos_counter_id !== undefined && body.pos_counter_id !== '' && !posCounterId) {
    errors.push({ field: 'pos_counter_id', message: 'Invalid POS counter selected.' });
  }
  if (!PIN_REGEX.test(pin)) {
    errors.push({ field: 'pin', message: 'PIN must be 4 to 6 digits.' });
  }
  return errors;
}

function validateCreateUser(body = {}) {
  const errors = [];
  const fullName = normalizeString(body.full_name);
  const username = normalizeString(body.username);
  const email = normalizeString(body.email);
  const phone = normalizeString(body.phone);
  const roleId = parsePositiveInt(body.role_id);

  if (!fullName || fullName.length < 2 || fullName.length > 150) {
    errors.push({ field: 'full_name', message: 'Full name must be between 2 and 150 characters.' });
  }
  if (!USERNAME_REGEX.test(username)) {
    errors.push({
      field: 'username',
      message: 'Username must be 3–50 characters using letters, numbers, dots, underscores, or hyphens.',
    });
  }
  if (email && !EMAIL_REGEX.test(email)) {
    errors.push({ field: 'email', message: 'Please provide a valid email address.' });
  }
  if (phone && !PHONE_REGEX.test(phone)) {
    errors.push({ field: 'phone', message: 'Please provide a valid phone number.' });
  }
  if (!roleId) {
    errors.push({ field: 'role_id', message: 'A valid role is required.' });
  }
  if (body.branch_id !== undefined && body.branch_id !== null && body.branch_id !== '' && !parsePositiveInt(body.branch_id)) {
    errors.push({ field: 'branch_id', message: 'Invalid branch ID.' });
  }
  if (
    body.pos_counter_id !== undefined &&
    body.pos_counter_id !== null &&
    body.pos_counter_id !== '' &&
    !parsePositiveInt(body.pos_counter_id)
  ) {
    errors.push({ field: 'pos_counter_id', message: 'Invalid POS counter ID.' });
  }
  if (body.password !== undefined && body.password !== '' && !isStrongPassword(body.password)) {
    errors.push({
      field: 'password',
      message: 'Password must be at least 8 characters with uppercase, lowercase, number, and special character.',
    });
  }
  if (body.pin !== undefined && body.pin !== '' && !PIN_REGEX.test(String(body.pin).trim())) {
    errors.push({ field: 'pin', message: 'PIN must be 4 to 6 numeric digits.' });
  }
  if (body.is_active !== undefined && typeof body.is_active !== 'boolean') {
    errors.push({ field: 'is_active', message: 'Account status must be a boolean.' });
  }
  return errors;
}

function validateUpdateUser(body = {}) {
  const errors = [];
  const fullName = normalizeString(body.full_name);
  const username = normalizeString(body.username);
  const email = normalizeString(body.email);
  const phone = normalizeString(body.phone);
  const roleId = parsePositiveInt(body.role_id);

  if (body.full_name !== undefined && (!fullName || fullName.length < 2 || fullName.length > 150)) {
    errors.push({ field: 'full_name', message: 'Full name must be between 2 and 150 characters.' });
  }
  if (body.username !== undefined && !USERNAME_REGEX.test(username)) {
    errors.push({
      field: 'username',
      message: 'Username must be 3–50 characters using letters, numbers, dots, underscores, or hyphens.',
    });
  }
  if (body.email !== undefined && email !== '' && !EMAIL_REGEX.test(email)) {
    errors.push({ field: 'email', message: 'Please provide a valid email address.' });
  }
  if (body.phone !== undefined && phone !== '' && !PHONE_REGEX.test(phone)) {
    errors.push({ field: 'phone', message: 'Please provide a valid phone number.' });
  }
  if (body.role_id !== undefined && !roleId) {
    errors.push({ field: 'role_id', message: 'A valid role is required.' });
  }
  if (body.branch_id !== undefined && body.branch_id !== null && body.branch_id !== '' && !parsePositiveInt(body.branch_id)) {
    errors.push({ field: 'branch_id', message: 'Invalid branch ID.' });
  }
  if (
    body.pos_counter_id !== undefined &&
    body.pos_counter_id !== null &&
    body.pos_counter_id !== '' &&
    !parsePositiveInt(body.pos_counter_id)
  ) {
    errors.push({ field: 'pos_counter_id', message: 'Invalid POS counter ID.' });
  }
  if (body.is_active !== undefined && typeof body.is_active !== 'boolean') {
    errors.push({ field: 'is_active', message: 'Account status must be a boolean.' });
  }
  return errors;
}

function validateStatusUpdate(body = {}) {
  const errors = [];
  if (typeof body.is_active !== 'boolean') {
    errors.push({ field: 'is_active', message: 'is_active must be true or false.' });
  }
  return errors;
}

function validateResetPin(body = {}) {
  const errors = [];
  const pin = String(body.pin ?? '').trim();
  if (!PIN_REGEX.test(pin)) {
    errors.push({ field: 'pin', message: 'PIN must be 4 to 6 numeric digits.' });
  }
  return errors;
}

function validateResetPassword(body = {}) {
  const errors = [];
  if (!isStrongPassword(body.password)) {
    errors.push({
      field: 'password',
      message: 'Password must be at least 8 characters with uppercase, lowercase, number, and special character.',
    });
  }
  return errors;
}

module.exports = {
  EMAIL_REGEX,
  USERNAME_REGEX,
  PHONE_REGEX,
  PIN_REGEX,
  isStrongPassword,
  normalizeString,
  parsePositiveInt,
  validateAdminLogin,
  validatePosLogin,
  validateCreateUser,
  validateUpdateUser,
  validateStatusUpdate,
  validateResetPin,
  validateResetPassword,
};
