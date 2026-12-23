const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/errors');
const { roundMoney, toPaise, roundQty } = require('../../utils/money');
const { nextSequenceNumber, nextBranchSeriesNumber, getIndianFinancialYear } = require('../../utils/sequences');
const { computeGstSplit, resolveSupplyContext } = require('../../utils/gst');
const { parsePositiveInt, normalizeString } = require('../../utils/validators');
const { logActivity } = require('../../utils/activityLogger');
const {
  postPosBillJournal,
  postPosReturnJournal,
  reverseJournalBySource,
} = require('../../utils/accountingPoster');

function canViewAllBranches(user) {
  const perms = new Set(user.permissions || []);
  return perms.has('branch:access_all') || perms.has('pos:view_all_branches');
}

function resolveBranchAndCounter(user, bodyBranchId, bodyCounterId) {
  if (canViewAllBranches(user)) {
    const branchId = parsePositiveInt(bodyBranchId) || user.branchId;
    const posCounterId = parsePositiveInt(bodyCounterId) || user.posCounterId;
    return { branchId, posCounterId };
  }
  if (!user.branchId || !user.posCounterId) {
    throw new AppError(403, 'Your account is not assigned to a branch and POS counter.');
  }
  if (bodyBranchId && parsePositiveInt(bodyBranchId) !== user.branchId) {
    throw new AppError(403, 'Access denied. You are restricted to your assigned branch.');
  }
  if (bodyCounterId && parsePositiveInt(bodyCounterId) !== user.posCounterId) {
    throw new AppError(403, 'Access denied. You are restricted to your assigned POS counter.');
  }
  return { branchId: user.branchId, posCounterId: user.posCounterId };
}

async function listProducts({ branchId, search, categoryId, brandId, includeInactive = false, user = null }) {
  const conds = [];
  const params = [];

  if (!includeInactive) {
    conds.push('p.is_active = TRUE');
  }

  // Strict brand lock for restricted POS counter logins
  let effectiveBrandId = parsePositiveInt(brandId);
  if (user && !canViewAllBranches(user) && user.posCounterId) {
    const cRes = await query('SELECT brand_id FROM pos_counters WHERE id = $1', [user.posCounterId]);
    const counterBrandId = cRes.rows[0]?.brand_id || null;
    if (counterBrandId) effectiveBrandId = counterBrandId;
  }

  if (search) {
    params.push(`%${search.trim()}%`);
    const idx = params.length;
    conds.push(
      `(p.product_name ILIKE $${idx} OR p.product_code ILIKE $${idx} OR COALESCE(p.barcode, '') ILIKE $${idx})`
    );
  }

  const parsedCat = parsePositiveInt(categoryId);
  if (parsedCat) {
    params.push(parsedCat);
    conds.push(`p.category_id = $${params.length}`);
  }

  if (effectiveBrandId) {
    params.push(effectiveBrandId);
    conds.push(`p.brand_id = $${params.length}`);
  }

  params.push(branchId || null);
  const branchParamIdx = params.length;

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `
    SELECT
      p.id,
      p.product_code,
      p.barcode,
      p.product_name,
      p.unit,
      p.selling_price,
      p.tax_percent,
      p.image_url,
      p.track_inventory,
      p.is_active,
      p.category_id,
      pc.category_name,
      p.brand_id,
      br.brand_name,
      COALESCE(bi.quantity_on_hand, 0) AS stock_qty
    FROM products p
    LEFT JOIN product_categories pc ON pc.id = p.category_id
    LEFT JOIN brands br ON br.id = p.brand_id
    LEFT JOIN branch_inventory bi ON bi.product_id = p.id AND bi.branch_id = $${branchParamIdx}
    ${where}
    ORDER BY p.product_name ASC
    LIMIT 200
    `,
    params
  );

  return res.rows.map((r) => ({
    id: r.id,
    productCode: r.product_code,
    barcode: r.barcode,
    productName: r.product_name,
    unit: r.unit,
    sellingPrice: Number(r.selling_price),
    taxPercent: Number(r.tax_percent),
    imageUrl: r.image_url,
    trackInventory: r.track_inventory,
    isActive: r.is_active,
    categoryId: r.category_id,
    categoryName: r.category_name,
    brandId: r.brand_id,
    brandName: r.brand_name,
    stockQty: Number(r.stock_qty),
  }));
}

async function getProductByBarcode(barcode, branchId) {
  const { lookupBarcode } = require('../barcodes/barcodes.service');
  return lookupBarcode(barcode, { branchId, forPos: true });
}

async function getCategories() {
  const res = await query(
    'SELECT id, category_code, category_name FROM product_categories WHERE is_active = TRUE ORDER BY category_name ASC'
  );
  return res.rows.map((r) => ({ id: r.id, categoryCode: r.category_code, categoryName: r.category_name }));
}

async function getPaymentMethods() {
  const res = await query(
    'SELECT id, method_code, method_name, is_digital FROM payment_methods WHERE is_active = TRUE ORDER BY id ASC'
  );
  return res.rows.map((r) => ({
    id: r.id,
    methodCode: r.method_code,
    methodName: r.method_name,
    isDigital: r.is_digital,
  }));
}

async function computeSessionMetrics(clientOrQuery, sessionId) {
  const paymentsRes = await clientOrQuery(
    `
    SELECT
      sp.payment_method_code,
      COALESCE(SUM(sp.amount), 0) AS gross_amount
    FROM sales_payments sp
    JOIN sales_invoices si ON si.id = sp.invoice_id
    WHERE si.pos_session_id = $1
      AND si.status = 'COMPLETED'
      AND sp.status = 'COMPLETED'
    GROUP BY sp.payment_method_code
    `,
    [sessionId]
  );

  const changeRes = await clientOrQuery(
    `
    SELECT
      COALESCE(SUM(change_amount), 0) AS total_change,
      COUNT(*)::int AS bill_count
    FROM sales_invoices
    WHERE pos_session_id = $1 AND status = 'COMPLETED'
    `,
    [sessionId]
  );

  const cancelledRes = await clientOrQuery(
    `
    SELECT COALESCE(SUM(grand_total), 0) AS cancelled_total
    FROM sales_invoices
    WHERE pos_session_id = $1 AND status = 'CANCELLED'
    `,
    [sessionId]
  );

  const refundsRes = await clientOrQuery(
    `
    SELECT
      refund_payment_method_code,
      COALESCE(SUM(refund_amount), 0) AS refund_total
    FROM sales_returns
    WHERE pos_session_id = $1
    GROUP BY refund_payment_method_code
    `,
    [sessionId]
  );

  let cashSales = 0;
  let upiSales = 0;
  let cardSales = 0;
  let otherSales = 0;

  for (const row of paymentsRes.rows) {
    const code = String(row.payment_method_code).toUpperCase();
    const amt = Number(row.gross_amount);
    if (code === 'CASH') cashSales += amt;
    else if (code === 'UPI') upiSales += amt;
    else if (code === 'CARD') cardSales += amt;
    else otherSales += amt;
  }

  // Subtract cash change returned to customers from cash sales
  cashSales = roundMoney(Math.max(0, cashSales - Number(changeRes.rows[0].total_change || 0)));

  let cashRefunds = 0;
  let totalRefunds = 0;
  for (const row of refundsRes.rows) {
    const amt = Number(row.refund_total);
    totalRefunds += amt;
    if (String(row.refund_payment_method_code).toUpperCase() === 'CASH') {
      cashRefunds += amt;
    }
  }

  return {
    totalCashSales: roundMoney(cashSales),
    totalUpiSales: roundMoney(upiSales),
    totalCardSales: roundMoney(cardSales),
    totalOtherSales: roundMoney(otherSales),
    totalRefunds: roundMoney(totalRefunds),
    cashRefunds: roundMoney(cashRefunds),
    totalCancelledAmount: roundMoney(cancelledRes.rows[0].cancelled_total || 0),
    completedBillCount: changeRes.rows[0].bill_count || 0,
  };
}

function mapSession(row) {
  return {
    id: row.id,
    sessionNumber: row.session_number,
    branchId: row.branch_id,
    branchName: row.branch_name,
    posCounterId: row.pos_counter_id,
    posCounterName: row.counter_name,
    cashierUserId: row.cashier_user_id,
    cashierName: row.cashier_name,
    status: row.status,
    openingCash: Number(row.opening_cash),
    openedAt: row.opened_at,
    expectedCash: row.expected_cash !== null ? Number(row.expected_cash) : null,
    actualCash: row.actual_cash !== null ? Number(row.actual_cash) : null,
    cashDifference: row.cash_difference !== null ? Number(row.cash_difference) : null,
    totalCashSales: Number(row.total_cash_sales || 0),
    totalUpiSales: Number(row.total_upi_sales || 0),
    totalCardSales: Number(row.total_card_sales || 0),
    totalOtherSales: Number(row.total_other_sales || 0),
    totalRefunds: Number(row.total_refunds || 0),
    totalCancelledAmount: Number(row.total_cancelled_amount || 0),
    completedBillCount: row.completed_bill_count || 0,
    closingNotes: row.closing_notes,
    denominationJson: row.denomination_json || null,
    reopenedAt: row.reopened_at || null,
    reopenReason: row.reopen_reason || null,
    closedAt: row.closed_at,
    reviewedAt: row.reviewed_at,
  };
}

