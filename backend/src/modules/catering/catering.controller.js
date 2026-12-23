const { sendSuccess } = require('../../utils/response');
const cateringService = require('./catering.service');

// Enquiries
async function createEnquiry(req, res, next) {
  try {
    const enquiry = await cateringService.createEnquiry(req.body, req.user);
    return sendSuccess(res, 201, 'Catering enquiry created.', { enquiry });
  } catch (err) { return next(err); }
}
async function listEnquiries(req, res, next) {
  try {
    const enquiries = await cateringService.listEnquiries(req.query);
    return sendSuccess(res, 200, 'Enquiries retrieved.', { enquiries });
  } catch (err) { return next(err); }
}
async function getEnquiryById(req, res, next) {
  try {
    const enquiry = await cateringService.getEnquiryById(req.params.id);
    return sendSuccess(res, 200, 'Enquiry retrieved.', { enquiry });
  } catch (err) { return next(err); }
}
async function updateEnquiry(req, res, next) {
  try {
    const enquiry = await cateringService.updateEnquiry(req.params.id, req.body);
    return sendSuccess(res, 200, 'Enquiry updated.', { enquiry });
  } catch (err) { return next(err); }
}
async function updateEnquiryStatus(req, res, next) {
  try {
    const enquiry = await cateringService.updateEnquiryStatus(req.params.id, req.body.status, req.body.notes, req.user);
    return sendSuccess(res, 200, 'Enquiry status updated.', { enquiry });
  } catch (err) { return next(err); }
}
async function addFollowUp(req, res, next) {
  try {
    const followUp = await cateringService.addFollowUp(req.params.id, req.body, req.user);
    return sendSuccess(res, 201, 'Follow-up recorded.', { followUp });
  } catch (err) { return next(err); }
}

// Quotations
async function createQuotation(req, res, next) {
  try {
    const quotation = await cateringService.createQuotation(req.body, req.user);
    return sendSuccess(res, 201, 'Quotation created.', { quotation });
  } catch (err) { return next(err); }
}
async function listQuotations(req, res, next) {
  try {
    const quotations = await cateringService.listQuotations(req.query);
    return sendSuccess(res, 200, 'Quotations retrieved.', { quotations });
  } catch (err) { return next(err); }
}
async function getQuotationById(req, res, next) {
  try {
    const quotation = await cateringService.getQuotationById(req.params.id);
    return sendSuccess(res, 200, 'Quotation retrieved.', { quotation });
  } catch (err) { return next(err); }
}
async function updateQuotation(req, res, next) {
  try {
    const quotation = await cateringService.updateQuotation(req.params.id, req.body, req.user);
    return sendSuccess(res, 200, 'Quotation revised.', { quotation });
  } catch (err) { return next(err); }
}
async function sendQuotation(req, res, next) {
  try {
    const quotation = await cateringService.sendQuotation(req.params.id, req.user);
    return sendSuccess(res, 200, 'Quotation marked as sent.', { quotation });
  } catch (err) { return next(err); }
}
async function approveQuotation(req, res, next) {
  try {
    const quotation = await cateringService.approveQuotation(req.params.id, req.body, req.user);
    return sendSuccess(res, 200, 'Quotation approval recorded.', { quotation });
  } catch (err) { return next(err); }
}

// Bookings
async function createBooking(req, res, next) {
  try {
    const booking = await cateringService.createBooking(req.body, req.user);
    return sendSuccess(res, 201, 'Catering booking created.', { booking });
  } catch (err) { return next(err); }
}
async function listBookings(req, res, next) {
  try {
    const bookings = await cateringService.listBookings(req.query);
    return sendSuccess(res, 200, 'Bookings retrieved.', { bookings });
  } catch (err) { return next(err); }
}
async function getBookingById(req, res, next) {
  try {
    const booking = await cateringService.getBookingById(req.params.id);
    return sendSuccess(res, 200, 'Booking retrieved.', { booking });
  } catch (err) { return next(err); }
}
async function updateBookingStatus(req, res, next) {
  try {
    const booking = await cateringService.updateBookingStatus(req.params.id, req.body, req.user);
    return sendSuccess(res, 200, 'Booking status updated.', { booking });
  } catch (err) { return next(err); }
}

