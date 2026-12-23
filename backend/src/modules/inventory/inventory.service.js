const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/errors');
const { roundMoney, roundQty, formatDateYMD } = require('../../utils/money');
const { nextSequenceNumber } = require('../../utils/sequences');
const { parsePositiveInt, normalizeString } = require('../../utils/validators');
const { logActivity } = require('../../utils/activityLogger');
const {
  postOpeningStockJournal,
  postStockAdjustmentJournal,
} = require('../../utils/accountingPoster');
const {
  canAccessAllBranches,
  assertBranchAccess,
  ensureBatch,
  applyStockMovement,
} = require('./stockEngine');

async function listLocations(user) {
  const conds = ['is_active = TRUE'];
  const params = [];
  if (!canAccessAllBranches(user)) {
    params.push(user.branchId);
    conds.push(`id = $${params.length}`);
  }
  const res = await query(
    `SELECT id, branch_code, branch_name, branch_type, invoice_prefix, address, state_name, state_code
     FROM branches WHERE ${conds.join(' AND ')}
     ORDER BY CASE branch_type WHEN 'PRODUCTION_KITCHEN' THEN 1 WHEN 'SALES' THEN 2 WHEN 'IN_TRANSIT' THEN 3 ELSE 4 END, branch_name ASC`,
    params
  );
  return res.rows.map((r) => ({
    id: r.id,
    branchCode: r.branch_code,
    branchName: r.branch_name,
    branchType: r.branch_type,
    invoicePrefix: r.invoice_prefix,
    address: r.address,
    stateName: r.state_name,
    stateCode: r.state_code,
  }));
}

async function listUoms() {
  const res = await query(
    `SELECT id, uom_code, uom_name, base_uom_code, conversion_factor, allows_decimal
     FROM units_of_measure WHERE is_active = TRUE ORDER BY id ASC`
  );
  return res.rows.map((r) => ({
    id: r.id,
    uomCode: r.uom_code,
    uomName: r.uom_name,
    baseUomCode: r.base_uom_code,
    conversionFactor: Number(r.conversion_factor),
    allowsDecimal: r.allows_decimal,
  }));
}

async function getSummary(user) {
  const branchFilter = !canAccessAllBranches(user) ? user.branchId : null;
  const prodStats = await query(`
    SELECT
      COUNT(*) FILTER (WHERE is_active = TRUE)::int AS total_products,
      COUNT(*) FILTER (WHERE is_active = TRUE AND item_type = 'RAW_MATERIAL')::int AS raw_materials,
      COUNT(*) FILTER (WHERE is_active = TRUE AND item_type = 'FINISHED_GOOD')::int AS finished_goods
    FROM products
  `);

  const params = [];
  let locCond = '';
  if (branchFilter) {
    params.push(branchFilter);
    locCond = `WHERE bi.branch_id = $1`;
  }
  const stockStats = await query(
    `
    SELECT
      COALESCE(SUM(bi.quantity_on_hand), 0) AS total_units,
      COALESCE(SUM(bi.quantity_on_hand * p.cost_price), 0) AS total_stock_value
    FROM branch_inventory bi
    JOIN products p ON p.id = bi.product_id
    ${locCond}
    `,
    params
  );

  const byLocRes = await query(
    `
    SELECT b.id, b.branch_code, b.branch_name, b.branch_type,
           COUNT(DISTINCT bi.product_id) FILTER (WHERE bi.quantity_on_hand > 0)::int AS sku_count,
           COALESCE(SUM(bi.quantity_on_hand), 0) AS total_qty,
           COALESCE(SUM(bi.quantity_on_hand * p.cost_price), 0) AS total_value
    FROM branches b
    LEFT JOIN branch_inventory bi ON bi.branch_id = b.id
    LEFT JOIN products p ON p.id = bi.product_id
    WHERE b.is_active = TRUE ${branchFilter ? 'AND b.id = $1' : ''}
    GROUP BY b.id, b.branch_code, b.branch_name, b.branch_type
    ORDER BY CASE b.branch_type WHEN 'PRODUCTION_KITCHEN' THEN 1 WHEN 'SALES' THEN 2 WHEN 'IN_TRANSIT' THEN 3 ELSE 4 END, b.branch_name ASC
    `,
    params
  );

  const lowStock = await getLowStockAlerts(user, {});
  const expiry = await getExpiryAlerts(user, { days: 30 });

  const recentMovRes = await query(
    `
    SELECT sm.id, sm.movement_type, sm.quantity_delta, sm.reference_type, sm.reference_id,
           sm.unit, sm.reason, sm.notes, sm.created_at,
           p.product_name, p.product_code, b.branch_name, ib.batch_number, u.full_name AS user_name
    FROM stock_movements sm
    JOIN products p ON p.id = sm.product_id
    JOIN branches b ON b.id = sm.branch_id
    LEFT JOIN inventory_batches ib ON ib.id = sm.batch_id
    LEFT JOIN users u ON u.id = sm.created_by
    ${branchFilter ? 'WHERE sm.branch_id = $1' : ''}
    ORDER BY sm.created_at DESC, sm.id DESC
    LIMIT 10
    `,
    params
  );

  const recentPurRes = await query(
    `
    SELECT pi.id, pi.invoice_number, pi.invoice_date, pi.total_amount, pi.status, s.supplier_name, b.branch_name
    FROM purchase_invoices pi
    JOIN suppliers s ON s.id = pi.supplier_id
    JOIN branches b ON b.id = pi.branch_id
    ${branchFilter ? 'WHERE pi.branch_id = $1' : ''}
    ORDER BY pi.created_at DESC
    LIMIT 6
    `,
    params
  );

  return {
    totalProducts: prodStats.rows[0].total_products,
    rawMaterials: prodStats.rows[0].raw_materials,
    finishedGoods: prodStats.rows[0].finished_goods,
    totalUnits: roundQty(stockStats.rows[0].total_units),
    totalStockValue: roundMoney(stockStats.rows[0].total_stock_value),
    lowStockCount: lowStock.length,
    expiredBatchCount: expiry.counts.expired,
    expiringBatchCount: expiry.counts.within30Days,
    locations: byLocRes.rows.map((r) => ({
      id: r.id,
      branchCode: r.branch_code,
      branchName: r.branch_name,
      branchType: r.branch_type,
      skuCount: r.sku_count,
      totalQty: roundQty(r.total_qty),
      totalValue: roundMoney(r.total_value),
    })),
    lowStockPreview: lowStock.slice(0, 6),
    expiryPreview: expiry.alerts.slice(0, 6),
    recentMovements: recentMovRes.rows.map((r) => ({
      id: r.id,
      movementType: r.movement_type,
      quantityDelta: Number(r.quantity_delta),
      referenceType: r.reference_type,
      referenceId: r.reference_id,
      unit: r.unit,
      notes: r.notes || r.reason,
      productName: r.product_name,
      productCode: r.product_code,
      branchName: r.branch_name,
      batchNumber: r.batch_number,
      userName: r.user_name,
      createdAt: r.created_at,
    })),
    recentPurchases: recentPurRes.rows.map((r) => ({
      id: r.id,
      invoiceNumber: r.invoice_number,
      invoiceDate: r.invoice_date,
      totalAmount: Number(r.total_amount),
      status: r.status,
      supplierName: r.supplier_name,
      branchName: r.branch_name,
    })),
  };
}

