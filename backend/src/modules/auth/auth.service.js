const { query, withTransaction } = require('../../config/db');
const env = require('../../config/env');
const AppError = require('../../utils/errors');
const {
  verifyPassword,
  verifyPin,
  generateTokenId,
  hashTokenId,
  signSessionToken,
} = require('../../utils/crypto');
const { logActivity } = require('../../utils/activityLogger');
const { parsePositiveInt, normalizeString } = require('../../utils/validators');

const SAFE_USER_SELECT = `
  u.id,
  u.full_name,
  u.username,
  u.email,
  u.phone,
  u.is_active,
  u.failed_login_attempts,
  u.locked_until,
  u.last_login_at,
  u.created_at,
  u.updated_at,
  u.role_id,
  r.role_name,
  r.display_name AS role_display_name,
  u.branch_id,
  b.branch_name,
  b.branch_code,
  u.pos_counter_id,
  c.counter_name AS pos_counter_name,
  c.counter_code AS pos_counter_code
`;

function formatUserResponse(row, permissions = []) {
  return {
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
    lastLoginAt: row.last_login_at,
    permissions,
  };
}

async function getRolePermissions(roleId) {
  const result = await query(
    `
    SELECT p.permission_name
    FROM role_permissions rp
    JOIN permissions p ON p.id = rp.permission_id
    WHERE rp.role_id = $1
    ORDER BY p.permission_name ASC
    `,
    [roleId]
  );
  return result.rows.map((r) => r.permission_name);
}

async function recordFailedAttempt(userRow, ipAddress, reasonType) {
  const nextAttempts = (userRow.failed_login_attempts || 0) + 1;
  const shouldLock = nextAttempts >= env.auth.maxFailedAttempts;
  const lockedUntil = shouldLock
    ? new Date(Date.now() + env.auth.lockoutMinutes * 60 * 1000)
    : null;

  await query(
    `
    UPDATE users
    SET failed_login_attempts = $1,
        locked_until = $2
    WHERE id = $3
    `,
    [nextAttempts, lockedUntil, userRow.id]
  );

  await logActivity({
    userId: userRow.id,
    actorUserId: userRow.id,
    activityType: shouldLock ? 'ACCOUNT_LOCKED' : reasonType,
    description: shouldLock
      ? `Account temporarily locked for ${env.auth.lockoutMinutes} minutes after ${nextAttempts} failed login attempts.`
      : `Failed login attempt (${nextAttempts}/${env.auth.maxFailedAttempts}).`,
    ipAddress,
  });

  return shouldLock;
}

async function createSessionForUser(userRow, { ipAddress, userAgent, loginMethod }) {
  const jti = generateTokenId();
  const tokenIdHash = hashTokenId(jti);
  const expiresAt = new Date(Date.now() + env.auth.jwtExpiresInMs);

  await withTransaction(async (client) => {
    await client.query(
      `
      UPDATE users
      SET failed_login_attempts = 0,
          locked_until = NULL,
          last_login_at = NOW()
      WHERE id = $1
      `,
      [userRow.id]
    );

    await client.query(
      `
      INSERT INTO user_sessions (user_id, token_id_hash, ip_address, user_agent, expires_at)
      VALUES ($1, $2, $3, $4, $5)
      `,
      [userRow.id, tokenIdHash, ipAddress || null, userAgent ? String(userAgent).slice(0, 500) : null, expiresAt]
    );

    await logActivity(
      {
        userId: userRow.id,
        actorUserId: userRow.id,
        activityType: 'LOGIN_SUCCESS',
        description: `User logged in via ${loginMethod}.`,
        ipAddress,
      },
      client
    );
  });

  const token = signSessionToken({
    userId: userRow.id,
    role: userRow.role_name,
    jti,
  });

  const permissions = await getRolePermissions(userRow.role_id);

  return {
    token,
    expiresAt,
    user: formatUserResponse(userRow, permissions),
  };
}

function checkAccountLocked(userRow) {
  if (userRow.locked_until && new Date(userRow.locked_until) > new Date()) {
    const minutesLeft = Math.max(
      1,
      Math.ceil((new Date(userRow.locked_until).getTime() - Date.now()) / 60000)
    );
    throw new AppError(
      423,
      `Account is temporarily locked due to too many failed attempts. Try again in ${minutesLeft} minute(s).`
    );
  }
}

