const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const { query, withTransaction, closePool } = require('../src/config/db');
const { nextBranchSeriesNumber, getIndianFinancialYear } = require('../src/utils/sequences');
const { computeGstSplit } = require('../src/utils/gst');
const { logActivity } = require('../src/utils/activityLogger');

describe('SOW v2 Foundation (Migration 007 + Seed 003)', () => {
  after(async () => {
    await closePool();
  });

  it('has Central Kitchen, IN_TRANSIT, and TR/ST/SN branch prefixes seeded', async () => {
    const res = await query('SELECT branch_code, branch_type, invoice_prefix FROM branches');
    const byCode = Object.fromEntries(res.rows.map((r) => [r.branch_code, r]));
    assert.equal(byCode.TILAK_ROAD.invoice_prefix, 'TR');
    assert.equal(byCode.SYAMALA_THEATRE.invoice_prefix, 'ST');
    assert.equal(byCode.SYAMALA_NAGAR.invoice_prefix, 'SN');
    assert.equal(byCode.CENTRAL_KITCHEN.branch_type, 'PRODUCTION_KITCHEN');
    assert.equal(byCode.IN_TRANSIT.branch_type, 'IN_TRANSIT');
  });

  it('has company profile, CREDIT payment method, GST sub-ledgers, and opening batches', async () => {
    const comp = await query('SELECT * FROM company_profile WHERE id = 1');
    assert.equal(comp.rows.length, 1);
    assert.ok(comp.rows[0].gstin);
    assert.ok(comp.rows[0].fssai_no);

    const credit = await query("SELECT * FROM payment_methods WHERE method_code = 'CREDIT'");
    assert.equal(credit.rows.length, 1);

    const gstCoa = await query(
      "SELECT account_code FROM chart_of_accounts WHERE account_code IN ('1301','1302','1303','2101','2102','2103','5080')"
    );
    assert.equal(gstCoa.rows.length, 7);

    const batches = await query('SELECT COUNT(*)::int AS cnt FROM inventory_batches');
    assert.ok(batches.rows[0].cnt >= 5);
  });

  it('computes exact paise-balanced GST split for intra-state and inter-state', () => {
    const intra = computeGstSplit({ taxableAmount: 100.01, taxPercent: 5, supplyType: 'INTRA_STATE' });
    assert.equal(intra.igstAmount, 0);
    assert.equal(Math.round((intra.cgstAmount + intra.sgstAmount) * 100), Math.round(intra.taxAmount * 100));

    const inter = computeGstSplit({ taxableAmount: 500, taxPercent: 18, supplyType: 'INTER_STATE' });
    assert.equal(inter.cgstAmount, 0);
    assert.equal(inter.sgstAmount, 0);
    assert.equal(inter.igstAmount, 90);
  });

  it('generates branch FY series numbers atomically (rolls back cleanly)', async () => {
    const fy = getIndianFinancialYear(new Date('2026-12-23'));
    assert.equal(fy, '26-27');

    await assert.rejects(
      withTransaction(async (client) => {
        const inv = await nextBranchSeriesNumber(client, 'TR', 'INV', 4, new Date('2026-12-23'));
        assert.match(inv, /^TR\/26-27\/\d{4}$/);
        const dc = await nextBranchSeriesNumber(client, 'CK', 'DC', 4, new Date('2026-12-23'));
        assert.match(dc, /^CK-DC\/26-27\/\d{4}$/);
        throw new Error('ROLLBACK_TEST');
      }),
      /ROLLBACK_TEST/
    );
  });

  it('blocks UPDATE and DELETE on user_activity_logs (tamper-proof trigger)', async () => {
    const marker = `SOW_V2_AUDIT_${Date.now()}`;
    await logActivity({
      activityType: 'FOUNDATION_CHECK',
      description: marker,
      entityType: 'SYSTEM',
      entityId: 1,
    });

    const rowRes = await query('SELECT id, row_hash FROM user_activity_logs WHERE description = $1 LIMIT 1', [marker]);
    assert.equal(rowRes.rows.length, 1);
    assert.equal(rowRes.rows[0].row_hash.length, 64);
    const id = rowRes.rows[0].id;

    await assert.rejects(
      query("UPDATE user_activity_logs SET description = 'TAMPERED' WHERE id = $1", [id]),
      /tamper-proof/i
    );
    await assert.rejects(
      query('DELETE FROM user_activity_logs WHERE id = $1', [id]),
      /tamper-proof/i
    );
  });
});
