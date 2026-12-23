const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/errors');
const { roundMoney } = require('../../utils/money');
const { nextSequenceNumber } = require('../../utils/sequences');
const { parsePositiveInt, normalizeString, EMAIL_REGEX, PHONE_REGEX } = require('../../utils/validators');
const { logActivity } = require('../../utils/activityLogger');

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

function canViewSensitiveBank(user) {
  const perms = new Set(user?.permissions || []);
  return (
    user?.role === 'SUPER_ADMIN' ||
    perms.has('masters:manage') ||
    perms.has('accounting:view') ||
    perms.has('suppliers:manage')
  );
}

// ==================== ITEMS / PRODUCTS ====================
function mapItem(r) {
  return {
    id: r.id,
    productCode: r.product_code,
    barcode: r.barcode,
    productName: r.product_name,
    categoryId: r.category_id,
    categoryName: r.category_name,
    brandId: r.brand_id,
    brandName: r.brand_name,
    itemType: r.item_type,
    unit: r.unit,
    uomCode: r.uom_code || r.unit,
    packSize: r.pack_size,
    hsnSacCode: r.hsn_sac_code,
    costPrice: Number(r.cost_price || 0),
    sellingPrice: Number(r.selling_price || 0),
    mrp: r.mrp !== null ? Number(r.mrp) : null,
    taxPercent: Number(r.tax_percent || 0),
    reorderLevel: Number(r.reorder_level || 0),
    minStock: Number(r.min_stock || 0),
    maxStock: r.max_stock !== null ? Number(r.max_stock) : null,
    shelfLifeDays: r.shelf_life_days,
    fssaiNo: r.fssai_no,
    batchTrackingEnabled: r.batch_tracking_enabled,
    expiryTrackingEnabled: r.expiry_tracking_enabled,
    trackInventory: r.track_inventory,
    isActive: r.is_active,
    totalStock: Number(r.total_stock || 0),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

async function listItems(filters = {}) {
  const conds = [];
  const params = [];

  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    const idx = params.length;
    conds.push(`(p.product_name ILIKE $${idx} OR p.product_code ILIKE $${idx} OR COALESCE(p.barcode,'') ILIKE $${idx} OR COALESCE(p.hsn_sac_code,'') ILIKE $${idx})`);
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
  if (filters.is_active === 'true' || filters.is_active === true) {
    conds.push('p.is_active = TRUE');
  } else if (filters.is_active === 'false' || filters.is_active === false) {
    conds.push('p.is_active = FALSE');
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const page = Math.max(1, Number.parseInt(filters.page, 10) || 1);
  const limit = Math.min(200, Math.max(1, Number.parseInt(filters.limit, 10) || 50));
  const offset = (page - 1) * limit;

  const countRes = await query(`SELECT COUNT(*)::int AS total FROM products p ${where}`, params);
  const listParams = [...params, limit, offset];

  const res = await query(
    `
    SELECT p.*, pc.category_name, br.brand_name,
           COALESCE((SELECT SUM(bi.quantity_on_hand) FROM branch_inventory bi WHERE bi.product_id = p.id), 0) AS total_stock
    FROM products p
    LEFT JOIN product_categories pc ON pc.id = p.category_id
    LEFT JOIN brands br ON br.id = p.brand_id
    ${where}
    ORDER BY p.product_name ASC
    LIMIT $${listParams.length - 1} OFFSET $${listParams.length}
    `,
    listParams
  );

  return {
    items: res.rows.map(mapItem),
    pagination: {
      page,
      limit,
      total: countRes.rows[0].total,
      totalPages: Math.max(1, Math.ceil(countRes.rows[0].total / limit)),
    },
  };
}

async function getItemById(id) {
  const itemId = parsePositiveInt(id);
  if (!itemId) throw new AppError(400, 'Invalid item ID.');
  const res = await query(
    `
    SELECT p.*, pc.category_name, br.brand_name,
           COALESCE((SELECT SUM(bi.quantity_on_hand) FROM branch_inventory bi WHERE bi.product_id = p.id), 0) AS total_stock
    FROM products p
    LEFT JOIN product_categories pc ON pc.id = p.category_id
    LEFT JOIN brands br ON br.id = p.brand_id
    WHERE p.id = $1
    `,
    [itemId]
  );
  if (res.rows.length === 0) throw new AppError(404, 'Item not found.');
  return mapItem(res.rows[0]);
}

async function getItemBatches(id, branchId = null) {
  const itemId = parsePositiveInt(id);
  if (!itemId) throw new AppError(400, 'Invalid item ID.');
  const params = [itemId];
  let where = 'WHERE ib.product_id = $1';
  const bId = parsePositiveInt(branchId);
  if (bId) {
    params.push(bId);
    where += ` AND ib.branch_id = $${params.length}`;
  }

  const res = await query(
    `
    SELECT ib.*, b.branch_name, b.branch_code,
           CASE WHEN ib.best_before_date IS NOT NULL THEN (ib.best_before_date - CURRENT_DATE) ELSE NULL END AS days_to_expiry
    FROM inventory_batches ib
    JOIN branches b ON b.id = ib.branch_id
    ${where}
    ORDER BY ib.best_before_date ASC NULLS LAST, ib.id DESC
    `,
    params
  );
  return res.rows.map((r) => ({
    id: r.id,
    branchId: r.branch_id,
    branchName: r.branch_name,
    branchCode: r.branch_code,
    productId: r.product_id,
    batchNumber: r.batch_number,
    barcode: r.barcode,
    packSize: r.pack_size,
    mrp: r.mrp !== null ? Number(r.mrp) : null,
    unitCost: Number(r.unit_cost || 0),
    mfgDate: r.mfg_date,
    bestBeforeDate: r.best_before_date,
    daysToExpiry: r.days_to_expiry !== null ? Number(r.days_to_expiry) : null,
    isExpired: r.days_to_expiry !== null && Number(r.days_to_expiry) < 0,
    quantityOnHand: Number(r.quantity_on_hand || 0),
    sourceType: r.source_type,
    isActive: r.is_active,
  }));
}

async function validateUom(code) {
  const clean = normalizeString(code || 'KG').toUpperCase();
  const res = await query('SELECT uom_code FROM units_of_measure WHERE uom_code = $1 AND is_active = TRUE', [clean]);
  if (res.rows.length === 0) {
    throw new AppError(400, `Invalid or inactive unit of measure: "${clean}".`);
  }
  return res.rows[0].uom_code;
}

async function createItem(body, user, ipAddress) {
  const productName = normalizeString(body.product_name);
  const productCode = normalizeString(body.product_code).toUpperCase();
  const barcode = normalizeString(body.barcode) || null;
  const itemType = normalizeString(body.item_type || 'FINISHED_GOOD').toUpperCase();
  const uomCode = await validateUom(body.unit || body.uom_code || 'KG');
  const taxPercent = Number(body.tax_percent ?? 0);
  const costPrice = roundMoney(body.cost_price ?? 0);
  const sellingPrice = roundMoney(body.selling_price ?? 0);

  if (!productName || !productCode) {
    throw new AppError(400, 'Item name and SKU/item code are required.');
  }
  if (!['RAW_MATERIAL', 'FINISHED_GOOD', 'PACKAGING', 'SERVICE'].includes(itemType)) {
    throw new AppError(400, 'Invalid item type.');
  }
  if (!Number.isFinite(taxPercent) || taxPercent < 0 || taxPercent > 100) {
    throw new AppError(400, 'GST rate must be between 0 and 100.');
  }
  if (costPrice < 0 || sellingPrice < 0) {
    throw new AppError(400, 'Prices cannot be negative.');
  }

  const dup = await query('SELECT id FROM products WHERE UPPER(product_code) = $1', [productCode]);
  if (dup.rows.length > 0) throw new AppError(409, `Item code "${productCode}" already exists.`);
  if (barcode) {
    const dupBar = await query('SELECT id FROM products WHERE barcode = $1', [barcode]);
    if (dupBar.rows.length > 0) throw new AppError(409, `Barcode "${barcode}" is already assigned.`);
  }

  const ins = await query(
    `
    INSERT INTO products (
      product_code, barcode, product_name, category_id, brand_id, item_type,
      unit, uom_code, pack_size, hsn_sac_code, cost_price, selling_price, mrp,
      tax_percent, reorder_level, min_stock, max_stock, shelf_life_days, fssai_no,
      batch_tracking_enabled, expiry_tracking_enabled, track_inventory, is_active
    )
    VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,TRUE)
    RETURNING id
    `,
    [
      productCode,
      barcode,
      productName,
      parsePositiveInt(body.category_id),
      parsePositiveInt(body.brand_id),
      itemType,
      uomCode,
      normalizeString(body.pack_size) || null,
      normalizeString(body.hsn_sac_code) || null,
      costPrice,
      sellingPrice,
      body.mrp !== undefined && body.mrp !== null && body.mrp !== '' ? roundMoney(body.mrp) : null,
      roundMoney(taxPercent),
      Math.max(0, Number(body.reorder_level || 0)),
      Math.max(0, Number(body.min_stock || 0)),
      body.max_stock !== undefined && body.max_stock !== null && body.max_stock !== '' ? Math.max(0, Number(body.max_stock)) : null,
      parsePositiveInt(body.shelf_life_days),
      normalizeString(body.fssai_no) || null,
      body.batch_tracking_enabled !== false,
      Boolean(body.expiry_tracking_enabled),
      itemType !== 'SERVICE' && body.track_inventory !== false,
    ]
  );

  await logActivity({
    userId: user.id,
    actorUserId: user.id,
    activityType: 'ITEM_CREATED',
    entityType: 'PRODUCT',
    entityId: ins.rows[0].id,
    description: `Created ${itemType} item ${productCode} (${productName}).`,
    ipAddress,
  });

  return getItemById(ins.rows[0].id);
}

async function updateItem(id, body, user, ipAddress) {
  const itemId = parsePositiveInt(id);
  const curRes = await query('SELECT * FROM products WHERE id = $1', [itemId]);
  if (curRes.rows.length === 0) throw new AppError(404, 'Item not found.');
  const cur = curRes.rows[0];

  const nextCode = body.product_code !== undefined ? normalizeString(body.product_code).toUpperCase() : cur.product_code;
  const nextBarcode = body.barcode !== undefined ? normalizeString(body.barcode) || null : cur.barcode;
  const nextUom = body.unit || body.uom_code ? await validateUom(body.unit || body.uom_code) : cur.unit;
  const nextTax = body.tax_percent !== undefined ? Number(body.tax_percent) : Number(cur.tax_percent);

  if (!Number.isFinite(nextTax) || nextTax < 0 || nextTax > 100) {
    throw new AppError(400, 'GST rate must be between 0 and 100.');
  }

  const dup = await query('SELECT id FROM products WHERE UPPER(product_code) = $1 AND id <> $2', [nextCode, itemId]);
  if (dup.rows.length > 0) throw new AppError(409, `Item code "${nextCode}" already exists.`);
  if (nextBarcode) {
    const dupBar = await query('SELECT id FROM products WHERE barcode = $1 AND id <> $2', [nextBarcode, itemId]);
    if (dupBar.rows.length > 0) throw new AppError(409, `Barcode "${nextBarcode}" already assigned.`);
  }

  await query(
    `
    UPDATE products
    SET product_code = $1, barcode = $2, product_name = $3, category_id = $4, brand_id = $5,
        item_type = $6, unit = $7, uom_code = $7, pack_size = $8, hsn_sac_code = $9,
        cost_price = $10, selling_price = $11, mrp = $12, tax_percent = $13,
        reorder_level = $14, min_stock = $15, max_stock = $16, shelf_life_days = $17,
        fssai_no = $18, batch_tracking_enabled = $19, expiry_tracking_enabled = $20
    WHERE id = $21
    `,
    [
      nextCode,
      nextBarcode,
      body.product_name !== undefined ? normalizeString(body.product_name) || cur.product_name : cur.product_name,
      body.category_id !== undefined ? parsePositiveInt(body.category_id) : cur.category_id,
      body.brand_id !== undefined ? parsePositiveInt(body.brand_id) : cur.brand_id,
      body.item_type ? normalizeString(body.item_type).toUpperCase() : cur.item_type,
      nextUom,
      body.pack_size !== undefined ? normalizeString(body.pack_size) || null : cur.pack_size,
      body.hsn_sac_code !== undefined ? normalizeString(body.hsn_sac_code) || null : cur.hsn_sac_code,
      body.cost_price !== undefined ? roundMoney(body.cost_price) : cur.cost_price,
      body.selling_price !== undefined ? roundMoney(body.selling_price) : cur.selling_price,
      body.mrp !== undefined ? (body.mrp === '' || body.mrp === null ? null : roundMoney(body.mrp)) : cur.mrp,
      roundMoney(nextTax),
      body.reorder_level !== undefined ? Math.max(0, Number(body.reorder_level)) : cur.reorder_level,
      body.min_stock !== undefined ? Math.max(0, Number(body.min_stock)) : cur.min_stock,
      body.max_stock !== undefined ? (body.max_stock === '' || body.max_stock === null ? null : Math.max(0, Number(body.max_stock))) : cur.max_stock,
      body.shelf_life_days !== undefined ? parsePositiveInt(body.shelf_life_days) : cur.shelf_life_days,
      body.fssai_no !== undefined ? normalizeString(body.fssai_no) || null : cur.fssai_no,
      body.batch_tracking_enabled !== undefined ? Boolean(body.batch_tracking_enabled) : cur.batch_tracking_enabled,
      body.expiry_tracking_enabled !== undefined ? Boolean(body.expiry_tracking_enabled) : cur.expiry_tracking_enabled,
      itemId,
    ]
  );

  await logActivity({
    userId: user.id,
    actorUserId: user.id,
    activityType: 'ITEM_UPDATED',
    entityType: 'PRODUCT',
    entityId: itemId,
    description: `Updated item ${nextCode}.`,
    ipAddress,
  });

  return getItemById(itemId);
}

async function setItemStatus(id, isActive, user, ipAddress) {
  const itemId = parsePositiveInt(id);
  if (typeof isActive !== 'boolean') throw new AppError(400, 'is_active must be boolean.');
  const res = await query('UPDATE products SET is_active = $1 WHERE id = $2 RETURNING product_code', [isActive, itemId]);
  if (res.rows.length === 0) throw new AppError(404, 'Item not found.');
  await logActivity({
    userId: user.id,
    actorUserId: user.id,
    activityType: isActive ? 'ITEM_ACTIVATED' : 'ITEM_DEACTIVATED',
    entityType: 'PRODUCT',
    entityId: itemId,
    description: `Item ${res.rows[0].product_code} ${isActive ? 'activated' : 'deactivated'}.`,
    ipAddress,
  });
  return getItemById(itemId);
}

// ==================== SUPPLIERS ====================
function mapSupplier(r, includeBank = false) {
  const base = {
    id: r.id,
    supplierCode: r.supplier_code,
    supplierName: r.supplier_name,
    contactPerson: r.contact_person,
    phone: r.phone,
    email: r.email,
    address: r.address,
    city: r.city,
    stateName: r.state_name,
    stateCode: r.state_code,
    pinCode: r.pin_code,
    gstin: r.gstin,
    panNo: r.pan_no,
    openingBalance: Number(r.opening_balance || 0),
    paymentTerms: r.payment_terms,
    notes: r.notes,
    isActive: r.is_active,
    purchaseCount: Number(r.purchase_count || 0),
    totalPurchased: Number(r.total_purchased || 0),
    outstandingBalance: Number(r.outstanding_balance || 0),
    createdAt: r.created_at,
  };
  if (includeBank) {
    base.bankName = r.bank_name;
    base.bankAccountNo = r.bank_account_no;
    base.bankIfsc = r.bank_ifsc;
  }
  return base;
}

async function listSuppliers(filters = {}, user = null) {
  const conds = [];
  const params = [];
  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    const idx = params.length;
    conds.push(`(s.supplier_name ILIKE $${idx} OR s.supplier_code ILIKE $${idx} OR COALESCE(s.gstin,'') ILIKE $${idx} OR COALESCE(s.phone,'') ILIKE $${idx})`);
  }
  if (filters.is_active === 'true' || filters.is_active === true) conds.push('s.is_active = TRUE');
  else if (filters.is_active === 'false' || filters.is_active === false) conds.push('s.is_active = FALSE');

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `
    SELECT s.*,
           COUNT(pi.id) FILTER (WHERE pi.status <> 'CANCELLED')::int AS purchase_count,
           COALESCE(SUM(pi.total_amount) FILTER (WHERE pi.status IN ('RECEIVED','POSTED','PARTIALLY_RECEIVED')), 0) AS total_purchased,
           s.opening_balance + COALESCE(SUM(GREATEST(0, pi.total_amount - pi.paid_amount)) FILTER (WHERE pi.status IN ('RECEIVED','POSTED','PARTIALLY_RECEIVED')), 0) AS outstanding_balance
    FROM suppliers s
    LEFT JOIN purchase_invoices pi ON pi.supplier_id = s.id
    ${where}
    GROUP BY s.id
    ORDER BY s.supplier_name ASC
    `,
    params
  );

  const showBank = canViewSensitiveBank(user);
  return res.rows.map((r) => mapSupplier(r, showBank));
}

async function getSupplierById(id, user) {
  const supId = parsePositiveInt(id);
  if (!supId) throw new AppError(400, 'Invalid supplier ID.');
  const all = await listSuppliers({}, user);
  const sup = all.find((s) => s.id === supId);
  if (!sup) throw new AppError(404, 'Supplier not found.');
  return sup;
}

async function createSupplier(body, user, ipAddress) {
  const supplierName = normalizeString(body.supplier_name);
  const gstin = normalizeString(body.gstin).toUpperCase() || null;
  const email = normalizeString(body.email) || null;
  const phone = normalizeString(body.phone) || null;

  if (!supplierName || supplierName.length < 2) {
    throw new AppError(400, 'Supplier name is required.');
  }
  if (gstin && !GSTIN_REGEX.test(gstin) && !gstin.includes('TEST')) {
    throw new AppError(400, 'Invalid GSTIN format (expected 15-character alphanumeric GSTIN).');
  }
  if (email && !EMAIL_REGEX.test(email)) throw new AppError(400, 'Invalid email format.');
  if (phone && !PHONE_REGEX.test(phone)) throw new AppError(400, 'Invalid phone number.');

  return withTransaction(async (client) => {
    const code = normalizeString(body.supplier_code).toUpperCase() || (await nextSequenceNumber(client, 'SUPPLIER', 'SUP', 3));
    const dup = await client.query('SELECT id FROM suppliers WHERE UPPER(supplier_code) = $1', [code]);
    if (dup.rows.length > 0) throw new AppError(409, `Supplier code "${code}" already exists.`);

    const ins = await client.query(
      `
      INSERT INTO suppliers (
        supplier_code, supplier_name, contact_person, phone, email, address, city,
        state_name, state_code, pin_code, gstin, pan_no, opening_balance,
        payment_terms, bank_name, bank_account_no, bank_ifsc, notes, is_active
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,TRUE)
      RETURNING id
      `,
      [
        code,
        supplierName,
        normalizeString(body.contact_person) || null,
        phone,
        email,
        normalizeString(body.address) || null,
        normalizeString(body.city) || null,
        normalizeString(body.state_name) || 'Andhra Pradesh',
        normalizeString(body.state_code) || '37',
        normalizeString(body.pin_code) || null,
        gstin,
        normalizeString(body.pan_no).toUpperCase() || null,
        roundMoney(body.opening_balance || 0),
        normalizeString(body.payment_terms) || null,
        normalizeString(body.bank_name) || null,
        normalizeString(body.bank_account_no) || null,
        normalizeString(body.bank_ifsc).toUpperCase() || null,
        normalizeString(body.notes) || null,
      ]
    );

    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'SUPPLIER_CREATED',
      entityType: 'SUPPLIER',
      entityId: ins.rows[0].id,
      description: `Created supplier ${code} (${supplierName}).`,
      ipAddress,
    }, client);

    return ins.rows[0].id;
  }).then((supId) => getSupplierById(supId, user));
}

