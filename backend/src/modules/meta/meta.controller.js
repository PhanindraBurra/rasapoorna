const { sendSuccess } = require('../../utils/response');
const { parsePositiveInt } = require('../../utils/validators');
const metaService = require('./meta.service');

async function getPublicLoginOptions(req, res, next) {
  try {
    const data = await metaService.getPublicLoginOptions();
    return sendSuccess(res, 200, 'Login options retrieved.', data);
  } catch (err) {
    return next(err);
  }
}

async function getRoles(req, res, next) {
  try {
    const roles = await metaService.getRoles();
    return sendSuccess(res, 200, 'Roles retrieved.', { roles });
  } catch (err) {
    return next(err);
  }
}

async function getBranches(req, res, next) {
  try {
    const branches = await metaService.getBranchesForUser(req.user);
    return sendSuccess(res, 200, 'Branches retrieved.', { branches });
  } catch (err) {
    return next(err);
  }
}

async function getCounters(req, res, next) {
  try {
    const branchId = parsePositiveInt(req.query.branch_id);
    const counters = await metaService.getCountersForUser(req.user, branchId);
    return sendSuccess(res, 200, 'POS counters retrieved.', { counters });
  } catch (err) {
    return next(err);
  }
}

async function getBrands(req, res, next) {
  try {
    const brands = await metaService.getBrands();
    return sendSuccess(res, 200, 'Brands retrieved.', { brands });
  } catch (err) {
    return next(err);
  }
}

async function getDashboardSummary(req, res, next) {
  try {
    const summary = await metaService.getDashboardSummary(req.user);
    return sendSuccess(res, 200, 'Dashboard summary retrieved.', summary);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getPublicLoginOptions,
  getRoles,
  getBranches,
  getCounters,
  getBrands,
  getDashboardSummary,
};