const VALID_DENOMINATIONS = [500, 200, 100, 50, 20, 10, 5, 2, 1];

function normalizeDenominationCount(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const counts = {};
  let totalPaise = 0;
  for (const d of VALID_DENOMINATIONS) {
    const qty = Math.max(0, Math.floor(Number(raw[d] ?? raw[String(d)] ?? 0) || 0));
    counts[String(d)] = qty;
    totalPaise += d * 100 * qty;
  }
  const coins = Math.max(0, roundMoney(raw.coins || 0));
  counts.coins = coins;
  totalPaise += toPaise(coins);
  return {
    counts,
    totalCash: roundMoney(totalPaise / 100),
  };
}

async function openSession(user, body, ipAddress) {
  const { branchId, posCounterId } = resolveBranchAndCounter(user, body.branch_id, body.pos_counter_id);
  if (!branchId || !posCounterId) {
    throw new AppError(400, 'Branch and POS counter are required to open a session.');
  }
  const openingCash = roundMoney(body.opening_cash ?? 0);
  if (openingCash < 0) {
    throw new AppError(400, 'Opening cash amount cannot be negative.');
  }

  return withTransaction(async (client) => {
    const counterRes = await client.query(
      'SELECT id, branch_id, is_active FROM pos_counters WHERE id = $1',
      [posCounterId]
    );
    if (counterRes.rows.length === 0 || counterRes.rows[0].branch_id !== branchId) {
      throw new AppError(400, 'Selected POS counter does not belong to the selected branch.');
    }

    const existing = await client.query(
      "SELECT id, session_number FROM pos_sessions WHERE pos_counter_id = $1 AND status = 'OPEN'",
      [posCounterId]
    );
    if (existing.rows.length > 0) {
      throw new AppError(
        409,
        `An active session (${existing.rows[0].session_number}) is already open on this counter.`
      );
    }

    const sessionNumber = await nextSequenceNumber(client, 'POS_SESSION', 'SES', 4);
    const ins = await client.query(
      `
      INSERT INTO pos_sessions (session_number, branch_id, pos_counter_id, cashier_user_id, opening_cash, status)
      VALUES ($1, $2, $3, $4, $5, 'OPEN')
      RETURNING id
      `,
      [sessionNumber, branchId, posCounterId, user.id, openingCash]
    );

    await logActivity(
      {
        userId: user.id,
        actorUserId: user.id,
        activityType: 'POS_SESSION_OPENED',
        description: `Opened POS session ${sessionNumber} with opening cash ${openingCash.toFixed(2)}.`,
        ipAddress,
      },
      client
    );

    const fetched = await client.query(
      `
      SELECT s.*, b.branch_name, c.counter_name, u.full_name AS cashier_name
      FROM pos_sessions s
      JOIN branches b ON b.id = s.branch_id
      JOIN pos_counters c ON c.id = s.pos_counter_id
      JOIN users u ON u.id = s.cashier_user_id
      WHERE s.id = $1
      `,
      [ins.rows[0].id]
    );

    return mapSession(fetched.rows[0]);
  });
}

async function getCurrentSession(user, queryCounterId = null) {
  const posCounterId = canViewAllBranches(user)
    ? parsePositiveInt(queryCounterId) || user.posCounterId
    : user.posCounterId;

  if (!posCounterId) {
    return null;
  }

  const res = await query(
    `
    SELECT s.*, b.branch_name, c.counter_name, u.full_name AS cashier_name
    FROM pos_sessions s
    JOIN branches b ON b.id = s.branch_id
    JOIN pos_counters c ON c.id = s.pos_counter_id
    JOIN users u ON u.id = s.cashier_user_id
    WHERE s.pos_counter_id = $1 AND s.status = 'OPEN'
    LIMIT 1
    `,
    [posCounterId]
  );

  if (res.rows.length === 0) return null;
  const session = mapSession(res.rows[0]);
  const live = await computeSessionMetrics(query, session.id);

  return {
    ...session,
    totalCashSales: live.totalCashSales,
    totalUpiSales: live.totalUpiSales,
    totalCardSales: live.totalCardSales,
    totalOtherSales: live.totalOtherSales,
    totalRefunds: live.totalRefunds,
    totalCancelledAmount: live.totalCancelledAmount,
    completedBillCount: live.completedBillCount,
    expectedCash: roundMoney(session.openingCash + live.totalCashSales - live.cashRefunds),
  };
}

async function closeSession(sessionId, body, user, ipAddress) {
  const id = parsePositiveInt(sessionId);
  if (!id) throw new AppError(400, 'Invalid session ID.');

  const denomInfo = body.denomination_json ? normalizeDenominationCount(body.denomination_json) : null;
  const actualCash = denomInfo ? denomInfo.totalCash : roundMoney(body.actual_cash);
  if (!denomInfo && (body.actual_cash === undefined || body.actual_cash === null || actualCash < 0)) {
    throw new AppError(400, 'Actual counted cash or denomination count must be a non-negative number.');
  }

  return withTransaction(async (client) => {
    const res = await client.query('SELECT * FROM pos_sessions WHERE id = $1 FOR UPDATE', [id]);
    if (res.rows.length === 0) throw new AppError(404, 'POS session not found.');
    const sess = res.rows[0];

    if (sess.status !== 'OPEN') {
      throw new AppError(400, `Session ${sess.session_number} is already ${sess.status}.`);
    }

    const canReview = (user.permissions || []).includes('pos:session_review');
    if (sess.cashier_user_id !== user.id && !canReview) {
      throw new AppError(403, 'You cannot close another cashier\'s session without supervisor permission.');
    }

    const metrics = await computeSessionMetrics(client.query.bind(client), sess.id);
    const expectedCash = roundMoney(Number(sess.opening_cash) + metrics.totalCashSales - metrics.cashRefunds);
    const cashDifference = roundMoney(actualCash - expectedCash);

    await client.query(
      `
      UPDATE pos_sessions
      SET status = 'CLOSED',
          expected_cash = $1,
          actual_cash = $2,
          cash_difference = $3,
          total_cash_sales = $4,
          total_upi_sales = $5,
          total_card_sales = $6,
          total_other_sales = $7,
          total_refunds = $8,
          total_cancelled_amount = $9,
          completed_bill_count = $10,
          closing_notes = $11,
          denomination_json = $12,
          closed_by = $13,
          closed_at = NOW()
      WHERE id = $14
      `,
      [
        expectedCash,
        actualCash,
        cashDifference,
        metrics.totalCashSales,
        metrics.totalUpiSales,
        metrics.totalCardSales,
        metrics.totalOtherSales,
        metrics.totalRefunds,
        metrics.totalCancelledAmount,
        metrics.completedBillCount,
        normalizeString(body.closing_notes) || null,
        denomInfo ? JSON.stringify(denomInfo) : null,
        user.id,
        id,
      ]
    );

    await logActivity(
      {
        userId: user.id,
        actorUserId: user.id,
        activityType: 'POS_SESSION_CLOSED',
        entityType: 'POS_SESSION',
        entityId: id,
        description: `Closed session ${sess.session_number}. Expected: ${expectedCash.toFixed(2)}, Actual: ${actualCash.toFixed(2)}, Diff: ${cashDifference.toFixed(2)}.`,
        ipAddress,
      },
      client
    );

    const fetched = await client.query(
      `
      SELECT s.*, b.branch_name, c.counter_name, u.full_name AS cashier_name
      FROM pos_sessions s
      JOIN branches b ON b.id = s.branch_id
      JOIN pos_counters c ON c.id = s.pos_counter_id
      JOIN users u ON u.id = s.cashier_user_id
      WHERE s.id = $1
      `,
      [id]
    );
    return mapSession(fetched.rows[0]);
  });
}

