import { Router } from 'express';
import { z } from 'zod';
import { Brief, AnalysisLog } from '../models/index.js';
import { AppError, parse, wrap, hashIp, clientIp } from '../utils/index.js';
import { optionalAuth } from '../middleware/index.js';
import { getSettings, buildBriefTitle, isEmptyBrief } from '../services/core.js';
import { analyzeText } from '../services/analysis.js';
import { MODEL } from '../services/gemini.js';

const r = Router();

r.post(
  '/',
  optionalAuth,
  wrap(async (req, res) => {
    const settings = await getSettings();
    const d = parse(
      z.object({
        text: z.string().trim().min(1, 'Paste a client request first.').max(settings.maxChars, `Keep the request under ${settings.maxChars} characters.`),
        title: z.string().trim().max(120).optional(),
        save: z.boolean().optional(),
      }),
      req.body,
    );
    const user = req.user;
    const ipHash = hashIp(clientIp(req));
    const started = Date.now();

    // our own limits: guests per hour (by hashed IP), users per day
    const since = user ? new Date(new Date().setHours(0, 0, 0, 0)) : new Date(Date.now() - 3600_000);
    const limit = user ? settings.userAnalysesPerDay : settings.guestAnalysesPerHour;
    const used = await AnalysisLog.countDocuments(user ? { userId: user._id, result: 'ok', createdAt: { $gte: since } } : { userId: null, ipHash, result: 'ok', createdAt: { $gte: since } });
    if (used >= limit) {
      await AnalysisLog.create({ userId: user?._id ?? null, ipHash, result: 'blocked', errorCode: 'RATE_LIMITED', inputLength: d.text.length, model: MODEL });
      throw new AppError(429, 'RATE_LIMITED', user ? "You have used today's analyses." : `Guests can analyze ${limit} requests per hour. Log in for more.`);
    }

    let result;
    try {
      result = await analyzeText(d.text);
    } catch (e) {
      await AnalysisLog.create({ userId: user?._id ?? null, ipHash, result: 'error', errorCode: e.code || 'INTERNAL', latencyMs: Date.now() - started, inputLength: d.text.length, model: MODEL });
      throw e;
    }

    const empty = isEmptyBrief(result.fields);
    const title = d.title || buildBriefTitle(d.text, result.fields);
    let briefId = null;
    const save = !!user && d.save !== false && !empty;
    if (save) {
      const brief = await Brief.create({ userId: user._id, title, requestText: d.text, ...result });
      briefId = brief._id;
    }
    await AnalysisLog.create({ userId: user?._id ?? null, ipHash, result: 'ok', latencyMs: Date.now() - started, inputLength: d.text.length, model: MODEL, saved: save });
    res.json({ result: { ...result, title, empty, requestText: d.text }, briefId, remaining: Math.max(0, limit - used - 1), limit });
  }),
);

export default r;
