const { query } = require('../../config/db');
const { roundMoney } = require('../../utils/money');
const { parsePositiveInt } = require('../../utils/validators');
const { getIndianFinancialYear } = require('../../utils/sequences');
const { canAccessAllBranches } = require('../inventory/stockEngine');

function toYMD(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function resolvePeriodRange(filters = {}) {
  const period = String(filters.period || 'month').toLowerCase();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let start;
  let end = new Date(today);
  let prevStart;
  let prevEnd;

  if (period === 'custom' && filters.from_date && filters.to_date) {
    start = new Date(`${filters.from_date}T00:00:00`);
    end = new Date(`${filters.to_date}T00:00:00`);
    const days = Math.max(1, Math.round((end - start) / 86400000) + 1);
    prevEnd = new Date(start); prevEnd.setDate(prevEnd.getDate() - 1);
    prevStart = new Date(prevEnd); prevStart.setDate(prevStart.getDate() - days + 1);
  } else if (period === 'today') {
    start = new Date(today);
    prevStart = new Date(today); prevStart.setDate(prevStart.getDate() - 1);
    prevEnd = new Date(prevStart);
  } else if (period === 'yesterday') {
    start = new Date(today); start.setDate(start.getDate() - 1);
    end = new Date(start);
    prevStart = new Date(start); prevStart.setDate(prevStart.getDate() - 1);
    prevEnd = new Date(prevStart);
  } else if (period === 'week' || period === 'last7') {
    start = new Date(today); start.setDate(start.getDate() - 6);
    prevEnd = new Date(start); prevEnd.setDate(prevEnd.getDate() - 1);
    prevStart = new Date(prevEnd); prevStart.setDate(prevStart.getDate() - 6);
  } else if (period === 'last30') {
    start = new Date(today); start.setDate(start.getDate() - 29);
    prevEnd = new Date(start); prevEnd.setDate(prevEnd.getDate() - 1);
    prevStart = new Date(prevEnd); prevStart.setDate(prevStart.getDate() - 29);
  } else {
    // 'month' — current calendar month up to today
    start = new Date(today.getFullYear(), today.getMonth(), 1);
    prevEnd = new Date(start); prevEnd.setDate(prevEnd.getDate() - 1);
    prevStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth(), 1);
  }

  return {
    period,
    fromDate: toYMD(start),
    toDate: toYMD(end),
    prevFromDate: toYMD(prevStart),
    prevToDate: toYMD(prevEnd),
    isHourly: toYMD(start) === toYMD(end),
  };
}

function pctDelta(cur, prev) {
  const p = Number(prev || 0);
  if (p <= 0) return null; // Never fabricate percentages when baseline is 0!
  return Math.round(((Number(cur || 0) - p) / p) * 1000) / 10;
}

