const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const { query, closePool } = require('../src/config/db');
const { hashPassword, hashPin } = require('../src/utils/crypto');

const PREFIX = `m5_${Date.now()}_`;

async function request(baseUrl, path, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* csv */ }
  return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') };
}

function cookieOf(setCookie) {
  return setCookie ? setCookie.split(';')[0] : '';
}

describe('Module 5: Stock Transfers & Vehicles End-to-End', () => {
  let server;
  let baseUrl;
  let adminCookie;
  let cashierCookie;
  let branchMgrCookie;
  let kitchenId;
  let inTransitId;
  let tilakId;
  let syamalaId;
  let productId;
  let batchId;
  let expiredBatchId;
  let vehicleId;
  let driverId;
  let transferId;

  before(async () => {
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const adminRole = (await query("SELECT id FROM roles WHERE role_name = 'SUPER_ADMIN'")).rows[0].id;
    const cashierRole = (await query("SELECT id FROM roles WHERE role_name = 'POS_CASHIER'")).rows[0].id;
    const bmRole = (await query("SELECT id FROM roles WHERE role_name = 'BRANCH_MANAGER'")).rows[0].id;

    kitchenId = (await query("SELECT id FROM branches WHERE branch_code = 'CENTRAL_KITCHEN'")).rows[0].id;
    inTransitId = (await query("SELECT id FROM branches WHERE branch_code = 'IN_TRANSIT'")).rows[0].id;
    tilakId = (await query("SELECT id FROM branches WHERE branch_code = 'TILAK_ROAD'")).rows[0].id;
    syamalaId = (await query("SELECT id FROM branches WHERE branch_code = 'SYAMALA_THEATRE'")).rows[0].id;
    const counterId = (await query('SELECT id FROM pos_counters WHERE branch_id = $1 LIMIT 1', [tilakId])).rows[0].id;

    productId = (await query("SELECT id FROM products WHERE product_code = 'MK-SW-001'")).rows[0].id;

    // Ensure clean aggregate balance & test batches at Central Kitchen
    await query(
      `INSERT INTO branch_inventory (branch_id, product_id, quantity_on_hand) VALUES ($1, $2, 0)
       ON CONFLICT (branch_id, product_id) DO NOTHING`,
      [kitchenId, productId]
    );
    await query('UPDATE branch_inventory SET quantity_on_hand = quantity_on_hand + 40 WHERE branch_id = $1 AND product_id = $2', [kitchenId, productId]);

    const vb = await query(
      `INSERT INTO inventory_batches (branch_id, product_id, batch_number, pack_size, mrp, unit_cost, mfg_date, best_before_date, quantity_on_hand, source_type)
       VALUES ($1, $2, $3, '1 kg', 540, 340, CURRENT_DATE, CURRENT_DATE + 10, 30, 'PRODUCTION') RETURNING id`,
      [kitchenId, productId, `${PREFIX}B1`]
    );
    batchId = vb.rows[0].id;

    const eb = await query(
      `INSERT INTO inventory_batches (branch_id, product_id, batch_number, pack_size, mrp, unit_cost, mfg_date, best_before_date, quantity_on_hand, source_type)
       VALUES ($1, $2, $3, '1 kg', 540, 340, CURRENT_DATE - 20, CURRENT_DATE - 1, 10, 'PRODUCTION') RETURNING id`,
      [kitchenId, productId, `${PREFIX}EXP`]
    );
    expiredBatchId = eb.rows[0].id;

    const pass = 'AdminM5@123';
    await query("INSERT INTO users (full_name, username, email, password_hash, role_id, is_active) VALUES ('M5 Admin', $1, $2, $3, $4, TRUE)", [`${PREFIX}admin`, `${PREFIX}admin@local.test`, await hashPassword(pass), adminRole]);
    await query("INSERT INTO users (full_name, username, pin_hash, role_id, branch_id, pos_counter_id, is_active) VALUES ('M5 Cashier', $1, $2, $3, $4, $5, TRUE)", [`${PREFIX}cash`, await hashPin('1234'), cashierRole, tilakId, counterId]);
    await query("INSERT INTO users (full_name, username, email, password_hash, role_id, branch_id, is_active) VALUES ('M5 BM', $1, $2, $3, $4, $5, TRUE)", [`${PREFIX}bm`, `${PREFIX}bm@local.test`, await hashPassword(pass), bmRole, syamalaId]);

    adminCookie = cookieOf((await request(baseUrl, '/api/auth/admin-login', { method: 'POST', body: { identifier: `${PREFIX}admin`, password: pass } })).setCookie);
    cashierCookie = cookieOf((await request(baseUrl, '/api/auth/pos-login', { method: 'POST', body: { username: `${PREFIX}cash`, pin: '1234' } })).setCookie);
    branchMgrCookie = cookieOf((await request(baseUrl, '/api/auth/admin-login', { method: 'POST', body: { identifier: `${PREFIX}bm`, password: pass } })).setCookie);
  });

  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    await closePool();
  });

  it('creates vehicle & driver, blocks duplicate reg/license and unauthorized access', async () => {
    assert.equal((await request(baseUrl, '/api/stock-transfers', { cookie: cashierCookie })).status, 403);

    const v = await request(baseUrl, '/api/vehicles', {
      method: 'POST', cookie: adminCookie,
      body: { registration_no: `AP39M5${String(Date.now()).slice(-4)}`, vehicle_type: 'DELIVERY_VAN', capacity: '500', capacity_unit: 'KG' },
    });
    assert.equal(v.status, 201);
    vehicleId = v.json.data.vehicle.id;

    const dupV = await request(baseUrl, '/api/vehicles', {
      method: 'POST', cookie: adminCookie,
      body: { registration_no: v.json.data.vehicle.registrationNo },
    });
    assert.equal(dupV.status, 409);

    const d = await request(baseUrl, '/api/drivers', {
      method: 'POST', cookie: adminCookie,
      body: { driver_name: 'M5 Test Driver', mobile_number: '9848099988', license_number: `LIC${Date.now()}` },
    });
    assert.equal(d.status, 201);
    driverId = d.json.data.driver.id;
  });

  it('rejects same source/dest, expired batch, and over-quantity transfers', async () => {
    const sameLoc = await request(baseUrl, '/api/stock-transfers', {
      method: 'POST', cookie: adminCookie,
      body: { source_branch_id: kitchenId, destination_branch_id: kitchenId, items: [{ inventory_batch_id: batchId, dispatched_quantity: 5 }] },
    });
    assert.equal(sameLoc.status, 400);

    const exp = await request(baseUrl, '/api/stock-transfers', {
      method: 'POST', cookie: adminCookie,
      body: { source_branch_id: kitchenId, destination_branch_id: tilakId, items: [{ inventory_batch_id: expiredBatchId, dispatched_quantity: 2 }] },
    });
    assert.equal(exp.status, 400);

    const over = await request(baseUrl, '/api/stock-transfers', {
      method: 'POST', cookie: adminCookie,
      body: { source_branch_id: kitchenId, destination_branch_id: tilakId, items: [{ inventory_batch_id: batchId, dispatched_quantity: 999 }] },
    });
    assert.equal(over.status, 400);
  });

  it('runs full lifecycle: Draft -> Dispatch (CK->IN_TRANSIT) -> Partial Receipt (damage/shortage) -> Final Receipt -> Challan -> Vehicle Log', async () => {
    const ckBefore = Number((await query('SELECT quantity_on_hand FROM branch_inventory WHERE branch_id = $1 AND product_id = $2', [kitchenId, productId])).rows[0].quantity_on_hand);
    const trBefore = Number((await query('SELECT COALESCE(quantity_on_hand,0) AS q FROM branch_inventory WHERE branch_id = $1 AND product_id = $2', [tilakId, productId])).rows[0]?.q || 0);
    const itBefore = Number((await query('SELECT COALESCE(quantity_on_hand,0) AS q FROM branch_inventory WHERE branch_id = $1 AND product_id = $2', [inTransitId, productId])).rows[0]?.q || 0);

    // 1. Create Draft Transfer for 20 KG
    const trfRes = await request(baseUrl, '/api/stock-transfers', {
      method: 'POST', cookie: adminCookie,
      body: { source_branch_id: kitchenId, destination_branch_id: tilakId, items: [{ inventory_batch_id: batchId, dispatched_quantity: 20 }] },
    });
    assert.equal(trfRes.status, 201);
    transferId = trfRes.json.data.transfer.id;
    const itemId = trfRes.json.data.transfer.items[0].id;

    // 2. Prepare & Dispatch
    assert.equal((await request(baseUrl, `/api/stock-transfers/${transferId}/prepare`, { method: 'POST', cookie: adminCookie })).status, 200);
    const disp = await request(baseUrl, `/api/stock-transfers/${transferId}/dispatch`, {
      method: 'POST', cookie: adminCookie,
      body: { vehicle_id: vehicleId, driver_id: driverId, odometer_start_km: 12000, idempotency_key: `DISP-${Date.now()}` },
    });
    assert.equal(disp.status, 200);
    assert.equal(disp.json.data.transfer.status, 'IN_TRANSIT');
    assert.match(disp.json.data.transfer.deliveryChallanNumber, /^CK-DC\//);

    // Duplicate dispatch blocked
    const dupDisp = await request(baseUrl, `/api/stock-transfers/${transferId}/dispatch`, {
      method: 'POST', cookie: adminCookie,
      body: { vehicle_id: vehicleId, driver_id: driverId, odometer_start_km: 12000 },
    });
    assert.equal(dupDisp.status, 409);

    // Verify CK decreased 20, IN_TRANSIT increased 20, Tilak Road STILL UNCHANGED!
    const ckMid = Number((await query('SELECT quantity_on_hand FROM branch_inventory WHERE branch_id = $1 AND product_id = $2', [kitchenId, productId])).rows[0].quantity_on_hand);
    const itMid = Number((await query('SELECT quantity_on_hand FROM branch_inventory WHERE branch_id = $1 AND product_id = $2', [inTransitId, productId])).rows[0].quantity_on_hand);
    const trMid = Number((await query('SELECT COALESCE(quantity_on_hand,0) AS q FROM branch_inventory WHERE branch_id = $1 AND product_id = $2', [tilakId, productId])).rows[0]?.q || 0);
    assert.equal(Math.round((ckBefore - ckMid) * 1000), 20000);
    assert.equal(Math.round((itMid - itBefore) * 1000), 20000);
    assert.equal(trMid, trBefore);

    // Cross-branch RBAC: Syamala Theatre Branch Manager CANNOT receive Tilak Road's transfer!
    const wrongBm = await request(baseUrl, `/api/stock-transfers/${transferId}/receive`, {
      method: 'POST', cookie: branchMgrCookie,
      body: { items: [{ transfer_item_id: itemId, accepted_quantity: 10 }] },
    });
    assert.equal(wrongBm.status, 403);

    // End km < start km rejected
    const badKm = await request(baseUrl, `/api/stock-transfers/${transferId}/receive`, {
      method: 'POST', cookie: adminCookie,
      body: { odometer_end_km: 11500, items: [{ transfer_item_id: itemId, accepted_quantity: 10 }] },
    });
    assert.equal(badKm.status, 400);

    // 3. PARTIAL RECEIPT: accept 10, damaged 1, shortage 1 (8 remains IN_TRANSIT!)
    const part = await request(baseUrl, `/api/stock-transfers/${transferId}/receive`, {
      method: 'POST', cookie: adminCookie,
      body: {
        odometer_end_km: 12018,
        items: [{ transfer_item_id: itemId, accepted_quantity: 10, damaged_quantity: 1, shortage_quantity: 1, discrepancy_reason: 'Packaging damaged' }],
      },
    });
    assert.equal(part.status, 200, JSON.stringify(part.json || part.text));
    assert.equal(part.json.data.transfer.status, 'PARTIALLY_RECEIVED');
    assert.equal(part.json.data.transfer.items[0].pendingInTransitQty, 8);
    assert.equal(part.json.data.transfer.distanceKm, 18);

    // 4. Cannot cancel after partial receipt!
    const badCancel = await request(baseUrl, `/api/stock-transfers/${transferId}/cancel`, {
      method: 'POST', cookie: adminCookie, body: { reason: 'Should fail' },
    });
    assert.equal(badCancel.status, 400);

    // 5. FINAL RECEIPT: accept remaining 8
    const fin = await request(baseUrl, `/api/stock-transfers/${transferId}/receive`, {
      method: 'POST', cookie: adminCookie,
      body: { items: [{ transfer_item_id: itemId, accepted_quantity: 8 }] },
    });
    assert.equal(fin.status, 200);
    assert.equal(fin.json.data.transfer.status, 'RECEIVED');
    assert.equal(fin.json.data.transfer.items[0].pendingInTransitQty, 0);

    // Verify final balances: Tilak Road gained EXACTLY 18 (10+8 accepted, NOT the 1 damaged or 1 short!), IN_TRANSIT back to itBefore
    const trAfter = Number((await query('SELECT quantity_on_hand FROM branch_inventory WHERE branch_id = $1 AND product_id = $2', [tilakId, productId])).rows[0].quantity_on_hand);
    const itAfter = Number((await query('SELECT quantity_on_hand FROM branch_inventory WHERE branch_id = $1 AND product_id = $2', [inTransitId, productId])).rows[0].quantity_on_hand);
    assert.equal(Math.round((trAfter - trBefore) * 1000), 18000);
    assert.equal(Math.round(itAfter * 1000), Math.round(itBefore * 1000));

    // 6. Challan reprint preserves exact same challan number & increments print count
    const challanNo = disp.json.data.transfer.deliveryChallanNumber;
    const rep = await request(baseUrl, `/api/stock-transfers/${transferId}/challan/reprint`, { method: 'POST', cookie: adminCookie });
    assert.equal(rep.status, 200);
    assert.equal(rep.json.data.transfer.deliveryChallanNumber, challanNo);
    assert.equal(rep.json.data.transfer.challanPrintCount, 1);

    // 7. Vehicle Movement Log CSV & distance
    const mov = await request(baseUrl, `/api/reports/vehicle-movements?vehicle_id=${vehicleId}`, { cookie: adminCookie });
    assert.equal(mov.status, 200);
    assert.equal(mov.json.data.rows[0].distanceKm, 18);

    const csv = await request(baseUrl, `/api/reports/vehicle-movements?vehicle_id=${vehicleId}&format=csv`, { cookie: adminCookie });
    assert.equal(csv.status, 200);
    assert.ok(csv.text.startsWith('Trip Date,Transfer #'));
  });
});

