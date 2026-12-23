const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/errors');
const { roundQty, roundMoney, formatDateYMD } = require('../../utils/money');
const { nextSequenceNumber, nextBranchSeriesNumber } = require('../../utils/sequences');
const { parsePositiveInt, normalizeString } = require('../../utils/validators');
const { logActivity } = require('../../utils/activityLogger');
const { ensureBatch, applyStockMovement, canAccessAllBranches } = require('../inventory/stockEngine');

async function getLocationByType(exec, branchType) {
  const res = await exec('SELECT * FROM branches WHERE branch_type = $1 AND is_active = TRUE LIMIT 1', [branchType]);
  if (res.rows.length === 0) throw new AppError(500, `System location (${branchType}) is missing.`);
  return res.rows[0];
}

async function recordEvent(client, { transferId, eventType, fromStatus = null, toStatus = null, details = null, remarks = null, userId }) {
  await client.query(
    `INSERT INTO stock_transfer_events (transfer_id, event_type, from_status, to_status, details_json, remarks, acted_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [transferId, eventType, fromStatus, toStatus, details ? JSON.stringify(details) : null, remarks, userId]
  );
}

async function fetchFullTransfer(exec, id) {
  const res = await exec(
    `SELECT st.*,
            sb.branch_name AS source_branch_name, sb.branch_code AS source_branch_code, sb.invoice_prefix AS source_prefix,
            db.branch_name AS dest_branch_name, db.branch_code AS dest_branch_code,
            cu.full_name AS created_by_name,
            du.full_name AS dispatched_by_name,
            ru.full_name AS received_by_name
     FROM stock_transfers st
     JOIN branches sb ON sb.id = st.source_branch_id
     JOIN branches db ON db.id = st.destination_branch_id
     JOIN users cu ON cu.id = st.created_by
     LEFT JOIN users du ON du.id = st.dispatched_by
     LEFT JOIN users ru ON ru.id = st.received_by
     WHERE st.id = $1`,
    [id]
  );
  if (res.rows.length === 0) return null;
  const t = res.rows[0];

  const itemsRes = await exec(
    `SELECT sti.*, p.product_code, p.product_name, br.brand_name,
            ib.mfg_date, ib.best_before_date, ib.mrp, ib.quantity_on_hand AS source_batch_qty
     FROM stock_transfer_items sti
     JOIN products p ON p.id = sti.product_id
     LEFT JOIN brands br ON br.id = p.brand_id
     JOIN inventory_batches ib ON ib.id = sti.inventory_batch_id
     WHERE sti.transfer_id = $1
     ORDER BY sti.id ASC`,
    [id]
  );

  const eventsRes = await exec(
    `SELECT e.*, u.full_name AS acted_by_name
     FROM stock_transfer_events e
     LEFT JOIN users u ON u.id = e.acted_by
     WHERE e.transfer_id = $1
     ORDER BY e.created_at DESC, e.id DESC`,
    [id]
  );

  const startKm = t.odometer_start_km !== null ? Number(t.odometer_start_km) : null;
  const endKm = t.odometer_end_km !== null ? Number(t.odometer_end_km) : null;
  const distanceKm = startKm !== null && endKm !== null && endKm >= startKm
    ? Math.round((endKm - startKm) * 100) / 100
    : null;

  return {
    id: t.id,
    transferNumber: t.transfer_number,
    deliveryChallanNumber: t.delivery_challan_number,
    sourceBranchId: t.source_branch_id,
    sourceBranchName: t.source_branch_name,
    sourceBranchCode: t.source_branch_code,
    destinationBranchId: t.destination_branch_id,
    destinationBranchName: t.dest_branch_name,
    destinationBranchCode: t.dest_branch_code,
    inTransitBranchId: t.in_transit_branch_id,
    vehicleId: t.vehicle_id,
    vehicleReg: t.vehicle_reg_snapshot,
    driverId: t.driver_id,
    driverName: t.driver_name_snapshot,
    driverPhone: t.driver_phone_snapshot,
    dispatchDate: t.dispatch_date,
    departureTime: t.departure_time,
    expectedArrivalTime: t.expected_arrival_time,
    actualArrivalTime: t.actual_arrival_time,
    odometerStartKm: startKm,
    odometerEndKm: endKm,
    distanceKm,
    status: t.status,
    challanPrintCount: t.challan_print_count,
    remarks: t.remarks,
    receiptRemarks: t.receipt_remarks,
    cancelReason: t.cancel_reason,
    createdByName: t.created_by_name,
    dispatchedByName: t.dispatched_by_name,
    receivedByName: t.received_by_name,
    createdAt: t.created_at,
    items: itemsRes.rows.map((i) => {
      const disp = roundQty(i.dispatched_quantity);
      const acc = roundQty(i.accepted_quantity);
      const dmg = roundQty(i.damaged_quantity);
      const sht = roundQty(i.shortage_quantity);
      const rcv = roundQty(i.received_quantity);
      return {
        id: i.id,
        productId: i.product_id,
        productCode: i.product_code,
        productName: i.product_name,
        brandName: i.brand_name,
        inventoryBatchId: i.inventory_batch_id,
        batchNumber: i.batch_number,
        barcodeId: i.barcode_id,
        barcodeValue: i.barcode_value,
        mfgDate: i.mfg_date,
        bestBeforeDate: i.best_before_date,
        mrp: i.mrp !== null ? Number(i.mrp) : null,
        sourceBatchQty: roundQty(i.source_batch_qty),
        unit: i.unit,
        unitCost: Number(i.unit_cost || 0),
        dispatchedQty: disp,
        receivedQty: rcv,
        acceptedQty: acc,
        damagedQty: dmg,
        shortageQty: sht,
        pendingInTransitQty: roundQty(Math.max(0, disp - acc - dmg - sht)),
        discrepancyReason: i.discrepancy_reason,
        remarks: i.remarks,
      };
    }),
    events: eventsRes.rows,
  };
}

async function getDashboard(user) {
  const conds = [];
  const params = [];
  if (!canAccessAllBranches(user) && user.branchId) {
    params.push(user.branchId);
    conds.push(`(source_branch_id = $1 OR destination_branch_id = $1)`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const statsRes = await query(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'DRAFT')::int AS draft,
       COUNT(*) FILTER (WHERE status = 'READY_FOR_DISPATCH')::int AS ready_for_dispatch,
       COUNT(*) FILTER (WHERE status IN ('DISPATCHED','IN_TRANSIT'))::int AS in_transit,
       COUNT(*) FILTER (WHERE status = 'PARTIALLY_RECEIVED')::int AS partially_received,
       COUNT(*) FILTER (WHERE status = 'RECEIVED')::int AS received,
       COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled
     FROM stock_transfers ${where}`,
    params
  );

  const discRes = await query(`
    SELECT
      COUNT(DISTINCT transfer_id) FILTER (WHERE shortage_quantity > 0)::int AS with_shortages,
      COUNT(DISTINCT transfer_id) FILTER (WHERE damaged_quantity > 0)::int AS with_damage
    FROM stock_transfer_items
  `);

  const recent = await listTransfers(user, {});
  return {
    counts: {
      ...statsRes.rows[0],
      withShortages: discRes.rows[0].with_shortages,
      withDamage: discRes.rows[0].with_damage,
    },
    recentTransfers: recent.slice(0, 8),
  };
}

