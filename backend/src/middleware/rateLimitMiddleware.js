const rateLimit = require('express-rate-limit');
const env = require('../config/env');

const loginRateLimiter = rateLimit({
  windowMs: env.auth.rateLimitWindowMs,
  max: env.auth.rateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many login attempts. Please wait a few minutes and try again.',
  },
  skip: () => process.env.DISABLE_RATE_LIMIT_FOR_TEST === 'true',
});

module.exports = {
  loginRateLimiter,
};
