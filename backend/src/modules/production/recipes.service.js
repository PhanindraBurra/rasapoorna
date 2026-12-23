const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/errors');
const { roundMoney, roundQty } = require('../../utils/money');
const { parsePositiveInt, normalizeString } = require('../../utils/validators');
const { logActivity } = require('../../utils/activityLogger');
const { loadUomMap, getConversionFactor, convertQty } = require('./uomHelper');

async function computeRecipeCost(exec, recipeRow, ingredientRows, uomMap) {
  let rawMaterialCost = 0;
  const ingredients = ingredientRows.map((i) => {
    const stockUnit = (i.rm_unit || i.unit).toUpperCase();
    const convFactor = Number(i.conversion_factor || getConversionFactor(i.unit, stockUnit, uomMap));
    const stockQtyRequired = roundQty(Number(i.required_qty) * convFactor);
    const unitCost = roundMoney(i.rm_cost_price || 0);
    const lineCost = roundMoney(stockQtyRequired * unitCost);
    rawMaterialCost += lineCost;
    return {
      id: i.id,
      rawMaterialId: i.raw_material_id,
      rawMaterialCode: i.rm_code,
      rawMaterialName: i.rm_name,
      requiredQty: roundQty(i.required_qty),
      unit: i.unit,
      stockUnit,
      conversionFactor: convFactor,
      stockQtyRequired,
      expectedWastagePercent: Number(i.expected_wastage_percent || 0),
      unitCost,
      estimatedCost: lineCost,
      sequenceNo: i.sequence_no,
      notes: i.notes,
    };
  });

  rawMaterialCost = roundMoney(rawMaterialCost);
  const labourCost = roundMoney(recipeRow.estimated_labour_cost || 0);
  const overheadCost = roundMoney(recipeRow.estimated_overhead_cost || 0);
  const totalEstimatedCost = roundMoney(rawMaterialCost + labourCost + overheadCost);
  const stdYield = Number(recipeRow.standard_batch_yield || 1);
  const estimatedUnitCost = stdYield > 0 ? roundMoney(totalEstimatedCost / stdYield) : 0;

  return {
    ingredients,
    costSummary: {
      rawMaterialCost,
      labourCost,
      overheadCost,
      totalEstimatedCost,
      estimatedUnitCost,
    },
  };
}

async function fetchFullRecipe(exec, recipeId) {
  const res = await exec(
    `SELECT r.*, p.product_code AS finished_product_code, p.product_name AS finished_product_name,
            p.unit AS finished_product_unit, p.shelf_life_days, p.pack_size, p.mrp,
            b.brand_name, cu.full_name AS created_by_name
     FROM recipes r
     JOIN products p ON p.id = r.finished_product_id
     LEFT JOIN brands b ON b.id = r.brand_id
     LEFT JOIN users cu ON cu.id = r.created_by
     WHERE r.id = $1`,
    [recipeId]
  );
  if (res.rows.length === 0) return null;
  const r = res.rows[0];

  const ingRes = await exec(
    `SELECT ri.*, rm.product_code AS rm_code, rm.product_name AS rm_name, rm.unit AS rm_unit, rm.cost_price AS rm_cost_price
     FROM recipe_ingredients ri
     JOIN products rm ON rm.id = ri.raw_material_id
     WHERE ri.recipe_id = $1
     ORDER BY ri.sequence_no ASC, ri.id ASC`,
    [recipeId]
  );

  const uomMap = await loadUomMap(exec);
  const { ingredients, costSummary } = await computeRecipeCost(exec, r, ingRes.rows, uomMap);

  return {
    id: r.id,
    recipeCode: r.recipe_code,
    recipeName: r.recipe_name,
    finishedProductId: r.finished_product_id,
    finishedProductCode: r.finished_product_code,
    finishedProductName: r.finished_product_name,
    finishedProductUnit: r.finished_product_unit,
    shelfLifeDays: r.shelf_life_days,
    packSize: r.pack_size,
    mrp: r.mrp !== null ? Number(r.mrp) : null,
    brandId: r.brand_id,
    brandName: r.brand_name,
    versionNumber: r.version_number,
    parentRecipeId: r.parent_recipe_id,
    description: r.description,
    standardBatchYield: Number(r.standard_batch_yield),
    yieldUnit: r.yield_unit,
    expectedWastagePercent: Number(r.expected_wastage_percent || 0),
    preparationInstructions: r.preparation_instructions,
    preparationTimeMins: r.preparation_time_mins,
    estimatedLabourCost: Number(r.estimated_labour_cost || 0),
    estimatedOverheadCost: Number(r.estimated_overhead_cost || 0),
    status: r.status,
    isActive: r.is_active,
    createdByName: r.created_by_name,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    ingredients,
    costSummary,
  };
}

