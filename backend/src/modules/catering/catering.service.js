const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/errors');
const { roundMoney, roundQty, toPaise } = require('../../utils/money');
const { nextSequenceNumber, nextBranchSeriesNumber, getIndianFinancialYear } = require('../../utils/sequences');
const { computeGstSplit, resolveSupplyContext } = require('../../utils/gst');
const { parsePositiveInt, normalizeString } = require('../../utils/validators');
const {
  postCateringPaymentJournal,
  postCateringInvoiceJournal,
} = require('../../utils/accountingPoster');

const BOOKING_TRANSITIONS = {
  DRAFT: ['CONFIRMED', 'ADVANCE_PENDING', 'CANCELLED'],
  CONFIRMED: ['ADVANCE_PENDING', 'PREPARATION_PENDING', 'IN_PREPARATION', 'CANCELLED'],
  ADVANCE_PENDING: ['CONFIRMED', 'PREPARATION_PENDING', 'IN_PREPARATION', 'CANCELLED'],
  PREPARATION_PENDING: ['IN_PREPARATION', 'CANCELLED'],
  IN_PREPARATION: ['READY_FOR_DISPATCH', 'CANCELLED'],
  READY_FOR_DISPATCH: ['DISPATCHED', 'CANCELLED'],
  DISPATCHED: ['DELIVERED', 'CANCELLED'],
  DELIVERED: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

async function recordHistory(client, entityType, entityId, fromStatus, toStatus, notes, userId) {
  await client.query(
    `
    INSERT INTO catering_status_history (entity_type, entity_id, from_status, to_status, notes, changed_by)
    VALUES ($1, $2, $3, $4, $5, $6)
    `,
    [entityType, entityId, fromStatus || null, toStatus, notes || null, userId || null]
  );
}

/**
 * Computes authoritative totals for catering quotation/booking items.
 */
async function computeCateringItems(client, rawItems = []) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new AppError(400, 'Add at least one item.');
  }

  const computed = [];
  let subtotal = 0;
  let totalDiscount = 0;
  let totalTaxable = 0;
  let totalTax = 0;

  for (const item of rawItems) {
    const qty = roundQty(item.quantity);
    if (qty <= 0) throw new AppError(400, 'Item quantity must be greater than zero.');

    const productId = parsePositiveInt(item.product_id);
    let itemName = normalizeString(item.item_name);
    let itemCode = normalizeString(item.item_code) || null;
    let unit = normalizeString(item.unit) || 'PCS';
    let unitPrice = roundMoney(item.unit_price ?? 0);
    let taxPercent = roundMoney(item.tax_percent ?? 0);
    let isCustom = Boolean(item.is_custom_item || !productId);

    if (productId) {
      const pRes = await client.query('SELECT * FROM products WHERE id = $1', [productId]);
      if (pRes.rows.length === 0) throw new AppError(400, `Product ID ${productId} not found.`);
      const p = pRes.rows[0];
      itemName = itemName || p.product_name;
      itemCode = itemCode || p.product_code;
      unit = item.unit ? normalizeString(item.unit) : p.unit;
      if (item.unit_price === undefined || item.unit_price === null || item.unit_price === '') {
        unitPrice = roundMoney(p.selling_price);
      }
      if (item.tax_percent === undefined || item.tax_percent === null || item.tax_percent === '') {
        taxPercent = roundMoney(p.tax_percent);
      }
      isCustom = false;
    }

    if (!itemName) throw new AppError(400, 'Item name is required.');
    if (unitPrice < 0) throw new AppError(400, 'Unit price cannot be negative.');
    if (taxPercent < 0 || taxPercent > 100) throw new AppError(400, 'Tax percentage must be between 0 and 100.');

    const gross = roundMoney(unitPrice * qty);
    const discountAmount = Math.min(gross, roundMoney(item.discount_amount || 0));
    if (discountAmount < 0) throw new AppError(400, 'Discount cannot be negative.');
    const taxable = roundMoney(gross - discountAmount);
    const taxAmount = roundMoney((taxable * taxPercent) / 100);
    const lineTotal = roundMoney(taxable + taxAmount);

    subtotal += gross;
    totalDiscount += discountAmount;
    totalTaxable += taxable;
    totalTax += taxAmount;

    computed.push({
      productId,
      itemName,
      itemCode,
      unit,
      isCustom,
      quantity: qty,
      unitPrice,
      discountAmount,
      taxPercent,
      taxAmount,
      lineTotal,
    });
  }

  return {
    items: computed,
    subtotal: roundMoney(subtotal),
    discountAmount: roundMoney(totalDiscount),
    taxableAmount: roundMoney(totalTaxable),
    taxAmount: roundMoney(totalTax),
  };
}

// ==================== Enquiries ====================
async function createEnquiry(body, user) {
  const customerId = parsePositiveInt(body.customer_id);
  const branchId = parsePositiveInt(body.branch_id) || user.branchId;
  const eventType = normalizeString(body.event_type);
  const eventDate = normalizeString(body.event_date);
  const guestCount = parsePositiveInt(body.guest_count) || 1;

  if (!customerId) throw new AppError(400, 'Customer is required.');
  if (!branchId) throw new AppError(400, 'Branch is required.');
  if (!eventType) throw new AppError(400, 'Event type is required.');
  if (!eventDate) throw new AppError(400, 'Event date is required.');

  return withTransaction(async (client) => {
    const enquiryNumber = await nextSequenceNumber(client, 'CAT_ENQ', 'CENQ', 4);
    const ins = await client.query(
      `
      INSERT INTO catering_enquiries (
        enquiry_number, customer_id, branch_id, brand_id, assigned_user_id,
        event_type, event_date, delivery_time, guest_count,
        event_location, delivery_address, contact_person,
        special_instructions, enquiry_source, status, created_by
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'NEW', $15)
      RETURNING *
      `,
      [
        enquiryNumber,
        customerId,
        branchId,
        parsePositiveInt(body.brand_id),
        parsePositiveInt(body.assigned_user_id) || user.id,
        eventType,
        eventDate,
        normalizeString(body.delivery_time) || null,
        guestCount,
        normalizeString(body.event_location) || null,
        normalizeString(body.delivery_address) || null,
        normalizeString(body.contact_person) || null,
        normalizeString(body.special_instructions) || null,
        normalizeString(body.enquiry_source) || 'DIRECT',
        user.id,
      ]
    );
    const enquiry = ins.rows[0];

    if (Array.isArray(body.items)) {
      for (const item of body.items) {
        if (!normalizeString(item.item_name) && !parsePositiveInt(item.product_id)) continue;
        await client.query(
          `
          INSERT INTO catering_enquiry_items (enquiry_id, product_id, item_name, quantity, unit, notes)
          VALUES ($1, $2, $3, $4, $5, $6)
          `,
          [
            enquiry.id,
            parsePositiveInt(item.product_id),
            normalizeString(item.item_name) || 'Item',
            roundQty(item.quantity || 1),
            normalizeString(item.unit) || 'PCS',
            normalizeString(item.notes) || null,
          ]
        );
      }
    }

    await recordHistory(client, 'ENQUIRY', enquiry.id, null, 'NEW', 'Enquiry created.', user.id);
    return getEnquiryByIdWithClient(client.query.bind(client), enquiry.id);
  });
}

async function getEnquiryByIdWithClient(exec, id) {
  const res = await exec(
    `
    SELECT e.*, c.full_name AS customer_name, c.phone AS customer_phone, c.email AS customer_email,
           b.branch_name, br.brand_name, u.full_name AS assigned_user_name
    FROM catering_enquiries e
    JOIN customers c ON c.id = e.customer_id
    JOIN branches b ON b.id = e.branch_id
    LEFT JOIN brands br ON br.id = e.brand_id
    LEFT JOIN users u ON u.id = e.assigned_user_id
    WHERE e.id = $1
    `,
    [id]
  );
  if (res.rows.length === 0) return null;
  const e = res.rows[0];
  const itemsRes = await exec('SELECT * FROM catering_enquiry_items WHERE enquiry_id = $1 ORDER BY id ASC', [e.id]);
  const followUpsRes = await exec(
    `
    SELECT f.*, u.full_name AS created_by_name
    FROM catering_enquiry_follow_ups f
    LEFT JOIN users u ON u.id = f.created_by
    WHERE f.enquiry_id = $1
    ORDER BY f.follow_up_date DESC
    `,
    [e.id]
  );
  const histRes = await exec(
    `
    SELECT h.*, u.full_name AS changed_by_name
    FROM catering_status_history h
    LEFT JOIN users u ON u.id = h.changed_by
    WHERE h.entity_type = 'ENQUIRY' AND h.entity_id = $1
    ORDER BY h.created_at DESC
    `,
    [e.id]
  );

  return {
    id: e.id,
    enquiryNumber: e.enquiry_number,
    customerId: e.customer_id,
    customerName: e.customer_name,
    customerPhone: e.customer_phone,
    customerEmail: e.customer_email,
    branchId: e.branch_id,
    branchName: e.branch_name,
    brandId: e.brand_id,
    brandName: e.brand_name,
    assignedUserId: e.assigned_user_id,
    assignedUserName: e.assigned_user_name,
    eventType: e.event_type,
    eventDate: e.event_date,
    deliveryTime: e.delivery_time,
    guestCount: e.guest_count,
    eventLocation: e.event_location,
    deliveryAddress: e.delivery_address,
    contactPerson: e.contact_person,
    specialInstructions: e.special_instructions,
    enquirySource: e.enquiry_source,
    status: e.status,
    createdAt: e.created_at,
    items: itemsRes.rows,
    followUps: followUpsRes.rows,
    history: histRes.rows,
  };
}

