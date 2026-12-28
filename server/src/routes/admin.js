import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { User, Brief, LexiconTerm, SampleRequest, AnalysisLog, AppSetting } from '../models/index.js';
import { AppError, parse, wrap } from '../utils/index.js';
import { requireAuth, requireRole } from '../middleware/index.js';
import { FIELD_KEYS, DEFAULT_SETTINGS } from '../config/index.js';
import { clearCaches, getSettings } from '../services/core.js';

const r = Router();
r.use(requireAuth, requireRole('admin'));
r.use((req, _res, next) => {
  if (req.user?.isDemo && req.method !== 'GET' && req.method !== 'HEAD') {
    return next(new AppError(403, 'DEMO_READ_ONLY', 'Read-only in the demo account'));
  }
  next();
});
const maskUser = (u, viewer) => {
  if (!viewer?.isDemo || !u || String(u._id) === String(viewer._id)) {
    return { name: u?.name, email: u?.email };
  }
  const tag = String(u._id).slice(-4);
  return { name: `User #${tag}`, email: '***@***' };
};
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const oid = (id) => {
  if (!mongoose.isValidObjectId(id)) throw new AppError(400, 'INVALID_ID', 'Invalid id.');
  return id;
};

/* ---------- overview ---------- */
r.get(
  '/stats',
  wrap(async (req, res) => {
    const today = new Date(new Date().setHours(0, 0, 0, 0));
    const from14 = new Date(today.getTime() - 13 * 86400_000);
    const [users, briefs, analyses, analysesToday, failedToday, avg, perDayRaw, recent] = await Promise.all([
      User.countDocuments(),
      Brief.countDocuments(),
      AnalysisLog.countDocuments({ result: 'ok' }),
      AnalysisLog.countDocuments({ result: 'ok', createdAt: { $gte: today } }),
      AnalysisLog.countDocuments({ result: 'error', createdAt: { $gte: today } }),
      AnalysisLog.aggregate([{ $match: { result: 'ok' } }, { $group: { _id: null, avg: { $avg: '$latencyMs' } } }]),
      AnalysisLog.aggregate([
        { $match: { createdAt: { $gte: from14 } } },
        { $group: { _id: { d: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, r: '$result' }, c: { $sum: 1 } } },
      ]),
      AnalysisLog.find().sort({ createdAt: -1 }).limit(6).populate('userId', 'name').lean(),
    ]);
    const perDay = Array.from({ length: 14 }, (_, i) => {
      const k = new Date(from14.getTime() + i * 86400_000).toLocaleDateString('en-CA');
      const get = (res) => perDayRaw.find((x) => x._id.d === k && x._id.r === res)?.c || 0;
      return { date: k, ok: get('ok'), failed: get('error') };
    });
    res.json({
      users, briefs, analyses, analysesToday, failedToday,
      avgLatencyMs: Math.round(avg[0]?.avg || 0),
      perDay,
      recent: recent.map((l) => logRow(l, req.user)),
    });
  }),
);

/* ---------- users ---------- */
r.get(
  '/users',
  wrap(async (req, res) => {
    const q = parse(z.object({ q: z.string().max(100).optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(50).default(10) }), req.query);
    let f = {};
    if (q.q) {
      const searchOr = [{ name: { $regex: esc(q.q), $options: 'i' } }, { email: { $regex: esc(q.q), $options: 'i' } }];
      f = req.user.isDemo ? { _id: req.user._id, $or: searchOr } : { $or: searchOr };
    }
    const [items, total] = await Promise.all([User.find(f).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(), User.countDocuments(f)]);
    const counts = await Brief.aggregate([{ $match: { userId: { $in: items.map((u) => u._id) } } }, { $group: { _id: '$userId', c: { $sum: 1 } } }]);
    const cm = Object.fromEntries(counts.map((c) => [String(c._id), c.c]));
    res.json({
      items: items.map((u) => {
        const masked = maskUser(u, req.user);
        return { id: u._id, name: masked.name, email: masked.email, role: u.role, isActive: u.isActive, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt, briefCount: cm[String(u._id)] || 0 };
      }),
      page: q.page, limit: q.limit, total,
    });
  }),
);

async function guardAdminChange(req, demoting) {
  const u = await User.findById(oid(req.params.id));
  if (!u) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  if (String(u._id) === String(req.user._id)) throw new AppError(409, 'SELF_CHANGE', 'You cannot change your own account here.');
  if (u.role === 'admin' && u.isActive && demoting && (await User.countDocuments({ role: 'admin', isActive: true })) <= 1)
    throw new AppError(409, 'LAST_ADMIN', 'The last active admin cannot be changed.');
  return u;
}

r.patch(
  '/users/:id',
  wrap(async (req, res) => {
    const d = parse(z.object({ role: z.enum(['user', 'admin']).optional(), isActive: z.boolean().optional() }), req.body);
    const u = await guardAdminChange(req, d.role === 'user' || d.isActive === false);
    if (d.role) u.role = d.role;
    if (d.isActive !== undefined) u.isActive = d.isActive;
    await u.save();
    res.json({ user: { id: u._id, name: u.name, email: u.email, role: u.role, isActive: u.isActive } });
  }),
);

r.delete(
  '/users/:id',
  wrap(async (req, res) => {
    const u = await guardAdminChange(req, true);
    await Brief.deleteMany({ userId: u._id });
    await AnalysisLog.updateMany({ userId: u._id }, { $set: { userId: null } });
    await u.deleteOne();
    res.status(204).end();
  }),
);

