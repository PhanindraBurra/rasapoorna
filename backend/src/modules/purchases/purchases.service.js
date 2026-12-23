const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/errors');
const { roundMoney, roundQty, toPaise, formatDateYMD } = require('../../utils/money');
const { nextSequenceNumber } = require('../../utils/sequences');
const { computeGstSplit } = require('../../utils/gst');
const { parsePositiveInt, normalizeString } = require('../../utils/validators');
const { logActivity } = require('../../utils/activityLogger');
const { postPurchaseJournal, reverseJournalBySource } = require('../../utils/accountingPoster');
const { ensureBatch, applyStockMovement } = require('../inventory/stockEngine');

const VALID_ITC = ['ELIGIBLE', 'INELIGIBLE', 'PARTIALLY_ELIGIBLE', 'PENDING_REVIEW'];

/**
 * Authoritatively computes every purchase line item & invoice header using
 * integer-paise safe GST splits. NEVER trusts frontend totals.
 */
async function computePurchaseTotals(client, { rawItems, supplyType, defaultItc, otherChargesInput }) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new AppError(400, 'Add at least one purchase item.');
  }
  const cleanSupply = String(supplyType || 'INTRA_STATE').toUpperCase() === 'INTER_STATE' ? 'INTER_STATE' : 'INTRA_STATE';
  const headerItc = VALID_ITC.includes(String(defaultItc || 'ELIGIBLE').toUpperCase())
    ? String(defaultItc || 'ELIGIBLE').toUpperCase()
    : 'ELIGIBLE';

  let subtotal = 0;
  let totalDiscount = 0;
  let totalTaxable = 0;
  let totalCgst = 0;
  let totalSgst = 0;
  let totalIgst = 0;
  const computedItems = [];

  for (const raw of rawItems) {
    const productId = parsePositiveInt(raw.product_id);
    const orderedQty = roundQty(raw.ordered_qty ?? raw.quantity);
    if (!productId || orderedQty <= 0) {
      throw new AppError(400, 'Each purchase item must have a valid product and quantity greater than zero.');
    }

    const pRes = await client.query('SELECT * FROM products WHERE id = $1', [productId]);
    if (pRes.rows.length === 0) throw new AppError(400, `Product ID ${productId} not found.`);
    const p = pRes.rows[0];

    const unitPrice = roundMoney(raw.unit_price !== undefined && raw.unit_price !== '' ? raw.unit_price : p.cost_price);
    if (unitPrice < 0) throw new AppError(400, 'Unit price cannot be negative.');

    const gross = roundMoney(unitPrice * orderedQty);
    const discountAmount = Math.min(gross, Math.max(0, roundMoney(raw.discount_amount || 0)));
    const taxableAmount = roundMoney(gross - discountAmount);
    const gstPercent = raw.gst_percent !== undefined && raw.gst_percent !== '' ? Number(raw.gst_percent) : Number(p.tax_percent || 0);
    if (!Number.isFinite(gstPercent) || gstPercent < 0 || gstPercent > 100) {
      throw new AppError(400, 'GST rate must be between 0 and 100.');
    }

    const split = computeGstSplit({ taxableAmount, taxPercent: gstPercent, supplyType: cleanSupply });
    const itemItc = VALID_ITC.includes(String(raw.itc_eligibility || headerItc).toUpperCase())
      ? String(raw.itc_eligibility || headerItc).toUpperCase()
      : headerItc;

    let eligibleItcAmount = 0;
    if (itemItc === 'ELIGIBLE') {
      eligibleItcAmount = split.taxAmount;
    } else if (itemItc === 'PARTIALLY_ELIGIBLE') {
      eligibleItcAmount = Math.min(split.taxAmount, Math.max(0, roundMoney(raw.eligible_itc_amount || 0)));
    }

    const lineTotal = roundMoney(taxableAmount + split.taxAmount);

    subtotal += gross;
    totalDiscount += discountAmount;
    totalTaxable += taxableAmount;
    totalCgst += split.cgstAmount;
    totalSgst += split.sgstAmount;
    totalIgst += split.igstAmount;

    computedItems.push({
      productId,
      productName: p.product_name,
      unit: normalizeString(raw.unit) || p.unit,
      packSize: normalizeString(raw.pack_size) || p.pack_size || null,
      mrp: raw.mrp !== undefined && raw.mrp !== '' && raw.mrp !== null ? roundMoney(raw.mrp) : p.mrp,
      batchNumber: normalizeString(raw.batch_number) || null,
      mfgDate: normalizeString(raw.mfg_date) || null,
      bestBeforeDate: normalizeString(raw.best_before_date) || null,
      orderedQty,
      unitPrice,
      discountAmount,
      taxableAmount,
      hsnSacCode: normalizeString(raw.hsn_sac_code) || p.hsn_sac_code || null,
      gstPercent: roundMoney(gstPercent),
      cgstPercent: split.cgstPercent,
      sgstPercent: split.sgstPercent,
      igstPercent: split.igstPercent,
      cgstAmount: split.cgstAmount,
      sgstAmount: split.sgstAmount,
      igstAmount: split.igstAmount,
      itcEligibility: itemItc,
      eligibleItcAmount,
      lineTotal,
    });
  }

  subtotal = roundMoney(subtotal);
  totalDiscount = roundMoney(totalDiscount);
  totalTaxable = roundMoney(totalTaxable);
  totalCgst = roundMoney(totalCgst);
  totalSgst = roundMoney(totalSgst);
  totalIgst = roundMoney(totalIgst);
  const totalTax = roundMoney(totalCgst + totalSgst + totalIgst);
  const otherCharges = Math.max(0, roundMoney(otherChargesInput || 0));
  const rawTotal = roundMoney(totalTaxable + totalTax + otherCharges);
  const roundedTotal = Math.round(rawTotal);
  const roundOff = roundMoney(roundedTotal - rawTotal);

  return {
    supplyType: cleanSupply,
    itcEligibility: headerItc,
    items: computedItems,
    subtotal,
    discountAmount: totalDiscount,
    taxableAmount: totalTaxable,
    cgstAmount: totalCgst,
    sgstAmount: totalSgst,
    igstAmount: totalIgst,
    taxAmount: totalTax,
    otherCharges,
    roundOff,
    totalAmount: roundMoney(roundedTotal),
  };
}

