/**
 * Idempotent Demo Login Seeder (1 Super Admin + 6 POS Counter Cashiers)
 * ONLY for local testing / client demo. Change all passwords & PINs before go-live!
 */
const { query, closePool } = require('../config/db');
const { hashPassword, hashPin } = require('../utils/crypto');

const DEMO_POS_USERS = [
  { username: 'pos_tr1', fullName: 'Tilak Road Counter 1 (Rasapoorna)',      counterCode: 'TR-POS-1', pin: '1111' },
  { username: 'pos_tr2', fullName: 'Tilak Road Counter 2 (Makarandan)',      counterCode: 'TR-POS-2', pin: '2222' },
  { username: 'pos_st1', fullName: 'Syamala Theatre Counter 1 (Makarandan)', counterCode: 'ST-POS-1', pin: '3333' },
  { username: 'pos_st2', fullName: 'Syamala Theatre Counter 2 (Bakes)',      counterCode: 'ST-POS-2', pin: '4444' },
  { username: 'pos_sn1', fullName: 'Syamala Nagar Counter 1 (Makarandan)',   counterCode: 'SN-POS-1', pin: '5555' },
  { username: 'pos_sn2', fullName: 'Syamala Nagar Counter 2 (Makarandan)',   counterCode: 'SN-POS-2', pin: '6666' },
];

async function upsertUser({ username, email = null, fullName, passwordHash = null, pinHash = null, roleId, branchId = null, posCounterId = null }) {
  const existing = await query('SELECT id FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1', [username]);
  if (existing.rows.length > 0) {
    await query(
      `UPDATE users
       SET full_name = $1, email = COALESCE($2, email), password_hash = COALESCE($3, password_hash),
           pin_hash = COALESCE($4, pin_hash), role_id = $5, branch_id = $6, pos_counter_id = $7, is_active = TRUE
       WHERE id = $8`,
      [fullName, email, passwordHash, pinHash, roleId, branchId, posCounterId, existing.rows[0].id]
    );
  } else {
    await query(
      `INSERT INTO users (full_name, username, email, password_hash, pin_hash, role_id, branch_id, pos_counter_id, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)`,
      [fullName, username, email, passwordHash, pinHash, roleId, branchId, posCounterId]
    );
  }
}

async function run() {
  const adminRoleId = (await query("SELECT id FROM roles WHERE role_name = 'SUPER_ADMIN'")).rows[0].id;
  const cashierRoleId = (await query("SELECT id FROM roles WHERE role_name = 'POS_CASHIER'")).rows[0].id;

  await upsertUser({
    username: 'superadmin',
    email: 'superadmin@rasapoorna.local',
    fullName: 'Super Admin',
    passwordHash: await hashPassword('Admin@12345'),
    roleId: adminRoleId,
  });
  console.log('[DEMO] Ready: superadmin | Password: Admin@12345 | SUPER_ADMIN (All Branches)');

  for (const u of DEMO_POS_USERS) {
    const cRes = await query(
      `SELECT pc.id, pc.branch_id, b.branch_name, br.brand_name
       FROM pos_counters pc
       JOIN branches b ON b.id = pc.branch_id
       LEFT JOIN brands br ON br.id = pc.brand_id
       WHERE pc.counter_code = $1`,
      [u.counterCode]
    );
    if (cRes.rows.length === 0) {
      console.warn(`[DEMO] Skip ${u.username}: counter ${u.counterCode} not found.`);
      continue;
    }
    const c = cRes.rows[0];
    await upsertUser({
      username: u.username,
      fullName: u.fullName,
      pinHash: await hashPin(u.pin),
      roleId: cashierRoleId,
      branchId: c.branch_id,
      posCounterId: c.id,
    });
    console.log(`[DEMO] Ready: ${u.username} | PIN: ${u.pin} | ${c.branch_name} (${u.counterCode} · ${c.brand_name || 'All'})`);
  }
}

run()
  .catch((err) => { console.error('[DEMO] Failed:', err.message); process.exitCode = 1; })
  .finally(() => closePool());
