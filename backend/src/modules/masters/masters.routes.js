const express = require('express');
const mastersService = require('./masters.service');
const { authenticate } = require('../../middleware/authMiddleware');
const { requirePermission } = require('../../middleware/rbacMiddleware');
const { sendSuccess } = require('../../utils/response');

const itemsRouter = express.Router();
itemsRouter.use(authenticate);

itemsRouter.get('/', async (req, res, next) => {
  try {
    const data = await mastersService.listItems(req.query);
    return sendSuccess(res, 200, 'Items retrieved.', data);
  } catch (err) { return next(err); }
});
itemsRouter.get('/:id', async (req, res, next) => {
  try {
    const item = await mastersService.getItemById(req.params.id);
    return sendSuccess(res, 200, 'Item retrieved.', { item });
  } catch (err) { return next(err); }
});
itemsRouter.get('/:id/batches', async (req, res, next) => {
  try {
    const batches = await mastersService.getItemBatches(req.params.id, req.query.branch_id);
    return sendSuccess(res, 200, 'Item batches retrieved.', { batches });
  } catch (err) { return next(err); }
});
itemsRouter.post('/', requirePermission('masters:manage'), async (req, res, next) => {
  try {
    const item = await mastersService.createItem(req.body, req.user, req.ip);
    return sendSuccess(res, 201, 'Item created.', { item });
  } catch (err) { return next(err); }
});
itemsRouter.put('/:id', requirePermission('masters:manage'), async (req, res, next) => {
  try {
    const item = await mastersService.updateItem(req.params.id, req.body, req.user, req.ip);
    return sendSuccess(res, 200, 'Item updated.', { item });
  } catch (err) { return next(err); }
});
itemsRouter.patch('/:id/status', requirePermission('masters:manage'), async (req, res, next) => {
  try {
    const item = await mastersService.setItemStatus(req.params.id, req.body.is_active, req.user, req.ip);
    return sendSuccess(res, 200, 'Item status updated.', { item });
  } catch (err) { return next(err); }
});

const suppliersRouter = express.Router();
suppliersRouter.use(authenticate);

suppliersRouter.get('/', requirePermission('suppliers:view'), async (req, res, next) => {
  try {
    const suppliers = await mastersService.listSuppliers(req.query, req.user);
    return sendSuccess(res, 200, 'Suppliers retrieved.', { suppliers });
  } catch (err) { return next(err); }
});
suppliersRouter.get('/:id', requirePermission('suppliers:view'), async (req, res, next) => {
  try {
    const supplier = await mastersService.getSupplierById(req.params.id, req.user);
    return sendSuccess(res, 200, 'Supplier retrieved.', { supplier });
  } catch (err) { return next(err); }
});
suppliersRouter.post('/', requirePermission('suppliers:manage'), async (req, res, next) => {
  try {
    const supplier = await mastersService.createSupplier(req.body, req.user, req.ip);
    return sendSuccess(res, 201, 'Supplier created.', { supplier });
  } catch (err) { return next(err); }
});
suppliersRouter.put('/:id', requirePermission('suppliers:manage'), async (req, res, next) => {
  try {
    const supplier = await mastersService.updateSupplier(req.params.id, req.body, req.user, req.ip);
    return sendSuccess(res, 200, 'Supplier updated.', { supplier });
  } catch (err) { return next(err); }
});
suppliersRouter.get('/:id/purchases', requirePermission('suppliers:view'), async (req, res, next) => {
  try {
    const purchases = await mastersService.getSupplierPurchases(req.params.id);
    return sendSuccess(res, 200, 'Supplier purchases retrieved.', { purchases });
  } catch (err) { return next(err); }
});
suppliersRouter.get('/:id/ledger', requirePermission('suppliers:view'), async (req, res, next) => {
  try {
    const data = await mastersService.getSupplierLedger(req.params.id, req.user);
    return sendSuccess(res, 200, 'Supplier ledger retrieved.', data);
  } catch (err) { return next(err); }
});

const companyRouter = express.Router();
companyRouter.use(authenticate);

companyRouter.get('/', async (req, res, next) => {
  try {
    const profile = await mastersService.getCompanyProfile();
    return sendSuccess(res, 200, 'Company profile retrieved.', { profile });
  } catch (err) { return next(err); }
});
companyRouter.put('/', requirePermission('masters:manage'), async (req, res, next) => {
  try {
    const profile = await mastersService.updateCompanyProfile(req.body, req.user, req.ip);
    return sendSuccess(res, 200, 'Company profile updated.', { profile });
  } catch (err) { return next(err); }
});

const vehiclesRouter = express.Router();
vehiclesRouter.use(authenticate);

vehiclesRouter.get('/', requirePermission('vehicles:view'), async (req, res, next) => {
  try {
    const vehicles = await mastersService.listVehicles(req.query.active_only === 'true');
    return sendSuccess(res, 200, 'Vehicles retrieved.', { vehicles });
  } catch (err) { return next(err); }
});
vehiclesRouter.get('/:id', requirePermission('vehicles:view'), async (req, res, next) => {
  try {
    const data = await mastersService.getVehicleById(req.params.id);
    return sendSuccess(res, 200, 'Vehicle retrieved.', data);
  } catch (err) { return next(err); }
});
vehiclesRouter.post('/', requirePermission('vehicles:manage'), async (req, res, next) => {
  try {
    const vehicle = await mastersService.createVehicle(req.body, req.user, req.ip);
    return sendSuccess(res, 201, 'Vehicle created.', { vehicle });
  } catch (err) { return next(err); }
});
vehiclesRouter.put('/:id', requirePermission('vehicles:manage'), async (req, res, next) => {
  try {
    const vehicle = await mastersService.updateVehicle(req.params.id, req.body, req.user, req.ip);
    return sendSuccess(res, 200, 'Vehicle updated.', { vehicle });
  } catch (err) { return next(err); }
});
vehiclesRouter.patch('/:id/status', requirePermission('vehicles:manage'), async (req, res, next) => {
  try {
    const vehicle = await mastersService.setVehicleStatus(req.params.id, req.body.is_active, req.user, req.ip);
    return sendSuccess(res, 200, 'Vehicle status updated.', { vehicle });
  } catch (err) { return next(err); }
});

module.exports = {
  itemsRouter,
  suppliersRouter,
  companyRouter,
  vehiclesRouter,
};
