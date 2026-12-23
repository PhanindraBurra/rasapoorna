const { query } = require('../../config/db');
const { roundMoney, toPaise } = require('../../utils/money');
const { parsePositiveInt } = require('../../utils/validators');
const { isValidGstin } = require('../../utils/gst');
const { canAccessAllBranches } = require('../inventory/stockEngine');

/**
 * Resolves effective date range from explicit from/to, financial_year (e.g. "2026-27"),
 * quarter ("Q1".."Q4"), or month ("2026-12").
 */
function resolveDateRange(filters = {}) {
  let fromDate = filters.from_date || null;
  let toDate = filters.to_date || null;

  if (!fromDate && !toDate && filters.month && /^\d{4}-\d{2}$/.test(filters.month)) {
    const [y, m] = filters.month.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    fromDate = `${y}-${String(m).padStart(2, '0')}-01`;
    toDate = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  } else if (!fromDate && !toDate && filters.financial_year && /^\d{4}-\d{2}$/.test(filters.financial_year)) {
    const startYear = Number(filters.financial_year.slice(0, 4));
    const q = String(filters.quarter || '').toUpperCase();
    if (q === 'Q1') { fromDate = `${startYear}-04-01`; toDate = `${startYear}-06-30`; }
    else if (q === 'Q2') { fromDate = `${startYear}-07-01`; toDate = `${startYear}-09-30`; }
    else if (q === 'Q3') { fromDate = `${startYear}-10-01`; toDate = `${startYear}-12-31`; }
    else if (q === 'Q4') { fromDate = `${startYear + 1}-01-01`; toDate = `${startYear + 1}-03-31`; }
    else { fromDate = `${startYear}-04-01`; toDate = `${startYear + 1}-03-31`; }
  }

  return { fromDate, toDate };
}

function resolveBranchScope(user, reqBranchId) {
  if (!canAccessAllBranches(user)) {
    return user.branchId || null;
  }
  return parsePositiveInt(reqBranchId) || null;
}

function buildSalesWhere(filters, user, alias = 'si') {
  const { fromDate, toDate } = resolveDateRange(filters);
  const branchId = resolveBranchScope(user, filters.branch_id);
  const conds = [`${alias}.status = 'COMPLETED'`];
  const params = [];

  if (branchId) { params.push(branchId); conds.push(`${alias}.branch_id = $${params.length}`); }
  if (fromDate) { params.push(fromDate); conds.push(`DATE(${alias}.billed_at) >= $${params.length}`); }
  if (toDate) { params.push(toDate); conds.push(`DATE(${alias}.billed_at) <= $${params.length}`); }
  if (filters.source_type) {
    params.push(String(filters.source_type).toUpperCase());
    conds.push(`${alias}.source_type = $${params.length}`);
  }
  return { where: `WHERE ${conds.join(' AND ')}`, params, fromDate, toDate, branchId };
}

