const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/errors');
const { hashPassword, hashPin } = require('../../utils/crypto');
const { logActivity } = require('../../utils/activityLogger');
const { normalizeString, parsePositiveInt } = require('../../utils/validators');

const USER_SELECT_FIELDS = `
  u.id,
  u.full_name,
  u.username,
  u.email,
  u.phone,
  u.role_id,
  r.role_name,
  r.display_name AS role_display_name,
  u.branch_id,
  b.branch_code,
  b.branch_name,
  u.pos_counter_id,
  c.counter_code AS pos_counter_code,
  c.counter_name AS pos_counter_name,
  u.is_active,
  u.failed_login_attempts,
  u.locked_until,
  u.last_login_at,
  u.password_updated_at,
  u.pin_updated_at,
  (u.password_hash IS NOT NULL) AS has_password,
  (u.pin_hash IS NOT NULL) AS has_pin,
  u.created_at,
  u.updated_at
`;

function mapUser(row) {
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
    failedLoginAttempts: row.failed_login_attempts,
    isLocked: Boolean(row.locked_until && new Date(row.locked_until) > new Date()),
    lockedUntil: row.locked_until,
    lastLoginAt: row.last_login_at,
    passwordUpdatedAt: row.password_updated_at,
    pinUpdatedAt: row.pin_updated_at,
    hasPassword: row.has_password,
    hasPin: row.has_pin,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function fetchRoleOrThrow(roleId, client = null) {
  const executor = client || { query };
  const result = await executor.query(
    'SELECT id, role_name, display_name FROM roles WHERE id = $1',
    [roleId]
  );
  if (result.rows.length === 0) {
    throw new AppError(400, 'Selected role does not exist.');
  }
  return result.rows[0];
}

async function validateBranchAndCounter({ roleName, branchId, posCounterId }, client = null) {
  const executor = client || { query };
  let resolvedBranchId = branchId || null;
  let resolvedCounterId = posCounterId || null;

  if (roleName === 'POS_CASHIER') {
    if (!resolvedBranchId) {
      throw new AppError(400, 'POS Cashier accounts must be assigned to a branch.');
    }
    if (!resolvedCounterId) {
      throw new AppError(400, 'POS Cashier accounts must be assigned to a POS counter.');
    }
  } else if (roleName === 'SUPER_ADMIN') {
    // Super Admin can access all branches and is not tied to a single POS counter
    resolvedCounterId = null;
  }

  if (resolvedBranchId) {
    const branchRes = await executor.query(
      'SELECT id, branch_name, is_active FROM branches WHERE id = $1',
      [resolvedBranchId]
    );
    if (branchRes.rows.length === 0) {
      throw new AppError(400, 'Selected branch does not exist.');
    }
  }

  if (resolvedCounterId) {
    const counterRes = await executor.query(
      'SELECT id, branch_id, counter_name, is_active FROM pos_counters WHERE id = $1',
      [resolvedCounterId]
    );
    if (counterRes.rows.length === 0) {
      throw new AppError(400, 'Selected POS counter does not exist.');
    }
    if (!resolvedBranchId) {
      resolvedBranchId = counterRes.rows[0].branch_id;
    } else if (counterRes.rows[0].branch_id !== resolvedBranchId) {
      throw new AppError(400, 'Selected POS counter does not belong to the selected branch.');
    }
  }

  return { resolvedBranchId, resolvedCounterId };
}

async function revokeUserSessions(userId, client = null) {
  const executor = client || { query };
  await executor.query(
    `
    UPDATE user_sessions
    SET revoked_at = NOW()
    WHERE user_id = $1 AND revoked_at IS NULL
    `,
    [userId]
  );
}

async function listUsers({ search, roleId, role, branchId, isActive, page = 1, limit = 50 }) {
  const conditions = [];
  const params = [];

  if (search) {
    params.push(`%${search.trim()}%`);
    const idx = params.length;
    conditions.push(
      `(u.full_name ILIKE $${idx} OR u.username ILIKE $${idx} OR COALESCE(u.email, '') ILIKE $${idx} OR COALESCE(u.phone, '') ILIKE $${idx})`
    );
  }

  const parsedRoleId = parsePositiveInt(roleId);
  if (parsedRoleId) {
    params.push(parsedRoleId);
    conditions.push(`u.role_id = $${params.length}`);
  } else if (role) {
    params.push(String(role).trim().toUpperCase());
    conditions.push(`UPPER(r.role_name) = $${params.length}`);
  }

  const parsedBranchId = parsePositiveInt(branchId);
  if (parsedBranchId) {
    params.push(parsedBranchId);
    conditions.push(`u.branch_id = $${params.length}`);
  }

  if (isActive === 'true' || isActive === true) {
    conditions.push('u.is_active = TRUE');
  } else if (isActive === 'false' || isActive === false) {
    conditions.push('u.is_active = FALSE');
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 50));
  const offset = (safePage - 1) * safeLimit;

  const countResult = await query(
    `
    SELECT COUNT(*)::int AS total
    FROM users u
    JOIN roles r ON r.id = u.role_id
    ${whereClause}
    `,
    params
  );

  const listParams = [...params, safeLimit, offset];
  const result = await query(
    `
    SELECT ${USER_SELECT_FIELDS}
    FROM users u
    JOIN roles r ON r.id = u.role_id
    LEFT JOIN branches b ON b.id = u.branch_id
    LEFT JOIN pos_counters c ON c.id = u.pos_counter_id
    ${whereClause}
    ORDER BY u.created_at DESC, u.id DESC
    LIMIT $${listParams.length - 1} OFFSET $${listParams.length}
    `,
    listParams
  );

  return {
    users: result.rows.map(mapUser),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total: countResult.rows[0].total,
      totalPages: Math.max(1, Math.ceil(countResult.rows[0].total / safeLimit)),
    },
  };
}