async function listRecipes(filters = {}) {
  const conds = [];
  const params = [];

  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    const idx = params.length;
    conds.push(`(r.recipe_code ILIKE $${idx} OR r.recipe_name ILIKE $${idx} OR p.product_name ILIKE $${idx})`);
  }
  if (parsePositiveInt(filters.finished_product_id)) {
    params.push(parsePositiveInt(filters.finished_product_id));
    conds.push(`r.finished_product_id = $${params.length}`);
  }
  if (filters.status) {
    params.push(String(filters.status).toUpperCase());
    conds.push(`r.status = $${params.length}`);
  }
  if (filters.active_only === 'true') {
    conds.push(`r.is_active = TRUE AND r.status = 'ACTIVE'`);
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT r.*, p.product_code AS finished_product_code, p.product_name AS finished_product_name,
            b.brand_name,
            (SELECT COUNT(*)::int FROM recipe_ingredients ri WHERE ri.recipe_id = r.id) AS ingredient_count
     FROM recipes r
     JOIN products p ON p.id = r.finished_product_id
     LEFT JOIN brands b ON b.id = r.brand_id
     ${where}
     ORDER BY r.recipe_name ASC, r.version_number DESC`,
    params
  );

  const uomMap = await loadUomMap(query);
  const output = [];
  for (const r of res.rows) {
    const ingRes = await query(
      `SELECT ri.*, rm.product_code AS rm_code, rm.product_name AS rm_name, rm.unit AS rm_unit, rm.cost_price AS rm_cost_price
       FROM recipe_ingredients ri JOIN products rm ON rm.id = ri.raw_material_id WHERE ri.recipe_id = $1`,
      [r.id]
    );
    const { costSummary } = await computeRecipeCost(query, r, ingRes.rows, uomMap);
    output.push({
      id: r.id,
      recipeCode: r.recipe_code,
      recipeName: r.recipe_name,
      finishedProductId: r.finished_product_id,
      finishedProductCode: r.finished_product_code,
      finishedProductName: r.finished_product_name,
      brandName: r.brand_name,
      versionNumber: r.version_number,
      standardBatchYield: Number(r.standard_batch_yield),
      yieldUnit: r.yield_unit,
      expectedWastagePercent: Number(r.expected_wastage_percent || 0),
      ingredientCount: r.ingredient_count,
      status: r.status,
      isActive: r.is_active,
      costSummary,
      updatedAt: r.updated_at,
    });
  }
  return output;
}

async function getRecipeById(id) {
  const rid = parsePositiveInt(id);
  if (!rid) throw new AppError(400, 'Invalid recipe ID.');
  const recipe = await fetchFullRecipe(query, rid);
  if (!recipe) throw new AppError(404, 'Recipe not found.');
  return recipe;
}

async function validateAndInsertIngredients(client, recipeId, rawIngredients, uomMap) {
  if (!Array.isArray(rawIngredients) || rawIngredients.length === 0) {
    throw new AppError(400, 'Add at least one raw material ingredient.');
  }
  const seen = new Set();
  for (let i = 0; i < rawIngredients.length; i += 1) {
    const raw = rawIngredients[i];
    const rmId = parsePositiveInt(raw.raw_material_id);
    const qty = roundQty(raw.required_qty ?? raw.quantity);
    if (!rmId || qty <= 0) {
      throw new AppError(400, 'Each ingredient must have a valid raw material and positive required quantity.');
    }
    if (seen.has(rmId)) {
      throw new AppError(400, 'Duplicate raw material ingredient in the same recipe.');
    }
    seen.add(rmId);

    const rmRes = await client.query('SELECT id, product_name, item_type, unit FROM products WHERE id = $1', [rmId]);
    if (rmRes.rows.length === 0) throw new AppError(400, `Raw material ID ${rmId} not found.`);
    const rm = rmRes.rows[0];
    if (rm.item_type !== 'RAW_MATERIAL' && rm.item_type !== 'PACKAGING') {
      throw new AppError(400, `"${rm.product_name}" is a ${rm.item_type}. Only RAW_MATERIAL or PACKAGING items can be recipe ingredients.`);
    }

    const ingUnit = normalizeString(raw.unit || rm.unit).toUpperCase();
    const convFactor = getConversionFactor(ingUnit, rm.unit, uomMap);

    await client.query(
      `INSERT INTO recipe_ingredients (recipe_id, raw_material_id, required_qty, unit, conversion_factor, expected_wastage_percent, sequence_no, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        recipeId,
        rmId,
        qty,
        ingUnit,
        convFactor,
        Math.max(0, Math.min(99, Number(raw.expected_wastage_percent || 0))),
        parsePositiveInt(raw.sequence_no) || i + 1,
        normalizeString(raw.notes) || null,
      ]
    );
  }
}