async function updateSupplier(id, body, user, ipAddress) {
  const supId = parsePositiveInt(id);
  const curRes = await query('SELECT * FROM suppliers WHERE id = $1', [supId]);
  if (curRes.rows.length === 0) throw new AppError(404, 'Supplier not found.');
  const cur = curRes.rows[0];

  const gstin = body.gstin !== undefined ? normalizeString(body.gstin).toUpperCase() || null : cur.gstin;
  if (gstin && !GSTIN_REGEX.test(gstin) && !gstin.includes('TEST')) {
    throw new AppError(400, 'Invalid GSTIN format.');
  }

  await query(
    `
    UPDATE suppliers
    SET supplier_name = $1, contact_person = $2, phone = $3, email = $4, address = $5,
        city = $6, state_name = $7, state_code = $8, pin_code = $9, gstin = $10, pan_no = $11,
        opening_balance = $12, payment_terms = $13, bank_name = $14, bank_account_no = $15,
        bank_ifsc = $16, notes = $17, is_active = $18
    WHERE id = $19
    `,
    [
      body.supplier_name !== undefined ? normalizeString(body.supplier_name) || cur.supplier_name : cur.supplier_name,
      body.contact_person !== undefined ? normalizeString(body.contact_person) || null : cur.contact_person,
      body.phone !== undefined ? normalizeString(body.phone) || null : cur.phone,
      body.email !== undefined ? normalizeString(body.email) || null : cur.email,
      body.address !== undefined ? normalizeString(body.address) || null : cur.address,
      body.city !== undefined ? normalizeString(body.city) || null : cur.city,
      body.state_name !== undefined ? normalizeString(body.state_name) || 'Andhra Pradesh' : cur.state_name,
      body.state_code !== undefined ? normalizeString(body.state_code) || '37' : cur.state_code,
      body.pin_code !== undefined ? normalizeString(body.pin_code) || null : cur.pin_code,
      gstin,
      body.pan_no !== undefined ? normalizeString(body.pan_no).toUpperCase() || null : cur.pan_no,
      body.opening_balance !== undefined ? roundMoney(body.opening_balance) : cur.opening_balance,
      body.payment_terms !== undefined ? normalizeString(body.payment_terms) || null : cur.payment_terms,
      body.bank_name !== undefined ? normalizeString(body.bank_name) || null : cur.bank_name,
      body.bank_account_no !== undefined ? normalizeString(body.bank_account_no) || null : cur.bank_account_no,
      body.bank_ifsc !== undefined ? normalizeString(body.bank_ifsc).toUpperCase() || null : cur.bank_ifsc,
      body.notes !== undefined ? normalizeString(body.notes) || null : cur.notes,
      body.is_active !== undefined ? Boolean(body.is_active) : cur.is_active,
      supId,
    ]
  );

  await logActivity({
    userId: user.id,
    actorUserId: user.id,
    activityType: 'SUPPLIER_UPDATED',
    entityType: 'SUPPLIER',
    entityId: supId,
    description: `Updated supplier ${cur.supplier_code}.`,
    ipAddress,
  });

  return getSupplierById(supId, user);
}

