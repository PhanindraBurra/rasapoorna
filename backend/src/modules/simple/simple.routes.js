const express = require('express');
const crypto = require('crypto');
const { query, withTransaction } = require('../../config/db');
const { authenticate } = require('../../middleware/authMiddleware');
const { sendSuccess } = require('../../utils/response');
const AppError = require('../../utils/errors');
const { roundMoney, roundQty, formatDateYMD } = require('../../utils/money');
const { computeGstSplit } = require('../../utils/gst');
const { parsePositiveInt, normalizeString } = require('../../utils/validators');

const purchasesService = require('../purchases/purchases.service');
const productionService = require('../production/production.service');
const transfersService = require('../transfers/transfers.service');
const barcodesService = require('../barcodes/barcodes.service');
const cateringService = require('../catering/catering.service');
const posService = require('../pos/pos.service');
const mastersService = require('../masters/masters.service');
const { ensureBatch, applyStockMovement } = require('../inventory/stockEngine');

const router = express.Router();
router.use(authenticate);

function isAdminUser(user) {
  return ['SUPER_ADMIN', 'ADMIN'].includes(String(user.roleCode || '').toUpperCase()) ||
    Boolean(user.isGlobal) ||
    !user.branchId;
}

function getDateRange(period = 'today', dateStr = null) {
  const now = new Date();
  const ymd = (d) => d.toISOString().slice(0, 10);
  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return { from: dateStr, to: dateStr };
  }
  if (period === 'yesterday') {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    return { from: ymd(y), to: ymd(y) };
  }
  if (period === 'week') {
    const w = new Date(now);
    w.setDate(w.getDate() - 6);
    return { from: ymd(w), to: ymd(now) };
  }
  if (period === 'month') {
    const m = new Date(now.getFullYear(), now.getMonth(), 1);
    return { from: ymd(m), to: ymd(now) };
  }
  if (period === 'all') {
    return { from: '2020-01-01', to: '2099-12-31' };
  }
  return { from: ymd(now), to: ymd(now) };
}

async function getKitchenBranch() {
  const r = await query("SELECT * FROM branches WHERE branch_type = 'PRODUCTION_KITCHEN' AND is_active = TRUE LIMIT 1");
  if (r.rows.length === 0) throw new AppError(500, 'Central Kitchen location not found.');
  return r.rows[0];
}

