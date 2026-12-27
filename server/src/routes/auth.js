import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { User, Brief, AnalysisLog } from '../models/index.js';
import { AppError, parse, wrap } from '../utils/index.js';
import { COOKIE, cookieOpts, signToken, requireAuth, loginLimiter, registerLimiter } from '../middleware/index.js';

const r = Router();

const password = z
  .string()
  .min(8, 'Use at least 8 characters.')
  .max(72, 'Use at most 72 characters.')
  .regex(/[A-Za-z]/, 'Include a letter.')
  .regex(/\d/, 'Include a number.');

const publicUser = (u) => ({
  id: u._id,
  name: u.name,
  email: u.email,
  role: u.role,
  isDemo: !!u.isDemo,
  isActive: u.isActive,
  createdAt: u.createdAt,
  lastLoginAt: u.lastLoginAt,
});

const blockDemo = (req, _res, next) => {
  if (req.user?.isDemo) return next(new AppError(403, 'DEMO_READ_ONLY', 'Read-only in the demo account'));
  next();
};

r.post(
  '/register',
  registerLimiter,
  wrap(async (req, res) => {
    const d = parse(
      z.object({ name: z.string().trim().min(2, 'Enter your name.').max(60), email: z.string().trim().toLowerCase().email('Enter a valid email.'), password }),
      req.body,
    );
    if (await User.exists({ email: d.email })) throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists.', { email: 'This email is already registered.' });
    const user = await User.create({ name: d.name, email: d.email, passwordHash: await bcrypt.hash(d.password, 12), lastLoginAt: new Date() });
    res.cookie(COOKIE, signToken(user), cookieOpts).status(201).json({ user: publicUser(user) });
  }),
);

r.post(
  '/login',
  loginLimiter,
  wrap(async (req, res) => {
    const d = parse(z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(72) }), req.body);
    const user = await User.findOne({ email: d.email }).select('+passwordHash');
    const ok = user && (await bcrypt.compare(d.password, user.passwordHash));
    if (!ok) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
    if (!user.isActive) throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been disabled.');
    user.lastLoginAt = new Date();
    await user.save();
    res.cookie(COOKIE, signToken(user), cookieOpts).json({ user: publicUser(user) });
  }),
);

r.post('/logout', (_req, res) => {
  res.clearCookie(COOKIE, { ...cookieOpts, maxAge: undefined }).status(204).end();
});

r.get('/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

r.patch(
  '/me',
  requireAuth,
  blockDemo,
  wrap(async (req, res) => {
    const d = parse(z.object({ name: z.string().trim().min(2, 'Enter your name.').max(60) }), req.body);
    req.user.name = d.name;
    await req.user.save();
    res.json({ user: publicUser(req.user) });
  }),
);

r.patch(
  '/password',
  requireAuth,
  blockDemo,
  wrap(async (req, res) => {
    const d = parse(z.object({ currentPassword: z.string().min(1, 'Enter your current password.'), newPassword: password }), req.body);
    const u = await User.findById(req.user._id).select('+passwordHash');
    if (!(await bcrypt.compare(d.currentPassword, u.passwordHash))) throw new AppError(403, 'WRONG_PASSWORD', 'Current password is incorrect.', { currentPassword: 'Current password is incorrect.' });
    u.passwordHash = await bcrypt.hash(d.newPassword, 12);
    await u.save();
    res.status(204).end();
  }),
);

r.delete(
  '/me',
  requireAuth,
  blockDemo,
  wrap(async (req, res) => {
    const d = parse(z.object({ password: z.string().min(1, 'Enter your password.') }), req.body);
    const u = await User.findById(req.user._id).select('+passwordHash');
    if (!(await bcrypt.compare(d.password, u.passwordHash))) throw new AppError(403, 'WRONG_PASSWORD', 'Password is incorrect.', { password: 'Password is incorrect.' });
    if (u.role === 'admin' && (await User.countDocuments({ role: 'admin', isActive: true })) <= 1) throw new AppError(409, 'LAST_ADMIN', 'The last admin cannot delete their account.');
    await Brief.deleteMany({ userId: u._id });
    await AnalysisLog.updateMany({ userId: u._id }, { $set: { userId: null } });
    await u.deleteOne();
    res.clearCookie(COOKIE, { ...cookieOpts, maxAge: undefined }).status(204).end();
  }),
);

export default r;