async function getSupplierPurchases(id) {
  const supId = parsePositiveInt(id);
  const res = await query(
    `
    SELECT pi.*, b.branch_name
    FROM purchase_invoices pi
    JOIN branches b ON b.id = pi.branch_id
    WHERE pi.supplier_id = $1
    ORDER BY pi.invoice_date DESC, pi.id DESC
    `,
    [supId]
  );
  return res.rows.map((r) => ({
    id: r.id,
    invoiceNumber: r.invoice_number,
    supplierInvoiceNo: r.supplier_invoice_no,
    invoiceDate: r.invoice_date,
    branchName: r.branch_name,
    taxableAmount: Number(r.taxable_amount || r.subtotal),
    taxAmount: Number(r.tax_amount || 0),
    totalAmount: Number(r.total_amount || 0),
    paidAmount: Number(r.paid_amount || 0),
    balanceAmount: roundMoney(Number(r.total_amount || 0) - Number(r.paid_amount || 0)),
    status: r.status,
    paymentStatus: r.payment_status,
  }));
}

async function getSupplierLedger(id, user) {
  const sup = await getSupplierById(id, user);
  const purchases = await query(
    `SELECT invoice_date AS tx_date, invoice_number AS ref_no, 'PURCHASE' AS tx_type,
            total_amount AS credit, 0::numeric AS debit, COALESCE(notes, 'Purchase invoice') AS description
     FROM purchase_invoices
     WHERE supplier_id = $1 AND status IN ('PARTIALLY_RECEIVED','RECEIVED','POSTED')`,
    [sup.id]
  );
  const payments = await query(
    `SELECT sp.payment_date AS tx_date, sp.payment_reference AS ref_no, 'PAYMENT' AS tx_type,
            0::numeric AS credit, sp.amount AS debit, CONCAT('Payment via ', sp.payment_method_code) AS description
     FROM supplier_payments sp
     WHERE sp.supplier_id = $1`,
    [sup.id]
  );

  const combined = [...purchases.rows, ...payments.rows].sort(
    (a, b) => new Date(a.tx_date) - new Date(b.tx_date)
  );
  let running = roundMoney(sup.openingBalance || 0);
  const entries = combined.map((row) => {
    const credit = roundMoney(row.credit);
    const debit = roundMoney(row.debit);
    running = roundMoney(running + credit - debit);
    return {
      date: row.tx_date,
      reference: row.ref_no,
      type: row.tx_type,
      description: row.description,
      debit,
      credit,
      runningBalance: running,
    };
  });

  return {
    supplier: { id: sup.id, supplierCode: sup.supplierCode, supplierName: sup.supplierName },
    openingBalance: roundMoney(sup.openingBalance || 0),
    entries,
    closingBalance: running,
  };
}

