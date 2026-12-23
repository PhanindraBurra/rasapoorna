const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/errors');
const { roundMoney, roundQty, formatDateYMD } = require('../../utils/money');
const { nextSequenceNumber } = require('../../utils/sequences');
const { parsePositiveInt, normalizeString } = require('../../utils/validators');
const { logActivity } = require('../../utils/activityLogger');
const { postProductionJournal, reverseJournalBySource } = require('../../utils/accountingPoster');
const { ensureBatch, applyStockMovement, getFefoBatches } = require('../inventory/stockEngine');
const { fetchFullRecipe } = require('./recipes.service');
const { loadUomMap, convertQty } = require('./uomHelper');

function addDays(dateStr, days) {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + Number(days || 0));
  return formatDateYMD(d);
}

async function getCentralKitchenId(exec) {
  const res = await exec("SELECT id FROM branches WHERE branch_type = 'PRODUCTION_KITCHEN' AND is_active = TRUE LIMIT 1");
  if (res.rows.length === 0) throw new AppError(500, 'Central Kitchen location is not configured.');
  return res.rows[0].id;
}

/**
 * Computes scaled raw material requirements + live Central Kitchen non-expired batch availability.
 */
async function calculateRequirements(exec, { recipeId, plannedQty, branchId }) {
  const recipe = await fetchFullRecipe(exec, recipeId);
  if (!recipe) throw new AppError(404, 'Recipe not found.');
  const qty = roundQty(plannedQty);
  if (qty <= 0) throw new AppError(400, 'Planned quantity must be greater than zero.');

  const multiplier = qty / Number(recipe.standardBatchYield);
  let estimatedMaterialCost = 0;
  let hasShortage = false;

  const requirements = [];
  for (const ing of recipe.ingredients) {
    const reqRecipeUnit = roundQty(ing.requiredQty * multiplier);
    const reqStockUnit = roundQty(ing.stockQtyRequired * multiplier);

    const biRes = await exec(
      'SELECT COALESCE(quantity_on_hand, 0) AS qty FROM branch_inventory WHERE branch_id = $1 AND product_id = $2',
      [branchId, ing.rawMaterialId]
    );
    const totalOnHand = biRes.rows.length > 0 ? roundQty(biRes.rows[0].qty) : 0;

    // Non-expired FEFO batches for traceability & selection
    const batchRes = await exec(
      `SELECT id, batch_number, quantity_on_hand, unit_cost, best_before_date
       FROM inventory_batches
       WHERE branch_id = $1 AND product_id = $2 AND is_active = TRUE AND quantity_on_hand > 0
         AND (best_before_date IS NULL OR best_before_date >= CURRENT_DATE)
       ORDER BY best_before_date ASC NULLS LAST, id ASC`,
      [branchId, ing.rawMaterialId]
    );
    const availableUsable = batchRes.rows.length > 0
      ? roundQty(batchRes.rows.reduce((s, b) => s + Number(b.quantity_on_hand), 0))
      : totalOnHand;

    const shortage = roundQty(Math.max(0, reqStockUnit - availableUsable));
    if (shortage > 0) hasShortage = true;

    const estLineCost = roundMoney(reqStockUnit * ing.unitCost);
    estimatedMaterialCost += estLineCost;

    requirements.push({
      rawMaterialId: ing.rawMaterialId,
      rawMaterialCode: ing.rawMaterialCode,
      rawMaterialName: ing.rawMaterialName,
      recipeUnit: ing.unit,
      stockUnit: ing.stockUnit,
      conversionFactor: ing.conversionFactor,
      requiredRecipeQty: reqRecipeUnit,
      requiredStockQty: reqStockUnit,
      availableQty: availableUsable,
      shortageQty: shortage,
      unitCost: ing.unitCost,
      estimatedCost: estLineCost,
      availableBatches: batchRes.rows.map((b) => ({
        id: b.id,
        batchNumber: b.batch_number,
        quantityOnHand: roundQty(b.quantity_on_hand),
        unitCost: roundMoney(b.unit_cost),
        bestBeforeDate: b.best_before_date,
      })),
    });
  }

  return {
    recipe,
    plannedQty: qty,
    multiplier: Math.round(multiplier * 10000) / 10000,
    hasShortage,
    estimatedMaterialCost: roundMoney(estimatedMaterialCost),
    estimatedLabourCost: roundMoney(recipe.estimatedLabourCost * multiplier),
    estimatedOverheadCost: roundMoney(recipe.estimatedOverheadCost * multiplier),
    estimatedTotalCost: roundMoney(
      estimatedMaterialCost + (recipe.estimatedLabourCost + recipe.estimatedOverheadCost) * multiplier
    ),
    requirements,
  };
}

