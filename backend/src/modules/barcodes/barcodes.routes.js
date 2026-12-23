const express = require('express');
const barcodesService = require('./barcodes.service');
const { authenticate } = require('../../middleware/authMiddleware');
const { requirePermission } = require('../../middleware/rbacMiddleware');
const { sendSuccess } = require('../../utils/response');

const router = express.Router();
router.use(authenticate);

router.get('/dashboard', requirePermission('barcodes:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Barcode dashboard retrieved.', await barcodesService.getDashboard()); }
  catch (err) { return next(err); }
});

router.get('/batches', requirePermission('barcodes:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Batches retrieved.', { batches: await barcodesService.listBatchesForGeneration() }); }
  catch (err) { return next(err); }
});

router.get('/print-history', requirePermission('barcodes:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Print history retrieved.', { logs: await barcodesService.getPrintHistory(req.query.barcode_id) }); }
  catch (err) { return next(err); }
});

router.get('/lookup/:barcode', async (req, res, next) => {
  try {
    const result = await barcodesService.lookupBarcode(req.params.barcode, {
      branchId: req.query.branch_id || null,
      forPos: req.query.for_pos === 'true',
    });
    return sendSuccess(res, 200, 'Barcode resolved.', { product: result });
  } catch (err) { return next(err); }
});

router.get('/', requirePermission('barcodes:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Barcodes retrieved.', { barcodes: await barcodesService.listBarcodes(req.query) }); }
  catch (err) { return next(err); }
});

router.post('/generate', requirePermission('barcodes:print'), async (req, res, next) => {
  try {
    const data = await barcodesService.generateBarcode(req.body, req.user, req.ip);
    return sendSuccess(res, data.alreadyExists ? 200 : 201, data.alreadyExists ? 'Existing active barcode returned.' : 'Barcode generated.', data);
  } catch (err) { return next(err); }
});

router.post('/bulk-generate', requirePermission('barcodes:print'), async (req, res, next) => {
  try {
    const data = await barcodesService.bulkGenerate(req.body, req.user, req.ip);
    return sendSuccess(res, 200, 'Bulk barcode generation completed.', data);
  } catch (err) { return next(err); }
});

router.post('/print-request', requirePermission('barcodes:print'), async (req, res, next) => {
  try {
    const data = await barcodesService.recordPrintRequest(req.body, req.user, req.ip, false);
    return sendSuccess(res, 201, 'Print request logged.', data);
  } catch (err) { return next(err); }
});

router.get('/:id', requirePermission('barcodes:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Barcode retrieved.', { barcode: await barcodesService.getBarcodeById(req.params.id) }); }
  catch (err) { return next(err); }
});

router.get('/:id/label-data', requirePermission('barcodes:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Label data retrieved.', { label: await barcodesService.getBarcodeById(req.params.id) }); }
  catch (err) { return next(err); }
});

router.post('/:id/reprint', requirePermission('barcodes:print'), async (req, res, next) => {
  try {
    const data = await barcodesService.recordPrintRequest({ ...req.body, barcode_id: req.params.id }, req.user, req.ip, true);
    return sendSuccess(res, 201, 'Reprint request logged.', data);
  } catch (err) { return next(err); }
});

router.post('/:id/regenerate', requirePermission('barcodes:regenerate'), async (req, res, next) => {
  try {
    const barcode = await barcodesService.regenerateBarcode(req.params.id, req.body.reason, req.user, req.ip);
    return sendSuccess(res, 200, 'Barcode regenerated (previous marked SUPERSEDED).', { barcode });
  } catch (err) { return next(err); }
});

router.get('/:id/print-history', requirePermission('barcodes:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Barcode print history retrieved.', { logs: await barcodesService.getPrintHistory(req.params.id) }); }
  catch (err) { return next(err); }
});

module.exports = router;