async function reopenSession(sessionId, reason, user, ipAddress) {
  const id = parsePositiveInt(sessionId);
  if (!id) throw new AppError(400, 'Invalid session ID.');
  const cleanReason = normalizeString(reason);
  if (!cleanReason) {
    throw new AppError(400, 'A reason is required to reopen a closed POS session.');
  }

  return withTransaction(async (client) => {
    const res = await client.query('SELECT * FROM pos_sessions WHERE id = $1 FOR UPDATE', [id]);
    if (res.rows.length === 0) throw new AppError(404, 'POS session not found.');
    const sess = res.rows[0];
    if (!['CLOSED', 'REVIEWED'].includes(sess.status)) {
      throw new AppError(400, `Only CLOSED/REVIEWED sessions can be reopened (current: ${sess.status}).`);
    }
    const active = await client.query(
      "SELECT session_number FROM pos_sessions WHERE pos_counter_id = $1 AND status = 'OPEN' AND id <> $2",
      [sess.pos_counter_id, id]
    );
    if (active.rows.length > 0) {
      throw new AppError(409, `Another session (${active.rows[0].session_number}) is already open on this counter.`);
    }

    await client.query(
      `
      UPDATE pos_sessions
      SET status = 'OPEN',
          reopened_by = $1,
          reopened_at = NOW(),
          reopen_reason = $2
      WHERE id = $3
      `,
      [user.id, cleanReason, id]
    );

    await logActivity(
      {
        userId: user.id,
        actorUserId: user.id,
        activityType: 'POS_SESSION_REOPENED',
        entityType: 'POS_SESSION',
        entityId: id,
        description: `Reopened session ${sess.session_number}. Reason: ${cleanReason}`,
        ipAddress,
      },
      client
    );

    const fetched = await client.query(
      `
      SELECT s.*, b.branch_name, c.counter_name, u.full_name AS cashier_name
      FROM pos_sessions s
      JOIN branches b ON b.id = s.branch_id
      JOIN pos_counters c ON c.id = s.pos_counter_id
      JOIN users u ON u.id = s.cashier_user_id
      WHERE s.id = $1
      `,
      [id]
    );
    return mapSession(fetched.rows[0]);
  });
}

async function listSessions(user, filters = {}) {
  const conds = [];
  const params = [];

  if (!canViewAllBranches(user)) {
    params.push(user.branchId);
    conds.push(`s.branch_id = $${params.length}`);
    params.push(user.posCounterId);
    conds.push(`s.pos_counter_id = $${params.length}`);
  } else if (parsePositiveInt(filters.branch_id)) {
    params.push(parsePositiveInt(filters.branch_id));
    conds.push(`s.branch_id = $${params.length}`);
  }

  if (filters.status) {
    params.push(String(filters.status).toUpperCase());
    conds.push(`s.status = $${params.length}`);
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `
    SELECT s.*, b.branch_name, c.counter_name, u.full_name AS cashier_name
    FROM pos_sessions s
    JOIN branches b ON b.id = s.branch_id
    JOIN pos_counters c ON c.id = s.pos_counter_id
    JOIN users u ON u.id = s.cashier_user_id
    ${where}
    ORDER BY s.opened_at DESC
    LIMIT 50
    `,
    params
  );

  return res.rows.map(mapSession);
}

async function reviewSession(sessionId, user, ipAddress) {
  const id = parsePositiveInt(sessionId);
  if (!id) throw new AppError(400, 'Invalid session ID.');

  const res = await query(
    `
    UPDATE pos_sessions
    SET status = 'REVIEWED', reviewed_by = $1, reviewed_at = NOW()
    WHERE id = $2 AND status = 'CLOSED'
    RETURNING id, session_number
    `,
    [user.id, id]
  );

  if (res.rows.length === 0) {
    throw new AppError(400, 'Only CLOSED sessions can be marked as reviewed.');
  }

  await logActivity({
    userId: user.id,
    actorUserId: user.id,
    activityType: 'POS_SESSION_REVIEWED',
    description: `Reviewed closed session ${res.rows[0].session_number}.`,
    ipAddress,
  });

  return res.rows[0];
}

async function getDashboard(user, queryBranchId = null, queryCounterId = null) {
  const branchId = canViewAllBranches(user) ? parsePositiveInt(queryBranchId) || user.branchId : user.branchId;
  const posCounterId = canViewAllBranches(user)
    ? parsePositiveInt(queryCounterId) || user.posCounterId
    : user.posCounterId;

  const billConds = ["DATE(billed_at) = CURRENT_DATE"];
  const params = [];
  if (branchId) {
    params.push(branchId);
    billConds.push(`branch_id = $${params.length}`);
  }
  if (posCounterId && !canViewAllBranches(user)) {
    params.push(posCounterId);
    billConds.push(`pos_counter_id = $${params.length}`);
  }

  const statsRes = await query(
    `
    SELECT
      COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN grand_total ELSE 0 END), 0) AS today_sales,
      COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN change_amount ELSE 0 END), 0) AS total_change,
      COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed_bills,
      COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled_bills
    FROM sales_invoices
    WHERE ${billConds.join(' AND ')}
    `,
    params
  );

  const heldConds = ["status = 'HELD'"];
  const heldParams = [];
  if (branchId) {
    heldParams.push(branchId);
    heldConds.push(`branch_id = $${heldParams.length}`);
  }
  if (posCounterId && !canViewAllBranches(user)) {
    heldParams.push(posCounterId);
    heldConds.push(`pos_counter_id = $${heldParams.length}`);
  }
  const heldRes = await query(`SELECT COUNT(*)::int AS held_count FROM held_bills WHERE ${heldConds.join(' AND ')}`, heldParams);

  const payRes = await query(
    `
    SELECT sp.payment_method_code, COALESCE(SUM(sp.amount), 0) AS total
    FROM sales_payments sp
    JOIN sales_invoices si ON si.id = sp.invoice_id
    WHERE ${billConds.map((c) => c.replace('billed_at', 'si.billed_at').replace('branch_id', 'si.branch_id').replace('pos_counter_id', 'si.pos_counter_id')).join(' AND ')}
      AND si.status = 'COMPLETED'
      AND sp.status = 'COMPLETED'
    GROUP BY sp.payment_method_code
    `,
    params
  );

  const currentSession = await getCurrentSession(user, posCounterId);

  const totalChange = Number(statsRes.rows[0].total_change || 0);
  const paymentSummary = payRes.rows.map((r) => {
    const isCash = String(r.payment_method_code).toUpperCase() === 'CASH';
    return {
      methodCode: r.payment_method_code,
      total: roundMoney(isCash ? Math.max(0, Number(r.total) - totalChange) : r.total),
    };
  });

  return {
    branchId,
    branchName: user.branchName || 'All Branches',
    posCounterId,
    posCounterName: user.posCounterName || null,
    cashierName: user.fullName,
    currentSession,
    todaySales: roundMoney(statsRes.rows[0].today_sales || 0),
    completedBills: statsRes.rows[0].completed_bills || 0,
    cancelledBills: statsRes.rows[0].cancelled_bills || 0,
    heldBillsCount: heldRes.rows[0].held_count || 0,
    paymentSummary,
  };
}

/**
 * Fetches full bill with line items, payments, and return summary.
 */