async function createRecipe(body, user, ipAddress) {
  const recipeCode = normalizeString(body.recipe_code).toUpperCase();
  const recipeName = normalizeString(body.recipe_name);
  const finishedProductId = parsePositiveInt(body.finished_product_id);
  const stdYield = roundQty(body.standard_batch_yield);

  if (!recipeCode || !recipeName || !finishedProductId || stdYield <= 0) {
    throw new AppError(400, 'Recipe code, name, finished product, and positive batch yield are required.');
  }

  return withTransaction(async (client) => {
    const fpRes = await client.query('SELECT * FROM products WHERE id = $1', [finishedProductId]);
    if (fpRes.rows.length === 0) throw new AppError(400, 'Finished product not found.');
    const fp = fpRes.rows[0];
    if (fp.item_type !== 'FINISHED_GOOD') {
      throw new AppError(400, `Selected product "${fp.product_name}" must be a FINISHED_GOOD.`);
    }

    const uomMap = await loadUomMap(client.query.bind(client));
    const yieldUnit = normalizeString(body.yield_unit || fp.unit).toUpperCase();
    getConversionFactor(yieldUnit, fp.unit, uomMap);

    const dup = await client.query(
      'SELECT id FROM recipes WHERE UPPER(recipe_code) = $1 AND version_number = 1',
      [recipeCode]
    );
    if (dup.rows.length > 0) {
      throw new AppError(409, `Recipe code "${recipeCode}" already exists. Create a new version instead.`);
    }

    const ins = await client.query(
      `INSERT INTO recipes (
         recipe_code, recipe_name, finished_product_id, brand_id, version_number,
         description, standard_batch_yield, yield_unit, expected_wastage_percent,
         preparation_instructions, preparation_time_mins, estimated_labour_cost, estimated_overhead_cost,
         status, is_active, created_by, updated_by
       )
       VALUES ($1,$2,$3,$4,1,$5,$6,$7,$8,$9,$10,$11,$12,'ACTIVE',TRUE,$13,$13)
       RETURNING id`,
      [
        recipeCode,
        recipeName,
        finishedProductId,
        parsePositiveInt(body.brand_id) || fp.brand_id,
        normalizeString(body.description) || null,
        stdYield,
        yieldUnit,
        Math.max(0, Math.min(99, Number(body.expected_wastage_percent || 0))),
        normalizeString(body.preparation_instructions) || null,
        parsePositiveInt(body.preparation_time_mins),
        roundMoney(body.estimated_labour_cost || 0),
        roundMoney(body.estimated_overhead_cost || 0),
        user.id,
      ]
    );
    const recipeId = ins.rows[0].id;
    await validateAndInsertIngredients(client, recipeId, body.ingredients, uomMap);

    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'RECIPE_CREATED',
      entityType: 'RECIPE',
      entityId: recipeId,
      description: `Created recipe ${recipeCode} v1 (${recipeName}).`,
      ipAddress,
    }, client);

    return fetchFullRecipe(client.query.bind(client), recipeId);
  });
}

