const express = require('express');
const posController = require('./pos.controller');
const { authenticate } = require('../../middleware/authMiddleware');
const { requirePermission } = require('../../middleware/rbacMiddleware');

const router = express.Router();
router.use(authenticate);

// Dashboard & Reference
router.get('/dashboard', posController.getDashboard);
router.get('/categories', posController.getCategories);
router.get('/payment-methods', posController.getPaymentMethods);

// Products for POS
router.get('/products', posController.listProducts);
router.get('/products/search', posController.listProducts);
router.get('/products/barcode/:barcode', posController.getProductByBarcode);

// POS Sessions (Day Opening / Day Closing)
router.post('/sessions/open', requirePermission('pos:session_open'), posController.openSession);
router.get('/sessions/current', posController.getCurrentSession);
router.post('/sessions/:id/close', requirePermission('pos:session_close'), posController.closeSession);
router.post('/sessions/:id/reopen', requirePermission('pos:session_reopen'), posController.reopenSession);
router.patch('/sessions/:id/review', requirePermission('pos:session_review'), posController.reviewSession);
router.get('/sessions', posController.listSessions);

// Billing
router.post('/bills', requirePermission('pos:billing'), posController.createBill);
router.get('/bills', posController.listBills);
router.get('/bills/number/:invoiceNumber', posController.getBillByNumber);
router.get('/bills/:id', posController.getBillById);
router.post('/bills/:id/reprint', requirePermission('pos:bill_reprint'), posController.reprintBill);
router.patch('/bills/:id/cancel', requirePermission('pos:bill_cancel'), posController.cancelBill);

// Held Bills
router.post('/held-bills', requirePermission('pos:billing'), posController.createHeldBill);
router.get('/held-bills', posController.listHeldBills);
router.get('/held-bills/:id', posController.getHeldBillById);
router.delete('/held-bills/:id', requirePermission('pos:billing'), posController.deleteHeldBill);

// Returns
router.post('/returns', requirePermission('pos:return_process'), posController.createReturn);
router.get('/returns', posController.listReturns);
router.get('/returns/:id', posController.getReturnById);

module.exports = router;
