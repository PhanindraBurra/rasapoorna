const crypto = require('crypto');
const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/errors');
const { formatDateYMD } = require('../../utils/money');
const { parsePositiveInt, normalizeString } = require('../../utils/validators');
const { logActivity } = require('../../utils/activityLogger');

function makeBarcodeValue(productId, batchId = null) {
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  if (batchId) {
    return `RPB${String(batchId).padStart(4, '0')}${rand}`.slice(0, 16);
  }
  return `RPP${String(productId).padStart(4, '0')}${rand}`.slice(0, 16);
}

async function getCompanyFssai(exec) {
  const res = await exec('SELECT fssai_no, trade_name, legal_name FROM company_profile WHERE id = 1');
  return res.rows[0] || {};
}

async function buildLabelPayload(exec, barcodeRow) {
  const comp = await getCompanyFssai(exec);
  const fssaiNo = barcodeRow.product_fssai || comp.fssai_no || null;

  return {
    barcodeId: barcodeRow.id,
    barcodeValue: barcodeRow.barcode_value,
    barcodeType: barcodeRow.barcode_type,
    scopeType: barcodeRow.scope_type,
    status: barcodeRow.status,
    productId: barcodeRow.product_id,
    productCode: barcodeRow.product_code,
    productName: barcodeRow.product_name,
    brandName: barcodeRow.brand_name || comp.trade_name || null,
    inventoryBatchId: barcodeRow.inventory_batch_id,
    batchNumber: barcodeRow.batch_number || null,
    packSize: barcodeRow.batch_pack_size || barcodeRow.product_pack_size || null,
    mrp: barcodeRow.batch_mrp !== null && barcodeRow.batch_mrp !== undefined
      ? Number(barcodeRow.batch_mrp)
      : (barcodeRow.product_mrp !== null && barcodeRow.product_mrp !== undefined ? Number(barcodeRow.product_mrp) : null),
    sellingPrice: Number(barcodeRow.selling_price || 0),
    mfgDate: barcodeRow.mfg_date || null,
    bestBeforeDate: barcodeRow.best_before_date || null,
    fssaiNo,
    branchName: barcodeRow.branch_name || null,
    quantityOnHand: barcodeRow.quantity_on_hand !== undefined && barcodeRow.quantity_on_hand !== null ? Number(barcodeRow.quantity_on_hand) : null,
    printCount: barcodeRow.print_count || 0,
    lastPrintedAt: barcodeRow.last_printed_at || null,
  };
}

async function fetchBarcodeRow(exec, whereClause, param) {
  const res = await exec(
    `SELECT br.*,
            p.product_code, p.product_name, p.pack_size AS product_pack_size,
            p.mrp AS product_mrp, p.selling_price, p.fssai_no AS product_fssai,
            p.is_active AS product_active, p.tax_percent, p.unit, p.category_id,
            p.brand_id, p.image_url, p.track_inventory, p.hsn_sac_code,
            pc.category_name, b.brand_name,
            ib.batch_number, ib.pack_size AS batch_pack_size, ib.mrp AS batch_mrp,
            ib.mfg_date, ib.best_before_date, ib.quantity_on_hand,
            ib.branch_id AS batch_branch_id, ib.is_active AS batch_active,
            ib.is_blocked AS batch_blocked, ib.block_reason AS batch_block_reason,
            loc.branch_name
     FROM barcode_records br
     JOIN products p ON p.id = br.product_id
     LEFT JOIN product_categories pc ON pc.id = p.category_id
     LEFT JOIN brands b ON b.id = p.brand_id
     LEFT JOIN inventory_batches ib ON ib.id = br.inventory_batch_id
     LEFT JOIN branches loc ON loc.id = ib.branch_id
     WHERE ${whereClause}
     LIMIT 1`,
    [param]
  );
  return res.rows[0] || null;
}

function validateBatchLabelFields({ product, batch, companyFssai }) {
  const missing = [];
  if (!product.product_name) missing.push('item name');
  if (!batch.batch_number) missing.push('batch number');
  if (!batch.mfg_date) missing.push('manufacturing date');
  if (!(batch.pack_size || product.pack_size)) missing.push('pack size');
  const mrpVal = batch.mrp !== null && batch.mrp !== undefined ? batch.mrp : product.mrp;
  if (mrpVal === null || mrpVal === undefined) missing.push('MRP');
  if (!(product.fssai_no || companyFssai)) missing.push('FSSAI number');
  return missing;
}

