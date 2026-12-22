const express = require('express');
const authController = require('./auth.controller');
const { authenticate } = require('../../middleware/authMiddleware');
const { loginRateLimiter } = require('../../middleware/rateLimitMiddleware');
const { validate } = require('../../middleware/validateMiddleware');
const { validateAdminLogin, validatePosLogin } = require('../../utils/validators');

const router = express.Router();

router.post('/admin-login', loginRateLimiter, validate(validateAdminLogin), authController.adminLogin);
router.post('/pos-login', loginRateLimiter, validate(validatePosLogin), authController.posLogin);
router.post('/logout', authenticate, authController.logout);
router.get('/me', authenticate, authController.me);

module.exports = router;
