const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const env = require('../config/env');

async function hashPassword(plainPassword) {
  return bcrypt.hash(String(plainPassword), env.auth.bcryptPasswordRounds);
}

async function verifyPassword(plainPassword, passwordHash) {
  if (!plainPassword || !passwordHash) return false;
  return bcrypt.compare(String(plainPassword), passwordHash);
}

async function hashPin(plainPin) {
  return bcrypt.hash(String(plainPin), env.auth.bcryptPinRounds);
}

async function verifyPin(plainPin, pinHash) {
  if (!plainPin || !pinHash) return false;
  return bcrypt.compare(String(plainPin), pinHash);
}

function generateTokenId() {
  return crypto.randomUUID();
}

function hashTokenId(jti) {
  return crypto.createHash('sha256').update(String(jti)).digest('hex');
}

function signSessionToken({ userId, role, jti }) {
  return jwt.sign(
    {
      sub: String(userId),
      role,
      jti,
    },
    env.auth.jwtSecret,
    {
      expiresIn: env.auth.jwtExpiresIn,
      issuer: 'rasapos-cloud',
      audience: 'rasapos-cloud-client',
    }
  );
}

function verifySessionToken(token) {
  return jwt.verify(token, env.auth.jwtSecret, {
    issuer: 'rasapos-cloud',
    audience: 'rasapos-cloud-client',
  });
}

module.exports = {
  hashPassword,
  verifyPassword,
  hashPin,
  verifyPin,
  generateTokenId,
  hashTokenId,
  signSessionToken,
  verifySessionToken,
};