async function fetchFullOrder(exec, orderId) {
  const res = await exec(
    `SELECT o.*, p.product_code, p.product_name, p.unit, p.shelf_life_days,
            r.recipe_code, r.recipe_name, r.yield_unit, b.branch_name,
            cu.full_name AS created_by_name, au.full_name AS approved_by_name,
            su.full_name AS started_by_name
     FROM production_orders o
     JOIN products p ON p.id = o.finished_product_id
     JOIN recipes r ON r.id = o.recipe_id
     JOIN branches b ON b.id = o.branch_id
     JOIN users cu ON cu.id = o.created_by
     LEFT JOIN users au ON au.id = o.approved_by
     LEFT JOIN users su ON su.id = o.started_by
     WHERE o.id = $1`,
    [orderId]
  );
  if (res.rows.length === 0) return null;
  const o = res.rows[0];
  const reqs = await calculateRequirements(exec, {
    recipeId: o.recipe_id,
    plannedQty: o.planned_qty,
    branchId: o.branch_id,
  });
  const batchesRes = await exec(
    'SELECT id, batch_number, mfg_date, best_before_date, actual_qty, accepted_qty, rejected_qty, total_cost, cost_per_unit, status FROM production_batches WHERE production_order_id = $1 ORDER BY id DESC',
    [orderId]
  );

  return {
    id: o.id,
    orderNumber: o.order_number,
    productionDate: o.production_date,
    finishedProductId: o.finished_product_id,
    productCode: o.product_code,
    productName: o.product_name,
    unit: o.unit,
    shelfLifeDays: o.shelf_life_days,
    recipeId: o.recipe_id,
    recipeCode: o.recipe_code,
    recipeName: o.recipe_name,
    recipeVersion: o.recipe_version,
    plannedQty: Number(o.planned_qty),
    plannedYield: Number(o.planned_yield),
    branchId: o.branch_id,
    branchName: o.branch_name,
    priority: o.priority,
    status: o.status,
    remarks: o.remarks,
    createdByName: o.created_by_name,
    approvedByName: o.approved_by_name,
    approvedAt: o.approved_at,
    startedByName: o.started_by_name,
    startedAt: o.started_at,
    cancelReason: o.cancel_reason,
    createdAt: o.created_at,
    materialPlan: reqs,
    batches: batchesRes.rows,
  };
}