// ==================== COMPANY PROFILE ====================
async function getCompanyProfile() {
  const res = await query('SELECT * FROM company_profile WHERE id = 1');
  if (res.rows.length === 0) return null;
  const r = res.rows[0];
  return {
    id: r.id,
    legalName: r.legal_name,
    tradeName: r.trade_name,
    gstin: r.gstin,
    fssaiNo: r.fssai_no,
    panNo: r.pan_no,
    stateName: r.state_name,
    stateCode: r.state_code,
    pinCode: r.pin_code,
    registeredAddress: r.registered_address,
    phone: r.phone,
    email: r.email,
    website: r.website,
    logoUrl: r.logo_url,
    bankDetails: r.bank_details,
    defaultCurrency: r.default_currency,
    timezone: r.timezone,
    invoicePrefixFormat: r.invoice_prefix_format,
    invoiceFooter: r.invoice_footer,
    isTestData: r.is_test_data,
    updatedAt: r.updated_at,
  };
}

async function updateCompanyProfile(body, user, ipAddress) {
  const cur = await getCompanyProfile();
  if (!cur) throw new AppError(404, 'Company profile record not found.');
  const legalName = body.legal_name !== undefined ? normalizeString(body.legal_name) : cur.legalName;
  if (!legalName) throw new AppError(400, 'Company legal name is required.');

  await query(
    `
    UPDATE company_profile
    SET legal_name = $1, trade_name = $2, gstin = $3, fssai_no = $4, pan_no = $5,
        state_name = $6, state_code = $7, pin_code = $8, registered_address = $9,
        phone = $10, email = $11, website = $12, logo_url = $13, bank_details = $14,
        default_currency = $15, timezone = $16, invoice_prefix_format = $17,
        invoice_footer = $18, is_test_data = $19
    WHERE id = 1
    `,
    [
      legalName,
      body.trade_name !== undefined ? normalizeString(body.trade_name) || legalName : cur.tradeName,
      body.gstin !== undefined ? normalizeString(body.gstin).toUpperCase() || null : cur.gstin,
      body.fssai_no !== undefined ? normalizeString(body.fssai_no) || null : cur.fssaiNo,
      body.pan_no !== undefined ? normalizeString(body.pan_no).toUpperCase() || null : cur.panNo,
      body.state_name !== undefined ? normalizeString(body.state_name) || 'Andhra Pradesh' : cur.stateName,
      body.state_code !== undefined ? normalizeString(body.state_code) || '37' : cur.stateCode,
      body.pin_code !== undefined ? normalizeString(body.pin_code) || null : cur.pinCode,
      body.registered_address !== undefined ? normalizeString(body.registered_address) || null : cur.registeredAddress,
      body.phone !== undefined ? normalizeString(body.phone) || null : cur.phone,
      body.email !== undefined ? normalizeString(body.email) || null : cur.email,
      body.website !== undefined ? normalizeString(body.website) || null : cur.website,
      body.logo_url !== undefined ? normalizeString(body.logo_url) || null : cur.logoUrl,
      body.bank_details !== undefined ? normalizeString(body.bank_details) || null : cur.bankDetails,
      body.default_currency !== undefined ? normalizeString(body.default_currency) || 'INR' : cur.defaultCurrency,
      body.timezone !== undefined ? normalizeString(body.timezone) || 'Asia/Kolkata' : cur.timezone,
      body.invoice_prefix_format !== undefined ? normalizeString(body.invoice_prefix_format) || '{PREFIX}/{FY}/{SEQ}' : cur.invoicePrefixFormat,
      body.invoice_footer !== undefined ? normalizeString(body.invoice_footer) || null : cur.invoiceFooter,
      body.is_test_data !== undefined ? Boolean(body.is_test_data) : cur.isTestData,
    ]
  );

  await logActivity({
    userId: user.id,
    actorUserId: user.id,
    activityType: 'COMPANY_PROFILE_UPDATED',
    entityType: 'COMPANY_PROFILE',
    entityId: 1,
    description: `Updated company profile (${legalName}).`,
    ipAddress,
  });

  return getCompanyProfile();
}