// ==================== 1. GST Overview Dashboard ====================
async function getGstDashboard(user, filters = {}) {
  const { where, params, fromDate, toDate, branchId } = buildSalesWhere(filters, user, 'si');

  const summaryRes = await query(
    `
    SELECT
      COUNT(*)::int AS invoice_count,
      COALESCE(SUM(CASE WHEN si.tax_amount > 0 THEN si.taxable_amount ELSE 0 END), 0) AS taxable_sales,
      COALESCE(SUM(CASE WHEN si.tax_amount = 0 THEN si.taxable_amount ELSE 0 END), 0) AS exempt_nil_sales,
      COALESCE(SUM(si.cgst_amount), 0) AS cgst_collected,
      COALESCE(SUM(si.sgst_amount), 0) AS sgst_collected,
      COALESCE(SUM(si.igst_amount), 0) AS igst_collected,
      COALESCE(SUM(si.tax_amount), 0) AS total_gst_output,
      COALESCE(SUM(si.grand_total), 0) AS gross_invoice_value
    FROM sales_invoices si
    ${where}
    `,
    params
  );

  // Credit Notes (Sales Returns)
  const retConds = ["sr.status = 'COMPLETED'"];
  const retParams = [];
  if (branchId) { retParams.push(branchId); retConds.push(`sr.branch_id = $${retParams.length}`); }
  if (fromDate) { retParams.push(fromDate); retConds.push(`DATE(sr.returned_at) >= $${retParams.length}`); }
  if (toDate) { retParams.push(toDate); retConds.push(`DATE(sr.returned_at) <= $${retParams.length}`); }
  const retRes = await query(
    `
    SELECT
      COUNT(*)::int AS return_count,
      COALESCE(SUM(sr.subtotal), 0) AS return_taxable,
      COALESCE(SUM(sr.cgst_amount), 0) AS return_cgst,
      COALESCE(SUM(sr.sgst_amount), 0) AS return_sgst,
      COALESCE(SUM(sr.igst_amount), 0) AS return_igst,
      COALESCE(SUM(sr.tax_amount), 0) AS return_tax
    FROM sales_returns sr
    WHERE ${retConds.join(' AND ')}
    `,
    retParams
  );

  // Branch-wise GST breakdown
  const brRes = await query(
    `
    SELECT b.branch_name, b.invoice_prefix,
           COUNT(*)::int AS invoice_count,
           COALESCE(SUM(si.taxable_amount), 0) AS taxable_sales,
           COALESCE(SUM(si.cgst_amount), 0) AS cgst,
           COALESCE(SUM(si.sgst_amount), 0) AS sgst,
           COALESCE(SUM(si.igst_amount), 0) AS igst,
           COALESCE(SUM(si.tax_amount), 0) AS total_gst
    FROM sales_invoices si
    JOIN branches b ON b.id = si.branch_id
    ${where}
    GROUP BY b.id, b.branch_name, b.invoice_prefix
    ORDER BY b.branch_name ASC
    `,
    params
  );

  // Monthly GST Trend
  const monthRes = await query(
    `
    SELECT TO_CHAR(DATE_TRUNC('month', si.billed_at), 'YYYY-MM') AS month_key,
           COUNT(*)::int AS invoice_count,
           COALESCE(SUM(si.taxable_amount), 0) AS taxable_sales,
           COALESCE(SUM(si.cgst_amount), 0) AS cgst,
           COALESCE(SUM(si.sgst_amount), 0) AS sgst,
           COALESCE(SUM(si.igst_amount), 0) AS igst,
           COALESCE(SUM(si.tax_amount), 0) AS total_gst
    FROM sales_invoices si
    ${where}
    GROUP BY month_key
    ORDER BY month_key ASC
    `,
    params
  );

  const s = summaryRes.rows[0];
  const r = retRes.rows[0];
  const netCgst = roundMoney(Number(s.cgst_collected) - Number(r.return_cgst));
  const netSgst = roundMoney(Number(s.sgst_collected) - Number(r.return_sgst));
  const netIgst = roundMoney(Number(s.igst_collected) - Number(r.return_igst));
  const netGst = roundMoney(Number(s.total_gst_output) - Number(r.return_tax));

  return {
    period: { fromDate, toDate, branchId },
    disclaimer: 'Internal working summary generated from recorded transactions. Verify with your CA before filing on the GST portal.',
    summary: {
      invoiceCount: s.invoice_count,
      taxableSales: roundMoney(s.taxable_sales),
      exemptNilSales: roundMoney(s.exempt_nil_sales),
      cgstCollected: roundMoney(s.cgst_collected),
      sgstCollected: roundMoney(s.sgst_collected),
      igstCollected: roundMoney(s.igst_collected),
      totalGstOutput: roundMoney(s.total_gst_output),
      grossInvoiceValue: roundMoney(s.gross_invoice_value),
      creditNotesCount: r.return_count,
      creditNotesTaxable: roundMoney(r.return_taxable),
      creditNotesGst: roundMoney(r.return_tax),
      netCgst,
      netSgst,
      netIgst,
      netGstLiability: netGst,
    },
    branchWise: brRes.rows.map((x) => ({
      branchName: x.branch_name,
      prefix: x.invoice_prefix,
      invoiceCount: x.invoice_count,
      taxableSales: roundMoney(x.taxable_sales),
      cgst: roundMoney(x.cgst),
      sgst: roundMoney(x.sgst),
      igst: roundMoney(x.igst),
      totalGst: roundMoney(x.total_gst),
    })),
    monthlyTrend: monthRes.rows.map((m) => ({
      month: m.month_key,
      invoiceCount: m.invoice_count,
      taxableSales: roundMoney(m.taxable_sales),
      cgst: roundMoney(m.cgst),
      sgst: roundMoney(m.sgst),
      igst: roundMoney(m.igst),
      totalGst: roundMoney(m.total_gst),
    })),
  };
}