async function adminLogin({ identifier, password, ipAddress, userAgent }) {
  const cleanIdentifier = normalizeString(identifier);

  const result = await query(
    `
    SELECT ${SAFE_USER_SELECT}, u.password_hash
    FROM users u
    JOIN roles r ON r.id = u.role_id
    LEFT JOIN branches b ON b.id = u.branch_id
    LEFT JOIN pos_counters c ON c.id = u.pos_counter_id
    WHERE LOWER(u.username) = LOWER($1)
       OR (u.email IS NOT NULL AND LOWER(u.email) = LOWER($1))
    LIMIT 1
    `,
    [cleanIdentifier]
  );

  if (result.rows.length === 0) {
    await logActivity({
      userId: null,
      actorUserId: null,
      activityType: 'LOGIN_FAILED',
      description: 'Failed admin login attempt with unrecognized username/email.',
      ipAddress,
    });
    throw new AppError(401, 'Invalid username/email or password.');
  }

  const userRow = result.rows[0];

  if (!userRow.is_active) {
    await logActivity({
      userId: userRow.id,
      actorUserId: userRow.id,
      activityType: 'LOGIN_BLOCKED_INACTIVE',
      description: 'Blocked admin login attempt for deactivated account.',
      ipAddress,
    });
    throw new AppError(403, 'Your account is inactive or disabled. Please contact the administrator.');
  }

  if (userRow.role_name === 'POS_CASHIER' || !userRow.password_hash) {
    await logActivity({
      userId: userRow.id,
      actorUserId: userRow.id,
      activityType: 'LOGIN_BLOCKED_ROLE',
      description: 'POS account attempted password-based admin login.',
      ipAddress,
    });
    throw new AppError(403, 'This account must sign in using the POS PIN login option.');
  }

  checkAccountLocked(userRow);

  const passwordValid = await verifyPassword(password, userRow.password_hash);
  if (!passwordValid) {
    const locked = await recordFailedAttempt(userRow, ipAddress, 'LOGIN_FAILED');
    if (locked) {
      throw new AppError(
        423,
        `Too many failed attempts. Account locked for ${env.auth.lockoutMinutes} minute(s).`
      );
    }
    throw new AppError(401, 'Invalid username/email or password.');
  }

  return createSessionForUser(userRow, {
    ipAddress,
    userAgent,
    loginMethod: 'admin password',
  });
}