async function listTransfers(user, filters = {}) {
  const conds = [];
  const params = [];
  if (!canAccessAllBranches(user) && user.branchId) {
    params.push(user.branchId);
    conds.push(`(st.source_branch_id = $${params.length} OR st.destination_branch_id = $${params.length})`);
  }
  if (filters.status) {
    params.push(String(filters.status).toUpperCase());
    conds.push(`st.status = $${params.length}`);
  }
  if (parsePositiveInt(filters.destination_branch_id)) {
    params.push(parsePositiveInt(filters.destination_branch_id));
    conds.push(`st.destination_branch_id = $${params.length}`);
  }
  if (filters.pending_receipt === 'true') {
    conds.push(`st.status IN ('DISPATCHED','IN_TRANSIT','PARTIALLY_RECEIVED')`);
  }
  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    const i = params.length;
    conds.push(`(st.transfer_number ILIKE $${i} OR COALESCE(st.delivery_challan_number,'') ILIKE $${i} OR COALESCE(st.vehicle_reg_snapshot,'') ILIKE $${i})`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT st.*, sb.branch_name AS source_branch_name, db.branch_name AS dest_branch_name,
            (SELECT COUNT(*)::int FROM stock_transfer_items i WHERE i.transfer_id = st.id) AS item_count,
            (SELECT COALESCE(SUM(i.dispatched_quantity),0) FROM stock_transfer_items i WHERE i.transfer_id = st.id) AS total_dispatched_qty
     FROM stock_transfers st
     JOIN branches sb ON sb.id = st.source_branch_id
     JOIN branches db ON db.id = st.destination_branch_id
     ${where}
     ORDER BY st.created_at DESC, st.id DESC
     LIMIT 100`,
    params
  );

  return res.rows.map((t) => ({
    id: t.id,
    transferNumber: t.transfer_number,
    deliveryChallanNumber: t.delivery_challan_number,
    sourceBranchName: t.source_branch_name,
    destinationBranchId: t.destination_branch_id,
    destinationBranchName: t.dest_branch_name,
    vehicleReg: t.vehicle_reg_snapshot,
    driverName: t.driver_name_snapshot,
    dispatchDate: t.dispatch_date,
    status: t.status,
    itemCount: t.item_count,
    totalDispatchedQty: roundQty(t.total_dispatched_qty),
    createdAt: t.created_at,
  }));
}

async function getTransferById(id, user) {
  const tid = parsePositiveInt(id);
  const transfer = await fetchFullTransfer(query, tid);
  if (!transfer) throw new AppError(404, 'Stock transfer not found.');
  if (!canAccessAllBranches(user) && user.branchId && transfer.destinationBranchId !== user.branchId && transfer.sourceBranchId !== user.branchId) {
    throw new AppError(403, 'Access denied. Transfer does not belong to your branch.');
  }
  return transfer;
}

async function validateAndBuildItems(client, sourceBranchId, rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new AppError(400, 'Add at least one batch item to transfer.');
  }
  const seen = new Set();
  const lines = [];
  for (const raw of rawItems) {
    const batchId = parsePositiveInt(raw.inventory_batch_id || raw.batch_id);
    const qty = roundQty(raw.dispatched_quantity ?? raw.quantity);
    if (!batchId || qty <= 0) {
      throw new AppError(400, 'Each transfer item must reference a valid batch and positive quantity.');
    }
    if (seen.has(batchId)) {
      throw new AppError(400, 'Duplicate batch in the same transfer. Combine the quantity into one line.');
    }
    seen.add(batchId);

    const bRes = await client.query(
      `SELECT ib.*, p.product_name, p.unit, p.is_active AS product_active,
              br.id AS barcode_id, br.barcode_value
       FROM inventory_batches ib
       JOIN products p ON p.id = ib.product_id
       LEFT JOIN barcode_records br ON br.inventory_batch_id = ib.id AND br.scope_type = 'BATCH' AND br.status = 'ACTIVE'
       WHERE ib.id = $1 FOR UPDATE OF ib`,
      [batchId]
    );
    if (bRes.rows.length === 0) throw new AppError(400, `Batch ID ${batchId} not found.`);
    const b = bRes.rows[0];
    if (Number(b.branch_id) !== Number(sourceBranchId)) {
      throw new AppError(400, `Batch "${b.batch_number}" does not belong to the selected source location.`);
    }
    if (!b.product_active || !b.is_active) {
      throw new AppError(400, `Product/batch "${b.product_name} (${b.batch_number})" is inactive.`);
    }
    if (b.is_blocked) {
      throw new AppError(400, `Batch "${b.batch_number}" is blocked/recalled and cannot be transferred.`);
    }
    if (b.best_before_date && formatDateYMD(b.best_before_date) < formatDateYMD()) {
      throw new AppError(400, `Batch "${b.batch_number}" expired on ${formatDateYMD(b.best_before_date)} and cannot be dispatched.`);
    }
    if (qty > roundQty(b.quantity_on_hand)) {
      throw new AppError(400, `Insufficient stock for "${b.product_name}" batch ${b.batch_number}. Available: ${b.quantity_on_hand}, Requested: ${qty}.`);
    }

    lines.push({
      productId: b.product_id,
      inventoryBatchId: b.id,
      barcodeId: b.barcode_id || null,
      batchNumber: b.batch_number,
      barcodeValue: b.barcode_value || b.barcode || null,
      unit: b.unit,
      dispatchedQty: qty,
      unitCost: roundMoney(b.unit_cost || 0),
      remarks: normalizeString(raw.remarks) || null,
    });
  }
  return lines;
}

async function createTransfer(body, user, ipAddress) {
  return withTransaction(async (client) => {
    const ck = await getLocationByType(client.query.bind(client), 'PRODUCTION_KITCHEN');
    const sourceBranchId = parsePositiveInt(body.source_branch_id) || ck.id;
    const destBranchId = parsePositiveInt(body.destination_branch_id);
    if (!destBranchId) throw new AppError(400, 'Destination branch is required.');
    if (sourceBranchId === destBranchId) {
      throw new AppError(400, 'Source and destination locations cannot be identical.');
    }

    const destRes = await client.query("SELECT * FROM branches WHERE id = $1 AND is_active = TRUE AND branch_type <> 'IN_TRANSIT'", [destBranchId]);
    if (destRes.rows.length === 0) throw new AppError(400, 'Invalid destination branch.');

    const lines = await validateAndBuildItems(client, sourceBranchId, body.items);
    const transferNumber = await nextSequenceNumber(client, 'STOCK_TRF', 'TRF', 4);
    const inTransit = await getLocationByType(client.query.bind(client), 'IN_TRANSIT');

    const ins = await client.query(
      `INSERT INTO stock_transfers (
         transfer_number, source_branch_id, destination_branch_id, in_transit_branch_id,
         status, remarks, created_by
       )
       VALUES ($1,$2,$3,$4,'DRAFT',$5,$6) RETURNING id`,
      [transferNumber, sourceBranchId, destBranchId, inTransit.id, normalizeString(body.remarks) || null, user.id]
    );
    const tid = ins.rows[0].id;

    for (const l of lines) {
      await client.query(
        `INSERT INTO stock_transfer_items (
           transfer_id, product_id, inventory_batch_id, barcode_id, batch_number,
           barcode_value, unit, dispatched_quantity, unit_cost, remarks
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [tid, l.productId, l.inventoryBatchId, l.barcodeId, l.batchNumber, l.barcodeValue, l.unit, l.dispatchedQty, l.unitCost, l.remarks]
      );
    }

    await recordEvent(client, { transferId: tid, eventType: 'CREATED', toStatus: 'DRAFT', remarks: 'Transfer drafted', userId: user.id });
    await logActivity({
      userId: user.id, actorUserId: user.id,
      activityType: 'TRANSFER_CREATED', entityType: 'STOCK_TRANSFER', entityId: tid,
      description: `Created draft transfer ${transferNumber}.`, ipAddress,
    }, client);

    return fetchFullTransfer(client.query.bind(client), tid);
  });
}

