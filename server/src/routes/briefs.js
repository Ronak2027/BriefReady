import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Brief, AnalysisLog } from '../models/index.js';
import { AppError, parse, wrap } from '../utils/index.js';
import { requireAuth } from '../middleware/index.js';
import { FIELD_KEYS, STATUSES } from '../config/index.js';
import { countStatuses, getSettings } from '../services/core.js';

const r = Router();
r.use(requireAuth);

export const briefStatus = (c) => (c.missing === 0 && c.unclear === 0 ? 'completed' : c.confirmed === 0 ? 'draft' : 'needs_review');

function normalizeFieldRecord(f) {
  const trimmed = (f.value || '').trim();
  if (f.status === 'missing' && trimmed) return { ...f, status: 'unclear', value: trimmed };
  if (f.status === 'confirmed' && !trimmed) return { ...f, status: 'missing', value: '' };
  return f;
}

const serialize = (b) => {
  const o = b.toObject ? b.toObject() : { ...b };
  if (Array.isArray(o.fields)) {
    o.fields = o.fields.map(normalizeFieldRecord);
    o.counts = countStatuses(o.fields);
  }
  return { ...o, id: o._id, status: briefStatus(o.counts), completion: Math.round((o.counts.confirmed / 8) * 100) };
};
const summary = (b) => ({ id: b._id, title: b.title, createdAt: b.createdAt, updatedAt: b.updatedAt, counts: b.counts, status: briefStatus(b.counts), completion: Math.round((b.counts.confirmed / 8) * 100) });
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function findOwn(req) {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError(400, 'INVALID_ID', 'Invalid id.');
  const b = await Brief.findOne({ _id: req.params.id, userId: req.user._id });
  if (!b) throw new AppError(404, 'NOT_FOUND', 'Brief not found.');
  return b;
}

r.get(
  '/stats',
  wrap(async (req, res) => {
    const uid = req.user._id;
    const weekAgo = new Date(Date.now() - 7 * 86400_000);
    const from14 = new Date(new Date().setHours(0, 0, 0, 0) - 13 * 86400_000);
    const [agg, perDayRaw, settings, usedToday] = await Promise.all([
      Brief.aggregate([
        { $match: { userId: uid } },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            thisWeek: { $sum: { $cond: [{ $gte: ['$createdAt', weekAgo] }, 1, 0] } },
            confirmed: { $sum: '$counts.confirmed' },
            unclear: { $sum: '$counts.unclear' },
            missing: { $sum: '$counts.missing' },
            completed: { $sum: { $cond: [{ $and: [{ $eq: ['$counts.missing', 0] }, { $eq: ['$counts.unclear', 0] }] }, 1, 0] } },
            questions: { $sum: { $size: '$questions' } },
          },
        },
      ]),
      Brief.aggregate([{ $match: { userId: uid, createdAt: { $gte: from14 } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } }]),
      getSettings(),
      AnalysisLog.countDocuments({ userId: uid, result: 'ok', createdAt: { $gte: new Date(new Date().setHours(0, 0, 0, 0)) } }),
    ]);
    const a = agg[0] || { total: 0, thisWeek: 0, confirmed: 0, unclear: 0, missing: 0, completed: 0, questions: 0 };
    const map = Object.fromEntries(perDayRaw.map((d) => [d._id, d.count]));
    const perDay = Array.from({ length: 14 }, (_, i) => {
      const d = new Date(from14.getTime() + i * 86400_000);
      const key = d.toLocaleDateString('en-CA');
      return { date: key, count: map[key] || 0 };
    });
    res.json({
      total: a.total,
      thisWeek: a.thisWeek,
      completed: a.completed,
      needsClarification: a.total - a.completed,
      questionsGenerated: a.questions,
      statusMix: { confirmed: a.confirmed, unclear: a.unclear, missing: a.missing },
      perDay,
      remainingToday: Math.max(0, settings.userAnalysesPerDay - usedToday),
    });
  }),
);