async function fetchFullInvoice(clientOrQuery, whereClause, param) {
  const invRes = await clientOrQuery(
    `
    SELECT
      si.*,
      b.branch_name,
      b.branch_code,
      b.address AS branch_address,
      b.invoice_prefix AS branch_prefix,
      b.gstin AS branch_gstin,
      b.fssai_no AS branch_fssai,
      c.counter_name AS pos_counter_name,
      c.counter_code AS pos_counter_code,
      u.full_name AS cashier_name,
      u.username AS cashier_username,
      cust.full_name AS customer_name,
      cust.phone AS customer_phone,
      cust.email AS customer_email,
      cust.billing_address AS customer_address,
      cust.gstin AS customer_gstin
    FROM sales_invoices si
    JOIN branches b ON b.id = si.branch_id
    LEFT JOIN pos_counters c ON c.id = si.pos_counter_id
    JOIN users u ON u.id = si.cashier_user_id
    LEFT JOIN customers cust ON cust.id = si.customer_id
    WHERE ${whereClause}
    `,
    [param]
  );

  if (invRes.rows.length === 0) return null;
  const inv = invRes.rows[0];

  const itemsRes = await clientOrQuery(
    `
    SELECT
      i.*,
      COALESCE(SUM(ri.quantity_returned), 0) AS returned_qty
    FROM sales_invoice_items i
    LEFT JOIN sales_return_items ri ON ri.invoice_item_id = i.id
    WHERE i.invoice_id = $1
    GROUP BY i.id
    ORDER BY i.id ASC
    `,
    [inv.id]
  );

  const paysRes = await clientOrQuery(
    `
    SELECT sp.*, pm.method_name
    FROM sales_payments sp
    JOIN payment_methods pm ON pm.id = sp.payment_method_id
    WHERE sp.invoice_id = $1
    ORDER BY sp.id ASC
    `,
    [inv.id]
  );

  const compRes = await clientOrQuery('SELECT legal_name, trade_name, gstin, fssai_no, registered_address, phone, invoice_footer, state_name, state_code FROM company_profile WHERE id = 1');
  const company = compRes.rows[0] || null;

  return {
    id: inv.id,
    invoiceNumber: inv.invoice_number,
    documentType: inv.document_type || 'TAX_INVOICE',
    sourceType: inv.source_type,
    sourceId: inv.source_id,
    sacCode: inv.sac_code || (inv.source_type === 'CATERING' ? '996334' : null),
    seriesPrefix: inv.series_prefix || inv.branch_prefix || null,
    financialYear: inv.financial_year || null,
    supplyType: inv.supply_type || 'INTRA_STATE',
    placeOfSupply: inv.place_of_supply || company?.state_name || 'Andhra Pradesh',
    placeOfSupplyCode: inv.place_of_supply_code || company?.state_code || '37',
    posSessionId: inv.pos_session_id,
    branchId: inv.branch_id,
    branchName: inv.branch_name,
    branchCode: inv.branch_code,
    branchAddress: inv.branch_address || company?.registered_address || null,
    branchGstin: inv.branch_gstin || company?.gstin || null,
    branchFssai: inv.branch_fssai || company?.fssai_no || null,
    company,
    posCounterId: inv.pos_counter_id,
    posCounterName: inv.pos_counter_name,
    cashierUserId: inv.cashier_user_id,
    cashierName: inv.cashier_name,
    customerId: inv.customer_id,
    customerName: inv.customer_name || 'Walk-in Customer',
    customerPhone: inv.customer_phone,
    customerEmail: inv.customer_email,
    customerAddress: inv.customer_address,
    customerGstin: inv.customer_gstin,
    subtotal: Number(inv.subtotal),
    discountAmount: Number(inv.discount_amount),
    taxableAmount: Number(inv.taxable_amount),
    taxAmount: Number(inv.tax_amount),
    cgstAmount: Number(inv.cgst_amount || 0),
    sgstAmount: Number(inv.sgst_amount || 0),
    igstAmount: Number(inv.igst_amount || 0),
    extraCharges: Number(inv.extra_charges || 0),
    grandTotal: Number(inv.grand_total),
    paidAmount: Number(inv.paid_amount),
    balanceDue: roundMoney(Math.max(0, Number(inv.grand_total) - Number(inv.paid_amount))),
    changeAmount: Number(inv.change_amount),
    paymentStatus: inv.payment_status,
    status: inv.status,
    cancelReason: inv.cancel_reason,
    cancelledAt: inv.cancelled_at,
    reprintCount: inv.reprint_count,
    notes: inv.notes,
    billedAt: inv.billed_at,
    items: itemsRes.rows.map((i) => ({
      id: i.id,
      productId: i.product_id,
      productName: i.product_name,
      productCode: i.product_code,
      hsnSacCode: i.hsn_sac_code || null,
      unit: i.unit,
      quantity: Number(i.quantity),
      returnedQty: Number(i.returned_qty),
      returnableQty: roundQty(Number(i.quantity) - Number(i.returned_qty)),
      unitPrice: Number(i.unit_price),
      discountPercent: Number(i.discount_percent),
      discountAmount: Number(i.discount_amount),
      taxableAmount: Number(i.taxable_amount),
      taxPercent: Number(i.tax_percent),
      cgstPercent: Number(i.cgst_percent || 0),
      sgstPercent: Number(i.sgst_percent || 0),
      igstPercent: Number(i.igst_percent || 0),
      cgstAmount: Number(i.cgst_amount || 0),
      sgstAmount: Number(i.sgst_amount || 0),
      igstAmount: Number(i.igst_amount || 0),
      taxAmount: Number(i.tax_amount),
      lineTotal: Number(i.line_total),
    })),
    payments: paysRes.rows.map((p) => ({
      id: p.id,
      paymentReference: p.payment_reference,
      paymentMethodId: p.payment_method_id,
      paymentMethodCode: p.payment_method_code,
      methodName: p.method_name,
      amount: Number(p.amount),
      referenceNumber: p.reference_number,
      status: p.status,
      paymentDate: p.payment_date,
    })),
  };
}

/**
 * Creates a completed POS bill inside a strict atomic PostgreSQL transaction.
 * NEVER trusts prices, tax amounts, or totals supplied by the frontend.
 */