async function prepareTransfer(id, user) {
  const tid = parsePositiveInt(id);
  return withTransaction(async (client) => {
    const res = await client.query('SELECT * FROM stock_transfers WHERE id = $1 FOR UPDATE', [tid]);
    if (res.rows.length === 0) throw new AppError(404, 'Transfer not found.');
    const t = res.rows[0];
    if (t.status !== 'DRAFT') throw new AppError(400, `Only DRAFT transfers can be marked ready (current: ${t.status}).`);
    await client.query("UPDATE stock_transfers SET status = 'READY_FOR_DISPATCH', prepared_by = $1 WHERE id = $2", [user.id, tid]);
    await recordEvent(client, { transferId: tid, eventType: 'PREPARED', fromStatus: 'DRAFT', toStatus: 'READY_FOR_DISPATCH', userId: user.id });
    return fetchFullTransfer(client.query.bind(client), tid);
  });
}

/**
 * ATOMIC DISPATCH: Source (Central Kitchen) -> IN_TRANSIT (Destination unchanged!)
 */
async function dispatchTransfer(id, body, user, ipAddress) {
  const tid = parsePositiveInt(id);
  const idempotencyKey = normalizeString(body.idempotency_key) || null;
  const vehicleId = parsePositiveInt(body.vehicle_id);
  const driverId = parsePositiveInt(body.driver_id);
  const startKm = body.odometer_start_km !== undefined && body.odometer_start_km !== '' ? Number(body.odometer_start_km) : null;

  if (!vehicleId) throw new AppError(400, 'Select an active vehicle for dispatch.');
  if (!driverId) throw new AppError(400, 'Select an active driver for dispatch.');
  if (startKm !== null && (!Number.isFinite(startKm) || startKm < 0)) {
    throw new AppError(400, 'Odometer start km must be a non-negative number.');
  }

  return withTransaction(async (client) => {
    if (idempotencyKey) {
      const dup = await client.query('SELECT id FROM stock_transfers WHERE dispatch_idempotency_key = $1', [idempotencyKey]);
      if (dup.rows.length > 0) return fetchFullTransfer(client.query.bind(client), dup.rows[0].id);
    }

    const tRes = await client.query('SELECT * FROM stock_transfers WHERE id = $1 FOR UPDATE', [tid]);
    if (tRes.rows.length === 0) throw new AppError(404, 'Transfer not found.');
    const t = tRes.rows[0];
    if (!['DRAFT', 'READY_FOR_DISPATCH'].includes(t.status)) {
      throw new AppError(409, `Transfer ${t.transfer_number} cannot be dispatched from ${t.status} status.`);
    }

    const vRes = await client.query('SELECT * FROM vehicles WHERE id = $1', [vehicleId]);
    if (vRes.rows.length === 0 || !vRes.rows[0].is_active) {
      throw new AppError(400, 'Selected vehicle does not exist or is inactive.');
    }
    const veh = vRes.rows[0];

    const dRes = await client.query('SELECT * FROM drivers WHERE id = $1', [driverId]);
    if (dRes.rows.length === 0 || !dRes.rows[0].is_active) {
      throw new AppError(400, 'Selected driver does not exist or is inactive.');
    }
    const drv = dRes.rows[0];

    const inTransit = await getLocationByType(client.query.bind(client), 'IN_TRANSIT');
    const srcRes = await client.query('SELECT invoice_prefix FROM branches WHERE id = $1', [t.source_branch_id]);
    const challanNo = await nextBranchSeriesNumber(client, srcRes.rows[0]?.invoice_prefix || 'CK', 'DC', 4);

    const itemsRes = await client.query(
      'SELECT * FROM stock_transfer_items WHERE transfer_id = $1 ORDER BY id ASC',
      [tid]
    );
    if (itemsRes.rows.length === 0) throw new AppError(400, 'Transfer has no items to dispatch.');

    // Move EVERY batch atomically: Source -> IN_TRANSIT
    for (const item of itemsRes.rows) {
      const bRes = await client.query('SELECT * FROM inventory_batches WHERE id = $1 FOR UPDATE', [item.inventory_batch_id]);
      const srcBatch = bRes.rows[0];
      if (!srcBatch || srcBatch.is_blocked) {
        throw new AppError(400, `Batch "${item.batch_number}" is missing or blocked.`);
      }
      if (srcBatch.best_before_date && formatDateYMD(srcBatch.best_before_date) < formatDateYMD()) {
        throw new AppError(400, `Batch "${item.batch_number}" expired and cannot be dispatched.`);
      }

      // 1. Deduct from source location
      await applyStockMovement(client, {
        branchId: t.source_branch_id,
        productId: item.product_id,
        batchId: item.inventory_batch_id,
        movementType: 'TRANSFER_OUT',
        quantityDelta: -Number(item.dispatched_quantity),
        referenceType: 'STOCK_TRANSFER',
        referenceId: tid,
        sourceBranchId: t.source_branch_id,
        destinationBranchId: inTransit.id,
        unit: item.unit,
        reason: `Dispatched ${challanNo}`,
        userId: user.id,
      });

      // 2. Add to IN_TRANSIT location (preserving exact batch metadata!)
      const transitBatch = await ensureBatch(client, {
        branchId: inTransit.id,
        productId: item.product_id,
        batchNumber: item.batch_number,
        barcode: `IT${tid}${item.product_id}${Date.now().toString(36).slice(-4)}`.toUpperCase().slice(0, 20),
        packSize: srcBatch.pack_size,
        mrp: srcBatch.mrp,
        unitCost: item.unit_cost,
        mfgDate: srcBatch.mfg_date,
        bestBeforeDate: srcBatch.best_before_date,
        sourceType: 'TRANSFER',
        sourceId: tid,
      });

      await applyStockMovement(client, {
        branchId: inTransit.id,
        productId: item.product_id,
        batchId: transitBatch.id,
        movementType: 'TRANSFER_IN',
        quantityDelta: Number(item.dispatched_quantity),
        referenceType: 'STOCK_TRANSFER',
        referenceId: tid,
        sourceBranchId: t.source_branch_id,
        destinationBranchId: inTransit.id,
        unit: item.unit,
        reason: `In transit ${challanNo}`,
        userId: user.id,
      });
    }

    await client.query(
      `UPDATE stock_transfers
       SET status = 'IN_TRANSIT',
           in_transit_branch_id = $1,
           delivery_challan_number = $2,
           vehicle_id = $3,
           driver_id = $4,
           vehicle_reg_snapshot = $5,
           driver_name_snapshot = $6,
           driver_phone_snapshot = $7,
           dispatch_date = CURRENT_DATE,
           departure_time = NOW(),
           odometer_start_km = $8,
           dispatch_idempotency_key = $9,
           dispatched_by = $10
       WHERE id = $11`,
      [inTransit.id, challanNo, veh.id, drv.id, veh.registration_no, drv.driver_name, drv.mobile_number, startKm, idempotencyKey, user.id, tid]
    );

    await recordEvent(client, {
      transferId: tid, eventType: 'DISPATCHED', fromStatus: t.status, toStatus: 'IN_TRANSIT',
      details: { challanNo, vehicle: veh.registration_no, driver: drv.driver_name, odometerStartKm: startKm },
      userId: user.id,
    });
    await logActivity({
      userId: user.id, actorUserId: user.id,
      activityType: 'TRANSFER_DISPATCHED', entityType: 'STOCK_TRANSFER', entityId: tid,
      description: `Dispatched ${t.transfer_number} (${challanNo}) via ${veh.registration_no}.`, ipAddress,
    }, client);

    return fetchFullTransfer(client.query.bind(client), tid);
  });
}