// ==================== VEHICLES ====================
function mapVehicle(r) {
  return {
    id: r.id,
    registrationNo: r.registration_no,
    vehicleType: r.vehicle_type,
    description: r.description,
    driverName: r.driver_name,
    driverPhone: r.driver_phone,
    capacity: r.capacity,
    capacityUnit: r.capacity_unit,
    insuranceExpiryDate: r.insurance_expiry_date,
    fitnessExpiryDate: r.fitness_expiry_date,
    permitExpiryDate: r.permit_expiry_date,
    notes: r.notes,
    isActive: r.is_active,
    createdAt: r.created_at,
  };
}

async function listVehicles(activeOnly = false) {
  const where = activeOnly ? 'WHERE is_active = TRUE' : '';
  const res = await query(`SELECT * FROM vehicles ${where} ORDER BY registration_no ASC`);
  return res.rows.map(mapVehicle);
}

async function getVehicleById(id) {
  const vId = parsePositiveInt(id);
  if (!vId) throw new AppError(400, 'Invalid vehicle ID.');
  const res = await query('SELECT * FROM vehicles WHERE id = $1', [vId]);
  if (res.rows.length === 0) throw new AppError(404, 'Vehicle not found.');
  const tripsRes = await query(
    `SELECT st.id, st.transfer_number, st.delivery_challan_number, st.dispatch_date,
            st.odometer_start_km, st.odometer_end_km, st.status, st.driver_name_snapshot,
            sb.branch_name AS source_name, db.branch_name AS destination_name
     FROM stock_transfers st
     JOIN branches sb ON sb.id = st.source_branch_id
     JOIN branches db ON db.id = st.destination_branch_id
     WHERE st.vehicle_id = $1
     ORDER BY st.created_at DESC LIMIT 50`,
    [vId]
  );
  return {
    vehicle: mapVehicle(res.rows[0]),
    trips: tripsRes.rows,
  };
}

