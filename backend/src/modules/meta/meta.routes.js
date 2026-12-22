const express = require('express');
const metaController = require('./meta.controller');
const { authenticate } = require('../../middleware/authMiddleware');
const { requirePermission, requireBranchAccess } = require('../../middleware/rbacMiddleware');

const router = express.Router();

// Public non-sensitive branch/counter selector list for POS PIN login
router.get('/public-login-options', metaController.getPublicLoginOptions);

// Authenticated reference routes
router.use(authenticate);

router.get('/roles', requirePermission('users:view'), metaController.getRoles);
router.get('/branches', metaController.getBranches);
router.get('/branches/:branchId/counters', requireBranchAccess((req) => req.params.branchId), (req, res, next) => {
  req.query.branch_id = req.params.branchId;
  return metaController.getCounters(req, res, next);
});
router.get('/counters', requireBranchAccess((req) => req.query.branch_id), metaController.getCounters);
router.get('/brands', metaController.getBrands);
router.get('/dashboard-summary', metaController.getDashboardSummary);

module.exports = router;