/**
 * ATOMIC BRANCH RECEIPT (supports FULL & PARTIAL receipt):
 *   Accepted  -> IN_TRANSIT -> Destination Branch (saleable stock)
 *   Shortage  -> IN_TRANSIT -> TRANSFER_SHORTAGE write-off
 *   Damaged   -> IN_TRANSIT -> TRANSFER_DAMAGE write-off (never enters saleable stock!)
 *   Remaining -> Stays safely inside IN_TRANSIT until resolved!
 */
async function receiveTransfer(id, body, user, ipAddress) {
  const tid = parsePositiveInt(id);
  const incomingItems = Array.isArray(body.items) ? body.items : [];
  if (incomingItems.length === 0) throw new AppError(400, 'Provide received quantities for at least one line item.');

  return withTransaction(async (client) => {
    const tRes = await client.query('SELECT * FROM stock_transfers WHERE id = $1 FOR UPDATE', [tid]);
    if (tRes.rows.length === 0) throw new AppError(404, 'Transfer not found.');
    const t = tRes.rows[0];

    if (!canAccessAllBranches(user) && Number(user.branchId) !== Number(t.destination_branch_id)) {
      throw new AppError(403, 'Access denied. You can only receive transfers addressed to your assigned branch.');
    }
    if (!['DISPATCHED', 'IN_TRANSIT', 'PARTIALLY_RECEIVED'].includes(t.status)) {
      throw new AppError(409, `Transfer ${t.transfer_number} cannot be received in ${t.status} status.`);
    }

    const endKm = body.odometer_end_km !== undefined && body.odometer_end_km !== '' ? Number(body.odometer_end_km) : null;
    if (endKm !== null) {
      if (!Number.isFinite(endKm) || endKm < 0) throw new AppError(400, 'Odometer end km must be non-negative.');
      if (t.odometer_start_km !== null && endKm < Number(t.odometer_start_km)) {
        throw new AppError(400, `Odometer end km (${endKm}) cannot be lower than start km (${t.odometer_start_km}).`);
      }
    }

    const inTransitId = t.in_transit_branch_id || (await getLocationByType(client.query.bind(client), 'IN_TRANSIT')).id;
    const itemRes = await client.query('SELECT * FROM stock_transfer_items WHERE transfer_id = $1 FOR UPDATE', [tid]);
    const itemMap = new Map(itemRes.rows.map((i) => [i.id, i]));

    for (const raw of incomingItems) {
      const itemId = parsePositiveInt(raw.transfer_item_id || raw.id);
      const item = itemMap.get(itemId);
      if (!item) throw new AppError(400, `Transfer line item ID ${itemId} not found.`);

      const acceptNow = roundQty(raw.accepted_quantity ?? 0);
      const damageNow = roundQty(raw.damaged_quantity ?? 0);
      const shortNow = roundQty(raw.shortage_quantity ?? 0);
      const totalNow = roundQty(acceptNow + damageNow + shortNow);
      if (acceptNow < 0 || damageNow < 0 || shortNow < 0) {
        throw new AppError(400, 'Accepted, damaged, and shortage quantities cannot be negative.');
      }
      if (totalNow === 0) continue;

      const alreadyAccounted = roundQty(Number(item.accepted_quantity) + Number(item.damaged_quantity) + Number(item.shortage_quantity));
      const remaining = roundQty(Number(item.dispatched_quantity) - alreadyAccounted);
      if (totalNow > remaining) {
        throw new AppError(
          400,
          `Accounted quantity (${totalNow}) exceeds remaining In-Transit quantity (${remaining}) for batch ${item.batch_number}.`
        );
      }

      // Find matching IN_TRANSIT batch (case-insensitive to match ensureBatch normalization)
      const tbRes = await client.query(
        'SELECT * FROM inventory_batches WHERE branch_id = $1 AND product_id = $2 AND UPPER(batch_number) = UPPER($3) FOR UPDATE',
        [inTransitId, item.product_id, item.batch_number]
      );
      if (tbRes.rows.length === 0) {
        throw new AppError(500, `In-Transit batch "${item.batch_number}" not found.`);
      }
      const transitBatch = tbRes.rows[0];
      const reason = normalizeString(raw.discrepancy_reason || raw.reason) || null;
      const suffixRef = `${tid}${Date.now()}`.slice(-8);

      // 1. Accepted stock: IN_TRANSIT -> Destination Branch
      if (acceptNow > 0) {
        await applyStockMovement(client, {
          branchId: inTransitId,
          productId: item.product_id,
          batchId: transitBatch.id,
          movementType: 'TRANSFER_OUT',
          quantityDelta: -acceptNow,
          referenceType: 'TRANSFER_RECEIPT',
          referenceId: Number(suffixRef),
          sourceBranchId: inTransitId,
          destinationBranchId: t.destination_branch_id,
          unit: item.unit,
          reason: `Received at branch (${t.delivery_challan_number})`,
          userId: user.id,
        });

        const destBatch = await ensureBatch(client, {
          branchId: t.destination_branch_id,
          productId: item.product_id,
          batchNumber: item.batch_number,
          barcode: `BR${t.destination_branch_id}${item.product_id}${item.inventory_batch_id}${Date.now().toString(36).slice(-3)}`.toUpperCase().slice(0, 20),
          packSize: transitBatch.pack_size,
          mrp: transitBatch.mrp,
          unitCost: item.unit_cost,
          mfgDate: transitBatch.mfg_date,
          bestBeforeDate: transitBatch.best_before_date,
          sourceType: 'TRANSFER',
          sourceId: tid,
        });

        await applyStockMovement(client, {
          branchId: t.destination_branch_id,
          productId: item.product_id,
          batchId: destBatch.id,
          movementType: 'TRANSFER_IN',
          quantityDelta: acceptNow,
          referenceType: 'TRANSFER_RECEIPT',
          referenceId: Number(suffixRef),
          sourceBranchId: inTransitId,
          destinationBranchId: t.destination_branch_id,
          unit: item.unit,
          reason: `Received from ${t.delivery_challan_number}`,
          userId: user.id,
        });
      }

      // 2. Damaged stock: removed from IN_TRANSIT (NEVER added to saleable branch stock!)
      if (damageNow > 0) {
        await applyStockMovement(client, {
          branchId: inTransitId,
          productId: item.product_id,
          batchId: transitBatch.id,
          movementType: 'TRANSFER_DAMAGE',
          quantityDelta: -damageNow,
          referenceType: 'TRANSFER_DAMAGE',
          referenceId: Number(suffixRef),
          sourceBranchId: inTransitId,
          unit: item.unit,
          reason: reason || 'Damaged during transit',
          userId: user.id,
        });
      }

      // 3. Shortage stock: removed from IN_TRANSIT as missing loss
      if (shortNow > 0) {
        await applyStockMovement(client, {
          branchId: inTransitId,
          productId: item.product_id,
          batchId: transitBatch.id,
          movementType: 'TRANSFER_SHORTAGE',
          quantityDelta: -shortNow,
          referenceType: 'TRANSFER_SHORTAGE',
          referenceId: Number(suffixRef),
          sourceBranchId: inTransitId,
          unit: item.unit,
          reason: reason || 'Missing during transit',
          userId: user.id,
        });
      }

      await client.query(
        `UPDATE stock_transfer_items
         SET accepted_quantity = accepted_quantity + $1,
             damaged_quantity  = damaged_quantity  + $2,
             shortage_quantity = shortage_quantity + $3,
             received_quantity = accepted_quantity + damaged_quantity + $1 + $2,
             discrepancy_reason = COALESCE($4, discrepancy_reason),
             remarks = COALESCE($5, remarks)
         WHERE id = $6`,
        [acceptNow, damageNow, shortNow, reason, normalizeString(raw.remarks) || null, item.id]
      );
    }

    // Recompute overall transfer status
    const updatedItems = await client.query(
      'SELECT dispatched_quantity, accepted_quantity, damaged_quantity, shortage_quantity FROM stock_transfer_items WHERE transfer_id = $1',
      [tid]
    );
    const allAccounted = updatedItems.rows.every(
      (r) => roundQty(Number(r.accepted_quantity) + Number(r.damaged_quantity) + Number(r.shortage_quantity)) >= roundQty(Number(r.dispatched_quantity))
    );
    const nextStatus = allAccounted ? 'RECEIVED' : 'PARTIALLY_RECEIVED';

    await client.query(
      `UPDATE stock_transfers
       SET status = $1::varchar,
           actual_arrival_time = COALESCE(actual_arrival_time, NOW()),
           odometer_end_km = COALESCE($2, odometer_end_km),
           receipt_remarks = COALESCE($3, receipt_remarks),
           received_by = $4
       WHERE id = $5`,
      [nextStatus, endKm, normalizeString(body.receipt_remarks) || null, user.id, tid]
    );

    await recordEvent(client, {
      transferId: tid,
      eventType: allAccounted ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
      fromStatus: t.status,
      toStatus: nextStatus,
      details: { odometerEndKm: endKm, items: incomingItems },
      remarks: normalizeString(body.receipt_remarks) || null,
      userId: user.id,
    });
    await logActivity({
      userId: user.id, actorUserId: user.id,
      activityType: allAccounted ? 'TRANSFER_RECEIVED' : 'TRANSFER_PARTIALLY_RECEIVED',
      entityType: 'STOCK_TRANSFER', entityId: tid,
      description: `Recorded receipt on ${t.transfer_number} (status: ${nextStatus}).`, ipAddress,
    }, client);

    return fetchFullTransfer(client.query.bind(client), tid);
  });
}