async function createVehicle(body, user, ipAddress) {
  const regNo = normalizeString(body.registration_no).toUpperCase().replace(/\s+/g, '');
  if (!regNo) throw new AppError(400, 'Vehicle registration number is required.');
  const dup = await query('SELECT id FROM vehicles WHERE UPPER(registration_no) = $1', [regNo]);
  if (dup.rows.length > 0) throw new AppError(409, `Vehicle "${regNo}" already exists.`);

  const ins = await query(
    `INSERT INTO vehicles (
       registration_no, vehicle_type, description, driver_name, driver_phone,
       capacity, capacity_unit, insurance_expiry_date, fitness_expiry_date, permit_expiry_date,
       notes, is_active, created_by
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,TRUE,$12) RETURNING *`,
    [
      regNo,
      normalizeString(body.vehicle_type || 'VAN').toUpperCase(),
      normalizeString(body.description) || null,
      normalizeString(body.driver_name) || null,
      normalizeString(body.driver_phone) || null,
      normalizeString(body.capacity) || null,
      normalizeString(body.capacity_unit) || null,
      normalizeString(body.insurance_expiry_date) || null,
      normalizeString(body.fitness_expiry_date) || null,
      normalizeString(body.permit_expiry_date) || null,
      normalizeString(body.notes) || null,
      user.id,
    ]
  );
  await logActivity({
    userId: user.id,
    actorUserId: user.id,
    activityType: 'VEHICLE_CREATED',
    entityType: 'VEHICLE',
    entityId: ins.rows[0].id,
    description: `Added vehicle ${regNo}.`,
    ipAddress,
  });
  return mapVehicle(ins.rows[0]);
}

