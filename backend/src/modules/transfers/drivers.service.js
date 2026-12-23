const { query } = require('../../config/db');
const AppError = require('../../utils/errors');
const { parsePositiveInt, normalizeString, PHONE_REGEX } = require('../../utils/validators');
const { logActivity } = require('../../utils/activityLogger');

function mapDriver(r) {
  return {
    id: r.id,
    driverName: r.driver_name,
    mobileNumber: r.mobile_number,
    licenseNumber: r.license_number,
    licenseExpiryDate: r.license_expiry_date,
    address: r.address,
    notes: r.notes,
    isActive: r.is_active,
    createdAt: r.created_at,
  };
}

async function listDrivers(filters = {}) {
  const conds = [];
  const params = [];
  if (filters.active_only === 'true') conds.push('is_active = TRUE');
  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    const i = params.length;
    conds.push(`(driver_name ILIKE $${i} OR COALESCE(mobile_number,'') ILIKE $${i} OR COALESCE(license_number,'') ILIKE $${i})`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(`SELECT * FROM drivers ${where} ORDER BY driver_name ASC`, params);
  return res.rows.map(mapDriver);
}

async function getDriverById(id) {
  const dId = parsePositiveInt(id);
  if (!dId) throw new AppError(400, 'Invalid driver ID.');
  const res = await query('SELECT * FROM drivers WHERE id = $1', [dId]);
  if (res.rows.length === 0) throw new AppError(404, 'Driver not found.');
  const trips = await query(
    `SELECT st.id, st.transfer_number, st.delivery_challan_number, st.dispatch_date,
            st.vehicle_reg_snapshot, st.odometer_start_km, st.odometer_end_km, st.status,
            sb.branch_name AS source_name, db.branch_name AS destination_name
     FROM stock_transfers st
     JOIN branches sb ON sb.id = st.source_branch_id
     JOIN branches db ON db.id = st.destination_branch_id
     WHERE st.driver_id = $1
     ORDER BY st.created_at DESC LIMIT 50`,
    [dId]
  );
  return { driver: mapDriver(res.rows[0]), trips: trips.rows };
}

async function createDriver(body, user, ipAddress) {
  const name = normalizeString(body.driver_name);
  const mobile = normalizeString(body.mobile_number) || null;
  const license = normalizeString(body.license_number).toUpperCase() || null;

  if (!name || name.length < 2) throw new AppError(400, 'Driver name is required.');
  if (mobile && !PHONE_REGEX.test(mobile)) throw new AppError(400, 'Invalid mobile number format.');
  if (license) {
    const dup = await query('SELECT id FROM drivers WHERE UPPER(license_number) = $1', [license]);
    if (dup.rows.length > 0) throw new AppError(409, `License number "${license}" already exists.`);
  }

  const ins = await query(
    `INSERT INTO drivers (driver_name, mobile_number, license_number, license_expiry_date, address, notes, is_active, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,TRUE,$7) RETURNING *`,
    [
      name, mobile, license,
      normalizeString(body.license_expiry_date) || null,
      normalizeString(body.address) || null,
      normalizeString(body.notes) || null,
      user.id,
    ]
  );
  await logActivity({
    userId: user.id,
    actorUserId: user.id,
    activityType: 'DRIVER_CREATED',
    entityType: 'DRIVER',
    entityId: ins.rows[0].id,
    description: `Added driver ${name}.`,
    ipAddress,
  });
  return mapDriver(ins.rows[0]);
}

async function updateDriver(id, body, user, ipAddress) {
  const dId = parsePositiveInt(id);
  const curRes = await query('SELECT * FROM drivers WHERE id = $1', [dId]);
  if (curRes.rows.length === 0) throw new AppError(404, 'Driver not found.');
  const cur = curRes.rows[0];
  const license = body.license_number !== undefined ? normalizeString(body.license_number).toUpperCase() || null : cur.license_number;
  if (license) {
    const dup = await query('SELECT id FROM drivers WHERE UPPER(license_number) = $1 AND id <> $2', [license, dId]);
    if (dup.rows.length > 0) throw new AppError(409, `License number "${license}" already exists.`);
  }

  const upd = await query(
    `UPDATE drivers SET driver_name=$1, mobile_number=$2, license_number=$3, license_expiry_date=$4, address=$5, notes=$6
     WHERE id=$7 RETURNING *`,
    [
      body.driver_name !== undefined ? normalizeString(body.driver_name) || cur.driver_name : cur.driver_name,
      body.mobile_number !== undefined ? normalizeString(body.mobile_number) || null : cur.mobile_number,
      license,
      body.license_expiry_date !== undefined ? normalizeString(body.license_expiry_date) || null : cur.license_expiry_date,
      body.address !== undefined ? normalizeString(body.address) || null : cur.address,
      body.notes !== undefined ? normalizeString(body.notes) || null : cur.notes,
      dId,
    ]
  );
  await logActivity({
    userId: user.id,
    actorUserId: user.id,
    activityType: 'DRIVER_UPDATED',
    entityType: 'DRIVER',
    entityId: dId,
    description: `Updated driver ${upd.rows[0].driver_name}.`,
    ipAddress,
  });
  return mapDriver(upd.rows[0]);
}

async function setDriverStatus(id, isActive, user, ipAddress) {
  const dId = parsePositiveInt(id);
  if (typeof isActive !== 'boolean') throw new AppError(400, 'is_active must be boolean.');
  const res = await query('UPDATE drivers SET is_active = $1 WHERE id = $2 RETURNING *', [isActive, dId]);
  if (res.rows.length === 0) throw new AppError(404, 'Driver not found.');
  await logActivity({
    userId: user.id,
    actorUserId: user.id,
    activityType: isActive ? 'DRIVER_ACTIVATED' : 'DRIVER_DEACTIVATED',
    entityType: 'DRIVER',
    entityId: dId,
    description: `Driver ${res.rows[0].driver_name} ${isActive ? 'activated' : 'deactivated'}.`,
    ipAddress,
  });
  return mapDriver(res.rows[0]);
}

module.exports = {
  listDrivers,
  getDriverById,
  createDriver,
  updateDriver,
  setDriverStatus,
};
