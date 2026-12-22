const express = require('express');
const usersController = require('./users.controller');
const { authenticate } = require('../../middleware/authMiddleware');
const { requirePermission } = require('../../middleware/rbacMiddleware');
const { validate } = require('../../middleware/validateMiddleware');
const {
  validateCreateUser,
  validateUpdateUser,
  validateStatusUpdate,
  validateResetPin,
  validateResetPassword,
} = require('../../utils/validators');

const router = express.Router();

// All user management endpoints require authentication
router.use(authenticate);

router.get('/', requirePermission('users:view'), usersController.listUsers);
router.get('/:id', requirePermission('users:view'), usersController.getUserById);
router.get('/:id/activity', requirePermission('users:view'), usersController.getUserActivity);

router.post('/', requirePermission('users:create'), validate(validateCreateUser), usersController.createUser);
router.put('/:id', requirePermission('users:update'), validate(validateUpdateUser), usersController.updateUser);
router.patch(
  '/:id/status',
  requirePermission('users:manage_status'),
  validate(validateStatusUpdate),
  usersController.updateUserStatus
);
router.patch(
  '/:id/reset-pin',
  requirePermission('users:reset_pin'),
  validate(validateResetPin),
  usersController.resetPin
);
router.patch(
  '/:id/reset-password',
  requirePermission('users:reset_password'),
  validate(validateResetPassword),
  usersController.resetPassword
);

module.exports = router;
