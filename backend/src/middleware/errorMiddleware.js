const { sendError } = require('../utils/response');
const env = require('../config/env');

function notFoundHandler(req, res) {
  return sendError(res, 404, `Route not found: ${req.method} ${req.originalUrl}`);
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  // Handle invalid JSON body syntax errors cleanly
  if (err && err.type === 'entity.parse.failed') {
    return sendError(res, 400, 'Invalid JSON request payload.');
  }

  // Handle known operational errors
  if (err && err.isOperational) {
    return sendError(res, err.statusCode || 400, err.message, err.errors);
  }

  // Handle PostgreSQL unique violation
  if (err && err.code === '23505') {
    const detail = String(err.detail || '').toLowerCase();
    if (detail.includes('username')) {
      return sendError(res, 409, 'A user with this username already exists.');
    }
    if (detail.includes('email')) {
      return sendError(res, 409, 'A user with this email already exists.');
    }
    return sendError(res, 409, 'A record with this unique value already exists.');
  }

  // Handle PostgreSQL foreign key violation
  if (err && err.code === '23503') {
    return sendError(res, 400, 'Referenced role, branch, or POS counter does not exist.');
  }

  // Handle CORS rejection
  if (err && err.message === 'CORS origin not allowed') {
    return sendError(res, 403, 'Request origin is not allowed by CORS policy.');
  }

  // Log unexpected server error safely (never log request body/credentials)
  console.error(`[ERROR] ${req.method} ${req.originalUrl} ->`, err && err.message ? err.message : err);
  if (!env.isProduction && err && err.stack) {
    console.error(err.stack);
  }

  return sendError(res, 500, 'An unexpected server error occurred.');
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