// ==================== 2. GSTR-1 Report (Working Draft) ====================
async function getGstr1(user, filters = {}) {
  const { where, params, fromDate, toDate, branchId } = buildSalesWhere(filters, user, 'si');

  const invRes = await query(
    `
    SELECT si.*, b.branch_name, b.invoice_prefix,
           c.full_name AS customer_name, c.gstin AS customer_gstin, c.is_walk_in
    FROM sales_invoices si
    JOIN branches b ON b.id = si.branch_id
    LEFT JOIN customers c ON c.id = si.customer_id
    ${where}
    ORDER BY si.billed_at ASC, si.id ASC
    `,
    params
  );

  const b2b = [];
  const b2cl = []; // Inter-state B2C > ₹2,50,000
  const b2csMap = new Map();
  const nilExempt = [];
  const warnings = [];
  const seenInvNums = new Set();

  for (const inv of invRes.rows) {
    if (seenInvNums.has(inv.invoice_number)) {
      warnings.push({ type: 'DUPLICATE_INVOICE', invoiceNumber: inv.invoice_number, message: `Duplicate invoice number detected: ${inv.invoice_number}` });
    }
    seenInvNums.add(inv.invoice_number);

    const cgst = roundMoney(inv.cgst_amount);
    const sgst = roundMoney(inv.sgst_amount);
    const igst = roundMoney(inv.igst_amount);
    const taxTotal = roundMoney(inv.tax_amount);
    if (Math.abs(toPaise(cgst + sgst + igst) - toPaise(taxTotal)) > 1) {
      warnings.push({ type: 'TAX_MISMATCH', invoiceNumber: inv.invoice_number, message: `Tax split (${(cgst + sgst + igst).toFixed(2)}) != total tax (${taxTotal.toFixed(2)})` });
    }

    const row = {
      id: inv.id,
      invoiceNumber: inv.invoice_number,
      invoiceDate: inv.billed_at,
      branchName: inv.branch_name,
      sourceType: inv.source_type,
      customerName: inv.customer_name || 'Walk-in Customer',
      customerGstin: inv.customer_gstin || null,
      supplyType: inv.supply_type || 'INTRA_STATE',
      placeOfSupply: inv.place_of_supply || 'Andhra Pradesh',
      placeOfSupplyCode: inv.place_of_supply_code || '37',
      taxableValue: roundMoney(inv.taxable_amount),
      cgst,
      sgst,
      igst,
      totalTax: taxTotal,
      invoiceValue: roundMoney(inv.grand_total),
    };

    const hasGstin = Boolean(inv.customer_gstin && String(inv.customer_gstin).trim());
    if (hasGstin && !isValidGstin(inv.customer_gstin)) {
      warnings.push({ type: 'INVALID_GSTIN', invoiceNumber: inv.invoice_number, message: `Invalid GSTIN format "${inv.customer_gstin}" on ${inv.invoice_number}` });
    }

    if (taxTotal === 0) {
      nilExempt.push(row);
    } else if (hasGstin && isValidGstin(inv.customer_gstin)) {
      b2b.push(row);
    } else if (row.supplyType === 'INTER_STATE' && row.invoiceValue > 250000) {
      b2cl.push(row);
    } else {
      const rate = row.taxableValue > 0 ? Math.round((taxTotal / row.taxableValue) * 100 * 100) / 100 : 0;
      const key = `${row.supplyType}|${row.placeOfSupplyCode}|${rate}`;
      const cur = b2csMap.get(key) || {
        supplyType: row.supplyType,
        placeOfSupply: row.placeOfSupply,
        placeOfSupplyCode: row.placeOfSupplyCode,
        approxRate: rate,
        invoiceCount: 0,
        taxableValue: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        totalTax: 0,
        invoiceValue: 0,
      };
      cur.invoiceCount += 1;
      cur.taxableValue = roundMoney(cur.taxableValue + row.taxableValue);
      cur.cgst = roundMoney(cur.cgst + cgst);
      cur.sgst = roundMoney(cur.sgst + sgst);
      cur.igst = roundMoney(cur.igst + igst);
      cur.totalTax = roundMoney(cur.totalTax + taxTotal);
      cur.invoiceValue = roundMoney(cur.invoiceValue + row.invoiceValue);
      b2csMap.set(key, cur);
    }
  }

  // Credit Notes (Sales Returns)
  const retConds = ["sr.status = 'COMPLETED'"];
  const retParams = [];
  if (branchId) { retParams.push(branchId); retConds.push(`sr.branch_id = $${retParams.length}`); }
  if (fromDate) { retParams.push(fromDate); retConds.push(`DATE(sr.returned_at) >= $${retParams.length}`); }
  if (toDate) { retParams.push(toDate); retConds.push(`DATE(sr.returned_at) <= $${retParams.length}`); }

  const cdnrRes = await query(
    `
    SELECT sr.*, si.invoice_number AS original_invoice_number, b.branch_name,
           c.full_name AS customer_name, c.gstin AS customer_gstin
    FROM sales_returns sr
    JOIN sales_invoices si ON si.id = sr.original_invoice_id
    JOIN branches b ON b.id = sr.branch_id
    LEFT JOIN customers c ON c.id = si.customer_id
    WHERE ${retConds.join(' AND ')}
    ORDER BY sr.returned_at ASC
    `,
    retParams
  );

  const creditNotes = cdnrRes.rows.map((r) => ({
    returnNumber: r.return_number,
    originalInvoiceNumber: r.original_invoice_number,
    returnDate: r.returned_at,
    branchName: r.branch_name,
    customerName: r.customer_name || 'Walk-in Customer',
    customerGstin: r.customer_gstin || null,
    reason: r.reason,
    taxableValue: roundMoney(r.subtotal),
    cgst: roundMoney(r.cgst_amount),
    sgst: roundMoney(r.sgst_amount),
    igst: roundMoney(r.igst_amount),
    totalTax: roundMoney(r.tax_amount),
    creditValue: roundMoney(r.refund_amount),
  }));

  const hsnSummary = await getHsnSummary(user, filters);
  const docRegister = await getDocumentRegister(user, filters);
  const compRes = await query('SELECT legal_name, gstin, state_code FROM company_profile WHERE id = 1');

  return {
    disclaimer: 'Working GSTR-1 draft generated from recorded ERP transactions. NOT an officially filed GST return.',
    company: compRes.rows[0] || null,
    period: { fromDate, toDate, branchId },
    b2b,
    b2cl,
    b2cs: Array.from(b2csMap.values()),
    creditNotes,
    debitNotes: [],
    exports: [],
    nilExempt,
    hsnSummary: hsnSummary.rows,
    documentSummary: docRegister.rows,
    warnings,
    totals: {
      b2bCount: b2b.length,
      b2clCount: b2cl.length,
      b2csGroups: b2csMap.size,
      creditNoteCount: creditNotes.length,
      nilExemptCount: nilExempt.length,
      totalTaxable: roundMoney(invRes.rows.reduce((s, r) => s + Number(r.taxable_amount), 0)),
      totalCgst: roundMoney(invRes.rows.reduce((s, r) => s + Number(r.cgst_amount), 0)),
      totalSgst: roundMoney(invRes.rows.reduce((s, r) => s + Number(r.sgst_amount), 0)),
      totalIgst: roundMoney(invRes.rows.reduce((s, r) => s + Number(r.igst_amount), 0)),
      totalGst: roundMoney(invRes.rows.reduce((s, r) => s + Number(r.tax_amount), 0)),
      totalInvoiceValue: roundMoney(invRes.rows.reduce((s, r) => s + Number(r.grand_total), 0)),
    },
  };
}

