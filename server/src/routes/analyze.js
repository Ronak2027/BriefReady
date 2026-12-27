import { Router } from 'express';
import { z } from 'zod';
import { Brief, AnalysisLog } from '../models/index.js';
import { AppError, parse, wrap, hashIp, clientIp } from '../utils/index.js';
import { optionalAuth } from '../middleware/index.js';
import { getSettings, buildBriefTitle, isEmptyBrief, appendReplyMessages, mergeReply, verifyThreadFields, verifyQuote, scanVague, getLexicon, getActiveQuestions } from '../services/core.js';
import { FIELD_KEYS, STATUSES } from '../config/index.js';
import { analyzeText } from '../services/analysis.js';
import { MODEL } from '../services/gemini.js';

const r = Router();

export async function buildRateLimitError({ useIpHourly, limit, ipHash, since }) {
  if (!useIpHourly) {
    return new AppError(429, 'RATE_LIMITED', `You have used today's ${limit} analyses. Try again tomorrow.`);
  }
  const oldest = await AnalysisLog.findOne({ ipHash, result: 'ok', createdAt: { $gte: since } }).sort({ createdAt: 1 }).lean();
  const mins = oldest ? Math.max(1, Math.ceil((oldest.createdAt.getTime() + 3600_000 - Date.now()) / 60000)) : 60;
  return new AppError(429, 'RATE_LIMITED', `You have reached the hourly limit of ${limit} analyses for this network. Try again in about ${mins} ${mins === 1 ? 'minute' : 'minutes'}.`);
}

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
      throw await buildRateLimitError({ useIpHourly, limit, ipHash, since });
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