async function listEnquiries(filters = {}) {
  const conds = [];
  const params = [];

  if (filters.status) {
    params.push(String(filters.status).toUpperCase());
    conds.push(`e.status = $${params.length}`);
  }
  if (parsePositiveInt(filters.branch_id)) {
    params.push(parsePositiveInt(filters.branch_id));
    conds.push(`e.branch_id = $${params.length}`);
  }
  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    const idx = params.length;
    conds.push(`(e.enquiry_number ILIKE $${idx} OR c.full_name ILIKE $${idx} OR e.event_type ILIKE $${idx})`);
  }
  if (filters.from_date) {
    params.push(filters.from_date);
    conds.push(`e.event_date >= $${params.length}`);
  }
  if (filters.to_date) {
    params.push(filters.to_date);
    conds.push(`e.event_date <= $${params.length}`);
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `
    SELECT e.*, c.full_name AS customer_name, c.phone AS customer_phone,
           b.branch_name, u.full_name AS assigned_user_name
    FROM catering_enquiries e
    JOIN customers c ON c.id = e.customer_id
    JOIN branches b ON b.id = e.branch_id
    LEFT JOIN users u ON u.id = e.assigned_user_id
    ${where}
    ORDER BY e.created_at DESC
    LIMIT 100
    `,
    params
  );

  return res.rows.map((e) => ({
    id: e.id,
    enquiryNumber: e.enquiry_number,
    customerId: e.customer_id,
    customerName: e.customer_name,
    customerPhone: e.customer_phone,
    branchId: e.branch_id,
    branchName: e.branch_name,
    assignedUserName: e.assigned_user_name,
    eventType: e.event_type,
    eventDate: e.event_date,
    guestCount: e.guest_count,
    status: e.status,
    createdAt: e.created_at,
  }));
}

async function getEnquiryById(id) {
  const enqId = parsePositiveInt(id);
  if (!enqId) throw new AppError(400, 'Invalid enquiry ID.');
  const enq = await getEnquiryByIdWithClient(query, enqId);
  if (!enq) throw new AppError(404, 'Enquiry not found.');
  return enq;
}

async function updateEnquiry(id, body) {
  const enqId = parsePositiveInt(id);
  if (!enqId) throw new AppError(400, 'Invalid enquiry ID.');

  const cur = await query('SELECT * FROM catering_enquiries WHERE id = $1', [enqId]);
  if (cur.rows.length === 0) throw new AppError(404, 'Enquiry not found.');
  const e = cur.rows[0];

  await query(
    `
    UPDATE catering_enquiries
    SET event_type = $1,
        event_date = $2,
        delivery_time = $3,
        guest_count = $4,
        event_location = $5,
        delivery_address = $6,
        contact_person = $7,
        special_instructions = $8,
        assigned_user_id = $9
    WHERE id = $10
    `,
    [
      normalizeString(body.event_type) || e.event_type,
      normalizeString(body.event_date) || e.event_date,
      body.delivery_time !== undefined ? normalizeString(body.delivery_time) || null : e.delivery_time,
      parsePositiveInt(body.guest_count) || e.guest_count,
      body.event_location !== undefined ? normalizeString(body.event_location) || null : e.event_location,
      body.delivery_address !== undefined ? normalizeString(body.delivery_address) || null : e.delivery_address,
      body.contact_person !== undefined ? normalizeString(body.contact_person) || null : e.contact_person,
      body.special_instructions !== undefined ? normalizeString(body.special_instructions) || null : e.special_instructions,
      parsePositiveInt(body.assigned_user_id) || e.assigned_user_id,
      enqId,
    ]
  );

  return getEnquiryById(enqId);
}

async function updateEnquiryStatus(id, status, notes, user) {
  const enqId = parsePositiveInt(id);
  const nextStatus = normalizeString(status).toUpperCase();
  const validStatuses = ['NEW', 'CONTACTED', 'QUOTATION_PENDING', 'QUOTATION_SENT', 'CONFIRMED', 'LOST', 'CANCELLED'];
  if (!validStatuses.includes(nextStatus)) {
    throw new AppError(400, `Invalid enquiry status: ${nextStatus}`);
  }

  return withTransaction(async (client) => {
    const cur = await client.query('SELECT * FROM catering_enquiries WHERE id = $1 FOR UPDATE', [enqId]);
    if (cur.rows.length === 0) throw new AppError(404, 'Enquiry not found.');
    const prev = cur.rows[0].status;
    await client.query('UPDATE catering_enquiries SET status = $1 WHERE id = $2', [nextStatus, enqId]);
    await recordHistory(client, 'ENQUIRY', enqId, prev, nextStatus, notes || null, user.id);
    return getEnquiryByIdWithClient(client.query.bind(client), enqId);
  });
}

async function addFollowUp(id, body, user) {
  const enqId = parsePositiveInt(id);
  const notes = normalizeString(body.notes);
  if (!notes) throw new AppError(400, 'Follow-up notes are required.');

  const cur = await query('SELECT id FROM catering_enquiries WHERE id = $1', [enqId]);
  if (cur.rows.length === 0) throw new AppError(404, 'Enquiry not found.');

  const ins = await query(
    `
    INSERT INTO catering_enquiry_follow_ups (enquiry_id, notes, next_follow_up_date, created_by)
    VALUES ($1, $2, $3, $4)
    RETURNING *
    `,
    [enqId, notes, normalizeString(body.next_follow_up_date) || null, user.id]
  );
  return ins.rows[0];
}

// ==================== Quotations ====================
async function getQuotationByIdWithClient(exec, id) {
  const res = await exec(
    `
    SELECT q.*, c.full_name AS customer_name, c.phone AS customer_phone, c.email AS customer_email,
           c.billing_address AS customer_address, b.branch_name, br.brand_name
    FROM catering_quotations q
    JOIN customers c ON c.id = q.customer_id
    JOIN branches b ON b.id = q.branch_id
    LEFT JOIN brands br ON br.id = q.brand_id
    WHERE q.id = $1
    `,
    [id]
  );
  if (res.rows.length === 0) return null;
  const q = res.rows[0];
  const itemsRes = await exec('SELECT * FROM catering_quotation_items WHERE quotation_id = $1 ORDER BY id ASC', [q.id]);
  const revRes = await exec(
    `
    SELECT r.id, r.version_number, r.change_summary, r.created_at, u.full_name AS created_by_name
    FROM catering_quotation_revisions r
    LEFT JOIN users u ON u.id = r.created_by
    WHERE r.quotation_id = $1
    ORDER BY r.version_number DESC
    `,
    [q.id]
  );

  return {
    id: q.id,
    quotationNumber: q.quotation_number,
    enquiryId: q.enquiry_id,
    customerId: q.customer_id,
    customerName: q.customer_name,
    customerPhone: q.customer_phone,
    customerEmail: q.customer_email,
    customerAddress: q.customer_address,
    branchId: q.branch_id,
    branchName: q.branch_name,
    brandId: q.brand_id,
    brandName: q.brand_name,
    eventType: q.event_type,
    eventDate: q.event_date,
    deliveryTime: q.delivery_time,
    guestCount: q.guest_count,
    deliveryAddress: q.delivery_address,
    validityDate: q.validity_date,
    termsAndConditions: q.terms_and_conditions,
    subtotal: Number(q.subtotal),
    discountAmount: Number(q.discount_amount),
    taxableAmount: Number(q.taxable_amount),
    taxAmount: Number(q.tax_amount),
    deliveryCharges: Number(q.delivery_charges),
    additionalCharges: Number(q.additional_charges),
    grandTotal: Number(q.grand_total),
    status: q.status,
    versionNumber: q.version_number,
    sentAt: q.sent_at,
    approvalDate: q.approval_date,
    approvalNotes: q.approval_notes,
    createdAt: q.created_at,
    items: itemsRes.rows.map((i) => ({
      id: i.id,
      productId: i.product_id,
      itemName: i.item_name,
      itemCode: i.item_code,
      unit: i.unit,
      isCustomItem: i.is_custom_item,
      quantity: Number(i.quantity),
      unitPrice: Number(i.unit_price),
      discountAmount: Number(i.discount_amount),
      taxPercent: Number(i.tax_percent),
      taxAmount: Number(i.tax_amount),
      lineTotal: Number(i.line_total),
    })),
    revisions: revRes.rows,
  };
}

