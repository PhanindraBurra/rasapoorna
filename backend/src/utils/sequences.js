/**
 * Concurrency-safe atomic sequence generator backed by PostgreSQL `invoice_sequences`.
 * Always call inside an active transaction (`client`).
 *
 * Legacy format : INV-2026-0001, CAT-ENQ-2026-0001, JRN-2026-0001
 * Branch FY fmt : TR/26-27/0001, ST/26-27/0001, SN/26-27/0001
 */
function getIndianFinancialYear(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const year = d.getFullYear();
  const month = d.getMonth() + 1; // 1..12
  const startYear = month >= 4 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${String(startYear % 100).padStart(2, '0')}-${endShort}`;
}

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

/**
 * Generates a branch-specific Indian Financial Year document number,
 * e.g. TR/26-27/0001, ST/26-27/0001, SN/26-27/0001, CK-DC/26-27/0001.
 */
async function nextBranchSeriesNumber(client, branchPrefix, docSeries = 'INV', pad = 4, dateInput = new Date()) {
  const cleanBranch = String(branchPrefix || 'HQ').trim().toUpperCase();
  const cleanDoc = String(docSeries || 'INV').trim().toUpperCase();
  const fy = getIndianFinancialYear(dateInput);
  const key = `BRANCH:${cleanBranch}:${cleanDoc}:${fy}`;
  const fullPrefix = cleanDoc === 'INV' ? `${cleanBranch}/${fy}/` : `${cleanBranch}-${cleanDoc}/${fy}/`;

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
  getIndianFinancialYear,
  nextSequenceNumber,
  nextBranchSeriesNumber,
};
