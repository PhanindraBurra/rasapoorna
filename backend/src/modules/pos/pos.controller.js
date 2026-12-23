const { sendSuccess } = require('../../utils/response');
const { parsePositiveInt } = require('../../utils/validators');
const posService = require('./pos.service');

async function getDashboard(req, res, next) {
  try {
    const data = await posService.getDashboard(req.user, req.query.branch_id, req.query.pos_counter_id);
    return sendSuccess(res, 200, 'POS dashboard loaded.', data);
  } catch (err) {
    return next(err);
  }
}

async function getCategories(req, res, next) {
  try {
    const categories = await posService.getCategories();
    return sendSuccess(res, 200, 'Categories retrieved.', { categories });
  } catch (err) {
    return next(err);
  }
}

async function getPaymentMethods(req, res, next) {
  try {
    const paymentMethods = await posService.getPaymentMethods();
    return sendSuccess(res, 200, 'Payment methods retrieved.', { paymentMethods });
  } catch (err) {
    return next(err);
  }
}

async function listProducts(req, res, next) {
  try {
    const branchId = parsePositiveInt(req.query.branch_id) || req.user.branchId;
    const products = await posService.listProducts({
      branchId,
      search: req.query.search || req.query.q,
      categoryId: req.query.category_id,
      brandId: req.query.brand_id,
      user: req.user,
    });
    return sendSuccess(res, 200, 'Products retrieved.', { products });
  } catch (err) {
    return next(err);
  }
}

async function getProductByBarcode(req, res, next) {
  try {
    const branchId = parsePositiveInt(req.query.branch_id) || req.user.branchId;
    const product = await posService.getProductByBarcode(req.params.barcode, branchId);
    return sendSuccess(res, 200, 'Product found.', { product });
  } catch (err) {
    return next(err);
  }
}

async function openSession(req, res, next) {
  try {
    const session = await posService.openSession(req.user, req.body, req.ip);
    return sendSuccess(res, 201, 'POS session opened.', { session });
  } catch (err) {
    return next(err);
  }
}

async function getCurrentSession(req, res, next) {
  try {
    const session = await posService.getCurrentSession(req.user, req.query.pos_counter_id);
    return sendSuccess(res, 200, session ? 'Active session found.' : 'No open session.', { session });
  } catch (err) {
    return next(err);
  }
}

async function closeSession(req, res, next) {
  try {
    const session = await posService.closeSession(req.params.id, req.body, req.user, req.ip);
    return sendSuccess(res, 200, 'POS session closed successfully.', { session });
  } catch (err) {
    return next(err);
  }
}

async function reopenSession(req, res, next) {
  try {
    const session = await posService.reopenSession(req.params.id, req.body?.reason, req.user, req.ip);
    return sendSuccess(res, 200, 'POS session reopened.', { session });
  } catch (err) {
    return next(err);
  }
}

async function listSessions(req, res, next) {
  try {
    const sessions = await posService.listSessions(req.user, req.query);
    return sendSuccess(res, 200, 'POS sessions retrieved.', { sessions });
  } catch (err) {
    return next(err);
  }
}

async function reviewSession(req, res, next) {
  try {
    const session = await posService.reviewSession(req.params.id, req.user, req.ip);
    return sendSuccess(res, 200, 'POS session marked as reviewed.', { session });
  } catch (err) {
    return next(err);
  }
}

async function createBill(req, res, next) {
  try {
    const result = await posService.createBill(req.user, req.body, req.ip);
    const status = result.duplicate ? 200 : 201;
    const message = result.duplicate ? 'Bill already processed (idempotent).' : 'Bill generated successfully.';
    return sendSuccess(res, status, message, result);
  } catch (err) {
    return next(err);
  }
}

async function listBills(req, res, next) {
  try {
    const bills = await posService.listBills(req.user, req.query);
    return sendSuccess(res, 200, 'Bills retrieved.', { bills });
  } catch (err) {
    return next(err);
  }
}

async function getBillById(req, res, next) {
  try {
    const invoice = await posService.getBillById(req.params.id, req.user);
    return sendSuccess(res, 200, 'Bill retrieved.', { invoice });
  } catch (err) {
    return next(err);
  }
}

async function getBillByNumber(req, res, next) {
  try {
    const invoice = await posService.getBillByNumber(req.params.invoiceNumber, req.user);
    return sendSuccess(res, 200, 'Bill retrieved.', { invoice });
  } catch (err) {
    return next(err);
  }
}

async function reprintBill(req, res, next) {
  try {
    const invoice = await posService.reprintBill(req.params.id, req.user, req.body?.reason);
    return sendSuccess(res, 200, 'Reprint logged.', { invoice });
  } catch (err) {
    return next(err);
  }
}

async function cancelBill(req, res, next) {
  try {
    const invoice = await posService.cancelBill(req.params.id, req.body.reason, req.user, req.ip);
    return sendSuccess(res, 200, 'Bill cancelled successfully.', { invoice });
  } catch (err) {
    return next(err);
  }
}

async function createHeldBill(req, res, next) {
  try {
    const heldBill = await posService.createHeldBill(req.user, req.body);
    return sendSuccess(res, 201, 'Bill placed on hold.', { heldBill });
  } catch (err) {
    return next(err);
  }
}

async function listHeldBills(req, res, next) {
  try {
    const heldBills = await posService.listHeldBills(req.user);
    return sendSuccess(res, 200, 'Held bills retrieved.', { heldBills });
  } catch (err) {
    return next(err);
  }
}

async function getHeldBillById(req, res, next) {
  try {
    const heldBill = await posService.getHeldBillById(req.params.id, req.user);
    return sendSuccess(res, 200, 'Held bill retrieved.', { heldBill });
  } catch (err) {
    return next(err);
  }
}

async function deleteHeldBill(req, res, next) {
  try {
    await posService.deleteHeldBill(req.params.id, req.user);
    return sendSuccess(res, 200, 'Held bill cancelled.');
  } catch (err) {
    return next(err);
  }
}

async function createReturn(req, res, next) {
  try {
    const salesReturn = await posService.createReturn(req.user, req.body, req.ip);
    return sendSuccess(res, 201, 'Sales return processed successfully.', { salesReturn });
  } catch (err) {
    return next(err);
  }
}

async function listReturns(req, res, next) {
  try {
    const returns = await posService.listReturns(req.user);
    return sendSuccess(res, 200, 'Sales returns retrieved.', { returns });
  } catch (err) {
    return next(err);
  }
}

async function getReturnById(req, res, next) {
  try {
    const salesReturn = await posService.getReturnById(req.params.id, req.user);
    return sendSuccess(res, 200, 'Sales return retrieved.', { salesReturn });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getDashboard,
  getCategories,
  getPaymentMethods,
  listProducts,
  getProductByBarcode,
  openSession,
  getCurrentSession,
  closeSession,
  reopenSession,
  listSessions,
  reviewSession,
  createBill,
  listBills,
  getBillById,
  getBillByNumber,
  reprintBill,
  cancelBill,
  createHeldBill,
  listHeldBills,
  getHeldBillById,
  deleteHeldBill,
  createReturn,
  listReturns,
  getReturnById,
};