// ==================== 3. GSTR-3B Report (Reconciled w/ Ledger & Real ITC) ====================
async function getGstr3b(user, filters = {}) {
  const { where, params, fromDate, toDate, branchId } = buildSalesWhere(filters, user, 'si');

  const outRes = await query(
    `
    SELECT
      COALESCE(SUM(CASE WHEN si.tax_amount > 0 THEN si.taxable_amount ELSE 0 END), 0) AS taxable_value,
      COALESCE(SUM(CASE WHEN si.tax_amount = 0 THEN si.taxable_amount ELSE 0 END), 0) AS nil_exempt_value,
      COALESCE(SUM(si.igst_amount), 0) AS igst,
      COALESCE(SUM(si.cgst_amount), 0) AS cgst,
      COALESCE(SUM(si.sgst_amount), 0) AS sgst
    FROM sales_invoices si
    ${where}
    `,
    params
  );

  // Subtract credit notes (sales returns)
  const retConds = ["sr.status = 'COMPLETED'"];
  const retParams = [];
  if (branchId) { retParams.push(branchId); retConds.push(`sr.branch_id = $${retParams.length}`); }
  if (fromDate) { retParams.push(fromDate); retConds.push(`DATE(sr.returned_at) >= $${retParams.length}`); }
  if (toDate) { retParams.push(toDate); retConds.push(`DATE(sr.returned_at) <= $${retParams.length}`); }
  const retRes = await query(
    `SELECT COALESCE(SUM(subtotal),0) AS taxable, COALESCE(SUM(igst_amount),0) AS igst,
            COALESCE(SUM(cgst_amount),0) AS cgst, COALESCE(SUM(sgst_amount),0) AS sgst
     FROM sales_returns sr WHERE ${retConds.join(' AND ')}`,
    retParams
  );

  // REAL Eligible ITC from posted purchase_invoice_items (NEVER manufactured from sales!)
  const purConds = ["pi.status = 'POSTED'"];
  const purParams = [];
  if (branchId) { purParams.push(branchId); purConds.push(`pi.branch_id = $${purParams.length}`); }
  if (fromDate) { purParams.push(fromDate); purConds.push(`pi.invoice_date >= $${purParams.length}`); }
  if (toDate) { purParams.push(toDate); purConds.push(`pi.invoice_date <= $${purParams.length}`); }

  const itcRes = await query(
    `
    SELECT
      COALESCE(SUM(CASE WHEN pii.itc_eligibility = 'ELIGIBLE' THEN pii.igst_amount ELSE 0 END), 0) AS eligible_igst,
      COALESCE(SUM(CASE WHEN pii.itc_eligibility = 'ELIGIBLE' THEN pii.cgst_amount ELSE 0 END), 0) AS eligible_cgst,
      COALESCE(SUM(CASE WHEN pii.itc_eligibility = 'ELIGIBLE' THEN pii.sgst_amount ELSE 0 END), 0) AS eligible_sgst,
      COALESCE(SUM(CASE WHEN pii.itc_eligibility = 'INELIGIBLE' THEN pii.igst_amount + pii.cgst_amount + pii.sgst_amount ELSE 0 END), 0) AS ineligible_total,
      COALESCE(SUM(CASE WHEN pii.itc_eligibility = 'PENDING_REVIEW' THEN pii.igst_amount + pii.cgst_amount + pii.sgst_amount ELSE 0 END), 0) AS pending_review_total
    FROM purchase_invoice_items pii
    JOIN purchase_invoices pi ON pi.id = pii.purchase_invoice_id
    WHERE ${purConds.join(' AND ')}
    `,
    purParams
  );

  // Reconciliation against posted Accounting Ledgers (2100/2101/2102/2103 vs 1301/1302/1303)
  const ledConds = ["je.status IN ('POSTED','REVERSED')"];
  const ledParams = [];
  if (branchId) { ledParams.push(branchId); ledConds.push(`jel.branch_id = $${ledParams.length}`); }
  if (fromDate) { ledParams.push(fromDate); ledConds.push(`je.entry_date >= $${ledParams.length}`); }
  if (toDate) { ledParams.push(toDate); ledConds.push(`je.entry_date <= $${ledParams.length}`); }
  const ledRes = await query(
    `
    SELECT coa.account_code,
           COALESCE(SUM(jel.debit_amount), 0) AS dr,
           COALESCE(SUM(jel.credit_amount), 0) AS cr
    FROM journal_entry_lines jel
    JOIN journal_entries je ON je.id = jel.journal_entry_id
    JOIN chart_of_accounts coa ON coa.id = jel.account_id
    WHERE ${ledConds.join(' AND ')}
      AND coa.account_code IN ('2100','2101','2102','2103','1301','1302','1303')
    GROUP BY coa.account_code
    `,
    ledParams
  );
  const ledMap = Object.fromEntries(ledRes.rows.map((r) => [r.account_code, { dr: Number(r.dr), cr: Number(r.cr) }]));
  const outLedgerNet = (code) => roundMoney((ledMap[code]?.cr || 0) - (ledMap[code]?.dr || 0));
  const inLedgerNet = (code) => roundMoney((ledMap[code]?.dr || 0) - (ledMap[code]?.cr || 0));

  const out = outRes.rows[0];
  const ret = retRes.rows[0];
  const itc = itcRes.rows[0];

  const outward = {
    taxableValue: roundMoney(Number(out.taxable_value) - Number(ret.taxable)),
    zeroRatedValue: 0,
    nilExemptValue: roundMoney(out.nil_exempt_value),
    nonGstValue: 0,
    igst: roundMoney(Number(out.igst) - Number(ret.igst)),
    cgst: roundMoney(Number(out.cgst) - Number(ret.cgst)),
    sgst: roundMoney(Number(out.sgst) - Number(ret.sgst)),
    cess: 0,
  };
  const eligibleItc = {
    igst: roundMoney(itc.eligible_igst),
    cgst: roundMoney(itc.eligible_cgst),
    sgst: roundMoney(itc.eligible_sgst),
    cess: 0,
    ineligibleTotal: roundMoney(itc.ineligible_total),
    pendingReviewTotal: roundMoney(itc.pending_review_total),
  };
  const netPayable = {
    igst: roundMoney(Math.max(0, outward.igst - eligibleItc.igst)),
    cgst: roundMoney(Math.max(0, outward.cgst - eligibleItc.cgst)),
    sgst: roundMoney(Math.max(0, outward.sgst - eligibleItc.sgst)),
    cess: 0,
    totalCashPayable: roundMoney(
      Math.max(0, outward.igst - eligibleItc.igst) +
      Math.max(0, outward.cgst - eligibleItc.cgst) +
      Math.max(0, outward.sgst - eligibleItc.sgst)
    ),
  };

  const ledgerOutputTotal = roundMoney(outLedgerNet('2100') + outLedgerNet('2101') + outLedgerNet('2102') + outLedgerNet('2103'));
  const salesOutputTotal = roundMoney(outward.igst + outward.cgst + outward.sgst);
  const ledgerItcTotal = roundMoney(inLedgerNet('1301') + inLedgerNet('1302') + inLedgerNet('1303'));
  const purchaseItcTotal = roundMoney(eligibleItc.igst + eligibleItc.cgst + eligibleItc.sgst);

  return {
    disclaimer: 'Working GSTR-3B summary derived from recorded sales and posted purchase ITC. NOT an officially filed GST return.',
    period: { fromDate, toDate, branchId },
    outwardSupplies: outward,
    eligibleItc,
    netTaxLiability: netPayable,
    ledgerReconciliation: {
      salesOutputTotal,
      ledgerOutputTotal,
      outputDiff: roundMoney(salesOutputTotal - ledgerOutputTotal),
      outputReconciled: Math.abs(toPaise(salesOutputTotal - ledgerOutputTotal)) <= 1,
      purchaseItcTotal,
      ledgerItcTotal,
      itcDiff: roundMoney(purchaseItcTotal - ledgerItcTotal),
      itcReconciled: Math.abs(toPaise(purchaseItcTotal - ledgerItcTotal)) <= 1,
      breakdown: {
        outLegacy2100: outLedgerNet('2100'),
        outCgst2101: outLedgerNet('2101'),
        outSgst2102: outLedgerNet('2102'),
        outIgst2103: outLedgerNet('2103'),
        inCgst1301: inLedgerNet('1301'),
        inSgst1302: inLedgerNet('1302'),
        inIgst1303: inLedgerNet('1303'),
      },
    },
  };
}