async function cancelTransfer(id, reason, user, ipAddress) {
  const tid = parsePositiveInt(id);
  const cleanReason = normalizeString(reason);
  if (!cleanReason) throw new AppError(400, 'Cancellation reason is required.');

  return withTransaction(async (client) => {
    const res = await client.query('SELECT * FROM stock_transfers WHERE id = $1 FOR UPDATE', [tid]);
    if (res.rows.length === 0) throw new AppError(404, 'Transfer not found.');
    const t = res.rows[0];
    if (['PARTIALLY_RECEIVED', 'RECEIVED'].includes(t.status)) {
      throw new AppError(400, 'Cannot cancel a transfer that has already been partially or fully received.');
    }
    if (t.status === 'CANCELLED') throw new AppError(400, 'Transfer is already cancelled.');

    // If already dispatched/in-transit, safely reverse IN_TRANSIT -> Source
    if (['DISPATCHED', 'IN_TRANSIT'].includes(t.status)) {
      const inTransitId = t.in_transit_branch_id || (await getLocationByType(client.query.bind(client), 'IN_TRANSIT')).id;
      const itemsRes = await client.query('SELECT * FROM stock_transfer_items WHERE transfer_id = $1', [tid]);
      for (const item of itemsRes.rows) {
        const tbRes = await client.query(
          'SELECT id FROM inventory_batches WHERE branch_id = $1 AND product_id = $2 AND UPPER(batch_number) = UPPER($3) FOR UPDATE',
          [inTransitId, item.product_id, item.batch_number]
        );
        if (tbRes.rows.length > 0) {
          await applyStockMovement(client, {
            branchId: inTransitId, productId: item.product_id, batchId: tbRes.rows[0].id,
            movementType: 'ADJUSTMENT', quantityDelta: -Number(item.dispatched_quantity),
            referenceType: 'TRANSFER_CANCEL', referenceId: tid, unit: item.unit,
            reason: `Cancelled ${t.transfer_number}: ${cleanReason}`, userId: user.id,
          });
        }
        await applyStockMovement(client, {
          branchId: t.source_branch_id, productId: item.product_id, batchId: item.inventory_batch_id,
          movementType: 'ADJUSTMENT', quantityDelta: Number(item.dispatched_quantity),
          referenceType: 'TRANSFER_CANCEL', referenceId: tid, unit: item.unit,
          reason: `Returned from cancelled ${t.transfer_number}: ${cleanReason}`, userId: user.id,
        });
      }
    }

    await client.query(
      "UPDATE stock_transfers SET status = 'CANCELLED', cancel_reason = $1, cancelled_by = $2, cancelled_at = NOW() WHERE id = $3",
      [cleanReason, user.id, tid]
    );
    await recordEvent(client, { transferId: tid, eventType: 'CANCELLED', fromStatus: t.status, toStatus: 'CANCELLED', remarks: cleanReason, userId: user.id });
    await logActivity({
      userId: user.id, actorUserId: user.id,
      activityType: 'TRANSFER_CANCELLED', entityType: 'STOCK_TRANSFER', entityId: tid,
      description: `Cancelled ${t.transfer_number}. Reason: ${cleanReason}`, ipAddress,
    }, client);

    return fetchFullTransfer(client.query.bind(client), tid);
  });
}