// ---------------------------------------------------------------------------
// 1. HOME OVERVIEW (Shop Arrived/Sold/Remaining/Money + Kitchen RM/Sweets)
// ---------------------------------------------------------------------------
router.get('/overview', async (req, res, next) => {
  try {
    const period = String(req.query.period || 'today').toLowerCase();
    const { from, to } = getDateRange(period, req.query.date);
    const kitchen = await getKitchenBranch();

    const [
      branchesRes,
      countersRes,
      brandsRes,
      suppliersRes,
      vehiclesRes,
      driversRes,
      recipesRes,
      uomsRes,
      productsRes,
      salesTotalsRes,
      shopSalesRes,
      shopInvRes,
      shopItemSalesRes,
      shopItemMovesRes,
      rmRes,
      kitchenSweetsRes,
      activityRes,
    ] = await Promise.all([
      query("SELECT id, branch_name, branch_code, branch_type, invoice_prefix FROM branches WHERE is_active = TRUE AND branch_type <> 'IN_TRANSIT' ORDER BY id"),
      query(`
        SELECT c.id, c.counter_name, c.counter_code, c.branch_id, c.brand_id,
               b.branch_name, br.brand_name
        FROM pos_counters c
        JOIN branches b ON b.id = c.branch_id
        LEFT JOIN brands br ON br.id = c.brand_id
        WHERE c.is_active = TRUE
        ORDER BY c.branch_id, c.counter_code, c.id
      `),
      query('SELECT id, brand_name, brand_code FROM brands WHERE is_active = TRUE ORDER BY id'),
      query('SELECT id, supplier_name FROM suppliers WHERE is_active = TRUE ORDER BY id'),
      query('SELECT id, registration_no AS vehicle_number, COALESCE(description, vehicle_type) AS vehicle_name FROM vehicles WHERE is_active = TRUE ORDER BY id'),
      query('SELECT id, driver_name, mobile_number FROM drivers WHERE is_active = TRUE ORDER BY id'),
      query(`
        SELECT r.id, r.recipe_name, r.recipe_code, r.finished_product_id, r.standard_batch_yield AS standard_yield_qty, r.yield_unit,
               p.product_name, p.unit AS product_unit, p.selling_price,
               COALESCE(
                 json_agg(
                   json_build_object(
                     'rawMaterialId', ri.raw_material_id,
                     'rawMaterialName', rm.product_name,
                     'quantity', ri.required_qty,
                     'unit', ri.unit
                   ) ORDER BY ri.sequence_no, ri.id
                 ) FILTER (WHERE ri.id IS NOT NULL),
                 '[]'::json
               ) AS ingredients
        FROM recipes r
        JOIN products p ON p.id = r.finished_product_id
        LEFT JOIN recipe_ingredients ri ON ri.recipe_id = r.id
        LEFT JOIN products rm ON rm.id = ri.raw_material_id
        WHERE r.status = 'ACTIVE' AND r.is_active = TRUE
        GROUP BY r.id, p.id
        ORDER BY r.id
      `),
      query('SELECT uom_code AS code, uom_name AS label FROM units_of_measure WHERE is_active = TRUE ORDER BY uom_code'),
      query(`
        SELECT p.id, p.product_code, p.product_name, p.item_type, p.unit, p.selling_price, p.cost_price,
               p.brand_id, br.brand_name, p.category_id, c.category_name, p.is_active, p.mrp, p.tax_percent
        FROM products p
        LEFT JOIN brands br ON br.id = p.brand_id
        LEFT JOIN product_categories c ON c.id = p.category_id
        WHERE p.is_active = TRUE
        ORDER BY p.item_type, p.product_name
      `),
      // Total collection across selected date range
      query(`
        SELECT
          COUNT(DISTINCT si.id)::int AS bill_count,
          COALESCE(SUM(sp.amount) FILTER (WHERE UPPER(sp.payment_method_code) = 'CASH'), 0) AS cash_total,
          COALESCE(SUM(sp.amount) FILTER (WHERE UPPER(sp.payment_method_code) = 'UPI'), 0) AS upi_total,
          COALESCE(SUM(sp.amount) FILTER (WHERE UPPER(sp.payment_method_code) = 'CARD'), 0) AS card_total,
          COALESCE(SUM(sp.amount) FILTER (WHERE UPPER(sp.payment_method_code) NOT IN ('CASH', 'UPI', 'CARD')), 0) AS other_total,
          COALESCE(SUM(sp.amount), 0) AS total_money
        FROM sales_invoices si
        LEFT JOIN sales_payments sp ON sp.invoice_id = si.id
        WHERE si.status = 'COMPLETED'
          AND si.source_type = 'POS'
          AND si.billed_at::date BETWEEN $1::date AND $2::date
      `, [from, to]),
      // Collection per branch + counter
      query(`
        SELECT
          si.branch_id,
          si.pos_counter_id,
          COUNT(DISTINCT si.id)::int AS bill_count,
          COALESCE(SUM(sp.amount) FILTER (WHERE UPPER(sp.payment_method_code) = 'CASH'), 0) AS cash_total,
          COALESCE(SUM(sp.amount) FILTER (WHERE UPPER(sp.payment_method_code) = 'UPI'), 0) AS upi_total,
          COALESCE(SUM(sp.amount) FILTER (WHERE UPPER(sp.payment_method_code) = 'CARD'), 0) AS card_total,
          COALESCE(SUM(sp.amount), 0) AS total_money
        FROM sales_invoices si
        LEFT JOIN sales_payments sp ON sp.invoice_id = si.id
        WHERE si.status = 'COMPLETED'
          AND si.source_type = 'POS'
          AND si.billed_at::date BETWEEN $1::date AND $2::date
        GROUP BY si.branch_id, si.pos_counter_id
      `, [from, to]),
      // Live remaining stock per branch + product (only finished goods)
      query(`
        SELECT bi.branch_id, p.id AS product_id, p.product_name, p.unit, p.brand_id,
               COALESCE(bi.quantity_on_hand, 0) AS remaining_qty
        FROM branch_inventory bi
        JOIN products p ON p.id = bi.product_id
        WHERE p.item_type = 'FINISHED_GOOD' AND p.is_active = TRUE
        ORDER BY p.product_name
      `),
      // Sold qty per branch + counter + product (for selected period)
      query(`
        SELECT si.branch_id, si.pos_counter_id, sii.product_id,
               COALESCE(SUM(sii.quantity), 0) AS sold_qty
        FROM sales_invoice_items sii
        JOIN sales_invoices si ON si.id = sii.invoice_id
        WHERE si.status = 'COMPLETED'
          AND si.source_type = 'POS'
          AND si.billed_at::date BETWEEN $1::date AND $2::date
        GROUP BY si.branch_id, si.pos_counter_id, sii.product_id
      `, [from, to]),
      // All-time stock arrived/sold per branch + product (for true Arrived = Sold + Remaining math)
      query(`
        SELECT branch_id, product_id,
               COALESCE(SUM(CASE WHEN quantity_delta > 0 THEN quantity_delta ELSE 0 END), 0) AS arrived_qty,
               COALESCE(SUM(CASE WHEN movement_type IN ('SALE', 'CATERING') AND quantity_delta < 0 THEN ABS(quantity_delta) ELSE 0 END), 0) AS sold_qty
        FROM stock_movements
        GROUP BY branch_id, product_id
      `),
      // Kitchen raw materials summary
      query(`
        SELECT p.id AS product_id, p.product_name, p.unit, p.cost_price,
               COALESCE(bi.quantity_on_hand, 0) AS remaining_qty,
               COALESCE(mv.bought_qty, 0) AS bought_qty,
               COALESCE(mv.used_qty, 0) AS used_qty
        FROM products p
        LEFT JOIN branch_inventory bi ON bi.product_id = p.id AND bi.branch_id = $1
        LEFT JOIN (
          SELECT product_id,
                 SUM(CASE WHEN movement_type IN ('OPENING', 'PURCHASE') AND quantity_delta > 0 THEN quantity_delta ELSE 0 END) AS bought_qty,
                 SUM(CASE WHEN movement_type IN ('PRODUCTION_CONSUME', 'WASTAGE') AND quantity_delta < 0 THEN ABS(quantity_delta) ELSE 0 END) AS used_qty
          FROM stock_movements
          WHERE branch_id = $1
          GROUP BY product_id
        ) mv ON mv.product_id = p.id
        WHERE p.item_type = 'RAW_MATERIAL' AND p.is_active = TRUE
        ORDER BY p.product_name
      `, [kitchen.id]),
      // Kitchen sweets summary (Made / Sent / Remaining)
      query(`
        SELECT p.id AS product_id, p.product_name, p.unit, p.selling_price, br.brand_name,
               COALESCE(bi.quantity_on_hand, 0) AS remaining_qty,
               COALESCE(mv.made_qty, 0) AS made_qty,
               COALESCE(mv.sent_qty, 0) AS sent_qty
        FROM products p
        LEFT JOIN brands br ON br.id = p.brand_id
        LEFT JOIN branch_inventory bi ON bi.product_id = p.id AND bi.branch_id = $1
        LEFT JOIN (
          SELECT product_id,
                 SUM(CASE WHEN movement_type IN ('PRODUCTION_OUTPUT', 'OPENING') AND quantity_delta > 0 THEN quantity_delta ELSE 0 END) AS made_qty,
                 SUM(CASE WHEN movement_type = 'TRANSFER_OUT' AND quantity_delta < 0 THEN ABS(quantity_delta) ELSE 0 END) AS sent_qty
          FROM stock_movements
          WHERE branch_id = $1
          GROUP BY product_id
        ) mv ON mv.product_id = p.id
        WHERE p.item_type = 'FINISHED_GOOD' AND p.is_active = TRUE
        ORDER BY p.product_name
      `, [kitchen.id]),
      // Simple plain-English recent activity
      query(`
        SELECT sm.id, sm.movement_type, sm.quantity_delta, sm.unit, sm.reason, sm.created_at,
               p.product_name, b.branch_name
        FROM stock_movements sm
        JOIN products p ON p.id = sm.product_id
        JOIN branches b ON b.id = sm.branch_id
        WHERE b.branch_type <> 'IN_TRANSIT'
          AND sm.movement_type IN ('PURCHASE', 'PRODUCTION_OUTPUT', 'TRANSFER_IN', 'SALE')
        ORDER BY sm.id DESC
        LIMIT 15
      `),
    ]);

    const salesBranches = branchesRes.rows.filter((b) => b.branch_type !== 'PRODUCTION_KITCHEN');
    const st = salesTotalsRes.rows[0] || {};

    // Index helper maps
    const counterSaleMap = new Map();
    for (const r of shopSalesRes.rows) {
      counterSaleMap.set(`${r.branch_id}:${r.pos_counter_id}`, r);
    }

    const invMap = new Map();
    for (const r of shopInvRes.rows) {
      if (!invMap.has(r.branch_id)) invMap.set(r.branch_id, []);
      invMap.get(r.branch_id).push(r);
    }

    const moveMap = new Map();
    for (const r of shopItemMovesRes.rows) {
      moveMap.set(`${r.branch_id}:${r.product_id}`, r);
    }

    const counterItemSoldMap = new Map();
    for (const r of shopItemSalesRes.rows) {
      counterItemSoldMap.set(`${r.branch_id}:${r.pos_counter_id}:${r.product_id}`, roundQty(r.sold_qty));
    }

    // Build flat row per counter (shows exact Arrived, Sold, Remaining, Cash, UPI, Total)
    const shops = countersRes.rows
      .filter((c) => isAdminUser(req.user) || Number(req.user.branchId) === Number(c.branch_id))
      .map((c) => {
        const cs = counterSaleMap.get(`${c.branch_id}:${c.id}`) || {};
        const branchItems = (invMap.get(c.branch_id) || []).filter(
          (it) => !c.brand_id || Number(it.brand_id) === Number(c.brand_id)
        );
        const items = branchItems.map((it) => {
          const mv = moveMap.get(`${c.branch_id}:${it.product_id}`) || {};
          const rem = roundQty(it.remaining_qty);
          const allTimeSold = roundQty(mv.sold_qty);
          const arrived = roundQty(Math.max(Number(mv.arrived_qty || 0), rem + allTimeSold));
          const sold = period === 'all' ? allTimeSold : (counterItemSoldMap.get(`${c.branch_id}:${c.id}:${it.product_id}`) || 0);
          return {
            productId: it.product_id,
            productName: it.product_name,
            unit: it.unit,
            arrivedQty: arrived,
            soldQty: sold,
            remainingQty: rem,
          };
        });
        const arrivedQty = roundQty(items.reduce((s, x) => s + x.arrivedQty, 0));
        const soldQty = roundQty(items.reduce((s, x) => s + x.soldQty, 0));
        const remainingQty = roundQty(items.reduce((s, x) => s + x.remainingQty, 0));

        return {
          branchId: c.branch_id,
          branchName: c.branch_name,
          counterId: c.id,
          counterName: c.counter_name,
          counterCode: c.counter_code,
          brandName: c.brand_name || 'All Brands',
          billCount: Number(cs.bill_count || 0),
          arrivedQty,
          soldQty,
          remainingQty,
          cashTotal: roundMoney(cs.cash_total || 0),
          upiTotal: roundMoney(cs.upi_total || 0),
          cardTotal: roundMoney(cs.card_total || 0),
          totalMoney: roundMoney(cs.total_money || 0),
          items,
        };
      });

    // Build plain-English activity sentences
    const recentActivity = activityRes.rows.map((a) => {
      const qty = roundQty(Math.abs(Number(a.quantity_delta || 0)));
      let text = '';
      let kind = 'info';
      if (a.movement_type === 'PURCHASE') {
        text = `Bought ${qty} ${a.unit} ${a.product_name}`;
        kind = 'buy';
      } else if (a.movement_type === 'PRODUCTION_OUTPUT') {
        text = `Made ${qty} ${a.unit} ${a.product_name} in Kitchen`;
        kind = 'make';
      } else if (a.movement_type === 'TRANSFER_IN') {
        text = `Sent ${qty} ${a.unit} ${a.product_name} to ${a.branch_name}`;
        kind = 'send';
      } else {
        text = `Sold ${qty} ${a.unit} ${a.product_name} at ${a.branch_name}`;
        kind = 'sale';
      }
      return { id: a.id, text, kind, createdAt: a.created_at };
    });

    return sendSuccess(res, 200, 'Simple overview loaded.', {
      period,
      from,
      to,
      summary: {
        totalMoney: roundMoney(st.total_money || 0),
        cashTotal: roundMoney(st.cash_total || 0),
        upiTotal: roundMoney(st.upi_total || 0),
        cardTotal: roundMoney(st.card_total || 0),
        otherTotal: roundMoney(st.other_total || 0),
        billCount: Number(st.bill_count || 0),
      },
      shops,
      rawMaterials: rmRes.rows.map((r) => ({
        productId: r.product_id,
        productName: r.product_name,
        unit: r.unit,
        boughtQty: roundQty(r.bought_qty),
        usedQty: roundQty(r.used_qty),
        remainingQty: roundQty(r.remaining_qty),
        costPrice: roundMoney(r.cost_price),
      })),
      kitchenSweets: kitchenSweetsRes.rows.map((r) => ({
        productId: r.product_id,
        productName: r.product_name,
        unit: r.unit,
        brandName: r.brand_name || 'General',
        sellingPrice: roundMoney(r.selling_price),
        madeQty: roundQty(r.made_qty),
        sentQty: roundQty(r.sent_qty),
        remainingQty: roundQty(r.remaining_qty),
      })),
      recentActivity,
      refs: {
        kitchenId: kitchen.id,
        kitchenName: kitchen.branch_name,
        branches: salesBranches,
        counters: countersRes.rows,
        brands: brandsRes.rows,
        suppliers: suppliersRes.rows,
        vehicles: vehiclesRes.rows,
        drivers: driversRes.rows,
        recipes: recipesRes.rows,
        uoms: uomsRes.rows,
        rawMaterialList: productsRes.rows.filter((p) => p.item_type === 'RAW_MATERIAL'),
        finishedGoodsList: productsRes.rows.filter((p) => p.item_type === 'FINISHED_GOOD'),
      },
    });
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------------------
// 2. ONE-CLICK BUY RAW MATERIAL (Auto Draft -> Approve -> Receive -> Post)
// ---------------------------------------------------------------------------
router.post('/buy', async (req, res, next) => {
  try {
    const productId = parsePositiveInt(req.body.product_id);
    const qty = roundQty(req.body.quantity);
    const totalCost = req.body.total_cost !== undefined && req.body.total_cost !== ''
      ? roundMoney(req.body.total_cost)
      : null;

    if (!productId || qty <= 0) {
      throw new AppError(400, 'Please pick an item and enter quantity greater than 0.');
    }

    const kitchen = await getKitchenBranch();
    let supplierId = parsePositiveInt(req.body.supplier_id);
    if (!supplierId) {
      const sRes = await query('SELECT id FROM suppliers WHERE is_active = TRUE ORDER BY id LIMIT 1');
      if (sRes.rows.length === 0) throw new AppError(400, 'No supplier found.');
      supplierId = sRes.rows[0].id;
    }

    const prodRes = await query('SELECT * FROM products WHERE id = $1', [productId]);
    if (prodRes.rows.length === 0) throw new AppError(404, 'Item not found.');
    const prod = prodRes.rows[0];

    const unitPrice = totalCost !== null && totalCost >= 0
      ? roundMoney(totalCost / qty)
      : roundMoney(prod.cost_price || 0);

    const today = formatDateYMD();
    const batchNumber = `BUY-${today.replace(/-/g, '')}-${String(Date.now()).slice(-4)}`;

    const draft = await purchasesService.createPurchase(
      {
        supplier_id: supplierId,
        branch_id: kitchen.id,
        invoice_date: today,
        supply_type: 'INTRA_STATE',
        itc_eligibility: 'ELIGIBLE',
        idempotency_key: crypto.randomUUID(),
        notes: normalizeString(req.body.notes) || 'Bought via Simple Mode',
        items: [
          {
            product_id: productId,
            batch_number: batchNumber,
            ordered_qty: qty,
            unit_price: unitPrice,
            gst_percent: 0,
            mfg_date: today,
          },
        ],
      },
      req.user,
      req.ip
    );

    await purchasesService.approvePurchase(draft.id, req.user, req.ip);
    const received = await purchasesService.receivePurchase(
      draft.id,
      { idempotency_key: crypto.randomUUID() },
      req.user,
      req.ip
    );
    await purchasesService.postPurchase(draft.id, req.user, req.ip);

    return sendSuccess(res, 201, `Added ${qty} ${prod.unit} of ${prod.product_name} to Kitchen!`, {
      purchase: received,
      batchNumber,
    });
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------------------
// 3. ONE-CLICK MAKE SWEETS (Auto Order -> Approve -> Complete Batch)
// ---------------------------------------------------------------------------
router.post('/make', async (req, res, next) => {
  try {
    const recipeId = parsePositiveInt(req.body.recipe_id);
    const productId = parsePositiveInt(req.body.product_id);
    const qty = roundQty(req.body.quantity);

    if (qty <= 0) throw new AppError(400, 'Please enter quantity made (more than 0).');

    const kitchen = await getKitchenBranch();

    // Case A: Recipe exists -> run full BOM deduction + finished batch creation
    if (recipeId) {
      const order = await productionService.createOrder(
        {
          recipe_id: recipeId,
          planned_qty: qty,
          branch_id: kitchen.id,
          production_date: formatDateYMD(),
          remarks: 'Made via Simple Mode',
        },
        req.user,
        req.ip
      );
      await productionService.approveOrder(order.id, {}, req.user, req.ip);
      const batch = await productionService.completeOrder(
        order.id,
        {
          actual_qty: qty,
          accepted_qty: qty,
          rejected_qty: 0,
          idempotency_key: crypto.randomUUID(),
          mfg_date: formatDateYMD(),
        },
        req.user,
        req.ip
      );
      return sendSuccess(res, 201, `Made ${qty} of ${batch.productName || 'item'}! Ready for Barcodes & Sending.`, { batch });
    }

    // Case B: Quick finished-good entry without a saved recipe (direct kitchen output)
    if (!productId) throw new AppError(400, 'Please choose a sweet / item.');
    const today = formatDateYMD();
    const batchNumber = `MADE-${today.replace(/-/g, '')}-${String(Date.now()).slice(-4)}`;

    const result = await withTransaction(async (client) => {
      const pRes = await client.query('SELECT * FROM products WHERE id = $1', [productId]);
      if (pRes.rows.length === 0) throw new AppError(404, 'Item not found.');
      const p = pRes.rows[0];
      const bb = new Date();
      bb.setDate(bb.getDate() + (Number(p.shelf_life_days) || 7));

      const invBatch = await ensureBatch(client, {
        branchId: kitchen.id,
        productId: p.id,
        batchNumber,
        packSize: p.pack_size || `1 ${p.unit}`,
        mrp: roundMoney(p.mrp || p.selling_price || 0),
        unitCost: roundMoney(p.cost_price || 0),
        mfgDate: today,
        bestBeforeDate: formatDateYMD(bb),
        sourceType: 'PRODUCTION',
        sourceId: null,
      });

      await applyStockMovement(client, {
        branchId: kitchen.id,
        productId: p.id,
        batchId: invBatch.id,
        movementType: 'PRODUCTION_OUTPUT',
        quantityDelta: qty,
        referenceType: 'SIMPLE_MAKE',
        referenceId: invBatch.id,
        unit: p.unit,
        reason: `Made ${qty} ${p.unit} in Kitchen`,
        userId: req.user.id,
      });

      return { invBatch, productName: p.product_name, unit: p.unit };
    });

    return sendSuccess(res, 201, `Made ${qty} ${result.unit} ${result.productName}! Ready for Barcodes & Sending.`, result);
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------------------
// 4. ONE-CLICK SEND TO SHOP (Auto Transfer -> Dispatch -> Receive at Branch)
// ---------------------------------------------------------------------------
router.post('/send', async (req, res, next) => {
  try {
    const productId = parsePositiveInt(req.body.product_id);
    const destBranchId = parsePositiveInt(req.body.destination_branch_id);
    const qty = roundQty(req.body.quantity);

    if (!productId || !destBranchId || qty <= 0) {
      throw new AppError(400, 'Please pick an item, a shop, and quantity greater than 0.');
    }

    const kitchen = await getKitchenBranch();
    const bRes = await query(
      `SELECT id, batch_number, quantity_on_hand
       FROM inventory_batches
       WHERE branch_id = $1 AND product_id = $2 AND is_active = TRUE AND is_blocked = FALSE AND quantity_on_hand > 0
       ORDER BY best_before_date ASC NULLS LAST, id ASC`,
      [kitchen.id, productId]
    );
    const totalAvail = roundQty(bRes.rows.reduce((s, r) => s + Number(r.quantity_on_hand), 0));
    if (totalAvail < qty) {
      throw new AppError(400, `Only ${totalAvail} left in Kitchen right now. Please make more first.`);
    }

    // Allocate across available kitchen batches automatically (FEFO)
    let left = qty;
    const transferLines = [];
    for (const row of bRes.rows) {
      if (left <= 0) break;
      const take = roundQty(Math.min(left, Number(row.quantity_on_hand)));
      transferLines.push({ product_id: productId, inventory_batch_id: row.id, dispatched_quantity: take });
      left = roundQty(left - take);
    }

    let vehicleId = parsePositiveInt(req.body.vehicle_id);
    if (!vehicleId) {
      const vRes = await query('SELECT id FROM vehicles WHERE is_active = TRUE ORDER BY id LIMIT 1');
      if (vRes.rows.length === 0) throw new AppError(400, 'Please add at least one active vehicle.');
      vehicleId = vRes.rows[0].id;
    }

    let driverId = parsePositiveInt(req.body.driver_id);
    if (!driverId) {
      const dRes = await query('SELECT id FROM drivers WHERE is_active = TRUE ORDER BY id LIMIT 1');
      if (dRes.rows.length === 0) throw new AppError(400, 'Please add at least one active driver.');
      driverId = dRes.rows[0].id;
    }

    const trf = await transfersService.createTransfer(
      {
        source_branch_id: kitchen.id,
        destination_branch_id: destBranchId,
        remarks: normalizeString(req.body.notes) || 'Sent via Simple Mode',
        items: transferLines,
      },
      req.user,
      req.ip
    );

    const dispatched = await transfersService.dispatchTransfer(
      trf.id,
      { vehicle_id: vehicleId, driver_id: driverId, idempotency_key: crypto.randomUUID() },
      req.user,
      req.ip
    );

    const received = await transfersService.receiveTransfer(
      trf.id,
      {
        receipt_remarks: 'Auto-received via Simple Mode',
        items: dispatched.items.map((it) => ({
          transfer_item_id: it.id,
          accepted_quantity: it.dispatchedQty,
          damaged_quantity: 0,
          shortage_quantity: 0,
        })),
      },
      req.user,
      req.ip
    );

    return sendSuccess(res, 201, `Sent ${qty} to ${received.destinationBranchName}!`, { transfer: received });
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------------------
// 5. SIMPLE BARCODES (Only Made/Cooked Food -> Checkbox -> Generate & Print)
// ---------------------------------------------------------------------------
router.get('/barcodes/made-food', async (req, res, next) => {
  try {
    const kitchen = await getKitchenBranch();
    const rowsRes = await query(`
      SELECT
        ib.id AS batch_id,
        ib.batch_number,
        ib.quantity_on_hand,
        ib.mfg_date,
        ib.best_before_date,
        ib.mrp,
        ib.source_type,
        ib.created_at,
        p.id AS product_id,
        p.product_name,
        p.unit,
        p.selling_price,
        p.pack_size,
        br.brand_name,
        bc.id AS barcode_id,
        bc.barcode_value
      FROM inventory_batches ib
      JOIN products p ON p.id = ib.product_id
      LEFT JOIN brands br ON br.id = p.brand_id
      LEFT JOIN barcode_records bc ON bc.inventory_batch_id = ib.id AND bc.scope_type = 'BATCH' AND bc.status = 'ACTIVE'
      WHERE p.item_type = 'FINISHED_GOOD'
        AND p.is_active = TRUE
        AND ib.is_active = TRUE
        AND ib.branch_id = $1
        AND ib.source_type = 'PRODUCTION'
      ORDER BY ib.created_at DESC, ib.id DESC
    `, [kitchen.id]);

    // Also include non-empty finished batches if user hasn't made any production batch yet
    let rows = rowsRes.rows;
    let showingKitchenStockFallback = false;
    if (rows.length === 0) {
      const fb = await query(`
        SELECT DISTINCT ON (p.id)
          ib.id AS batch_id,
          ib.batch_number,
          ib.quantity_on_hand,
          ib.mfg_date,
          ib.best_before_date,
          ib.mrp,
          ib.source_type,
          ib.created_at,
          p.id AS product_id,
          p.product_name,
          p.unit,
          p.selling_price,
          p.pack_size,
          br.brand_name,
          bc.id AS barcode_id,
          bc.barcode_value
        FROM inventory_batches ib
        JOIN products p ON p.id = ib.product_id
        LEFT JOIN brands br ON br.id = p.brand_id
        LEFT JOIN barcode_records bc ON bc.inventory_batch_id = ib.id AND bc.scope_type = 'BATCH' AND bc.status = 'ACTIVE'
        WHERE p.item_type = 'FINISHED_GOOD'
          AND p.is_active = TRUE
          AND ib.is_active = TRUE
          AND ib.quantity_on_hand > 0
        ORDER BY p.id, ib.created_at DESC
      `);
      rows = fb.rows;
      showingKitchenStockFallback = true;
    }

    return sendSuccess(res, 200, 'Made food batches loaded.', {
      showingKitchenStockFallback,
      items: rows.map((r) => ({
        batchId: r.batch_id,
        productId: r.product_id,
        itemName: r.product_name,
        brandName: r.brand_name || 'Rasapoorna',
        qty: roundQty(r.quantity_on_hand),
        unit: r.unit,
        price: roundMoney(r.mrp || r.selling_price || 0),
        mfgDate: r.mfg_date,
        bestBeforeDate: r.best_before_date,
        batchNumber: r.batch_number,
        barcodeId: r.barcode_id || null,
        barcodeValue: r.barcode_value || null,
        hasBarcode: Boolean(r.barcode_id),
      })),
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/barcodes/generate', async (req, res, next) => {
  try {
    const batchIds = Array.isArray(req.body.batchIds) ? req.body.batchIds.map(parsePositiveInt).filter(Boolean) : [];
    if (batchIds.length === 0) {
      throw new AppError(400, 'Please tick at least one item checkbox.');
    }

    const labels = [];
    for (const batchId of batchIds) {
      const r = await barcodesService.generateBarcode(
        { inventory_batch_id: batchId, scope_type: 'BATCH', strict_validation: false },
        req.user,
        req.ip
      );
      const b = r.barcode;
      labels.push({
        barcodeId: b.barcodeId || b.id,
        barcodeValue: b.barcodeValue,
        itemName: b.productName,
        brandName: b.brandName || 'Rasapoorna',
        qty: roundQty(b.batchQty ?? b.quantityOnHand ?? 1),
        unit: b.unit || '',
        price: roundMoney(b.mrp || b.sellingPrice || 0),
        mfgDate: b.mfgDate,
        bestBeforeDate: b.bestBeforeDate,
        batchNumber: b.batchNumber,
        alreadyExisted: Boolean(r.alreadyExists),
      });
    }

    return sendSuccess(res, 200, `${labels.length} barcode label(s) ready!`, { labels });
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------------------
// 6. SIMPLE CATERING (1-Form Order + Simple List)
// ---------------------------------------------------------------------------
router.get('/catering/orders', async (req, res, next) => {
  try {
    const list = await cateringService.listBookings({});
    return sendSuccess(res, 200, 'Catering orders loaded.', {
      orders: (list || []).map((b) => ({
        id: b.id,
        orderNumber: b.bookingNumber,
        eventDate: b.eventDate,
        eventType: b.eventType,
        customerName: b.customerName,
        phone: b.customerPhone || '',
        branchName: b.branchName,
        guestCount: b.guestCount,
        totalAmount: roundMoney(b.totalAmount),
        paidAmount: roundMoney(b.paidAmount),
        balanceAmount: roundMoney(b.balanceAmount),
        status: b.status,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/catering/quick-order', async (req, res, next) => {
  try {
    const customerName = normalizeString(req.body.customer_name);
    const phone = normalizeString(req.body.phone) || '';
    const eventType = normalizeString(req.body.event_type) || 'Event Order';
    const eventDate = normalizeString(req.body.event_date) || formatDateYMD();
    const advanceAmount = roundMoney(req.body.advance_amount || 0);
    const paymentMethod = normalizeString(req.body.payment_method || 'UPI').toUpperCase();
    const rawItems = Array.isArray(req.body.items) ? req.body.items : [];

    if (!customerName) throw new AppError(400, 'Please enter customer name.');
    if (rawItems.length === 0) throw new AppError(400, 'Please add at least one item.');

    // Find or create customer cleanly
    let customerId;
    const foundCust = await query(
      `SELECT id FROM customers WHERE is_walk_in = FALSE AND (LOWER(full_name) = LOWER($1) OR ($2 <> '' AND phone = $2)) LIMIT 1`,
      [customerName, phone]
    );
    if (foundCust.rows.length > 0) {
      customerId = foundCust.rows[0].id;
    } else {
      const custCode = `CUST-${String(Date.now()).slice(-6)}`;
      const ins = await query(
        `INSERT INTO customers (customer_code, full_name, phone, is_walk_in, is_active)
         VALUES ($1, $2, $3, FALSE, TRUE) RETURNING id`,
        [custCode, customerName, phone || null]
      );
      customerId = ins.rows[0].id;
    }

    let branchId = parsePositiveInt(req.body.branch_id);
    if (!branchId) {
      const bRes = await query("SELECT id FROM branches WHERE branch_type NOT IN ('PRODUCTION_KITCHEN', 'IN_TRANSIT') AND is_active = TRUE ORDER BY id LIMIT 1");
      branchId = bRes.rows[0].id;
    }

    const booking = await cateringService.createBooking(
      {
        customer_id: customerId,
        branch_id: branchId,
        event_type: eventType,
        event_date: eventDate,
        guest_count: parsePositiveInt(req.body.guest_count) || 50,
        items: rawItems.map((it) => ({
          item_name: normalizeString(it.item_name) || 'Catering Item',
          quantity: roundQty(it.quantity || 1),
          unit_price: roundMoney(it.unit_price || 0),
          tax_percent: 0,
        })),
      },
      req.user
    );

    if (advanceAmount > 0) {
      const capped = Math.min(advanceAmount, roundMoney(booking.totalAmount));
      await cateringService.recordBookingPayment(
        booking.id,
        {
          payment_type: capped >= roundMoney(booking.totalAmount) ? 'FINAL' : 'ADVANCE',
          payment_method_code: ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER'].includes(paymentMethod) ? paymentMethod : 'UPI',
          amount: capped,
          notes: 'Advance recorded via Simple Mode',
        },
        req.user
      );
    }

    const fresh = await cateringService.getBookingById(booking.id);
    return sendSuccess(res, 201, `Order saved for ${customerName}!`, { order: fresh });
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------------------
// 7. QUICK BILL (Auto-opens Session -> 1-Tap Cash / UPI / Card Bill)
// ---------------------------------------------------------------------------
router.get('/pos/context', async (req, res, next) => {
  try {
    const countersRes = await query(`
      SELECT c.id, c.counter_name, c.counter_code, c.branch_id, c.brand_id,
             b.branch_name, br.brand_name
      FROM pos_counters c
      JOIN branches b ON b.id = c.branch_id
      LEFT JOIN brands br ON br.id = c.brand_id
      WHERE c.is_active = TRUE
      ORDER BY c.branch_id, c.id
    `);

    const requestedCounterId = parsePositiveInt(req.query.counter_id);
    let activeCounter = null;

    if (!isAdminUser(req.user) && req.user.posCounterId) {
      activeCounter = countersRes.rows.find((c) => Number(c.id) === Number(req.user.posCounterId));
    } else if (requestedCounterId) {
      activeCounter = countersRes.rows.find((c) => Number(c.id) === requestedCounterId);
    }
    if (!activeCounter) activeCounter = countersRes.rows[0] || null;

    if (!activeCounter) throw new AppError(400, 'No active shop counter configured.');

    const effectiveUser = isAdminUser(req.user)
      ? { ...req.user, branchId: activeCounter.branch_id, posCounterId: activeCounter.id }
      : req.user;

    const products = await posService.listProducts({
      branchId: activeCounter.branch_id,
      user: effectiveUser,
    });

    const today = formatDateYMD();
    const todayRes = await query(`
      SELECT COUNT(DISTINCT si.id)::int AS bill_count,
             COALESCE(SUM(sp.amount) FILTER (WHERE UPPER(sp.payment_method_code) = 'CASH'), 0) AS cash_total,
             COALESCE(SUM(sp.amount) FILTER (WHERE UPPER(sp.payment_method_code) = 'UPI'), 0) AS upi_total,
             COALESCE(SUM(sp.amount) FILTER (WHERE UPPER(sp.payment_method_code) = 'CARD'), 0) AS card_total,
             COALESCE(SUM(sp.amount), 0) AS total_money
      FROM sales_invoices si
      LEFT JOIN sales_payments sp ON sp.invoice_id = si.id
      WHERE si.status = 'COMPLETED'
        AND si.source_type = 'POS'
        AND si.pos_counter_id = $1
        AND si.billed_at::date = $2::date
    `, [activeCounter.id, today]);

    const billsRes = await query(`
      SELECT si.id, si.invoice_number, si.grand_total, si.billed_at, si.status,
             COALESCE(string_agg(DISTINCT sp.payment_method_code, ', '), 'CASH') AS mode
      FROM sales_invoices si
      LEFT JOIN sales_payments sp ON sp.invoice_id = si.id
      WHERE si.pos_counter_id = $1
        AND si.source_type = 'POS'
        AND si.billed_at::date = $2::date
      GROUP BY si.id
      ORDER BY si.id DESC
      LIMIT 25
    `, [activeCounter.id, today]);

    const t = todayRes.rows[0] || {};
    const [rawIdsRes, fgRes] = await Promise.all([
      query("SELECT id FROM products WHERE item_type = 'RAW_MATERIAL'"),
      query('SELECT id, brand_id, item_type FROM products'),
    ]);
    const rawSet = new Set(rawIdsRes.rows.map((r) => r.id));
    const brandMap = new Map(fgRes.rows.map((r) => [r.id, r.brand_id]));

    const filteredProducts = products
      .filter((p) => !rawSet.has(p.id) && p.isActive !== false)
      .filter((p) => !activeCounter.brand_id || Number(brandMap.get(p.id)) === Number(activeCounter.brand_id));

    return sendSuccess(res, 200, 'Quick POS loaded.', {
      isAdmin: isAdminUser(req.user),
      counters: isAdminUser(req.user) ? countersRes.rows : [activeCounter],
      activeCounter,
      products: filteredProducts.map((p) => ({
        id: p.id,
        productName: p.productName,
        brandName: p.brandName,
        unit: p.unit,
        price: roundMoney(p.sellingPrice || p.mrp || 0),
        stockQty: roundQty(p.stockQty || 0),
        barcode: p.barcode || '',
      })),
      today: {
        billCount: Number(t.bill_count || 0),
        cashTotal: roundMoney(t.cash_total || 0),
        upiTotal: roundMoney(t.upi_total || 0),
        cardTotal: roundMoney(t.card_total || 0),
        totalMoney: roundMoney(t.total_money || 0),
      },
      todayBills: billsRes.rows.map((b) => ({
        id: b.id,
        invoiceNumber: b.invoice_number,
        total: roundMoney(b.grand_total),
        mode: b.mode,
        status: b.status,
        billedAt: b.billed_at,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/pos/quick-bill', async (req, res, next) => {
  try {
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    if (items.length === 0) throw new AppError(400, 'Tap at least one item first.');

    const mode = String(req.body.payment_mode || 'CASH').toUpperCase();
    const validMode = ['CASH', 'UPI', 'CARD'].includes(mode) ? mode : 'CASH';

    const requestedCounterId = parsePositiveInt(req.body.pos_counter_id);
    const counterId = (!isAdminUser(req.user) && req.user.posCounterId)
      ? req.user.posCounterId
      : (requestedCounterId || (await query('SELECT id FROM pos_counters WHERE is_active = TRUE ORDER BY id LIMIT 1')).rows[0].id);

    const cRes = await query('SELECT id, branch_id, counter_name, branch_id FROM pos_counters WHERE id = $1', [counterId]);
    if (cRes.rows.length === 0) throw new AppError(400, 'Counter not found.');
    const branchId = cRes.rows[0].branch_id;

    // Auto-open day session silently if none is open
    const existingSess = await query(
      "SELECT id FROM pos_sessions WHERE pos_counter_id = $1 AND status = 'OPEN' LIMIT 1",
      [counterId]
    );
    if (existingSess.rows.length === 0) {
      await posService.openSession(req.user, { branch_id: branchId, pos_counter_id: counterId, opening_cash: 0 }, req.ip);
    }

    // Compute exact authoritative grandTotal matching posService.createBill (to the exact paise!)
    let totalTaxable = 0;
    let totalTax = 0;
    const normalizedItems = [];
    for (const raw of items) {
      const pid = parsePositiveInt(raw.product_id);
      const qty = roundQty(raw.quantity || 1);
      if (!pid || qty <= 0) continue;
      const pRes = await query('SELECT id, selling_price, tax_percent FROM products WHERE id = $1', [pid]);
      if (pRes.rows.length === 0) throw new AppError(400, `Product ${pid} not found.`);
      const p = pRes.rows[0];
      const taxableAmount = roundMoney(Number(p.selling_price || 0) * qty);
      const gst = computeGstSplit({
        taxableAmount,
        taxPercent: Number(p.tax_percent || 0),
        supplyType: 'INTRA_STATE',
      });
      totalTaxable += taxableAmount;
      totalTax += gst.taxAmount;
      normalizedItems.push({ product_id: pid, quantity: qty, discount_percent: 0 });
    }
    const exactGrandTotal = roundMoney(roundMoney(totalTaxable) + roundMoney(totalTax));

    const result = await posService.createBill(
      req.user,
      {
        branch_id: branchId,
        pos_counter_id: counterId,
        idempotency_key: crypto.randomUUID(),
        items: normalizedItems,
        payments: [{ payment_method_code: validMode, amount: exactGrandTotal }],
      },
      req.ip
    );

    const inv = result.invoice;
    return sendSuccess(res, 201, `Bill saved! (${validMode})`, {
      receipt: {
        id: inv.id,
        billNumber: inv.invoiceNumber,
        shopName: inv.branchName,
        counterName: inv.posCounterName,
        billedAt: inv.billedAt,
        paymentMode: validMode,
        total: roundMoney(inv.grandTotal),
        items: (inv.items || []).map((i) => ({
          name: i.productName,
          qty: roundQty(i.quantity),
          rate: roundMoney(i.unitPrice),
          total: roundMoney(i.lineTotal),
        })),
      },
    });
  } catch (err) {
    return next(err);
  }
});

// ---------------------------------------------------------------------------
// 8. QUICK ADD ITEM (Auto SKU, zero HSN/GST required)
// ---------------------------------------------------------------------------
router.post('/items/quick-add', async (req, res, next) => {
  try {
    const productName = normalizeString(req.body.product_name);
    const itemType = String(req.body.item_type || 'FINISHED_GOOD').toUpperCase() === 'RAW_MATERIAL'
      ? 'RAW_MATERIAL'
      : 'FINISHED_GOOD';
    const unit = normalizeString(req.body.unit) || (itemType === 'RAW_MATERIAL' ? 'KG' : 'BOX');
    const price = roundMoney(req.body.price || 0);
    const brandId = parsePositiveInt(req.body.brand_id) || null;

    if (!productName) throw new AppError(400, 'Please enter an item name.');
    if (price < 0) throw new AppError(400, 'Price cannot be negative.');

    const prefix = itemType === 'RAW_MATERIAL' ? 'RM' : 'IT';
    const autoCode = `${prefix}-${String(Date.now()).slice(-6)}`;

    const created = await mastersService.createItem(
      {
        product_code: autoCode,
        product_name: productName,
        item_type: itemType,
        brand_id: itemType === 'FINISHED_GOOD' ? brandId : null,
        unit,
        cost_price: itemType === 'RAW_MATERIAL' ? price : 0,
        selling_price: itemType === 'FINISHED_GOOD' ? price : 0,
        mrp: itemType === 'FINISHED_GOOD' ? price : 0,
        tax_percent: 0,
        track_inventory: true,
        is_active: true,
      },
      req.user,
      req.ip
    );

    return sendSuccess(res, 201, `Added "${productName}"!`, { item: created });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