r.post(
  '/reply',
  optionalAuth,
  wrap(async (req, res) => {
    const settings = await getSettings();
    const maxMessages = settings.maxMessages || 20;
    const msgSchema = z.object({
      id: z.string().trim().min(1).max(20).optional(),
      sender: z.string().trim().max(80).default('Client'),
      role: z.enum(['client', 'me', 'unknown']).default('client'),
      sentAt: z.string().max(80).nullable().optional(),
      kind: z.enum(['request', 'reply']).optional(),
      text: z.string().trim().min(1).max(settings.maxChars),
    });
    const evSchema = z.object({ messageId: z.string().min(1), quote: z.string().min(1) });
    const fieldSchema = z.object({
      key: z.enum(FIELD_KEYS),
      status: z.enum(STATUSES),
      value: z.string().max(2000).default(''),
      quote: z.string().nullable().optional(),
      evidence: z.array(evSchema).default([]),
      history: z.array(z.object({ value: z.string(), status: z.enum(STATUSES), evidence: z.array(evSchema).default([]), rejectedByUser: z.boolean().optional() })).default([]),
      vagueTerms: z.array(z.string()).default([]),
      edited: z.boolean().optional(),
      aiStatus: z.enum(STATUSES).optional(),
      aiValue: z.string().optional(),
      pendingClientUpdate: z.any().nullable().optional(),
    });
    const replyMsgSchema = z.object({
      sender: z.string().trim().max(80).default('Client'),
      role: z.enum(['client', 'me', 'unknown']).default('client'),
      sentAt: z.string().max(80).nullable().optional(),
      text: z.string().trim().min(1).max(settings.maxChars),
    });
    const conflictQuoteSchema = z.object({
      messageId: z.string().min(1).max(20),
      quote: z.string().min(1).max(2000),
      start: z.number().optional(),
      end: z.number().optional(),
    });
    const conflictInputSchema = z.object({
      id: z.string().min(1).max(40),
      fieldKeys: z.array(z.enum(FIELD_KEYS)).min(1).max(8),
      explanation: z.string().max(500).default(''),
      a: conflictQuoteSchema,
      b: conflictQuoteSchema,
      question: z.string().max(500).default(''),
      status: z.enum(['open', 'first', 'second', 'dismissed']).default('open'),
      decidedByUser: z.boolean().default(false),
      previousFieldStates: z.record(z.string(), z.any()).optional(),
    });
    const d = parse(
      z
        .object({
          replyText: z.string().trim().min(1, 'Paste the client reply first.').max(settings.maxChars).optional(),
          replyMessages: z.array(replyMsgSchema).min(1).max(maxMessages).optional(),
          brief: z.object({
            messages: z.array(msgSchema).min(1).max(maxMessages),
            fields: z.array(fieldSchema).length(8),
            questions: z.array(z.object({ key: z.enum(FIELD_KEYS), text: z.string().min(1).max(500), resolved: z.boolean().optional(), reason: z.string().optional(), score: z.number().optional(), risk: z.string().optional() })).default([]),
            answeredQuestions: z.array(z.object({ key: z.enum(FIELD_KEYS), text: z.string(), answer: z.string(), messageId: z.string().nullable().optional() })).default([]),
            conflicts: z.array(conflictInputSchema).max(10).default([]),
          }),
        })
        .refine((v) => Boolean(v.replyText || v.replyMessages?.length), { message: 'Paste the client reply first.', path: ['replyText'] }),
      req.body,
    );

    const serverMsgs = d.brief.messages.map((m, i) => ({
      id: `m${i + 1}`,
      order: i,
      sender: m.sender || 'Client',
      role: m.role || 'client',
      sentAt: m.sentAt ?? null,
      kind: i === 0 ? 'request' : m.kind || 'reply',
      text: m.text,
    }));

    const appended = appendReplyMessages(serverMsgs, d.replyMessages || d.replyText);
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
    const started = Date.now();
    const useIpHourly = !user || !!user.isDemo;
    const since = useIpHourly ? new Date(Date.now() - 3600_000) : new Date(new Date().setHours(0, 0, 0, 0));
    const limit = useIpHourly ? settings.guestAnalysesPerHour : settings.userAnalysesPerDay;
    const used = await AnalysisLog.countDocuments(
      useIpHourly ? { ipHash, result: 'ok', createdAt: { $gte: since } } : { userId: user._id, result: 'ok', createdAt: { $gte: since } },
    );
    const replyLen = d.replyText ? d.replyText.length : d.replyMessages.reduce((n, m) => n + m.text.length, 0);
    if (used >= limit) {
      await AnalysisLog.create({ userId: user?._id ?? null, ipHash, result: 'blocked', errorCode: 'RATE_LIMITED', inputLength: replyLen, model: MODEL });
      throw await buildRateLimitError({ useIpHourly, limit, ipHash, since });
    }

    // Re-verify existing quotes and conflicts on the server (never trust client-supplied quotes)
    const lexicon = await getLexicon();
    const prevSpans = Object.fromEntries(serverMsgs.map((m) => [m.id, scanVague(m.text, lexicon)]));
    const verifiedPrevFields = verifyThreadFields(serverMsgs, d.brief.fields, prevSpans).map((vf) => {
      const orig = d.brief.fields.find((x) => x.key === vf.key);
      return orig?.edited
        ? { ...vf, value: orig.value, status: orig.status, edited: true, aiStatus: vf.status, aiValue: vf.value, pendingClientUpdate: orig.pendingClientUpdate ?? null }
        : { ...vf, pendingClientUpdate: orig?.pendingClientUpdate ?? null };
    });
    const msgMap = new Map(serverMsgs.map((m) => [m.id, m]));
    const verifiedConflicts = d.brief.conflicts
      .map((c) => {
        const ma = msgMap.get(c.a.messageId);
        const mb = msgMap.get(c.b.messageId);
        if (!ma || !mb || ma.role !== 'client' || mb.role !== 'client') return null;
        const ha = verifyQuote(ma.text, c.a.quote);
        const hb = verifyQuote(mb.text, c.b.quote);
        if (!ha || !hb) return null;
        return {
          ...c,
          a: { messageId: ma.id, quote: ha.exact, start: ha.start, end: ha.end },
          b: { messageId: mb.id, quote: hb.exact, start: hb.start, end: hb.end },
          previousFieldStates: c.previousFieldStates || {},
        };
      })
      .filter(Boolean);
    const prevBrief = { ...d.brief, messages: serverMsgs, fields: verifiedPrevFields, conflicts: verifiedConflicts, vagueSpansByMsg: prevSpans };

    const requestText = appended.messages.map((m) => m.text).join('\n\n');
    let result;
    try {
      result = await analyzeText({
        text: requestText,
        messages: appended.messages,
        openQuestions: getActiveQuestions(prevBrief.questions, prevBrief.fields),
        existingConflicts: verifiedConflicts,
      });
    } catch (e) {
      await AnalysisLog.create({ userId: user?._id ?? null, ipHash, result: 'error', errorCode: e.code || 'INTERNAL', latencyMs: Date.now() - started, inputLength: replyLen, model: MODEL });
      throw e;
    }

    const merged = mergeReply(prevBrief, result, appended.addedIds, settings);
    await AnalysisLog.create({ userId: user?._id ?? null, ipHash, result: 'ok', latencyMs: Date.now() - started, inputLength: replyLen, model: MODEL, saved: false });
    res.json({ result: { ...merged, requestText }, summary: merged.summary, remaining: Math.max(0, limit - used - 1), limit });
  }),
);

export default r;
