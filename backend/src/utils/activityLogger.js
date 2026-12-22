const { query } = require('../config/db');

/**
 * Writes an audit event to user_activity_logs.
 * NEVER pass passwords, PINs, hashes, or tokens inside `description`.
 */
async function logActivity({ userId = null, actorUserId = null, activityType, description, ipAddress = null }, client = null) {
  const executor = client || { query };
  try {
    await executor.query(
      `
      INSERT INTO user_activity_logs (user_id, actor_user_id, activity_type, description, ip_address)
      VALUES ($1, $2, $3, $4, $5)
      `,
      [userId, actorUserId, activityType, description, ipAddress]
    );
  } catch (err) {
    // Activity logging should not crash the main flow unexpectedly, but log a safe notice
    console.error('[AUDIT] Failed to write activity log:', err.message);
  }
}

module.exports = {
  logActivity,
};
