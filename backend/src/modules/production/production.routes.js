const express = require('express');
const recipesService = require('./recipes.service');
const productionService = require('./production.service');
const { authenticate } = require('../../middleware/authMiddleware');
const { requirePermission } = require('../../middleware/rbacMiddleware');
const { sendSuccess } = require('../../utils/response');

const recipesRouter = express.Router();
recipesRouter.use(authenticate);

recipesRouter.get('/', requirePermission('production:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Recipes retrieved.', { recipes: await recipesService.listRecipes(req.query) }); }
  catch (err) { return next(err); }
});
recipesRouter.get('/:id', requirePermission('production:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Recipe retrieved.', { recipe: await recipesService.getRecipeById(req.params.id) }); }
  catch (err) { return next(err); }
});
recipesRouter.get('/:id/versions', requirePermission('production:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Recipe versions retrieved.', { versions: await recipesService.listRecipeVersions(req.params.id) }); }
  catch (err) { return next(err); }
});
recipesRouter.post('/', requirePermission('production:manage'), async (req, res, next) => {
  try { return sendSuccess(res, 201, 'Recipe created.', { recipe: await recipesService.createRecipe(req.body, req.user, req.ip) }); }
  catch (err) { return next(err); }
});
recipesRouter.put('/:id', requirePermission('production:manage'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Recipe updated.', { recipe: await recipesService.updateRecipe(req.params.id, req.body, req.user, req.ip) }); }
  catch (err) { return next(err); }
});
recipesRouter.post('/:id/versions', requirePermission('production:manage'), async (req, res, next) => {
  try { return sendSuccess(res, 201, 'New recipe version created.', { recipe: await recipesService.createRecipeVersion(req.params.id, req.body, req.user, req.ip) }); }
  catch (err) { return next(err); }
});
recipesRouter.patch('/:id/status', requirePermission('production:manage'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Recipe status updated.', { recipe: await recipesService.setRecipeStatus(req.params.id, req.body.is_active, req.user, req.ip) }); }
  catch (err) { return next(err); }
});

const productionRouter = express.Router();
productionRouter.use(authenticate);

// Reports
productionRouter.get('/reports/summary', requirePermission('production:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Production summary retrieved.', await productionService.getDashboardSummary()); }
  catch (err) { return next(err); }
});
productionRouter.get('/reports/costing', requirePermission('production:costing'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Costing report retrieved.', { rows: await productionService.getCostingReport() }); }
  catch (err) { return next(err); }
});
productionRouter.get('/reports/wastage', requirePermission('production:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Wastage report retrieved.', { rows: await productionService.getWastageReport() }); }
  catch (err) { return next(err); }
});

// Orders
productionRouter.get('/orders', requirePermission('production:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Production orders retrieved.', { orders: await productionService.listOrders(req.query) }); }
  catch (err) { return next(err); }
});
productionRouter.post('/orders', requirePermission('production:manage'), async (req, res, next) => {
  try { return sendSuccess(res, 201, 'Production order created.', { order: await productionService.createOrder(req.body, req.user, req.ip) }); }
  catch (err) { return next(err); }
});
productionRouter.get('/orders/:id', requirePermission('production:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Production order retrieved.', { order: await productionService.getOrderById(req.params.id) }); }
  catch (err) { return next(err); }
});
productionRouter.post('/orders/:id/approve', requirePermission('production:approve'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Production order approved.', { order: await productionService.approveOrder(req.params.id, req.body, req.user, req.ip) }); }
  catch (err) { return next(err); }
});
productionRouter.post('/orders/:id/start', requirePermission('production:manage'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Production started.', { order: await productionService.startOrder(req.params.id, req.user, req.ip) }); }
  catch (err) { return next(err); }
});
productionRouter.post('/orders/:id/complete', requirePermission('production:manage'), async (req, res, next) => {
  try { return sendSuccess(res, 201, 'Production batch completed.', { batch: await productionService.completeOrder(req.params.id, req.body, req.user, req.ip) }); }
  catch (err) { return next(err); }
});
productionRouter.post('/orders/:id/cancel', requirePermission('production:approve'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Production order cancelled.', { order: await productionService.cancelOrder(req.params.id, req.body.reason, req.user, req.ip) }); }
  catch (err) { return next(err); }
});

// Batches
productionRouter.get('/batches', requirePermission('production:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Production batches retrieved.', { batches: await productionService.listBatches(req.query) }); }
  catch (err) { return next(err); }
});
productionRouter.get('/batches/:id', requirePermission('production:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Production batch retrieved.', { batch: await productionService.getBatchById(req.params.id) }); }
  catch (err) { return next(err); }
});
productionRouter.post('/batches/:id/reverse', requirePermission('production:approve'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Production batch reversed.', { batch: await productionService.reverseBatch(req.params.id, req.body.reason, req.user, req.ip) }); }
  catch (err) { return next(err); }
});

module.exports = { recipesRouter, productionRouter };