async function fetchFullPurchase(exec, id) {
  const res = await exec(
    `
    SELECT pi.*, s.supplier_name, s.supplier_code, s.phone AS supplier_phone,
           b.branch_name, je.journal_number,
           cu.full_name AS created_by_name, au.full_name AS approved_by_name
    FROM purchase_invoices pi
    JOIN suppliers s ON s.id = pi.supplier_id
    JOIN branches b ON b.id = pi.branch_id
    LEFT JOIN journal_entries je ON je.id = pi.journal_entry_id
    LEFT JOIN users cu ON cu.id = pi.created_by
    LEFT JOIN users au ON au.id = pi.approved_by
    WHERE pi.id = $1
    `,
    [id]
  );
  if (res.rows.length === 0) return null;
  const p = res.rows[0];

  const itemsRes = await exec(
    `SELECT pii.*, pr.product_code, pr.product_name, ib.barcode AS batch_barcode
     FROM purchase_invoice_items pii
     JOIN products pr ON pr.id = pii.product_id
     LEFT JOIN inventory_batches ib ON ib.id = pii.batch_id
     WHERE pii.purchase_invoice_id = $1 ORDER BY pii.id ASC`,
    [id]
  );
  const receiptsRes = await exec(
    `SELECT pr.*, u.full_name AS received_by_name
     FROM purchase_receipts pr
     JOIN users u ON u.id = pr.received_by
     WHERE pr.purchase_invoice_id = $1 ORDER BY pr.created_at DESC`,
    [id]
  );

  return {
    id: p.id,
    invoiceNumber: p.invoice_number,
    supplierInvoiceNo: p.supplier_invoice_no,
    supplierId: p.supplier_id,
    supplierCode: p.supplier_code,
    supplierName: p.supplier_name,
    supplierGstin: p.supplier_gstin,
    branchId: p.branch_id,
    branchName: p.branch_name,
    purchaseDate: p.purchase_date || p.invoice_date,
    invoiceDate: p.invoice_date,
    dueDate: p.due_date,
    supplyType: p.supply_type,
    placeOfSupply: p.place_of_supply,
    itcEligibility: p.itc_eligibility,
    subtotal: Number(p.subtotal),
    discountAmount: Number(p.discount_amount || 0),
    taxableAmount: Number(p.taxable_amount || p.subtotal),
    cgstAmount: Number(p.cgst_amount || 0),
    sgstAmount: Number(p.sgst_amount || 0),
    igstAmount: Number(p.igst_amount || 0),
    taxAmount: Number(p.tax_amount || 0),
    otherCharges: Number(p.other_charges || 0),
    roundOff: Number(p.round_off || 0),
    totalAmount: Number(p.total_amount),
    paidAmount: Number(p.paid_amount),
    balanceAmount: roundMoney(Math.max(0, Number(p.total_amount) - Number(p.paid_amount))),
    paymentStatus: p.payment_status,
    status: p.status,
    journalEntryId: p.journal_entry_id,
    journalNumber: p.journal_number,
    notes: p.notes,
    createdByName: p.created_by_name,
    approvedByName: p.approved_by_name,
    approvedAt: p.approved_at,
    receivedAt: p.received_at,
    postedAt: p.posted_at,
    cancelledAt: p.cancelled_at,
    cancelReason: p.cancel_reason,
    createdAt: p.created_at,
    items: itemsRes.rows.map((i) => ({
      id: i.id,
      productId: i.product_id,
      productCode: i.product_code,
      productName: i.product_name,
      batchId: i.batch_id,
      batchNumber: i.batch_number,
      batchBarcode: i.batch_barcode,
      mfgDate: i.mfg_date,
      bestBeforeDate: i.best_before_date,
      orderedQty: Number(i.ordered_qty),
      receivedQty: Number(i.received_qty),
      pendingQty: roundQty(Math.max(0, Number(i.ordered_qty) - Number(i.received_qty))),
      unit: i.unit,
      unitPrice: Number(i.unit_price),
      discountAmount: Number(i.discount_amount),
      taxableAmount: Number(i.taxable_amount),
      hsnSacCode: i.hsn_sac_code,
      gstPercent: Number(i.gst_percent),
      cgstPercent: Number(i.cgst_percent),
      sgstPercent: Number(i.sgst_percent),
      igstPercent: Number(i.igst_percent),
      cgstAmount: Number(i.cgst_amount),
      sgstAmount: Number(i.sgst_amount),
      igstAmount: Number(i.igst_amount),
      itcEligibility: i.itc_eligibility,
      eligibleItcAmount: Number(i.eligible_itc_amount),
      lineTotal: Number(i.line_total),
    })),
    receipts: receiptsRes.rows,
  };
}

