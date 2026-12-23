const express = require('express');
const { authenticate } = require('../../middleware/authMiddleware');
const { sendSuccess } = require('../../utils/response');
const analyticsService = require('./analytics.service');

const router = express.Router();
router.use(authenticate);

// GET /api/analytics/dashboard?period=today|week|month|last30|custom&from_date=&to_date=&branch_id=
router.get('/dashboard', async (req, res, next) => {
  try {
    const data = await analyticsService.getDashboardAnalytics(req.user, req.query);
    return sendSuccess(res, 200, 'Dashboard analytics retrieved.', data);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
