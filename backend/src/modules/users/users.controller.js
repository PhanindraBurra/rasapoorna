const { sendSuccess } = require('../../utils/response');
const usersService = require('./users.service');

async function listUsers(req, res, next) {
  try {
    const data = await usersService.listUsers({
      search: req.query.search,
      roleId: req.query.role_id,
      role: req.query.role,
      branchId: req.query.branch_id,
      isActive: req.query.is_active,
      page: req.query.page,
      limit: req.query.limit,
    });
    return sendSuccess(res, 200, 'Users retrieved successfully.', data);
  } catch (err) {
    return next(err);
  }
}

async function getUserById(req, res, next) {
  try {
    const data = await usersService.getUserById(req.params.id);
    return sendSuccess(res, 200, 'User retrieved successfully.', data);
  } catch (err) {
    return next(err);
  }
}

async function createUser(req, res, next) {
  try {
    const user = await usersService.createUser(req.body, {
      id: req.user.id,
      username: req.user.username,
      ipAddress: req.ip,
    });
    return sendSuccess(res, 201, 'User created successfully.', { user });
  } catch (err) {
    return next(err);
  }
}

async function updateUser(req, res, next) {
  try {
    const user = await usersService.updateUser(req.params.id, req.body, {
      id: req.user.id,
      username: req.user.username,
      ipAddress: req.ip,
    });
    return sendSuccess(res, 200, 'User updated successfully.', { user });
  } catch (err) {
    return next(err);
  }
}

async function updateUserStatus(req, res, next) {
  try {
    const user = await usersService.updateUserStatus(req.params.id, req.body.is_active, {
      id: req.user.id,
      username: req.user.username,
      ipAddress: req.ip,
    });
    const message = req.body.is_active ? 'User activated successfully.' : 'User deactivated successfully.';
    return sendSuccess(res, 200, message, { user });
  } catch (err) {
    return next(err);
  }
}

async function resetPin(req, res, next) {
  try {
    await usersService.resetUserPin(req.params.id, req.body.pin, {
      id: req.user.id,
      username: req.user.username,
      ipAddress: req.ip,
    });
    return sendSuccess(res, 200, 'POS PIN reset successfully. The user must log in again.');
  } catch (err) {
    return next(err);
  }
}

async function resetPassword(req, res, next) {
  try {
    await usersService.resetUserPassword(req.params.id, req.body.password, {
      id: req.user.id,
      username: req.user.username,
      ipAddress: req.ip,
    });
    return sendSuccess(res, 200, 'Password reset successfully. The user must log in again.');
  } catch (err) {
    return next(err);
  }
}

async function getUserActivity(req, res, next) {
  try {
    const data = await usersService.getUserActivity(req.params.id, {
      page: req.query.page,
      limit: req.query.limit,
    });
    return sendSuccess(res, 200, 'User activity retrieved successfully.', data);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listUsers,
  getUserById,
  createUser,
  updateUser,
  updateUserStatus,
  resetPin,
  resetPassword,
  getUserActivity,
};