async function createBill(user, body, ipAddress) {
  const { branchId, posCounterId } = resolveBranchAndCounter(user, body.branch_id, body.pos_counter_id);
  if (!branchId || !posCounterId) {
    throw new AppError(400, 'Branch and POS counter are required for billing.');
  }

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    throw new AppError(400, 'Add at least one product to the cart.');
  }

  const rawPayments = Array.isArray(body.payments) ? body.payments : [];
  if (rawPayments.length === 0) {
    throw new AppError(400, 'Provide at least one payment method and amount.');
  }

  const idempotencyKey = normalizeString(body.idempotency_key) || null;
  const cartDiscountInput = roundMoney(body.cart_discount_amount || 0);
  if (cartDiscountInput < 0) {
    throw new AppError(400, 'Cart discount cannot be negative.');
  }

  return withTransaction(async (client) => {
    // 1. Prevent duplicate submissions via idempotency key
    if (idempotencyKey) {
      const dupRes = await client.query('SELECT id FROM sales_invoices WHERE idempotency_key = $1', [idempotencyKey]);
      if (dupRes.rows.length > 0) {
        const existingBill = await fetchFullInvoice(client.query.bind(client), 'si.id = $1', dupRes.rows[0].id);
        return { invoice: existingBill, duplicate: true };
      }
    }

    // 2. Require active OPEN session for the counter
    const sessRes = await client.query(
      "SELECT id, cashier_user_id FROM pos_sessions WHERE pos_counter_id = $1 AND status = 'OPEN' LIMIT 1",
      [posCounterId]
    );
    if (sessRes.rows.length === 0) {
      throw new AppError(400, 'No active POS session is open for this counter. Please open day session first.');
    }
    const posSessionId = sessRes.rows[0].id;

    // 3. Resolve customer (walk-in fallback) + branch/company GST supply context
    let customerId = parsePositiveInt(body.customer_id);
    let customerRow = null;
    if (customerId) {
      const custRes = await client.query('SELECT * FROM customers WHERE id = $1 AND is_active = TRUE', [customerId]);
      if (custRes.rows.length === 0) {
        throw new AppError(400, 'Selected customer not found or inactive.');
      }
      customerRow = custRes.rows[0];
    } else {
      const walkRes = await client.query('SELECT * FROM customers WHERE is_walk_in = TRUE LIMIT 1');
      if (walkRes.rows.length > 0) {
        customerRow = walkRes.rows[0];
        customerId = customerRow.id;
      }
    }

    const branchRes = await client.query('SELECT id, invoice_prefix, state_name, state_code FROM branches WHERE id = $1', [branchId]);
    const branchInfo = branchRes.rows[0] || {};
    const compRes = await client.query('SELECT state_name, state_code FROM company_profile WHERE id = 1');
    const compInfo = compRes.rows[0] || {};
    const supplyCtx = resolveSupplyContext({
      supplierStateCode: branchInfo.state_code || compInfo.state_code,
      supplierStateName: branchInfo.state_name || compInfo.state_name,
      placeOfSupply: body.place_of_supply,
      placeOfSupplyCode: body.place_of_supply_code,
      customerGstin: customerRow?.gstin || body.customer_gstin,
      explicitSupplyType: body.supply_type,
    });

    // 4. Recompute every line item from authoritative PostgreSQL product prices & tax rates
    const computedLines = [];
    let subtotal = 0;
    let totalLineDiscount = 0;

    for (const item of rawItems) {
      const productId = parsePositiveInt(item.product_id);
      const qty = roundQty(item.quantity);
      const lineDiscPct = roundMoney(item.discount_percent || 0);
      const lineDiscFlat = roundMoney(item.discount_amount || 0);

      if (!productId || qty <= 0) {
        throw new AppError(400, 'Every cart item must have a valid product and quantity greater than zero.');
      }
      if (lineDiscPct < 0 || lineDiscPct > 100 || lineDiscFlat < 0) {
        throw new AppError(400, 'Discount values cannot be negative or exceed 100%.');
      }

      const prodRes = await client.query(
        'SELECT * FROM products WHERE id = $1 FOR SHARE',
        [productId]
      );
      if (prodRes.rows.length === 0) {
        throw new AppError(400, `Product ID ${productId} does not exist.`);
      }
      const prod = prodRes.rows[0];
      if (!prod.is_active) {
        throw new AppError(400, `Product "${prod.product_name}" is inactive and cannot be sold.`);
      }

      // Strict brand lock per counter for non-admin POS cashiers
      if (!canViewAllBranches(user) && posCounterId) {
        const cntBrandRes = await client.query(
          `SELECT pc.counter_code, pc.brand_id, br.brand_name
           FROM pos_counters pc LEFT JOIN brands br ON br.id = pc.brand_id
           WHERE pc.id = $1`,
          [posCounterId]
        );
        const cnt = cntBrandRes.rows[0];
        if (cnt?.brand_id && Number(prod.brand_id) !== Number(cnt.brand_id)) {
          throw new AppError(
            403,
            `Counter ${cnt.counter_code} is locked to brand "${cnt.brand_name}" and cannot bill "${prod.product_name}".`
          );
        }
      }

      // Lock and validate branch stock if tracked
      if (prod.track_inventory) {
        const invRes = await client.query(
          `
          SELECT id, quantity_on_hand
          FROM branch_inventory
          WHERE branch_id = $1 AND product_id = $2
          FOR UPDATE
          `,
          [branchId, prod.id]
        );
        const onHand = invRes.rows.length > 0 ? Number(invRes.rows[0].quantity_on_hand) : 0;
        if (onHand < qty) {
          throw new AppError(
            400,
            `Insufficient stock for "${prod.product_name}". Available: ${onHand} ${prod.unit}, Requested: ${qty} ${prod.unit}.`
          );
        }
      }

      const unitPrice = roundMoney(prod.selling_price);
      const lineGross = roundMoney(unitPrice * qty);
      const lineDiscount = lineDiscFlat > 0
        ? Math.min(lineGross, lineDiscFlat)
        : roundMoney((lineGross * lineDiscPct) / 100);
      const netBeforeCartDisc = roundMoney(lineGross - lineDiscount);

      subtotal += lineGross;
      totalLineDiscount += lineDiscount;

      computedLines.push({
        product: prod,
        quantity: qty,
        unitPrice,
        lineGross,
        discountPercent: lineDiscPct,
        lineDiscount,
        netBeforeCartDisc,
        taxPercent: Number(prod.tax_percent),
      });
    }

    subtotal = roundMoney(subtotal);
    const totalAfterLineDisc = roundMoney(subtotal - totalLineDiscount);
    if (cartDiscountInput > totalAfterLineDisc) {
      throw new AppError(400, 'Cart discount cannot exceed the net subtotal.');
    }

    // Distribute cart-level discount proportionally across lines so line taxes remain exact
    let remainingCartDisc = cartDiscountInput;
    let totalTaxable = 0;
    let totalTax = 0;
    let totalCgst = 0;
    let totalSgst = 0;
    let totalIgst = 0;

    const finalLines = computedLines.map((line, idx) => {
      let share = 0;
      if (cartDiscountInput > 0 && totalAfterLineDisc > 0) {
        share =
          idx === computedLines.length - 1
            ? roundMoney(remainingCartDisc)
            : roundMoney((cartDiscountInput * line.netBeforeCartDisc) / totalAfterLineDisc);
        remainingCartDisc = roundMoney(remainingCartDisc - share);
      }

      const discountAmount = roundMoney(line.lineDiscount + share);
      const taxableAmount = roundMoney(Math.max(0, line.lineGross - discountAmount));
      const gst = computeGstSplit({
        taxableAmount,
        taxPercent: line.taxPercent,
        supplyType: supplyCtx.supplyType,
      });
      const lineTotal = roundMoney(taxableAmount + gst.taxAmount);

      totalTaxable += taxableAmount;
      totalTax += gst.taxAmount;
      totalCgst += gst.cgstAmount;
      totalSgst += gst.sgstAmount;
      totalIgst += gst.igstAmount;

      return {
        ...line,
        discountAmount,
        taxableAmount,
        taxAmount: gst.taxAmount,
        cgstPercent: gst.cgstPercent,
        sgstPercent: gst.sgstPercent,
        igstPercent: gst.igstPercent,
        cgstAmount: gst.cgstAmount,
        sgstAmount: gst.sgstAmount,
        igstAmount: gst.igstAmount,
        lineTotal,
      };
    });

    const totalDiscount = roundMoney(totalLineDiscount + cartDiscountInput);
    totalTaxable = roundMoney(totalTaxable);
    totalTax = roundMoney(totalTax);
    totalCgst = roundMoney(totalCgst);
    totalSgst = roundMoney(totalSgst);
    totalIgst = roundMoney(totalIgst);
    const grandTotal = roundMoney(totalTaxable + totalTax);

    // 5. Validate payments against backend-calculated grandTotal
    const resolvedPayments = [];
    let paidPaise = 0;
    let digitalPaise = 0;
    let creditPaise = 0;

    for (const p of rawPayments) {
      const amt = roundMoney(p.amount);
      if (amt <= 0) {
        throw new AppError(400, 'Payment amounts must be greater than zero.');
      }

      const methodCode = normalizeString(p.method_code || p.payment_method_code).toUpperCase();
      const methodRes = methodCode
        ? await client.query('SELECT * FROM payment_methods WHERE UPPER(method_code) = $1 AND is_active = TRUE', [methodCode])
        : await client.query('SELECT * FROM payment_methods WHERE id = $1 AND is_active = TRUE', [parsePositiveInt(p.payment_method_id)]);

      if (methodRes.rows.length === 0) {
        throw new AppError(400, `Invalid or inactive payment method: ${methodCode || p.payment_method_id}`);
      }
      const pm = methodRes.rows[0];
      const isCredit = String(pm.method_code).toUpperCase() === 'CREDIT';
      if (isCredit && (!customerRow || customerRow.is_walk_in)) {
        throw new AppError(400, 'CREDIT sales require a registered customer (Walk-in Customer cannot buy on credit).');
      }
      const amtPaise = toPaise(amt);
      paidPaise += amtPaise;
      if (isCredit) {
        creditPaise += amtPaise;
      } else if (pm.is_digital) {
        digitalPaise += amtPaise;
      }

      resolvedPayments.push({
        methodId: pm.id,
        methodCode: pm.method_code,
        isDigital: pm.is_digital,
        isCredit,
        amount: amt,
        referenceNumber: normalizeString(p.reference_number) || null,
      });
    }

    const grandPaise = toPaise(grandTotal);
    if (paidPaise < grandPaise) {
      throw new AppError(
        400,
        `Payment total (${(paidPaise / 100).toFixed(2)}) is less than payable amount (${grandTotal.toFixed(2)}).`
      );
    }
    if (digitalPaise + creditPaise > grandPaise) {
      throw new AppError(400, 'Digital and credit payment amounts cannot exceed the grand total.');
    }

    const nonCreditPaise = paidPaise - creditPaise;
    const changePaise = Math.max(0, paidPaise - grandPaise);
    const settledPaidPaise = Math.max(0, nonCreditPaise - changePaise);
    const paidAmount = roundMoney(settledPaidPaise / 100);
    const changeAmount = roundMoney(changePaise / 100);
    const paymentStatus = creditPaise === 0
      ? 'PAID'
      : settledPaidPaise === 0
        ? 'UNPAID'
        : 'PARTIALLY_PAID';

    // 6. Generate branch-specific FY invoice number (TR/26-27/0001, ST/26-27/0001, SN/26-27/0001)
    const seriesPrefix = (branchInfo.invoice_prefix || 'HQ').toUpperCase();
    const financialYear = getIndianFinancialYear();
    const invoiceNumber = await nextBranchSeriesNumber(client, seriesPrefix, 'INV', 4);
    const invIns = await client.query(
      `
      INSERT INTO sales_invoices (
        invoice_number, document_type, series_prefix, financial_year,
        source_type, pos_session_id,
        branch_id, pos_counter_id, cashier_user_id, customer_id,
        idempotency_key,
        supply_type, place_of_supply, place_of_supply_code,
        subtotal, discount_amount, taxable_amount, tax_amount,
        cgst_amount, sgst_amount, igst_amount,
        grand_total, paid_amount, change_amount, payment_status, status, notes, billed_at
      )
      VALUES ($1, 'TAX_INVOICE', $2, $3, 'POS', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, 'COMPLETED', $24, NOW())
      RETURNING *
      `,
      [
        invoiceNumber,
        seriesPrefix,
        financialYear,
        posSessionId,
        branchId,
        posCounterId,
        user.id,
        customerId,
        idempotencyKey,
        supplyCtx.supplyType,
        supplyCtx.placeOfSupply,
        supplyCtx.placeOfSupplyCode,
        subtotal,
        totalDiscount,
        totalTaxable,
        totalTax,
        totalCgst,
        totalSgst,
        totalIgst,
        grandTotal,
        paidAmount,
        changeAmount,
        paymentStatus,
        normalizeString(body.notes) || null,
      ]
    );
    const invoice = invIns.rows[0];

    // 7. Insert line items & deduct tracked inventory
    for (const line of finalLines) {
      await client.query(
        `
        INSERT INTO sales_invoice_items (
          invoice_id, product_id, product_name, product_code, hsn_sac_code, unit,
          quantity, unit_price, discount_percent, discount_amount,
          taxable_amount, tax_percent,
          cgst_percent, sgst_percent, igst_percent,
          cgst_amount, sgst_amount, igst_amount,
          tax_amount, line_total
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
        `,
        [
          invoice.id,
          line.product.id,
          line.product.product_name,
          line.product.product_code,
          line.product.hsn_sac_code || null,
          line.product.unit,
          line.quantity,
          line.unitPrice,
          line.discountPercent,
          line.discountAmount,
          line.taxableAmount,
          line.taxPercent,
          line.cgstPercent,
          line.sgstPercent,
          line.igstPercent,
          line.cgstAmount,
          line.sgstAmount,
          line.igstAmount,
          line.taxAmount,
          line.lineTotal,
        ]
      );

      if (line.product.track_inventory) {
        await client.query(
          `
          UPDATE branch_inventory
          SET quantity_on_hand = quantity_on_hand - $1
          WHERE branch_id = $2 AND product_id = $3
          `,
          [line.quantity, branchId, line.product.id]
        );

        await client.query(
          `
          INSERT INTO stock_movements (branch_id, product_id, movement_type, quantity_delta, reference_type, reference_id, notes, created_by)
          VALUES ($1, $2, 'SALE', $3, 'SALES_INVOICE', $4, $5, $6)
          `,
          [branchId, line.product.id, -line.quantity, invoice.id, `POS Bill ${invoiceNumber}`, user.id]
        );
      }
    }

    // 8. Insert payment records
    const insertedPayments = [];
    for (const pay of resolvedPayments) {
      const payRef = await nextSequenceNumber(client, 'POS_PAY', 'PAY', 5);
      const payIns = await client.query(
        `
        INSERT INTO sales_payments (
          payment_reference, invoice_id, payment_method_id, payment_method_code,
          amount, reference_number, status, received_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, 'COMPLETED', $7)
        RETURNING *
        `,
        [payRef, invoice.id, pay.methodId, pay.methodCode, pay.amount, pay.referenceNumber, user.id]
      );
      insertedPayments.push(payIns.rows[0]);
    }

    // 9. Mark held bill as RESUMED if completing from a held bill
    const heldBillId = parsePositiveInt(body.held_bill_id);
    if (heldBillId) {
      await client.query(
        "UPDATE held_bills SET status = 'RESUMED' WHERE id = $1 AND status = 'HELD'",
        [heldBillId]
      );
    }

    // 10. Auto-post balanced double-entry accounting journal
    await postPosBillJournal(client, {
      invoice,
      payments: insertedPayments,
      userId: user.id,
    });

    await logActivity(
      {
        userId: user.id,
        actorUserId: user.id,
        activityType: 'POS_BILL_CREATED',
        description: `Completed POS bill ${invoiceNumber} for ${grandTotal.toFixed(2)}.`,
        ipAddress,
      },
      client
    );

    const fullInvoice = await fetchFullInvoice(client.query.bind(client), 'si.id = $1', invoice.id);
    return { invoice: fullInvoice, duplicate: false };
  });
}