async function listPurchases(filters = {}) {
  const conds = [];
  const params = [];

  if (parsePositiveInt(filters.supplier_id)) {
    params.push(parsePositiveInt(filters.supplier_id));
    conds.push(`pi.supplier_id = $${params.length}`);
  }
  if (parsePositiveInt(filters.branch_id)) {
    params.push(parsePositiveInt(filters.branch_id));
    conds.push(`pi.branch_id = $${params.length}`);
  }
  if (filters.status) {
    params.push(String(filters.status).toUpperCase());
    conds.push(`pi.status = $${params.length}`);
  }
  if (filters.from_date) {
    params.push(filters.from_date);
    conds.push(`pi.invoice_date >= $${params.length}`);
  }
  if (filters.to_date) {
    params.push(filters.to_date);
    conds.push(`pi.invoice_date <= $${params.length}`);
  }
  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    const idx = params.length;
    conds.push(`(pi.invoice_number ILIKE $${idx} OR COALESCE(pi.supplier_invoice_no,'') ILIKE $${idx} OR s.supplier_name ILIKE $${idx})`);
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT pi.*, s.supplier_name, b.branch_name, je.journal_number
     FROM purchase_invoices pi
     JOIN suppliers s ON s.id = pi.supplier_id
     JOIN branches b ON b.id = pi.branch_id
     LEFT JOIN journal_entries je ON je.id = pi.journal_entry_id
     ${where}
     ORDER BY pi.invoice_date DESC, pi.id DESC
     LIMIT 100`,
    params
  );

  return res.rows.map((p) => ({
    id: p.id,
    invoiceNumber: p.invoice_number,
    supplierInvoiceNo: p.supplier_invoice_no,
    supplierId: p.supplier_id,
    supplierName: p.supplier_name,
    branchId: p.branch_id,
    branchName: p.branch_name,
    invoiceDate: p.invoice_date,
    supplyType: p.supply_type,
    itcEligibility: p.itc_eligibility,
    taxableAmount: Number(p.taxable_amount || p.subtotal),
    taxAmount: Number(p.tax_amount || 0),
    cgstAmount: Number(p.cgst_amount || 0),
    sgstAmount: Number(p.sgst_amount || 0),
    igstAmount: Number(p.igst_amount || 0),
    totalAmount: Number(p.total_amount),
    paidAmount: Number(p.paid_amount),
    balanceAmount: roundMoney(Math.max(0, Number(p.total_amount) - Number(p.paid_amount))),
    status: p.status,
    paymentStatus: p.payment_status,
    journalNumber: p.journal_number,
  }));
}

async function getPurchaseById(id) {
  const pid = parsePositiveInt(id);
  if (!pid) throw new AppError(400, 'Invalid purchase ID.');
  const p = await fetchFullPurchase(query, pid);
  if (!p) throw new AppError(404, 'Purchase invoice not found.');
  return p;
}

async function createPurchase(body, user, ipAddress) {
  const supplierId = parsePositiveInt(body.supplier_id);
  const branchId = parsePositiveInt(body.branch_id);
  if (!supplierId) throw new AppError(400, 'Supplier is required.');
  if (!branchId) throw new AppError(400, 'Receiving location is required.');

  const idempotencyKey = normalizeString(body.idempotency_key) || null;

  return withTransaction(async (client) => {
    if (idempotencyKey) {
      const dup = await client.query('SELECT id FROM purchase_invoices WHERE idempotency_key = $1', [idempotencyKey]);
      if (dup.rows.length > 0) {
        return fetchFullPurchase(client.query.bind(client), dup.rows[0].id);
      }
    }

    const supRes = await client.query('SELECT * FROM suppliers WHERE id = $1 AND is_active = TRUE', [supplierId]);
    if (supRes.rows.length === 0) throw new AppError(400, 'Supplier not found or inactive.');
    const supplier = supRes.rows[0];

    const compRes = await client.query('SELECT state_code, state_name FROM company_profile WHERE id = 1');
    const compState = compRes.rows[0]?.state_code || '37';
    const inferredSupply = supplier.state_code && supplier.state_code !== compState ? 'INTER_STATE' : 'INTRA_STATE';
    const supplyType = body.supply_type || inferredSupply;

    const calc = await computePurchaseTotals(client, {
      rawItems: body.items,
      supplyType,
      defaultItc: body.itc_eligibility || 'ELIGIBLE',
      otherChargesInput: body.other_charges || 0,
    });

    const invoiceNumber = await nextSequenceNumber(client, 'PURCHASE_INV', 'PINV', 4);
    const invoiceDate = normalizeString(body.invoice_date) || formatDateYMD();
    const purchaseDate = normalizeString(body.purchase_date) || invoiceDate;

    const ins = await client.query(
      `
      INSERT INTO purchase_invoices (
        invoice_number, supplier_invoice_no, supplier_id, supplier_gstin, branch_id,
        purchase_date, invoice_date, due_date, supply_type, place_of_supply, itc_eligibility,
        subtotal, discount_amount, taxable_amount, cgst_amount, sgst_amount, igst_amount, tax_amount,
        other_charges, round_off, total_amount, paid_amount, payment_status, status,
        idempotency_key, notes, created_by
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,0,'UNPAID','DRAFT',$22,$23,$24)
      RETURNING id
      `,
      [
        invoiceNumber,
        normalizeString(body.supplier_invoice_no) || null,
        supplierId,
        normalizeString(body.supplier_gstin) || supplier.gstin || null,
        branchId,
        purchaseDate,
        invoiceDate,
        normalizeString(body.due_date) || null,
        calc.supplyType,
        normalizeString(body.place_of_supply) || supplier.state_name || 'Andhra Pradesh',
        calc.itcEligibility,
        calc.subtotal,
        calc.discountAmount,
        calc.taxableAmount,
        calc.cgstAmount,
        calc.sgstAmount,
        calc.igstAmount,
        calc.taxAmount,
        calc.otherCharges,
        calc.roundOff,
        calc.totalAmount,
        idempotencyKey,
        normalizeString(body.notes) || null,
        user.id,
      ]
    );
    const purchaseId = ins.rows[0].id;

    for (const it of calc.items) {
      await client.query(
        `
        INSERT INTO purchase_invoice_items (
          purchase_invoice_id, product_id, batch_number, mfg_date, best_before_date,
          pack_size, mrp, ordered_qty, received_qty, unit, unit_price, discount_amount,
          taxable_amount, hsn_sac_code, gst_percent, cgst_percent, sgst_percent, igst_percent,
          cgst_amount, sgst_amount, igst_amount, itc_eligibility, eligible_itc_amount, line_total
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
        `,
        [
          purchaseId, it.productId, it.batchNumber, it.mfgDate, it.bestBeforeDate,
          it.packSize, it.mrp, it.orderedQty, it.unit, it.unitPrice, it.discountAmount,
          it.taxableAmount, it.hsnSacCode, it.gstPercent, it.cgstPercent, it.sgstPercent, it.igstPercent,
          it.cgstAmount, it.sgstAmount, it.igstAmount, it.itcEligibility, it.eligibleItcAmount, it.lineTotal,
        ]
      );
    }

    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'PURCHASE_CREATED',
      entityType: 'PURCHASE_INVOICE',
      entityId: purchaseId,
      description: `Created draft purchase ${invoiceNumber} for ${calc.totalAmount.toFixed(2)}.`,
      ipAddress,
    }, client);

    return fetchFullPurchase(client.query.bind(client), purchaseId);
  });
}

async function updatePurchase(id, body, user, ipAddress) {
  const pid = parsePositiveInt(id);
  return withTransaction(async (client) => {
    const curRes = await client.query('SELECT * FROM purchase_invoices WHERE id = $1 FOR UPDATE', [pid]);
    if (curRes.rows.length === 0) throw new AppError(404, 'Purchase invoice not found.');
    const cur = curRes.rows[0];
    if (!['DRAFT', 'PENDING_APPROVAL'].includes(cur.status)) {
      throw new AppError(400, `Cannot edit purchase in ${cur.status} status.`);
    }

    const calc = await computePurchaseTotals(client, {
      rawItems: body.items,
      supplyType: body.supply_type || cur.supply_type,
      defaultItc: body.itc_eligibility || cur.itc_eligibility,
      otherChargesInput: body.other_charges !== undefined ? body.other_charges : cur.other_charges,
    });

    await client.query(
      `
      UPDATE purchase_invoices
      SET supplier_invoice_no = $1, branch_id = $2, invoice_date = $3, purchase_date = $4, due_date = $5,
          supply_type = $6, place_of_supply = $7, itc_eligibility = $8,
          subtotal = $9, discount_amount = $10, taxable_amount = $11,
          cgst_amount = $12, sgst_amount = $13, igst_amount = $14, tax_amount = $15,
          other_charges = $16, round_off = $17, total_amount = $18, notes = $19
      WHERE id = $20
      `,
      [
        body.supplier_invoice_no !== undefined ? normalizeString(body.supplier_invoice_no) || null : cur.supplier_invoice_no,
        parsePositiveInt(body.branch_id) || cur.branch_id,
        normalizeString(body.invoice_date) || cur.invoice_date,
        normalizeString(body.purchase_date) || cur.purchase_date,
        body.due_date !== undefined ? normalizeString(body.due_date) || null : cur.due_date,
        calc.supplyType,
        normalizeString(body.place_of_supply) || cur.place_of_supply,
        calc.itcEligibility,
        calc.subtotal, calc.discountAmount, calc.taxableAmount,
        calc.cgstAmount, calc.sgstAmount, calc.igstAmount, calc.taxAmount,
        calc.otherCharges, calc.roundOff, calc.totalAmount,
        body.notes !== undefined ? normalizeString(body.notes) || null : cur.notes,
        pid,
      ]
    );

    await client.query('DELETE FROM purchase_invoice_items WHERE purchase_invoice_id = $1', [pid]);
    for (const it of calc.items) {
      await client.query(
        `
        INSERT INTO purchase_invoice_items (
          purchase_invoice_id, product_id, batch_number, mfg_date, best_before_date,
          pack_size, mrp, ordered_qty, received_qty, unit, unit_price, discount_amount,
          taxable_amount, hsn_sac_code, gst_percent, cgst_percent, sgst_percent, igst_percent,
          cgst_amount, sgst_amount, igst_amount, itc_eligibility, eligible_itc_amount, line_total
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
        `,
        [
          pid, it.productId, it.batchNumber, it.mfgDate, it.bestBeforeDate,
          it.packSize, it.mrp, it.orderedQty, it.unit, it.unitPrice, it.discountAmount,
          it.taxableAmount, it.hsnSacCode, it.gstPercent, it.cgstPercent, it.sgstPercent, it.igstPercent,
          it.cgstAmount, it.sgstAmount, it.igstAmount, it.itcEligibility, it.eligibleItcAmount, it.lineTotal,
        ]
      );
    }

    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'PURCHASE_UPDATED',
      entityType: 'PURCHASE_INVOICE',
      entityId: pid,
      description: `Updated draft purchase ${cur.invoice_number}.`,
      ipAddress,
    }, client);

    return fetchFullPurchase(client.query.bind(client), pid);
  });
}

async function approvePurchase(id, user, ipAddress) {
  const pid = parsePositiveInt(id);
  return withTransaction(async (client) => {
    const res = await client.query('SELECT * FROM purchase_invoices WHERE id = $1 FOR UPDATE', [pid]);
    if (res.rows.length === 0) throw new AppError(404, 'Purchase invoice not found.');
    const p = res.rows[0];
    if (!['DRAFT', 'PENDING_APPROVAL'].includes(p.status)) {
      throw new AppError(400, `Purchase cannot be approved from ${p.status} status.`);
    }
    await client.query("UPDATE purchase_invoices SET status = 'APPROVED', approved_by = $1, approved_at = NOW() WHERE id = $2", [user.id, pid]);
    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'PURCHASE_APPROVED',
      entityType: 'PURCHASE_INVOICE',
      entityId: pid,
      description: `Approved purchase ${p.invoice_number}.`,
      ipAddress,
    }, client);
    return fetchFullPurchase(client.query.bind(client), pid);
  });
}

async function receivePurchase(id, body, user, ipAddress) {
  const pid = parsePositiveInt(id);
  const idempotencyKey = normalizeString(body.idempotency_key) || null;

  return withTransaction(async (client) => {
    if (idempotencyKey) {
      const dup = await client.query('SELECT id FROM purchase_receipts WHERE idempotency_key = $1', [idempotencyKey]);
      if (dup.rows.length > 0) return fetchFullPurchase(client.query.bind(client), pid);
    }

    const pRes = await client.query('SELECT * FROM purchase_invoices WHERE id = $1 FOR UPDATE', [pid]);
    if (pRes.rows.length === 0) throw new AppError(404, 'Purchase invoice not found.');
    const p = pRes.rows[0];

    if (!['APPROVED', 'PARTIALLY_RECEIVED'].includes(p.status)) {
      throw new AppError(400, `Goods can only be received for APPROVED or PARTIALLY_RECEIVED purchases (current: ${p.status}).`);
    }

    const itemsRes = await client.query('SELECT * FROM purchase_invoice_items WHERE purchase_invoice_id = $1 ORDER BY id ASC FOR UPDATE', [pid]);
    const itemMap = new Map(itemsRes.rows.map((i) => [i.id, i]));
    const incoming = Array.isArray(body.items) && body.items.length > 0
      ? body.items
      : itemsRes.rows
          .filter((i) => roundQty(Number(i.ordered_qty) - Number(i.received_qty)) > 0)
          .map((i) => ({ purchase_item_id: i.id, received_qty: roundQty(Number(i.ordered_qty) - Number(i.received_qty)) }));

    if (incoming.length === 0) {
      throw new AppError(400, 'All items on this purchase have already been received.');
    }

    const grnNo = await nextSequenceNumber(client, 'GOODS_RECEIPT', 'GRN', 4);
    const grnIns = await client.query(
      `INSERT INTO purchase_receipts (receipt_number, purchase_invoice_id, branch_id, receipt_date, notes, idempotency_key, received_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [grnNo, pid, p.branch_id, normalizeString(body.receipt_date) || formatDateYMD(), normalizeString(body.notes) || null, idempotencyKey, user.id]
    );
    const receipt = grnIns.rows[0];

    for (const line of incoming) {
      const piItem = itemMap.get(parsePositiveInt(line.purchase_item_id));
      if (!piItem) throw new AppError(400, `Invalid purchase line item ID ${line.purchase_item_id}.`);
      const qty = roundQty(line.received_qty);
      const pending = roundQty(Number(piItem.ordered_qty) - Number(piItem.received_qty));
      if (qty <= 0 || qty > pending) {
        throw new AppError(400, `Invalid received quantity (${qty}). Pending quantity is ${pending}.`);
      }

      const batchNo = normalizeString(line.batch_number) || piItem.batch_number || `PUR-${p.invoice_number}-${piItem.product_id}`;
      const unitCost = Number(piItem.ordered_qty) > 0
        ? roundMoney(Number(piItem.taxable_amount) / Number(piItem.ordered_qty))
        : roundMoney(piItem.unit_price);

      const batch = await ensureBatch(client, {
        branchId: p.branch_id,
        productId: piItem.product_id,
        batchNumber: batchNo,
        packSize: piItem.pack_size,
        mrp: piItem.mrp,
        unitCost,
        mfgDate: normalizeString(line.mfg_date) || piItem.mfg_date || formatDateYMD(),
        bestBeforeDate: normalizeString(line.best_before_date) || piItem.best_before_date || null,
        sourceType: 'PURCHASE',
        sourceId: pid,
      });

      await applyStockMovement(client, {
        branchId: p.branch_id,
        productId: piItem.product_id,
        batchId: batch.id,
        movementType: 'PURCHASE',
        quantityDelta: qty,
        referenceType: 'PURCHASE_RECEIPT',
        referenceId: receipt.id,
        unit: piItem.unit,
        reason: `Goods receipt ${grnNo} for ${p.invoice_number}`,
        notes: p.notes,
        userId: user.id,
      });

      await client.query(
        `INSERT INTO purchase_receipt_items (receipt_id, purchase_item_id, product_id, batch_id, received_qty, unit_cost)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [receipt.id, piItem.id, piItem.product_id, batch.id, qty, unitCost]
      );

      await client.query(
        `UPDATE purchase_invoice_items SET received_qty = received_qty + $1, batch_id = $2, batch_number = $3 WHERE id = $4`,
        [qty, batch.id, batch.batch_number, piItem.id]
      );
    }

    const updatedItems = await client.query('SELECT ordered_qty, received_qty FROM purchase_invoice_items WHERE purchase_invoice_id = $1', [pid]);
    const allReceived = updatedItems.rows.every((r) => roundQty(Number(r.received_qty)) >= roundQty(Number(r.ordered_qty)));
    const nextStatus = allReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED';

    await client.query(
      `UPDATE purchase_invoices SET status = $1::varchar, received_at = CASE WHEN $1::varchar = 'RECEIVED' THEN NOW() ELSE received_at END WHERE id = $2`,
      [nextStatus, pid]
    );

    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'PURCHASE_RECEIVED',
      entityType: 'PURCHASE_INVOICE',
      entityId: pid,
      description: `Recorded goods receipt ${grnNo} for ${p.invoice_number} (status: ${nextStatus}).`,
      ipAddress,
    }, client);

    return fetchFullPurchase(client.query.bind(client), pid);
  });
}

async function postPurchase(id, user, ipAddress) {
  const pid = parsePositiveInt(id);
  return withTransaction(async (client) => {
    const pRes = await client.query('SELECT * FROM purchase_invoices WHERE id = $1 FOR UPDATE', [pid]);
    if (pRes.rows.length === 0) throw new AppError(404, 'Purchase invoice not found.');
    const p = pRes.rows[0];
    if (p.status === 'POSTED') throw new AppError(409, 'Purchase invoice is already posted.');
    if (p.status === 'CANCELLED') throw new AppError(400, 'Cancelled purchase cannot be posted.');
    if (!['RECEIVED', 'PARTIALLY_RECEIVED'].includes(p.status)) {
      throw new AppError(400, 'Receive goods before posting purchase to accounting.');
    }

    const itemsRes = await client.query('SELECT * FROM purchase_invoice_items WHERE purchase_invoice_id = $1', [pid]);
    const je = await postPurchaseJournal(client, { purchase: p, items: itemsRes.rows, userId: user.id });

    await client.query(
      "UPDATE purchase_invoices SET status = 'POSTED', journal_entry_id = $1, posted_at = NOW(), posting_error = NULL WHERE id = $2",
      [je.id, pid]
    );

    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'PURCHASE_POSTED',
      entityType: 'PURCHASE_INVOICE',
      entityId: pid,
      description: `Posted purchase ${p.invoice_number} to accounting journal ${je.journal_number}.`,
      ipAddress,
    }, client);

    return fetchFullPurchase(client.query.bind(client), pid);
  });
}

async function cancelPurchase(id, reason, user, ipAddress) {
  const pid = parsePositiveInt(id);
  const cleanReason = normalizeString(reason);
  if (!cleanReason) throw new AppError(400, 'Cancellation reason is required.');

  return withTransaction(async (client) => {
    const pRes = await client.query('SELECT * FROM purchase_invoices WHERE id = $1 FOR UPDATE', [pid]);
    if (pRes.rows.length === 0) throw new AppError(404, 'Purchase invoice not found.');
    const p = pRes.rows[0];
    if (p.status === 'CANCELLED') throw new AppError(400, 'Purchase is already cancelled.');
    if (Number(p.paid_amount) > 0) {
      throw new AppError(400, 'Cannot cancel a purchase that already has supplier payments recorded.');
    }

    // Reverse any received stock
    const itemsRes = await client.query('SELECT * FROM purchase_invoice_items WHERE purchase_invoice_id = $1', [pid]);
    for (const it of itemsRes.rows) {
      if (Number(it.received_qty) > 0) {
        await applyStockMovement(client, {
          branchId: p.branch_id,
          productId: it.product_id,
          batchId: it.batch_id,
          movementType: 'ADJUSTMENT',
          quantityDelta: -Number(it.received_qty),
          referenceType: 'PURCHASE_CANCEL',
          referenceId: pid,
          unit: it.unit,
          reason: `Cancelled purchase ${p.invoice_number}: ${cleanReason}`,
          userId: user.id,
        });
      }
    }

    if (p.journal_entry_id) {
      await reverseJournalBySource(client, {
        sourceType: 'PURCHASE_INVOICE',
        sourceId: pid,
        reason: `Purchase cancelled: ${cleanReason}`,
        userId: user.id,
      });
    }

    await client.query(
      "UPDATE purchase_invoices SET status = 'CANCELLED', cancel_reason = $1, cancelled_by = $2, cancelled_at = NOW() WHERE id = $3",
      [cleanReason, user.id, pid]
    );

    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'PURCHASE_CANCELLED',
      entityType: 'PURCHASE_INVOICE',
      entityId: pid,
      description: `Cancelled purchase ${p.invoice_number}. Reason: ${cleanReason}`,
      ipAddress,
    }, client);

    return fetchFullPurchase(client.query.bind(client), pid);
  });
}

async function getPurchaseJournal(id) {
  const pid = parsePositiveInt(id);
  const res = await query(
    `SELECT je.* FROM journal_entries je
     WHERE (je.source_type = 'PURCHASE_INVOICE' AND je.source_id = $1)
     ORDER BY je.id DESC LIMIT 1`,
    [pid]
  );
  if (res.rows.length === 0) return null;
  const lines = await query(
    `SELECT jel.*, coa.account_code, coa.account_name
     FROM journal_entry_lines jel
     JOIN chart_of_accounts coa ON coa.id = jel.account_id
     WHERE jel.journal_entry_id = $1 ORDER BY jel.id ASC`,
    [res.rows[0].id]
  );
  return { ...res.rows[0], lines: lines.rows };
}

async function getPurchaseSummary(filters = {}) {
  const conds = ["status <> 'CANCELLED'"];
  const params = [];
  if (filters.from_date) { params.push(filters.from_date); conds.push(`invoice_date >= $${params.length}`); }
  if (filters.to_date) { params.push(filters.to_date); conds.push(`invoice_date <= $${params.length}`); }
  const where = `WHERE ${conds.join(' AND ')}`;

  const res = await query(
    `SELECT
       COUNT(*)::int AS purchase_count,
       COALESCE(SUM(taxable_amount), 0) AS total_taxable,
       COALESCE(SUM(cgst_amount), 0) AS total_cgst,
       COALESCE(SUM(sgst_amount), 0) AS total_sgst,
       COALESCE(SUM(igst_amount), 0) AS total_igst,
       COALESCE(SUM(tax_amount), 0) AS total_tax,
       COALESCE(SUM(total_amount), 0) AS total_value,
       COALESCE(SUM(paid_amount), 0) AS total_paid
     FROM purchase_invoices ${where}`,
    params
  );
  const r = res.rows[0];
  return {
    purchaseCount: r.purchase_count,
    totalTaxable: roundMoney(r.total_taxable),
    totalCgst: roundMoney(r.total_cgst),
    totalSgst: roundMoney(r.total_sgst),
    totalIgst: roundMoney(r.total_igst),
    totalTax: roundMoney(r.total_tax),
    totalValue: roundMoney(r.total_value),
    totalPaid: roundMoney(r.total_paid),
    totalPayable: roundMoney(Math.max(0, Number(r.total_value) - Number(r.total_paid))),
  };
}

module.exports = {
  listPurchases,
  getPurchaseById,
  createPurchase,
  updatePurchase,
  approvePurchase,
  receivePurchase,
  postPurchase,
  cancelPurchase,
  getPurchaseJournal,
  getPurchaseSummary,
};