async function getBalances(user, filters = {}) {
  const conds = ['p.is_active = TRUE'];
  const params = [];

  const reqBranch = parsePositiveInt(filters.branch_id || filters.location_id);
  if (!canAccessAllBranches(user)) {
    if (reqBranch && reqBranch !== user.branchId) {
      throw new AppError(403, 'Access denied. You cannot view another location\'s inventory.');
    }
    params.push(user.branchId);
    conds.push(`bi.branch_id = $${params.length}`);
  } else if (reqBranch) {
    params.push(reqBranch);
    conds.push(`bi.branch_id = $${params.length}`);
  }

  if (filters.item_type) {
    params.push(String(filters.item_type).toUpperCase());
    conds.push(`p.item_type = $${params.length}`);
  }
  if (parsePositiveInt(filters.category_id)) {
    params.push(parsePositiveInt(filters.category_id));
    conds.push(`p.category_id = $${params.length}`);
  }
  if (parsePositiveInt(filters.brand_id)) {
    params.push(parsePositiveInt(filters.brand_id));
    conds.push(`p.brand_id = $${params.length}`);
  }
  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    const idx = params.length;
    conds.push(`(p.product_name ILIKE $${idx} OR p.product_code ILIKE $${idx} OR COALESCE(ib.batch_number,'') ILIKE $${idx} OR COALESCE(p.barcode,'') ILIKE $${idx})`);
  }

  const where = `WHERE ${conds.join(' AND ')}`;
  const includeBatches = filters.batch_view !== 'false';

  if (includeBatches) {
    const res = await query(
      `
      SELECT
        bi.branch_id, b.branch_name, b.branch_code, b.branch_type,
        p.id AS product_id, p.product_code, p.product_name, p.item_type, p.unit,
        pc.category_name, br.brand_name, p.cost_price, p.selling_price,
        COALESCE(bi.reorder_level, p.reorder_level) AS effective_reorder,
        bi.quantity_on_hand AS location_qty,
        ib.id AS batch_id, ib.batch_number, ib.barcode AS batch_barcode,
        ib.quantity_on_hand AS batch_qty, ib.unit_cost AS batch_cost,
        ib.mfg_date, ib.best_before_date, ib.mrp,
        CASE WHEN ib.best_before_date IS NOT NULL THEN (ib.best_before_date - CURRENT_DATE) ELSE NULL END AS days_to_expiry
      FROM branch_inventory bi
      JOIN branches b ON b.id = bi.branch_id
      JOIN products p ON p.id = bi.product_id
      LEFT JOIN product_categories pc ON pc.id = p.category_id
      LEFT JOIN brands br ON br.id = p.brand_id
      LEFT JOIN inventory_batches ib ON ib.branch_id = bi.branch_id AND ib.product_id = bi.product_id AND ib.quantity_on_hand > 0
      ${where}
      ORDER BY b.branch_name ASC, p.product_name ASC, ib.best_before_date ASC NULLS LAST
      LIMIT 500
      `,
      params
    );

    return res.rows.map((r) => {
      const qty = r.batch_id ? Number(r.batch_qty) : Number(r.location_qty);
      const unitCost = r.batch_id ? Number(r.batch_cost || r.cost_price) : Number(r.cost_price || 0);
      const days = r.days_to_expiry !== null ? Number(r.days_to_expiry) : null;
      let stockStatus = 'OK';
      if (days !== null && days < 0) stockStatus = 'EXPIRED';
      else if (qty <= 0) stockStatus = 'OUT_OF_STOCK';
      else if (Number(r.location_qty) <= Number(r.effective_reorder)) stockStatus = 'LOW_STOCK';
      else if (days !== null && days <= 7) stockStatus = 'EXPIRING_SOON';

      return {
        branchId: r.branch_id,
        branchName: r.branch_name,
        branchCode: r.branch_code,
        branchType: r.branch_type,
        productId: r.product_id,
        productCode: r.product_code,
        productName: r.product_name,
        itemType: r.item_type,
        categoryName: r.category_name,
        brandName: r.brand_name,
        unit: r.unit,
        batchId: r.batch_id,
        batchNumber: r.batch_number,
        batchBarcode: r.batch_barcode,
        quantity: roundQty(qty),
        locationQty: roundQty(r.location_qty),
        reorderLevel: roundQty(r.effective_reorder),
        unitCost: roundMoney(unitCost),
        stockValue: roundMoney(qty * unitCost),
        mfgDate: r.mfg_date,
        bestBeforeDate: r.best_before_date,
        daysToExpiry: days,
        stockStatus,
      };
    });
  }

  const res = await query(
    `
    SELECT bi.branch_id, b.branch_name, b.branch_code, p.id AS product_id,
           p.product_code, p.product_name, p.item_type, p.unit, pc.category_name, br.brand_name,
           bi.quantity_on_hand, bi.reserved_quantity, COALESCE(bi.reorder_level, p.reorder_level) AS effective_reorder,
           p.cost_price
    FROM branch_inventory bi
    JOIN branches b ON b.id = bi.branch_id
    JOIN products p ON p.id = bi.product_id
    LEFT JOIN product_categories pc ON pc.id = p.category_id
    LEFT JOIN brands br ON br.id = p.brand_id
    ${where}
    ORDER BY b.branch_name ASC, p.product_name ASC
    LIMIT 500
    `,
    params
  );

  return res.rows.map((r) => ({
    branchId: r.branch_id,
    branchName: r.branch_name,
    branchCode: r.branch_code,
    productId: r.product_id,
    productCode: r.product_code,
    productName: r.product_name,
    itemType: r.item_type,
    categoryName: r.category_name,
    brandName: r.brand_name,
    unit: r.unit,
    quantity: roundQty(r.quantity_on_hand),
    reservedQuantity: roundQty(r.reserved_quantity),
    reorderLevel: roundQty(r.effective_reorder),
    unitCost: roundMoney(r.cost_price),
    stockValue: roundMoney(Number(r.quantity_on_hand) * Number(r.cost_price)),
    stockStatus: Number(r.quantity_on_hand) <= 0 ? 'OUT_OF_STOCK' : Number(r.quantity_on_hand) <= Number(r.effective_reorder) ? 'LOW_STOCK' : 'OK',
  }));
}