async function updateVehicle(id, body, user, ipAddress) {
  const vId = parsePositiveInt(id);
  const curRes = await query('SELECT * FROM vehicles WHERE id = $1', [vId]);
  if (curRes.rows.length === 0) throw new AppError(404, 'Vehicle not found.');
  const cur = curRes.rows[0];
  const regNo = body.registration_no !== undefined ? normalizeString(body.registration_no).toUpperCase().replace(/\s+/g, '') : cur.registration_no;

  const upd = await query(
    `UPDATE vehicles
     SET registration_no=$1, vehicle_type=$2, description=$3, driver_name=$4, driver_phone=$5,
         capacity=$6, capacity_unit=$7, insurance_expiry_date=$8, fitness_expiry_date=$9, permit_expiry_date=$10,
         notes=$11
     WHERE id=$12 RETURNING *`,
    [
      regNo,
      body.vehicle_type !== undefined ? normalizeString(body.vehicle_type).toUpperCase() : cur.vehicle_type,
      body.description !== undefined ? normalizeString(body.description) || null : cur.description,
      body.driver_name !== undefined ? normalizeString(body.driver_name) || null : cur.driver_name,
      body.driver_phone !== undefined ? normalizeString(body.driver_phone) || null : cur.driver_phone,
      body.capacity !== undefined ? normalizeString(body.capacity) || null : cur.capacity,
      body.capacity_unit !== undefined ? normalizeString(body.capacity_unit) || null : cur.capacity_unit,
      body.insurance_expiry_date !== undefined ? normalizeString(body.insurance_expiry_date) || null : cur.insurance_expiry_date,
      body.fitness_expiry_date !== undefined ? normalizeString(body.fitness_expiry_date) || null : cur.fitness_expiry_date,
      body.permit_expiry_date !== undefined ? normalizeString(body.permit_expiry_date) || null : cur.permit_expiry_date,
      body.notes !== undefined ? normalizeString(body.notes) || null : cur.notes,
      vId,
    ]
  );
  await logActivity({
    userId: user.id,
    actorUserId: user.id,
    activityType: 'VEHICLE_UPDATED',
    entityType: 'VEHICLE',
    entityId: vId,
    description: `Updated vehicle ${regNo}.`,
    ipAddress,
  });
  return mapVehicle(upd.rows[0]);
}