async function updateRecipe(id, body, user, ipAddress) {
  const rid = parsePositiveInt(id);
  return withTransaction(async (client) => {
    const curRes = await client.query('SELECT * FROM recipes WHERE id = $1 FOR UPDATE', [rid]);
    if (curRes.rows.length === 0) throw new AppError(404, 'Recipe not found.');
    const cur = curRes.rows[0];

    // Never silently mutate a recipe version already used in production!
    const usedRes = await client.query(
      'SELECT COUNT(*)::int AS cnt FROM production_orders WHERE recipe_id = $1',
      [rid]
    );
    if (usedRes.rows[0].cnt > 0 && Array.isArray(body.ingredients)) {
      throw new AppError(
        409,
        'This recipe version is already used in production orders. Create a new recipe version to change ingredients.'
      );
    }

    const uomMap = await loadUomMap(client.query.bind(client));
    const stdYield = body.standard_batch_yield !== undefined ? roundQty(body.standard_batch_yield) : Number(cur.standard_batch_yield);
    if (stdYield <= 0) throw new AppError(400, 'Standard batch yield must be greater than zero.');

    await client.query(
      `UPDATE recipes
       SET recipe_name = $1, description = $2, standard_batch_yield = $3,
           expected_wastage_percent = $4, preparation_instructions = $5,
           preparation_time_mins = $6, estimated_labour_cost = $7, estimated_overhead_cost = $8,
           updated_by = $9
       WHERE id = $10`,
      [
        body.recipe_name !== undefined ? normalizeString(body.recipe_name) || cur.recipe_name : cur.recipe_name,
        body.description !== undefined ? normalizeString(body.description) || null : cur.description,
        stdYield,
        body.expected_wastage_percent !== undefined ? Math.max(0, Math.min(99, Number(body.expected_wastage_percent))) : cur.expected_wastage_percent,
        body.preparation_instructions !== undefined ? normalizeString(body.preparation_instructions) || null : cur.preparation_instructions,
        body.preparation_time_mins !== undefined ? parsePositiveInt(body.preparation_time_mins) : cur.preparation_time_mins,
        body.estimated_labour_cost !== undefined ? roundMoney(body.estimated_labour_cost) : cur.estimated_labour_cost,
        body.estimated_overhead_cost !== undefined ? roundMoney(body.estimated_overhead_cost) : cur.estimated_overhead_cost,
        user.id,
        rid,
      ]
    );

    if (Array.isArray(body.ingredients)) {
      await client.query('DELETE FROM recipe_ingredients WHERE recipe_id = $1', [rid]);
      await validateAndInsertIngredients(client, rid, body.ingredients, uomMap);
    }

    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'RECIPE_UPDATED',
      entityType: 'RECIPE',
      entityId: rid,
      description: `Updated recipe ${cur.recipe_code} v${cur.version_number}.`,
      ipAddress,
    }, client);

    return fetchFullRecipe(client.query.bind(client), rid);
  });
}