async function listMovements(user, filters = {}) {
  const conds = [];
  const params = [];

  const reqBranch = parsePositiveInt(filters.branch_id || filters.location_id);
  if (!canAccessAllBranches(user)) {
    params.push(user.branchId);
    conds.push(`sm.branch_id = $${params.length}`);
  } else if (reqBranch) {
    params.push(reqBranch);
    conds.push(`sm.branch_id = $${params.length}`);
  }

  if (parsePositiveInt(filters.product_id)) {
    params.push(parsePositiveInt(filters.product_id));
    conds.push(`sm.product_id = $${params.length}`);
  }
  if (parsePositiveInt(filters.batch_id)) {
    params.push(parsePositiveInt(filters.batch_id));
    conds.push(`sm.batch_id = $${params.length}`);
  }
  if (filters.movement_type) {
    params.push(String(filters.movement_type).toUpperCase());
    conds.push(`sm.movement_type = $${params.length}`);
  }
  if (filters.from_date) {
    params.push(filters.from_date);
    conds.push(`DATE(sm.created_at) >= $${params.length}`);
  }
  if (filters.to_date) {
    params.push(filters.to_date);
    conds.push(`DATE(sm.created_at) <= $${params.length}`);
  }
  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    const idx = params.length;
    conds.push(`(p.product_name ILIKE $${idx} OR p.product_code ILIKE $${idx} OR COALESCE(ib.batch_number,'') ILIKE $${idx} OR sm.reference_type ILIKE $${idx} OR COALESCE(sm.notes,'') ILIKE $${idx})`);
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const page = Math.max(1, Number.parseInt(filters.page, 10) || 1);
  const limit = Math.min(500, Math.max(1, Number.parseInt(filters.limit, 10) || 50));
  const offset = (page - 1) * limit;

  const countRes = await query(
    `SELECT COUNT(*)::int AS total
     FROM stock_movements sm
     JOIN products p ON p.id = sm.product_id
     LEFT JOIN inventory_batches ib ON ib.id = sm.batch_id
     ${where}`,
    params
  );

  const listParams = [...params, limit, offset];
  const res = await query(
    `
    SELECT sm.*, p.product_code, p.product_name, p.unit AS product_unit,
           b.branch_name, sb.branch_name AS source_branch_name, db.branch_name AS destination_branch_name,
           ib.batch_number, u.full_name AS user_name
    FROM stock_movements sm
    JOIN products p ON p.id = sm.product_id
    JOIN branches b ON b.id = sm.branch_id
    LEFT JOIN branches sb ON sb.id = sm.source_branch_id
    LEFT JOIN branches db ON db.id = sm.destination_branch_id
    LEFT JOIN inventory_batches ib ON ib.id = sm.batch_id
    LEFT JOIN users u ON u.id = sm.created_by
    ${where}
    ORDER BY sm.created_at DESC, sm.id DESC
    LIMIT $${listParams.length - 1} OFFSET $${listParams.length}
    `,
    listParams
  );

  return {
    movements: res.rows.map((r) => {
      const delta = Number(r.quantity_delta);
      return {
        id: r.id,
        branchId: r.branch_id,
        branchName: r.branch_name,
        sourceBranchName: r.source_branch_name,
        destinationBranchName: r.destination_branch_name,
        productId: r.product_id,
        productCode: r.product_code,
        productName: r.product_name,
        batchId: r.batch_id,
        batchNumber: r.batch_number,
        movementType: r.movement_type,
        quantityIn: delta > 0 ? roundQty(delta) : 0,
        quantityOut: delta < 0 ? roundQty(Math.abs(delta)) : 0,
        quantityDelta: roundQty(delta),
        unit: r.unit || r.product_unit,
        referenceType: r.reference_type,
        referenceId: r.reference_id,
        reason: r.reason || r.notes,
        userName: r.user_name,
        createdAt: r.created_at,
      };
    }),
    pagination: {
      page,
      limit,
      total: countRes.rows[0].total,
      totalPages: Math.max(1, Math.ceil(countRes.rows[0].total / limit)),
    },
  };
}