async function listBills(user, filters = {}) {
  const conds = [];
  const params = [];

  if (!canViewAllBranches(user)) {
    params.push(user.branchId);
    conds.push(`si.branch_id = $${params.length}`);
  } else if (parsePositiveInt(filters.branch_id)) {
    params.push(parsePositiveInt(filters.branch_id));
    conds.push(`si.branch_id = $${params.length}`);
  }

  if (filters.status) {
    params.push(String(filters.status).toUpperCase());
    conds.push(`si.status = $${params.length}`);
  }

  if (filters.source_type) {
    params.push(String(filters.source_type).toUpperCase());
    conds.push(`si.source_type = $${params.length}`);
  }

  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    const idx = params.length;
    conds.push(`(si.invoice_number ILIKE $${idx} OR COALESCE(cust.full_name, '') ILIKE $${idx} OR COALESCE(cust.phone, '') ILIKE $${idx})`);
  }

  if (filters.from_date) {
    params.push(filters.from_date);
    conds.push(`DATE(si.billed_at) >= $${params.length}`);
  }
  if (filters.to_date) {
    params.push(filters.to_date);
    conds.push(`DATE(si.billed_at) <= $${params.length}`);
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `
    SELECT
      si.*,
      b.branch_name,
      c.counter_name AS pos_counter_name,
      u.full_name AS cashier_name,
      COALESCE(cust.full_name, 'Walk-in Customer') AS customer_name
    FROM sales_invoices si
    JOIN branches b ON b.id = si.branch_id
    LEFT JOIN pos_counters c ON c.id = si.pos_counter_id
    JOIN users u ON u.id = si.cashier_user_id
    LEFT JOIN customers cust ON cust.id = si.customer_id
    ${where}
    ORDER BY si.billed_at DESC, si.id DESC
    LIMIT 100
    `,
    params
  );

  return res.rows.map((r) => ({
    id: r.id,
    invoiceNumber: r.invoice_number,
    sourceType: r.source_type,
    branchId: r.branch_id,
    branchName: r.branch_name,
    posCounterName: r.pos_counter_name,
    cashierName: r.cashier_name,
    customerName: r.customer_name,
    subtotal: Number(r.subtotal),
    discountAmount: Number(r.discount_amount),
    taxAmount: Number(r.tax_amount),
    grandTotal: Number(r.grand_total),
    paidAmount: Number(r.paid_amount),
    changeAmount: Number(r.change_amount),
    paymentStatus: r.payment_status,
    status: r.status,
    reprintCount: r.reprint_count,
    billedAt: r.billed_at,
  }));
}

async function getBillById(id, user) {
  const billId = parsePositiveInt(id);
  if (!billId) throw new AppError(400, 'Invalid bill ID.');
  const invoice = await fetchFullInvoice(query, 'si.id = $1', billId);
  if (!invoice) throw new AppError(404, 'Invoice not found.');
  if (!canViewAllBranches(user) && invoice.branchId !== user.branchId) {
    throw new AppError(403, 'Access denied. You cannot view invoices from another branch.');
  }
  return invoice;
}

async function getBillByNumber(invoiceNumber, user) {
  const clean = normalizeString(invoiceNumber);
  if (!clean) throw new AppError(400, 'Invoice number is required.');
  const invoice = await fetchFullInvoice(query, 'UPPER(si.invoice_number) = UPPER($1)', clean);
  if (!invoice) throw new AppError(404, `Invoice "${clean}" not found.`);
  if (!canViewAllBranches(user) && invoice.branchId !== user.branchId) {
    throw new AppError(403, 'Access denied. You cannot view invoices from another branch.');
  }
  return invoice;
}

async function reprintBill(id, user, reason) {
  const invoice = await getBillById(id, user);
  await withTransaction(async (client) => {
    await client.query('UPDATE sales_invoices SET reprint_count = reprint_count + 1 WHERE id = $1', [invoice.id]);
    await client.query(
      'INSERT INTO bill_reprint_logs (invoice_id, reprinted_by, reason) VALUES ($1, $2, $3)',
      [invoice.id, user.id, normalizeString(reason) || 'Receipt reprint']
    );
  });
  return { ...invoice, reprintCount: invoice.reprintCount + 1 };
}

async function cancelBill(id, reason, user, ipAddress) {
  const billId = parsePositiveInt(id);
  if (!billId) throw new AppError(400, 'Invalid bill ID.');
  const cleanReason = normalizeString(reason);
  if (!cleanReason) {
    throw new AppError(400, 'A cancellation reason is required.');
  }

  return withTransaction(async (client) => {
    const invRes = await client.query('SELECT * FROM sales_invoices WHERE id = $1 FOR UPDATE', [billId]);
    if (invRes.rows.length === 0) throw new AppError(404, 'Invoice not found.');
    const inv = invRes.rows[0];

    if (!canViewAllBranches(user) && inv.branch_id !== user.branchId) {
      throw new AppError(403, 'Access denied. You cannot cancel invoices from another branch.');
    }
    if (inv.status === 'CANCELLED') {
      throw new AppError(400, 'This invoice is already cancelled.');
    }

    const retCheck = await client.query('SELECT COUNT(*)::int AS cnt FROM sales_returns WHERE original_invoice_id = $1', [billId]);
    if (retCheck.rows[0].cnt > 0) {
      throw new AppError(400, 'Cannot cancel an invoice that already has processed returns.');
    }

    await client.query(
      `
      UPDATE sales_invoices
      SET status = 'CANCELLED',
          payment_status = 'REFUNDED',
          cancel_reason = $1,
          cancelled_by = $2,
          cancelled_at = NOW()
      WHERE id = $3
      `,
      [cleanReason, user.id, billId]
    );

    await client.query(
      "UPDATE sales_payments SET status = 'VOIDED' WHERE invoice_id = $1 AND status = 'COMPLETED'",
      [billId]
    );

    // Restore tracked inventory
    const itemsRes = await client.query(
      `
      SELECT i.product_id, i.quantity, p.track_inventory
      FROM sales_invoice_items i
      JOIN products p ON p.id = i.product_id
      WHERE i.invoice_id = $1
      `,
      [billId]
    );

    for (const item of itemsRes.rows) {
      if (item.track_inventory && item.product_id) {
        await client.query(
          `
          UPDATE branch_inventory
          SET quantity_on_hand = quantity_on_hand + $1
          WHERE branch_id = $2 AND product_id = $3
          `,
          [item.quantity, inv.branch_id, item.product_id]
        );
        await client.query(
          `
          INSERT INTO stock_movements (branch_id, product_id, movement_type, quantity_delta, reference_type, reference_id, notes, created_by)
          VALUES ($1, $2, 'CANCEL_RESTORE', $3, 'SALES_INVOICE', $4, $5, $6)
          ON CONFLICT (reference_type, reference_id, product_id, movement_type, (COALESCE(batch_id, 0))) DO NOTHING
          `,
          [inv.branch_id, item.product_id, item.quantity, billId, `Cancelled ${inv.invoice_number}`, user.id]
        );
      }
    }

    // Reverse accounting journal entry
    await reverseJournalBySource(client, {
      sourceType: inv.source_type === 'CATERING' ? 'CATERING_INVOICE' : 'POS_BILL',
      sourceId: billId,
      reason: `Bill cancelled: ${cleanReason}`,
      userId: user.id,
    });

    await logActivity(
      {
        userId: user.id,
        actorUserId: user.id,
        activityType: 'POS_BILL_CANCELLED',
        description: `Cancelled bill ${inv.invoice_number}. Reason: ${cleanReason}`,
        ipAddress,
      },
      client
    );

    return fetchFullInvoice(client.query.bind(client), 'si.id = $1', billId);
  });
}

