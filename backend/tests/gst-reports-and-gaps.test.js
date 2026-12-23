const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const { query, closePool } = require('../src/config/db');
const { hashPassword, hashPin } = require('../src/utils/crypto');

const PREFIX = `gst_${Date.now()}_`;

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

describe('GST & Reports + Modules 1-4 Gap Closure End-to-End', () => {
  let server;
  let baseUrl;
  let adminCookie;
  let cashierCookie;
  let tilakId;
  let counterId;
  let productId;
  let customerId;
  let walkInId;
  let creditInvoiceId;
  let sessionId;

  before(async () => {
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const adminRole = (await query("SELECT id FROM roles WHERE role_name = 'SUPER_ADMIN'")).rows[0].id;
    const cashierRole = (await query("SELECT id FROM roles WHERE role_name = 'POS_CASHIER'")).rows[0].id;

    tilakId = (await query("SELECT id FROM branches WHERE branch_code = 'TILAK_ROAD'")).rows[0].id;
    counterId = (await query("SELECT id FROM pos_counters WHERE counter_code = 'TR-POS-2'")).rows[0].id;
    productId = (await query("SELECT id FROM products WHERE product_code = 'MK-SW-001'")).rows[0].id;
    walkInId = (await query('SELECT id FROM customers WHERE is_walk_in = TRUE LIMIT 1')).rows[0].id;

    // Ensure enough stock at Tilak Road
    await query(
      `INSERT INTO branch_inventory (branch_id, product_id, quantity_on_hand) VALUES ($1, $2, 0)
       ON CONFLICT (branch_id, product_id) DO NOTHING`,
      [tilakId, productId]
    );
    await query('UPDATE branch_inventory SET quantity_on_hand = quantity_on_hand + 50 WHERE branch_id = $1 AND product_id = $2', [tilakId, productId]);

    // Close any lingering OPEN session on TR-POS-1
    await query("UPDATE pos_sessions SET status = 'CLOSED', closed_at = NOW() WHERE pos_counter_id = $1 AND status = 'OPEN'", [counterId]);

    const pass = 'AdminGst@123';
    await query("INSERT INTO users (full_name, username, email, password_hash, role_id, is_active) VALUES ('GST Admin', $1, $2, $3, $4, TRUE)", [`${PREFIX}admin`, `${PREFIX}admin@local.test`, await hashPassword(pass), adminRole]);
    await query("INSERT INTO users (full_name, username, pin_hash, role_id, branch_id, pos_counter_id, is_active) VALUES ('GST Cashier', $1, $2, $3, $4, $5, TRUE)", [`${PREFIX}cash`, await hashPin('1234'), cashierRole, tilakId, counterId]);

    adminCookie = cookieOf((await request(baseUrl, '/api/auth/admin-login', { method: 'POST', body: { identifier: `${PREFIX}admin`, password: pass } })).setCookie);
    cashierCookie = cookieOf((await request(baseUrl, '/api/auth/pos-login', { method: 'POST', body: { username: `${PREFIX}cash`, pin: '1234' } })).setCookie);

    const cust = await request(baseUrl, '/api/customers', {
      method: 'POST', cookie: adminCookie,
      body: { full_name: `${PREFIX}B2B Buyer`, phone: '9848011223', gstin: '36AABCT1234F1Z5' },
    });
    assert.equal(cust.status, 201);
    customerId = cust.json.data.customer.id;
  });

  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    await closePool();
  });

  it('blocks unauthorized POS cashier from GST & Contra endpoints', async () => {
    assert.equal((await request(baseUrl, '/api/gst/dashboard', { cookie: cashierCookie })).status, 403);
    assert.equal((await request(baseUrl, '/api/gst/gstr1', { cookie: cashierCookie })).status, 403);
    assert.equal((await request(baseUrl, '/api/accounting/contra-vouchers', { method: 'POST', cookie: cashierCookie, body: {} })).status, 403);
  });

  it('uses TR FY branch series, computes IGST & CGST/SGST splits, blocks walk-in CREDIT, posts CREDIT to 1100 AR, collects AR', async () => {
    // Open session
    const sess = await request(baseUrl, '/api/pos/sessions/open', {
      method: 'POST', cookie: cashierCookie,
      body: { opening_cash: 1000 },
    });
    assert.equal(sess.status, 201, JSON.stringify(sess.json));
    sessionId = sess.json.data.session.id;

    // Walk-in CREDIT blocked
    const badCredit = await request(baseUrl, '/api/pos/bills', {
      method: 'POST', cookie: cashierCookie,
      body: {
        customer_id: walkInId,
        items: [{ product_id: productId, quantity: 1 }],
        payments: [{ method_code: 'CREDIT', amount: 9999 }],
      },
    });
    assert.equal(badCredit.status, 400);

    // Intra-state CASH sale (TR/FY/####, CGST + SGST)
    const prodInfo = (await query('SELECT selling_price, tax_percent FROM products WHERE id = $1', [productId])).rows[0];
    const lineGross = Number(prodInfo.selling_price);
    const lineTax = Math.round(lineGross * Number(prodInfo.tax_percent)) / 100;
    const expectedTotal = Math.round((lineGross + lineTax) * 100) / 100;

    const intra = await request(baseUrl, '/api/pos/bills', {
      method: 'POST', cookie: cashierCookie,
      body: {
        customer_id: walkInId,
        place_of_supply: 'Andhra Pradesh',
        items: [{ product_id: productId, quantity: 1 }],
        payments: [{ method_code: 'CASH', amount: expectedTotal }],
      },
    });
    assert.equal(intra.status, 201, JSON.stringify(intra.json));
    assert.match(intra.json.data.invoice.invoiceNumber, /^TR\/\d{2}-\d{2}\/\d{4}$/);
    assert.equal(intra.json.data.invoice.supplyType, 'INTRA_STATE');
    assert.equal(intra.json.data.invoice.igstAmount, 0);
    assert.ok(intra.json.data.invoice.cgstAmount + intra.json.data.invoice.sgstAmount === intra.json.data.invoice.taxAmount);

    // Inter-state B2B CREDIT sale (GSTIN 36... Telangana -> IGST, 1100 AR)
    const inter = await request(baseUrl, '/api/pos/bills', {
      method: 'POST', cookie: cashierCookie,
      body: {
        customer_id: customerId,
        items: [{ product_id: productId, quantity: 1 }],
        payments: [{ method_code: 'CREDIT', amount: expectedTotal }],
      },
    });
    assert.equal(inter.status, 201, JSON.stringify(inter.json));
    assert.equal(inter.json.data.invoice.supplyType, 'INTER_STATE');
    assert.equal(inter.json.data.invoice.cgstAmount, 0);
    assert.equal(inter.json.data.invoice.sgstAmount, 0);
    assert.equal(inter.json.data.invoice.igstAmount, inter.json.data.invoice.taxAmount);
    assert.equal(inter.json.data.invoice.paymentStatus, 'UNPAID');
    creditInvoiceId = inter.json.data.invoice.id;

    // Collect partial AR payment (₹200 via UPI)
    const coll = await request(baseUrl, '/api/accounting/customer-payments', {
      method: 'POST', cookie: adminCookie,
      body: { invoice_id: creditInvoiceId, amount: 200, payment_method_code: 'UPI', reference_number: 'UTR-AR-01' },
    });
    assert.equal(coll.status, 201, JSON.stringify(coll.json));
    assert.equal(coll.json.data.payment.payment_status, 'PARTIALLY_PAID');

    // Customer Party Ledger verifies debit (credit sale) & credit (collection)
    const ledger = await request(baseUrl, `/api/accounting/reports/customer-ledger/${customerId}`, { cookie: adminCookie });
    assert.equal(ledger.status, 200);
    assert.equal(ledger.json.data.totalDebit, expectedTotal);
    assert.equal(ledger.json.data.totalCredit, 200);
    assert.equal(Math.round((ledger.json.data.closingBalance - (expectedTotal - 200)) * 100), 0);
  });

  it('closes POS session with Indian denomination count and supports authorized reopen', async () => {
    const close = await request(baseUrl, `/api/pos/sessions/${sessionId}/close`, {
      method: 'POST', cookie: cashierCookie,
      body: { denomination_json: { 500: 2, 200: 2, 100: 1, 50: 1, 20: 1, 10: 1, 5: 0, 2: 0, 1: 0, coins: 15 }, closing_notes: 'Denom tally test' },
    });
    assert.equal(close.status, 200, JSON.stringify(close.json));
    // 2*500 + 2*200 + 100 + 50 + 20 + 10 + 15 = 1595
    assert.equal(close.json.data.session.actualCash, 1595);
    assert.ok(close.json.data.session.denominationJson);

    // Unauthorized cashier cannot reopen
    assert.equal((await request(baseUrl, `/api/pos/sessions/${sessionId}/reopen`, { method: 'POST', cookie: cashierCookie, body: { reason: 'No' } })).status, 403);

    // Authorized admin can reopen with reason
    const reopen = await request(baseUrl, `/api/pos/sessions/${sessionId}/reopen`, {
      method: 'POST', cookie: adminCookie, body: { reason: 'Missed late cash receipt' },
    });
    assert.equal(reopen.status, 200);
    assert.equal(reopen.json.data.session.status, 'OPEN');

    // Close again cleanly
    await request(baseUrl, `/api/pos/sessions/${sessionId}/close`, { method: 'POST', cookie: adminCookie, body: { actual_cash: 1595 } });
  });

  it('creates Catering booking -> advance receipt -> SAC 996334 branch-series final invoice', async () => {
    const bk = await request(baseUrl, '/api/catering/bookings', {
      method: 'POST', cookie: adminCookie,
      body: {
        customer_id: customerId,
        branch_id: tilakId,
        event_type: 'GST Test Reception',
        event_date: new Date().toISOString().slice(0, 10),
        guest_count: 50,
        items: [{ item_name: 'Buffet Package', quantity: 10, unit_price: 500, tax_percent: 5, is_custom_item: true }],
      },
    });
    assert.equal(bk.status, 201, JSON.stringify(bk.json));
    const bkId = bk.json.data.booking.id;

    const pay = await request(baseUrl, `/api/catering/bookings/${bkId}/payments`, {
      method: 'POST', cookie: adminCookie,
      body: { payment_type: 'ADVANCE', payment_method_code: 'UPI', amount: 2000 },
    });
    assert.equal(pay.status, 201);
    const payId = pay.json.data.booking.payments[0].id;

    // Printable Advance Receipt
    const rcp = await request(baseUrl, `/api/catering/bookings/${bkId}/payments/${payId}/receipt`, { cookie: adminCookie });
    assert.equal(rcp.status, 200);
    assert.equal(rcp.json.data.receipt.amountReceived, 2000);
    assert.equal(rcp.json.data.receipt.booking.sacCode, '996334');

    // Final Invoice with TR-CAT branch FY series & SAC 996334
    const inv = await request(baseUrl, `/api/catering/bookings/${bkId}/invoice`, { method: 'POST', cookie: adminCookie });
    assert.equal(inv.status, 201, JSON.stringify(inv.json));
    assert.match(inv.json.data.invoice.invoice_number, /^TR-CAT\/\d{2}-\d{2}\/\d{4}$/);
    assert.equal(inv.json.data.invoice.sac_code, '996334');
  });

  it('posts Contra Voucher (Cash -> Bank) and blocks same-account transfer', async () => {
    const cashAcc = (await query("SELECT id FROM chart_of_accounts WHERE account_code = '1010'")).rows[0].id;
    const bankAcc = (await query("SELECT id FROM chart_of_accounts WHERE account_code = '1020'")).rows[0].id;

    const bad = await request(baseUrl, '/api/accounting/contra-vouchers', {
      method: 'POST', cookie: adminCookie,
      body: { from_account_id: cashAcc, to_account_id: cashAcc, amount: 500, narration: 'Invalid' },
    });
    assert.equal(bad.status, 400);

    const ok = await request(baseUrl, '/api/accounting/contra-vouchers', {
      method: 'POST', cookie: adminCookie,
      body: { from_account_id: cashAcc, to_account_id: bankAcc, branch_id: tilakId, amount: 500, narration: 'Deposit to bank' },
    });
    assert.equal(ok.status, 201, JSON.stringify(ok.json));
    assert.match(ok.json.data.voucher.voucher_number, /^CN-/);
  });

  it('serves GST Dashboard, GSTR-1 (JSON/CSV), GSTR-3B, HSN/SAC, Document Register, Analytics, Day Book, Cash Book & balanced Trial Balance', async () => {
    const dash = await request(baseUrl, '/api/gst/dashboard', { cookie: adminCookie });
    assert.equal(dash.status, 200);
    assert.ok(dash.json.data.summary.invoiceCount >= 3);

    const g1 = await request(baseUrl, '/api/gst/gstr1', { cookie: adminCookie });
    assert.equal(g1.status, 200);
    assert.ok(g1.json.data.b2b.length >= 1);
    const g1Json = await request(baseUrl, '/api/gst/gstr1?format=json', { cookie: adminCookie });
    assert.equal(g1Json.status, 200);
    const g1Csv = await request(baseUrl, '/api/gst/gstr1?format=csv', { cookie: adminCookie });
    assert.equal(g1Csv.status, 200);
    assert.ok(g1Csv.text.startsWith('Section,Invoice/Ref'));

    const g3b = await request(baseUrl, '/api/gst/gstr3b', { cookie: adminCookie });
    assert.equal(g3b.status, 200);
    assert.equal(g3b.json.data.ledgerReconciliation.outputReconciled, true);

    const hsn = await request(baseUrl, '/api/gst/hsn-summary', { cookie: adminCookie });
    assert.equal(hsn.status, 200);
    assert.ok(hsn.json.data.rows.some((r) => r.hsnSacCode === '996334'));

    const docs = await request(baseUrl, '/api/gst/document-register', { cookie: adminCookie });
    assert.equal(docs.status, 200);
    assert.ok(docs.json.data.rows.some((r) => r.seriesPrefix === 'TR'));

    const bb = await request(baseUrl, '/api/gst/analytics/branch-brand', { cookie: adminCookie });
    assert.equal(bb.status, 200);
    const bi = await request(baseUrl, '/api/gst/analytics/branch-item', { cookie: adminCookie });
    assert.equal(bi.status, 200);
    const bp = await request(baseUrl, '/api/gst/analytics/branch-payment-mode', { cookie: adminCookie });
    assert.equal(bp.status, 200);

    const dbk = await request(baseUrl, '/api/accounting/reports/day-book', { cookie: adminCookie });
    assert.equal(dbk.status, 200);
    assert.equal(dbk.json.data.isBalanced, true);

    const cbk = await request(baseUrl, `/api/accounting/reports/cash-book?pos_counter_id=${counterId}`, { cookie: adminCookie });
    assert.equal(cbk.status, 200);
    assert.ok(cbk.json.data.entries.length >= 1);

    const tb = await request(baseUrl, '/api/accounting/reports/trial-balance', { cookie: adminCookie });
    assert.equal(tb.status, 200);
    assert.equal(tb.json.data.isBalanced, true);
  });
});