async function getDashboard() {
  const stats = await query(`
    SELECT
      COUNT(*) FILTER (WHERE status = 'ACTIVE')::int AS total_active,
      COUNT(*) FILTER (WHERE status = 'ACTIVE' AND scope_type = 'PRODUCT')::int AS product_barcodes,
      COUNT(*) FILTER (WHERE status = 'ACTIVE' AND scope_type = 'BATCH')::int AS batch_barcodes,
      COALESCE(SUM(print_count), 0)::int AS total_labels_printed
    FROM barcode_records
  `);
  const missing = await query(`
    SELECT COUNT(*)::int AS cnt
    FROM inventory_batches ib
    WHERE ib.quantity_on_hand > 0
      AND NOT EXISTS (
        SELECT 1 FROM barcode_records br
        WHERE br.inventory_batch_id = ib.id AND br.scope_type = 'BATCH' AND br.status = 'ACTIVE'
      )
  `);
  const recentPrints = await query(`
    SELECT l.*, br.barcode_value, p.product_name, ib.batch_number, u.full_name AS requested_by_name
    FROM barcode_print_logs l
    JOIN barcode_records br ON br.id = l.barcode_id
    JOIN products p ON p.id = l.product_id
    LEFT JOIN inventory_batches ib ON ib.id = l.inventory_batch_id
    JOIN users u ON u.id = l.requested_by
    ORDER BY l.requested_at DESC LIMIT 10
  `);

  return {
    totalActive: stats.rows[0].total_active,
    productBarcodes: stats.rows[0].product_barcodes,
    batchBarcodes: stats.rows[0].batch_barcodes,
    totalLabelsPrinted: stats.rows[0].total_labels_printed,
    batchesWithoutBarcodes: missing.rows[0].cnt,
    recentPrints: recentPrints.rows,
  };
}

