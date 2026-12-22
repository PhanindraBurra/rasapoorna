const express = require('express');
const { query, withTransaction } = require('../../config/db');
const { authenticate } = require('../../middleware/authMiddleware');
const { requirePermission } = require('../../middleware/rbacMiddleware');
const { sendSuccess } = require('../../utils/response');
const AppError = require('../../utils/errors');
const { nextSequenceNumber } = require('../../utils/sequences');
const { parsePositiveInt, normalizeString, EMAIL_REGEX, PHONE_REGEX } = require('../../utils/validators');

const router = express.Router();
router.use(authenticate);

function mapCustomer(row) {
  return {
    id: row.id,
    customerCode: row.customer_code,
    fullName: row.full_name,
    phone: row.phone,
    email: row.email,
    billingAddress: row.billing_address,
    gstin: row.gstin,
    isWalkIn: row.is_walk_in,
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

// GET /api/customers?search=...
router.get('/', requirePermission('customers:view'), async (req, res, next) => {
  try {
    const search = normalizeString(req.query.search);
    const params = [];
    const conds = ['is_active = TRUE'];

    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conds.push(`(full_name ILIKE $${idx} OR COALESCE(phone, '') ILIKE $${idx} OR customer_code ILIKE $${idx})`);
    }

    const result = await query(
      `
      SELECT id, customer_code, full_name, phone, email, billing_address, gstin, is_walk_in, is_active, created_at
      FROM customers
      WHERE ${conds.join(' AND ')}
      ORDER BY is_walk_in DESC, full_name ASC
      LIMIT 50
      `,
      params
    );

    return sendSuccess(res, 200, 'Customers retrieved.', {
      customers: result.rows.map(mapCustomer),
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/customers/:id
router.get('/:id', requirePermission('customers:view'), async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) throw new AppError(400, 'Invalid customer ID.');

    const resCust = await query('SELECT * FROM customers WHERE id = $1', [id]);
    if (resCust.rows.length === 0) throw new AppError(404, 'Customer not found.');

    const cateringRes = await query(
      `
      SELECT id, booking_number, event_type, event_date, total_amount, paid_amount, balance_amount, status, payment_status
      FROM catering_bookings
      WHERE customer_id = $1
      ORDER BY created_at DESC
      LIMIT 20
      `,
      [id]
    );

    return sendSuccess(res, 200, 'Customer details retrieved.', {
      customer: mapCustomer(resCust.rows[0]),
      cateringOrders: cateringRes.rows,
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/customers
router.post('/', requirePermission('customers:create'), async (req, res, next) => {
  try {
    const fullName = normalizeString(req.body.full_name);
    const phone = normalizeString(req.body.phone) || null;
    const email = normalizeString(req.body.email) || null;
    const billingAddress = normalizeString(req.body.billing_address) || null;
    const gstin = normalizeString(req.body.gstin) || null;

    if (!fullName || fullName.length < 2) {
      throw new AppError(400, 'Customer name must be at least 2 characters.');
    }
    if (phone && !PHONE_REGEX.test(phone)) {
      throw new AppError(400, 'Please provide a valid phone number.');
    }
    if (email && !EMAIL_REGEX.test(email)) {
      throw new AppError(400, 'Please provide a valid email address.');
    }

    const customer = await withTransaction(async (client) => {
      const code = await nextSequenceNumber(client, 'CUSTOMER', 'CUST', 4);
      const inserted = await client.query(
        `
        INSERT INTO customers (customer_code, full_name, phone, email, billing_address, gstin, is_walk_in, is_active)
        VALUES ($1, $2, $3, $4, $5, $6, FALSE, TRUE)
        RETURNING *
        `,
        [code, fullName, phone, email, billingAddress, gstin]
      );
      return mapCustomer(inserted.rows[0]);
    });

    return sendSuccess(res, 201, 'Customer created successfully.', { customer });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