async function getLowStockAlerts(user, filters = {}) {
  const conds = [
    'p.is_active = TRUE',
    'p.track_inventory = TRUE',
    "b.branch_type <> 'IN_TRANSIT'",
    'COALESCE(bi.reorder_level, p.reorder_level) > 0',
    'bi.quantity_on_hand <= COALESCE(bi.reorder_level, p.reorder_level)',
  ];
  const params = [];

  const reqBranch = parsePositiveInt(filters.branch_id || filters.location_id);
  if (!canAccessAllBranches(user)) {
    params.push(user.branchId);
    conds.push(`bi.branch_id = $${params.length}`);
  } else if (reqBranch) {
    params.push(reqBranch);
    conds.push(`bi.branch_id = $${params.length}`);
  }

  const res = await query(
    `
    SELECT bi.branch_id, b.branch_name, p.id AS product_id, p.product_code, p.product_name,
           p.item_type, p.unit, bi.quantity_on_hand,
           COALESCE(bi.reorder_level, p.reorder_level) AS reorder_level,
           COALESCE(p.max_stock, COALESCE(bi.reorder_level, p.reorder_level) * 2) AS target_stock
    FROM branch_inventory bi
    JOIN branches b ON b.id = bi.branch_id
    JOIN products p ON p.id = bi.product_id
    WHERE ${conds.join(' AND ')}
    ORDER BY (bi.quantity_on_hand - COALESCE(bi.reorder_level, p.reorder_level)) ASC, p.product_name ASC
    `,
    params
  );

  return res.rows.map((r) => {
    const onHand = roundQty(r.quantity_on_hand);
    const reorder = roundQty(r.reorder_level);
    const target = roundQty(r.target_stock);
    return {
      branchId: r.branch_id,
      branchName: r.branch_name,
      productId: r.product_id,
      productCode: r.product_code,
      productName: r.product_name,
      itemType: r.item_type,
      unit: r.unit,
      availableQty: onHand,
      reorderLevel: reorder,
      suggestedReorderQty: roundQty(Math.max(0, target - onHand)),
    };
  });
}