async function getChallan(id, user) {
  const transfer = await getTransferById(id, user);
  const compRes = await query('SELECT * FROM company_profile WHERE id = 1');
  return { company: compRes.rows[0] || null, transfer };
}

async function reprintChallan(id, user, ipAddress) {
  const tid = parsePositiveInt(id);
  return withTransaction(async (client) => {
    await client.query('UPDATE stock_transfers SET challan_print_count = challan_print_count + 1 WHERE id = $1', [tid]);
    await recordEvent(client, { transferId: tid, eventType: 'CHALLAN_PRINTED', remarks: 'Delivery challan printed/reprinted', userId: user.id });
    await logActivity({
      userId: user.id, actorUserId: user.id,
      activityType: 'CHALLAN_PRINTED', entityType: 'STOCK_TRANSFER', entityId: tid,
      description: `Printed delivery challan for transfer ID ${tid}.`, ipAddress,
    }, client);
    return fetchFullTransfer(client.query.bind(client), tid);
  });
}

async function getVehicleMovementReport(filters = {}) {
  const conds = ["st.status <> 'DRAFT'"];
  const params = [];
  if (filters.from_date) { params.push(filters.from_date); conds.push(`st.dispatch_date >= $${params.length}`); }
  if (filters.to_date) { params.push(filters.to_date); conds.push(`st.dispatch_date <= $${params.length}`); }
  if (parsePositiveInt(filters.vehicle_id)) { params.push(parsePositiveInt(filters.vehicle_id)); conds.push(`st.vehicle_id = $${params.length}`); }
  if (parsePositiveInt(filters.driver_id)) { params.push(parsePositiveInt(filters.driver_id)); conds.push(`st.driver_id = $${params.length}`); }
  if (parsePositiveInt(filters.destination_branch_id)) { params.push(parsePositiveInt(filters.destination_branch_id)); conds.push(`st.destination_branch_id = $${params.length}`); }
  if (filters.status) { params.push(String(filters.status).toUpperCase()); conds.push(`st.status = $${params.length}`); }

  const where = `WHERE ${conds.join(' AND ')}`;
  const res = await query(
    `SELECT st.id, st.dispatch_date, st.transfer_number, st.delivery_challan_number,
            st.vehicle_reg_snapshot, st.driver_name_snapshot, st.departure_time, st.actual_arrival_time,
            st.odometer_start_km, st.odometer_end_km, st.status,
            sb.branch_name AS source_name, db.branch_name AS destination_name
     FROM stock_transfers st
     JOIN branches sb ON sb.id = st.source_branch_id
     JOIN branches db ON db.id = st.destination_branch_id
     ${where}
     ORDER BY st.dispatch_date DESC NULLS LAST, st.id DESC
     LIMIT 200`,
    params
  );

  return res.rows.map((r) => {
    const startKm = r.odometer_start_km !== null ? Number(r.odometer_start_km) : null;
    const endKm = r.odometer_end_km !== null ? Number(r.odometer_end_km) : null;
    return {
      id: r.id,
      tripDate: r.dispatch_date,
      transferNumber: r.transfer_number,
      challanNumber: r.delivery_challan_number,
      vehicleReg: r.vehicle_reg_snapshot,
      driverName: r.driver_name_snapshot,
      sourceName: r.source_name,
      destinationName: r.destination_name,
      departureTime: r.departure_time,
      arrivalTime: r.actual_arrival_time,
      odometerStartKm: startKm,
      odometerEndKm: endKm,
      distanceKm: startKm !== null && endKm !== null && endKm >= startKm ? Math.round((endKm - startKm) * 100) / 100 : null,
      status: r.status,
    };
  });
}

module.exports = {
  getDashboard,
  listTransfers,
  getTransferById,
  createTransfer,
  prepareTransfer,
  dispatchTransfer,
  receiveTransfer,
  cancelTransfer,
  getChallan,
  reprintChallan,
  getVehicleMovementReport,
};