// ==================== Held Bills ====================
async function createHeldBill(user, body) {
  const { branchId, posCounterId } = resolveBranchAndCounter(user, body.branch_id, body.pos_counter_id);
  if (!branchId || !posCounterId) {
    throw new AppError(400, 'Branch and POS counter are required to hold a bill.');
  }
  const items = Array.isArray(body.items) ? body.items : [];
  if (items.length === 0) {
    throw new AppError(400, 'Cannot hold an empty cart.');
  }

  return withTransaction(async (client) => {
    const holdRef = await nextSequenceNumber(client, 'HELD_BILL', 'HLD', 4);
    const ins = await client.query(
      `
      INSERT INTO held_bills (hold_reference, branch_id, pos_counter_id, cashier_user_id, customer_id, items_json, cart_discount_amount, notes, status)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'HELD')
      RETURNING *
      `,
      [
        holdRef,
        branchId,
        posCounterId,
        user.id,
        parsePositiveInt(body.customer_id),
        JSON.stringify(items),
        roundMoney(body.cart_discount_amount || 0),
        normalizeString(body.notes) || null,
      ]
    );
    return ins.rows[0];
  });
}

async function listHeldBills(user) {
  const conds = ["h.status = 'HELD'"];
  const params = [];

  if (!canViewAllBranches(user)) {
    params.push(user.branchId);
    conds.push(`h.branch_id = $${params.length}`);
    params.push(user.posCounterId);
    conds.push(`h.pos_counter_id = $${params.length}`);
  }

  const res = await query(
    `
    SELECT h.*, b.branch_name, c.counter_name, u.full_name AS cashier_name,
           COALESCE(cust.full_name, 'Walk-in Customer') AS customer_name
    FROM held_bills h
    JOIN branches b ON b.id = h.branch_id
    JOIN pos_counters c ON c.id = h.pos_counter_id
    JOIN users u ON u.id = h.cashier_user_id
    LEFT JOIN customers cust ON cust.id = h.customer_id
    WHERE ${conds.join(' AND ')}
    ORDER BY h.created_at DESC
    `,
    params
  );

  return res.rows.map((r) => ({
    id: r.id,
    holdReference: r.hold_reference,
    branchId: r.branch_id,
    branchName: r.branch_name,
    posCounterId: r.pos_counter_id,
    posCounterName: r.counter_name,
    cashierName: r.cashier_name,
    customerId: r.customer_id,
    customerName: r.customer_name,
    items: r.items_json,
    cartDiscountAmount: Number(r.cart_discount_amount || 0),
    notes: r.notes,
    status: r.status,
    createdAt: r.created_at,
  }));
}

async function getHeldBillById(id, user) {
  const holdId = parsePositiveInt(id);
  if (!holdId) throw new AppError(400, 'Invalid held bill ID.');

  const res = await query(
    `
    SELECT h.*, cust.full_name AS customer_name
    FROM held_bills h
    LEFT JOIN customers cust ON cust.id = h.customer_id
    WHERE h.id = $1 AND h.status = 'HELD'
    `,
    [holdId]
  );
  if (res.rows.length === 0) throw new AppError(404, 'Held bill not found.');
  const r = res.rows[0];
  if (!canViewAllBranches(user) && r.branch_id !== user.branchId) {
    throw new AppError(403, 'Access denied. You cannot access held bills from another branch.');
  }
  return {
    id: r.id,
    holdReference: r.hold_reference,
    branchId: r.branch_id,
    posCounterId: r.pos_counter_id,
    customerId: r.customer_id,
    customerName: r.customer_name,
    items: r.items_json,
    cartDiscountAmount: Number(r.cart_discount_amount || 0),
    notes: r.notes,
    createdAt: r.created_at,
  };
}

async function deleteHeldBill(id, user) {
  const holdId = parsePositiveInt(id);
  if (!holdId) throw new AppError(400, 'Invalid held bill ID.');

  const existing = await getHeldBillById(holdId, user);
  await query("UPDATE held_bills SET status = 'CANCELLED' WHERE id = $1", [existing.id]);
}

