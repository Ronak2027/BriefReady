import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Brief, AnalysisLog } from '../models/index.js';
import { AppError, parse, wrap, hashIp, clientIp } from '../utils/index.js';
import { requireAuth } from '../middleware/index.js';
import { FIELD_KEYS, STATUSES } from '../config/index.js';
import { appendReplyMessages, countStatuses, getActiveQuestions, getLexicon, getSettings, mergeReply, normaliseBrief, resolveConflict } from '../services/core.js';
import { analyzeText } from '../services/analysis.js';
import { MODEL } from '../services/gemini.js';
import { buildRateLimitError } from './analyze.js';

const r = Router();
r.use(requireAuth);

export const briefStatus = (c) => (c.missing === 0 && c.unclear === 0 ? 'completed' : c.confirmed === 0 ? 'draft' : 'needs_review');

const serialize = (b, lexicon = null) => {
  const o = normaliseBrief(b, lexicon);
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

r.get('/:id', wrap(async (req, res) => {
  const b = await findOwn(req);
  const needsLex = !b.vagueSpansByMsg || Object.keys(b.vagueSpansByMsg).length === 0;
  const lexicon = needsLex ? await getLexicon() : null;
  res.json({ brief: serialize(b, lexicon) });
}));

r.patch(
  '/:id',
  wrap(async (req, res) => {
    const d = parse(
      z.object({
        title: z.string().trim().min(1).max(120).optional(),
        fields: z.array(z.object({ key: z.enum(FIELD_KEYS), status: z.enum(STATUSES).optional(), value: z.string().max(2000).optional(), resolvePending: z.enum(['client', 'mine']).optional() })).optional(),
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
      if (e.resolvePending === 'client' && f.pendingClientUpdate) {
        f.value = f.pendingClientUpdate.value;
        f.status = f.pendingClientUpdate.status;
        f.evidence = f.pendingClientUpdate.evidence || [];
        f.history = f.pendingClientUpdate.history || f.history;
        f.quote = f.evidence?.[0]?.quote || null;
        f.start = f.evidence?.[0]?.start;
        f.end = f.evidence?.[0]?.end;
        f.edited = false;
        f.pendingClientUpdate = null;
        continue;
      }
      if (e.resolvePending === 'mine') {
        f.pendingClientUpdate = null;
        continue;
      }
      const nextStatus = e.status ?? f.status;
      const nextValue = (e.value !== undefined ? e.value : f.value).trim();
      if (nextStatus === 'confirmed' && !nextValue) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Confirmed fields must have a value.');
      }
      if (nextStatus === 'missing' && nextValue) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Missing fields cannot have a value.');
      }
      const changed = nextStatus !== f.status || nextValue !== f.value;
      if (e.status) f.status = e.status;
      if (e.value !== undefined) f.value = nextValue;
      if (changed) {
        f.edited = f.status !== f.aiStatus || f.value !== f.aiValue;
        f.pendingClientUpdate = null;
      }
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
  '/:id/reply',
  wrap(async (req, res) => {
    const settings = await getSettings();
    const maxMessages = settings.maxMessages || 20;
    const replyMsgSchema = z.object({
      sender: z.string().trim().max(80).default('Client'),
      role: z.enum(['client', 'me', 'unknown']).default('client'),
      sentAt: z.string().max(80).nullable().optional(),
      text: z.string().trim().min(1).max(settings.maxChars),
    });
    const d = parse(
      z
        .object({
          replyText: z.string().trim().min(1, 'Paste the client reply first.').max(settings.maxChars, `Keep the reply under ${settings.maxChars} characters.`).optional(),
          replyMessages: z.array(replyMsgSchema).min(1).max(maxMessages).optional(),
        })
        .refine((v) => Boolean(v.replyText || v.replyMessages?.length), { message: 'Paste the client reply first.', path: ['replyText'] }),
      req.body,
    );

    const b = await findOwn(req);
    const prev = normaliseBrief(b);
    const appended = appendReplyMessages(prev.messages, d.replyMessages || d.replyText);
    if (appended.duplicate) {
      throw new AppError(400, 'DUPLICATE_REPLY', 'This reply has already been added.');
    }
    if (appended.messages.length > maxMessages) {
      throw new AppError(400, 'VALIDATION', `Threads can have at most ${maxMessages} messages.`);
    }
    const totalChars = appended.messages.reduce((n, m) => n + m.text.length, 0);
    if (totalChars > settings.maxChars) {
      throw new AppError(400, 'VALIDATION', `Total thread text must stay under ${settings.maxChars.toLocaleString()} characters.`);
    }

    const user = req.user;
    const ipHash = hashIp(clientIp(req));
    const useIpHourly = !!user.isDemo;
    const since = useIpHourly ? new Date(Date.now() - 3600_000) : new Date(new Date().setHours(0, 0, 0, 0));
    const limit = useIpHourly ? settings.guestAnalysesPerHour : settings.userAnalysesPerDay;
    const used = await AnalysisLog.countDocuments(
      useIpHourly ? { ipHash, result: 'ok', createdAt: { $gte: since } } : { userId: user._id, result: 'ok', createdAt: { $gte: since } },
    );
    const replyLen = d.replyText ? d.replyText.length : d.replyMessages.reduce((n, m) => n + m.text.length, 0);
    if (used >= limit) {
      await AnalysisLog.create({ userId: user._id, ipHash, result: 'blocked', errorCode: 'RATE_LIMITED', inputLength: replyLen, model: MODEL });
      throw await buildRateLimitError({ useIpHourly, limit, ipHash, since });
    }

    const started = Date.now();
    const requestText = appended.messages.map((m) => m.text).join('\n\n');
    let result;
    try {
      result = await analyzeText({ text: requestText, messages: appended.messages, openQuestions: getActiveQuestions(prev.questions, prev.fields), existingConflicts: prev.conflicts });
    } catch (e) {
      await AnalysisLog.create({ userId: user._id, ipHash, result: 'error', errorCode: e.code || 'INTERNAL', latencyMs: Date.now() - started, inputLength: replyLen, model: MODEL });
      throw e;
    }

    const merged = mergeReply(prev, result, appended.addedIds, settings);
    b.lastSnapshot = {
      messages: prev.messages,
      requestText: b.requestText,
      fields: prev.fields,
      questions: prev.questions,
      answeredQuestions: prev.answeredQuestions,
      conflicts: prev.conflicts,
      vagueSpansByMsg: prev.vagueSpansByMsg,
      counts: prev.counts,
    };
    b.messages = merged.messages;
    b.requestText = requestText;
    b.fields = merged.fields;
    b.questions = merged.questions;
    b.answeredQuestions = merged.answeredQuestions;
    b.conflicts = merged.conflicts;
    b.vagueSpansByMsg = merged.vagueSpansByMsg;
    b.counts = merged.counts;
    await b.save();

    await AnalysisLog.create({ userId: user._id, ipHash, result: 'ok', latencyMs: Date.now() - started, inputLength: replyLen, model: MODEL, saved: true });
    res.json({ brief: serialize(b), summary: merged.summary });
  }),
);

r.post(
  '/:id/undo',
  wrap(async (req, res) => {
    const b = await findOwn(req);
    if (!b.lastSnapshot) throw new AppError(400, 'NO_SNAPSHOT', 'Nothing to undo.');
    const snap = b.lastSnapshot;
    b.messages = snap.messages;
    b.requestText = snap.requestText;
    b.fields = snap.fields;
    b.questions = snap.questions;
    b.answeredQuestions = snap.answeredQuestions || [];
    b.conflicts = snap.conflicts || [];
    b.vagueSpansByMsg = snap.vagueSpansByMsg || {};
    b.counts = snap.counts || countStatuses(snap.fields || []);
    b.lastSnapshot = null;
    await b.save();
    res.json({ brief: serialize(b) });
  }),
);

r.post(
  '/:id/conflict',
  wrap(async (req, res) => {
    const d = parse(
      z.object({
        conflictId: z.string().min(1),
        choice: z.enum(['first', 'second', 'dismissed', 'open']),
      }),
      req.body,
    );
    const [b, settings] = await Promise.all([findOwn(req), getSettings()]);
    const prev = normaliseBrief(b);
    const resolved = resolveConflict(prev, d.conflictId, d.choice, settings);
    if (!resolved) throw new AppError(404, 'NOT_FOUND', 'Conflict not found.');
    b.conflicts = resolved.conflicts;
    b.fields = resolved.fields;
    b.questions = resolved.questions;
    b.counts = resolved.counts;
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
    const baseTitle = String(b.title || '').replace(/^\[Example\]\s*/i, '').trim() || 'Brief';
    const copy = await Brief.create({
      ...b,
      isExample: false,
      model: b.model === 'seeded-example' ? 'duplicate' : b.model,
      title: `Copy of ${baseTitle}`.slice(0, 120),
    });
    res.status(201).json({ brief: serialize(copy) });
  }),
);

r.delete('/:id', wrap(async (req, res) => {
  const b = await findOwn(req);
  if (req.user.isDemo && b.isExample) {
    throw new AppError(403, 'DEMO_READ_ONLY', 'Example briefs in the demo account cannot be deleted.');
  }
  await b.deleteOne();
  res.status(204).end();
}));

r.delete('/', wrap(async (req, res) => {
  if (req.user.isDemo) throw new AppError(403, 'DEMO_READ_ONLY', 'Read-only in the demo account');
  await Brief.deleteMany({ userId: req.user._id });
  res.status(204).end();
}));

export default r;