async function getExpiryAlerts(user, filters = {}) {
  const days = Math.max(1, Math.min(365, Number.parseInt(filters.days, 10) || 30));
  const conds = ['ib.quantity_on_hand > 0', 'ib.best_before_date IS NOT NULL', `(ib.best_before_date - CURRENT_DATE) <= $1`];
  const params = [days];

  const reqBranch = parsePositiveInt(filters.branch_id || filters.location_id);
  if (!canAccessAllBranches(user)) {
    params.push(user.branchId);
    conds.push(`ib.branch_id = $${params.length}`);
  } else if (reqBranch) {
    params.push(reqBranch);
    conds.push(`ib.branch_id = $${params.length}`);
  }

  const res = await query(
    `
    SELECT ib.*, p.product_code, p.product_name, p.unit, b.branch_name,
           (ib.best_before_date - CURRENT_DATE)::int AS days_remaining
    FROM inventory_batches ib
    JOIN products p ON p.id = ib.product_id
    JOIN branches b ON b.id = ib.branch_id
    WHERE ${conds.join(' AND ')}
    ORDER BY ib.best_before_date ASC, p.product_name ASC
    `,
    params
  );

  let expired = 0;
  let within7 = 0;
  let within15 = 0;
  let within30 = 0;

  const alerts = res.rows.map((r) => {
    const d = Number(r.days_remaining);
    let bucket = 'WITHIN_30';
    if (d < 0) {
      bucket = 'EXPIRED';
      expired += 1;
    } else if (d <= 7) {
      bucket = 'WITHIN_7';
      within7 += 1;
      within15 += 1;
      within30 += 1;
    } else if (d <= 15) {
      bucket = 'WITHIN_15';
      within15 += 1;
      within30 += 1;
    } else {
      within30 += 1;
    }
    return {
      batchId: r.id,
      batchNumber: r.batch_number,
      barcode: r.barcode,
      branchId: r.branch_id,
      branchName: r.branch_name,
      productId: r.product_id,
      productCode: r.product_code,
      productName: r.product_name,
      unit: r.unit,
      quantity: roundQty(r.quantity_on_hand),
      unitCost: roundMoney(r.unit_cost),
      valueAtRisk: roundMoney(Number(r.quantity_on_hand) * Number(r.unit_cost)),
      bestBeforeDate: r.best_before_date,
      daysRemaining: d,
      bucket,
    };
  });

  return {
    counts: { expired, within7Days: within7, within15Days: within15, within30Days: within30 },
    alerts,
  };
}