// ==================== Sales Returns ====================
async function createReturn(user, body, ipAddress) {
  const originalInvoiceId = parsePositiveInt(body.original_invoice_id);
  const reason = normalizeString(body.reason);
  const items = Array.isArray(body.items) ? body.items : [];
  const restockInventory = body.restock_inventory !== false;

  if (!originalInvoiceId) throw new AppError(400, 'Original invoice ID is required.');
  if (!reason) throw new AppError(400, 'Return reason is required.');
  if (items.length === 0) throw new AppError(400, 'Select at least one item to return.');

  return withTransaction(async (client) => {
    const invRes = await client.query('SELECT * FROM sales_invoices WHERE id = $1 FOR UPDATE', [originalInvoiceId]);
    if (invRes.rows.length === 0) throw new AppError(404, 'Original invoice not found.');
    const inv = invRes.rows[0];

    if (!canViewAllBranches(user) && inv.branch_id !== user.branchId) {
      throw new AppError(403, 'Access denied. You cannot process returns for another branch.');
    }
    if (inv.status !== 'COMPLETED') {
      throw new AppError(400, 'Returns can only be processed for COMPLETED invoices.');
    }

    const methodCode = normalizeString(body.refund_payment_method_code || 'CASH').toUpperCase();
    const pmRes = await client.query(
      'SELECT * FROM payment_methods WHERE UPPER(method_code) = $1 AND is_active = TRUE',
      [methodCode]
    );
    if (pmRes.rows.length === 0) throw new AppError(400, 'Invalid refund payment method.');
    const pm = pmRes.rows[0];

    const openSessRes = await client.query(
      "SELECT id FROM pos_sessions WHERE pos_counter_id = $1 AND status = 'OPEN' LIMIT 1",
      [inv.pos_counter_id]
    );
    const activeSessionId = openSessRes.rows.length > 0 ? openSessRes.rows[0].id : inv.pos_session_id;

    let totalSubtotal = 0;
    let totalTax = 0;
    const computedReturnItems = [];

    for (const reqItem of items) {
      const invItemId = parsePositiveInt(reqItem.invoice_item_id);
      const qtyRet = roundQty(reqItem.quantity);
      if (!invItemId || qtyRet <= 0) {
        throw new AppError(400, 'Each returned item must have a valid invoice item ID and positive quantity.');
      }

      const itemRes = await client.query(
        `
        SELECT
          i.*,
          COALESCE((SELECT SUM(ri.quantity_returned) FROM sales_return_items ri WHERE ri.invoice_item_id = i.id), 0) AS already_returned,
          p.track_inventory
        FROM sales_invoice_items i
        LEFT JOIN products p ON p.id = i.product_id
        WHERE i.id = $1 AND i.invoice_id = $2
        FOR UPDATE OF i
        `,
        [invItemId, originalInvoiceId]
      );
      if (itemRes.rows.length === 0) {
        throw new AppError(400, `Invoice item ID ${invItemId} does not belong to this invoice.`);
      }
      const line = itemRes.rows[0];
      const returnable = roundQty(Number(line.quantity) - Number(line.already_returned));
      if (qtyRet > returnable) {
        throw new AppError(
          400,
          `Cannot return ${qtyRet} of "${line.product_name}". Maximum returnable quantity is ${returnable}.`
        );
      }

      const ratio = qtyRet / Number(line.quantity);
      const lineSub = roundMoney(Number(line.taxable_amount) * ratio);
      const lineTax = roundMoney(Number(line.tax_amount) * ratio);
      const lineDisc = roundMoney(Number(line.discount_amount) * ratio);
      const lineTotal = roundMoney(lineSub + lineTax);

      totalSubtotal += lineSub;
      totalTax += lineTax;

      computedReturnItems.push({
        invoiceItemId: line.id,
        productId: line.product_id,
        productName: line.product_name,
        trackInventory: line.track_inventory,
        quantityReturned: qtyRet,
        unitPrice: Number(line.unit_price),
        discountAmount: lineDisc,
        taxPercent: Number(line.tax_percent),
        taxAmount: lineTax,
        lineSubtotal: lineSub,
        lineRefundAmount: lineTotal,
      });
    }

    totalSubtotal = roundMoney(totalSubtotal);
    totalTax = roundMoney(totalTax);
    const refundAmount = roundMoney(totalSubtotal + totalTax);
    const retSupplyType = String(inv.supply_type || 'INTRA_STATE').toUpperCase() === 'INTER_STATE' ? 'INTER_STATE' : 'INTRA_STATE';
    const retTaxPaise = toPaise(totalTax);
    const retCgst = retSupplyType === 'INTER_STATE' ? 0 : roundMoney(Math.floor(retTaxPaise / 2) / 100);
    const retSgst = retSupplyType === 'INTER_STATE' ? 0 : roundMoney((retTaxPaise - Math.floor(retTaxPaise / 2)) / 100);
    const retIgst = retSupplyType === 'INTER_STATE' ? totalTax : 0;
    const retGst = { cgstAmount: retCgst, sgstAmount: retSgst, igstAmount: retIgst };
    const returnNumber = await nextSequenceNumber(client, 'POS_RET', 'RET', 4);

    const retIns = await client.query(
      `
      INSERT INTO sales_returns (
        return_number, original_invoice_id, branch_id, pos_counter_id, pos_session_id,
        reason, refund_payment_method_id, refund_payment_method_code, refund_reference,
        supply_type, place_of_supply, cgst_amount, sgst_amount, igst_amount,
        subtotal, tax_amount, refund_amount, restock_inventory, status,
        approved_by, processed_by
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, 'COMPLETED', $19, $19)
      RETURNING *
      `,
      [
        returnNumber,
        originalInvoiceId,
        inv.branch_id,
        inv.pos_counter_id,
        activeSessionId,
        reason,
        pm.id,
        pm.method_code,
        normalizeString(body.refund_reference) || null,
        inv.supply_type || 'INTRA_STATE',
        inv.place_of_supply || 'Andhra Pradesh',
        retGst.cgstAmount,
        retGst.sgstAmount,
        retGst.igstAmount,
        totalSubtotal,
        totalTax,
        refundAmount,
        restockInventory,
        user.id,
      ]
    );
    const salesReturn = retIns.rows[0];

    for (const ri of computedReturnItems) {
      await client.query(
        `
        INSERT INTO sales_return_items (
          return_id, invoice_item_id, product_id, product_name,
          quantity_returned, unit_price, discount_amount, tax_percent, tax_amount, line_refund_amount
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        `,
        [
          salesReturn.id,
          ri.invoiceItemId,
          ri.productId,
          ri.productName,
          ri.quantityReturned,
          ri.unitPrice,
          ri.discountAmount,
          ri.taxPercent,
          ri.taxAmount,
          ri.lineRefundAmount,
        ]
      );

      if (restockInventory && ri.trackInventory && ri.productId) {
        await client.query(
          `
          UPDATE branch_inventory
          SET quantity_on_hand = quantity_on_hand + $1
          WHERE branch_id = $2 AND product_id = $3
          `,
          [ri.quantityReturned, inv.branch_id, ri.productId]
        );
        await client.query(
          `
          INSERT INTO stock_movements (branch_id, product_id, movement_type, quantity_delta, reference_type, reference_id, notes, created_by)
          VALUES ($1, $2, 'RETURN', $3, 'SALES_RETURN', $4, $5, $6)
          `,
          [inv.branch_id, ri.productId, ri.quantityReturned, salesReturn.id, `Return ${returnNumber}`, user.id]
        );
      }
    }

    // Update original invoice payment_status
    const totalReturnedRes = await client.query(
      'SELECT COALESCE(SUM(refund_amount), 0) AS returned_total FROM sales_returns WHERE original_invoice_id = $1',
      [originalInvoiceId]
    );
    const totalReturned = roundMoney(totalReturnedRes.rows[0].returned_total);
    const newPayStatus = toPaise(totalReturned) >= toPaise(inv.grand_total) ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    await client.query('UPDATE sales_invoices SET payment_status = $1 WHERE id = $2', [newPayStatus, originalInvoiceId]);

    // Auto-post balanced return journal entry
    await postPosReturnJournal(client, {
      salesReturn,
      invoiceNumber: inv.invoice_number,
      userId: user.id,
    });

    await logActivity(
      {
        userId: user.id,
        actorUserId: user.id,
        activityType: 'POS_RETURN_CREATED',
        description: `Processed return ${returnNumber} (${refundAmount.toFixed(2)}) for invoice ${inv.invoice_number}.`,
        ipAddress,
      },
      client
    );

    return getReturnByIdWithClient(client.query.bind(client), salesReturn.id);
  });
}

async function getReturnByIdWithClient(executor, id) {
  const res = await executor(
    `
    SELECT sr.*, si.invoice_number, b.branch_name, u.full_name AS processed_by_name
    FROM sales_returns sr
    JOIN sales_invoices si ON si.id = sr.original_invoice_id
    JOIN branches b ON b.id = sr.branch_id
    JOIN users u ON u.id = sr.processed_by
    WHERE sr.id = $1
    `,
    [id]
  );
  if (res.rows.length === 0) return null;
  const r = res.rows[0];
  const itemsRes = await executor('SELECT * FROM sales_return_items WHERE return_id = $1 ORDER BY id ASC', [r.id]);
  return {
    id: r.id,
    returnNumber: r.return_number,
    originalInvoiceId: r.original_invoice_id,
    originalInvoiceNumber: r.invoice_number,
    branchName: r.branch_name,
    reason: r.reason,
    refundPaymentMethodCode: r.refund_payment_method_code,
    refundReference: r.refund_reference,
    subtotal: Number(r.subtotal),
    taxAmount: Number(r.tax_amount),
    refundAmount: Number(r.refund_amount),
    restockInventory: r.restock_inventory,
    processedByName: r.processed_by_name,
    returnedAt: r.returned_at,
    items: itemsRes.rows.map((i) => ({
      id: i.id,
      invoiceItemId: i.invoice_item_id,
      productName: i.product_name,
      quantityReturned: Number(i.quantity_returned),
      unitPrice: Number(i.unit_price),
      taxAmount: Number(i.tax_amount),
      lineRefundAmount: Number(i.line_refund_amount),
    })),
  };
}

async function listReturns(user) {
  const conds = [];
  const params = [];
  if (!canViewAllBranches(user)) {
    params.push(user.branchId);
    conds.push(`sr.branch_id = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `
    SELECT sr.*, si.invoice_number, b.branch_name, u.full_name AS processed_by_name
    FROM sales_returns sr
    JOIN sales_invoices si ON si.id = sr.original_invoice_id
    JOIN branches b ON b.id = sr.branch_id
    JOIN users u ON u.id = sr.processed_by
    ${where}
    ORDER BY sr.returned_at DESC
    LIMIT 100
    `,
    params
  );
  return res.rows.map((r) => ({
    id: r.id,
    returnNumber: r.return_number,
    originalInvoiceId: r.original_invoice_id,
    originalInvoiceNumber: r.invoice_number,
    branchName: r.branch_name,
    reason: r.reason,
    refundPaymentMethodCode: r.refund_payment_method_code,
    subtotal: Number(r.subtotal),
    taxAmount: Number(r.tax_amount),
    refundAmount: Number(r.refund_amount),
    processedByName: r.processed_by_name,
    returnedAt: r.returned_at,
  }));
}

async function getReturnById(id, user) {
  const retId = parsePositiveInt(id);
  if (!retId) throw new AppError(400, 'Invalid return ID.');
  const ret = await getReturnByIdWithClient(query, retId);
  if (!ret) throw new AppError(404, 'Sales return not found.');
  if (!canViewAllBranches(user)) {
    const check = await query('SELECT branch_id FROM sales_returns WHERE id = $1', [retId]);
    if (check.rows[0].branch_id !== user.branchId) {
      throw new AppError(403, 'Access denied.');
    }
  }
  return ret;
}

module.exports = {
  listProducts,
  getProductByBarcode,
  getCategories,
  getPaymentMethods,
  getDashboard,
  openSession,
  getCurrentSession,
  closeSession,
  reopenSession,
  listSessions,
  reviewSession,
  createBill,
  listBills,
  getBillById,
  getBillByNumber,
  reprintBill,
  cancelBill,
  createHeldBill,
  listHeldBills,
  getHeldBillById,
  deleteHeldBill,
  createReturn,
  listReturns,
  getReturnById,
};