async function createRecipeVersion(id, body, user, ipAddress) {
  const rid = parsePositiveInt(id);
  return withTransaction(async (client) => {
    const curRes = await client.query('SELECT * FROM recipes WHERE id = $1 FOR UPDATE', [rid]);
    if (curRes.rows.length === 0) throw new AppError(404, 'Recipe not found.');
    const cur = curRes.rows[0];

    const maxRes = await client.query(
      'SELECT COALESCE(MAX(version_number), 0)::int AS max_ver FROM recipes WHERE recipe_code = $1',
      [cur.recipe_code]
    );
    const nextVersion = maxRes.rows[0].max_ver + 1;

    // Archive old versions of the same code so only the new version is active
    await client.query(
      "UPDATE recipes SET status = 'ARCHIVED', is_active = FALSE WHERE recipe_code = $1 AND is_active = TRUE",
      [cur.recipe_code]
    );

    const uomMap = await loadUomMap(client.query.bind(client));
    const ins = await client.query(
      `INSERT INTO recipes (
         recipe_code, recipe_name, finished_product_id, brand_id, version_number, parent_recipe_id,
         description, standard_batch_yield, yield_unit, expected_wastage_percent,
         preparation_instructions, preparation_time_mins, estimated_labour_cost, estimated_overhead_cost,
         status, is_active, created_by, updated_by
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'ACTIVE',TRUE,$15,$15)
       RETURNING id`,
      [
        cur.recipe_code,
        normalizeString(body.recipe_name) || cur.recipe_name,
        cur.finished_product_id,
        cur.brand_id,
        nextVersion,
        cur.id,
        body.description !== undefined ? normalizeString(body.description) || null : cur.description,
        body.standard_batch_yield !== undefined ? roundQty(body.standard_batch_yield) : cur.standard_batch_yield,
        cur.yield_unit,
        body.expected_wastage_percent !== undefined ? Math.max(0, Math.min(99, Number(body.expected_wastage_percent))) : cur.expected_wastage_percent,
        body.preparation_instructions !== undefined ? normalizeString(body.preparation_instructions) || null : cur.preparation_instructions,
        body.preparation_time_mins !== undefined ? parsePositiveInt(body.preparation_time_mins) : cur.preparation_time_mins,
        body.estimated_labour_cost !== undefined ? roundMoney(body.estimated_labour_cost) : cur.estimated_labour_cost,
        body.estimated_overhead_cost !== undefined ? roundMoney(body.estimated_overhead_cost) : cur.estimated_overhead_cost,
        user.id,
      ]
    );
    const newId = ins.rows[0].id;

    if (Array.isArray(body.ingredients) && body.ingredients.length > 0) {
      await validateAndInsertIngredients(client, newId, body.ingredients, uomMap);
    } else {
      await client.query(
        `INSERT INTO recipe_ingredients (recipe_id, raw_material_id, required_qty, unit, conversion_factor, expected_wastage_percent, sequence_no, notes)
         SELECT $1, raw_material_id, required_qty, unit, conversion_factor, expected_wastage_percent, sequence_no, notes
         FROM recipe_ingredients WHERE recipe_id = $2`,
        [newId, rid]
      );
    }

    await logActivity({
      userId: user.id,
      actorUserId: user.id,
      activityType: 'RECIPE_VERSION_CREATED',
      entityType: 'RECIPE',
      entityId: newId,
      description: `Created recipe ${cur.recipe_code} v${nextVersion} (supersedes v${cur.version_number}).`,
      ipAddress,
    }, client);

    return fetchFullRecipe(client.query.bind(client), newId);
  });
}

async function listRecipeVersions(id) {
  const rid = parsePositiveInt(id);
  const cur = await query('SELECT recipe_code FROM recipes WHERE id = $1', [rid]);
  if (cur.rows.length === 0) throw new AppError(404, 'Recipe not found.');
  const res = await query(
    `SELECT id, recipe_code, recipe_name, version_number, standard_batch_yield, yield_unit, status, is_active, created_at
     FROM recipes WHERE recipe_code = $1 ORDER BY version_number DESC`,
    [cur.rows[0].recipe_code]
  );
  return res.rows;
}

async function setRecipeStatus(id, isActive, user, ipAddress) {
  const rid = parsePositiveInt(id);
  if (typeof isActive !== 'boolean') throw new AppError(400, 'is_active must be boolean.');
  const res = await query(
    `UPDATE recipes SET is_active = $1::boolean, status = CASE WHEN $1::boolean THEN 'ACTIVE' ELSE 'ARCHIVED' END, updated_by = $2
     WHERE id = $3 RETURNING recipe_code, version_number`,
    [isActive, user.id, rid]
  );
  if (res.rows.length === 0) throw new AppError(404, 'Recipe not found.');
  await logActivity({
    userId: user.id,
    actorUserId: user.id,
    activityType: isActive ? 'RECIPE_ACTIVATED' : 'RECIPE_DEACTIVATED',
    entityType: 'RECIPE',
    entityId: rid,
    description: `Recipe ${res.rows[0].recipe_code} v${res.rows[0].version_number} ${isActive ? 'activated' : 'archived'}.`,
    ipAddress,
  });
  return fetchFullRecipe(query, rid);
}

module.exports = {
  listRecipes,
  getRecipeById,
  createRecipe,
  updateRecipe,
  createRecipeVersion,
  listRecipeVersions,
  setRecipeStatus,
  fetchFullRecipe,
  convertQty,
};