async function getUserById(userId) {
  const id = parsePositiveInt(userId);
  if (!id) {
    throw new AppError(400, 'Invalid user ID.');
  }

  const result = await query(
    `
    SELECT ${USER_SELECT_FIELDS}
    FROM users u
    JOIN roles r ON r.id = u.role_id
    LEFT JOIN branches b ON b.id = u.branch_id
    LEFT JOIN pos_counters c ON c.id = u.pos_counter_id
    WHERE u.id = $1
    `,
    [id]
  );

  if (result.rows.length === 0) {
    throw new AppError(404, 'User not found.');
  }

  const activityResult = await query(
    `
    SELECT id, activity_type, description, ip_address, created_at
    FROM user_activity_logs
    WHERE user_id = $1
    ORDER BY created_at DESC
    LIMIT 10
    `,
    [id]
  );

  return {
    user: mapUser(result.rows[0]),
    recentActivity: activityResult.rows.map((row) => ({
      id: row.id,
      activityType: row.activity_type,
      description: row.description,
      ipAddress: row.ip_address,
      createdAt: row.created_at,
    })),
  };
}

async function createUser(payload, actor) {
  const fullName = normalizeString(payload.full_name);
  const username = normalizeString(payload.username);
  const email = normalizeString(payload.email) || null;
  const phone = normalizeString(payload.phone) || null;
  const roleId = parsePositiveInt(payload.role_id);
  const branchId = parsePositiveInt(payload.branch_id);
  const posCounterId = parsePositiveInt(payload.pos_counter_id);
  const isActive = payload.is_active !== undefined ? payload.is_active : true;
  const plainPassword = payload.password ? String(payload.password) : '';
  const plainPin = payload.pin !== undefined && payload.pin !== null ? String(payload.pin).trim() : '';

  return withTransaction(async (client) => {
    const role = await fetchRoleOrThrow(roleId, client);

    // Check case-insensitive duplicate username/email
    const dupUser = await client.query('SELECT id FROM users WHERE LOWER(username) = LOWER($1)', [username]);
    if (dupUser.rows.length > 0) {
      throw new AppError(409, 'A user with this username already exists.');
    }
    if (email) {
      const dupEmail = await client.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [email]);
      if (dupEmail.rows.length > 0) {
        throw new AppError(409, 'A user with this email already exists.');
      }
    }

    const { resolvedBranchId, resolvedCounterId } = await validateBranchAndCounter(
      { roleName: role.role_name, branchId, posCounterId },
      client
    );

    if (role.role_name === 'POS_CASHIER' && !plainPin) {
      throw new AppError(400, 'A 4 to 6 digit PIN is required for POS Cashier accounts.');
    }
    if (role.role_name === 'SUPER_ADMIN') {
      if (!email) {
        throw new AppError(400, 'An email address is required for Super Admin accounts.');
      }
      if (!plainPassword) {
        throw new AppError(400, 'A strong password is required for Super Admin accounts.');
      }
    }
    if (!plainPassword && !plainPin) {
      throw new AppError(400, 'Either a password or a PIN must be provided.');
    }

    const passwordHash = plainPassword ? await hashPassword(plainPassword) : null;
    const pinHash = plainPin ? await hashPin(plainPin) : null;

    const inserted = await client.query(
      `
      INSERT INTO users (
        full_name, username, email, phone,
        password_hash, pin_hash,
        role_id, branch_id, pos_counter_id,
        is_active,
        password_updated_at, pin_updated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING id
      `,
      [
        fullName,
        username,
        email,
        phone,
        passwordHash,
        pinHash,
        roleId,
        resolvedBranchId,
        resolvedCounterId,
        isActive,
        passwordHash ? new Date() : null,
        pinHash ? new Date() : null,
      ]
    );

    const newUserId = inserted.rows[0].id;

    await logActivity(
      {
        userId: newUserId,
        actorUserId: actor.id,
        activityType: 'USER_CREATED',
        description: `Account created with role ${role.role_name} by ${actor.username}.`,
        ipAddress: actor.ipAddress,
      },
      client
    );

    const fetched = await client.query(
      `
      SELECT ${USER_SELECT_FIELDS}
      FROM users u
      JOIN roles r ON r.id = u.role_id
      LEFT JOIN branches b ON b.id = u.branch_id
      LEFT JOIN pos_counters c ON c.id = u.pos_counter_id
      WHERE u.id = $1
      `,
      [newUserId]
    );

    return mapUser(fetched.rows[0]);
  });
}

