const crypto = require('crypto');
const { query } = require('../config/db');

function computeRowHash({ activityType, description, entityType, entityId, ipAddress, prevHash, createdAtIso }) {
  const payload = [
    activityType || '',
    description || '',
    entityType || '',
    entityId === null || entityId === undefined ? '' : String(entityId),
    ipAddress || '',
    prevHash || 'GENESIS',
    createdAtIso || '',
  ].join('|');
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Writes an immutable, hash-chained audit event to user_activity_logs.
 * NEVER pass passwords, PINs, hashes, or tokens inside `description`.
 * Note: user_id / actor_user_id are intentionally excluded from row_hash so FK
 * ON DELETE SET NULL never breaks chain integrity.
 */
async function logActivity(
  {
    userId = null,
    actorUserId = null,
    activityType,
    description,
    ipAddress = null,
    entityType = null,
    entityId = null,
  },
  client = null
) {
  const executor = client || { query };
  try {
    const prevRes = await executor.query(
      'SELECT row_hash FROM user_activity_logs ORDER BY id DESC LIMIT 1'
    );
    const prevHash = prevRes.rows.length > 0 ? prevRes.rows[0].row_hash || 'GENESIS' : 'GENESIS';
    const createdAtIso = new Date().toISOString();
    const rowHash = computeRowHash({
      activityType,
      description,
      entityType,
      entityId,
      ipAddress,
      prevHash,
      createdAtIso,
    });

    await executor.query(
      `
      INSERT INTO user_activity_logs (
        user_id, actor_user_id, activity_type, description,
        ip_address, entity_type, entity_id, prev_hash, row_hash, created_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      `,
      [
        userId,
        actorUserId,
        activityType,
        description,
        ipAddress,
        entityType,
        entityId,
        prevHash.padEnd(64, '0').slice(0, 64),
        rowHash,
        createdAtIso,
      ]
    );
  } catch (err) {
    // Activity logging should not crash the main flow unexpectedly, but log a safe notice
    console.error('[AUDIT] Failed to write activity log:', err.message);
  }
}

module.exports = {
  logActivity,
  computeRowHash,
};
