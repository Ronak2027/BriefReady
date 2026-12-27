import jwt from 'jsonwebtoken';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/index.js';
import { User } from '../models/index.js';
import { AppError } from '../utils/index.js';

export const COOKIE = 'br_token';
export const cookieOpts = {
  httpOnly: true,
  secure: env.isProd,
  sameSite: 'lax',
  maxAge: 7 * 24 * 3600 * 1000,
  path: '/',
};

export const signToken = (user) => jwt.sign({ id: user._id, role: user.role }, env.jwtSecret, { expiresIn: '7d' });

async function loadUser(req) {
  const token = req.cookies?.[COOKIE];
  if (!token) return null;
  try {
    const { id } = jwt.verify(token, env.jwtSecret);
    const user = await User.findById(id);
    return user && user.isActive ? user : null;
  } catch {
    return null;
  }
}

export async function optionalAuth(req, _res, next) {
  try {
    req.user = await loadUser(req);
    next();
  } catch (e) {
    next(e);
  }
}

export async function requireAuth(req, _res, next) {
  try {
    req.user = await loadUser(req);
    if (!req.user) throw new AppError(401, 'UNAUTHENTICATED', 'Please log in again.');
    next();
  } catch (e) {
    next(e);
  }
}

export const requireRole = (...roles) => (req, _res, next) =>
  roles.includes(req.user?.role) ? next() : next(new AppError(403, 'FORBIDDEN', 'You do not have access to this.'));

const limiter = (windowMs, max, message, extra = {}) =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', message)),
    ...extra,
  });

export const loginLimiter = limiter(15 * 60 * 1000, 10, 'Too many login attempts. Try again in 15 minutes.', { skipSuccessfulRequests: true });
export const registerLimiter = limiter(60 * 60 * 1000, 20, 'Too many accounts created from this network. Try again later.');
export const generalLimiter = limiter(15 * 60 * 1000, 600, 'Too many requests. Slow down a little.');

export function notFound(_req, _res, next) {
  next(new AppError(404, 'NOT_FOUND', 'Route not found.'));
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  if (err?.type === 'entity.parse.failed') err = new AppError(400, 'VALIDATION', 'Malformed JSON.');
  if (err?.name === 'CastError') err = new AppError(400, 'INVALID_ID', 'Invalid id.');
  if (err?.code === 11000) err = new AppError(409, 'DUPLICATE', 'That value already exists.');
  const status = err.status || 500;
  if (status >= 500 && !(err instanceof AppError)) console.error(err);
  res.status(status).json({
    error: {
      code: err.code || 'INTERNAL',
      message: status >= 500 && !(err instanceof AppError) ? 'Something went wrong. Please try again.' : err.message,
      ...(err.fields ? { fields: err.fields } : {}),
    },
  });
}