async function updateUser(userId, payload, actor) {
  const id = parsePositiveInt(userId);
  if (!id) {
    throw new AppError(400, 'Invalid user ID.');
  }

  return withTransaction(async (client) => {
    const existingRes = await client.query(
      `
      SELECT u.*, r.role_name
      FROM users u
      JOIN roles r ON r.id = u.role_id
      WHERE u.id = $1
      `,
      [id]
    );

    if (existingRes.rows.length === 0) {
      throw new AppError(404, 'User not found.');
    }

    const existing = existingRes.rows[0];
    const nextFullName = payload.full_name !== undefined ? normalizeString(payload.full_name) : existing.full_name;
    const nextUsername = payload.username !== undefined ? normalizeString(payload.username) : existing.username;
    const nextEmail =
      payload.email !== undefined ? normalizeString(payload.email) || null : existing.email;
    const nextPhone =
      payload.phone !== undefined ? normalizeString(payload.phone) || null : existing.phone;
    const nextRoleId = payload.role_id !== undefined ? parsePositiveInt(payload.role_id) : existing.role_id;
    const nextIsActive = payload.is_active !== undefined ? payload.is_active : existing.is_active;

    const rawBranchId = payload.branch_id !== undefined ? parsePositiveInt(payload.branch_id) : existing.branch_id;
    const rawCounterId =
      payload.pos_counter_id !== undefined ? parsePositiveInt(payload.pos_counter_id) : existing.pos_counter_id;

    const nextRole = await fetchRoleOrThrow(nextRoleId, client);

    // Self-protection safeguards
    if (actor.id === id && nextRole.role_name !== 'SUPER_ADMIN') {
      throw new AppError(400, 'You cannot remove your own Super Admin role.');
    }
    if (actor.id === id && nextIsActive === false) {
      throw new AppError(400, 'You cannot deactivate your own account.');
    }

    // Check duplicates excluding current user
    const dupUser = await client.query(
      'SELECT id FROM users WHERE LOWER(username) = LOWER($1) AND id <> $2',
      [nextUsername, id]
    );
    if (dupUser.rows.length > 0) {
      throw new AppError(409, 'A user with this username already exists.');
    }
    if (nextEmail) {
      const dupEmail = await client.query(
        'SELECT id FROM users WHERE LOWER(email) = LOWER($1) AND id <> $2',
        [nextEmail, id]
      );
      if (dupEmail.rows.length > 0) {
        throw new AppError(409, 'A user with this email already exists.');
      }
    }

    const { resolvedBranchId, resolvedCounterId } = await validateBranchAndCounter(
      { roleName: nextRole.role_name, branchId: rawBranchId, posCounterId: rawCounterId },
      client
    );

    if (nextRole.role_name === 'POS_CASHIER' && !existing.pin_hash) {
      throw new AppError(400, 'Set a PIN for this user before switching role to POS Cashier.');
    }
    if (nextRole.role_name === 'SUPER_ADMIN') {
      if (!nextEmail) {
        throw new AppError(400, 'An email address is required for Super Admin accounts.');
      }
      if (!existing.password_hash) {
        throw new AppError(400, 'Set a password for this user before switching role to Super Admin.');
      }
    }

    await client.query(
      `
      UPDATE users
      SET full_name = $1,
          username = $2,
          email = $3,
          phone = $4,
          role_id = $5,
          branch_id = $6,
          pos_counter_id = $7,
          is_active = $8
      WHERE id = $9
      `,
      [
        nextFullName,
        nextUsername,
        nextEmail,
        nextPhone,
        nextRoleId,
        resolvedBranchId,
        resolvedCounterId,
        nextIsActive,
        id,
      ]
    );

    // Revoke sessions if deactivated or role/branch/counter assignment changed
    const assignmentChanged =
      nextIsActive === false ||
      nextRoleId !== existing.role_id ||
      resolvedBranchId !== existing.branch_id ||
      resolvedCounterId !== existing.pos_counter_id;
    if (assignmentChanged) {
      await revokeUserSessions(id, client);
    }

    await logActivity(
      {
        userId: id,
        actorUserId: actor.id,
        activityType: 'USER_UPDATED',
        description: `User profile/assignment updated by ${actor.username} (role: ${nextRole.role_name}).`,
        ipAddress: actor.ipAddress,
      },
      client
    );

    const fetched = await client.query(
      `
      SELECT ${USER_SELECT_FIELDS}
      FROM users u
      JOIN roles r ON r.id = u.role_id
      LEFT JOIN branches b ON b.id = u.branch_id
      LEFT JOIN pos_counters c ON c.id = u.pos_counter_id
      WHERE u.id = $1
      `,
      [id]
    );

    return mapUser(fetched.rows[0]);
  });
}

