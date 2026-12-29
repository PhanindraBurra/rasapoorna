const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');

const env = require('./config/env');
const { testConnection } = require('./config/db');
const { sendSuccess, sendError } = require('./utils/response');
const { notFoundHandler, errorHandler } = require('./middleware/errorMiddleware');

const authRoutes = require('./modules/auth/auth.routes');
const usersRoutes = require('./modules/users/users.routes');
const metaRoutes = require('./modules/meta/meta.routes');
const customersRoutes = require('./modules/customers/customers.routes');
const posRoutes = require('./modules/pos/pos.routes');
const cateringRoutes = require('./modules/catering/catering.routes');
const accountingRoutes = require('./modules/accounting/accounting.routes');
const { itemsRouter, suppliersRouter, companyRouter, vehiclesRouter } = require('./modules/masters/masters.routes');
const inventoryRoutes = require('./modules/inventory/inventory.routes');
const purchasesRoutes = require('./modules/purchases/purchases.routes');
const { recipesRouter, productionRouter } = require('./modules/production/production.routes');
const barcodesRoutes = require('./modules/barcodes/barcodes.routes');
const { driversRouter, transfersRouter, reportsRouter } = require('./modules/transfers/transfers.routes');
const gstRoutes = require('./modules/gst/gst.routes');
const analyticsRoutes = require('./modules/analytics/analytics.routes');
const simpleRoutes = require('./modules/simple/simple.routes');

const app = express();

// Trust first proxy when deployed behind nginx / load balancer (for accurate req.ip & secure cookies)
if (env.isProduction) {
  app.set('trust proxy', 1);
}

// Security headers
app.use(helmet());

// Strict CORS configuration with credentials enabled for HttpOnly cookies
app.use(
  cors({
    origin(origin, callback) {
      // Allow same-origin / server-to-server / curl requests with no Origin header
      if (!origin) return callback(null, true);
      if (env.corsOrigins.includes(origin)) return callback(null, true);
      return callback(new Error('CORS origin not allowed'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

// Body & cookie parsing with safe size limits
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(cookieParser());

// Safe minimal request logger (NEVER logs bodies, cookies, headers, passwords, or PINs)
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    if (process.env.NODE_ENV !== 'test') {
      console.log(`[HTTP] ${req.method} ${req.path} -> ${res.statusCode} (${duration}ms)`);
    }
  });
  next();
});

// Health endpoint (verifies database connectivity)
app.get('/api/health', async (req, res) => {
  try {
    const dbStatus = await testConnection();
    return sendSuccess(res, 200, 'RasaPOS Cloud API is healthy.', {
      service: 'rasapos-cloud-backend',
      database: 'connected',
      timestamp: dbStatus.now,
    });
  } catch (err) {
    return sendError(res, 503, 'Database connectivity check failed.');
  }
});

// Module 1–4 API Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/meta', metaRoutes);
app.use('/api/customers', customersRoutes);
app.use('/api/pos', posRoutes);
app.use('/api/catering', cateringRoutes);
app.use('/api/accounting', accountingRoutes);
app.use('/api/items', itemsRouter);
app.use('/api/suppliers', suppliersRouter);
app.use('/api/company-profile', companyRouter);
app.use('/api/vehicles', vehiclesRouter);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/purchases', purchasesRoutes);
app.use('/api/recipes', recipesRouter);
app.use('/api/production', productionRouter);
app.use('/api/barcodes', barcodesRoutes);
app.use('/api/drivers', driversRouter);
app.use('/api/stock-transfers', transfersRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/gst', gstRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/simple', simpleRoutes);

// 404 & centralized error handler
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