async function posLogin({ username, branchId, posCounterId, pin, ipAddress, userAgent }) {
  const cleanUsername = normalizeString(username);
  const parsedBranchId = parsePositiveInt(branchId);
  const parsedCounterId = parsePositiveInt(posCounterId);
  const cleanPin = String(pin ?? '').trim();

  // Mode 1: Username + PIN (optionally validated against selected branch & counter)
  if (cleanUsername) {
    const result = await query(
      `
      SELECT ${SAFE_USER_SELECT}, u.pin_hash
      FROM users u
      JOIN roles r ON r.id = u.role_id
      LEFT JOIN branches b ON b.id = u.branch_id
      LEFT JOIN pos_counters c ON c.id = u.pos_counter_id
      WHERE LOWER(u.username) = LOWER($1)
      LIMIT 1
      `,
      [cleanUsername]
    );

    if (result.rows.length === 0) {
      await logActivity({
        userId: null,
        actorUserId: null,
        activityType: 'POS_LOGIN_FAILED',
        description: 'Failed POS PIN login attempt with unrecognized cashier username.',
        ipAddress,
      });
      throw new AppError(401, 'Invalid cashier credentials or PIN.');
    }

    const userRow = result.rows[0];

    if (userRow.role_name !== 'POS_CASHIER') {
      throw new AppError(403, 'Administrators must sign in using the Admin login option.');
    }

    if (!userRow.is_active) {
      await logActivity({
        userId: userRow.id,
        actorUserId: userRow.id,
        activityType: 'POS_LOGIN_BLOCKED_INACTIVE',
        description: 'Blocked POS login attempt for deactivated account.',
        ipAddress,
      });
      throw new AppError(403, 'Your account is inactive or disabled. Contact the administrator.');
    }

    checkAccountLocked(userRow);

    // Verify PIN first so attackers can't enumerate branch assignments without a valid PIN
    const pinValid = await verifyPin(cleanPin, userRow.pin_hash);
    if (!pinValid) {
      const locked = await recordFailedAttempt(userRow, ipAddress, 'POS_LOGIN_FAILED');
      if (locked) {
        throw new AppError(
          423,
          `Too many failed PIN attempts. Account locked for ${env.auth.lockoutMinutes} minute(s).`
        );
      }
      throw new AppError(401, 'Invalid cashier credentials or PIN.');
    }

    // Enforce assigned branch & counter restrictions
    if (parsedBranchId && userRow.branch_id !== parsedBranchId) {
      await logActivity({
        userId: userRow.id,
        actorUserId: userRow.id,
        activityType: 'POS_LOGIN_BRANCH_DENIED',
        description: `Cashier attempted login on unauthorized branch ID ${parsedBranchId}.`,
        ipAddress,
      });
      throw new AppError(403, 'Access denied. You are not assigned to the selected branch.');
    }

    if (parsedCounterId && userRow.pos_counter_id !== parsedCounterId) {
      await logActivity({
        userId: userRow.id,
        actorUserId: userRow.id,
        activityType: 'POS_LOGIN_COUNTER_DENIED',
        description: `Cashier attempted login on unauthorized POS counter ID ${parsedCounterId}.`,
        ipAddress,
      });
      throw new AppError(403, 'Access denied. You are not assigned to the selected POS counter.');
    }

    if (!userRow.branch_id || !userRow.pos_counter_id) {
      throw new AppError(403, 'No branch or POS counter is assigned to this account. Contact the administrator.');
    }

    return createSessionForUser(userRow, {
      ipAddress,
      userAgent,
      loginMethod: `POS PIN (${userRow.branch_name} - ${userRow.pos_counter_name})`,
    });
  }

  // Mode 2: Branch + POS Counter + PIN
  const counterCheck = await query(
    `
    SELECT c.id, c.branch_id, c.is_active AS counter_active, b.is_active AS branch_active
    FROM pos_counters c
    JOIN branches b ON b.id = c.branch_id
    WHERE c.id = $1 AND c.branch_id = $2
    `,
    [parsedCounterId, parsedBranchId]
  );

  if (counterCheck.rows.length === 0) {
    throw new AppError(400, 'Selected POS counter does not belong to the selected branch.');
  }
  if (!counterCheck.rows[0].branch_active || !counterCheck.rows[0].counter_active) {
    throw new AppError(403, 'The selected branch or POS counter is currently inactive.');
  }

  const assignedUsersResult = await query(
    `
    SELECT ${SAFE_USER_SELECT}, u.pin_hash
    FROM users u
    JOIN roles r ON r.id = u.role_id
    LEFT JOIN branches b ON b.id = u.branch_id
    LEFT JOIN pos_counters c ON c.id = u.pos_counter_id
    WHERE r.role_name = 'POS_CASHIER'
      AND u.branch_id = $1
      AND u.pos_counter_id = $2
      AND u.pin_hash IS NOT NULL
    ORDER BY u.is_active DESC, u.id ASC
    `,
    [parsedBranchId, parsedCounterId]
  );

  if (assignedUsersResult.rows.length === 0) {
    await logActivity({
      userId: null,
      actorUserId: null,
      activityType: 'POS_LOGIN_FAILED',
      description: `POS login attempted on counter ID ${parsedCounterId} with no assigned cashier.`,
      ipAddress,
    });
    throw new AppError(401, 'Invalid branch, counter, or PIN.');
  }

  let matchedUser = null;
  for (const candidate of assignedUsersResult.rows) {
    const isMatch = await verifyPin(cleanPin, candidate.pin_hash);
    if (isMatch) {
      matchedUser = candidate;
      break;
    }
  }

  if (!matchedUser) {
    // If a single active cashier is assigned to this counter, track failed attempts for lockout protection
    const activeAssigned = assignedUsersResult.rows.filter((u) => u.is_active);
    if (activeAssigned.length === 1) {
      const locked = await recordFailedAttempt(activeAssigned[0], ipAddress, 'POS_LOGIN_FAILED');
      if (locked) {
        throw new AppError(
          423,
          `Too many failed PIN attempts. Account locked for ${env.auth.lockoutMinutes} minute(s).`
        );
      }
    } else {
      await logActivity({
        userId: null,
        actorUserId: null,
        activityType: 'POS_LOGIN_FAILED',
        description: `Failed POS PIN login attempt on branch ID ${parsedBranchId}, counter ID ${parsedCounterId}.`,
        ipAddress,
      });
    }
    throw new AppError(401, 'Invalid PIN for the selected POS counter.');
  }

  if (!matchedUser.is_active) {
    await logActivity({
      userId: matchedUser.id,
      actorUserId: matchedUser.id,
      activityType: 'POS_LOGIN_BLOCKED_INACTIVE',
      description: 'Blocked POS login attempt for deactivated account.',
      ipAddress,
    });
    throw new AppError(403, 'Your account is inactive or disabled. Contact the administrator.');
  }

  checkAccountLocked(matchedUser);

  return createSessionForUser(matchedUser, {
    ipAddress,
    userAgent,
    loginMethod: `POS PIN (${matchedUser.branch_name} - ${matchedUser.pos_counter_name})`,
  });
}

async function logout({ sessionId, userId, ipAddress }) {
  if (sessionId) {
    await query(
      `
      UPDATE user_sessions
      SET revoked_at = NOW()
      WHERE id = $1 AND revoked_at IS NULL
      `,
      [sessionId]
    );
  }
  if (userId) {
    await logActivity({
      userId,
      actorUserId: userId,
      activityType: 'LOGOUT',
      description: 'User logged out.',
      ipAddress,
    });
  }
}

module.exports = {
  adminLogin,
  posLogin,
  logout,
};
