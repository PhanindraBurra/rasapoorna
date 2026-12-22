const { sendError } = require('../utils/response');

/**
 * Requires the authenticated user to hold at least one of the allowed roles.
 */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return sendError(res, 401, 'Authentication required.');
    }
    if (!allowedRoles.includes(req.user.role)) {
      return sendError(res, 403, 'Access denied. You do not have permission to access this resource.');
    }
    return next();
  };
}

/**
 * Requires the authenticated user to hold all specified permissions.
 */
function requirePermission(...requiredPermissions) {
  return (req, res, next) => {
    if (!req.user) {
      return sendError(res, 401, 'Authentication required.');
    }
    const userPerms = new Set(req.user.permissions || []);
    const missing = requiredPermissions.filter((perm) => !userPerms.has(perm));
    if (missing.length > 0) {
      return sendError(res, 403, 'Access denied. Insufficient permissions for this action.');
    }
    return next();
  };
}

/**
 * Restricts branch-scoped requests to the user's assigned branch
 * unless the user holds the `branch:access_all` permission (e.g., SUPER_ADMIN).
 *
 * Looks up target branch ID via the supplied extractor function.
 */
function requireBranchAccess(getBranchId = (req) => req.params.branchId || req.body.branch_id || req.query.branch_id) {
  return (req, res, next) => {
    if (!req.user) {
      return sendError(res, 401, 'Authentication required.');
    }
    const userPerms = new Set(req.user.permissions || []);
    if (userPerms.has('branch:access_all')) {
      return next();
    }

    const rawTarget = getBranchId(req);
    if (rawTarget === undefined || rawTarget === null || rawTarget === '') {
      // No target branch requested: enforce user's own branch downstream
      return next();
    }

    const targetBranchId = Number.parseInt(rawTarget, 10);
    if (!Number.isInteger(targetBranchId) || targetBranchId !== req.user.branchId) {
      return sendError(res, 403, 'Access denied. You are restricted to your assigned branch.');
    }
    return next();
  };
}

/**
 * Restricts counter-scoped requests to the user's assigned POS counter
 * unless the user holds the `branch:access_all` permission (e.g., SUPER_ADMIN).
 */
function requireCounterAccess(
  getCounterId = (req) => req.params.counterId || req.body.pos_counter_id || req.query.pos_counter_id
) {
  return (req, res, next) => {
    if (!req.user) {
      return sendError(res, 401, 'Authentication required.');
    }
    const userPerms = new Set(req.user.permissions || []);
    if (userPerms.has('branch:access_all')) {
      return next();
    }

    const rawTarget = getCounterId(req);
    if (rawTarget === undefined || rawTarget === null || rawTarget === '') {
      return next();
    }

    const targetCounterId = Number.parseInt(rawTarget, 10);
    if (!Number.isInteger(targetCounterId) || targetCounterId !== req.user.posCounterId) {
      return sendError(res, 403, 'Access denied. You are restricted to your assigned POS counter.');
    }
    return next();
  };
}

module.exports = {
  requireRole,
  requirePermission,
  requireBranchAccess,
  requireCounterAccess,
};