async function createQuotation(body, user) {
  return withTransaction(async (client) => {
    const enquiryId = parsePositiveInt(body.enquiry_id);
    let customerId = parsePositiveInt(body.customer_id);
    let branchId = parsePositiveInt(body.branch_id) || user.branchId;
    let brandId = parsePositiveInt(body.brand_id);
    let eventType = normalizeString(body.event_type);
    let eventDate = normalizeString(body.event_date);
    let deliveryTime = normalizeString(body.delivery_time) || null;
    let guestCount = parsePositiveInt(body.guest_count) || 1;
    let deliveryAddress = normalizeString(body.delivery_address) || null;

    if (enquiryId) {
      const enqRes = await client.query('SELECT * FROM catering_enquiries WHERE id = $1', [enquiryId]);
      if (enqRes.rows.length === 0) throw new AppError(404, 'Referenced enquiry not found.');
      const e = enqRes.rows[0];
      customerId = customerId || e.customer_id;
      branchId = branchId || e.branch_id;
      brandId = brandId || e.brand_id;
      eventType = eventType || e.event_type;
      eventDate = eventDate || e.event_date;
      deliveryTime = deliveryTime || e.delivery_time;
      guestCount = guestCount || e.guest_count;
      deliveryAddress = deliveryAddress || e.delivery_address;
    }

    if (!customerId || !branchId || !eventType || !eventDate) {
      throw new AppError(400, 'Customer, branch, event type, and event date are required.');
    }

    const calc = await computeCateringItems(client, body.items);
    const deliveryCharges = Math.max(0, roundMoney(body.delivery_charges || 0));
    const additionalCharges = Math.max(0, roundMoney(body.additional_charges || 0));
    const grandTotal = roundMoney(calc.taxableAmount + calc.taxAmount + deliveryCharges + additionalCharges);
    const quotationNumber = await nextSequenceNumber(client, 'CAT_QUOT', 'QTN', 4);

    const ins = await client.query(
      `
      INSERT INTO catering_quotations (
        quotation_number, enquiry_id, customer_id, branch_id, brand_id,
        event_type, event_date, delivery_time, guest_count, delivery_address,
        validity_date, terms_and_conditions,
        subtotal, discount_amount, taxable_amount, tax_amount,
        delivery_charges, additional_charges, grand_total,
        status, version_number, created_by
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'DRAFT',1,$20)
      RETURNING id
      `,
      [
        quotationNumber,
        enquiryId,
        customerId,
        branchId,
        brandId,
        eventType,
        eventDate,
        deliveryTime,
        guestCount,
        deliveryAddress,
        normalizeString(body.validity_date) || null,
        normalizeString(body.terms_and_conditions) || '50% advance required upon booking confirmation.',
        calc.subtotal,
        calc.discountAmount,
        calc.taxableAmount,
        calc.taxAmount,
        deliveryCharges,
        additionalCharges,
        grandTotal,
        user.id,
      ]
    );
    const quotationId = ins.rows[0].id;

    for (const item of calc.items) {
      await client.query(
        `
        INSERT INTO catering_quotation_items (
          quotation_id, product_id, item_name, item_code, unit, is_custom_item,
          quantity, unit_price, discount_amount, tax_percent, tax_amount, line_total
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        `,
        [
          quotationId, item.productId, item.itemName, item.itemCode, item.unit, item.isCustom,
          item.quantity, item.unitPrice, item.discountAmount, item.taxPercent, item.taxAmount, item.lineTotal,
        ]
      );
    }

    if (enquiryId) {
      await client.query("UPDATE catering_enquiries SET status = 'QUOTATION_PENDING' WHERE id = $1 AND status IN ('NEW','CONTACTED')", [enquiryId]);
    }

    await recordHistory(client, 'QUOTATION', quotationId, null, 'DRAFT', 'Quotation drafted.', user.id);
    return getQuotationByIdWithClient(client.query.bind(client), quotationId);
  });
}

