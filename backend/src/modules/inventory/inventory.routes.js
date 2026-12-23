const express = require('express');
const inventoryService = require('./inventory.service');
const { authenticate } = require('../../middleware/authMiddleware');
const { requirePermission } = require('../../middleware/rbacMiddleware');
const { sendSuccess } = require('../../utils/response');

const router = express.Router();
router.use(authenticate);

// Reference helpers
router.get('/locations', requirePermission('inventory:view'), async (req, res, next) => {
  try {
    const locations = await inventoryService.listLocations(req.user);
    return sendSuccess(res, 200, 'Locations retrieved.', { locations });
  } catch (err) { return next(err); }
});

router.get('/uoms', async (req, res, next) => {
  try {
    const uoms = await inventoryService.listUoms();
    return sendSuccess(res, 200, 'Units of measure retrieved.', { uoms });
  } catch (err) { return next(err); }
});

// Dashboard, Balances & Movements
router.get('/summary', requirePermission('inventory:view'), async (req, res, next) => {
  try {
    const data = await inventoryService.getSummary(req.user);
    return sendSuccess(res, 200, 'Inventory summary retrieved.', data);
  } catch (err) { return next(err); }
});

router.get('/balances', requirePermission('inventory:view'), async (req, res, next) => {
  try {
    const balances = await inventoryService.getBalances(req.user, req.query);
    return sendSuccess(res, 200, 'Inventory balances retrieved.', { balances });
  } catch (err) { return next(err); }
});

router.get('/location/:locationId', requirePermission('inventory:view'), async (req, res, next) => {
  try {
    const balances = await inventoryService.getBalances(req.user, { ...req.query, branch_id: req.params.locationId });
    return sendSuccess(res, 200, 'Location inventory retrieved.', { balances });
  } catch (err) { return next(err); }
});

router.get('/movements', requirePermission('inventory:view'), async (req, res, next) => {
  try {
    const data = await inventoryService.listMovements(req.user, req.query);
    if (String(req.query.format || '').toLowerCase() === 'csv') {
      const header = ['Date', 'Reference', 'Product', 'SKU', 'Batch', 'Type', 'Location', 'In', 'Out', 'Unit', 'Reason', 'User'];
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const rows = data.movements.map((m) => [
        m.createdAt, `${m.referenceType}#${m.referenceId}`, m.productName, m.productCode,
        m.batchNumber || '', m.movementType, m.branchName, m.quantityIn, m.quantityOut,
        m.unit || '', m.reason || '', m.userName || '',
      ].map(esc).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="stock-ledger.csv"');
      return res.send([header.join(','), ...rows].join('\n'));
    }
    return sendSuccess(res, 200, 'Stock movements retrieved.', data);
  } catch (err) { return next(err); }
});

// Alerts
router.get('/low-stock', requirePermission('inventory:view'), async (req, res, next) => {
  try {
    const alerts = await inventoryService.getLowStockAlerts(req.user, req.query);
    return sendSuccess(res, 200, 'Low-stock alerts retrieved.', { alerts });
  } catch (err) { return next(err); }
});

router.get('/expiry-alerts', requirePermission('inventory:view'), async (req, res, next) => {
  try {
    const data = await inventoryService.getExpiryAlerts(req.user, req.query);
    return sendSuccess(res, 200, 'Expiry alerts retrieved.', data);
  } catch (err) { return next(err); }
});

// Opening Stock
router.get('/opening-stock', requirePermission('inventory:view'), async (req, res, next) => {
  try {
    const documents = await inventoryService.listOpeningStock(req.user);
    return sendSuccess(res, 200, 'Opening stock documents retrieved.', { documents });
  } catch (err) { return next(err); }
});

router.post('/opening-stock', requirePermission('inventory:adjust'), async (req, res, next) => {
  try {
    const document = await inventoryService.createOpeningStock(req.user, req.body, req.ip);
    return sendSuccess(res, 201, 'Opening stock document saved.', { document });
  } catch (err) { return next(err); }
});

router.post('/opening-stock/:id/post', requirePermission('inventory:adjust'), async (req, res, next) => {
  try {
    const document = await inventoryService.postOpeningStock(req.params.id, req.user, req.ip);
    return sendSuccess(res, 200, 'Opening stock posted.', { document });
  } catch (err) { return next(err); }
});

// Wastage
router.get('/wastage', requirePermission('inventory:view'), async (req, res, next) => {
  try {
    const records = await inventoryService.listAdjustments(req.user, { ...req.query, group: 'wastage' });
    return sendSuccess(res, 200, 'Wastage records retrieved.', { records });
  } catch (err) { return next(err); }
});

router.post('/wastage', requirePermission('inventory:manage'), async (req, res, next) => {
  try {
    const forced = ['WASTAGE', 'SPOILAGE', 'DAMAGED', 'EXPIRED'].includes(String(req.body.adjustment_type || '').toUpperCase())
      ? String(req.body.adjustment_type).toUpperCase()
      : 'WASTAGE';
    const record = await inventoryService.createAdjustment(req.user, req.body, forced, req.ip);
    return sendSuccess(res, 201, 'Wastage recorded.', { record });
  } catch (err) { return next(err); }
});

router.post('/wastage/:id/approve', requirePermission('inventory:adjust'), async (req, res, next) => {
  try {
    const record = await inventoryService.approveAdjustment(req.params.id, req.user, req.ip);
    return sendSuccess(res, 200, 'Wastage approved and posted.', { record });
  } catch (err) { return next(err); }
});

// Stock Counts
router.get('/stock-counts', requirePermission('inventory:view'), async (req, res, next) => {
  try {
    const records = await inventoryService.listAdjustments(req.user, { ...req.query, group: 'counts' });
    return sendSuccess(res, 200, 'Stock counts retrieved.', { records });
  } catch (err) { return next(err); }
});

router.post('/stock-counts', requirePermission('inventory:manage'), async (req, res, next) => {
  try {
    const record = await inventoryService.createAdjustment(req.user, req.body, 'STOCK_COUNT', req.ip);
    return sendSuccess(res, 201, 'Stock count saved.', { record });
  } catch (err) { return next(err); }
});

router.post('/stock-counts/:id/approve', requirePermission('inventory:adjust'), async (req, res, next) => {
  try {
    const record = await inventoryService.approveAdjustment(req.params.id, req.user, req.ip);
    return sendSuccess(res, 200, 'Stock count approved and posted.', { record });
  } catch (err) { return next(err); }
});

// General Adjustments
router.get('/adjustments', requirePermission('inventory:view'), async (req, res, next) => {
  try {
    const records = await inventoryService.listAdjustments(req.user, req.query);
    return sendSuccess(res, 200, 'Adjustments retrieved.', { records });
  } catch (err) { return next(err); }
});

router.post('/adjustments', requirePermission('inventory:adjust'), async (req, res, next) => {
  try {
    const record = await inventoryService.createAdjustment(req.user, req.body, null, req.ip);
    return sendSuccess(res, 201, 'Adjustment saved.', { record });
  } catch (err) { return next(err); }
});

router.post('/adjustments/:id/approve', requirePermission('inventory:adjust'), async (req, res, next) => {
  try {
    const record = await inventoryService.approveAdjustment(req.params.id, req.user, req.ip);
    return sendSuccess(res, 200, 'Adjustment approved and posted.', { record });
  } catch (err) { return next(err); }
});

module.exports = router;