// ==================== OPENING STOCK ====================
async function createOpeningStock(user, body, ipAddress) {
  const branchId = parsePositiveInt(body.branch_id);
  assertBranchAccess(user, branchId);
  const items = Array.isArray(body.items) ? body.items : [];
  if (items.length === 0) throw new AppError(400, 'Add at least one opening stock item.');
  const postImmediately = Boolean(body.post_immediately);

  return withTransaction(async (client) => {
    const docNum = await nextSequenceNumber(client, 'OPEN_STOCK', 'OPS', 4);
    const ins = await client.query(
      `INSERT INTO opening_stock_documents (document_number, branch_id, opening_date, status, notes, created_by)
       VALUES ($1,$2,$3,'DRAFT',$4,$5) RETURNING *`,
      [docNum, branchId, normalizeString(body.opening_date) || formatDateYMD(), normalizeString(body.notes) || null, user.id]
    );
    const doc = ins.rows[0];
    let totalValue = 0;

    for (const raw of items) {
      const productId = parsePositiveInt(raw.product_id);
      const qty = roundQty(raw.quantity);
      const unitCost = roundMoney(raw.unit_cost ?? 0);
      if (!productId || qty <= 0) throw new AppError(400, 'Each opening stock line needs a valid product and positive quantity.');
      const prodRes = await client.query('SELECT * FROM products WHERE id = $1', [productId]);
      if (prodRes.rows.length === 0) throw new AppError(400, `Product ID ${productId} not found.`);
      const batchNo = normalizeString(raw.batch_number) || `OPEN-${docNum}-${productId}`;
      const lineValue = roundMoney(qty * unitCost);
      totalValue += lineValue;

      await client.query(
        `INSERT INTO opening_stock_items (document_id, product_id, batch_number, mfg_date, best_before_date, quantity, unit_cost, mrp, line_value)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          doc.id, productId, batchNo,
          normalizeString(raw.mfg_date) || formatDateYMD(),
          normalizeString(raw.best_before_date) || null,
          qty, unitCost,
          raw.mrp !== undefined && raw.mrp !== null && raw.mrp !== '' ? roundMoney(raw.mrp) : prodRes.rows[0].mrp,
          lineValue,
        ]
      );
    }

    await client.query('UPDATE opening_stock_documents SET total_value = $1 WHERE id = $2', [roundMoney(totalValue), doc.id]);

    if (postImmediately) {
      return postOpeningStockInternal(client, doc.id, user, ipAddress);
    }
    return getOpeningStockByIdWithClient(client.query.bind(client), doc.id);
  });
}

async function postOpeningStockInternal(client, docId, user, ipAddress) {
  const docRes = await client.query('SELECT * FROM opening_stock_documents WHERE id = $1 FOR UPDATE', [docId]);
  if (docRes.rows.length === 0) throw new AppError(404, 'Opening stock document not found.');
  const doc = docRes.rows[0];
  if (doc.status === 'POSTED') throw new AppError(409, 'Opening stock document is already posted.');

  const itemsRes = await client.query(
    `SELECT osi.*, p.unit, p.pack_size FROM opening_stock_items osi JOIN products p ON p.id = osi.product_id WHERE osi.document_id = $1`,
    [docId]
  );

  for (const it of itemsRes.rows) {
    const batch = await ensureBatch(client, {
      branchId: doc.branch_id,
      productId: it.product_id,
      batchNumber: it.batch_number,
      packSize: it.pack_size,
      mrp: it.mrp,
      unitCost: it.unit_cost,
      mfgDate: it.mfg_date,
      bestBeforeDate: it.best_before_date,
      sourceType: 'OPENING',
      sourceId: doc.id,
    });
    await client.query('UPDATE opening_stock_items SET batch_id = $1 WHERE id = $2', [batch.id, it.id]);
    await applyStockMovement(client, {
      branchId: doc.branch_id,
      productId: it.product_id,
      batchId: batch.id,
      movementType: 'OPENING',
      quantityDelta: Number(it.quantity),
      referenceType: 'OPENING_STOCK',
      referenceId: doc.id,
      unit: it.unit,
      reason: `Opening stock ${doc.document_number}`,
      notes: doc.notes,
      userId: user.id,
    });
  }

  let journalId = null;
  if (Number(doc.total_value) > 0) {
    const je = await postOpeningStockJournal(client, { doc, totalValue: Number(doc.total_value), userId: user.id });
    journalId = je?.id || null;
  }

  await client.query(
    "UPDATE opening_stock_documents SET status = 'POSTED', journal_entry_id = $1, posted_by = $2, posted_at = NOW() WHERE id = $3",
    [journalId, user.id, docId]
  );

  await logActivity({
    userId: user.id,
    actorUserId: user.id,
    activityType: 'OPENING_STOCK_POSTED',
    entityType: 'OPENING_STOCK',
    entityId: docId,
    description: `Posted opening stock ${doc.document_number} (value: ${Number(doc.total_value).toFixed(2)}).`,
    ipAddress,
  }, client);

  return getOpeningStockByIdWithClient(client.query.bind(client), docId);
}

async function postOpeningStock(docId, user, ipAddress) {
  const id = parsePositiveInt(docId);
  return withTransaction((client) => postOpeningStockInternal(client, id, user, ipAddress));
}

async function getOpeningStockByIdWithClient(exec, id) {
  const res = await exec(
    `SELECT d.*, b.branch_name, u.full_name AS created_by_name, je.journal_number
     FROM opening_stock_documents d
     JOIN branches b ON b.id = d.branch_id
     JOIN users u ON u.id = d.created_by
     LEFT JOIN journal_entries je ON je.id = d.journal_entry_id
     WHERE d.id = $1`,
    [id]
  );
  if (res.rows.length === 0) return null;
  const items = await exec(
    `SELECT i.*, p.product_code, p.product_name, p.unit FROM opening_stock_items i JOIN products p ON p.id = i.product_id WHERE i.document_id = $1 ORDER BY i.id ASC`,
    [id]
  );
  return { ...res.rows[0], total_value: Number(res.rows[0].total_value), items: items.rows };
}

async function listOpeningStock(user) {
  const conds = [];
  const params = [];
  if (!canAccessAllBranches(user)) {
    params.push(user.branchId);
    conds.push(`d.branch_id = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT d.*, b.branch_name, u.full_name AS created_by_name, je.journal_number,
            (SELECT COUNT(*)::int FROM opening_stock_items i WHERE i.document_id = d.id) AS item_count
     FROM opening_stock_documents d
     JOIN branches b ON b.id = d.branch_id
     JOIN users u ON u.id = d.created_by
     LEFT JOIN journal_entries je ON je.id = d.journal_entry_id
     ${where}
     ORDER BY d.created_at DESC LIMIT 100`,
    params
  );
  return res.rows.map((r) => ({
    id: r.id,
    documentNumber: r.document_number,
    branchName: r.branch_name,
    openingDate: r.opening_date,
    status: r.status,
    totalValue: Number(r.total_value),
    itemCount: r.item_count,
    journalNumber: r.journal_number,
    createdByName: r.created_by_name,
    postedAt: r.posted_at,
  }));
}

// ==================== ADJUSTMENTS / WASTAGE / STOCK COUNTS ====================
async function createAdjustment(user, body, forcedType = null, ipAddress = null) {
  const branchId = parsePositiveInt(body.branch_id);
  assertBranchAccess(user, branchId);
  const adjType = String(forcedType || body.adjustment_type || 'CORRECTION').toUpperCase();
  if (!['WASTAGE', 'SPOILAGE', 'DAMAGED', 'EXPIRED', 'STOCK_COUNT', 'CORRECTION'].includes(adjType)) {
    throw new AppError(400, 'Invalid adjustment type.');
  }
  const reason = normalizeString(body.reason);
  if (!reason) throw new AppError(400, 'Reason is required for every stock adjustment or wastage entry.');
  const items = Array.isArray(body.items) ? body.items : [];
  if (items.length === 0) throw new AppError(400, 'Add at least one item.');
  const autoApprove = Boolean(body.auto_approve) && (user.role === 'SUPER_ADMIN' || (user.permissions || []).includes('inventory:adjust'));

  return withTransaction(async (client) => {
    const prefix = adjType === 'WASTAGE' || adjType === 'SPOILAGE' ? 'WST' : adjType === 'STOCK_COUNT' ? 'CNT' : 'ADJ';
    const adjNum = await nextSequenceNumber(client, `STOCK_${prefix}`, prefix, 4);
    const ins = await client.query(
      `INSERT INTO stock_adjustments (adjustment_number, branch_id, adjustment_type, adjustment_date, reason, status, created_by)
       VALUES ($1,$2,$3,$4,$5,'DRAFT',$6) RETURNING *`,
      [adjNum, branchId, adjType, normalizeString(body.adjustment_date) || formatDateYMD(), reason, user.id]
    );
    const adj = ins.rows[0];
    let totalCostImpact = 0;

    for (const raw of items) {
      const productId = parsePositiveInt(raw.product_id);
      const batchId = parsePositiveInt(raw.batch_id);
      if (!productId) throw new AppError(400, 'Valid product is required.');

      const prodRes = await client.query('SELECT id, cost_price, product_name FROM products WHERE id = $1', [productId]);
      if (prodRes.rows.length === 0) throw new AppError(400, `Product ID ${productId} not found.`);

      let systemQty = 0;
      let unitCost = Number(prodRes.rows[0].cost_price || 0);
      if (batchId) {
        const bRes = await client.query('SELECT quantity_on_hand, unit_cost FROM inventory_batches WHERE id = $1 AND branch_id = $2 AND product_id = $3', [batchId, branchId, productId]);
        if (bRes.rows.length === 0) throw new AppError(400, 'Selected batch not found at this location.');
        systemQty = roundQty(bRes.rows[0].quantity_on_hand);
        if (Number(bRes.rows[0].unit_cost) > 0) unitCost = Number(bRes.rows[0].unit_cost);
      } else {
        const biRes = await client.query('SELECT quantity_on_hand FROM branch_inventory WHERE branch_id = $1 AND product_id = $2', [branchId, productId]);
        systemQty = biRes.rows.length > 0 ? roundQty(biRes.rows[0].quantity_on_hand) : 0;
      }

      let physicalQty;
      let diffQty;
      if (raw.physical_qty !== undefined && raw.physical_qty !== null && raw.physical_qty !== '') {
        physicalQty = roundQty(raw.physical_qty);
        if (physicalQty < 0) throw new AppError(400, 'Physical quantity cannot be negative.');
        diffQty = roundQty(physicalQty - systemQty);
      } else {
        const wastageQty = roundQty(raw.quantity || 0);
        if (wastageQty <= 0) throw new AppError(400, 'Quantity must be greater than zero.');
        diffQty = -wastageQty;
        physicalQty = roundQty(systemQty - wastageQty);
        if (physicalQty < 0) {
          throw new AppError(400, `Insufficient stock for "${prodRes.rows[0].product_name}". Available: ${systemQty}, Requested reduction: ${wastageQty}.`);
        }
      }

      const costImpact = roundMoney(diffQty * unitCost);
      totalCostImpact += costImpact;

      await client.query(
        `INSERT INTO stock_adjustment_items (adjustment_id, product_id, batch_id, system_qty, physical_qty, difference_qty, unit_cost, cost_impact, item_reason)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [adj.id, productId, batchId, systemQty, physicalQty, diffQty, roundMoney(unitCost), costImpact, normalizeString(raw.item_reason) || null]
      );
    }

    await client.query('UPDATE stock_adjustments SET total_cost_impact = $1 WHERE id = $2', [roundMoney(totalCostImpact), adj.id]);

    if (autoApprove) {
      return approveAdjustmentInternal(client, adj.id, user, ipAddress);
    }
    return getAdjustmentByIdWithClient(client.query.bind(client), adj.id);
  });
}