async function listOrders(filters = {}) {
  const conds = [];
  const params = [];
  if (filters.status) { params.push(String(filters.status).toUpperCase()); conds.push(`o.status = $${params.length}`); }
  if (parsePositiveInt(filters.finished_product_id)) { params.push(parsePositiveInt(filters.finished_product_id)); conds.push(`o.finished_product_id = $${params.length}`); }
  if (filters.from_date) { params.push(filters.from_date); conds.push(`o.production_date >= $${params.length}`); }
  if (filters.to_date) { params.push(filters.to_date); conds.push(`o.production_date <= $${params.length}`); }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT o.*, p.product_code, p.product_name, p.unit, r.recipe_code, r.recipe_name,
            b.branch_name, cu.full_name AS created_by_name
     FROM production_orders o
     JOIN products p ON p.id = o.finished_product_id
     JOIN recipes r ON r.id = o.recipe_id
     JOIN branches b ON b.id = o.branch_id
     JOIN users cu ON cu.id = o.created_by
     ${where}
     ORDER BY o.production_date DESC, o.id DESC LIMIT 100`,
    params
  );
  return res.rows.map((o) => ({
    id: o.id,
    orderNumber: o.order_number,
    productionDate: o.production_date,
    productCode: o.product_code,
    productName: o.product_name,
    unit: o.unit,
    recipeCode: o.recipe_code,
    recipeName: o.recipe_name,
    recipeVersion: o.recipe_version,
    plannedQty: Number(o.planned_qty),
    branchName: o.branch_name,
    priority: o.priority,
    status: o.status,
    createdByName: o.created_by_name,
    createdAt: o.created_at,
  }));
}

async function getOrderById(id) {
  const oid = parsePositiveInt(id);
  if (!oid) throw new AppError(400, 'Invalid production order ID.');
  const order = await fetchFullOrder(query, oid);
  if (!order) throw new AppError(404, 'Production order not found.');
  return order;
}

async function createOrder(body, user, ipAddress) {
  const recipeId = parsePositiveInt(body.recipe_id);
  const plannedQty = roundQty(body.planned_qty);
  if (!recipeId || plannedQty <= 0) {
    throw new AppError(400, 'Recipe and positive planned quantity are required.');
  }

  return withTransaction(async (client) => {
    const recRes = await client.query('SELECT * FROM recipes WHERE id = $1', [recipeId]);
    if (recRes.rows.length === 0) throw new AppError(404, 'Recipe not found.');
    const recipe = recRes.rows[0];
    if (!recipe.is_active) throw new AppError(400, 'Cannot create an order from an inactive/archived recipe.');

    const branchId = parsePositiveInt(body.branch_id) || (await getCentralKitchenId(client.query.bind(client)));
    const orderNumber = await nextSequenceNumber(client, 'PROD_ORDER', 'PO', 4);
    const priority = ['LOW', 'NORMAL', 'HIGH', 'URGENT'].includes(String(body.priority || 'NORMAL').toUpperCase())
      ? String(body.priority || 'NORMAL').toUpperCase()
      : 'NORMAL';

    const ins = await client.query(
      `INSERT INTO production_orders (
         order_number, production_date, finished_product_id, recipe_id, recipe_version,
         planned_qty, planned_yield, branch_id, priority, status, remarks, created_by
       )
       VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,'DRAFT',$9,$10)
       RETURNING id`,
      [
        orderNumber,
        normalizeString(body.production_date) || formatDateYMD(),
        recipe.finished_product_id,
        recipe.id,
        recipe.version_number,
        plannedQty,
        branchId,
        priority,
        normalizeString(body.remarks) || null,
        user.id,
      ]
    );

    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'PRODUCTION_ORDER_CREATED',
      entityType: 'PRODUCTION_ORDER',
      entityId: ins.rows[0].id,
      description: `Created production order ${orderNumber} (${plannedQty} ${recipe.yield_unit}).`,
      ipAddress,
    }, client);

    return fetchFullOrder(client.query.bind(client), ins.rows[0].id);
  });
}

async function approveOrder(id, body, user, ipAddress) {
  const oid = parsePositiveInt(id);
  return withTransaction(async (client) => {
    const res = await client.query('SELECT * FROM production_orders WHERE id = $1 FOR UPDATE', [oid]);
    if (res.rows.length === 0) throw new AppError(404, 'Production order not found.');
    const o = res.rows[0];
    if (!['DRAFT', 'PENDING_APPROVAL'].includes(o.status)) {
      throw new AppError(400, `Cannot approve production order in ${o.status} status.`);
    }

    const reqs = await calculateRequirements(client.query.bind(client), {
      recipeId: o.recipe_id,
      plannedQty: o.planned_qty,
      branchId: o.branch_id,
    });
    if (reqs.hasShortage && !body?.allow_shortage) {
      const shortList = reqs.requirements
        .filter((r) => r.shortageQty > 0)
        .map((r) => `${r.rawMaterialName}: short ${r.shortageQty} ${r.stockUnit}`)
        .join(', ');
      throw new AppError(400, `Insufficient raw materials at Central Kitchen — ${shortList}.`);
    }

    await client.query(
      "UPDATE production_orders SET status = 'APPROVED', approved_by = $1, approved_at = NOW(), approval_remarks = $2 WHERE id = $3",
      [user.id, normalizeString(body?.remarks) || null, oid]
    );
    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'PRODUCTION_ORDER_APPROVED',
      entityType: 'PRODUCTION_ORDER',
      entityId: oid,
      description: `Approved production order ${o.order_number}.`,
      ipAddress,
    }, client);

    return fetchFullOrder(client.query.bind(client), oid);
  });
}

async function startOrder(id, user, ipAddress) {
  const oid = parsePositiveInt(id);
  return withTransaction(async (client) => {
    const res = await client.query('SELECT * FROM production_orders WHERE id = $1 FOR UPDATE', [oid]);
    if (res.rows.length === 0) throw new AppError(404, 'Production order not found.');
    const o = res.rows[0];
    if (o.status !== 'APPROVED') {
      throw new AppError(400, 'Only APPROVED production orders can be started.');
    }
    await client.query(
      "UPDATE production_orders SET status = 'IN_PROGRESS', started_by = $1, started_at = NOW() WHERE id = $2",
      [user.id, oid]
    );
    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'PRODUCTION_STARTED',
      entityType: 'PRODUCTION_ORDER',
      entityId: oid,
      description: `Started production order ${o.order_number}.`,
      ipAddress,
    }, client);
    return fetchFullOrder(client.query.bind(client), oid);
  });
}

async function cancelOrder(id, reason, user, ipAddress) {
  const oid = parsePositiveInt(id);
  const cleanReason = normalizeString(reason);
  if (!cleanReason) throw new AppError(400, 'Cancellation reason is required.');
  return withTransaction(async (client) => {
    const res = await client.query('SELECT * FROM production_orders WHERE id = $1 FOR UPDATE', [oid]);
    if (res.rows.length === 0) throw new AppError(404, 'Production order not found.');
    const o = res.rows[0];
    if (['COMPLETED', 'PARTIALLY_COMPLETED', 'CANCELLED'].includes(o.status)) {
      throw new AppError(400, `Cannot cancel order in ${o.status} status. Reverse the completed batch instead.`);
    }
    await client.query(
      "UPDATE production_orders SET status = 'CANCELLED', cancel_reason = $1, cancelled_by = $2, cancelled_at = NOW() WHERE id = $3",
      [cleanReason, user.id, oid]
    );
    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'PRODUCTION_ORDER_CANCELLED',
      entityType: 'PRODUCTION_ORDER',
      entityId: oid,
      description: `Cancelled order ${o.order_number}. Reason: ${cleanReason}`,
      ipAddress,
    }, client);
    return fetchFullOrder(client.query.bind(client), oid);
  });
}

/**
 * ATOMIC PRODUCTION EXECUTION:
 *  1. Locks order & checks idempotency (prevents duplicate completion!)
 *  2. Deducts raw materials (FEFO batch or selected source_batch_id) via central `stockEngine`
 *  3. Creates finished-good `inventory_batches` row (with Code-128 barcode, mfg/best-before, unit cost)
 *  4. Adds ONLY accepted quantity to Central Kitchen stock (rejected qty recorded separately, NEVER added to saleable stock!)
 *  5. Saves cost snapshot & optional valuation-transfer journal entry (per `company_profile` policy)
 */
async function completeOrder(orderId, body, user, ipAddress) {
  const oid = parsePositiveInt(orderId);
  const idempotencyKey = normalizeString(body.idempotency_key) || null;

  return withTransaction(async (client) => {
    if (idempotencyKey) {
      const dup = await client.query('SELECT id FROM production_batches WHERE idempotency_key = $1', [idempotencyKey]);
      if (dup.rows.length > 0) {
        return fetchFullBatch(client.query.bind(client), dup.rows[0].id);
      }
    }

    const oRes = await client.query('SELECT * FROM production_orders WHERE id = $1 FOR UPDATE', [oid]);
    if (oRes.rows.length === 0) throw new AppError(404, 'Production order not found.');
    const order = oRes.rows[0];
    if (!['APPROVED', 'IN_PROGRESS'].includes(order.status)) {
      throw new AppError(400, `Cannot complete production order in ${order.status} status.`);
    }

    const prodRes = await client.query('SELECT * FROM products WHERE id = $1', [order.finished_product_id]);
    const fgProduct = prodRes.rows[0];
    const reqPlan = await calculateRequirements(client.query.bind(client), {
      recipeId: order.recipe_id,
      plannedQty: order.planned_qty,
      branchId: order.branch_id,
    });

    const mfgDate = normalizeString(body.mfg_date) || formatDateYMD();
    const defaultBb = fgProduct.shelf_life_days ? addDays(mfgDate, fgProduct.shelf_life_days) : null;
    const bestBeforeDate = body.best_before_date !== undefined ? (normalizeString(body.best_before_date) || null) : defaultBb;
    const expiryDate = normalizeString(body.expiry_date) || null;

    if (bestBeforeDate && bestBeforeDate < mfgDate) {
      throw new AppError(400, 'Best-before date cannot be earlier than manufacturing date.');
    }
    if (expiryDate && expiryDate < mfgDate) {
      throw new AppError(400, 'Expiry date cannot be earlier than manufacturing date.');
    }

    const actualQty = roundQty(body.actual_qty ?? order.planned_qty);
    const rejectedQty = roundQty(body.rejected_qty ?? 0);
    const acceptedQty = roundQty(
      body.accepted_qty !== undefined && body.accepted_qty !== ''
        ? body.accepted_qty
        : Math.max(0, actualQty - rejectedQty)
    );
    if (actualQty < 0 || rejectedQty < 0 || acceptedQty < 0) {
      throw new AppError(400, 'Production quantities cannot be negative.');
    }
    if (roundQty(acceptedQty + rejectedQty) > actualQty) {
      throw new AppError(400, 'Accepted + rejected quantity cannot exceed actual produced quantity.');
    }

    const labourCost = roundMoney(body.labour_cost !== undefined ? body.labour_cost : reqPlan.estimatedLabourCost);
    const overheadCost = roundMoney(body.overhead_cost !== undefined ? body.overhead_cost : reqPlan.estimatedOverheadCost);

    const uomMap = await loadUomMap(client.query.bind(client));
    const customConsumptions = Array.isArray(body.consumptions) && body.consumptions.length > 0 ? body.consumptions : null;

    const batchNumber = normalizeString(body.batch_number) || (await nextSequenceNumber(client, 'PROD_BATCH', 'PRD', 4));

    // Create production_batches header first (updated with final costs after consumption)
    const pbIns = await client.query(
      `INSERT INTO production_batches (
         batch_number, production_order_id, finished_product_id, recipe_id, recipe_version,
         branch_id, mfg_date, best_before_date, expiry_date,
         planned_qty, actual_qty, accepted_qty, rejected_qty, unit,
         planned_material_cost, actual_material_cost, labour_cost, overhead_cost, total_cost, cost_per_unit,
         rejection_reason, remarks, status, idempotency_key, created_by, completed_by
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,0,$16,$17,0,0,$18,$19,'COMPLETED',$20,$21,$22)
       RETURNING *`,
      [
        batchNumber, order.id, order.finished_product_id, order.recipe_id, order.recipe_version,
        order.branch_id, mfgDate, bestBeforeDate, expiryDate,
        order.planned_qty, actualQty, acceptedQty, rejectedQty, fgProduct.unit,
        reqPlan.estimatedMaterialCost, labourCost, overheadCost,
        normalizeString(body.rejection_reason) || null,
        normalizeString(body.remarks) || null,
        idempotencyKey, order.created_by, user.id,
      ]
    );
    const prodBatch = pbIns.rows[0];

    // Deduct raw materials atomically via central stockEngine
    let actualMaterialCost = 0;
    const planMap = new Map(reqPlan.requirements.map((r) => [r.rawMaterialId, r]));
    const rowsToConsume = customConsumptions
      ? customConsumptions
      : reqPlan.requirements.map((r) => ({
          raw_material_id: r.rawMaterialId,
          actual_qty: r.requiredStockQty,
          unit: r.stockUnit,
          wastage_qty: 0,
        }));

    for (const c of rowsToConsume) {
      const rmId = parsePositiveInt(c.raw_material_id);
      if (!rmId) throw new AppError(400, 'Invalid raw material ID in consumption list.');
      const plan = planMap.get(rmId);
      const rmRes = await client.query('SELECT * FROM products WHERE id = $1', [rmId]);
      if (rmRes.rows.length === 0) throw new AppError(400, `Raw material ID ${rmId} not found.`);
      const rm = rmRes.rows[0];

      const consUnit = normalizeString(c.unit || rm.unit).toUpperCase();
      const actualConsQty = roundQty(c.actual_qty ?? 0);
      const wastageQty = roundQty(c.wastage_qty ?? 0);
      if (actualConsQty < 0 || wastageQty < 0) {
        throw new AppError(400, 'Material consumption and wastage quantities cannot be negative.');
      }
      const stockDeductQty = convertQty(actualConsQty + wastageQty, consUnit, rm.unit, uomMap);
      if (stockDeductQty <= 0) continue;

      let chosenBatchId = parsePositiveInt(c.source_batch_id);
      let unitCost = roundMoney(rm.cost_price || 0);

      if (chosenBatchId) {
        const bRes = await client.query(
          'SELECT id, unit_cost, best_before_date FROM inventory_batches WHERE id = $1 AND branch_id = $2 AND product_id = $3 FOR UPDATE',
          [chosenBatchId, order.branch_id, rmId]
        );
        if (bRes.rows.length === 0) {
          throw new AppError(400, `Selected source batch for "${rm.product_name}" not found at Central Kitchen.`);
        }
        if (bRes.rows[0].best_before_date && formatDateYMD(bRes.rows[0].best_before_date) < mfgDate) {
          throw new AppError(400, `Cannot consume expired raw material batch for "${rm.product_name}".`);
        }
        if (Number(bRes.rows[0].unit_cost) > 0) unitCost = roundMoney(bRes.rows[0].unit_cost);
      } else {
        // Auto-pick earliest non-expired FEFO batch if one covers the full quantity
        const fefo = await getFefoBatches(client, { branchId: order.branch_id, productId: rmId });
        if (fefo.length > 0 && Number(fefo[0].quantity_on_hand) >= stockDeductQty) {
          chosenBatchId = fefo[0].id;
          if (Number(fefo[0].unit_cost) > 0) unitCost = roundMoney(fefo[0].unit_cost);
        }
      }

      await applyStockMovement(client, {
        branchId: order.branch_id,
        productId: rmId,
        batchId: chosenBatchId || null,
        movementType: 'PRODUCTION_CONSUME',
        quantityDelta: -stockDeductQty,
        referenceType: 'PRODUCTION_BATCH',
        referenceId: prodBatch.id,
        unit: rm.unit,
        reason: `Consumed for ${batchNumber}`,
        notes: normalizeString(c.remarks) || null,
        userId: user.id,
      });

      const lineCost = roundMoney(stockDeductQty * unitCost);
      actualMaterialCost += lineCost;

      await client.query(
        `INSERT INTO production_batch_consumptions (
           production_batch_id, raw_material_id, source_branch_id, source_batch_id,
           planned_qty, actual_qty, wastage_qty, unit, stock_unit, stock_deducted_qty,
           unit_cost, total_cost, remarks, recorded_by
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          prodBatch.id,
          rmId,
          order.branch_id,
          chosenBatchId || null,
          plan ? plan.requiredStockQty : 0,
          actualConsQty,
          wastageQty,
          consUnit,
          rm.unit,
          stockDeductQty,
          unitCost,
          lineCost,
          normalizeString(c.remarks) || null,
          user.id,
        ]
      );
    }

    actualMaterialCost = roundMoney(actualMaterialCost);
    const totalCost = roundMoney(actualMaterialCost + labourCost + overheadCost);
    const costPerUnit = acceptedQty > 0 ? Math.round((totalCost / acceptedQty) * 10000) / 10000 : 0;

    // Add ONLY accepted finished goods quantity to Central Kitchen inventory batch
    let fgInvBatchId = null;
    if (acceptedQty > 0) {
      const compactBarcode = `PRD${batchNumber.replace(/[^A-Z0-9]/g, '').slice(-10)}${fgProduct.id}`.slice(0, 18);
      const fgBatch = await ensureBatch(client, {
        branchId: order.branch_id,
        productId: order.finished_product_id,
        batchNumber,
        barcode: compactBarcode,
        packSize: fgProduct.pack_size,
        mrp: fgProduct.mrp,
        unitCost: roundMoney(costPerUnit),
        mfgDate,
        bestBeforeDate,
        sourceType: 'PRODUCTION',
        sourceId: prodBatch.id,
      });
      fgInvBatchId = fgBatch.id;

      await applyStockMovement(client, {
        branchId: order.branch_id,
        productId: order.finished_product_id,
        batchId: fgBatch.id,
        movementType: 'PRODUCTION_OUTPUT',
        quantityDelta: acceptedQty,
        referenceType: 'PRODUCTION_BATCH',
        referenceId: prodBatch.id,
        unit: fgProduct.unit,
        reason: `Production output ${batchNumber}`,
        notes: rejectedQty > 0 ? `${rejectedQty} ${fgProduct.unit} rejected` : null,
        userId: user.id,
      });
    }

    // Optional configurable accounting journal posting
    const compRes = await client.query('SELECT production_journal_enabled, production_capitalise_overheads FROM company_profile WHERE id = 1');
    const journalEnabled = compRes.rows[0]?.production_journal_enabled !== false;
    const capitaliseOh = Boolean(compRes.rows[0]?.production_capitalise_overheads);

    let journalId = null;
    if (journalEnabled && (actualMaterialCost > 0 || (capitaliseOh && (labourCost + overheadCost) > 0))) {
      const je = await postProductionJournal(client, {
        batch: { ...prodBatch, actual_material_cost: actualMaterialCost, labour_cost: labourCost, overhead_cost: overheadCost },
        capitaliseOverheads: capitaliseOh,
        userId: user.id,
      });
      journalId = je?.id || null;
    }

    await client.query(
      `UPDATE production_batches
       SET inventory_batch_id = $1, actual_material_cost = $2, total_cost = $3, cost_per_unit = $4, journal_entry_id = $5
       WHERE id = $6`,
      [fgInvBatchId, actualMaterialCost, totalCost, costPerUnit, journalId, prodBatch.id]
    );

    const nextOrderStatus = acceptedQty >= Number(order.planned_qty) ? 'COMPLETED' : 'PARTIALLY_COMPLETED';
    await client.query('UPDATE production_orders SET status = $1 WHERE id = $2', [nextOrderStatus, order.id]);

    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'PRODUCTION_COMPLETED',
      entityType: 'PRODUCTION_BATCH',
      entityId: prodBatch.id,
      description: `Completed batch ${batchNumber} (${acceptedQty} accepted, ${rejectedQty} rejected, cost ${totalCost.toFixed(2)}).`,
      ipAddress,
    }, client);

    return fetchFullBatch(client.query.bind(client), prodBatch.id);
  });
}

