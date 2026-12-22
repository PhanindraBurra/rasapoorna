const { query } = require('../config/db');
const env = require('../config/env');
const { verifySessionToken, hashTokenId } = require('../utils/crypto');
const { sendError } = require('../utils/response');

function extractToken(req) {
  if (req.cookies && req.cookies[env.auth.cookieName]) {
    return req.cookies[env.auth.cookieName];
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  return null;
}

async function authenticate(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) {
      return sendError(res, 401, 'Authentication required. Please log in.');
    }

    let decoded;
    try {
      decoded = verifySessionToken(token);
    } catch (err) {
      const msg =
        err.name === 'TokenExpiredError'
          ? 'Your session has expired. Please log in again.'
          : 'Invalid authentication session. Please log in again.';
      return sendError(res, 401, msg);
    }

    const userId = Number.parseInt(decoded.sub, 10);
    if (!Number.isInteger(userId) || !decoded.jti) {
      return sendError(res, 401, 'Invalid authentication session.');
    }

    const tokenIdHash = hashTokenId(decoded.jti);

    const sessionResult = await query(
      `
      SELECT
        s.id AS session_id,
        s.token_id_hash,
        s.expires_at,
        s.revoked_at,
        u.id,
        u.full_name,
        u.username,
        u.email,
        u.phone,
        u.is_active,
        u.role_id,
        r.role_name,
        r.display_name AS role_display_name,
        u.branch_id,
        b.branch_name,
        b.branch_code,
        u.pos_counter_id,
        c.counter_name AS pos_counter_name,
        c.counter_code AS pos_counter_code
      FROM user_sessions s
      JOIN users u ON u.id = s.user_id
      JOIN roles r ON r.id = u.role_id
      LEFT JOIN branches b ON b.id = u.branch_id
      LEFT JOIN pos_counters c ON c.id = u.pos_counter_id
      WHERE s.token_id_hash = $1
        AND s.user_id = $2
      `,
      [tokenIdHash, userId]
    );

    if (sessionResult.rows.length === 0) {
      return sendError(res, 401, 'Session not found. Please log in again.');
    }

    const row = sessionResult.rows[0];
    if (row.revoked_at) {
      return sendError(res, 401, 'Session has been logged out. Please log in again.');
    }
    if (new Date(row.expires_at) <= new Date()) {
      return sendError(res, 401, 'Your session has expired. Please log in again.');
    }
    if (!row.is_active) {
      return sendError(res, 403, 'Your account has been deactivated. Contact the administrator.');
    }

    const permResult = await query(
      `
      SELECT p.permission_name
      FROM role_permissions rp
      JOIN permissions p ON p.id = rp.permission_id
      WHERE rp.role_id = $1
      ORDER BY p.permission_name ASC
      `,
      [row.role_id]
    );

    req.session = {
      id: row.session_id,
      tokenIdHash: row.token_id_hash,
      expiresAt: row.expires_at,
    };

    // Standardized context contract for Module 1 and all future modules
    // (POS Billing, Inventory, Production, Stock Transfers, Catering, Accounting, GST Reports)
    req.user = {
      id: row.id,
      fullName: row.full_name,
      username: row.username,
      email: row.email,
      phone: row.phone,
      roleId: row.role_id,
      role: row.role_name,
      roleDisplayName: row.role_display_name,
      branchId: row.branch_id,
      branchCode: row.branch_code,
      branchName: row.branch_name,
      posCounterId: row.pos_counter_id,
      posCounterCode: row.pos_counter_code,
      posCounterName: row.pos_counter_name,
      isActive: row.is_active,
      permissions: permResult.rows.map((p) => p.permission_name),
    };

    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  authenticate,
  extractToken,
};