// Payments
async function recordPayment(req, res, next) {
  try {
    const booking = await cateringService.recordBookingPayment(req.params.id, req.body, req.user);
    return sendSuccess(res, 201, 'Payment recorded successfully.', { booking });
  } catch (err) { return next(err); }
}
async function getPayments(req, res, next) {
  try {
    const booking = await cateringService.getBookingById(req.params.id);
    return sendSuccess(res, 200, 'Payments retrieved.', { payments: booking.payments });
  } catch (err) { return next(err); }
}
async function getAdvanceReceipt(req, res, next) {
  try {
    const receipt = await cateringService.getAdvanceReceipt(req.params.id, req.params.paymentId);
    return sendSuccess(res, 200, 'Advance receipt retrieved.', { receipt });
  } catch (err) { return next(err); }
}

// Preparation & Delivery
async function getPreparation(req, res, next) {
  try {
    const booking = await cateringService.getBookingById(req.params.id);
    return sendSuccess(res, 200, 'Preparation details retrieved.', { items: booking.items, status: booking.status });
  } catch (err) { return next(err); }
}
async function updatePreparation(req, res, next) {
  try {
    const booking = await cateringService.updatePreparation(req.params.id, req.body, req.user);
    return sendSuccess(res, 200, 'Preparation progress updated.', { booking });
  } catch (err) { return next(err); }
}
async function dispatchBooking(req, res, next) {
  try {
    const booking = await cateringService.dispatchBooking(req.params.id, req.body, req.user);
    return sendSuccess(res, 200, 'Booking dispatched.', { booking });
  } catch (err) { return next(err); }
}
async function updateDelivery(req, res, next) {
  try {
    const booking = await cateringService.updateDelivery(req.params.id, req.body, req.user);
    return sendSuccess(res, 200, 'Delivery status updated.', { booking });
  } catch (err) { return next(err); }
}

// Final Invoice
async function generateFinalInvoice(req, res, next) {
  try {
    const result = await cateringService.generateFinalInvoice(req.params.id, req.user);
    return sendSuccess(res, 201, 'Final catering invoice generated.', result);
  } catch (err) { return next(err); }
}

// Reports
async function getDashboard(req, res, next) {
  try {
    const report = await cateringService.getDashboardReport(req.query);
    return sendSuccess(res, 200, 'Catering dashboard loaded.', report);
  } catch (err) { return next(err); }
}
async function getUpcomingOrders(req, res, next) {
  try {
    const bookings = await cateringService.listBookings({ from_date: new Date().toISOString().slice(0, 10) });
    return sendSuccess(res, 200, 'Upcoming orders retrieved.', { orders: bookings.filter((b) => !['CANCELLED', 'COMPLETED'].includes(b.status)) });
  } catch (err) { return next(err); }
}
async function getPendingPayments(req, res, next) {
  try {
    const bookings = await cateringService.listBookings();
    return sendSuccess(res, 200, 'Pending payments retrieved.', {
      pendingBookings: bookings.filter((b) => b.status !== 'CANCELLED' && b.balanceAmount > 0),
    });
  } catch (err) { return next(err); }
}
async function getSalesReport(req, res, next) {
  try {
    const bookings = await cateringService.listBookings(req.query);
    const active = bookings.filter((b) => b.status !== 'CANCELLED');
    const totals = active.reduce(
      (acc, b) => ({
        totalOrders: acc.totalOrders + 1,
        totalSales: acc.totalSales + b.totalAmount,
        totalPaid: acc.totalPaid + b.paidAmount,
        totalBalance: acc.totalBalance + b.balanceAmount,
      }),
      { totalOrders: 0, totalSales: 0, totalPaid: 0, totalBalance: 0 }
    );
    return sendSuccess(res, 200, 'Catering sales report loaded.', { totals, bookings: active });
  } catch (err) { return next(err); }
}

module.exports = {
  createEnquiry, listEnquiries, getEnquiryById, updateEnquiry, updateEnquiryStatus, addFollowUp,
  createQuotation, listQuotations, getQuotationById, updateQuotation, sendQuotation, approveQuotation,
  createBooking, listBookings, getBookingById, updateBookingStatus,
  recordPayment, getPayments, getAdvanceReceipt,
  getPreparation, updatePreparation, dispatchBooking, updateDelivery,
  generateFinalInvoice,
  getDashboard, getUpcomingOrders, getPendingPayments, getSalesReport,
};