async function listBarcodes(filters = {}) {
  const conds = [];
  const params = [];

  if (filters.status) {
    params.push(String(filters.status).toUpperCase());
    conds.push(`br.status = $${params.length}`);
  } else {
    conds.push(`br.status = 'ACTIVE'`);
  }
  if (filters.scope_type) {
    params.push(String(filters.scope_type).toUpperCase());
    conds.push(`br.scope_type = $${params.length}`);
  }
  if (parsePositiveInt(filters.brand_id)) {
    params.push(parsePositiveInt(filters.brand_id));
    conds.push(`p.brand_id = $${params.length}`);
  }
  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    const idx = params.length;
    conds.push(`(br.barcode_value ILIKE $${idx} OR p.product_name ILIKE $${idx} OR p.product_code ILIKE $${idx} OR COALESCE(ib.batch_number,'') ILIKE $${idx})`);
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT br.*, p.product_code, p.product_name, p.pack_size AS product_pack_size,
            p.mrp AS product_mrp, p.selling_price, p.fssai_no AS product_fssai,
            b.brand_name, ib.batch_number, ib.pack_size AS batch_pack_size,
            ib.mrp AS batch_mrp, ib.mfg_date, ib.best_before_date, ib.quantity_on_hand,
            loc.branch_name
     FROM barcode_records br
     JOIN products p ON p.id = br.product_id
     LEFT JOIN brands b ON b.id = p.brand_id
     LEFT JOIN inventory_batches ib ON ib.id = br.inventory_batch_id
     LEFT JOIN branches loc ON loc.id = ib.branch_id
     ${where}
     ORDER BY br.generated_at DESC, br.id DESC
     LIMIT 200`,
    params
  );

  const comp = await getCompanyFssai(query);
  return res.rows.map((r) => ({
    id: r.id,
    barcodeValue: r.barcode_value,
    barcodeType: r.barcode_type,
    scopeType: r.scope_type,
    status: r.status,
    productId: r.product_id,
    productCode: r.product_code,
    productName: r.product_name,
    brandName: r.brand_name || comp.trade_name || null,
    inventoryBatchId: r.inventory_batch_id,
    batchNumber: r.batch_number,
    packSize: r.batch_pack_size || r.product_pack_size || null,
    mrp: r.batch_mrp !== null ? Number(r.batch_mrp) : (r.product_mrp !== null ? Number(r.product_mrp) : null),
    mfgDate: r.mfg_date,
    bestBeforeDate: r.best_before_date,
    fssaiNo: r.product_fssai || comp.fssai_no || null,
    branchName: r.branch_name,
    quantityOnHand: r.quantity_on_hand !== null ? Number(r.quantity_on_hand) : null,
    printCount: r.print_count,
    lastPrintedAt: r.last_printed_at,
    generatedAt: r.generated_at,
  }));
}

async function listBatchesForGeneration() {
  const res = await query(`
    SELECT ib.id, ib.product_id, ib.branch_id, ib.batch_number, ib.barcode,
           ib.pack_size, ib.mrp, ib.mfg_date, ib.best_before_date, ib.quantity_on_hand,
           ib.is_blocked,
           p.product_code, p.product_name, p.pack_size AS product_pack_size,
           p.mrp AS product_mrp, p.fssai_no AS product_fssai, b.brand_name,
           loc.branch_name,
           br.id AS barcode_record_id, br.barcode_value
    FROM inventory_batches ib
    JOIN products p ON p.id = ib.product_id
    LEFT JOIN brands b ON b.id = p.brand_id
    JOIN branches loc ON loc.id = ib.branch_id
    LEFT JOIN barcode_records br ON br.inventory_batch_id = ib.id AND br.scope_type = 'BATCH' AND br.status = 'ACTIVE'
    WHERE ib.quantity_on_hand > 0
    ORDER BY ib.id DESC
    LIMIT 200
  `);
  return res.rows;
}

async function getBarcodeById(id) {
  const bid = parsePositiveInt(id);
  const row = await fetchBarcodeRow(query, 'br.id = $1', bid);
  if (!row) throw new AppError(404, 'Barcode record not found.');
  return buildLabelPayload(query, row);
}

async function generateBarcode(body, user, ipAddress) {
  const scopeType = String(body.scope_type || (body.inventory_batch_id ? 'BATCH' : 'PRODUCT')).toUpperCase();
  const productId = parsePositiveInt(body.product_id);
  const batchId = parsePositiveInt(body.inventory_batch_id);
  const barcodeType = String(body.barcode_type || 'CODE128').toUpperCase();

  if (!['PRODUCT', 'BATCH'].includes(scopeType)) throw new AppError(400, 'Invalid scope type.');
  if (!['CODE128', 'EAN13'].includes(barcodeType)) throw new AppError(400, 'Invalid barcode type.');
  if (scopeType === 'BATCH' && !batchId) throw new AppError(400, 'Select an inventory batch for batch-level barcode.');
  if (scopeType === 'PRODUCT' && !productId) throw new AppError(400, 'Select a product for product-level barcode.');

  return withTransaction(async (client) => {
    const comp = await getCompanyFssai(client.query.bind(client));
    let targetProductId = productId;
    let batchRow = null;

    if (scopeType === 'BATCH') {
      const bRes = await client.query('SELECT * FROM inventory_batches WHERE id = $1 FOR UPDATE', [batchId]);
      if (bRes.rows.length === 0) throw new AppError(404, 'Inventory batch not found.');
      batchRow = bRes.rows[0];
      targetProductId = batchRow.product_id;

      // Return existing active barcode instead of duplicating identity
      const existing = await fetchBarcodeRow(
        client.query.bind(client),
        "br.inventory_batch_id = $1 AND br.scope_type = 'BATCH' AND br.status = 'ACTIVE'",
        batchId
      );
      if (existing) {
        return { barcode: await buildLabelPayload(client.query.bind(client), existing), alreadyExists: true };
      }
    } else {
      const existing = await fetchBarcodeRow(
        client.query.bind(client),
        "br.product_id = $1 AND br.scope_type = 'PRODUCT' AND br.status = 'ACTIVE'",
        targetProductId
      );
      if (existing) {
        return { barcode: await buildLabelPayload(client.query.bind(client), existing), alreadyExists: true };
      }
    }

    const pRes = await client.query('SELECT * FROM products WHERE id = $1', [targetProductId]);
    if (pRes.rows.length === 0) throw new AppError(404, 'Product not found.');
    const product = pRes.rows[0];

    if (scopeType === 'BATCH' && body.strict_validation !== false) {
      const missing = validateBatchLabelFields({ product, batch: batchRow, companyFssai: comp.fssai_no });
      if (missing.length > 0) {
        throw new AppError(
          400,
          `Cannot generate batch label for "${product.product_name}". Missing required field(s): ${missing.join(', ')}.`
        );
      }
    }

    const value = scopeType === 'BATCH' && batchRow.barcode
      ? batchRow.barcode
      : (scopeType === 'PRODUCT' && product.barcode ? product.barcode : makeBarcodeValue(targetProductId, batchId));

    const ins = await client.query(
      `INSERT INTO barcode_records (barcode_value, barcode_type, scope_type, product_id, inventory_batch_id, status, generated_by)
       VALUES ($1,$2,$3,$4,$5,'ACTIVE',$6)
       RETURNING id`,
      [value, barcodeType, scopeType, targetProductId, batchId || null, user.id]
    );

    if (scopeType === 'BATCH' && !batchRow.barcode) {
      await client.query('UPDATE inventory_batches SET barcode = $1 WHERE id = $2', [value, batchId]);
    } else if (scopeType === 'PRODUCT' && !product.barcode) {
      await client.query('UPDATE products SET barcode = $1 WHERE id = $2', [value, targetProductId]);
    }

    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'BARCODE_GENERATED',
      entityType: 'BARCODE',
      entityId: ins.rows[0].id,
      description: `Generated ${barcodeType} ${scopeType} barcode ${value} for ${product.product_name}.`,
      ipAddress,
    }, client);

    const created = await fetchBarcodeRow(client.query.bind(client), 'br.id = $1', ins.rows[0].id);
    return { barcode: await buildLabelPayload(client.query.bind(client), created), alreadyExists: false };
  });
}

async function bulkGenerate(body, user, ipAddress) {
  const batchIds = Array.isArray(body.batch_ids) ? body.batch_ids : [];
  if (batchIds.length === 0) throw new AppError(400, 'Select at least one batch.');

  const succeeded = [];
  const skipped = [];
  const failed = [];

  for (const rawId of batchIds) {
    try {
      const res = await generateBarcode({ scope_type: 'BATCH', inventory_batch_id: rawId }, user, ipAddress);
      if (res.alreadyExists) skipped.push({ batchId: rawId, barcodeValue: res.barcode.barcodeValue, reason: 'Active barcode already exists' });
      else succeeded.push(res.barcode);
    } catch (err) {
      failed.push({ batchId: rawId, reason: err.message });
    }
  }

  return { succeeded, skipped, failed };
}

async function recordPrintRequest(body, user, ipAddress, isReprint = false) {
  const barcodeId = parsePositiveInt(body.barcode_id);
  const layout = String(body.print_layout || 'THERMAL_50X25').toUpperCase();
  const copies = Math.max(1, Math.min(500, Number.parseInt(body.copies, 10) || 1));
  const startPos = Math.max(1, Math.min(24, Number.parseInt(body.start_position, 10) || 1));

  if (!barcodeId) throw new AppError(400, 'Barcode ID is required.');
  if (!['A4_24', 'THERMAL_50X25'].includes(layout)) throw new AppError(400, 'Invalid print layout (use A4_24 or THERMAL_50X25).');

  return withTransaction(async (client) => {
    const row = await fetchBarcodeRow(client.query.bind(client), 'br.id = $1', barcodeId);
    if (!row) throw new AppError(404, 'Barcode not found.');
    if (row.status !== 'ACTIVE') throw new AppError(400, `Cannot print ${row.status} barcode.`);

    const status = isReprint || row.print_count > 0 ? 'REPRINT_REQUESTED' : 'PRINT_REQUESTED';
    const logIns = await client.query(
      `INSERT INTO barcode_print_logs (barcode_id, product_id, inventory_batch_id, print_layout, copies, labels_count, start_position, status, remarks, requested_by)
       VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8,$9)
       RETURNING *`,
      [row.id, row.product_id, row.inventory_batch_id, layout, copies, startPos, status, normalizeString(body.remarks) || null, user.id]
    );
    await client.query(
      'UPDATE barcode_records SET print_count = print_count + $1, last_printed_at = NOW() WHERE id = $2',
      [copies, row.id]
    );

    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: isReprint ? 'BARCODE_REPRINTED' : 'BARCODE_PRINT_REQUESTED',
      entityType: 'BARCODE',
      entityId: row.id,
      description: `${status} (${copies} x ${layout}) for ${row.barcode_value}.`,
      ipAddress,
    }, client);

    return {
      printLog: logIns.rows[0],
      label: await buildLabelPayload(client.query.bind(client), await fetchBarcodeRow(client.query.bind(client), 'br.id = $1', row.id)),
    };
  });
}

async function regenerateBarcode(id, reason, user, ipAddress) {
  const bid = parsePositiveInt(id);
  const cleanReason = normalizeString(reason);
  if (!cleanReason) throw new AppError(400, 'Regeneration reason is required.');

  return withTransaction(async (client) => {
    const oldRes = await client.query('SELECT * FROM barcode_records WHERE id = $1 FOR UPDATE', [bid]);
    if (oldRes.rows.length === 0) throw new AppError(404, 'Barcode not found.');
    const old = oldRes.rows[0];
    if (old.status !== 'ACTIVE') throw new AppError(400, 'Only ACTIVE barcodes can be regenerated.');

    await client.query(
      "UPDATE barcode_records SET status = 'SUPERSEDED', regeneration_reason = $1 WHERE id = $2",
      [cleanReason, old.id]
    );

    const newVal = makeBarcodeValue(old.product_id, old.inventory_batch_id);
    const ins = await client.query(
      `INSERT INTO barcode_records (barcode_value, barcode_type, scope_type, product_id, inventory_batch_id, status, replaces_id, regeneration_reason, generated_by)
       VALUES ($1,$2,$3,$4,$5,'ACTIVE',$6,$7,$8)
       RETURNING id`,
      [newVal, old.barcode_type, old.scope_type, old.product_id, old.inventory_batch_id, old.id, cleanReason, user.id]
    );

    if (old.scope_type === 'BATCH' && old.inventory_batch_id) {
      await client.query('UPDATE inventory_batches SET barcode = $1 WHERE id = $2', [newVal, old.inventory_batch_id]);
    } else if (old.scope_type === 'PRODUCT') {
      await client.query('UPDATE products SET barcode = $1 WHERE id = $2', [newVal, old.product_id]);
    }

    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'BARCODE_REGENERATED',
      entityType: 'BARCODE',
      entityId: ins.rows[0].id,
      description: `Superseded ${old.barcode_value} with ${newVal}. Reason: ${cleanReason}`,
      ipAddress,
    }, client);

    const created = await fetchBarcodeRow(client.query.bind(client), 'br.id = $1', ins.rows[0].id);
    return buildLabelPayload(client.query.bind(client), created);
  });
}

async function getPrintHistory(barcodeId = null) {
  const params = [];
  let where = '';
  const bid = parsePositiveInt(barcodeId);
  if (bid) {
    params.push(bid);
    where = 'WHERE l.barcode_id = $1';
  }
  const res = await query(
    `SELECT l.*, br.barcode_value, p.product_name, p.product_code, ib.batch_number, u.full_name AS requested_by_name
     FROM barcode_print_logs l
     JOIN barcode_records br ON br.id = l.barcode_id
     JOIN products p ON p.id = l.product_id
     LEFT JOIN inventory_batches ib ON ib.id = l.inventory_batch_id
     JOIN users u ON u.id = l.requested_by
     ${where}
     ORDER BY l.requested_at DESC LIMIT 100`,
    params
  );
  return res.rows;
}

/**
 * Resolves either a batch-level barcode OR a product-level barcode/SKU.
 * Used by BOTH `/api/barcodes/lookup/:barcode`, Stock Transfers, and POS Billing.
 * Enforces branch-specific stock (NEVER leaks Central Kitchen stock into POS branches!).
 */
async function lookupBarcode(barcode, { branchId = null, forPos = false } = {}) {
  const clean = normalizeString(barcode);
  if (!clean) throw new AppError(400, 'Barcode is required.');

  // 1. Check authoritative barcode_records first (batch-specific resolution)
  const rec = await fetchBarcodeRow(query, 'br.barcode_value = $1', clean);
  if (rec) {
    if (rec.status !== 'ACTIVE') {
      throw new AppError(400, `Barcode "${clean}" is ${rec.status.toLowerCase()} and cannot be scanned.`);
    }
    if (!rec.product_active) {
      throw new AppError(400, `Product "${rec.product_name}" is inactive.`);
    }

    if (rec.scope_type === 'BATCH') {
      if (!rec.batch_active) {
        throw new AppError(400, `Batch "${rec.batch_number}" is inactive.`);
      }
      if (rec.batch_blocked) {
        throw new AppError(400, `Batch "${rec.batch_number}" is blocked/recalled${rec.batch_block_reason ? `: ${rec.batch_block_reason}` : ''}.`);
      }
      if (forPos && rec.best_before_date && formatDateYMD(rec.best_before_date) < formatDateYMD()) {
        throw new AppError(400, `Batch "${rec.batch_number}" expired on ${formatDateYMD(rec.best_before_date)} and cannot be sold.`);
      }
    }

    // Check stock strictly at requested branchId (if given)
    let stockQty = 0;
    if (branchId) {
      if (rec.scope_type === 'BATCH' && Number(rec.batch_branch_id) === Number(branchId)) {
        stockQty = Number(rec.quantity_on_hand || 0);
      } else if (rec.scope_type === 'BATCH') {
        // Batch physically lives at another location (e.g., Central Kitchen) — look up matching batch number at branchId
        const matchRes = await query(
          'SELECT quantity_on_hand FROM inventory_batches WHERE branch_id = $1 AND product_id = $2 AND batch_number = $3',
          [branchId, rec.product_id, rec.batch_number]
        );
        stockQty = matchRes.rows.length > 0 ? Number(matchRes.rows[0].quantity_on_hand) : 0;
      } else {
        const biRes = await query('SELECT quantity_on_hand FROM branch_inventory WHERE branch_id = $1 AND product_id = $2', [branchId, rec.product_id]);
        stockQty = biRes.rows.length > 0 ? Number(biRes.rows[0].quantity_on_hand) : 0;
      }
    } else if (rec.scope_type === 'BATCH') {
      stockQty = Number(rec.quantity_on_hand || 0);
    }

    return {
      matchType: rec.scope_type,
      id: rec.product_id,
      productId: rec.product_id,
      productCode: rec.product_code,
      barcode: rec.barcode_value,
      productName: rec.product_name,
      unit: rec.unit,
      sellingPrice: Number(rec.selling_price),
      mrp: rec.batch_mrp !== null ? Number(rec.batch_mrp) : (rec.product_mrp !== null ? Number(rec.product_mrp) : null),
      taxPercent: Number(rec.tax_percent),
      hsnSacCode: rec.hsn_sac_code,
      imageUrl: rec.image_url,
      trackInventory: rec.track_inventory,
      isActive: rec.product_active,
      categoryId: rec.category_id,
      categoryName: rec.category_name,
      brandId: rec.brand_id,
      brandName: rec.brand_name,
      batchId: rec.inventory_batch_id,
      batchNumber: rec.batch_number,
      batchBranchId: rec.batch_branch_id,
      batchBranchName: rec.branch_name,
      mfgDate: rec.mfg_date,
      bestBeforeDate: rec.best_before_date,
      stockQty,
    };
  }

  // 2. Fallback: product-level barcode or SKU (100% backwards-compatible with existing POS!)
  const prodRes = await query(
    `SELECT p.*, pc.category_name, br.brand_name, COALESCE(bi.quantity_on_hand, 0) AS stock_qty
     FROM products p
     LEFT JOIN product_categories pc ON pc.id = p.category_id
     LEFT JOIN brands br ON br.id = p.brand_id
     LEFT JOIN branch_inventory bi ON bi.product_id = p.id AND bi.branch_id = $2
     WHERE p.barcode = $1 OR LOWER(p.product_code) = LOWER($1)
     LIMIT 1`,
    [clean, branchId || null]
  );

  if (prodRes.rows.length === 0) {
    throw new AppError(404, `No product or batch found for barcode "${clean}".`);
  }
  const r = prodRes.rows[0];
  if (!r.is_active) {
    throw new AppError(400, `Product "${r.product_name}" is inactive and cannot be sold.`);
  }

  return {
    matchType: 'PRODUCT',
    id: r.id,
    productId: r.id,
    productCode: r.product_code,
    barcode: r.barcode,
    productName: r.product_name,
    unit: r.unit,
    sellingPrice: Number(r.selling_price),
    mrp: r.mrp !== null ? Number(r.mrp) : null,
    taxPercent: Number(r.tax_percent),
    hsnSacCode: r.hsn_sac_code,
    imageUrl: r.image_url,
    trackInventory: r.track_inventory,
    isActive: r.is_active,
    categoryId: r.category_id,
    categoryName: r.category_name,
    brandId: r.brand_id,
    brandName: r.brand_name,
    batchId: null,
    batchNumber: null,
    mfgDate: null,
    bestBeforeDate: null,
    stockQty: Number(r.stock_qty),
  };
}

module.exports = {
  getDashboard,
  listBarcodes,
  listBatchesForGeneration,
  getBarcodeById,
  generateBarcode,
  bulkGenerate,
  recordPrintRequest,
  regenerateBarcode,
  getPrintHistory,
  lookupBarcode,
};