/* ---------- lexicon ---------- */
const termSchema = z.object({
  term: z.string().trim().toLowerCase().min(2, 'At least 2 characters.').max(40),
  category: z.enum(['style', 'time', 'scope', 'quantity', 'other']).default('other'),
  risk: z.enum(['low', 'medium', 'high']).default('medium'),
  hint: z.string().max(200).default(''),
  isActive: z.boolean().default(true),
});
const crud = (path, Model, schema, sort) => {
  r.get(`/${path}`, wrap(async (_req, res) => res.json({ items: await Model.find().sort(sort).lean() })));
  r.post(
    `/${path}`,
    wrap(async (req, res) => {
      const d = parse(schema, req.body);
      if (path === 'lexicon' && (await LexiconTerm.exists({ term: d.term }))) throw new AppError(409, 'DUPLICATE_TERM', 'That term already exists.', { term: 'That term already exists.' });
      const item = await Model.create(d);
      clearCaches();
      res.status(201).json({ item });
    }),
  );
  r.patch(
    `/${path}/:id`,
    wrap(async (req, res) => {
      const d = parse(schema.partial(), req.body);
      const bodyKeys = new Set(Object.keys(req.body && typeof req.body === 'object' ? req.body : {}));
      const update = Object.fromEntries(Object.entries(d).filter(([k]) => bodyKeys.has(k)));
      const item = await Model.findByIdAndUpdate(oid(req.params.id), update, { new: true, runValidators: true });
      if (!item) throw new AppError(404, 'NOT_FOUND', 'Not found.');
      clearCaches();
      res.json({ item });
    }),
  );
  r.delete(
    `/${path}/:id`,
    wrap(async (req, res) => {
      if (!(await Model.findByIdAndDelete(oid(req.params.id)))) throw new AppError(404, 'NOT_FOUND', 'Not found.');
      clearCaches();
      res.status(204).end();
    }),
  );
};
crud('lexicon', LexiconTerm, termSchema, { term: 1 });
crud(
  'samples',
  SampleRequest,
  z.object({ title: z.string().trim().min(1, 'Enter a name.').max(80), category: z.string().trim().max(40).default('General'), text: z.string().trim().min(1, 'Enter the request text.').max(5000), isActive: z.boolean().default(true) }),
  { createdAt: -1 },
);

/* ---------- settings (risk weights and limits) ---------- */
const unit = z.number().min(0).max(1);
const settingsSchema = z
  .object({
    fieldWeights: z.object(Object.fromEntries(FIELD_KEYS.map((k) => [k, unit]))),
    statusFactors: z.object({ missing: unit, unclear: unit }),
    maxChars: z.number().int().min(500).max(20000),
    guestAnalysesPerHour: z.number().int().min(1).max(50),
    userAnalysesPerDay: z.number().int().min(1).max(200),
    minQuestions: z.number().int().min(1).max(10),
    maxQuestions: z.number().int().min(1).max(10),
  })
  .refine((s) => s.minQuestions <= s.maxQuestions, { message: 'Minimum questions cannot exceed maximum.', path: ['minQuestions'] });

r.get('/settings', wrap(async (_req, res) => res.json({ settings: await getSettings(), defaults: DEFAULT_SETTINGS })));
r.put(
  '/settings',
  wrap(async (req, res) => {
    const d = parse(settingsSchema, req.body);
    await AppSetting.findOneAndUpdate({ key: 'main' }, d, { upsert: true, new: true });
    clearCaches();
    res.json({ settings: await getSettings() });
  }),
);

/* ---------- logs ---------- */
function logRow(l, viewer) {
  let who = 'Guest';
  if (l.userId) {
    who = l.userId.name ? maskUser(l.userId, viewer).name : 'User';
  }
  const event = l.result === 'ok' ? 'Analysis completed' : l.result === 'blocked' ? 'Analysis blocked' : 'Analysis failed';
  return {
    id: l._id, event, user: who, result: l.result, errorCode: l.errorCode || null, latencyMs: l.latencyMs, inputLength: l.inputLength, model: l.model, saved: l.saved, createdAt: l.createdAt,
    description: l.result === 'ok' ? `${l.inputLength} characters in ${l.latencyMs} ms${l.saved ? ', saved' : ''}` : `${l.errorCode || 'Error'} (${l.inputLength} characters)`,
  };
}

r.get(
  '/logs',
  wrap(async (req, res) => {
    const q = parse(
      z.object({ result: z.enum(['ok', 'error', 'blocked', 'all']).default('all'), from: z.string().optional(), to: z.string().optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(200).default(10), format: z.enum(['json', 'csv']).default('json') }),
      req.query,
    );
    const f = {};
    if (q.result !== 'all') f.result = q.result;
    if (q.from || q.to) {
      f.createdAt = {};
      if (q.from) f.createdAt.$gte = new Date(q.from);
      if (q.to) f.createdAt.$lte = new Date(new Date(q.to).getTime() + 86400_000 - 1);
    }
    if (q.format === 'csv') {
      const rows = (await AnalysisLog.find(f).sort({ createdAt: -1 }).limit(5000).populate('userId', 'name').lean()).map((l) => logRow(l, req.user));
      const head = ['time', 'user', 'result', 'latencyMs', 'inputLength', 'errorCode', 'model'];
      const csv = [head.join(','), ...rows.map((x) => [x.createdAt.toISOString(), x.user, x.result, x.latencyMs, x.inputLength, x.errorCode || '', x.model || ''].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\n');
      res.type('text/csv').attachment('analysis-logs.csv').send(csv);
      return;
    }
    const [items, total] = await Promise.all([
      AnalysisLog.find(f).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).populate('userId', 'name').lean(),
      AnalysisLog.countDocuments(f),
    ]);
    res.json({ items: items.map((l) => logRow(l, req.user)), page: q.page, limit: q.limit, total });
  }),
);

export default r;
