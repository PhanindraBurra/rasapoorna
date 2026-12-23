const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const { query, closePool } = require('../src/config/db');
const { hashPassword, hashPin } = require('../src/utils/crypto');

const PREFIX = `m3_${Date.now()}_`;

async function request(baseUrl, path, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') };
}

function cookieOf(setCookie) {
  return setCookie ? setCookie.split(';')[0] : '';
}

describe('Module 3: Production & Recipes End-to-End', () => {
  let server;
  let baseUrl;
  let adminCookie;
  let cashierCookie;
  let kitchenId;
  let tilakId;
  let ladduRecipeId;
  let ladduFgId;
  let kajuRmId;
  let gheeRmId;
  let orderId;
  let batchId;

  before(async () => {
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const adminRole = (await query("SELECT id FROM roles WHERE role_name = 'SUPER_ADMIN'")).rows[0].id;
    const cashierRole = (await query("SELECT id FROM roles WHERE role_name = 'POS_CASHIER'")).rows[0].id;
    kitchenId = (await query("SELECT id FROM branches WHERE branch_code = 'CENTRAL_KITCHEN'")).rows[0].id;
    tilakId = (await query("SELECT id FROM branches WHERE branch_code = 'TILAK_ROAD'")).rows[0].id;
    const counterId = (await query('SELECT id FROM pos_counters WHERE branch_id = $1 LIMIT 1', [tilakId])).rows[0].id;

    ladduRecipeId = (await query("SELECT id FROM recipes WHERE recipe_code = 'RCP-LADDU-01' AND version_number = 1")).rows[0].id;
    ladduFgId = (await query("SELECT id FROM products WHERE product_code = 'MK-SW-001'")).rows[0].id;
    kajuRmId = (await query("SELECT id FROM products WHERE product_code = 'RM-KAJU-01'")).rows[0].id;
    gheeRmId = (await query("SELECT id FROM products WHERE product_code = 'RM-GHEE-01'")).rows[0].id;

    const pass = 'AdminM3@123';
    await query(
      "INSERT INTO users (full_name, username, email, password_hash, role_id, is_active) VALUES ('M3 Admin', $1, $2, $3, $4, TRUE)",
      [`${PREFIX}admin`, `${PREFIX}admin@local.test`, await hashPassword(pass), adminRole]
    );
    await query(
      "INSERT INTO users (full_name, username, pin_hash, role_id, branch_id, pos_counter_id, is_active) VALUES ('M3 Cashier', $1, $2, $3, $4, $5, TRUE)",
      [`${PREFIX}cash`, await hashPin('1234'), cashierRole, tilakId, counterId]
    );

    adminCookie = cookieOf((await request(baseUrl, '/api/auth/admin-login', {
      method: 'POST', body: { identifier: `${PREFIX}admin`, password: pass },
    })).setCookie);
    cashierCookie = cookieOf((await request(baseUrl, '/api/auth/pos-login', {
      method: 'POST', body: { username: `${PREFIX}cash`, pin: '1234' },
    })).setCookie);
  });

  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    await closePool();
  });

  it('blocks unauthorized POS cashier from recipe and production endpoints', async () => {
    assert.equal((await request(baseUrl, '/api/recipes', { cookie: cashierCookie })).status, 403);
    assert.equal((await request(baseUrl, '/api/production/orders', { cookie: cashierCookie })).status, 403);
  });

  it('validates recipe creation (rejects finished good as ingredient & incompatible UOM)', async () => {
    const badIng = await request(baseUrl, '/api/recipes', {
      method: 'POST', cookie: adminCookie,
      body: {
        recipe_code: `BAD-${Date.now()}`, recipe_name: 'Bad Ing', finished_product_id: ladduFgId,
        standard_batch_yield: 5, yield_unit: 'KG',
        ingredients: [{ raw_material_id: ladduFgId, required_qty: 1, unit: 'KG' }],
      },
    });
    assert.equal(badIng.status, 400);

    const badUom = await request(baseUrl, '/api/recipes', {
      method: 'POST', cookie: adminCookie,
      body: {
        recipe_code: `BADU-${Date.now()}`, recipe_name: 'Bad UOM', finished_product_id: ladduFgId,
        standard_batch_yield: 5, yield_unit: 'KG',
        ingredients: [{ raw_material_id: gheeRmId, required_qty: 1, unit: 'PCS' }],
      },
    });
    assert.equal(badUom.status, 400);
  });

  it('scales recipe 2x (G -> KG conversion), blocks huge shortage, executes atomic batch, preserves branch isolation & journal', async () => {
    // Check Tilak Road finished-good stock before production (must NOT change!)
    const tilakBefore = Number(
      (await query('SELECT COALESCE(quantity_on_hand,0) AS q FROM branch_inventory WHERE branch_id = $1 AND product_id = $2', [tilakId, ladduFgId])).rows[0]?.q || 0
    );
    const kajuBefore = Number(
      (await query('SELECT quantity_on_hand AS q FROM branch_inventory WHERE branch_id = $1 AND product_id = $2', [kitchenId, kajuRmId])).rows[0].q
    );

    // Shortage guard: huge order (5000 KG) cannot be approved
    const huge = await request(baseUrl, '/api/production/orders', {
      method: 'POST', cookie: adminCookie,
      body: { recipe_id: ladduRecipeId, planned_qty: 5000 },
    });
    assert.equal(huge.status, 201);
    const hugeApprove = await request(baseUrl, `/api/production/orders/${huge.json.data.order.id}/approve`, {
      method: 'POST', cookie: adminCookie,
    });
    assert.equal(hugeApprove.status, 400);
    await request(baseUrl, `/api/production/orders/${huge.json.data.order.id}/cancel`, {
      method: 'POST', cookie: adminCookie, body: { reason: 'Shortage test cleanup' },
    });

    // Valid order: 20 KG (2x standard 10 KG yield -> 1000 G = 1.000 KG cashews!)
    const ordRes = await request(baseUrl, '/api/production/orders', {
      method: 'POST', cookie: adminCookie,
      body: { recipe_id: ladduRecipeId, planned_qty: 20, priority: 'HIGH' },
    });
    assert.equal(ordRes.status, 201);
    orderId = ordRes.json.data.order.id;
    assert.equal(ordRes.json.data.order.materialPlan.multiplier, 2);
    const kajuReq = ordRes.json.data.order.materialPlan.requirements.find((r) => r.rawMaterialId === kajuRmId);
    assert.equal(kajuReq.requiredRecipeQty, 1000);
    assert.equal(kajuReq.requiredStockQty, 1);

    // Approve & Start
    assert.equal((await request(baseUrl, `/api/production/orders/${orderId}/approve`, { method: 'POST', cookie: adminCookie })).status, 200);
    assert.equal((await request(baseUrl, `/api/production/orders/${orderId}/start`, { method: 'POST', cookie: adminCookie })).status, 200);

    // Bad dates guard: best_before before mfg_date rejected
    const badDate = await request(baseUrl, `/api/production/orders/${orderId}/complete`, {
      method: 'POST', cookie: adminCookie,
      body: { mfg_date: '2026-12-23', best_before_date: '2026-12-20', actual_qty: 20, accepted_qty: 19, rejected_qty: 1 },
    });
    assert.equal(badDate.status, 400);

    // Complete batch: 20 produced -> 19 accepted, 1 rejected
    const comp = await request(baseUrl, `/api/production/orders/${orderId}/complete`, {
      method: 'POST', cookie: adminCookie,
      body: {
        idempotency_key: `PB-${Date.now()}`,
        mfg_date: '2026-12-23',
        best_before_date: '2026-12-30',
        actual_qty: 20,
        accepted_qty: 19,
        rejected_qty: 1,
        rejection_reason: 'Cracked shape',
        labour_cost: 500,
        overhead_cost: 300,
      },
    });
    assert.equal(comp.status, 201);
    const batch = comp.json.data.batch;
    batchId = batch.id;
    assert.equal(batch.acceptedQty, 19);
    assert.equal(batch.rejectedQty, 1);
    assert.ok(batch.finishedBarcode);
    assert.ok(batch.journalNumber);
    assert.equal(batch.consumptions.length, 4);

    // Duplicate completion blocked!
    const dupComp = await request(baseUrl, `/api/production/orders/${orderId}/complete`, {
      method: 'POST', cookie: adminCookie, body: { actual_qty: 20, accepted_qty: 20 },
    });
    assert.equal(dupComp.status, 400);

    // Verify Cashew RM deducted by exactly 1 KG (from 1000 G converted!)
    const kajuAfter = Number(
      (await query('SELECT quantity_on_hand AS q FROM branch_inventory WHERE branch_id = $1 AND product_id = $2', [kitchenId, kajuRmId])).rows[0].q
    );
    assert.equal(Math.round((kajuBefore - kajuAfter) * 1000), 1000);

    // Verify Tilak Road POS branch stock was NOT affected!
    const tilakAfter = Number(
      (await query('SELECT COALESCE(quantity_on_hand,0) AS q FROM branch_inventory WHERE branch_id = $1 AND product_id = $2', [tilakId, ladduFgId])).rows[0]?.q || 0
    );
    assert.equal(tilakAfter, tilakBefore);

    // Reverse batch -> restores RM, removes FG, reverses journal, keeps Trial Balance balanced!
    const rev = await request(baseUrl, `/api/production/batches/${batchId}/reverse`, {
      method: 'POST', cookie: adminCookie, body: { reason: 'Test rollback check' },
    });
    assert.equal(rev.status, 200);
    assert.equal(rev.json.data.batch.status, 'REVERSED');

    const kajuRestored = Number(
      (await query('SELECT quantity_on_hand AS q FROM branch_inventory WHERE branch_id = $1 AND product_id = $2', [kitchenId, kajuRmId])).rows[0].q
    );
    assert.equal(Math.round(kajuRestored * 1000), Math.round(kajuBefore * 1000));

    const tb = await request(baseUrl, '/api/accounting/reports/trial-balance', { cookie: adminCookie });
    assert.equal(tb.status, 200);
    assert.equal(tb.json.data.isBalanced, true);
  });

  it('creates a new recipe version without overwriting v1', async () => {
    const code = `RCP-VTEST-${Date.now()}`;
    const v1 = await request(baseUrl, '/api/recipes', {
      method: 'POST', cookie: adminCookie,
      body: {
        recipe_code: code, recipe_name: 'Version Test Sweet', finished_product_id: ladduFgId,
        standard_batch_yield: 5, yield_unit: 'KG',
        ingredients: [{ raw_material_id: gheeRmId, required_qty: 2, unit: 'KG' }],
      },
    });
    assert.equal(v1.status, 201);
    const v2 = await request(baseUrl, `/api/recipes/${v1.json.data.recipe.id}/versions`, {
      method: 'POST', cookie: adminCookie,
      body: {
        recipe_name: 'Version Test Sweet v2',
        ingredients: [{ raw_material_id: gheeRmId, required_qty: 2.5, unit: 'KG' }],
      },
    });
    assert.equal(v2.status, 201);
    assert.equal(v2.json.data.recipe.versionNumber, 2);

    const vers = await request(baseUrl, `/api/recipes/${v2.json.data.recipe.id}/versions`, { cookie: adminCookie });
    assert.equal(vers.json.data.versions.length, 2);
  });
});
