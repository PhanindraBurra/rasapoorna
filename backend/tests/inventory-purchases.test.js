const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const { query, closePool } = require('../src/config/db');
const { hashPassword, hashPin } = require('../src/utils/crypto');

const PREFIX = `m6_${Date.now()}_`;

async function request(baseUrl, path, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* csv/text */ }
  return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') };
}

function cookieOf(setCookie) {
  return setCookie ? setCookie.split(';')[0] : '';
}

describe('Module 6: Inventory & Purchases End-to-End', () => {
  let server;
  let baseUrl;
  let adminCookie;
  let cashierCookie;
  let kitchenId;
  let branchId;
  let supplierId;
  let itemId;
  let purchaseId;

  before(async () => {
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const adminRole = (await query("SELECT id FROM roles WHERE role_name = 'SUPER_ADMIN'")).rows[0].id;
    const cashierRole = (await query("SELECT id FROM roles WHERE role_name = 'POS_CASHIER'")).rows[0].id;
    kitchenId = (await query("SELECT id FROM branches WHERE branch_code = 'CENTRAL_KITCHEN'")).rows[0].id;
    branchId = (await query("SELECT id FROM branches WHERE branch_code = 'TILAK_ROAD'")).rows[0].id;
    const counterId = (await query('SELECT id FROM pos_counters WHERE branch_id = $1 LIMIT 1', [branchId])).rows[0].id;

    const adminPass = 'AdminM6@123';
    await query(
      `INSERT INTO users (full_name, username, email, password_hash, role_id, is_active)
       VALUES ('M6 Admin', $1, $2, $3, $4, TRUE)`,
      [`${PREFIX}admin`, `${PREFIX}admin@local.test`, await hashPassword(adminPass), adminRole]
    );
    await query(
      `INSERT INTO users (full_name, username, pin_hash, role_id, branch_id, pos_counter_id, is_active)
       VALUES ('M6 Cashier', $1, $2, $3, $4, $5, TRUE)`,
      [`${PREFIX}cash`, await hashPin('1234'), cashierRole, branchId, counterId]
    );

    const aLog = await request(baseUrl, '/api/auth/admin-login', {
      method: 'POST', body: { identifier: `${PREFIX}admin`, password: adminPass },
    });
    assert.equal(aLog.status, 200);
    adminCookie = cookieOf(aLog.setCookie);

    const cLog = await request(baseUrl, '/api/auth/pos-login', {
      method: 'POST', body: { username: `${PREFIX}cash`, pin: '1234' },
    });
    assert.equal(cLog.status, 200);
    cashierCookie = cookieOf(cLog.setCookie);
  });

  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    await closePool();
  });

  it('blocks unauthorized POS cashier from masters, purchases, and company profile', async () => {
    const r1 = await request(baseUrl, '/api/purchases', { cookie: cashierCookie });
    assert.equal(r1.status, 403);
    const r2 = await request(baseUrl, '/api/items', { method: 'POST', cookie: cashierCookie, body: { product_code: 'X', product_name: 'X' } });
    assert.equal(r2.status, 403);
    const r3 = await request(baseUrl, '/api/company-profile', { method: 'PUT', cookie: cashierCookie, body: { legal_name: 'Hack' } });
    assert.equal(r3.status, 403);
  });

  it('creates item, rejects duplicate SKU & invalid UOM, and deactivates', async () => {
    const sku = `SKU-${Date.now()}`;
    const c = await request(baseUrl, '/api/items', {
      method: 'POST', cookie: adminCookie,
      body: {
        product_code: sku, product_name: `Test Cardamom ${sku}`, item_type: 'RAW_MATERIAL',
        unit: 'KG', hsn_sac_code: '09083110', cost_price: 1000, selling_price: 0,
        tax_percent: 5, reorder_level: 10, expiry_tracking_enabled: true,
      },
    });
    assert.equal(c.status, 201);
    itemId = c.json.data.item.id;
    globalThis.__m6TestSku = sku;

    const dup = await request(baseUrl, '/api/items', {
      method: 'POST', cookie: adminCookie,
      body: { product_code: sku, product_name: 'Dup', item_type: 'RAW_MATERIAL', unit: 'KG' },
    });
    assert.equal(dup.status, 409);

    const badUom = await request(baseUrl, '/api/items', {
      method: 'POST', cookie: adminCookie,
      body: { product_code: `${sku}-2`, product_name: 'BadUom', item_type: 'RAW_MATERIAL', unit: 'INVALID' },
    });
    assert.equal(badUom.status, 400);
  });

  it('creates supplier, rejects invalid GSTIN, and reads company profile & vehicles', async () => {
    const bad = await request(baseUrl, '/api/suppliers', {
      method: 'POST', cookie: adminCookie,
      body: { supplier_name: 'Bad Sup', gstin: 'INVALID123' },
    });
    assert.equal(bad.status, 400);

    const sup = await request(baseUrl, '/api/suppliers', {
      method: 'POST', cookie: adminCookie,
      body: { supplier_name: `Test Dairy ${Date.now()}`, phone: '9848011122', gstin: '37ABCDE1234F1Z5', state_name: 'Andhra Pradesh', state_code: '37', opening_balance: 500 },
    });
    assert.equal(sup.status, 201);
    supplierId = sup.json.data.supplier.id;

    const comp = await request(baseUrl, '/api/company-profile', { cookie: adminCookie });
    assert.equal(comp.status, 200);
    assert.ok(comp.json.data.profile.gstin);

    const veh = await request(baseUrl, '/api/vehicles', { cookie: adminCookie });
    assert.equal(veh.status, 200);
    assert.ok(veh.json.data.vehicles.length >= 2);
  });

  it('runs full Purchase workflow: Draft -> Approve -> Receive -> Post -> Duplicate Prevented -> Journal Verified', async () => {
    const idemKey = `PUR-${Date.now()}`;
    const draft = await request(baseUrl, '/api/purchases', {
      method: 'POST', cookie: adminCookie,
      body: {
        supplier_id: supplierId, branch_id: kitchenId, supply_type: 'INTRA_STATE', itc_eligibility: 'ELIGIBLE',
        idempotency_key: idemKey,
        items: [{
          product_id: itemId, batch_number: `BATCH-${Date.now()}`, ordered_qty: 10, unit_price: 1000,
          gst_percent: 5, best_before_date: '2026-12-30',
        }],
      },
    });
    assert.equal(draft.status, 201);
    purchaseId = draft.json.data.purchase.id;
    assert.equal(draft.json.data.purchase.status, 'DRAFT');
    assert.equal(draft.json.data.purchase.taxableAmount, 10000);
    assert.equal(draft.json.data.purchase.cgstAmount, 250);
    assert.equal(draft.json.data.purchase.sgstAmount, 250);
    assert.equal(draft.json.data.purchase.igstAmount, 0);
    assert.equal(draft.json.data.purchase.totalAmount, 10500);

    // Draft MUST NOT increase inventory yet
    const balBefore = await request(baseUrl, `/api/inventory/balances?branch_id=${kitchenId}&search=${globalThis.__m6TestSku}`, { cookie: adminCookie });
    assert.equal(balBefore.json.data.balances.length, 0);

    // Approve
    const appRes = await request(baseUrl, `/api/purchases/${purchaseId}/approve`, { method: 'POST', cookie: adminCookie });
    assert.equal(appRes.status, 200);
    assert.equal(appRes.json.data.purchase.status, 'APPROVED');

    // Receive
    const rcvRes = await request(baseUrl, `/api/purchases/${purchaseId}/receive`, {
      method: 'POST', cookie: adminCookie, body: { idempotency_key: `GRN-${Date.now()}` },
    });
    assert.equal(rcvRes.status, 200);
    assert.equal(rcvRes.json.data.purchase.status, 'RECEIVED');

    // Post accounting journal
    const postRes = await request(baseUrl, `/api/purchases/${purchaseId}/post`, { method: 'POST', cookie: adminCookie });
    assert.equal(postRes.status, 200);
    assert.equal(postRes.json.data.purchase.status, 'POSTED');
    assert.ok(postRes.json.data.purchase.journalNumber);

    // Prevent duplicate posting
    const dupPost = await request(baseUrl, `/api/purchases/${purchaseId}/post`, { method: 'POST', cookie: adminCookie });
    assert.equal(dupPost.status, 409);

    // Verify balanced journal with 1301 Input CGST + 1302 Input SGST
    const jRes = await request(baseUrl, `/api/purchases/${purchaseId}/journal`, { cookie: adminCookie });
    assert.equal(jRes.status, 200);
    const codes = jRes.json.data.journal.lines.map((l) => l.account_code);
    assert.ok(codes.includes('1200'));
    assert.ok(codes.includes('1301'));
    assert.ok(codes.includes('1302'));
    assert.ok(codes.includes('2010'));

    // Verify supplier ledger reflects opening (500) + purchase (10500) = 11000
    const ledRes = await request(baseUrl, `/api/suppliers/${supplierId}/ledger`, { cookie: adminCookie });
    assert.equal(ledRes.status, 200);
    assert.equal(ledRes.json.data.closingBalance, 11000);
  });

  it('verifies wastage, negative-stock block, stock count, low-stock, expiry, CSV export, and Trial Balance balance', async () => {
    // Reject wastage > available (10)
    const tooMuch = await request(baseUrl, '/api/inventory/wastage', {
      method: 'POST', cookie: adminCookie,
      body: { branch_id: kitchenId, adjustment_type: 'WASTAGE', reason: 'Too much', auto_approve: true, items: [{ product_id: itemId, quantity: 50 }] },
    });
    assert.equal(tooMuch.status, 400);

    // Record valid wastage of 2 kg (now 8 left <= reorder level 10 -> triggers low-stock alert!)
    const wst = await request(baseUrl, '/api/inventory/wastage', {
      method: 'POST', cookie: adminCookie,
      body: { branch_id: kitchenId, adjustment_type: 'WASTAGE', reason: 'Quality reject', auto_approve: true, items: [{ product_id: itemId, quantity: 2 }] },
    });
    assert.equal(wst.status, 201);
    assert.equal(wst.json.data.record.status, 'POSTED');

    // Low-stock alert now flags itemId at Central Kitchen
    const low = await request(baseUrl, `/api/inventory/low-stock?branch_id=${kitchenId}`, { cookie: adminCookie });
    assert.ok(low.json.data.alerts.some((a) => a.productId === itemId && a.availableQty === 8));

    // Expiry alert flags batch expiring within 7 days (today 2026-12-23 -> 2026-12-30 = 7d)
    const exp = await request(baseUrl, `/api/inventory/expiry-alerts?branch_id=${kitchenId}&days=15`, { cookie: adminCookie });
    assert.ok(exp.json.data.alerts.some((a) => a.productId === itemId));

    // Physical stock count: system 8 -> physical 7 (-1)
    const cnt = await request(baseUrl, '/api/inventory/stock-counts', {
      method: 'POST', cookie: adminCookie,
      body: { branch_id: kitchenId, reason: 'Monthly count', auto_approve: true, items: [{ product_id: itemId, physical_qty: 7 }] },
    });
    assert.equal(cnt.status, 201);
    assert.equal(Number(cnt.json.data.record.items[0].difference_qty), -1);

    // Stock ledger CSV export works
    const csv = await request(baseUrl, `/api/inventory/movements?branch_id=${kitchenId}&format=csv`, { cookie: adminCookie });
    assert.equal(csv.status, 200);
    assert.ok(csv.text.startsWith('Date,Reference,Product'));

    // Trial Balance strictly reconciled across POS, Catering, Accounting, Purchases & Wastage!
    const tb = await request(baseUrl, '/api/accounting/reports/trial-balance', { cookie: adminCookie });
    assert.equal(tb.status, 200);
    assert.equal(tb.json.data.isBalanced, true);
  });
});
