const env = require('../../config/env');
const { sendSuccess } = require('../../utils/response');
const authService = require('./auth.service');

function setSessionCookie(res, token) {
  res.cookie(env.auth.cookieName, token, {
    httpOnly: true,
    secure: env.auth.cookieSecure,
    sameSite: env.auth.cookieSameSite,
    maxAge: env.auth.jwtExpiresInMs,
    path: '/',
  });
}

function clearSessionCookie(res) {
  res.clearCookie(env.auth.cookieName, {
    httpOnly: true,
    secure: env.auth.cookieSecure,
    sameSite: env.auth.cookieSameSite,
    path: '/',
  });
}

async function adminLogin(req, res, next) {
  try {
    const result = await authService.adminLogin({
      identifier: req.body.identifier || req.body.username || req.body.email,
      password: req.body.password,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    setSessionCookie(res, result.token);

    // Token is intentionally NOT returned in JSON body (HttpOnly cookie only)
    return sendSuccess(res, 200, 'Login successful.', {
      user: result.user,
      expiresAt: result.expiresAt,
    });
  } catch (err) {
    return next(err);
  }
}

async function posLogin(req, res, next) {
  try {
    const result = await authService.posLogin({
      username: req.body.username,
      branchId: req.body.branch_id,
      posCounterId: req.body.pos_counter_id,
      pin: req.body.pin,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    setSessionCookie(res, result.token);

    return sendSuccess(res, 200, 'POS login successful.', {
      user: result.user,
      expiresAt: result.expiresAt,
    });
  } catch (err) {
    return next(err);
  }
}

async function logout(req, res, next) {
  try {
    await authService.logout({
      sessionId: req.session ? req.session.id : null,
      userId: req.user ? req.user.id : null,
      ipAddress: req.ip,
    });

    clearSessionCookie(res);
    return sendSuccess(res, 200, 'Logged out successfully.');
  } catch (err) {
    return next(err);
  }
}

async function me(req, res) {
  return sendSuccess(res, 200, 'Authenticated user retrieved.', {
    user: req.user,
    expiresAt: req.session ? req.session.expiresAt : null,
  });
}

module.exports = {
  adminLogin,
  posLogin,
  logout,
  me,
};
