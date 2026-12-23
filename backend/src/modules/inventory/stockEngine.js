/**
 * Central Stock Engine — Single authority for ALL inventory balance & batch updates.
 * Every call MUST run inside an active PostgreSQL transaction (`client`).
 */
const AppError = require('../../utils/errors');
const { roundQty, roundMoney } = require('../../utils/money');

function canAccessAllBranches(user) {
  const perms = new Set(user?.permissions || []);
  return perms.has('branch:access_all') || user?.role === 'SUPER_ADMIN';
}

function assertBranchAccess(user, branchId) {
  if (!branchId) throw new AppError(400, 'Location (branch) is required.');
  if (canAccessAllBranches(user)) return;
  if (Number(user.branchId) !== Number(branchId)) {
    throw new AppError(403, 'Access denied. You can only access inventory for your assigned location.');
  }
}

/**
 * Finds or creates a batch record in `inventory_batches` without changing quantity yet.
 */
async function ensureBatch(
  client,
  {
    branchId,
    productId,
    batchNumber,
    barcode = null,
    packSize = null,
    mrp = null,
    unitCost = 0,
    mfgDate = null,
    bestBeforeDate = null,
    sourceType = 'ADJUSTMENT',
    sourceId = null,
  }
) {
  const cleanBatch = String(batchNumber || 'DEFAULT').trim().toUpperCase();
  const existing = await client.query(
    `
    SELECT * FROM inventory_batches
    WHERE branch_id = $1 AND product_id = $2 AND batch_number = $3
    FOR UPDATE
    `,
    [branchId, productId, cleanBatch]
  );

  if (existing.rows.length > 0) {
    return existing.rows[0];
  }

  let finalBarcode = barcode ? String(barcode).trim() : null;
  if (!finalBarcode) {
    finalBarcode = `B${branchId}P${productId}${Date.now().toString(36).toUpperCase()}`.slice(0, 20);
  }

  const inserted = await client.query(
    `
    INSERT INTO inventory_batches (
      branch_id, product_id, batch_number, barcode, pack_size, mrp, unit_cost,
      mfg_date, best_before_date, quantity_on_hand, source_type, source_id
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, $10, $11)
    RETURNING *
    `,
    [
      branchId,
      productId,
      cleanBatch,
      finalBarcode,
      packSize,
      mrp !== null && mrp !== undefined && mrp !== '' ? roundMoney(mrp) : null,
      roundMoney(unitCost || 0),
      mfgDate || null,
      bestBeforeDate || null,
      sourceType,
      sourceId,
    ]
  );
  return inserted.rows[0];
}

/**
 * Atomically applies a stock delta to `branch_inventory`, optional `inventory_batches`,
 * and inserts an immutable audit row into `stock_movements`.
 * Row-level locking prevents concurrent overselling / negative balances.
 */
async function applyStockMovement(
  client,
  {
    branchId,
    productId,
    batchId = null,
    movementType,
    quantityDelta,
    referenceType,
    referenceId,
    sourceBranchId = null,
    destinationBranchId = null,
    unit = null,
    reason = null,
    notes = null,
    userId = null,
    allowNegative = false,
  }
) {
  const delta = roundQty(quantityDelta);
  if (delta === 0) return null;

  // Lock or create branch_inventory row
  let invRes = await client.query(
    `SELECT id, quantity_on_hand FROM branch_inventory WHERE branch_id = $1 AND product_id = $2 FOR UPDATE`,
    [branchId, productId]
  );
  if (invRes.rows.length === 0) {
    if (delta < 0 && !allowNegative) {
      throw new AppError(400, 'Insufficient stock at selected location (current balance: 0).');
    }
    invRes = await client.query(
      `
      INSERT INTO branch_inventory (branch_id, product_id, quantity_on_hand)
      VALUES ($1, $2, 0)
      ON CONFLICT (branch_id, product_id) DO UPDATE SET updated_at = NOW()
      RETURNING id, quantity_on_hand
      `,
      [branchId, productId]
    );
  }

  const currentOnHand = roundQty(invRes.rows[0].quantity_on_hand);
  const nextOnHand = roundQty(currentOnHand + delta);
  if (nextOnHand < 0 && !allowNegative) {
    throw new AppError(
      400,
      `Insufficient stock at location. Available: ${currentOnHand}, Requested change: ${delta}.`
    );
  }

  // If batchId is provided, lock and validate batch quantity too
  if (batchId) {
    const batchRes = await client.query(
      `SELECT id, batch_number, quantity_on_hand FROM inventory_batches WHERE id = $1 AND branch_id = $2 AND product_id = $3 FOR UPDATE`,
      [batchId, branchId, productId]
    );
    if (batchRes.rows.length === 0) {
      throw new AppError(400, 'Selected batch does not exist for this product and location.');
    }
    const batchQty = roundQty(batchRes.rows[0].quantity_on_hand);
    const nextBatchQty = roundQty(batchQty + delta);
    if (nextBatchQty < 0 && !allowNegative) {
      throw new AppError(
        400,
        `Insufficient stock in batch ${batchRes.rows[0].batch_number}. Available: ${batchQty}, Requested change: ${delta}.`
      );
    }
    await client.query(`UPDATE inventory_batches SET quantity_on_hand = $1 WHERE id = $2`, [
      nextBatchQty,
      batchId,
    ]);
  }

  await client.query(`UPDATE branch_inventory SET quantity_on_hand = $1 WHERE id = $2`, [
    nextOnHand,
    invRes.rows[0].id,
  ]);

  const movRes = await client.query(
    `
    INSERT INTO stock_movements (
      branch_id, product_id, batch_id, movement_type, quantity_delta,
      reference_type, reference_id, source_branch_id, destination_branch_id,
      unit, reason, notes, created_by
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
    RETURNING *
    `,
    [
      branchId,
      productId,
      batchId,
      movementType,
      delta,
      referenceType,
      referenceId,
      sourceBranchId || (delta < 0 ? branchId : null),
      destinationBranchId || (delta > 0 ? branchId : null),
      unit,
      reason,
      notes,
      userId,
    ]
  );

  return {
    movement: movRes.rows[0],
    previousQty: currentOnHand,
    newQty: nextOnHand,
  };
}

/**
 * Suggests non-expired batches in FEFO (First Expiry, First Out) order.
 */
async function getFefoBatches(client, { branchId, productId }) {
  const res = await client.query(
    `
    SELECT *
    FROM inventory_batches
    WHERE branch_id = $1
      AND product_id = $2
      AND is_active = TRUE
      AND quantity_on_hand > 0
      AND (best_before_date IS NULL OR best_before_date >= CURRENT_DATE)
    ORDER BY best_before_date ASC NULLS LAST, id ASC
    `,
    [branchId, productId]
  );
  return res.rows;
}

module.exports = {
  canAccessAllBranches,
  assertBranchAccess,
  ensureBatch,
  applyStockMovement,
  getFefoBatches,
};