async function reverseBatch(batchId, reason, user, ipAddress) {
  const bid = parsePositiveInt(batchId);
  const cleanReason = normalizeString(reason);
  if (!cleanReason) throw new AppError(400, 'Reversal reason is required.');

  return withTransaction(async (client) => {
    const bRes = await client.query('SELECT * FROM production_batches WHERE id = $1 FOR UPDATE', [bid]);
    if (bRes.rows.length === 0) throw new AppError(404, 'Production batch not found.');
    const b = bRes.rows[0];
    if (b.status === 'REVERSED') throw new AppError(409, 'Production batch is already reversed.');

    // Deduct finished goods back out (fails if already sold/transferred!)
    if (Number(b.accepted_qty) > 0 && b.inventory_batch_id) {
      await applyStockMovement(client, {
        branchId: b.branch_id,
        productId: b.finished_product_id,
        batchId: b.inventory_batch_id,
        movementType: 'ADJUSTMENT',
        quantityDelta: -Number(b.accepted_qty),
        referenceType: 'PRODUCTION_REVERSAL',
        referenceId: b.id,
        unit: b.unit,
        reason: `Reversed batch ${b.batch_number}: ${cleanReason}`,
        userId: user.id,
      });
    }

    // Restore consumed raw materials back to their exact source batches
    const consRes = await client.query('SELECT * FROM production_batch_consumptions WHERE production_batch_id = $1', [b.id]);
    for (const c of consRes.rows) {
      await applyStockMovement(client, {
        branchId: c.source_branch_id,
        productId: c.raw_material_id,
        batchId: c.source_batch_id,
        movementType: 'ADJUSTMENT',
        quantityDelta: Number(c.stock_deducted_qty),
        referenceType: 'PRODUCTION_REVERSAL',
        referenceId: b.id,
        unit: c.stock_unit,
        reason: `Restored RM from reversed batch ${b.batch_number}`,
        userId: user.id,
      });
    }

    if (b.journal_entry_id) {
      await reverseJournalBySource(client, {
        sourceType: 'PRODUCTION_BATCH',
        sourceId: b.id,
        reason: `Batch reversed: ${cleanReason}`,
        userId: user.id,
      });
    }

    await client.query(
      "UPDATE production_batches SET status = 'REVERSED', reversed_by = $1, reversed_at = NOW(), reversal_reason = $2 WHERE id = $3",
      [user.id, cleanReason, b.id]
    );
    await client.query("UPDATE production_orders SET status = 'CANCELLED', cancel_reason = $1 WHERE id = $2", [cleanReason, b.production_order_id]);

    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'PRODUCTION_BATCH_REVERSED',
      entityType: 'PRODUCTION_BATCH',
      entityId: b.id,
      description: `Reversed batch ${b.batch_number}. Reason: ${cleanReason}`,
      ipAddress,
    }, client);

    return fetchFullBatch(client.query.bind(client), b.id);
  });
}

