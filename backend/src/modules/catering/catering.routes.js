const express = require('express');
const cateringController = require('./catering.controller');
const { authenticate } = require('../../middleware/authMiddleware');
const { requirePermission } = require('../../middleware/rbacMiddleware');

const router = express.Router();
router.use(authenticate);

// Reports
router.get('/reports/dashboard', requirePermission('catering:view'), cateringController.getDashboard);
router.get('/reports/sales', requirePermission('catering:view'), cateringController.getSalesReport);
router.get('/reports/pending-payments', requirePermission('catering:view'), cateringController.getPendingPayments);
router.get('/reports/upcoming-orders', requirePermission('catering:view'), cateringController.getUpcomingOrders);

// Enquiries
router.post('/enquiries', requirePermission('catering:manage'), cateringController.createEnquiry);
router.get('/enquiries', requirePermission('catering:view'), cateringController.listEnquiries);
router.get('/enquiries/:id', requirePermission('catering:view'), cateringController.getEnquiryById);
router.put('/enquiries/:id', requirePermission('catering:manage'), cateringController.updateEnquiry);
router.patch('/enquiries/:id/status', requirePermission('catering:manage'), cateringController.updateEnquiryStatus);
router.post('/enquiries/:id/follow-ups', requirePermission('catering:manage'), cateringController.addFollowUp);

// Quotations
router.post('/quotations', requirePermission('catering:manage'), cateringController.createQuotation);
router.get('/quotations', requirePermission('catering:view'), cateringController.listQuotations);
router.get('/quotations/:id', requirePermission('catering:view'), cateringController.getQuotationById);
router.put('/quotations/:id', requirePermission('catering:manage'), cateringController.updateQuotation);
router.post('/quotations/:id/send', requirePermission('catering:manage'), cateringController.sendQuotation);
router.patch('/quotations/:id/approval', requirePermission('catering:manage'), cateringController.approveQuotation);

// Bookings
router.post('/bookings', requirePermission('catering:manage'), cateringController.createBooking);
router.get('/bookings', requirePermission('catering:view'), cateringController.listBookings);
router.get('/bookings/:id', requirePermission('catering:view'), cateringController.getBookingById);
router.patch('/bookings/:id/status', requirePermission('catering:manage'), cateringController.updateBookingStatus);

// Payments
router.post('/bookings/:id/payments', requirePermission('catering:payments'), cateringController.recordPayment);
router.get('/bookings/:id/payments', requirePermission('catering:view'), cateringController.getPayments);
router.get('/bookings/:id/payments/:paymentId/receipt', requirePermission('catering:view'), cateringController.getAdvanceReceipt);

// Preparation & Delivery
router.get('/bookings/:id/preparation', requirePermission('catering:view'), cateringController.getPreparation);
router.patch('/bookings/:id/preparation', requirePermission('catering:prepare'), cateringController.updatePreparation);
router.post('/bookings/:id/dispatch', requirePermission('catering:dispatch'), cateringController.dispatchBooking);
router.patch('/bookings/:id/delivery', requirePermission('catering:dispatch'), cateringController.updateDelivery);

// Final Invoice
router.post('/bookings/:id/invoice', requirePermission('catering:invoice'), cateringController.generateFinalInvoice);

module.exports = router;