async function updateUserStatus(userId, isActive, actor) {
  const id = parsePositiveInt(userId);
  if (!id) {
    throw new AppError(400, 'Invalid user ID.');
  }
  if (actor.id === id && isActive === false) {
    throw new AppError(400, 'You cannot deactivate your own account.');
  }

  return withTransaction(async (client) => {
    const existingRes = await client.query('SELECT id, username, is_active FROM users WHERE id = $1', [id]);
    if (existingRes.rows.length === 0) {
      throw new AppError(404, 'User not found.');
    }

    await client.query(
      `
      UPDATE users
      SET is_active = $1,
          failed_login_attempts = CASE WHEN $1 = TRUE THEN 0 ELSE failed_login_attempts END,
          locked_until = CASE WHEN $1 = TRUE THEN NULL ELSE locked_until END
      WHERE id = $2
      `,
      [isActive, id]
    );

    if (!isActive) {
      await revokeUserSessions(id, client);
    }

    await logActivity(
      {
        userId: id,
        actorUserId: actor.id,
        activityType: isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
        description: `Account ${isActive ? 'activated' : 'deactivated'} by ${actor.username}.`,
        ipAddress: actor.ipAddress,
      },
      client
    );

    const fetched = await client.query(
      `
      SELECT ${USER_SELECT_FIELDS}
      FROM users u
      JOIN roles r ON r.id = u.role_id
      LEFT JOIN branches b ON b.id = u.branch_id
      LEFT JOIN pos_counters c ON c.id = u.pos_counter_id
      WHERE u.id = $1
      `,
      [id]
    );

    return mapUser(fetched.rows[0]);
  });
}

