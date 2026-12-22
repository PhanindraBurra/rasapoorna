const { query } = require('../../config/db');

/**
 * Returns non-sensitive active branches and POS counters so the login screen
 * can render a branch/counter selector for cashiers without exposing any user info.
 */
async function getPublicLoginOptions() {
  const branchesRes = await query(
    `
    SELECT id, branch_code, branch_name, branch_type
    FROM branches
    WHERE is_active = TRUE AND branch_type = 'SALES'
    ORDER BY branch_name ASC
    `
  );

  const countersRes = await query(
    `
    SELECT id, counter_code, counter_name, branch_id
    FROM pos_counters
    WHERE is_active = TRUE
    ORDER BY branch_id ASC, counter_name ASC
    `
  );

  return {
    branches: branchesRes.rows.map((b) => ({
      id: b.id,
      branchCode: b.branch_code,
      branchName: b.branch_name,
      branchType: b.branch_type,
    })),
    counters: countersRes.rows.map((c) => ({
      id: c.id,
      counterCode: c.counter_code,
      counterName: c.counter_name,
      branchId: c.branch_id,
    })),
  };
}

async function getRoles() {
  const rolesRes = await query(
    `
    SELECT r.id, r.role_name, r.display_name, r.description, r.is_system,
           COALESCE(
             ARRAY_AGG(p.permission_name ORDER BY p.permission_name) FILTER (WHERE p.id IS NOT NULL),
             '{}'
           ) AS permissions
    FROM roles r
    LEFT JOIN role_permissions rp ON rp.role_id = r.id
    LEFT JOIN permissions p ON p.id = rp.permission_id
    GROUP BY r.id
    ORDER BY r.id ASC
    `
  );

  return rolesRes.rows.map((r) => ({
    id: r.id,
    roleName: r.role_name,
    displayName: r.display_name,
    description: r.description,
    isSystem: r.is_system,
    permissions: r.permissions,
  }));
}

async function getBranchesForUser(user) {
  const hasAllAccess = (user.permissions || []).includes('branch:access_all');
  const params = [];
  let where = 'WHERE b.is_active = TRUE';

  if (!hasAllAccess) {
    params.push(user.branchId);
    where += ` AND b.id = $1`;
  }

  const res = await query(
    `
    SELECT b.id, b.branch_code, b.branch_name, b.branch_type, b.is_active,
           COUNT(c.id)::int AS counter_count
    FROM branches b
    LEFT JOIN pos_counters c ON c.branch_id = b.id AND c.is_active = TRUE
    ${where}
    GROUP BY b.id
    ORDER BY b.branch_name ASC
    `,
    params
  );

  return res.rows.map((b) => ({
    id: b.id,
    branchCode: b.branch_code,
    branchName: b.branch_name,
    branchType: b.branch_type,
    isActive: b.is_active,
    counterCount: b.counter_count,
  }));
}

async function getCountersForUser(user, branchIdFilter = null) {
  const hasAllAccess = (user.permissions || []).includes('branch:access_all');
  const conditions = ['c.is_active = TRUE'];
  const params = [];

  if (!hasAllAccess) {
    params.push(user.branchId);
    conditions.push(`c.branch_id = $${params.length}`);
    params.push(user.posCounterId);
    conditions.push(`c.id = $${params.length}`);
  } else if (branchIdFilter) {
    params.push(branchIdFilter);
    conditions.push(`c.branch_id = $${params.length}`);
  }

  const res = await query(
    `
    SELECT c.id, c.counter_code, c.counter_name, c.branch_id, b.branch_name, c.is_active
    FROM pos_counters c
    JOIN branches b ON b.id = c.branch_id
    WHERE ${conditions.join(' AND ')}
    ORDER BY b.branch_name ASC, c.counter_name ASC
    `,
    params
  );

  return res.rows.map((c) => ({
    id: c.id,
    counterCode: c.counter_code,
    counterName: c.counter_name,
    branchId: c.branch_id,
    branchName: c.branch_name,
    isActive: c.is_active,
  }));
}

async function getBrands() {
  const res = await query(
    `
    SELECT id, brand_code, brand_name, is_active
    FROM brands
    WHERE is_active = TRUE
    ORDER BY brand_name ASC
    `
  );
  return res.rows.map((b) => ({
    id: b.id,
    brandCode: b.brand_code,
    brandName: b.brand_name,
    isActive: b.is_active,
  }));
}

async function getDashboardSummary(user) {
  const hasAllAccess = (user.permissions || []).includes('branch:access_all');

  if (!hasAllAccess) {
    return {
      scope: 'POS_COUNTER',
      branch: {
        id: user.branchId,
        code: user.branchCode,
        name: user.branchName,
      },
      counter: {
        id: user.posCounterId,
        code: user.posCounterCode,
        name: user.posCounterName,
      },
    };
  }

  const statsRes = await query(`
    SELECT
      (SELECT COUNT(*)::int FROM users) AS total_users,
      (SELECT COUNT(*)::int FROM users WHERE is_active = TRUE) AS active_users,
      (SELECT COUNT(*)::int FROM users u JOIN roles r ON r.id = u.role_id WHERE r.role_name = 'POS_CASHIER' AND u.is_active = TRUE) AS active_cashiers,
      (SELECT COUNT(*)::int FROM branches WHERE is_active = TRUE AND branch_type = 'SALES') AS active_branches,
      (SELECT COUNT(*)::int FROM pos_counters WHERE is_active = TRUE) AS active_counters,
      (SELECT COUNT(*)::int FROM brands WHERE is_active = TRUE) AS active_brands
  `);

  const recentLoginsRes = await query(`
    SELECT l.id, l.activity_type, l.description, l.created_at, u.username, u.full_name
    FROM user_activity_logs l
    LEFT JOIN users u ON u.id = l.user_id
    ORDER BY l.created_at DESC
    LIMIT 6
  `);

  return {
    scope: 'ALL_BRANCHES',
    metrics: {
      totalUsers: statsRes.rows[0].total_users,
      activeUsers: statsRes.rows[0].active_users,
      activeCashiers: statsRes.rows[0].active_cashiers,
      activeBranches: statsRes.rows[0].active_branches,
      activeCounters: statsRes.rows[0].active_counters,
      activeBrands: statsRes.rows[0].active_brands,
    },
    recentActivity: recentLoginsRes.rows.map((r) => ({
      id: r.id,
      activityType: r.activity_type,
      description: r.description,
      username: r.username,
      fullName: r.full_name,
      createdAt: r.created_at,
    })),
  };
}

module.exports = {
  getPublicLoginOptions,
  getRoles,
  getBranchesForUser,
  getCountersForUser,
  getBrands,
  getDashboardSummary,
};