async function getDashboardAnalytics(user, filters = {}) {
  const range = resolvePeriodRange(filters);
  const branchId = canAccessAllBranches(user) ? parsePositiveInt(filters.branch_id) || null : user.branchId || null;

  const branchCond = (alias, paramsArr) => {
    if (!branchId) return '';
    paramsArr.push(branchId);
    return ` AND ${alias}.branch_id = $${paramsArr.length}`;
  };

  // 1. Current period sales KPIs
  const curParams = [range.fromDate, range.toDate];
  const curBranch = branchCond('si', curParams);
  const curSalesRes = await query(
    `
    SELECT
      COUNT(*) FILTER (WHERE si.status = 'COMPLETED')::int AS invoice_count,
      COALESCE(SUM(CASE WHEN si.status = 'COMPLETED' THEN si.grand_total ELSE 0 END), 0) AS total_sales,
      COALESCE(SUM(CASE WHEN si.status = 'COMPLETED' THEN si.tax_amount ELSE 0 END), 0) AS total_gst,
      COALESCE(SUM(CASE WHEN si.status = 'COMPLETED' THEN GREATEST(0, si.grand_total - si.paid_amount) ELSE 0 END), 0) AS period_outstanding,
      COALESCE(SUM(CASE WHEN si.status = 'COMPLETED' THEN si.change_amount ELSE 0 END), 0) AS total_change
    FROM sales_invoices si
    WHERE DATE(si.billed_at) >= $1 AND DATE(si.billed_at) <= $2 ${curBranch}
    `,
    curParams
  );

  // 2. Previous period comparison (real DB rows only!)
  const prevParams = [range.prevFromDate, range.prevToDate];
  const prevBranch = branchCond('si', prevParams);
  const prevSalesRes = await query(
    `
    SELECT
      COUNT(*) FILTER (WHERE si.status = 'COMPLETED')::int AS invoice_count,
      COALESCE(SUM(CASE WHEN si.status = 'COMPLETED' THEN si.grand_total ELSE 0 END), 0) AS total_sales
    FROM sales_invoices si
    WHERE DATE(si.billed_at) >= $1 AND DATE(si.billed_at) <= $2 ${prevBranch}
    `,
    prevParams
  );

  // 3. Payment mode breakdown (adjusted for cash change returned)
  const payParams = [range.fromDate, range.toDate];
  const payBranch = branchCond('si', payParams);
  const payRes = await query(
    `
    SELECT sp.payment_method_code,
           COALESCE(SUM(sp.amount), 0) AS amount,
           COUNT(DISTINCT si.id)::int AS tx_count
    FROM sales_payments sp
    JOIN sales_invoices si ON si.id = sp.invoice_id
    WHERE si.status = 'COMPLETED' AND sp.status = 'COMPLETED'
      AND DATE(si.billed_at) >= $1 AND DATE(si.billed_at) <= $2 ${payBranch}
    GROUP BY sp.payment_method_code
    ORDER BY amount DESC
    `,
    payParams
  );

  const totalChange = Number(curSalesRes.rows[0].total_change || 0);
  const payBuckets = { CASH: 0, UPI: 0, CARD: 0, BANK_TRANSFER: 0, CREDIT: 0, OTHER: 0 };
  for (const r of payRes.rows) {
    const code = String(r.payment_method_code || '').toUpperCase();
    let amt = roundMoney(r.amount);
    if (code === 'CASH') amt = roundMoney(Math.max(0, amt - totalChange));
    if (Object.prototype.hasOwnProperty.call(payBuckets, code)) payBuckets[code] = roundMoney(payBuckets[code] + amt);
    else payBuckets.OTHER = roundMoney(payBuckets.OTHER + amt);
  }
  const paymentTotal = roundMoney(Object.values(payBuckets).reduce((a, b) => a + b, 0));
  const paymentDistribution = Object.entries(payBuckets)
    .filter(([, amt]) => amt > 0)
    .map(([mode, amount]) => ({
      mode,
      amount,
      percent: paymentTotal > 0 ? Math.round((amount / paymentTotal) * 1000) / 10 : 0,
    }));

  // 4. Time series (hourly for single day, daily otherwise) + per-mode mini series
  const serParams = [range.fromDate, range.toDate];
  const serBranch = branchCond('si', serParams);
  const bucketExpr = range.isHourly
    ? "TO_CHAR(DATE_TRUNC('hour', si.billed_at), 'HH24:00')"
    : "TO_CHAR(DATE(si.billed_at), 'YYYY-MM-DD')";
  const serRes = await query(
    `
    SELECT
      ${bucketExpr} AS bucket,
      COUNT(*) FILTER (WHERE si.status = 'COMPLETED')::int AS invoice_count,
      COALESCE(SUM(CASE WHEN si.status = 'COMPLETED' THEN si.grand_total ELSE 0 END), 0) AS sales,
      COALESCE(SUM(CASE WHEN si.status = 'COMPLETED' THEN GREATEST(0, si.grand_total - si.paid_amount) ELSE 0 END), 0) AS credit_sales
    FROM sales_invoices si
    WHERE DATE(si.billed_at) >= $1 AND DATE(si.billed_at) <= $2 ${serBranch}
    GROUP BY 1
    ORDER BY 1 ASC
    `,
    serParams
  );

  // Also grab per-bucket CASH and UPI for real sparklines
  const pmSerParams = [range.fromDate, range.toDate];
  const pmSerBranch = branchCond('si', pmSerParams);
  const pmSerRes = await query(
    `
    SELECT ${bucketExpr} AS bucket,
           sp.payment_method_code,
           COALESCE(SUM(sp.amount), 0) AS amt
    FROM sales_payments sp
    JOIN sales_invoices si ON si.id = sp.invoice_id
    WHERE si.status = 'COMPLETED' AND sp.status = 'COMPLETED'
      AND DATE(si.billed_at) >= $1 AND DATE(si.billed_at) <= $2 ${pmSerBranch}
    GROUP BY 1, 2
    `,
    pmSerParams
  );
  const pmByBucket = new Map();
  for (const r of pmSerRes.rows) {
    const cur = pmByBucket.get(r.bucket) || { cash: 0, upi: 0 };
    const code = String(r.payment_method_code || '').toUpperCase();
    if (code === 'CASH') cur.cash += Number(r.amt);
    if (code === 'UPI') cur.upi += Number(r.amt);
    pmByBucket.set(r.bucket, cur);
  }

  const salesSeries = serRes.rows.map((r) => {
    const pm = pmByBucket.get(r.bucket) || { cash: 0, upi: 0 };
    return {
      bucket: r.bucket,
      label: range.isHourly ? r.bucket : r.bucket.slice(5),
      sales: roundMoney(r.sales),
      invoiceCount: r.invoice_count,
      cash: roundMoney(pm.cash),
      upi: roundMoney(pm.upi),
      credit: roundMoney(r.credit_sales),
    };
  });

  // 5. Branch Performance
  const brParams = [range.fromDate, range.toDate];
  const brFilter = branchId ? ` AND b.id = $${brParams.push(branchId)}` : '';
  const brRes = await query(
    `
    SELECT
      b.id, b.branch_name, b.invoice_prefix,
      COUNT(si.id) FILTER (WHERE si.status = 'COMPLETED')::int AS invoice_count,
      COALESCE(SUM(CASE WHEN si.status = 'COMPLETED' THEN si.grand_total ELSE 0 END), 0) AS sales,
      COALESCE(SUM(CASE WHEN si.status = 'COMPLETED' THEN si.paid_amount ELSE 0 END), 0) AS collections,
      COALESCE(SUM(CASE WHEN si.status = 'COMPLETED' THEN GREATEST(0, si.grand_total - si.paid_amount) ELSE 0 END), 0) AS outstanding
    FROM branches b
    LEFT JOIN sales_invoices si
      ON si.branch_id = b.id AND DATE(si.billed_at) >= $1 AND DATE(si.billed_at) <= $2
    WHERE b.branch_type = 'SALES' ${brFilter}
    GROUP BY b.id, b.branch_name, b.invoice_prefix
    ORDER BY sales DESC, b.branch_name ASC
    `,
    brParams
  );

  // 6. Global Outstanding AR, Inventory Valuation, Purchases, Catering & Alerts
  const arParams = [];
  const arBranch = branchCond('si', arParams);
  const arRes = await query(
    `SELECT COALESCE(SUM(GREATEST(0, si.grand_total - si.paid_amount)), 0) AS ar_total
     FROM sales_invoices si WHERE si.status = 'COMPLETED' ${arBranch}`,
    arParams
  );

  const invParams = [];
  const invBranch = branchCond('ib', invParams);
  const invValRes = await query(
    `SELECT
       COALESCE(SUM(ib.quantity_on_hand * ib.unit_cost), 0) AS stock_value,
       COUNT(*) FILTER (WHERE ib.best_before_date IS NOT NULL AND ib.best_before_date < CURRENT_DATE AND ib.quantity_on_hand > 0)::int AS expired_batches,
       COUNT(*) FILTER (WHERE ib.best_before_date IS NOT NULL AND ib.best_before_date >= CURRENT_DATE AND ib.best_before_date <= CURRENT_DATE + 7 AND ib.quantity_on_hand > 0)::int AS expiring_7d
     FROM inventory_batches ib WHERE ib.is_active = TRUE ${invBranch}`,
    invParams
  );

  const lowStockParams = [];
  const lowBranch = branchCond('bi', lowStockParams);
  const lowStockRes = await query(
    `SELECT COUNT(*)::int AS cnt
     FROM branch_inventory bi
     JOIN products p ON p.id = bi.product_id
     WHERE p.is_active = TRUE AND COALESCE(bi.reorder_level, p.reorder_level, 0) > 0
       AND bi.quantity_on_hand <= COALESCE(bi.reorder_level, p.reorder_level, 0) ${lowBranch}`,
    lowStockParams
  );

  const trfRes = await query("SELECT COUNT(*)::int AS cnt FROM stock_transfers WHERE status IN ('DISPATCHED','IN_TRANSIT','PARTIALLY_RECEIVED')");
  const prodRes = await query("SELECT COUNT(*)::int AS cnt FROM production_orders WHERE status IN ('PENDING_APPROVAL','DRAFT')");
  const catRes = await query("SELECT COUNT(*)::int AS active_cnt, COALESCE(SUM(paid_amount),0) AS advance_total FROM catering_bookings WHERE status NOT IN ('CANCELLED','COMPLETED')");

  const purParams = [range.fromDate, range.toDate];
  const purBranch = branchCond('pi', purParams);
  const purRes = await query(
    `SELECT COALESCE(SUM(total_amount), 0) AS total_purchases
     FROM purchase_invoices pi
     WHERE pi.status <> 'CANCELLED' AND pi.invoice_date >= $1 AND pi.invoice_date <= $2 ${purBranch}`,
    purParams
  );

  // 7. Recent Transactions (with primary payment mode)
  const recParams = [];
  const recBranch = branchCond('si', recParams);
  const recRes = await query(
    `
    SELECT si.id, si.invoice_number, si.source_type, si.billed_at, si.grand_total, si.paid_amount,
           si.payment_status, si.status,
           b.branch_name,
           COALESCE(c.full_name, 'Walk-in Customer') AS customer_name,
           COALESCE(
             (SELECT STRING_AGG(DISTINCT sp.payment_method_code, ', ') FROM sales_payments sp WHERE sp.invoice_id = si.id AND sp.status = 'COMPLETED'),
             CASE WHEN si.source_type = 'CATERING' THEN 'CATERING' ELSE 'CREDIT' END
           ) AS payment_modes
    FROM sales_invoices si
    JOIN branches b ON b.id = si.branch_id
    LEFT JOIN customers c ON c.id = si.customer_id
    WHERE 1=1 ${recBranch}
    ORDER BY si.billed_at DESC, si.id DESC
    LIMIT 8
    `,
    recParams
  );

  const cur = curSalesRes.rows[0];
  const prev = prevSalesRes.rows[0];
  const totalSales = roundMoney(cur.total_sales);
  const prevSales = roundMoney(prev.total_sales);

  return {
    financialYear: getIndianFinancialYear(),
    period: { ...range, branchId },
    kpis: {
      totalSales,
      salesDeltaPct: pctDelta(totalSales, prevSales),
      invoiceCount: cur.invoice_count,
      invoiceDeltaPct: pctDelta(cur.invoice_count, prev.invoice_count),
      totalGst: roundMoney(cur.total_gst),
      cashCollection: payBuckets.CASH,
      upiCollection: payBuckets.UPI,
      cardCollection: payBuckets.CARD,
      bankCollection: payBuckets.BANK_TRANSFER,
      creditSales: payBuckets.CREDIT,
      outstandingReceivables: roundMoney(arRes.rows[0].ar_total),
      totalPurchases: roundMoney(purRes.rows[0].total_purchases),
      inventoryValue: roundMoney(invValRes.rows[0].stock_value),
      activeCateringOrders: catRes.rows[0].active_cnt,
      cateringAdvances: roundMoney(catRes.rows[0].advance_total),
    },
    salesSeries,
    paymentDistribution,
    paymentTotal,
    branchPerformance: brRes.rows.map((b) => ({
      id: b.id,
      branchName: b.branch_name,
      prefix: b.invoice_prefix,
      invoiceCount: b.invoice_count,
      sales: roundMoney(b.sales),
      collections: roundMoney(b.collections),
      outstanding: roundMoney(b.outstanding),
    })),
    recentTransactions: recRes.rows.map((r) => ({
      id: r.id,
      invoiceNumber: r.invoice_number,
      sourceType: r.source_type,
      billedAt: r.billed_at,
      branchName: r.branch_name,
      customerName: r.customer_name,
      paymentModes: r.payment_modes,
      amount: roundMoney(r.grand_total),
      paymentStatus: r.payment_status,
      status: r.status,
    })),
    alerts: {
      lowStockCount: lowStockRes.rows[0].cnt,
      expiredBatches: invValRes.rows[0].expired_batches,
      expiring7d: invValRes.rows[0].expiring_7d,
      inTransitTransfers: trfRes.rows[0].cnt,
      pendingProduction: prodRes.rows[0].cnt,
    },
  };
}

module.exports = { getDashboardAnalytics };
