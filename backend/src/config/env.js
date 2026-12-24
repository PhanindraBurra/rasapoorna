const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function toInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function toBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value).toLowerCase() === 'true';
}

function parseDurationToMs(durationStr, fallbackMs = 8 * 60 * 60 * 1000) {
  if (!durationStr) return fallbackMs;
  const match = String(durationStr).trim().match(/^(\d+)([smhd])$/i);
  if (!match) return fallbackMs;
  const amount = Number.parseInt(match[1], 10);
  const unit = match[2].toLowerCase();
  const multipliers = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return amount * (multipliers[unit] || 1000);
}

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';

const jwtSecret = process.env.JWT_SECRET || '';
if (isProduction && jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be set to a string of at least 32 characters in production.');
}

const env = {
  nodeEnv,
  isProduction,
  port: toInt(process.env.PORT, 5000),
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: toInt(process.env.DB_PORT, 5432),
    database: process.env.DB_NAME || 'rasapos_cloud',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || '',
    ssl: toBool(process.env.DB_SSL, false) ? { rejectUnauthorized: false } : false,
    max: toInt(process.env.DB_POOL_MAX, 10),
    connectionTimeoutMillis: toInt(process.env.DB_CONNECTION_TIMEOUT_MS, 20000),
  },
  auth: {
    jwtSecret: jwtSecret || 'dev-only-insecure-secret-change-in-env-file',
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',
    jwtExpiresInMs: parseDurationToMs(process.env.JWT_EXPIRES_IN || '8h'),
    cookieName: process.env.COOKIE_NAME || 'rasapos_session',
    cookieSecure: toBool(process.env.COOKIE_SECURE, isProduction),
    cookieSameSite: process.env.COOKIE_SAME_SITE || 'lax',
    bcryptPasswordRounds: toInt(process.env.BCRYPT_PASSWORD_ROUNDS, 12),
    bcryptPinRounds: toInt(process.env.BCRYPT_PIN_ROUNDS, 10),
    maxFailedAttempts: toInt(process.env.MAX_FAILED_LOGIN_ATTEMPTS, 5),
    lockoutMinutes: toInt(process.env.LOGIN_LOCKOUT_MINUTES, 15),
    rateLimitWindowMs: toInt(process.env.LOGIN_RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    rateLimitMax: toInt(process.env.LOGIN_RATE_LIMIT_MAX, 20),
  },
};

module.exports = env;