r.get(
  '/',
  wrap(async (req, res) => {
    const q = parse(
      z.object({
        q: z.string().max(100).optional(),
        status: z.enum(['all', 'completed', 'needs_review', 'draft']).default('all'),
        sort: z.enum(['newest', 'oldest', 'updated', 'name']).default('newest'),
        from: z.string().optional(),
        to: z.string().optional(),
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(50).default(10),
      }),
      req.query,
    );
    const f = { userId: req.user._id };
    if (q.q) f.$or = [{ title: { $regex: esc(q.q), $options: 'i' } }, { requestText: { $regex: esc(q.q), $options: 'i' } }];
    if (q.status === 'completed') f['counts.confirmed'] = 8;
    if (q.status === 'draft') f['counts.confirmed'] = 0;
    if (q.status === 'needs_review') f['counts.confirmed'] = { $gt: 0, $lt: 8 };
    if (q.from || q.to) {
      f.createdAt = {};
      if (q.from) f.createdAt.$gte = new Date(q.from);
      if (q.to) f.createdAt.$lte = new Date(new Date(q.to).getTime() + 86400_000 - 1);
    }
    const sort = { newest: { createdAt: -1 }, oldest: { createdAt: 1 }, updated: { updatedAt: -1 }, name: { title: 1 } }[q.sort];
    const [items, total] = await Promise.all([
      Brief.find(f).sort(sort).skip((q.page - 1) * q.limit).limit(q.limit).select('title createdAt updatedAt counts').lean(),
      Brief.countDocuments(f),
    ]);
    res.json({ items: items.map(summary), page: q.page, limit: q.limit, total });
  }),
);

r.get('/:id', wrap(async (req, res) => res.json({ brief: serialize(await findOwn(req)) })));

r.patch(
  '/:id',
  wrap(async (req, res) => {
    const d = parse(
      z.object({
        title: z.string().trim().min(1).max(120).optional(),
        fields: z.array(z.object({ key: z.enum(FIELD_KEYS), status: z.enum(STATUSES).optional(), value: z.string().max(2000).optional() })).optional(),
        questions: z.array(z.object({ key: z.enum(FIELD_KEYS), text: z.string().trim().min(1).max(500).optional(), resolved: z.boolean().optional() })).optional(),
      }),
      req.body,
    );
    const b = await findOwn(req);
    if (d.title) b.title = d.title;
    for (const f of b.fields) {
      const trimmed = (f.value || '').trim();
      if (f.status === 'missing' && trimmed) {
        f.status = 'unclear';
        f.value = trimmed;
      } else if (f.status === 'confirmed' && !trimmed) {
        f.status = 'missing';
        f.value = '';
      }
    }
    for (const e of d.fields || []) {
      const f = b.fields.find((x) => x.key === e.key);
      if (!f) continue;
      const nextStatus = e.status ?? f.status;
      const nextValue = (e.value !== undefined ? e.value : f.value).trim();
      if (nextStatus === 'confirmed' && !nextValue) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Confirmed fields must have a value.');
      }
      if (nextStatus === 'missing' && nextValue) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Missing fields cannot have a value.');
      }
      if (e.status) f.status = e.status;
      if (e.value !== undefined) f.value = nextValue;
      f.edited = f.status !== f.aiStatus || f.value !== f.aiValue;
    }
    for (const e of d.questions || []) {
      const qn = b.questions.find((x) => x.key === e.key);
      if (!qn) continue;
      if (e.text) qn.text = e.text;
      if (e.resolved !== undefined) qn.resolved = e.resolved;
    }
    b.counts = countStatuses(b.fields);
    await b.save();
    res.json({ brief: serialize(b) });
  }),
);

r.post(
  '/:id/duplicate',
  wrap(async (req, res) => {
    const b = (await findOwn(req)).toObject();
    delete b._id;
    delete b.createdAt;
    delete b.updatedAt;
    const copy = await Brief.create({ ...b, title: `Copy of ${b.title}`.slice(0, 120) });
    res.status(201).json({ brief: serialize(copy) });
  }),
);

r.delete('/:id', wrap(async (req, res) => {
  await (await findOwn(req)).deleteOne();
  res.status(204).end();
}));

r.delete('/', wrap(async (req, res) => {
  if (req.user.isDemo) throw new AppError(403, 'DEMO_READ_ONLY', 'Read-only in the demo account');
  await Brief.deleteMany({ userId: req.user._id });
  res.status(204).end();
}));

export default r;
