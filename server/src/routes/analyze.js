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
    const maxMessages = settings.maxMessages || 20;
    const messageSchema = z.object({
      sender: z.string().trim().max(80).default('Client'),
      role: z.enum(['client', 'me', 'unknown']).default('client'),
      sentAt: z.string().max(80).nullable().optional(),
      kind: z.enum(['request', 'reply']).optional(),
      text: z.string().trim().min(1).max(settings.maxChars),
    });
    const d = parse(
      z
        .object({
          text: z.string().trim().min(1, 'Paste a client request first.').max(settings.maxChars, `Keep the request under ${settings.maxChars} characters.`).optional(),
          messages: z.array(messageSchema).min(1).max(maxMessages, `Keep threads to at most ${maxMessages} messages.`).optional(),
          title: z.string().trim().max(120).optional(),
          save: z.boolean().optional(),
        })
        .refine((v) => Boolean(v.text || v.messages?.length), { message: 'Paste a client request first.', path: ['text'] }),
      req.body,
    );
    const serverMessages = d.messages?.map((m, i) => ({
      id: `m${i + 1}`,
      order: i,
      sender: m.sender || 'Client',
      role: m.role || 'client',
      sentAt: m.sentAt ?? null,
      kind: i === 0 ? 'request' : m.kind || 'reply',
      text: m.text,
    }));
    const totalChars = serverMessages ? serverMessages.reduce((n, m) => n + m.text.length, 0) : d.text.length;
    if (totalChars > settings.maxChars) {
      throw new AppError(400, 'VALIDATION', `Keep the request under ${settings.maxChars} characters.`);
    }
    const requestText = serverMessages ? serverMessages.map((m) => m.text).join('\n\n') : d.text;
    const user = req.user;
    const ipHash = hashIp(clientIp(req));
    const started = Date.now();
    let disconnected = false;
    res.on('close', () => {
      if (!res.writableEnded) disconnected = true;
    });

    // guests and shared demo accounts use per-IP hourly limit; regular signed-in users use daily limit
    const useIpHourly = !user || !!user.isDemo;
    const since = useIpHourly ? new Date(Date.now() - 3600_000) : new Date(new Date().setHours(0, 0, 0, 0));
    const limit = useIpHourly ? settings.guestAnalysesPerHour : settings.userAnalysesPerDay;
    const used = await AnalysisLog.countDocuments(
      useIpHourly ? { ipHash, result: 'ok', createdAt: { $gte: since } } : { userId: user._id, result: 'ok', createdAt: { $gte: since } },
    );
    if (used >= limit) {
      await AnalysisLog.create({ userId: user?._id ?? null, ipHash, result: 'blocked', errorCode: 'RATE_LIMITED', inputLength: requestText.length, model: MODEL });
      throw new AppError(429, 'RATE_LIMITED', user && !user.isDemo ? "You have used today's analyses." : `You can analyze up to ${limit} requests per hour from this network.`);
    }

    let result;
    try {
      result = await analyzeText(serverMessages ? { text: requestText, messages: serverMessages } : requestText);
    } catch (e) {
      if (!disconnected) {
        await AnalysisLog.create({ userId: user?._id ?? null, ipHash, result: 'error', errorCode: e.code || 'INTERNAL', latencyMs: Date.now() - started, inputLength: requestText.length, model: MODEL });
      }
      throw e;
    }

    if (disconnected) {
      // Fix B: log cancelled requests that already consumed Gemini quota so they count toward the limit, without saving the brief
      await AnalysisLog.create({ userId: user?._id ?? null, ipHash, result: 'ok', latencyMs: Date.now() - started, inputLength: requestText.length, model: MODEL, saved: false });
      return;
    }

    const empty = isEmptyBrief(result.fields);
    const title = d.title || buildBriefTitle(requestText, result.fields);
    let briefId = null;
    const save = !!user && d.save !== false && !empty;
    if (save) {
      const brief = await Brief.create({ userId: user._id, title, requestText, ...result });
      briefId = brief._id;
    }
    await AnalysisLog.create({ userId: user?._id ?? null, ipHash, result: 'ok', latencyMs: Date.now() - started, inputLength: requestText.length, model: MODEL, saved: save });
    res.json({ result: { ...result, title, empty, requestText }, briefId, remaining: Math.max(0, limit - used - 1), limit });
  }),
);

export default r;