async function fetchFullBatch(exec, id) {
  const res = await exec(
    `SELECT pb.*, p.product_code, p.product_name, p.pack_size, p.mrp, p.fssai_no AS product_fssai,
            br.brand_name, o.order_number, r.recipe_code, r.recipe_name, b.branch_name,
            ib.barcode AS finished_barcode, je.journal_number,
            cu.full_name AS completed_by_name
     FROM production_batches pb
     JOIN products p ON p.id = pb.finished_product_id
     LEFT JOIN brands br ON br.id = p.brand_id
     JOIN production_orders o ON o.id = pb.production_order_id
     JOIN recipes r ON r.id = pb.recipe_id
     JOIN branches b ON b.id = pb.branch_id
     LEFT JOIN inventory_batches ib ON ib.id = pb.inventory_batch_id
     LEFT JOIN journal_entries je ON je.id = pb.journal_entry_id
     JOIN users cu ON cu.id = pb.completed_by
     WHERE pb.id = $1`,
    [id]
  );
  if (res.rows.length === 0) return null;
  const b = res.rows[0];
  const consRes = await exec(
    `SELECT c.*, rm.product_code AS rm_code, rm.product_name AS rm_name, sb.batch_number AS source_batch_number
     FROM production_batch_consumptions c
     JOIN products rm ON rm.id = c.raw_material_id
     LEFT JOIN inventory_batches sb ON sb.id = c.source_batch_id
     WHERE c.production_batch_id = $1 ORDER BY c.id ASC`,
    [id]
  );

  return {
    id: b.id,
    batchNumber: b.batch_number,
    finishedBarcode: b.finished_barcode,
    productionOrderId: b.production_order_id,
    orderNumber: b.order_number,
    finishedProductId: b.finished_product_id,
    productCode: b.product_code,
    productName: b.product_name,
    brandName: b.brand_name,
    packSize: b.pack_size,
    mrp: b.mrp !== null ? Number(b.mrp) : null,
    recipeId: b.recipe_id,
    recipeCode: b.recipe_code,
    recipeName: b.recipe_name,
    recipeVersion: b.recipe_version,
    branchId: b.branch_id,
    branchName: b.branch_name,
    inventoryBatchId: b.inventory_batch_id,
    mfgDate: b.mfg_date,
    bestBeforeDate: b.best_before_date,
    expiryDate: b.expiry_date,
    plannedQty: Number(b.planned_qty),
    actualQty: Number(b.actual_qty),
    acceptedQty: Number(b.accepted_qty),
    rejectedQty: Number(b.rejected_qty),
    unit: b.unit,
    plannedMaterialCost: Number(b.planned_material_cost),
    actualMaterialCost: Number(b.actual_material_cost),
    labourCost: Number(b.labour_cost),
    overheadCost: Number(b.overhead_cost),
    totalCost: Number(b.total_cost),
    costPerUnit: Number(b.cost_per_unit),
    costVariance: roundMoney(Number(b.actual_material_cost) - Number(b.planned_material_cost)),
    rejectionReason: b.rejection_reason,
    remarks: b.remarks,
    status: b.status,
    journalNumber: b.journal_number,
    completedByName: b.completed_by_name,
    completedAt: b.completed_at,
    reversalReason: b.reversal_reason,
    consumptions: consRes.rows.map((c) => ({
      id: c.id,
      rawMaterialId: c.raw_material_id,
      rmCode: c.rm_code,
      rmName: c.rm_name,
      sourceBatchId: c.source_batch_id,
      sourceBatchNumber: c.source_batch_number,
      plannedQty: Number(c.planned_qty),
      actualQty: Number(c.actual_qty),
      wastageQty: Number(c.wastage_qty),
      unit: c.unit,
      stockUnit: c.stock_unit,
      stockDeductedQty: Number(c.stock_deducted_qty),
      unitCost: Number(c.unit_cost),
      totalCost: Number(c.total_cost),
      remarks: c.remarks,
    })),
  };
}

