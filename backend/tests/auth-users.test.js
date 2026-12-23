/**
 * Automated Integration Test Suite for Module 1: Authentication & User Management
 *
 * Covers all 15 required test scenarios against a live Express app + PostgreSQL DB:
 *   1. Super Admin login with valid credentials
 *   2. Super Admin login with invalid credentials
 *   3. POS user login with valid PIN (branch+counter+PIN & username+PIN)
 *   4. POS user login with incorrect PIN
 *   5. Inactive user login attempt
 *   6. User creation
 *   7. Duplicate username & email prevention (case-insensitive)
 *   8. User activation and deactivation (with immediate session revocation)
 *   9. POS user branch & counter restrictions
 *  10. Unauthorized admin endpoint access (RBAC 403)
 *  11. Expired authentication session (401)
 *  12. Logout (revokes session, subsequent /me fails with 401)
 *  13. PIN reset (old PIN rejected, old session revoked, new PIN accepted)
 *  14. Password reset (old password rejected, old session revoked, new password accepted)
 *  15. Unauthorized API access (no cookie -> 401)
 *
 * Run with PostgreSQL configured in backend/.env (after migrate & seed):
 *   npm test
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');

process.env.NODE_ENV = 'test';
process.env.DISABLE_RATE_LIMIT_FOR_TEST = 'true';

const app = require('../src/app');
const { query, closePool } = require('../src/config/db');
const { hashPassword, hashTokenId, signSessionToken } = require('../src/utils/crypto');

const TEST_PREFIX = `test_${crypto.randomBytes(4).toString('hex')}`;
const ADMIN_USERNAME = `${TEST_PREFIX}_admin`;
const ADMIN_EMAIL = `${TEST_PREFIX}_admin@rasapos.test`;
const ADMIN_PASS = 'TestAdmin@123!';
const ADMIN_NEW_PASS = 'NewAdmin@456!';

const CASHIER_USERNAME = `${TEST_PREFIX}_cashier1`;
const CASHIER_EMAIL = `${TEST_PREFIX}_c1@rasapos.test`;
const CASHIER_PIN = '4829';
const CASHIER_NEW_PIN = '7391';

let server;
let baseUrl;
let roles = {};
let branches = [];
let counters = [];
let adminCookie = '';
let cashierCookie = '';
let createdAdminId = null;
let createdCashierId = null;

function extractCookie(res) {
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  if (setCookie.length === 0) return '';
  return setCookie[0].split(';')[0];
}

async function apiReq(path, { method = 'GET', body, cookie = '' } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const json = await res.json().catch(() => null);
  return {
    status: res.status,
    json,
    cookie: extractCookie(res),
  };
}

function assertNoSensitiveFields(payload) {
  const serialized = JSON.stringify(payload || {});
  assert.equal(serialized.includes('password_hash'), false, 'Response must not expose password_hash');
  assert.equal(serialized.includes('pin_hash'), false, 'Response must not expose pin_hash');
  assert.equal(serialized.includes('"token"'), false, 'Response must not expose raw JWT token');
  assert.equal(serialized.includes(ADMIN_PASS), false, 'Response must not expose plain password');
  assert.equal(serialized.includes(CASHIER_PIN), false, 'Response must not expose plain PIN');
}

describe('Module 1: Authentication & User Management', () => {
  before(async () => {
    // Load roles, branches, counters from PostgreSQL
    const rolesRes = await query('SELECT id, role_name FROM roles');
    for (const r of rolesRes.rows) roles[r.role_name] = r.id;

    const branchesRes = await query(
      "SELECT id, branch_name FROM branches WHERE is_active = TRUE AND branch_type = 'SALES' ORDER BY id ASC"
    );
    branches = branchesRes.rows;

    const countersRes = await query('SELECT id, branch_id, counter_name FROM pos_counters WHERE is_active = TRUE ORDER BY id ASC');
    counters = countersRes.rows;

    assert.ok(roles.SUPER_ADMIN && roles.POS_CASHIER, 'Roles must be seeded before tests.');
    assert.ok(branches.length >= 2, 'At least 2 branches must be seeded.');
    assert.ok(counters.length >= 2, 'At least 2 POS counters must be seeded.');

    // Insert isolated test Super Admin directly (cleaned up in after())
    const passHash = await hashPassword(ADMIN_PASS);
    const ins = await query(
      `
      INSERT INTO users (full_name, username, email, phone, password_hash, role_id, is_active, password_updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, TRUE, NOW())
      RETURNING id
      `,
      ['Test Super Admin', ADMIN_USERNAME, ADMIN_EMAIL, '9000000001', passHash, roles.SUPER_ADMIN]
    );
    createdAdminId = ins.rows[0].id;

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    // Clean up only records created by this test run
    await query('DELETE FROM users WHERE username LIKE $1', [`${TEST_PREFIX}%`]);
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await closePool();
  });

  it('15. rejects unauthorized API access without session cookie', async () => {
    const me = await apiReq('/api/auth/me');
    assert.equal(me.status, 401);
    assert.equal(me.json.success, false);

    const users = await apiReq('/api/users');
    assert.equal(users.status, 401);
  });

  it('2. rejects Super Admin login with invalid credentials', async () => {
    const res = await apiReq('/api/auth/admin-login', {
      method: 'POST',
      body: { identifier: ADMIN_USERNAME, password: 'WrongPassword@1!' },
    });
    assert.equal(res.status, 401);
    assert.equal(res.json.success, false);
    assert.equal(res.cookie, '');
  });

  it('1. allows Super Admin login with valid credentials and sets HttpOnly cookie', async () => {
    const res = await apiReq('/api/auth/admin-login', {
      method: 'POST',
      body: { identifier: ADMIN_EMAIL, password: ADMIN_PASS },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.equal(res.json.data.user.role, 'SUPER_ADMIN');
    assert.ok(res.cookie, 'Must set session cookie');
    assertNoSensitiveFields(res.json);
    adminCookie = res.cookie;

    const meRes = await apiReq('/api/auth/me', { cookie: adminCookie });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.json.data.user.username, ADMIN_USERNAME);
    assertNoSensitiveFields(meRes.json);
  });

  it('6. allows Super Admin to create a POS Cashier user', async () => {
    const branch = branches[0];
    const counter = counters.find((c) => c.branch_id === branch.id);
    assert.ok(counter, 'Expected a counter for first branch');

    const res = await apiReq('/api/users', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        full_name: 'Test Cashier One',
        username: CASHIER_USERNAME,
        email: CASHIER_EMAIL,
        phone: '9876543210',
        role_id: roles.POS_CASHIER,
        branch_id: branch.id,
        pos_counter_id: counter.id,
        pin: CASHIER_PIN,
        is_active: true,
      },
    });
    assert.equal(res.status, 201);
    assert.equal(res.json.success, true);
    assert.equal(res.json.data.user.username, CASHIER_USERNAME);
    assert.equal(res.json.data.user.branchId, branch.id);
    assert.equal(res.json.data.user.posCounterId, counter.id);
    assertNoSensitiveFields(res.json);
    createdCashierId = res.json.data.user.id;
  });

  it('7. prevents duplicate username and email (case-insensitive)', async () => {
    const branch = branches[0];
    const counter = counters.find((c) => c.branch_id === branch.id);

    const dupUser = await apiReq('/api/users', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        full_name: 'Duplicate User',
        username: CASHIER_USERNAME.toUpperCase(),
        role_id: roles.POS_CASHIER,
        branch_id: branch.id,
        pos_counter_id: counter.id,
        pin: '1234',
      },
    });
    assert.equal(dupUser.status, 409);

    const dupEmail = await apiReq('/api/users', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        full_name: 'Duplicate Email',
        username: `${TEST_PREFIX}_unique_user`,
        email: CASHIER_EMAIL.toUpperCase(),
        role_id: roles.POS_CASHIER,
        branch_id: branch.id,
        pos_counter_id: counter.id,
        pin: '1234',
      },
    });
    assert.equal(dupEmail.status, 409);
  });

  it('4. rejects POS user login with incorrect PIN', async () => {
    const branch = branches[0];
    const counter = counters.find((c) => c.branch_id === branch.id);

    const res = await apiReq('/api/auth/pos-login', {
      method: 'POST',
      body: {
        branch_id: branch.id,
        pos_counter_id: counter.id,
        pin: '0000',
      },
    });
    assert.equal(res.status, 401);
    assert.equal(res.json.success, false);
  });

  it('3. allows POS user login with valid PIN (branch+counter and username)', async () => {
    const branch = branches[0];
    const counter = counters.find((c) => c.branch_id === branch.id);

    const res = await apiReq('/api/auth/pos-login', {
      method: 'POST',
      body: {
        branch_id: branch.id,
        pos_counter_id: counter.id,
        pin: CASHIER_PIN,
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.equal(res.json.data.user.role, 'POS_CASHIER');
    assert.ok(res.cookie);
    assertNoSensitiveFields(res.json);
    cashierCookie = res.cookie;

    const byUsername = await apiReq('/api/auth/pos-login', {
      method: 'POST',
      body: {
        username: CASHIER_USERNAME,
        pin: CASHIER_PIN,
      },
    });
    assert.equal(byUsername.status, 200);
    assert.equal(byUsername.json.data.user.id, createdCashierId);
  });

  it('9. enforces POS user branch and counter restrictions', async () => {
    const otherBranch = branches[1];
    const wrongLogin = await apiReq('/api/auth/pos-login', {
      method: 'POST',
      body: {
        username: CASHIER_USERNAME,
        branch_id: otherBranch.id,
        pin: CASHIER_PIN,
      },
    });
    assert.equal(wrongLogin.status, 403);

    const wrongBranchApi = await apiReq(`/api/meta/branches/${otherBranch.id}/counters`, {
      cookie: cashierCookie,
    });
    assert.equal(wrongBranchApi.status, 403);
  });

  it('10. blocks POS user from accessing admin-only user management endpoints', async () => {
    const listRes = await apiReq('/api/users', { cookie: cashierCookie });
    assert.equal(listRes.status, 403);

    const createRes = await apiReq('/api/users', {
      method: 'POST',
      cookie: cashierCookie,
      body: { full_name: 'Nope' },
    });
    assert.equal(createRes.status, 403);

    const rolesRes = await apiReq('/api/meta/roles', { cookie: cashierCookie });
    assert.equal(rolesRes.status, 403);
  });

  it('8 & 5. deactivates user (revokes session), blocks inactive login, and reactivates', async () => {
    const deactivate = await apiReq(`/api/users/${createdCashierId}/status`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { is_active: false },
    });
    assert.equal(deactivate.status, 200);
    assert.equal(deactivate.json.data.user.isActive, false);

    // Existing session should be immediately invalidated
    const revokedMe = await apiReq('/api/auth/me', { cookie: cashierCookie });
    assert.equal(revokedMe.status, 401);

    // Inactive login attempt must be blocked with 403
    const inactiveLogin = await apiReq('/api/auth/pos-login', {
      method: 'POST',
      body: { username: CASHIER_USERNAME, pin: CASHIER_PIN },
    });
    assert.equal(inactiveLogin.status, 403);

    // Reactivate
    const activate = await apiReq(`/api/users/${createdCashierId}/status`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { is_active: true },
    });
    assert.equal(activate.status, 200);
    assert.equal(activate.json.data.user.isActive, true);
  });

  it('13. resets POS user PIN and invalidates old PIN & active sessions', async () => {
    const loginBefore = await apiReq('/api/auth/pos-login', {
      method: 'POST',
      body: { username: CASHIER_USERNAME, pin: CASHIER_PIN },
    });
    assert.equal(loginBefore.status, 200);
    const oldSessionCookie = loginBefore.cookie;

    const resetRes = await apiReq(`/api/users/${createdCashierId}/reset-pin`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { pin: CASHIER_NEW_PIN },
    });
    assert.equal(resetRes.status, 200);
    assertNoSensitiveFields(resetRes.json);

    // Old session revoked
    const oldMe = await apiReq('/api/auth/me', { cookie: oldSessionCookie });
    assert.equal(oldMe.status, 401);

    // Old PIN rejected
    const oldPinLogin = await apiReq('/api/auth/pos-login', {
      method: 'POST',
      body: { username: CASHIER_USERNAME, pin: CASHIER_PIN },
    });
    assert.equal(oldPinLogin.status, 401);

    // New PIN works
    const newPinLogin = await apiReq('/api/auth/pos-login', {
      method: 'POST',
      body: { username: CASHIER_USERNAME, pin: CASHIER_NEW_PIN },
    });
    assert.equal(newPinLogin.status, 200);
    cashierCookie = newPinLogin.cookie;
  });

  it('11. rejects an expired session token', async () => {
    const expiredJti = crypto.randomUUID();
    const expiredHash = hashTokenId(expiredJti);
    await query(
      `
      INSERT INTO user_sessions (user_id, token_id_hash, expires_at)
      VALUES ($1, $2, NOW() - INTERVAL '1 hour')
      `,
      [createdAdminId, expiredHash]
    );
    const token = signSessionToken({ userId: createdAdminId, role: 'SUPER_ADMIN', jti: expiredJti });
    const expiredCookie = `${process.env.COOKIE_NAME || 'rasapos_session'}=${token}`;

    const res = await apiReq('/api/auth/me', { cookie: expiredCookie });
    assert.equal(res.status, 401);
  });

  it('12. logs out and revokes the current session', async () => {
    const logoutRes = await apiReq('/api/auth/logout', { method: 'POST', cookie: cashierCookie });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await apiReq('/api/auth/me', { cookie: cashierCookie });
    assert.equal(afterLogout.status, 401);
  });

  it('14. resets admin password, revokes old session, and accepts new password', async () => {
    const resetRes = await apiReq(`/api/users/${createdAdminId}/reset-password`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { password: ADMIN_NEW_PASS },
    });
    assert.equal(resetRes.status, 200);

    // Old session revoked
    const oldMe = await apiReq('/api/auth/me', { cookie: adminCookie });
    assert.equal(oldMe.status, 401);

    // Old password rejected
    const oldLogin = await apiReq('/api/auth/admin-login', {
      method: 'POST',
      body: { identifier: ADMIN_USERNAME, password: ADMIN_PASS },
    });
    assert.equal(oldLogin.status, 401);

    // New password accepted
    const newLogin = await apiReq('/api/auth/admin-login', {
      method: 'POST',
      body: { identifier: ADMIN_USERNAME, password: ADMIN_NEW_PASS },
    });
    assert.equal(newLogin.status, 200);
    adminCookie = newLogin.cookie;
  });
});
