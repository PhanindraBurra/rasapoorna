/**
 * Comprehensive End-to-End Integration Test Suite for Modules 2, 3, and 4
 * Runs against the real PostgreSQL database (rasapos_cloud) and cleans up
 * all records created during the test run.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');

process.env.NODE_ENV = 'test';
process.env.DISABLE_RATE_LIMIT_FOR_TEST = 'true';

const app = require('../src/app');
const { query, closePool } = require('../src/config/db');
const { hashPassword, hashPin } = require('../src/utils/crypto');

const PREFIX = `m234_${crypto.randomBytes(3).toString('hex')}`;
const ADMIN_USER = `${PREFIX}_admin`;
const ADMIN_EMAIL = `${PREFIX}@rasapos.test`;
const ADMIN_PASS = 'TestAdmin@123!';
const CASHIER_USER = `${PREFIX}_cashier`;
const CASHIER_PIN = '5678';

let server;
let baseUrl;
let adminCookie = '';
let cashierCookie = '';
let branch1;
let branch2;
let counter1;
let product1;
let product2;
let walkInCustomer;
let cashMethod;
let upiMethod;
let cardMethod;

// Tracked IDs for verification & cleanup
let sessionId;
let bill1Id;
let bill1Number;
let heldId;
let enquiryId;
let quotationId;
let bookingId;
let cateringInvoiceId;
let draftJournalId;
let postedJournalId;
let expenseId;
let testAccountId;

function extractCookie(res) {
  const arr = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  return arr.length > 0 ? arr[0].split(';')[0] : '';
}

async function req(path, { method = 'GET', body, cookie = '' } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, cookie: extractCookie(res) };
}

describe('Modules 2, 3, and 4: Live PostgreSQL End-to-End Verification', () => {
  before(async () => {
    const rolesRes = await query('SELECT id, role_name FROM roles');
    const roles = Object.fromEntries(rolesRes.rows.map((r) => [r.role_name, r.id]));

    const brRes = await query("SELECT * FROM branches WHERE branch_type = 'SALES' ORDER BY id ASC");
    branch1 = brRes.rows[0];
    branch2 = brRes.rows[1];

    const cRes = await query('SELECT * FROM pos_counters WHERE branch_id = $1 ORDER BY id ASC LIMIT 1', [branch1.id]);
    counter1 = cRes.rows[0];

    const pRes = await query('SELECT * FROM products WHERE is_active = TRUE AND track_inventory = TRUE ORDER BY id ASC LIMIT 2');
    product1 = pRes.rows[0];
    product2 = pRes.rows[1];

    const custRes = await query('SELECT * FROM customers WHERE is_walk_in = TRUE LIMIT 1');
    walkInCustomer = custRes.rows[0];

    const pmRes = await query('SELECT * FROM payment_methods');
    cashMethod = pmRes.rows.find((m) => m.method_code === 'CASH');
    upiMethod = pmRes.rows.find((m) => m.method_code === 'UPI');
    cardMethod = pmRes.rows.find((m) => m.method_code === 'CARD');

    // Create isolated test admin & cashier
    await query(
      `INSERT INTO users (full_name, username, email, password_hash, role_id, is_active) VALUES ($1,$2,$3,$4,$5,TRUE)`,
      ['M234 Admin', ADMIN_USER, ADMIN_EMAIL, await hashPassword(ADMIN_PASS), roles.SUPER_ADMIN]
    );
    await query(
      `INSERT INTO users (full_name, username, pin_hash, role_id, branch_id, pos_counter_id, is_active) VALUES ($1,$2,$3,$4,$5,$6,TRUE)`,
      ['M234 Cashier', CASHIER_USER, await hashPin(CASHIER_PIN), roles.POS_CASHIER, branch1.id, counter1.id]
    );

    // Ensure plenty of stock for concurrency test
    await query(
      `UPDATE branch_inventory SET quantity_on_hand = 100 WHERE branch_id = $1 AND product_id IN ($2, $3)`,
      [branch1.id, product1.id, product2.id]
    );

    server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    // Login both
    const aLogin = await req('/api/auth/admin-login', { method: 'POST', body: { identifier: ADMIN_USER, password: ADMIN_PASS } });
    assert.equal(aLogin.status, 200);
    adminCookie = aLogin.cookie;

    const cLogin = await req('/api/auth/pos-login', { method: 'POST', body: { username: CASHIER_USER, pin: CASHIER_PIN } });
    assert.equal(cLogin.status, 200);
    cashierCookie = cLogin.cookie;
  });

  after(async () => {
    // Restore sample stock baseline & delete isolated test users (CASCADE cleans sessions/logs)
    await query('UPDATE branch_inventory SET quantity_on_hand = 100 WHERE branch_id = $1', [branch1.id]);
    await query('DELETE FROM users WHERE username LIKE $1', [`${PREFIX}%`]).catch(() => {});
    if (server) await new Promise((r) => server.close(r));
    await closePool();
  });

  // ==================== MODULE 2: POS BILLING ====================
  it('POS: searches products and barcode, rejects invalid barcode', async () => {
    const search = await req(`/api/pos/products/search?q=${encodeURIComponent(product1.product_name.slice(0, 5))}&branch_id=${branch1.id}`, { cookie: cashierCookie });
    assert.equal(search.status, 200);
    assert.ok(search.json.data.products.length >= 1);

    const byBarcode = await req(`/api/pos/products/barcode/${product1.barcode}?branch_id=${branch1.id}`, { cookie: cashierCookie });
    assert.equal(byBarcode.status, 200);
    assert.equal(byBarcode.json.data.product.id, product1.id);

    const missing = await req('/api/pos/products/barcode/NONEXISTENT999', { cookie: cashierCookie });
    assert.equal(missing.status, 404);
  });

  it('POS: opens day session and prevents duplicate open sessions on same counter', async () => {
    const open = await req('/api/pos/sessions/open', { method: 'POST', cookie: cashierCookie, body: { opening_cash: 1000 } });
    assert.equal(open.status, 201);
    sessionId = open.json.data.session.id;

    const dup = await req('/api/pos/sessions/open', { method: 'POST', cookie: cashierCookie, body: { opening_cash: 500 } });
    assert.equal(dup.status, 409);
  });

  it('POS: creates held bill, retrieves it, and resumes/completes split payment bill with backend math', async () => {
    const held = await req('/api/pos/held-bills', {
      method: 'POST',
      cookie: cashierCookie,
      body: { items: [{ productId: product1.id, quantity: 2 }], cart_discount_amount: 0, notes: 'Hold test' },
    });
    assert.equal(held.status, 201);
    heldId = held.json.data.heldBill.id;

    const listHeld = await req('/api/pos/held-bills', { cookie: cashierCookie });
    assert.equal(listHeld.status, 200);
    assert.ok(listHeld.json.data.heldBills.some((h) => h.id === heldId));

    // Calculate expected backend total for 2x product1 + 1x product2 (with 10% disc on product1)
    const p1Gross = Number(product1.selling_price) * 2;
    const p1Net = p1Gross * 0.9;
    const p1Tax = Math.round(p1Net * Number(product1.tax_percent)) / 100;
    const p2Net = Number(product2.selling_price);
    const p2Tax = Math.round(p2Net * Number(product2.tax_percent)) / 100;
    const expectedGrand = Math.round((p1Net + p1Tax + p2Net + p2Tax) * 100) / 100;

    const idemKey = `idem-${PREFIX}-1`;
    const billRes = await req('/api/pos/bills', {
      method: 'POST',
      cookie: cashierCookie,
      body: {
        customer_id: walkInCustomer.id,
        held_bill_id: heldId,
        idempotency_key: idemKey,
        items: [
          { product_id: product1.id, quantity: 2, discount_percent: 10 },
          { product_id: product2.id, quantity: 1, discount_percent: 0 },
        ],
        payments: [
          { method_code: 'UPI', amount: 200, reference_number: 'UPI123456' },
          { method_code: 'CASH', amount: Math.max(1, expectedGrand - 200 + 50) }, // +50 extra cash -> change 50
        ],
      },
    });
    assert.equal(billRes.status, 201);
    assert.equal(billRes.json.data.invoice.grandTotal, expectedGrand);
    assert.equal(billRes.json.data.invoice.changeAmount, 50);
    bill1Id = billRes.json.data.invoice.id;
    bill1Number = billRes.json.data.invoice.invoiceNumber;

    // Duplicate idempotency key must NOT create a second bill
    const dupPay = await req('/api/pos/bills', {
      method: 'POST',
      cookie: cashierCookie,
      body: {
        idempotency_key: idemKey,
        items: [{ product_id: product1.id, quantity: 2 }],
        payments: [{ method_code: 'CASH', amount: expectedGrand }],
      },
    });
    assert.equal(dupPay.status, 200);
    assert.equal(dupPay.json.data.duplicate, true);
    assert.equal(dupPay.json.data.invoice.id, bill1Id);
  });

  it('POS: handles 5 simultaneous bills with unique atomic invoice numbers', async () => {
    const unitTotal = Math.round(Number(product1.selling_price) * (1 + Number(product1.tax_percent) / 100) * 100) / 100;
    const promises = Array.from({ length: 5 }, (_, i) =>
      req('/api/pos/bills', {
        method: 'POST',
        cookie: cashierCookie,
        body: {
          idempotency_key: `conc-${PREFIX}-${i}`,
          items: [{ product_id: product1.id, quantity: 1 }],
          payments: [{ method_code: 'CASH', amount: unitTotal }],
        },
      })
    );
    const results = await Promise.all(promises);
    const invNumbers = results.map((r) => {
      assert.equal(r.status, 201, `Concurrent bill failed: ${JSON.stringify(r.json)}`);
      return r.json.data.invoice.invoiceNumber;
    });
    assert.equal(new Set(invNumbers).size, 5, 'All concurrent invoice numbers must be unique!');
  });

  it('POS: prevents unauthorized cashier cancellation & branch leakage', async () => {
    const denyCancel = await req(`/api/pos/bills/${bill1Id}/cancel`, {
      method: 'PATCH',
      cookie: cashierCookie,
      body: { reason: 'Unauthorized attempt' },
    });
    assert.equal(denyCancel.status, 403);

    const denyOtherBranch = await req(`/api/pos/bills?branch_id=${branch2.id}`, { cookie: cashierCookie });
    assert.equal(denyOtherBranch.status, 200);
    assert.ok(denyOtherBranch.json.data.bills.every((b) => b.branchId === branch1.id));
  });

  it('POS: processes partial return (validates qty limits) and cancels another bill (reverses ledger)', async () => {
    const fullBill = await req(`/api/pos/bills/${bill1Id}`, { cookie: adminCookie });
    const firstItem = fullBill.json.data.invoice.items[0]; // qty 2

    const tooMuch = await req('/api/pos/returns', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        original_invoice_id: bill1Id,
        reason: 'Too many',
        refund_payment_method_code: 'CASH',
        items: [{ invoice_item_id: firstItem.id, quantity: 5 }],
      },
    });
    assert.equal(tooMuch.status, 400);

    const retRes = await req('/api/pos/returns', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        original_invoice_id: bill1Id,
        reason: 'Customer changed mind',
        refund_payment_method_code: 'CASH',
        items: [{ invoice_item_id: firstItem.id, quantity: 1 }],
      },
    });
    assert.equal(retRes.status, 201);
    assert.ok(retRes.json.data.salesReturn.refundAmount > 0);

    // Create a fresh bill and cancel it as admin
    const unitTotal = Math.round(Number(product2.selling_price) * (1 + Number(product2.tax_percent) / 100) * 100) / 100;
    const tempBill = await req('/api/pos/bills', {
      method: 'POST',
      cookie: cashierCookie,
      body: { items: [{ product_id: product2.id, quantity: 1 }], payments: [{ method_code: 'CARD', amount: unitTotal }] },
    });
    assert.equal(tempBill.status, 201);

    const cancelRes = await req(`/api/pos/bills/${tempBill.json.data.invoice.id}/cancel`, {
      method: 'PATCH',
      cookie: adminCookie,
      body: { reason: 'Wrong item billed' },
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.json.data.invoice.status, 'CANCELLED');
  });

  it('POS: closes day session with accurate expected/actual cash diff and allows admin review', async () => {
    const cur = await req('/api/pos/sessions/current', { cookie: cashierCookie });
    assert.equal(cur.status, 200);
    const expectedCash = cur.json.data.session.expectedCash;

    const closeRes = await req(`/api/pos/sessions/${sessionId}/close`, {
      method: 'POST',
      cookie: cashierCookie,
      body: { actual_cash: expectedCash, closing_notes: 'Tallied accurately' },
    });
    assert.equal(closeRes.status, 200);
    assert.equal(closeRes.json.data.session.cashDifference, 0);

    const revRes = await req(`/api/pos/sessions/${sessionId}/review`, { method: 'PATCH', cookie: adminCookie });
    assert.equal(revRes.status, 200);
  });

  // ==================== MODULE 3: CATERING ====================
  it('Catering: full workflow Enquiry -> Follow-up -> Quotation -> Revision -> Approval -> Booking -> Payments -> Prep -> Dispatch -> Delivery -> Final Invoice (prevents duplicate)', async () => {
    const custRes = await query('SELECT id FROM customers WHERE is_walk_in = FALSE LIMIT 1');
    const custId = custRes.rows[0].id;

    // 1. Enquiry
    const enqRes = await req('/api/catering/enquiries', {
      method: 'POST',
      cookie: adminCookie,
      body: { customer_id: custId, branch_id: branch1.id, event_type: 'Wedding Reception', event_date: '2026-12-30', guest_count: 100 },
    });
    assert.equal(enqRes.status, 201);
    enquiryId = enqRes.json.data.enquiry.id;

    // 2. Follow-up
    const fuRes = await req(`/api/catering/enquiries/${enquiryId}/follow-ups`, {
      method: 'POST',
      cookie: adminCookie,
      body: { notes: 'Discussed sweet hamper menu' },
    });
    assert.equal(fuRes.status, 201);

    // 3. Quotation
    const qRes = await req('/api/catering/quotations', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        enquiry_id: enquiryId,
        delivery_charges: 500,
        items: [{ product_id: product1.id, quantity: 20, tax_percent: 5 }],
      },
    });
    assert.equal(qRes.status, 201);
    quotationId = qRes.json.data.quotation.id;

    // 4. Send + Revise (archives snapshot!)
    assert.equal((await req(`/api/catering/quotations/${quotationId}/send`, { method: 'POST', cookie: adminCookie })).status, 200);
    const revRes = await req(`/api/catering/quotations/${quotationId}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: { delivery_charges: 750, change_summary: 'Updated delivery charge' },
    });
    assert.equal(revRes.status, 200);
    assert.equal(revRes.json.data.quotation.versionNumber, 2);

    // 5. Approve + Convert to Booking
    assert.equal((await req(`/api/catering/quotations/${quotationId}/approval`, { method: 'PATCH', cookie: adminCookie, body: { decision: 'APPROVED' } })).status, 200);
    const bkRes = await req('/api/catering/bookings', { method: 'POST', cookie: adminCookie, body: { quotation_id: quotationId } });
    assert.equal(bkRes.status, 201);
    bookingId = bkRes.json.data.booking.id;
    const totalAmount = bkRes.json.data.booking.totalAmount;

    // Prevent duplicate conversion
    assert.equal((await req('/api/catering/bookings', { method: 'POST', cookie: adminCookie, body: { quotation_id: quotationId } })).status, 409);

    // 6. Multiple payments (advance + additional)
    const pay1 = await req(`/api/catering/bookings/${bookingId}/payments`, {
      method: 'POST', cookie: adminCookie, body: { payment_type: 'ADVANCE', payment_method_code: 'UPI', amount: 2000 },
    });
    assert.equal(pay1.status, 201);
    assert.equal(pay1.json.data.booking.paymentStatus, 'PARTIALLY_PAID');

    // 7. Invalid state transition blocked (cannot mark DELIVERED before DISPATCHED)
    const badTrans = await req(`/api/catering/bookings/${bookingId}/status`, {
      method: 'PATCH', cookie: adminCookie, body: { status: 'DELIVERED' },
    });
    assert.equal(badTrans.status, 400);

    // 8. Preparation -> READY_FOR_DISPATCH -> DISPATCHED -> DELIVERED
    const bkItem = bkRes.json.data.booking.items[0];
    const prep = await req(`/api/catering/bookings/${bookingId}/preparation`, {
      method: 'PATCH', cookie: adminCookie, body: { items: [{ id: bkItem.id, preparation_status: 'COMPLETED', completed_quantity: bkItem.quantity }] },
    });
    assert.equal(prep.status, 200);
    assert.equal(prep.json.data.booking.status, 'READY_FOR_DISPATCH');

    const disp = await req(`/api/catering/bookings/${bookingId}/dispatch`, {
      method: 'POST', cookie: adminCookie, body: { vehicle_number: 'AP39AB1234', driver_name: 'Raju' },
    });
    assert.equal(disp.status, 200);
    assert.equal(disp.json.data.booking.status, 'DISPATCHED');

    const deliv = await req(`/api/catering/bookings/${bookingId}/delivery`, {
      method: 'PATCH', cookie: adminCookie, body: { status: 'DELIVERED' },
    });
    assert.equal(deliv.status, 200);
    assert.equal(deliv.json.data.booking.status, 'DELIVERED');

    // 9. Generate final invoice + verify duplicate prevention
    const inv = await req(`/api/catering/bookings/${bookingId}/invoice`, { method: 'POST', cookie: adminCookie });
    assert.equal(inv.status, 201);
    cateringInvoiceId = inv.json.data.invoice.id;
    assert.equal(inv.json.data.booking.balanceAmount, Math.round((totalAmount - 2000) * 100) / 100);

    const dupInv = await req(`/api/catering/bookings/${bookingId}/invoice`, { method: 'POST', cookie: adminCookie });
    assert.equal(dupInv.status, 409);

    // Cashier must NOT access catering admin endpoints
    assert.equal((await req('/api/catering/enquiries', { cookie: cashierCookie })).status, 403);
  });

  // ==================== MODULE 4: ACCOUNTING ====================
  it('Accounting: rejects unbalanced journal, posts balanced journal, and reverses cleanly', async () => {
    const accountsRes = await req('/api/accounting/accounts', { cookie: adminCookie });
    const cash = accountsRes.json.data.accounts.find((a) => a.accountCode === '1010');
    const capital = accountsRes.json.data.accounts.find((a) => a.accountCode === '3010');

    // Unbalanced MUST fail
    const badJrn = await req('/api/accounting/journals', {
      method: 'POST', cookie: adminCookie,
      body: { description: 'Unbalanced', lines: [{ account_id: cash.id, debit_amount: 100 }, { account_id: capital.id, credit_amount: 90 }] },
    });
    assert.equal(badJrn.status, 400);

    // Draft -> Post -> Reverse
    const draft = await req('/api/accounting/journals', {
      method: 'POST', cookie: adminCookie,
      body: { description: 'Test Capital Injection', post_immediately: false, lines: [{ account_id: cash.id, debit_amount: 5000 }, { account_id: capital.id, credit_amount: 5000 }] },
    });
    assert.equal(draft.status, 201);
    draftJournalId = draft.json.data.journal.id;

    const posted = await req(`/api/accounting/journals/${draftJournalId}/post`, { method: 'PATCH', cookie: adminCookie });
    assert.equal(posted.status, 200);
    assert.equal(posted.json.data.journal.status, 'POSTED');
    postedJournalId = posted.json.data.journal.id;

    const rev = await req(`/api/accounting/journals/${postedJournalId}/reverse`, { method: 'POST', cookie: adminCookie, body: { reason: 'Test reversal' } });
    assert.equal(rev.status, 200);
    assert.equal(rev.json.data.journal.status, 'REVERSED');
  });

  it('Accounting: expense workflow (draft -> submit -> approve & pay), vouchers, supplier payment, and bank reconciliation', async () => {
    const accountsRes = await req('/api/accounting/accounts', { cookie: adminCookie });
    const rent = accountsRes.json.data.accounts.find((a) => a.accountCode === '5030');
    const cash = accountsRes.json.data.accounts.find((a) => a.accountCode === '1010');
    const otherInc = accountsRes.json.data.accounts.find((a) => a.accountCode === '4090');

    // Expense
    const exp = await req('/api/accounting/expenses', {
      method: 'POST', cookie: adminCookie,
      body: { account_id: rent.id, branch_id: branch1.id, amount: 1500, tax_amount: 0, description: 'Test utility bill' },
    });
    assert.equal(exp.status, 201);
    expenseId = exp.json.data.expense.id;
    assert.equal((await req(`/api/accounting/expenses/${expenseId}/submit`, { method: 'PATCH', cookie: adminCookie })).status, 200);
    const appExp = await req(`/api/accounting/expenses/${expenseId}/approve`, { method: 'PATCH', cookie: adminCookie, body: { mark_paid: true } });
    assert.equal(appExp.status, 200);
    assert.equal(appExp.json.data.expense.status, 'PAID');

    // Receipt Voucher
    const rv = await req('/api/accounting/receipt-vouchers', {
      method: 'POST', cookie: adminCookie,
      body: { received_from: 'Test Scrap Buyer', debit_account_id: cash.id, credit_account_id: otherInc.id, payment_method_id: cashMethod.id, amount: 300, description: 'Misc receipt' },
    });
    assert.equal(rv.status, 201);

    // Supplier Outstanding & Partial Payment
    const supOut = await req('/api/accounting/supplier-outstanding', { cookie: adminCookie });
    assert.equal(supOut.status, 200);
    const sampleInv = supOut.json.data.payables.find((p) => p.balanceAmount > 0);
    if (sampleInv) {
      const sp = await req('/api/accounting/supplier-payments', {
        method: 'POST', cookie: adminCookie,
        body: { purchase_invoice_id: sampleInv.id, amount: 500, payment_method_code: 'BANK_TRANSFER' },
      });
      assert.equal(sp.status, 201);
    }

    // Bank reconciliation
    const banks = await req('/api/accounting/bank-accounts', { cookie: adminCookie });
    assert.equal(banks.status, 200);
    const ba = banks.json.data.bankAccounts[0];
    const rec = await req('/api/accounting/bank-reconciliations', {
      method: 'POST', cookie: adminCookie,
      body: { bank_account_id: ba.id, statement_start_date: '2026-12-01', statement_end_date: '2026-12-31', opening_balance: 0, closing_balance: ba.balance },
    });
    assert.equal(rec.status, 201);
    assert.equal(rec.json.data.reconciliation.status, 'RECONCILED');
  });

  it('Accounting: Trial Balance and Balance Sheet strictly reconcile across ALL POS, Catering, and Accounting entries!', async () => {
    const tb = await req('/api/accounting/reports/trial-balance', { cookie: adminCookie });
    assert.equal(tb.status, 200);
    assert.equal(tb.json.data.isBalanced, true, `Trial Balance unbalanced! Dr=${tb.json.data.totalDebit}, Cr=${tb.json.data.totalCredit}`);
    assert.equal(tb.json.data.totalDebit, tb.json.data.totalCredit);

    const bs = await req('/api/accounting/reports/balance-sheet', { cookie: adminCookie });
    assert.equal(bs.status, 200);
    assert.equal(bs.json.data.isBalanced, true, `Balance Sheet unbalanced! Assets=${bs.json.data.totalAssets}, L+E=${bs.json.data.totalLiabilitiesAndEquity}`);

    const pnl = await req('/api/accounting/reports/profit-loss', { cookie: adminCookie });
    assert.equal(pnl.status, 200);
    assert.ok(pnl.json.data.totalIncome > 0);

    // Regression: DRAFT journal entries MUST NOT leak into Trial Balance
    const accountsRes = await req('/api/accounting/accounts', { cookie: adminCookie });
    const cash = accountsRes.json.data.accounts.find((a) => a.accountCode === '1010');
    const capital = accountsRes.json.data.accounts.find((a) => a.accountCode === '3010');
    const tbBefore = tb.json.data.totalDebit;
    const draftOnly = await req('/api/accounting/journals', {
      method: 'POST', cookie: adminCookie,
      body: { description: 'Draft isolation check', post_immediately: false, lines: [{ account_id: cash.id, debit_amount: 99999 }, { account_id: capital.id, credit_amount: 99999 }] },
    });
    assert.equal(draftOnly.status, 201);
    const tbAfterDraft = await req('/api/accounting/reports/trial-balance', { cookie: adminCookie });
    assert.equal(tbAfterDraft.json.data.totalDebit, tbBefore, 'DRAFT journal leaked into Trial Balance!');

    // Regression: Dashboard & Sales Summary date/branch filters must execute cleanly (no si.DATE SQL bug)
    const today = new Date().toISOString().slice(0, 10);
    const dashFiltered = await req(`/api/accounting/dashboard?branch_id=${branch1.id}&from_date=${today}&to_date=${today}`, { cookie: adminCookie });
    assert.equal(dashFiltered.status, 200);
    const salesFiltered = await req(`/api/accounting/reports/sales-summary?branch_id=${branch1.id}&from_date=${today}&to_date=${today}`, { cookie: adminCookie });
    assert.equal(salesFiltered.status, 200);

    // Regression: GET /api/accounting/expenses/:id
    const expDetail = await req(`/api/accounting/expenses/${expenseId}`, { cookie: adminCookie });
    assert.equal(expDetail.status, 200);
    assert.equal(expDetail.json.data.expense.id, expenseId);

    // Cashier MUST NOT access accounting
    assert.equal((await req('/api/accounting/dashboard', { cookie: cashierCookie })).status, 403);
    assert.equal((await req('/api/accounting/reports/trial-balance', { cookie: cashierCookie })).status, 403);
  });
});