// ==================== 4. HSN / SAC Summary ====================
async function getHsnSummary(user, filters = {}) {
  const { where, params, fromDate, toDate, branchId } = buildSalesWhere(filters, user, 'si');
  const res = await query(
    `
    SELECT
      COALESCE(NULLIF(sii.hsn_sac_code, ''), p.hsn_sac_code, 'UNMAPPED') AS hsn_sac_code,
      CASE WHEN si.source_type = 'CATERING' OR COALESCE(sii.hsn_sac_code, p.hsn_sac_code, '') LIKE '99%' THEN 'SERVICE' ELSE 'GOODS' END AS supply_kind,
      sii.unit,
      sii.tax_percent AS gst_rate,
      SUM(sii.quantity) AS total_qty,
      SUM(sii.taxable_amount) AS taxable_value,
      SUM(sii.igst_amount) AS igst,
      SUM(sii.cgst_amount) AS cgst,
      SUM(sii.sgst_amount) AS sgst,
      SUM(sii.line_total) AS total_value
    FROM sales_invoice_items sii
    JOIN sales_invoices si ON si.id = sii.invoice_id
    LEFT JOIN products p ON p.id = sii.product_id
    ${where}
    GROUP BY 1, 2, sii.unit, sii.tax_percent
    ORDER BY 1 ASC, sii.tax_percent ASC
    `,
    params
  );

  return {
    period: { fromDate, toDate, branchId },
    rows: res.rows.map((r) => ({
      hsnSacCode: r.hsn_sac_code,
      supplyKind: r.supply_kind,
      unit: r.unit,
      gstRate: Number(r.gst_rate),
      totalQty: Math.round(Number(r.total_qty) * 1000) / 1000,
      taxableValue: roundMoney(r.taxable_value),
      igst: roundMoney(r.igst),
      cgst: roundMoney(r.cgst),
      sgst: roundMoney(r.sgst),
      cess: 0,
      totalValue: roundMoney(r.total_value),
    })),
  };
}

