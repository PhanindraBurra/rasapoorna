const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const { query, closePool } = require('../src/config/db');
const { hashPassword, hashPin } = require('../src/utils/crypto');

const PREFIX = `m4_${Date.now()}_`;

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

describe('Module 4: Barcode Labels & POS Batch Lookup End-to-End', () => {
  let server;
  let baseUrl;
  let adminCookie;
  let cashierCookie;
  let kitchenId;
  let tilakId;
  let productId;
  let validBatchId;
  let expiredBatchId;
  let blockedBatchId;
  let barcodeId;
  let barcodeValue;

  before(async () => {
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const adminRole = (await query("SELECT id FROM roles WHERE role_name = 'SUPER_ADMIN'")).rows[0].id;
    const cashierRole = (await query("SELECT id FROM roles WHERE role_name = 'POS_CASHIER'")).rows[0].id;
    kitchenId = (await query("SELECT id FROM branches WHERE branch_code = 'CENTRAL_KITCHEN'")).rows[0].id;
    tilakId = (await query("SELECT id FROM branches WHERE branch_code = 'TILAK_ROAD'")).rows[0].id;
    const counterId = (await query('SELECT id FROM pos_counters WHERE branch_id = $1 LIMIT 1', [tilakId])).rows[0].id;
    productId = (await query("SELECT id FROM products WHERE product_code = 'MK-SW-001'")).rows[0].id;

    // Create 3 isolated test batches at Central Kitchen: valid, expired, blocked
    const vRes = await query(
      `INSERT INTO inventory_batches (branch_id, product_id, batch_number, pack_size, mrp, unit_cost, mfg_date, best_before_date, quantity_on_hand, source_type)
       VALUES ($1, $2, $3, '1 kg', 540.00, 340.00, CURRENT_DATE, CURRENT_DATE + 10, 25, 'PRODUCTION') RETURNING id`,
      [kitchenId, productId, `${PREFIX}VAL`]
    );
    validBatchId = vRes.rows[0].id;

    const eRes = await query(
      `INSERT INTO inventory_batches (branch_id, product_id, batch_number, pack_size, mrp, unit_cost, mfg_date, best_before_date, quantity_on_hand, source_type)
       VALUES ($1, $2, $3, '1 kg', 540.00, 340.00, CURRENT_DATE - 20, CURRENT_DATE - 2, 5, 'PRODUCTION') RETURNING id`,
      [kitchenId, productId, `${PREFIX}EXP`]
    );
    expiredBatchId = eRes.rows[0].id;

    const bRes = await query(
      `INSERT INTO inventory_batches (branch_id, product_id, batch_number, pack_size, mrp, unit_cost, mfg_date, best_before_date, quantity_on_hand, source_type, is_blocked, block_reason)
       VALUES ($1, $2, $3, '1 kg', 540.00, 340.00, CURRENT_DATE, CURRENT_DATE + 10, 5, 'PRODUCTION', TRUE, 'Quality hold') RETURNING id`,
      [kitchenId, productId, `${PREFIX}BLK`]
    );
    blockedBatchId = bRes.rows[0].id;

    const pass = 'AdminM4@123';
    await query(
      "INSERT INTO users (full_name, username, email, password_hash, role_id, is_active) VALUES ('M4 Admin', $1, $2, $3, $4, TRUE)",
      [`${PREFIX}admin`, `${PREFIX}admin@local.test`, await hashPassword(pass), adminRole]
    );
    await query(
      "INSERT INTO users (full_name, username, pin_hash, role_id, branch_id, pos_counter_id, is_active) VALUES ('M4 Cashier', $1, $2, $3, $4, $5, TRUE)",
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

  it('blocks unauthorized POS cashier from generating/viewing barcode registry', async () => {
    assert.equal((await request(baseUrl, '/api/barcodes', { cookie: cashierCookie })).status, 403);
    assert.equal((await request(baseUrl, '/api/barcodes/generate', {
      method: 'POST', cookie: cashierCookie, body: { scope_type: 'BATCH', inventory_batch_id: validBatchId },
    })).status, 403);
  });

  it('generates Code-128 batch barcode, reuses on duplicate request, logs print & reprint honestly', async () => {
    const gen1 = await request(baseUrl, '/api/barcodes/generate', {
      method: 'POST', cookie: adminCookie,
      body: { scope_type: 'BATCH', inventory_batch_id: validBatchId, barcode_type: 'CODE128' },
    });
    assert.equal(gen1.status, 201);
    barcodeId = gen1.json.data.barcode.barcodeId;
    barcodeValue = gen1.json.data.barcode.barcodeValue;
    assert.ok(barcodeValue);
    assert.equal(gen1.json.data.barcode.mrp, 540);
    assert.ok(gen1.json.data.barcode.fssaiNo);

    // Duplicate generation MUST return existing barcode identity (status 200, alreadyExists: true)
    const gen2 = await request(baseUrl, '/api/barcodes/generate', {
      method: 'POST', cookie: adminCookie,
      body: { scope_type: 'BATCH', inventory_batch_id: validBatchId },
    });
    assert.equal(gen2.status, 200);
    assert.equal(gen2.json.data.alreadyExists, true);
    assert.equal(gen2.json.data.barcode.barcodeValue, barcodeValue);

    // Print request logs PRINT_REQUESTED
    const pr = await request(baseUrl, '/api/barcodes/print-request', {
      method: 'POST', cookie: adminCookie,
      body: { barcode_id: barcodeId, print_layout: 'A4_24', copies: 6, start_position: 3 },
    });
    assert.equal(pr.status, 201);
    assert.equal(pr.json.data.printLog.status, 'PRINT_REQUESTED');

    // Reprint keeps SAME barcode identity and logs REPRINT_REQUESTED
    const rp = await request(baseUrl, `/api/barcodes/${barcodeId}/reprint`, {
      method: 'POST', cookie: adminCookie,
      body: { print_layout: 'THERMAL_50X25', copies: 2 },
    });
    assert.equal(rp.status, 201);
    assert.equal(rp.json.data.printLog.status, 'REPRINT_REQUESTED');
    assert.equal(rp.json.data.label.barcodeValue, barcodeValue);
    assert.equal(rp.json.data.label.printCount, 8);
  });

  it('bulk generates barcodes and isolates Central Kitchen stock from POS branch lookup', async () => {
    const bulk = await request(baseUrl, '/api/barcodes/bulk-generate', {
      method: 'POST', cookie: adminCookie,
      body: { batch_ids: [validBatchId, expiredBatchId, blockedBatchId] },
    });
    assert.equal(bulk.status, 200);
    assert.equal(bulk.json.data.skipped.length, 1); // validBatchId already exists
    assert.equal(bulk.json.data.succeeded.length, 2);

    const expCode = bulk.json.data.succeeded.find((b) => b.inventoryBatchId === expiredBatchId).barcodeValue;
    const blkCode = bulk.json.data.succeeded.find((b) => b.inventoryBatchId === blockedBatchId).barcodeValue;

    // Valid batch at POS Tilak Road returns stockQty 0 (Central Kitchen's 25 is NOT leaked!)
    const posValid = await request(baseUrl, `/api/pos/products/barcode/${encodeURIComponent(barcodeValue)}?branch_id=${tilakId}`, { cookie: cashierCookie });
    assert.equal(posValid.status, 200);
    assert.equal(posValid.json.data.product.batchId, validBatchId);
    assert.equal(posValid.json.data.product.stockQty, 0);

    // Same barcode for Transfer / Central Kitchen sees 25
    const ckLookup = await request(baseUrl, `/api/barcodes/lookup/${encodeURIComponent(barcodeValue)}?branch_id=${kitchenId}`, { cookie: adminCookie });
    assert.equal(ckLookup.status, 200);
    assert.equal(ckLookup.json.data.product.stockQty, 25);

    // Expired batch REJECTED at POS
    const posExp = await request(baseUrl, `/api/pos/products/barcode/${encodeURIComponent(expCode)}?branch_id=${tilakId}`, { cookie: cashierCookie });
    assert.equal(posExp.status, 400);
    assert.match(posExp.json.message, /expired/i);

    // Blocked/recalled batch REJECTED at POS
    const posBlk = await request(baseUrl, `/api/pos/products/barcode/${encodeURIComponent(blkCode)}?branch_id=${tilakId}`, { cookie: cashierCookie });
    assert.equal(posBlk.status, 400);
    assert.match(posBlk.json.message, /blocked|recalled/i);
  });

  it('supersedes old barcode on regenerate and blocks scanning the superseded value', async () => {
    const reg = await request(baseUrl, `/api/barcodes/${barcodeId}/regenerate`, {
      method: 'POST', cookie: adminCookie,
      body: { reason: 'Damaged roll reprint series' },
    });
    assert.equal(reg.status, 200);
    const newCode = reg.json.data.barcode.barcodeValue;
    assert.notEqual(newCode, barcodeValue);

    // Old barcode rejected
    const oldLookup = await request(baseUrl, `/api/barcodes/lookup/${encodeURIComponent(barcodeValue)}`, { cookie: adminCookie });
    assert.equal(oldLookup.status, 400);
    assert.match(oldLookup.json.message, /superseded/i);

    // New barcode resolves to the exact same batch
    const newLookup = await request(baseUrl, `/api/barcodes/lookup/${encodeURIComponent(newCode)}?branch_id=${kitchenId}`, { cookie: adminCookie });
    assert.equal(newLookup.status, 200);
    assert.equal(newLookup.json.data.product.batchId, validBatchId);
  });
});