async function approveAdjustmentInternal(client, adjId, user, ipAddress) {
  const res = await client.query('SELECT * FROM stock_adjustments WHERE id = $1 FOR UPDATE', [adjId]);
  if (res.rows.length === 0) throw new AppError(404, 'Stock adjustment not found.');
  const adj = res.rows[0];
  if (adj.status === 'POSTED') throw new AppError(409, 'Adjustment is already posted.');
  if (adj.status === 'REJECTED') throw new AppError(400, 'Cannot approve a rejected adjustment.');

  const itemsRes = await client.query(
    `SELECT sai.*, p.unit FROM stock_adjustment_items sai JOIN products p ON p.id = sai.product_id WHERE sai.adjustment_id = $1`,
    [adjId]
  );

  const movType = ['WASTAGE', 'SPOILAGE', 'DAMAGED', 'EXPIRED'].includes(adj.adjustment_type)
    ? 'WASTAGE'
    : 'COUNT_CORRECTION';

  for (const it of itemsRes.rows) {
    if (Number(it.difference_qty) === 0) continue;
    await applyStockMovement(client, {
      branchId: adj.branch_id,
      productId: it.product_id,
      batchId: it.batch_id,
      movementType: movType,
      quantityDelta: Number(it.difference_qty),
      referenceType: 'STOCK_ADJUSTMENT',
      referenceId: adj.id,
      unit: it.unit,
      reason: adj.reason,
      notes: `${adj.adjustment_type} ${adj.adjustment_number}`,
      userId: user.id,
    });
  }

  let journalId = null;
  if (Number(adj.total_cost_impact) !== 0) {
    const je = await postStockAdjustmentJournal(client, {
      adjustment: adj,
      totalCostImpact: Number(adj.total_cost_impact),
      userId: user.id,
    });
    journalId = je?.id || null;
  }

  await client.query(
    "UPDATE stock_adjustments SET status = 'POSTED', journal_entry_id = $1, approved_by = $2, approved_at = NOW(), posted_at = NOW() WHERE id = $3",
    [journalId, user.id, adjId]
  );

  await logActivity({
    userId: user.id,
    actorUserId: user.id,
    activityType: `STOCK_${adj.adjustment_type}_POSTED`,
    entityType: 'STOCK_ADJUSTMENT',
    entityId: adjId,
    description: `Approved & posted ${adj.adjustment_number} (${adj.adjustment_type}), cost impact: ${Number(adj.total_cost_impact).toFixed(2)}.`,
    ipAddress,
  }, client);

  return getAdjustmentByIdWithClient(client.query.bind(client), adjId);
}