// ==================== 5. Documents Issued Per Branch Series ====================
async function getDocumentRegister(user, filters = {}) {
  const { fromDate, toDate } = resolveDateRange(filters);
  const branchId = resolveBranchScope(user, filters.branch_id);

  const conds = [];
  const params = [];
  if (branchId) { params.push(branchId); conds.push(`si.branch_id = $${params.length}`); }
  if (fromDate) { params.push(fromDate); conds.push(`DATE(si.billed_at) >= $${params.length}`); }
  if (toDate) { params.push(toDate); conds.push(`DATE(si.billed_at) <= $${params.length}`); }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

  const res = await query(
    `
    SELECT
      b.branch_name,
      COALESCE(si.series_prefix, b.invoice_prefix, 'LEGACY') AS series_prefix,
      COALESCE(si.financial_year, 'LEGACY') AS financial_year,
      si.source_type AS doc_type,
      MIN(si.invoice_number) AS first_number,
      MAX(si.invoice_number) AS last_number,
      COUNT(*)::int AS total_issued,
      COUNT(*) FILTER (WHERE si.status = 'CANCELLED')::int AS cancelled_count,
      ARRAY_AGG(si.invoice_number ORDER BY si.invoice_number) AS numbers
    FROM sales_invoices si
    JOIN branches b ON b.id = si.branch_id
    ${where}
    GROUP BY 1, 2, 3, 4
    ORDER BY 1 ASC, 3 DESC, 2 ASC
    `,
    params
  );

  // Detect numeric gaps inside sequential series (e.g. TR/26-27/0001..0004 missing 0003)
  const rows = res.rows.map((r) => {
    const seqs = [];
    for (const num of r.numbers || []) {
      const m = String(num).match(/(\d+)$/);
      if (m) seqs.push(Number(m[1]));
    }
    seqs.sort((a, b) => a - b);
    let gaps = 0;
    for (let i = 1; i < seqs.length; i++) {
      if (seqs[i] - seqs[i - 1] > 1) gaps += seqs[i] - seqs[i - 1] - 1;
    }
    return {
      branchName: r.branch_name,
      seriesPrefix: r.series_prefix,
      financialYear: r.financial_year,
      docType: r.doc_type,
      firstNumber: r.first_number,
      lastNumber: r.last_number,
      totalIssued: r.total_issued,
      cancelledCount: r.cancelled_count,
      gapCount: gaps,
      netActive: r.total_issued - r.cancelled_count,
    };
  });

  // Also include Delivery Challans from stock_transfers
  const dcConds = ['st.delivery_challan_number IS NOT NULL'];
  const dcParams = [];
  if (branchId) { dcParams.push(branchId); dcConds.push(`st.source_branch_id = $${dcParams.length}`); }
  if (fromDate) { dcParams.push(fromDate); dcConds.push(`st.dispatch_date >= $${dcParams.length}`); }
  if (toDate) { dcParams.push(toDate); dcConds.push(`st.dispatch_date <= $${dcParams.length}`); }
  const dcRes = await query(
    `
    SELECT b.branch_name, 'CK-DC' AS series_prefix, 'TRANSFER' AS doc_type,
           MIN(st.delivery_challan_number) AS first_number,
           MAX(st.delivery_challan_number) AS last_number,
           COUNT(*)::int AS total_issued,
           COUNT(*) FILTER (WHERE st.status = 'CANCELLED')::int AS cancelled_count
    FROM stock_transfers st
    JOIN branches b ON b.id = st.source_branch_id
    WHERE ${dcConds.join(' AND ')}
    GROUP BY b.branch_name
    `,
    dcParams
  );
  for (const dc of dcRes.rows) {
    rows.push({
      branchName: dc.branch_name,
      seriesPrefix: dc.series_prefix,
      financialYear: 'CURRENT',
      docType: 'DELIVERY_CHALLAN',
      firstNumber: dc.first_number,
      lastNumber: dc.last_number,
      totalIssued: dc.total_issued,
      cancelledCount: dc.cancelled_count,
      gapCount: 0,
      netActive: dc.total_issued - dc.cancelled_count,
    });
  }

  return { period: { fromDate, toDate, branchId }, rows };
}