async function listBatches(filters = {}) {
  const conds = [];
  const params = [];
  if (filters.status) { params.push(String(filters.status).toUpperCase()); conds.push(`pb.status = $${params.length}`); }
  if (parsePositiveInt(filters.finished_product_id)) { params.push(parsePositiveInt(filters.finished_product_id)); conds.push(`pb.finished_product_id = $${params.length}`); }
  if (filters.from_date) { params.push(filters.from_date); conds.push(`pb.mfg_date >= $${params.length}`); }
  if (filters.to_date) { params.push(filters.to_date); conds.push(`pb.mfg_date <= $${params.length}`); }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT pb.*, p.product_code, p.product_name, o.order_number, r.recipe_code, ib.barcode AS finished_barcode, je.journal_number
     FROM production_batches pb
     JOIN products p ON p.id = pb.finished_product_id
     JOIN production_orders o ON o.id = pb.production_order_id
     JOIN recipes r ON r.id = pb.recipe_id
     LEFT JOIN inventory_batches ib ON ib.id = pb.inventory_batch_id
     LEFT JOIN journal_entries je ON je.id = pb.journal_entry_id
     ${where}
     ORDER BY pb.mfg_date DESC, pb.id DESC LIMIT 100`,
    params
  );
  return res.rows.map((b) => ({
    id: b.id,
    batchNumber: b.batch_number,
    finishedBarcode: b.finished_barcode,
    orderNumber: b.order_number,
    productCode: b.product_code,
    productName: b.product_name,
    recipeCode: b.recipe_code,
    recipeVersion: b.recipe_version,
    mfgDate: b.mfg_date,
    bestBeforeDate: b.best_before_date,
    plannedQty: Number(b.planned_qty),
    actualQty: Number(b.actual_qty),
    acceptedQty: Number(b.accepted_qty),
    rejectedQty: Number(b.rejected_qty),
    unit: b.unit,
    actualMaterialCost: Number(b.actual_material_cost),
    totalCost: Number(b.total_cost),
    costPerUnit: Number(b.cost_per_unit),
    journalNumber: b.journal_number,
    status: b.status,
  }));
}

async function getBatchById(id) {
  const bid = parsePositiveInt(id);
  const b = await fetchFullBatch(query, bid);
  if (!b) throw new AppError(404, 'Production batch not found.');
  return b;
}

// ==================== REPORTS ====================
async function getDashboardSummary() {
  const ordersRes = await query(`
    SELECT
      COUNT(*) FILTER (WHERE production_date = CURRENT_DATE)::int AS today_orders,
      COUNT(*) FILTER (WHERE status IN ('DRAFT','PENDING_APPROVAL'))::int AS pending_approvals,
      COUNT(*) FILTER (WHERE status = 'IN_PROGRESS')::int AS in_progress,
      COALESCE(SUM(planned_qty) FILTER (WHERE status <> 'CANCELLED'), 0) AS planned_qty
    FROM production_orders
  `);
  const batchesRes = await query(`
    SELECT
      COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed_batches,
      COALESCE(SUM(actual_qty) FILTER (WHERE status = 'COMPLETED'), 0) AS actual_qty,
      COALESCE(SUM(rejected_qty) FILTER (WHERE status = 'COMPLETED'), 0) AS rejected_qty,
      COALESCE(SUM(total_cost) FILTER (WHERE status = 'COMPLETED'), 0) AS total_cost
    FROM production_batches
  `);
  const recentOrders = await listOrders({});
  const recentBatches = await listBatches({});

  return {
    todayOrders: ordersRes.rows[0].today_orders,
    pendingApprovals: ordersRes.rows[0].pending_approvals,
    inProgress: ordersRes.rows[0].in_progress,
    plannedQty: roundQty(ordersRes.rows[0].planned_qty),
    completedBatches: batchesRes.rows[0].completed_batches,
    actualQty: roundQty(batchesRes.rows[0].actual_qty),
    rejectedQty: roundQty(batchesRes.rows[0].rejected_qty),
    totalCost: roundMoney(batchesRes.rows[0].total_cost),
    recentOrders: recentOrders.slice(0, 6),
    recentBatches: recentBatches.slice(0, 6),
  };
}

async function getCostingReport() {
  const res = await query(`
    SELECT pb.batch_number, pb.mfg_date, p.product_name, r.recipe_code, pb.recipe_version,
           pb.accepted_qty, pb.unit, pb.planned_material_cost, pb.actual_material_cost,
           pb.labour_cost, pb.overhead_cost, pb.total_cost, pb.cost_per_unit, pb.status
    FROM production_batches pb
    JOIN products p ON p.id = pb.finished_product_id
    JOIN recipes r ON r.id = pb.recipe_id
    WHERE pb.status = 'COMPLETED'
    ORDER BY pb.mfg_date DESC, pb.id DESC LIMIT 100
  `);
  return res.rows.map((r) => ({
    batchNumber: r.batch_number,
    mfgDate: r.mfg_date,
    productName: r.product_name,
    recipeCode: r.recipe_code,
    recipeVersion: r.recipe_version,
    acceptedQty: Number(r.accepted_qty),
    unit: r.unit,
    plannedMaterialCost: Number(r.planned_material_cost),
    actualMaterialCost: Number(r.actual_material_cost),
    labourCost: Number(r.labour_cost),
    overheadCost: Number(r.overhead_cost),
    totalCost: Number(r.total_cost),
    costPerUnit: Number(r.cost_per_unit),
    variance: roundMoney(Number(r.actual_material_cost) - Number(r.planned_material_cost)),
  }));
}

async function getWastageReport() {
  const res = await query(`
    SELECT pb.batch_number, pb.mfg_date, p.product_name, pb.rejected_qty, pb.unit,
           pb.rejection_reason, u.full_name AS recorded_by,
           COALESCE((SELECT SUM(c.wastage_qty) FROM production_batch_consumptions c WHERE c.production_batch_id = pb.id), 0) AS rm_wastage_qty
    FROM production_batches pb
    JOIN products p ON p.id = pb.finished_product_id
    JOIN users u ON u.id = pb.completed_by
    WHERE pb.rejected_qty > 0
       OR EXISTS (SELECT 1 FROM production_batch_consumptions c WHERE c.production_batch_id = pb.id AND c.wastage_qty > 0)
    ORDER BY pb.mfg_date DESC LIMIT 100
  `);
  return res.rows;
}

module.exports = {
  calculateRequirements,
  listOrders,
  getOrderById,
  createOrder,
  approveOrder,
  startOrder,
  cancelOrder,
  completeOrder,
  reverseBatch,
  listBatches,
  getBatchById,
  getDashboardSummary,
  getCostingReport,
  getWastageReport,
};