async function approveAdjustment(adjId, user, ipAddress) {
  const id = parsePositiveInt(adjId);
  return withTransaction((client) => approveAdjustmentInternal(client, id, user, ipAddress));
}

async function getAdjustmentByIdWithClient(exec, id) {
  const res = await exec(
    `SELECT a.*, b.branch_name, u.full_name AS created_by_name, ap.full_name AS approved_by_name, je.journal_number
     FROM stock_adjustments a
     JOIN branches b ON b.id = a.branch_id
     JOIN users u ON u.id = a.created_by
     LEFT JOIN users ap ON ap.id = a.approved_by
     LEFT JOIN journal_entries je ON je.id = a.journal_entry_id
     WHERE a.id = $1`,
    [id]
  );
  if (res.rows.length === 0) return null;
  const items = await exec(
    `SELECT i.*, p.product_code, p.product_name, p.unit, ib.batch_number
     FROM stock_adjustment_items i
     JOIN products p ON p.id = i.product_id
     LEFT JOIN inventory_batches ib ON ib.id = i.batch_id
     WHERE i.adjustment_id = $1 ORDER BY i.id ASC`,
    [id]
  );
  return { ...res.rows[0], total_cost_impact: Number(res.rows[0].total_cost_impact), items: items.rows };
}

async function listAdjustments(user, filters = {}) {
  const conds = [];
  const params = [];
  if (!canAccessAllBranches(user)) {
    params.push(user.branchId);
    conds.push(`a.branch_id = $${params.length}`);
  } else if (parsePositiveInt(filters.branch_id)) {
    params.push(parsePositiveInt(filters.branch_id));
    conds.push(`a.branch_id = $${params.length}`);
  }
  if (filters.adjustment_type) {
    params.push(String(filters.adjustment_type).toUpperCase());
    conds.push(`a.adjustment_type = $${params.length}`);
  } else if (filters.group === 'wastage') {
    conds.push(`a.adjustment_type IN ('WASTAGE','SPOILAGE','DAMAGED','EXPIRED')`);
  } else if (filters.group === 'counts') {
    conds.push(`a.adjustment_type IN ('STOCK_COUNT','CORRECTION')`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT a.*, b.branch_name, u.full_name AS created_by_name, je.journal_number,
            (SELECT COUNT(*)::int FROM stock_adjustment_items i WHERE i.adjustment_id = a.id) AS item_count
     FROM stock_adjustments a
     JOIN branches b ON b.id = a.branch_id
     JOIN users u ON u.id = a.created_by
     LEFT JOIN journal_entries je ON je.id = a.journal_entry_id
     ${where}
     ORDER BY a.created_at DESC LIMIT 100`,
    params
  );
  return res.rows.map((r) => ({
    id: r.id,
    adjustmentNumber: r.adjustment_number,
    branchName: r.branch_name,
    adjustmentType: r.adjustment_type,
    adjustmentDate: r.adjustment_date,
    reason: r.reason,
    status: r.status,
    totalCostImpact: Number(r.total_cost_impact),
    itemCount: r.item_count,
    journalNumber: r.journal_number,
    createdByName: r.created_by_name,
    postedAt: r.posted_at,
  }));
}

module.exports = {
  listLocations,
  listUoms,
  getSummary,
  getBalances,
  listMovements,
  getLowStockAlerts,
  getExpiryAlerts,
  createOpeningStock,
  postOpeningStock,
  listOpeningStock,
  createAdjustment,
  approveAdjustment,
  listAdjustments,
};
