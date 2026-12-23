/**
 * Strict Unit-of-Measure compatibility & conversion utility backed by `units_of_measure`.
 * Example: convertQty(500, 'G', 'KG', uomMap) -> 0.500
 * Rejects incompatible conversions (e.g. 'KG' -> 'PCS').
 */
const AppError = require('../../utils/errors');
const { roundQty } = require('../../utils/money');

async function loadUomMap(exec) {
  const res = await exec('SELECT uom_code, base_uom_code, conversion_factor FROM units_of_measure WHERE is_active = TRUE');
  const map = new Map();
  for (const r of res.rows) {
    map.set(r.uom_code.toUpperCase(), {
      uomCode: r.uom_code.toUpperCase(),
      baseUomCode: (r.base_uom_code || r.uom_code).toUpperCase(),
      conversionFactor: Number(r.conversion_factor || 1),
    });
  }
  return map;
}

function getConversionFactor(fromCode, toCode, uomMap) {
  const from = uomMap.get(String(fromCode || '').toUpperCase());
  const to = uomMap.get(String(toCode || '').toUpperCase());
  if (!from) throw new AppError(400, `Unknown unit of measure "${fromCode}".`);
  if (!to) throw new AppError(400, `Unknown unit of measure "${toCode}".`);
  if (from.uomCode === to.uomCode) return 1;
  if (from.baseUomCode !== to.baseUomCode) {
    throw new AppError(
      400,
      `Incompatible unit conversion from "${from.uomCode}" to "${to.uomCode}".`
    );
  }
  return from.conversionFactor / to.conversionFactor;
}

function convertQty(qty, fromCode, toCode, uomMap) {
  const factor = getConversionFactor(fromCode, toCode, uomMap);
  return roundQty(Number(qty || 0) * factor);
}

module.exports = {
  loadUomMap,
  getConversionFactor,
  convertQty,
};
