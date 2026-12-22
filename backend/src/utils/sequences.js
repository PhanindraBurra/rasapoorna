/**
 * Concurrency-safe atomic sequence generator backed by PostgreSQL `invoice_sequences`.
 * Always call inside an active transaction (`client`).
 *
 * Example output: INV-2026-0001, CAT-ENQ-2026-0001, JRN-2026-0001
 */
async function nextSequenceNumber(client, sequenceKey, prefix, pad = 4) {
  const year = new Date().getFullYear();
  const key = `${sequenceKey}:${year}`;
  const fullPrefix = `${prefix}-${year}-`;

  const result = await client.query(
    `
    INSERT INTO invoice_sequences (sequence_key, prefix, current_value, updated_at)
    VALUES ($1, $2, 1, NOW())
    ON CONFLICT (sequence_key)
    DO UPDATE SET
      current_value = invoice_sequences.current_value + 1,
      updated_at = NOW()
    RETURNING current_value
    `,
    [key, fullPrefix]
  );

  const value = String(result.rows[0].current_value).padStart(pad, '0');
  return `${fullPrefix}${value}`;
}

module.exports = {
  nextSequenceNumber,
};
