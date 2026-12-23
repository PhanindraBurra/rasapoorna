const express = require('express');
const purchasesService = require('./purchases.service');
const { authenticate } = require('../../middleware/authMiddleware');
const { requirePermission } = require('../../middleware/rbacMiddleware');
const { sendSuccess } = require('../../utils/response');

const router = express.Router();
router.use(authenticate);

router.get('/reports/summary', requirePermission('purchases:view'), async (req, res, next) => {
  try {
    const summary = await purchasesService.getPurchaseSummary(req.query);
    return sendSuccess(res, 200, 'Purchase summary retrieved.', summary);
  } catch (err) { return next(err); }
});

router.get('/', requirePermission('purchases:view'), async (req, res, next) => {
  try {
    const purchases = await purchasesService.listPurchases(req.query);
    return sendSuccess(res, 200, 'Purchases retrieved.', { purchases });
  } catch (err) { return next(err); }
});

router.post('/', requirePermission('purchases:create'), async (req, res, next) => {
  try {
    const purchase = await purchasesService.createPurchase(req.body, req.user, req.ip);
    return sendSuccess(res, 201, 'Purchase draft created.', { purchase });
  } catch (err) { return next(err); }
});

router.get('/:id', requirePermission('purchases:view'), async (req, res, next) => {
  try {
    const purchase = await purchasesService.getPurchaseById(req.params.id);
    return sendSuccess(res, 200, 'Purchase retrieved.', { purchase });
  } catch (err) { return next(err); }
});

router.put('/:id', requirePermission('purchases:create'), async (req, res, next) => {
  try {
    const purchase = await purchasesService.updatePurchase(req.params.id, req.body, req.user, req.ip);
    return sendSuccess(res, 200, 'Purchase draft updated.', { purchase });
  } catch (err) { return next(err); }
});

router.post('/:id/approve', requirePermission('purchases:approve'), async (req, res, next) => {
  try {
    const purchase = await purchasesService.approvePurchase(req.params.id, req.user, req.ip);
    return sendSuccess(res, 200, 'Purchase approved.', { purchase });
  } catch (err) { return next(err); }
});

router.post('/:id/receive', requirePermission('purchases:approve'), async (req, res, next) => {
  try {
    const purchase = await purchasesService.receivePurchase(req.params.id, req.body || {}, req.user, req.ip);
    return sendSuccess(res, 200, 'Goods received and stock updated.', { purchase });
  } catch (err) { return next(err); }
});

router.post('/:id/post', requirePermission('purchases:approve'), async (req, res, next) => {
  try {
    const purchase = await purchasesService.postPurchase(req.params.id, req.user, req.ip);
    return sendSuccess(res, 200, 'Purchase posted to accounting.', { purchase });
  } catch (err) { return next(err); }
});

router.post('/:id/cancel', requirePermission('purchases:approve'), async (req, res, next) => {
  try {
    const purchase = await purchasesService.cancelPurchase(req.params.id, req.body.reason, req.user, req.ip);
    return sendSuccess(res, 200, 'Purchase cancelled.', { purchase });
  } catch (err) { return next(err); }
});

router.get('/:id/journal', requirePermission('purchases:view'), async (req, res, next) => {
  try {
    const journal = await purchasesService.getPurchaseJournal(req.params.id);
    return sendSuccess(res, 200, 'Purchase journal retrieved.', { journal });
  } catch (err) { return next(err); }
});

module.exports = router;
