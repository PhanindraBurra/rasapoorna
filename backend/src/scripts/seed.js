const fs = require('fs');
const path = require('path');
const { pool, closePool } = require('../config/db');

const SEEDS_DIR = path.resolve(__dirname, '../../../database/seeds');

async function runSeeds() {
  const client = await pool.connect();
  try {
    const files = fs
      .readdirSync(SEEDS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    if (files.length === 0) {
      console.log('[SEED] No SQL seed files found.');
      return;
    }

    for (const filename of files) {
      const sql = fs.readFileSync(path.join(SEEDS_DIR, filename), 'utf8');
      console.log(`[SEED] Executing: ${filename}`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('COMMIT');
        console.log(`[SEED] Completed: ${filename}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Seed failed for ${filename}: ${err.message}`);
      }
    }

    console.log('[SEED] All seeds completed successfully.');
  } finally {
    client.release();
    await closePool();
  }
}

runSeeds().catch((err) => {
  console.error('[SEED] Error:', err.message);
  process.exit(1);
});
