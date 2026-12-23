const fs = require('fs');
const path = require('path');
const { pool, closePool } = require('../config/db');

const MIGRATIONS_DIR = path.resolve(__dirname, '../../../database/migrations');

async function runMigrations() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id          SERIAL PRIMARY KEY,
        filename    VARCHAR(255) NOT NULL UNIQUE,
        applied_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
      )
    `);

    const appliedRes = await client.query('SELECT filename FROM schema_migrations ORDER BY filename ASC');
    const appliedSet = new Set(appliedRes.rows.map((r) => r.filename));

    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    if (files.length === 0) {
      console.log('[MIGRATE] No SQL migration files found.');
      return;
    }

    let executedCount = 0;
    for (const filename of files) {
      if (appliedSet.has(filename)) {
        console.log(`[MIGRATE] Skip (already applied): ${filename}`);
        continue;
      }

      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, filename), 'utf8');
      console.log(`[MIGRATE] Applying: ${filename}`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
        await client.query('COMMIT');
        executedCount += 1;
        console.log(`[MIGRATE] Applied: ${filename}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration failed for ${filename}: ${err.message}`);
      }
    }

    console.log(`[MIGRATE] Done. ${executedCount} new migration(s) applied.`);
  } finally {
    client.release();
    await closePool();
  }
}

runMigrations().catch((err) => {
  console.error('[MIGRATE] Error:', err.message);
  process.exit(1);
});