async function listQuotations(filters = {}) {
  const conds = [];
  const params = [];
  if (filters.status) {
    params.push(String(filters.status).toUpperCase());
    conds.push(`q.status = $${params.length}`);
  }
  if (parsePositiveInt(filters.branch_id)) {
    params.push(parsePositiveInt(filters.branch_id));
    conds.push(`q.branch_id = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `
    SELECT q.*, c.full_name AS customer_name, b.branch_name
    FROM catering_quotations q
    JOIN customers c ON c.id = q.customer_id
    JOIN branches b ON b.id = q.branch_id
    ${where}
    ORDER BY q.created_at DESC
    LIMIT 100
    `,
    params
  );
  return res.rows.map((q) => ({
    id: q.id,
    quotationNumber: q.quotation_number,
    enquiryId: q.enquiry_id,
    customerName: q.customer_name,
    branchName: q.branch_name,
    eventType: q.event_type,
    eventDate: q.event_date,
    guestCount: q.guest_count,
    grandTotal: Number(q.grand_total),
    versionNumber: q.version_number,
    status: q.status,
    createdAt: q.created_at,
  }));
}

async function getQuotationById(id) {
  const qId = parsePositiveInt(id);
  if (!qId) throw new AppError(400, 'Invalid quotation ID.');
  const q = await getQuotationByIdWithClient(query, qId);
  if (!q) throw new AppError(404, 'Quotation not found.');
  return q;
}

async function updateQuotation(id, body, user) {
  const qId = parsePositiveInt(id);
  if (!qId) throw new AppError(400, 'Invalid quotation ID.');

  return withTransaction(async (client) => {
    const cur = await client.query('SELECT * FROM catering_quotations WHERE id = $1 FOR UPDATE', [qId]);
    if (cur.rows.length === 0) throw new AppError(404, 'Quotation not found.');
    const q = cur.rows[0];
    if (['CONVERTED', 'APPROVED'].includes(q.status)) {
      throw new AppError(400, `Cannot edit a quotation in ${q.status} status.`);
    }

    // Archive snapshot before modifying so previously sent quotations are never silently lost
    const snapshot = await getQuotationByIdWithClient(client.query.bind(client), qId);
    await client.query(
      `
      INSERT INTO catering_quotation_revisions (quotation_id, version_number, snapshot_json, change_summary, created_by)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (quotation_id, version_number) DO NOTHING
      `,
      [qId, q.version_number, JSON.stringify(snapshot), normalizeString(body.change_summary) || 'Quotation revised', user.id]
    );

    const nextVersion = q.version_number + 1;
    const calc = await computeCateringItems(client, body.items || snapshot.items.map((i) => ({
      product_id: i.productId, item_name: i.itemName, item_code: i.itemCode, unit: i.unit,
      is_custom_item: i.isCustomItem, quantity: i.quantity, unit_price: i.unitPrice,
      discount_amount: i.discountAmount, tax_percent: i.taxPercent,
    })));
    const deliveryCharges = body.delivery_charges !== undefined ? Math.max(0, roundMoney(body.delivery_charges)) : Number(q.delivery_charges);
    const additionalCharges = body.additional_charges !== undefined ? Math.max(0, roundMoney(body.additional_charges)) : Number(q.additional_charges);
    const grandTotal = roundMoney(calc.taxableAmount + calc.taxAmount + deliveryCharges + additionalCharges);

    await client.query(
      `
      UPDATE catering_quotations
      SET event_type = $1, event_date = $2, delivery_time = $3, guest_count = $4,
          delivery_address = $5, validity_date = $6, terms_and_conditions = $7,
          subtotal = $8, discount_amount = $9, taxable_amount = $10, tax_amount = $11,
          delivery_charges = $12, additional_charges = $13, grand_total = $14,
          version_number = $15, status = 'DRAFT'
      WHERE id = $16
      `,
      [
        normalizeString(body.event_type) || q.event_type,
        normalizeString(body.event_date) || q.event_date,
        body.delivery_time !== undefined ? normalizeString(body.delivery_time) || null : q.delivery_time,
        parsePositiveInt(body.guest_count) || q.guest_count,
        body.delivery_address !== undefined ? normalizeString(body.delivery_address) || null : q.delivery_address,
        body.validity_date !== undefined ? normalizeString(body.validity_date) || null : q.validity_date,
        body.terms_and_conditions !== undefined ? normalizeString(body.terms_and_conditions) : q.terms_and_conditions,
        calc.subtotal, calc.discountAmount, calc.taxableAmount, calc.taxAmount,
        deliveryCharges, additionalCharges, grandTotal, nextVersion, qId,
      ]
    );

    await client.query('DELETE FROM catering_quotation_items WHERE quotation_id = $1', [qId]);
    for (const item of calc.items) {
      await client.query(
        `
        INSERT INTO catering_quotation_items (
          quotation_id, product_id, item_name, item_code, unit, is_custom_item,
          quantity, unit_price, discount_amount, tax_percent, tax_amount, line_total
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        `,
        [qId, item.productId, item.itemName, item.itemCode, item.unit, item.isCustom,
         item.quantity, item.unitPrice, item.discountAmount, item.taxPercent, item.taxAmount, item.lineTotal]
      );
    }

    await recordHistory(client, 'QUOTATION', qId, q.status, 'DRAFT', `Revised to version ${nextVersion}`, user.id);
    return getQuotationByIdWithClient(client.query.bind(client), qId);
  });
}

async function sendQuotation(id, user) {
  const qId = parsePositiveInt(id);
  return withTransaction(async (client) => {
    const cur = await client.query('SELECT * FROM catering_quotations WHERE id = $1 FOR UPDATE', [qId]);
    if (cur.rows.length === 0) throw new AppError(404, 'Quotation not found.');
    const q = cur.rows[0];
    if (!['DRAFT', 'SENT'].includes(q.status)) {
      throw new AppError(400, `Cannot send a quotation in ${q.status} status.`);
    }
    await client.query("UPDATE catering_quotations SET status = 'SENT', sent_at = NOW() WHERE id = $1", [qId]);
    if (q.enquiry_id) {
      await client.query("UPDATE catering_enquiries SET status = 'QUOTATION_SENT' WHERE id = $1", [q.enquiry_id]);
    }
    const snapshot = await getQuotationByIdWithClient(client.query.bind(client), qId);
    await client.query(
      `
      INSERT INTO catering_quotation_revisions (quotation_id, version_number, snapshot_json, change_summary, created_by)
      VALUES ($1, $2, $3, 'Quotation sent to customer', $4)
      ON CONFLICT (quotation_id, version_number) DO NOTHING
      `,
      [qId, q.version_number, JSON.stringify(snapshot), user.id]
    );
    await recordHistory(client, 'QUOTATION', qId, q.status, 'SENT', 'Marked as sent.', user.id);
    return snapshot;
  });
}

async function approveQuotation(id, body, user) {
  const qId = parsePositiveInt(id);
  const decision = normalizeString(body.decision || body.status).toUpperCase();
  if (!['APPROVED', 'REJECTED'].includes(decision)) {
    throw new AppError(400, 'Decision must be APPROVED or REJECTED.');
  }

  return withTransaction(async (client) => {
    const cur = await client.query('SELECT * FROM catering_quotations WHERE id = $1 FOR UPDATE', [qId]);
    if (cur.rows.length === 0) throw new AppError(404, 'Quotation not found.');
    const q = cur.rows[0];
    if (q.status === 'CONVERTED') throw new AppError(400, 'Quotation is already converted to a booking.');

    await client.query(
      'UPDATE catering_quotations SET status = $1, approval_date = NOW(), approval_notes = $2 WHERE id = $3',
      [decision, normalizeString(body.notes) || null, qId]
    );
    await recordHistory(client, 'QUOTATION', qId, q.status, decision, body.notes || null, user.id);
    return getQuotationByIdWithClient(client.query.bind(client), qId);
  });
}

// ==================== Bookings ====================
async function getBookingByIdWithClient(exec, id) {
  const res = await exec(
    `
    SELECT bk.*, c.full_name AS customer_name, c.phone AS customer_phone, c.email AS customer_email,
           b.branch_name, br.brand_name, u.full_name AS assigned_user_name,
           si.invoice_number AS final_invoice_number
    FROM catering_bookings bk
    JOIN customers c ON c.id = bk.customer_id
    JOIN branches b ON b.id = bk.branch_id
    LEFT JOIN brands br ON br.id = bk.brand_id
    LEFT JOIN users u ON u.id = bk.assigned_user_id
    LEFT JOIN sales_invoices si ON si.id = bk.final_invoice_id
    WHERE bk.id = $1
    `,
    [id]
  );
  if (res.rows.length === 0) return null;
  const bk = res.rows[0];

  const itemsRes = await exec('SELECT * FROM catering_booking_items WHERE booking_id = $1 ORDER BY id ASC', [bk.id]);
  const paysRes = await exec(
    `
    SELECT cp.*, pm.method_name, u.full_name AS received_by_name
    FROM catering_payments cp
    JOIN payment_methods pm ON pm.id = cp.payment_method_id
    LEFT JOIN users u ON u.id = cp.received_by
    WHERE cp.booking_id = $1
    ORDER BY cp.payment_date DESC
    `,
    [bk.id]
  );
  const delRes = await exec(
    `
    SELECT d.*, u.full_name AS dispatch_staff_name
    FROM catering_deliveries d
    LEFT JOIN users u ON u.id = d.dispatch_staff_id
    WHERE d.booking_id = $1
    `,
    [bk.id]
  );
  const histRes = await exec(
    `
    SELECT h.*, u.full_name AS changed_by_name
    FROM catering_status_history h
    LEFT JOIN users u ON u.id = h.changed_by
    WHERE h.entity_type = 'BOOKING' AND h.entity_id = $1
    ORDER BY h.created_at DESC
    `,
    [bk.id]
  );

  return {
    id: bk.id,
    bookingNumber: bk.booking_number,
    quotationId: bk.quotation_id,
    enquiryId: bk.enquiry_id,
    customerId: bk.customer_id,
    customerName: bk.customer_name,
    customerPhone: bk.customer_phone,
    customerEmail: bk.customer_email,
    branchId: bk.branch_id,
    branchName: bk.branch_name,
    brandId: bk.brand_id,
    brandName: bk.brand_name,
    assignedUserId: bk.assigned_user_id,
    assignedUserName: bk.assigned_user_name,
    finalInvoiceId: bk.final_invoice_id,
    finalInvoiceNumber: bk.final_invoice_number,
    eventType: bk.event_type,
    eventDate: bk.event_date,
    deliveryTime: bk.delivery_time,
    guestCount: bk.guest_count,
    eventLocation: bk.event_location,
    deliveryAddress: bk.delivery_address,
    deliveryInstructions: bk.delivery_instructions,
    subtotal: Number(bk.subtotal),
    discountAmount: Number(bk.discount_amount),
    sacCode: bk.sac_code || '996334',
    supplyType: bk.supply_type || 'INTRA_STATE',
    placeOfSupply: bk.place_of_supply || 'Andhra Pradesh',
    cgstAmount: Number(bk.cgst_amount || 0),
    sgstAmount: Number(bk.sgst_amount || 0),
    igstAmount: Number(bk.igst_amount || 0),
    taxAmount: Number(bk.tax_amount),
    deliveryCharges: Number(bk.delivery_charges),
    additionalCharges: Number(bk.additional_charges),
    totalAmount: Number(bk.total_amount),
    paidAmount: Number(bk.paid_amount),
    balanceAmount: Number(bk.balance_amount),
    paymentStatus: bk.payment_status,
    status: bk.status,
    inventoryDeducted: bk.inventory_deducted,
    cancellationReason: bk.cancellation_reason,
    createdAt: bk.created_at,
    items: itemsRes.rows.map((i) => ({
      id: i.id,
      productId: i.product_id,
      itemName: i.item_name,
      itemCode: i.item_code,
      unit: i.unit,
      quantity: Number(i.quantity),
      completedQuantity: Number(i.completed_quantity),
      shortageQuantity: Number(i.shortage_quantity),
      unitPrice: Number(i.unit_price),
      discountAmount: Number(i.discount_amount),
      taxPercent: Number(i.tax_percent),
      taxAmount: Number(i.tax_amount),
      lineTotal: Number(i.line_total),
      preparationStatus: i.preparation_status,
      productionReference: i.production_reference,
      preparationNotes: i.preparation_notes,
    })),
    payments: paysRes.rows.map((p) => ({
      id: p.id,
      paymentReference: p.payment_reference,
      paymentMethodCode: p.payment_method_code,
      methodName: p.method_name,
      paymentType: p.payment_type,
      amount: Number(p.amount),
      referenceNumber: p.reference_number,
      paymentDate: p.payment_date,
      receivedByName: p.received_by_name,
      notes: p.notes,
    })),
    delivery: delRes.rows[0] || null,
    history: histRes.rows,
  };
}

async function createBooking(body, user) {
  return withTransaction(async (client) => {
    const quotationId = parsePositiveInt(body.quotation_id);
    let sourceQuotation = null;

    if (quotationId) {
      const qRes = await client.query('SELECT * FROM catering_quotations WHERE id = $1 FOR UPDATE', [quotationId]);
      if (qRes.rows.length === 0) throw new AppError(404, 'Quotation not found.');
      sourceQuotation = qRes.rows[0];
      if (sourceQuotation.status === 'CONVERTED') {
        throw new AppError(409, 'This quotation has already been converted into a booking.');
      }
      if (sourceQuotation.status !== 'APPROVED') {
        throw new AppError(400, 'Only APPROVED quotations can be converted to bookings.');
      }
    }

    const customerId = sourceQuotation ? sourceQuotation.customer_id : parsePositiveInt(body.customer_id);
    const branchId = sourceQuotation ? sourceQuotation.branch_id : parsePositiveInt(body.branch_id) || user.branchId;
    const brandId = sourceQuotation ? sourceQuotation.brand_id : parsePositiveInt(body.brand_id);
    const enquiryId = sourceQuotation ? sourceQuotation.enquiry_id : parsePositiveInt(body.enquiry_id);
    const eventType = sourceQuotation ? sourceQuotation.event_type : normalizeString(body.event_type);
    const eventDate = sourceQuotation ? sourceQuotation.event_date : normalizeString(body.event_date);
    const deliveryTime = normalizeString(body.delivery_time) || (sourceQuotation ? sourceQuotation.delivery_time : null);
    const guestCount = parsePositiveInt(body.guest_count) || (sourceQuotation ? sourceQuotation.guest_count : 1);
    const deliveryAddress = normalizeString(body.delivery_address) || (sourceQuotation ? sourceQuotation.delivery_address : null);

    if (!customerId || !branchId || !eventType || !eventDate) {
      throw new AppError(400, 'Customer, branch, event type, and event date are required.');
    }

    let items;
    let subtotal;
    let discountAmount;
    let taxAmount;
    let deliveryCharges;
    let additionalCharges;
    let totalAmount;

    if (sourceQuotation) {
      const qiRes = await client.query('SELECT * FROM catering_quotation_items WHERE quotation_id = $1 ORDER BY id ASC', [sourceQuotation.id]);
      items = qiRes.rows.map((i) => ({
        productId: i.product_id, itemName: i.item_name, itemCode: i.item_code, unit: i.unit,
        quantity: Number(i.quantity), unitPrice: Number(i.unit_price), discountAmount: Number(i.discount_amount),
        taxPercent: Number(i.tax_percent), taxAmount: Number(i.tax_amount), lineTotal: Number(i.line_total),
      }));
      subtotal = Number(sourceQuotation.subtotal);
      discountAmount = Number(sourceQuotation.discount_amount);
      taxAmount = Number(sourceQuotation.tax_amount);
      deliveryCharges = Number(sourceQuotation.delivery_charges);
      additionalCharges = Number(sourceQuotation.additional_charges);
      totalAmount = Number(sourceQuotation.grand_total);
    } else {
      const calc = await computeCateringItems(client, body.items);
      items = calc.items;
      subtotal = calc.subtotal;
      discountAmount = calc.discountAmount;
      taxAmount = calc.taxAmount;
      deliveryCharges = Math.max(0, roundMoney(body.delivery_charges || 0));
      additionalCharges = Math.max(0, roundMoney(body.additional_charges || 0));
      totalAmount = roundMoney(calc.taxableAmount + calc.taxAmount + deliveryCharges + additionalCharges);
    }

    const bookingNumber = await nextSequenceNumber(client, 'CAT_BOOK', 'CBK', 4);
    const bkBranchRes = await client.query('SELECT state_name, state_code FROM branches WHERE id = $1', [branchId]);
    const bkCustRes = await client.query('SELECT gstin FROM customers WHERE id = $1', [customerId]);
    const bkSupply = resolveSupplyContext({
      supplierStateCode: bkBranchRes.rows[0]?.state_code,
      supplierStateName: bkBranchRes.rows[0]?.state_name,
      placeOfSupply: body.place_of_supply || sourceQuotation?.place_of_supply,
      customerGstin: bkCustRes.rows[0]?.gstin,
      explicitSupplyType: body.supply_type || sourceQuotation?.supply_type,
    });
    const bkTaxPaise = toPaise(taxAmount);
    const bkCgst = bkSupply.supplyType === 'INTER_STATE' ? 0 : roundMoney(Math.floor(bkTaxPaise / 2) / 100);
    const bkSgst = bkSupply.supplyType === 'INTER_STATE' ? 0 : roundMoney((bkTaxPaise - Math.floor(bkTaxPaise / 2)) / 100);
    const bkIgst = bkSupply.supplyType === 'INTER_STATE' ? roundMoney(taxAmount) : 0;

    const ins = await client.query(
      `
      INSERT INTO catering_bookings (
        booking_number, quotation_id, enquiry_id, customer_id, branch_id, brand_id, assigned_user_id,
        event_type, event_date, delivery_time, guest_count, event_location, delivery_address, delivery_instructions,
        sac_code, supply_type, place_of_supply, cgst_amount, sgst_amount, igst_amount,
        subtotal, discount_amount, tax_amount, delivery_charges, additional_charges,
        total_amount, paid_amount, balance_amount, payment_status, status, created_by
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,0,$26,'UNPAID','CONFIRMED',$27)
      RETURNING id
      `,
      [
        bookingNumber, quotationId, enquiryId, customerId, branchId, brandId,
        parsePositiveInt(body.assigned_user_id) || user.id,
        eventType, eventDate, deliveryTime, guestCount,
        normalizeString(body.event_location) || null,
        deliveryAddress,
        normalizeString(body.delivery_instructions) || null,
        normalizeString(body.sac_code) || '996334',
        bkSupply.supplyType,
        bkSupply.placeOfSupply,
        bkCgst, bkSgst, bkIgst,
        subtotal, discountAmount, taxAmount, deliveryCharges, additionalCharges,
        totalAmount, user.id,
      ]
    );
    const bookingId = ins.rows[0].id;

    for (const item of items) {
      await client.query(
        `
        INSERT INTO catering_booking_items (
          booking_id, product_id, item_name, item_code, unit,
          quantity, unit_price, discount_amount, tax_percent, tax_amount, line_total, preparation_status
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'PENDING')
        `,
        [
          bookingId, item.productId, item.itemName, item.itemCode, item.unit,
          item.quantity, item.unitPrice, item.discountAmount, item.taxPercent, item.taxAmount, item.lineTotal,
        ]
      );
    }

    // Create initial delivery schedule record
    await client.query(
      `
      INSERT INTO catering_deliveries (booking_id, delivery_date, expected_delivery_time, delivery_address, status)
      VALUES ($1, $2, $3, $4, 'PENDING')
      `,
      [bookingId, eventDate, deliveryTime, deliveryAddress]
    );

    if (sourceQuotation) {
      await client.query("UPDATE catering_quotations SET status = 'CONVERTED' WHERE id = $1", [sourceQuotation.id]);
      await recordHistory(client, 'QUOTATION', sourceQuotation.id, 'APPROVED', 'CONVERTED', `Converted to ${bookingNumber}`, user.id);
    }
    if (enquiryId) {
      await client.query("UPDATE catering_enquiries SET status = 'CONFIRMED' WHERE id = $1", [enquiryId]);
    }

    await recordHistory(client, 'BOOKING', bookingId, null, 'CONFIRMED', 'Booking confirmed.', user.id);
    return getBookingByIdWithClient(client.query.bind(client), bookingId);
  });
}

async function listBookings(filters = {}) {
  const conds = [];
  const params = [];

  if (filters.status) {
    params.push(String(filters.status).toUpperCase());
    conds.push(`bk.status = $${params.length}`);
  }
  if (filters.payment_status) {
    params.push(String(filters.payment_status).toUpperCase());
    conds.push(`bk.payment_status = $${params.length}`);
  }
  if (parsePositiveInt(filters.branch_id)) {
    params.push(parsePositiveInt(filters.branch_id));
    conds.push(`bk.branch_id = $${params.length}`);
  }
  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    const idx = params.length;
    conds.push(`(bk.booking_number ILIKE $${idx} OR c.full_name ILIKE $${idx} OR bk.event_type ILIKE $${idx})`);
  }
  if (filters.from_date) {
    params.push(filters.from_date);
    conds.push(`bk.event_date >= $${params.length}`);
  }
  if (filters.to_date) {
    params.push(filters.to_date);
    conds.push(`bk.event_date <= $${params.length}`);
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `
    SELECT bk.*, c.full_name AS customer_name, c.phone AS customer_phone,
           b.branch_name, u.full_name AS assigned_user_name,
           si.invoice_number AS final_invoice_number
    FROM catering_bookings bk
    JOIN customers c ON c.id = bk.customer_id
    JOIN branches b ON b.id = bk.branch_id
    LEFT JOIN users u ON u.id = bk.assigned_user_id
    LEFT JOIN sales_invoices si ON si.id = bk.final_invoice_id
    ${where}
    ORDER BY bk.event_date ASC, bk.created_at DESC
    LIMIT 100
    `,
    params
  );

  return res.rows.map((bk) => ({
    id: bk.id,
    bookingNumber: bk.booking_number,
    customerId: bk.customer_id,
    customerName: bk.customer_name,
    customerPhone: bk.customer_phone,
    branchName: bk.branch_name,
    assignedUserName: bk.assigned_user_name,
    eventType: bk.event_type,
    eventDate: bk.event_date,
    deliveryTime: bk.delivery_time,
    guestCount: bk.guest_count,
    totalAmount: Number(bk.total_amount),
    paidAmount: Number(bk.paid_amount),
    balanceAmount: Number(bk.balance_amount),
    paymentStatus: bk.payment_status,
    status: bk.status,
    finalInvoiceId: bk.final_invoice_id,
    finalInvoiceNumber: bk.final_invoice_number,
  }));
}

async function getBookingById(id) {
  const bkId = parsePositiveInt(id);
  if (!bkId) throw new AppError(400, 'Invalid booking ID.');
  const bk = await getBookingByIdWithClient(query, bkId);
  if (!bk) throw new AppError(404, 'Booking not found.');
  return bk;
}

async function updateBookingStatus(id, body, user) {
  const bkId = parsePositiveInt(id);
  const nextStatus = normalizeString(body.status).toUpperCase();
  const isOverride = user.role === 'SUPER_ADMIN' && Boolean(normalizeString(body.override_reason));

  return withTransaction(async (client) => {
    const cur = await client.query('SELECT * FROM catering_bookings WHERE id = $1 FOR UPDATE', [bkId]);
    if (cur.rows.length === 0) throw new AppError(404, 'Booking not found.');
    const bk = cur.rows[0];
    const allowed = BOOKING_TRANSITIONS[bk.status] || [];

    if (!allowed.includes(nextStatus) && !isOverride) {
      throw new AppError(
        400,
        `Invalid status transition from ${bk.status} to ${nextStatus}. Allowed next: ${allowed.join(', ') || 'None'}.`
      );
    }

    await client.query(
      'UPDATE catering_bookings SET status = $1::varchar, cancellation_reason = CASE WHEN $1::varchar = \'CANCELLED\' THEN $2 ELSE cancellation_reason END WHERE id = $3',
      [nextStatus, normalizeString(body.reason || body.override_reason) || null, bkId]
    );

    if (nextStatus === 'CANCELLED') {
      await client.query("UPDATE catering_deliveries SET status = 'CANCELLED' WHERE booking_id = $1", [bkId]);
    }

    const note = isOverride
      ? `Admin override (${body.override_reason})`
      : normalizeString(body.notes || body.reason) || null;
    await recordHistory(client, 'BOOKING', bkId, bk.status, nextStatus, note, user.id);

    return getBookingByIdWithClient(client.query.bind(client), bkId);
  });
}

// ==================== Payments ====================
async function recordBookingPayment(bookingId, body, user) {
  const bkId = parsePositiveInt(bookingId);
  const amount = roundMoney(body.amount);
  const paymentType = normalizeString(body.payment_type || 'ADVANCE').toUpperCase();
  const methodCode = normalizeString(body.payment_method_code || 'CASH').toUpperCase();

  if (!bkId) throw new AppError(400, 'Invalid booking ID.');
  if (amount <= 0) throw new AppError(400, 'Payment amount must be greater than zero.');
  if (!['ADVANCE', 'ADDITIONAL', 'FINAL', 'REFUND'].includes(paymentType)) {
    throw new AppError(400, 'Invalid payment type.');
  }

  return withTransaction(async (client) => {
    const bkRes = await client.query('SELECT * FROM catering_bookings WHERE id = $1 FOR UPDATE', [bkId]);
    if (bkRes.rows.length === 0) throw new AppError(404, 'Booking not found.');
    const bk = bkRes.rows[0];

    const pmRes = await client.query('SELECT * FROM payment_methods WHERE UPPER(method_code) = $1 AND is_active = TRUE', [methodCode]);
    if (pmRes.rows.length === 0) throw new AppError(400, `Invalid payment method: ${methodCode}`);
    const pm = pmRes.rows[0];

    if (paymentType !== 'REFUND' && toPaise(amount) > toPaise(bk.balance_amount)) {
      throw new AppError(
        400,
        `Payment amount (${amount.toFixed(2)}) exceeds remaining balance (${Number(bk.balance_amount).toFixed(2)}).`
      );
    }

    const payRef = await nextSequenceNumber(client, 'CAT_PAY', 'CPAY', 4);
    const ins = await client.query(
      `
      INSERT INTO catering_payments (
        payment_reference, booking_id, payment_method_id, payment_method_code,
        payment_type, amount, reference_number, received_by, notes
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      RETURNING *
      `,
      [payRef, bkId, pm.id, pm.method_code, paymentType, amount, normalizeString(body.reference_number) || null, user.id, normalizeString(body.notes) || null]
    );
    const payment = ins.rows[0];

    const sumRes = await client.query(
      `
      SELECT
        COALESCE(SUM(CASE WHEN payment_type <> 'REFUND' THEN amount ELSE -amount END), 0) AS net_paid
      FROM catering_payments
      WHERE booking_id = $1
      `,
      [bkId]
    );
    const netPaid = Math.max(0, roundMoney(sumRes.rows[0].net_paid));
    const balance = Math.max(0, roundMoney(Number(bk.total_amount) - netPaid));
    let payStatus = 'UNPAID';
    if (paymentType === 'REFUND' && netPaid === 0) payStatus = 'REFUNDED';
    else if (toPaise(netPaid) >= toPaise(bk.total_amount)) payStatus = 'PAID';
    else if (netPaid > 0) payStatus = 'PARTIALLY_PAID';

    await client.query(
      'UPDATE catering_bookings SET paid_amount = $1, balance_amount = $2, payment_status = $3 WHERE id = $4',
      [netPaid, balance, payStatus, bkId]
    );

    // If final invoice already exists, reflect payment in sales_invoices as well
    if (bk.final_invoice_id) {
      await client.query(
        'UPDATE sales_invoices SET paid_amount = $1, payment_status = $2 WHERE id = $3',
        [netPaid, payStatus, bk.final_invoice_id]
      );
    }

    // Auto-post balanced double-entry journal entry
    await postCateringPaymentJournal(client, {
      payment,
      booking: bk,
      hasFinalInvoice: Boolean(bk.final_invoice_id),
      userId: user.id,
    });

    return getBookingByIdWithClient(client.query.bind(client), bkId);
  });
}

// ==================== Preparation & Dispatch ====================
async function updatePreparation(bookingId, body, user) {
  const bkId = parsePositiveInt(bookingId);
  const items = Array.isArray(body.items) ? body.items : [];

  return withTransaction(async (client) => {
    const bkRes = await client.query('SELECT * FROM catering_bookings WHERE id = $1 FOR UPDATE', [bkId]);
    if (bkRes.rows.length === 0) throw new AppError(404, 'Booking not found.');
    const bk = bkRes.rows[0];

    for (const upd of items) {
      const itemId = parsePositiveInt(upd.id);
      if (!itemId) continue;
      const status = normalizeString(upd.preparation_status || 'PENDING').toUpperCase();
      if (!['PENDING', 'IN_PROGRESS', 'COMPLETED', 'SHORTAGE'].includes(status)) continue;

      await client.query(
        `
        UPDATE catering_booking_items
        SET preparation_status = $1,
            completed_quantity = COALESCE($2, completed_quantity),
            shortage_quantity = COALESCE($3, shortage_quantity),
            production_reference = COALESCE($4, production_reference),
            preparation_notes = COALESCE($5, preparation_notes)
        WHERE id = $6 AND booking_id = $7
        `,
        [
          status,
          upd.completed_quantity !== undefined ? roundQty(upd.completed_quantity) : null,
          upd.shortage_quantity !== undefined ? roundQty(upd.shortage_quantity) : null,
          upd.production_reference ? normalizeString(upd.production_reference) : null,
          upd.preparation_notes !== undefined ? normalizeString(upd.preparation_notes) : null,
          itemId,
          bkId,
        ]
      );
    }

    const allRes = await client.query('SELECT preparation_status FROM catering_booking_items WHERE booking_id = $1', [bkId]);
    const allDone = allRes.rows.length > 0 && allRes.rows.every((r) => r.preparation_status === 'COMPLETED');
    const anyProgress = allRes.rows.some((r) => r.preparation_status !== 'PENDING');

    if (allDone && ['CONFIRMED', 'PREPARATION_PENDING', 'IN_PREPARATION'].includes(bk.status)) {
      await client.query("UPDATE catering_bookings SET status = 'READY_FOR_DISPATCH' WHERE id = $1", [bkId]);
      await client.query("UPDATE catering_deliveries SET status = 'READY' WHERE booking_id = $1 AND status = 'PENDING'", [bkId]);
      await recordHistory(client, 'BOOKING', bkId, bk.status, 'READY_FOR_DISPATCH', 'All items prepared.', user.id);
    } else if (anyProgress && ['CONFIRMED', 'PREPARATION_PENDING'].includes(bk.status)) {
      await client.query("UPDATE catering_bookings SET status = 'IN_PREPARATION' WHERE id = $1", [bkId]);
      await recordHistory(client, 'BOOKING', bkId, bk.status, 'IN_PREPARATION', 'Preparation started.', user.id);
    }

    return getBookingByIdWithClient(client.query.bind(client), bkId);
  });
}

async function dispatchBooking(bookingId, body, user) {
  const bkId = parsePositiveInt(bookingId);
  return withTransaction(async (client) => {
    const bkRes = await client.query('SELECT * FROM catering_bookings WHERE id = $1 FOR UPDATE', [bkId]);
    if (bkRes.rows.length === 0) throw new AppError(404, 'Booking not found.');
    const bk = bkRes.rows[0];
    if (['CANCELLED', 'COMPLETED'].includes(bk.status)) {
      throw new AppError(400, `Cannot dispatch a booking in ${bk.status} status.`);
    }

    await client.query(
      `
      INSERT INTO catering_deliveries (
        booking_id, delivery_date, dispatch_time, expected_delivery_time, delivery_address,
        vehicle_number, vehicle_details, driver_name, driver_phone, dispatch_staff_id, status, remarks
      )
      VALUES ($1,$2,NOW(),$3,$4,$5,$6,$7,$8,$9,'DISPATCHED',$10)
      ON CONFLICT (booking_id) DO UPDATE SET
        dispatch_time = NOW(),
        vehicle_number = EXCLUDED.vehicle_number,
        vehicle_details = EXCLUDED.vehicle_details,
        driver_name = EXCLUDED.driver_name,
        driver_phone = EXCLUDED.driver_phone,
        dispatch_staff_id = EXCLUDED.dispatch_staff_id,
        status = 'DISPATCHED',
        remarks = EXCLUDED.remarks
      `,
      [
        bkId, bk.event_date,
        normalizeString(body.expected_delivery_time) || bk.delivery_time,
        normalizeString(body.delivery_address) || bk.delivery_address,
        normalizeString(body.vehicle_number) || null,
        normalizeString(body.vehicle_details) || null,
        normalizeString(body.driver_name) || null,
        normalizeString(body.driver_phone) || null,
        user.id,
        normalizeString(body.remarks) || null,
      ]
    );

    await client.query("UPDATE catering_bookings SET status = 'DISPATCHED' WHERE id = $1", [bkId]);
    await recordHistory(client, 'BOOKING', bkId, bk.status, 'DISPATCHED', 'Order dispatched.', user.id);
    return getBookingByIdWithClient(client.query.bind(client), bkId);
  });
}

async function updateDelivery(bookingId, body, user) {
  const bkId = parsePositiveInt(bookingId);
  const status = normalizeString(body.status).toUpperCase();
  if (!['PENDING', 'READY', 'DISPATCHED', 'DELIVERED', 'DELIVERY_ISSUE', 'CANCELLED'].includes(status)) {
    throw new AppError(400, 'Invalid delivery status.');
  }

  return withTransaction(async (client) => {
    const bkRes = await client.query('SELECT * FROM catering_bookings WHERE id = $1 FOR UPDATE', [bkId]);
    if (bkRes.rows.length === 0) throw new AppError(404, 'Booking not found.');
    const bk = bkRes.rows[0];

    if (status === 'DELIVERED' && bk.status !== 'DISPATCHED' && user.role !== 'SUPER_ADMIN') {
      throw new AppError(400, 'Order must be dispatched before it can be marked delivered.');
    }

    await client.query(
      `
      UPDATE catering_deliveries
      SET status = $1::varchar,
          actual_delivery_time = CASE WHEN $1::varchar = 'DELIVERED' THEN NOW() ELSE actual_delivery_time END,
          remarks = COALESCE($2, remarks)
      WHERE booking_id = $3
      `,
      [status, body.remarks !== undefined ? normalizeString(body.remarks) : null, bkId]
    );

    if (status === 'DELIVERED') {
      await client.query("UPDATE catering_bookings SET status = 'DELIVERED' WHERE id = $1", [bkId]);
      await recordHistory(client, 'BOOKING', bkId, bk.status, 'DELIVERED', body.remarks || 'Order delivered.', user.id);
    }

    return getBookingByIdWithClient(client.query.bind(client), bkId);
  });
}

// ==================== Final Invoice Generation ====================
async function generateFinalInvoice(bookingId, user) {
  const bkId = parsePositiveInt(bookingId);

  return withTransaction(async (client) => {
    const bkRes = await client.query(
      `SELECT bk.*, b.invoice_prefix, b.state_name AS branch_state_name, b.state_code AS branch_state_code,
              c.gstin AS customer_gstin
       FROM catering_bookings bk
       JOIN branches b ON b.id = bk.branch_id
       LEFT JOIN customers c ON c.id = bk.customer_id
       WHERE bk.id = $1 FOR UPDATE OF bk`,
      [bkId]
    );
    if (bkRes.rows.length === 0) throw new AppError(404, 'Booking not found.');
    const bk = bkRes.rows[0];

    if (bk.final_invoice_id) {
      throw new AppError(409, 'A final invoice has already been generated for this booking.');
    }
    if (bk.status === 'CANCELLED') {
      throw new AppError(400, 'Cannot generate an invoice for a cancelled booking.');
    }

    const compRes = await client.query('SELECT state_name, state_code FROM company_profile WHERE id = 1');
    const compInfo = compRes.rows[0] || {};
    const supplyCtx = resolveSupplyContext({
      supplierStateCode: bk.branch_state_code || compInfo.state_code,
      supplierStateName: bk.branch_state_name || compInfo.state_name,
      placeOfSupply: bk.place_of_supply,
      customerGstin: bk.customer_gstin,
      explicitSupplyType: bk.supply_type,
    });
    const sacCode = bk.sac_code || '996334';

    const itemsRes = await client.query('SELECT * FROM catering_booking_items WHERE booking_id = $1 ORDER BY id ASC', [bkId]);
    const seriesPrefix = (bk.invoice_prefix || 'HQ').toUpperCase();
    const financialYear = getIndianFinancialYear();
    const invoiceNumber = await nextBranchSeriesNumber(client, seriesPrefix, 'CAT', 4);
    const taxableAmount = roundMoney(Number(bk.subtotal) - Number(bk.discount_amount));
    const extraCharges = roundMoney(Number(bk.delivery_charges) + Number(bk.additional_charges));

    // Exact paise split for catering tax matching supply type (CGST+SGST vs IGST)
    const totalTax = roundMoney(bk.tax_amount);
    const totalTaxPaise = toPaise(totalTax);
    const cgstAmount = supplyCtx.supplyType === 'INTER_STATE' ? 0 : roundMoney(Math.floor(totalTaxPaise / 2) / 100);
    const sgstAmount = supplyCtx.supplyType === 'INTER_STATE' ? 0 : roundMoney((totalTaxPaise - Math.floor(totalTaxPaise / 2)) / 100);
    const igstAmount = supplyCtx.supplyType === 'INTER_STATE' ? totalTax : 0;

    const invIns = await client.query(
      `
      INSERT INTO sales_invoices (
        invoice_number, document_type, series_prefix, financial_year, sac_code,
        source_type, source_id, branch_id, cashier_user_id, customer_id,
        supply_type, place_of_supply, place_of_supply_code,
        subtotal, discount_amount, taxable_amount, tax_amount,
        cgst_amount, sgst_amount, igst_amount,
        extra_charges, grand_total,
        paid_amount, change_amount, payment_status, status, notes, billed_at
      )
      VALUES ($1, 'TAX_INVOICE', $2, $3, $4, 'CATERING', $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, 0, $22, 'COMPLETED', $23, NOW())
      RETURNING *
      `,
      [
        invoiceNumber, seriesPrefix, financialYear, sacCode,
        bk.id, bk.branch_id, user.id, bk.customer_id,
        supplyCtx.supplyType, supplyCtx.placeOfSupply, supplyCtx.placeOfSupplyCode,
        bk.subtotal, bk.discount_amount, taxableAmount, totalTax,
        cgstAmount, sgstAmount, igstAmount,
        extraCharges, bk.total_amount,
        bk.paid_amount, bk.payment_status, `Catering Booking ${bk.booking_number} (SAC ${sacCode})`,
      ]
    );
    const invoice = invIns.rows[0];

    for (const item of itemsRes.rows) {
      const itemTaxable = roundMoney(Number(item.unit_price) * Number(item.quantity) - Number(item.discount_amount));
      const gst = computeGstSplit({
        taxableAmount: itemTaxable,
        taxPercent: Number(item.tax_percent),
        supplyType: supplyCtx.supplyType,
      });
      await client.query(
        `
        INSERT INTO sales_invoice_items (
          invoice_id, product_id, product_name, product_code, hsn_sac_code, unit,
          quantity, unit_price, discount_percent, discount_amount,
          taxable_amount, tax_percent,
          cgst_percent, sgst_percent, igst_percent,
          cgst_amount, sgst_amount, igst_amount,
          tax_amount, line_total
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
        `,
        [
          invoice.id, item.product_id, item.item_name, item.item_code, sacCode, item.unit,
          item.quantity, item.unit_price, item.discount_amount,
          itemTaxable, item.tax_percent,
          gst.cgstPercent, gst.sgstPercent, gst.igstPercent,
          gst.cgstAmount, gst.sgstAmount, gst.igstAmount,
          item.tax_amount, item.line_total,
        ]
      );

      // Deduct inventory once (guarded by inventory_deducted flag + stock_movements unique constraint)
      if (!bk.inventory_deducted && item.product_id) {
        const pRes = await client.query('SELECT track_inventory FROM products WHERE id = $1', [item.product_id]);
        if (pRes.rows.length > 0 && pRes.rows[0].track_inventory) {
          await client.query(
            `
            INSERT INTO stock_movements (branch_id, product_id, movement_type, quantity_delta, reference_type, reference_id, notes, created_by)
            VALUES ($1, $2, 'CATERING', $3, 'CATERING_BOOKING', $4, $5, $6)
            ON CONFLICT (reference_type, reference_id, product_id, movement_type, (COALESCE(batch_id, 0))) DO NOTHING
            `,
            [bk.branch_id, item.product_id, -Number(item.quantity), bk.id, `Catering ${bk.booking_number}`, user.id]
          );
          await client.query(
            'UPDATE branch_inventory SET quantity_on_hand = GREATEST(0, quantity_on_hand - $1) WHERE branch_id = $2 AND product_id = $3',
            [item.quantity, bk.branch_id, item.product_id]
          );
        }
      }
    }

    await client.query(
      "UPDATE catering_bookings SET final_invoice_id = $1, inventory_deducted = TRUE, status = CASE WHEN status = 'DELIVERED' THEN 'COMPLETED' ELSE status END WHERE id = $2",
      [invoice.id, bk.id]
    );

    // Post final catering invoice journal (applies Customer Advances 2200 + posts remaining AR 1100)
    await postCateringInvoiceJournal(client, {
      invoice,
      booking: bk,
      advancesApplied: Number(bk.paid_amount),
      userId: user.id,
    });

    await recordHistory(client, 'BOOKING', bk.id, bk.status, bk.status === 'DELIVERED' ? 'COMPLETED' : bk.status, `Final invoice ${invoiceNumber} generated.`, user.id);

    return {
      invoice,
      booking: await getBookingByIdWithClient(client.query.bind(client), bk.id),
    };
  });
}

// ==================== Reports ====================
async function getDashboardReport(filters = {}) {
  const enqStats = await query(`
    SELECT
      COUNT(*)::int AS total_enquiries,
      COUNT(*) FILTER (WHERE status = 'NEW')::int AS new_enquiries
    FROM catering_enquiries
  `);
  const quotStats = await query(`
    SELECT COUNT(*)::int AS pending_quotations
    FROM catering_quotations
    WHERE status IN ('DRAFT', 'SENT')
  `);
  const bkStats = await query(`
    SELECT
      COUNT(*) FILTER (WHERE status IN ('CONFIRMED','ADVANCE_PENDING','PREPARATION_PENDING'))::int AS confirmed_bookings,
      COUNT(*) FILTER (WHERE event_date >= CURRENT_DATE AND status NOT IN ('CANCELLED','COMPLETED'))::int AS upcoming_orders,
      COUNT(*) FILTER (WHERE status = 'IN_PREPARATION')::int AS in_preparation,
      COUNT(*) FILTER (WHERE status = 'READY_FOR_DISPATCH')::int AS ready_for_dispatch,
      COUNT(*) FILTER (WHERE status IN ('DELIVERED','COMPLETED'))::int AS delivered_orders,
      COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled_orders,
      COALESCE(SUM(CASE WHEN status <> 'CANCELLED' THEN total_amount ELSE 0 END), 0) AS total_catering_sales,
      COALESCE(SUM(CASE WHEN status <> 'CANCELLED' THEN paid_amount ELSE 0 END), 0) AS advance_received,
      COALESCE(SUM(CASE WHEN status <> 'CANCELLED' THEN balance_amount ELSE 0 END), 0) AS pending_payments
    FROM catering_bookings
  `);

  return {
    totalEnquiries: enqStats.rows[0].total_enquiries,
    newEnquiries: enqStats.rows[0].new_enquiries,
    pendingQuotations: quotStats.rows[0].pending_quotations,
    confirmedBookings: bkStats.rows[0].confirmed_bookings,
    upcomingOrders: bkStats.rows[0].upcoming_orders,
    ordersInPreparation: bkStats.rows[0].in_preparation,
    ordersReadyForDispatch: bkStats.rows[0].ready_for_dispatch,
    deliveredOrders: bkStats.rows[0].delivered_orders,
    cancelledOrders: bkStats.rows[0].cancelled_orders,
    totalCateringSales: roundMoney(bkStats.rows[0].total_catering_sales),
    advanceReceived: roundMoney(bkStats.rows[0].advance_received),
    pendingPayments: roundMoney(bkStats.rows[0].pending_payments),
  };
}

async function getAdvanceReceipt(bookingId, paymentId) {
  const bkId = parsePositiveInt(bookingId);
  const pId = parsePositiveInt(paymentId);
  if (!bkId || !pId) throw new AppError(400, 'Valid booking ID and payment ID are required.');

  const payRes = await query(
    `
    SELECT cp.*, pm.method_name, u.full_name AS received_by_name,
           bk.booking_number, bk.event_type, bk.event_date, bk.delivery_time, bk.guest_count,
           bk.event_location, bk.delivery_address, bk.total_amount, bk.paid_amount, bk.balance_amount,
           bk.sac_code,
           b.branch_name, b.address AS branch_address, b.gstin AS branch_gstin, b.fssai_no AS branch_fssai,
           c.full_name AS customer_name, c.phone AS customer_phone, c.billing_address AS customer_address, c.gstin AS customer_gstin
    FROM catering_payments cp
    JOIN catering_bookings bk ON bk.id = cp.booking_id
    JOIN payment_methods pm ON pm.id = cp.payment_method_id
    JOIN branches b ON b.id = bk.branch_id
    JOIN customers c ON c.id = bk.customer_id
    LEFT JOIN users u ON u.id = cp.received_by
    WHERE cp.booking_id = $1 AND cp.id = $2
    `,
    [bkId, pId]
  );
  if (payRes.rows.length === 0) {
    throw new AppError(404, 'Recorded catering payment not found.');
  }
  const r = payRes.rows[0];
  const compRes = await query('SELECT legal_name, trade_name, gstin, fssai_no, registered_address, phone FROM company_profile WHERE id = 1');
  const company = compRes.rows[0] || null;

  return {
    receiptNumber: r.payment_reference,
    paymentDate: r.payment_date,
    paymentType: r.payment_type,
    paymentMethodCode: r.payment_method_code,
    paymentMethodName: r.method_name,
    referenceNumber: r.reference_number,
    amountReceived: Number(r.amount),
    receivedByName: r.received_by_name,
    notes: r.notes,
    booking: {
      bookingNumber: r.booking_number,
      eventType: r.event_type,
      eventDate: r.event_date,
      deliveryTime: r.delivery_time,
      guestCount: r.guest_count,
      eventLocation: r.event_location,
      deliveryAddress: r.delivery_address,
      sacCode: r.sac_code || '996334',
      totalAmount: Number(r.total_amount),
      paidAmount: Number(r.paid_amount),
      balanceAmount: Number(r.balance_amount),
    },
    customer: {
      fullName: r.customer_name,
      phone: r.customer_phone,
      address: r.customer_address,
      gstin: r.customer_gstin,
    },
    branch: {
      branchName: r.branch_name,
      address: r.branch_address || company?.registered_address,
      gstin: r.branch_gstin || company?.gstin,
      fssaiNo: r.branch_fssai || company?.fssai_no,
    },
    company,
  };
}

module.exports = {
  createEnquiry,
  listEnquiries,
  getEnquiryById,
  updateEnquiry,
  updateEnquiryStatus,
  addFollowUp,
  createQuotation,
  listQuotations,
  getQuotationById,
  updateQuotation,
  sendQuotation,
  approveQuotation,
  createBooking,
  listBookings,
  getBookingById,
  updateBookingStatus,
  recordBookingPayment,
  getAdvanceReceipt,
  updatePreparation,
  dispatchBooking,
  updateDelivery,
  generateFinalInvoice,
  getDashboardReport,
};