// ==================== 6. Branch × Brand / Item / Payment Mode Analytics ====================
async function getBranchBrandAnalytics(user, filters = {}) {
  const { where, params, fromDate, toDate, branchId } = buildSalesWhere(filters, user, 'si');
  const res = await query(
    `
    SELECT b.branch_name,
           COALESCE(br.brand_name, 'Unbranded') AS brand_name,
           SUM(sii.quantity) AS total_qty,
           SUM(sii.quantity * sii.unit_price) AS gross_sales,
           SUM(sii.discount_amount) AS discount_amount,
           SUM(sii.taxable_amount) AS taxable_sales,
           SUM(sii.tax_amount) AS gst_amount,
           SUM(sii.line_total) AS net_sales
    FROM sales_invoice_items sii
    JOIN sales_invoices si ON si.id = sii.invoice_id
    JOIN branches b ON b.id = si.branch_id
    LEFT JOIN products p ON p.id = sii.product_id
    LEFT JOIN brands br ON br.id = p.brand_id
    ${where}
    GROUP BY b.branch_name, br.brand_name
    ORDER BY b.branch_name ASC, net_sales DESC
    `,
    params
  );
  return {
    period: { fromDate, toDate, branchId },
    rows: res.rows.map((r) => ({
      branchName: r.branch_name,
      brandName: r.brand_name,
      totalQty: Math.round(Number(r.total_qty) * 1000) / 1000,
      grossSales: roundMoney(r.gross_sales),
      discountAmount: roundMoney(r.discount_amount),
      taxableSales: roundMoney(r.taxable_sales),
      gstAmount: roundMoney(r.gst_amount),
      netSales: roundMoney(r.net_sales),
    })),
  };
}