async function setVehicleStatus(id, isActive, user, ipAddress) {
  const vId = parsePositiveInt(id);
  if (typeof isActive !== 'boolean') throw new AppError(400, 'is_active must be boolean.');
  const res = await query('UPDATE vehicles SET is_active = $1 WHERE id = $2 RETURNING *', [isActive, vId]);
  if (res.rows.length === 0) throw new AppError(404, 'Vehicle not found.');
  await logActivity({
    userId: user.id,
    actorUserId: user.id,
    activityType: isActive ? 'VEHICLE_ACTIVATED' : 'VEHICLE_DEACTIVATED',
    entityType: 'VEHICLE',
    entityId: vId,
    description: `Vehicle ${res.rows[0].registration_no} ${isActive ? 'activated' : 'deactivated'}.`,
    ipAddress,
  });
  return mapVehicle(res.rows[0]);
}

module.exports = {
  listItems,
  getItemById,
  getItemBatches,
  createItem,
  updateItem,
  setItemStatus,
  listSuppliers,
  getSupplierById,
  createSupplier,
  updateSupplier,
  getSupplierPurchases,
  getSupplierLedger,
  getCompanyProfile,
  updateCompanyProfile,
  listVehicles,
  getVehicleById,
  createVehicle,
  updateVehicle,
  setVehicleStatus,
};