async function resetUserPin(userId, newPin, actor) {
  const id = parsePositiveInt(userId);
  if (!id) {
    throw new AppError(400, 'Invalid user ID.');
  }

  const pinHash = await hashPin(String(newPin).trim());

  return withTransaction(async (client) => {
    const existingRes = await client.query(
      `
      SELECT u.id, u.username, r.role_name
      FROM users u
      JOIN roles r ON r.id = u.role_id
      WHERE u.id = $1
      `,
      [id]
    );
    if (existingRes.rows.length === 0) {
      throw new AppError(404, 'User not found.');
    }

    await client.query(
      `
      UPDATE users
      SET pin_hash = $1,
          pin_updated_at = NOW(),
          failed_login_attempts = 0,
          locked_until = NULL
      WHERE id = $2
      `,
      [pinHash, id]
    );

    await revokeUserSessions(id, client);

    // NEVER log the PIN value!
    await logActivity(
      {
        userId: id,
        actorUserId: actor.id,
        activityType: 'PIN_RESET',
        description: `POS PIN reset by ${actor.username}. Existing sessions revoked.`,
        ipAddress: actor.ipAddress,
      },
      client
    );
  });
}

async function resetUserPassword(userId, newPassword, actor) {
  const id = parsePositiveInt(userId);
  if (!id) {
    throw new AppError(400, 'Invalid user ID.');
  }

  const passwordHash = await hashPassword(String(newPassword));

  return withTransaction(async (client) => {
    const existingRes = await client.query(
      `
      SELECT u.id, u.username, r.role_name
      FROM users u
      JOIN roles r ON r.id = u.role_id
      WHERE u.id = $1
      `,
      [id]
    );
    if (existingRes.rows.length === 0) {
      throw new AppError(404, 'User not found.');
    }

    await client.query(
      `
      UPDATE users
      SET password_hash = $1,
          password_updated_at = NOW(),
          failed_login_attempts = 0,
          locked_until = NULL
      WHERE id = $2
      `,
      [passwordHash, id]
    );

    await revokeUserSessions(id, client);

    // NEVER log the password value!
    await logActivity(
      {
        userId: id,
        actorUserId: actor.id,
        activityType: 'PASSWORD_RESET',
        description: `Password reset by ${actor.username}. Existing sessions revoked.`,
        ipAddress: actor.ipAddress,
      },
      client
    );
  });
}

async function getUserActivity(userId, { page = 1, limit = 25 }) {
  const id = parsePositiveInt(userId);
  if (!id) {
    throw new AppError(400, 'Invalid user ID.');
  }

  const existsRes = await query('SELECT id FROM users WHERE id = $1', [id]);
  if (existsRes.rows.length === 0) {
    throw new AppError(404, 'User not found.');
  }

  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 25));
  const offset = (safePage - 1) * safeLimit;

  const countRes = await query(
    'SELECT COUNT(*)::int AS total FROM user_activity_logs WHERE user_id = $1',
    [id]
  );

  const logsRes = await query(
    `
    SELECT
      l.id,
      l.activity_type,
      l.description,
      l.ip_address,
      l.created_at,
      a.username AS actor_username,
      a.full_name AS actor_full_name
    FROM user_activity_logs l
    LEFT JOIN users a ON a.id = l.actor_user_id
    WHERE l.user_id = $1
    ORDER BY l.created_at DESC, l.id DESC
    LIMIT $2 OFFSET $3
    `,
    [id, safeLimit, offset]
  );

  return {
    activities: logsRes.rows.map((row) => ({
      id: row.id,
      activityType: row.activity_type,
      description: row.description,
      ipAddress: row.ip_address,
      actorUsername: row.actor_username,
      actorFullName: row.actor_full_name,
      createdAt: row.created_at,
    })),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total: countRes.rows[0].total,
      totalPages: Math.max(1, Math.ceil(countRes.rows[0].total / safeLimit)),
    },
  };
}

module.exports = {
  listUsers,
  getUserById,
  createUser,
  updateUser,
  updateUserStatus,
  resetUserPin,
  resetUserPassword,
  getUserActivity,
};