async function getBranchItemAnalytics(user, filters = {}) {
  const { where, params, fromDate, toDate, branchId } = buildSalesWhere(filters, user, 'si');
  const res = await query(
    `
    SELECT b.branch_name,
           sii.product_name,
           COALESCE(sii.product_code, p.product_code, '') AS sku,
           SUM(sii.quantity) AS total_qty,
           SUM(sii.quantity * sii.unit_price) AS gross_sales,
           SUM(sii.discount_amount) AS discount_amount,
           SUM(sii.taxable_amount) AS taxable_sales,
           SUM(sii.tax_amount) AS gst_amount,
           SUM(sii.line_total) AS net_sales
    FROM sales_invoice_items sii
    JOIN sales_invoices si ON si.id = sii.invoice_id
    JOIN branches b ON b.id = si.branch_id
    LEFT JOIN products p ON p.id = sii.product_id
    ${where}
    GROUP BY b.branch_name, sii.product_name, sku
    ORDER BY b.branch_name ASC, net_sales DESC
    LIMIT 300
    `,
    params
  );
  return {
    period: { fromDate, toDate, branchId },
    rows: res.rows.map((r) => ({
      branchName: r.branch_name,
      productName: r.product_name,
      sku: r.sku,
      totalQty: Math.round(Number(r.total_qty) * 1000) / 1000,
      grossSales: roundMoney(r.gross_sales),
      discountAmount: roundMoney(r.discount_amount),
      taxableSales: roundMoney(r.taxable_sales),
      gstAmount: roundMoney(r.gst_amount),
      netSales: roundMoney(r.net_sales),
    })),
  };
}

async function getBranchPaymentModeAnalytics(user, filters = {}) {
  const { where, params, fromDate, toDate, branchId } = buildSalesWhere(filters, user, 'si');
  const res = await query(
    `
    SELECT b.branch_name,
           sp.payment_method_code,
           COUNT(DISTINCT si.id)::int AS bill_count,
           SUM(sp.amount) AS gross_amount
    FROM sales_payments sp
    JOIN sales_invoices si ON si.id = sp.invoice_id
    JOIN branches b ON b.id = si.branch_id
    ${where} AND sp.status = 'COMPLETED'
    GROUP BY b.branch_name, sp.payment_method_code
    ORDER BY b.branch_name ASC, sp.payment_method_code ASC
    `,
    params
  );

  // Subtract cash change returned per branch so Cash matches actual drawer intake
  const chgRes = await query(
    `
    SELECT b.branch_name, COALESCE(SUM(si.change_amount), 0) AS total_change
    FROM sales_invoices si
    JOIN branches b ON b.id = si.branch_id
    ${where}
    GROUP BY b.branch_name
    `,
    params
  );
  const chgMap = Object.fromEntries(chgRes.rows.map((r) => [r.branch_name, Number(r.total_change)]));

  const byBranchMap = new Map();
  for (const r of res.rows) {
    const entry = byBranchMap.get(r.branch_name) || {
      branchName: r.branch_name, CASH: 0, UPI: 0, CARD: 0, BANK_TRANSFER: 0, CREDIT: 0, OTHER: 0, total: 0,
    };
    const code = String(r.payment_method_code).toUpperCase();
    let amt = roundMoney(r.gross_amount);
    if (code === 'CASH') amt = roundMoney(Math.max(0, amt - (chgMap[r.branch_name] || 0)));

    if (Object.prototype.hasOwnProperty.call(entry, code)) entry[code] = roundMoney(entry[code] + amt);
    else entry.OTHER = roundMoney(entry.OTHER + amt);
    entry.total = roundMoney(entry.total + amt);
    byBranchMap.set(r.branch_name, entry);
  }

  return {
    period: { fromDate, toDate, branchId },
    rows: Array.from(byBranchMap.values()),
  };
}

module.exports = {
  getGstDashboard,
  getGstr1,
  getGstr3b,
  getHsnSummary,
  getDocumentRegister,
  getBranchBrandAnalytics,
  getBranchItemAnalytics,
  getBranchPaymentModeAnalytics,
};
