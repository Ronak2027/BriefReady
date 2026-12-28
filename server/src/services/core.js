import { AppSetting, LexiconTerm } from '../models/index.js';
import { DEFAULT_SETTINGS, FIELD_KEYS, FIELD_LABELS, FEATURE_CATEGORIES } from '../config/index.js';
import { normalizeWithMap, normalizeQuote } from '../utils/index.js';
import { parseThread } from './thread.js';
import {
  applyConflictEffects,
  applyStatusRules,
  countStatuses,
  DATE_PATTERNS,
  extractCalendarDate,
  hasCountedOrMultiplePages,
  isContradictionQuestion,
  rankQuestions,
  resolveConflict,
  riskBand,
  spansOverlap,
} from './conflictLogic.js';

export {
  applyConflictEffects,
  applyStatusRules,
  countStatuses,
  rankQuestions,
  resolveConflict,
  riskBand,
  spansOverlap,
};

/* ---------- cached settings + lexicon (60s, cleared on admin edits) ---------- */
let settingsCache = null;
let lexiconCache = null;
const TTL = 60_000;

export function clearCaches() {
  settingsCache = null;
  lexiconCache = null;
}

export async function getSettings() {
  if (settingsCache && Date.now() - settingsCache.at < TTL) return settingsCache.value;
  let doc = await AppSetting.findOne({ key: 'main' }).lean();
  if (!doc) doc = (await AppSetting.create({ key: 'main' })).toObject();
  const value = {
    ...DEFAULT_SETTINGS,
    ...doc,
    fieldWeights: { ...DEFAULT_SETTINGS.fieldWeights, ...(doc.fieldWeights || {}) },
    statusFactors: { ...DEFAULT_SETTINGS.statusFactors, ...(doc.statusFactors || {}) },
  };
  settingsCache = { at: Date.now(), value };
  return value;
}

export async function getLexicon() {
  if (lexiconCache && Date.now() - lexiconCache.at < TTL) return lexiconCache.value;
  const value = await LexiconTerm.find({ isActive: true }).lean();
  lexiconCache = { at: Date.now(), value };
  return value;
}

/* ---------- vague term scan ---------- */
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function scanVague(text, terms) {
  const spans = [];
  for (const t of terms) {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${esc(t.term)})(?![\\p{L}\\p{N}])`, 'giu');
    let m;
    while ((m = re.exec(text))) {
      const start = m.index + m[1].length;
      spans.push({ term: t.term, start, end: start + m[2].length });
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

/* ---------- quote verification ---------- */
export function verifyQuote(text, quote) {
  if (!quote) return null;
  const q = normalizeQuote(quote);
  if (!q) return null;
  const { norm, map } = normalizeWithMap(text);
  const idx = norm.indexOf(q);
  if (idx === -1) return null;
  const start = map[idx];
  const end = map[idx + q.length - 1] + 1;
  return { start, end, exact: text.slice(start, end) };
}

/** Takes validated model output, enforces our rules, returns verified fields. */
export function verifyFields(text, modelFields, vagueSpans) {
  return verifyThreadFields(
    [{ id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: null, kind: 'request', text }],
    modelFields.map((f) => ({
      ...f,
      evidence: f.evidence || (f.quote ? [{ messageId: 'm1', quote: f.quote }] : []),
      history: f.history || [],
    })),
    { m1: vagueSpans || [] },
  );
}

function verifyEvidenceList(rawEvidence, msgMap, allowCrossMessage = false) {
  const seen = new Set();
  const out = [];
  const clientMsgs = [...msgMap.values()].filter((m) => m && m.role === 'client');
  for (const ev of rawEvidence || []) {
    if (!ev || !ev.quote) continue;
    let msg = ev.messageId ? msgMap.get(ev.messageId) : null;
    let hit = msg && msg.role === 'client' ? verifyQuote(msg.text, ev.quote) : null;
    // 1a: For deadline, if quote is not in the named message, look for the exact quote in other CLIENT messages
    if (!hit && allowCrossMessage) {
      for (const cm of clientMsgs) {
        const alt = verifyQuote(cm.text, ev.quote);
        if (alt) {
          msg = cm;
          hit = alt;
          break;
        }
      }
    }
    if (!msg || !hit) continue;
    const dedupeKey = `${msg.id}:${hit.start}:${hit.end}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({ messageId: msg.id, quote: hit.exact, start: hit.start, end: hit.end });
    if (out.length >= 5) break;
  }
  return out;
}

const maxMessageOrder = (evList, msgMap) =>
  evList.length ? Math.max(...evList.map((e) => msgMap.get(e.messageId)?.order ?? -1)) : -1;

const DEADLINE_CUE_RE = /\b(launch|deadline|deliver|delivery|live|ready|finish|complete|due|need\s+it\s+by|make\s+it|move\s+it|go\s+live)\b/i;
const DEADLINE_IGNORE_RE = /\b(opened|founded|established|event|meeting|invoice|started|created|born|went\s+live|old\s+site|last\s+\w+\s+delivered|was\s+delivered|delivery\s+to\s+customers|customer\s+delivery)\b|\b(?:do\s+not|don't|cannot|can't|won't|will\s+not|not)\s+(?:want\s+to\s+|able\s+to\s+)?(?:launch|deliver|go\s+live)\b/i;

function extractAllCalendarDates(text = '') {
  const found = [];
  for (const re of DATE_PATTERNS) {
    const gre = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    for (const m of String(text).matchAll(gre)) {
      if (!found.some((d) => datesEqual(d, m[0]))) found.push(m[0]);
    }
  }
  return found;
}

function recoverDeadlineFromMessages(messages = []) {
  const clientMsgs = [...messages].filter((m) => m && m.role === 'client').sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const foundByMsg = [];
  for (const m of clientMsgs) {
    const sentences = String(m.text || '').split(/(?<=[.!?\n])\s+/);
    const hits = [];
    for (const rawS of sentences) {
      const s = rawS.trim();
      if (!s || !DEADLINE_CUE_RE.test(s) || DEADLINE_IGNORE_RE.test(s)) continue;
      const dates = extractAllCalendarDates(s);
      if (!dates.length) continue;
      const v = verifyQuote(m.text, s);
      if (v) {
        for (const d of dates) {
          hits.push({ date: d, ev: { messageId: m.id, quote: v.exact, start: v.start, end: v.end } });
        }
      }
    }
    if (hits.length) foundByMsg.push({ msg: m, hits });
  }
  if (!foundByMsg.length) return null;
  const latest = foundByMsg[foundByMsg.length - 1];
  const uniqueLatestDates = [];
  for (const h of latest.hits) {
    if (!uniqueLatestDates.some((d) => datesEqual(d, h.date))) uniqueLatestDates.push(h.date);
  }
  const olderHistory = foundByMsg.slice(0, -1).map((entry) => ({
    value: entry.hits[entry.hits.length - 1].date,
    status: 'confirmed',
    evidence: [entry.hits[entry.hits.length - 1].ev],
  }));
  if (uniqueLatestDates.length > 1) {
    return {
      status: 'unclear',
      value: uniqueLatestDates[0],
      evidence: [latest.hits[0].ev],
      history: olderHistory,
      conflictDates: [uniqueLatestDates[0], uniqueLatestDates[1]],
      conflictMessageId: latest.msg.id,
    };
  }
  const chosen = latest.hits[latest.hits.length - 1];
  return {
    status: 'confirmed',
    value: chosen.date,
    evidence: [chosen.ev],
    history: olderHistory,
    conflictDates: null,
    conflictMessageId: null,
  };
}

const MONTHS = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATE_MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

function calendarDateKey(dateStr = '') {
  const s = dateStr.trim();
  let m = s.match(/\b((?:19|20)\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (m) return `${Number(m[1])}-${Number(m[2])}-${Number(m[3])}`;
  m = s.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b/);
  if (m) {
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    return `${y}-${Number(m[2])}-${Number(m[1])}`;
  }
  m = s.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTHS})(?:,?\\s+(\\d{2,4}))?\\b`, 'i'));
  if (m) {
    let y = m[3] ? Number(m[3]) : 0;
    if (y > 0 && y < 100) y += 2000;
    return `${y}-${DATE_MONTHS[m[2].toLowerCase()]}-${Number(m[1])}`;
  }
  m = s.match(new RegExp(`\\b(${MONTHS})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{2,4}))?\\b`, 'i'));
  if (m) {
    let y = m[3] ? Number(m[3]) : 0;
    if (y > 0 && y < 100) y += 2000;
    return `${y}-${DATE_MONTHS[m[1].toLowerCase()]}-${Number(m[2])}`;
  }
  return s.toLowerCase();
}

function datesEqual(a, b) {
  if (!a || !b) return false;
  return calendarDateKey(a) === calendarDateKey(b);
}

function findConflictingDeadlineDate(messages, usedOrder, currentValue, currentQuote) {
  const curDate = extractCalendarDate(`${currentValue || ''} ${currentQuote || ''}`);
  for (const m of messages) {
    if (m.role !== 'client' || m.order <= usedOrder) continue;
    const sentences = String(m.text || '').split(/(?<=[.!?\n])\s+/);
    for (const s of sentences) {
      if (!DEADLINE_CUE_RE.test(s)) continue;
      const d = extractCalendarDate(s);
      if (d && (!curDate || !datesEqual(curDate, d))) {
        return { oldDate: curDate || currentValue || currentQuote, newDate: d, messageId: m.id };
      }
    }
  }
  return null;
}

export function verifyThreadFields(messages, modelFields, vagueSpansByMsg = {}) {
  const msgMap = new Map((messages || []).map((m) => [m.id, m]));

  return FIELD_KEYS.map((key) => {
    const f = modelFields.find((x) => x.key === key);
    const base = { key, vagueTerms: [], demoted: false, edited: false, evidence: [], history: [] };
    let history = [];
    for (const h of f?.history || []) {
      if (!h || !h.value?.trim()) continue;
      const hEv = verifyEvidenceList(h.evidence, msgMap);
      if (!hEv.length) continue;
      const hRuled = applyStatusRules({ key, status: h.status || 'confirmed', value: h.value, evidence: hEv, quote: hEv[0].quote });
      history.push({ value: h.value, status: hRuled.status, evidence: hEv, ...(h.rejectedByUser ? { rejectedByUser: true } : {}) });
    }
    if (!f || f.status === 'missing') {
      if (key === 'deadline') {
        const rec = recoverDeadlineFromMessages(messages);
        if (rec) {
          const p = rec.evidence[0];
          const ruled = applyStatusRules({
            ...base,
            status: rec.status,
            value: rec.value,
            quote: p.quote,
            start: p.start,
            end: p.end,
            evidence: rec.evidence,
            history: rec.history,
            ...(rec.conflictDates ? { conflictDates: rec.conflictDates, conflictMessageId: rec.conflictMessageId } : {}),
          });
          return { ...ruled, aiStatus: ruled.status, aiValue: ruled.value };
        }
      }
      return { ...base, history, status: 'missing', value: '', quote: null, aiStatus: 'missing', aiValue: '' };
    }

    let value = f.value || '';
    let status = f.status;
    const rawEvidence = f.evidence?.length ? f.evidence : f.quote ? [{ messageId: messages[0]?.id, quote: f.quote }] : [];
    let evidence = verifyEvidenceList(rawEvidence, msgMap, key === 'deadline');

    // 3a: For deadline only, if main evidence spans multiple client messages, keep newest as main & move older to history.
    // For other fields, keep evidence from multiple messages together unless replaced in history.
    if (key === 'deadline' && evidence.length > 1) {
      const orders = new Set(evidence.map((e) => msgMap.get(e.messageId)?.order ?? 0));
      if (orders.size > 1) {
        const newestOrder = Math.max(...orders);
        const newestEv = evidence.filter((e) => msgMap.get(e.messageId)?.order === newestOrder);
        const olderEv = evidence.filter((e) => msgMap.get(e.messageId)?.order !== newestOrder);
        if (olderEv.length) {
          const olderVal = extractCalendarDate(olderEv[0].quote) || olderEv[0].quote;
          const newerVal = extractCalendarDate(newestEv[0].quote) || value;
          history.push({ value: olderVal, status, evidence: olderEv });
          evidence = newestEv;
          value = newerVal;
        }
      }
    }

    // Enforce latest client message wins in code against history, and remove duplicate evidence spans from history (1b: never empty evidence)
    if (history.length > 0 && evidence.length > 0) {
      history.sort((a, b) => maxMessageOrder(b.evidence, msgMap) - maxMessageOrder(a.evidence, msgMap));
      const topHistOrder = maxMessageOrder(history[0].evidence, msgMap);
      const curOrder = maxMessageOrder(evidence, msgMap);
      if (topHistOrder > curOrder) {
        const latest = history.shift();
        if (value.trim()) {
          history.unshift({ value, status, evidence });
        }
        evidence = latest.evidence;
        value = latest.value;
        status = latest.status;
      }
      const histSpans = new Set(history.flatMap((h) => h.evidence.map((e) => `${e.messageId}:${e.start}:${e.end}`)));
      const nonHistEvidence = evidence.filter((e) => !histSpans.has(`${e.messageId}:${e.start}:${e.end}`));
      if (nonHistEvidence.length > 0) {
        evidence = nonHistEvidence;
      } else {
        // 1b: Never let duplicate quote in history empty the evidence; keep in evidence and remove from history
        const evSpans = new Set(evidence.map((e) => `${e.messageId}:${e.start}:${e.end}`));
        history = history
          .map((h) => ({ ...h, evidence: (h.evidence || []).filter((e) => !evSpans.has(`${e.messageId}:${e.start}:${e.end}`)) }))
          .filter((h) => h.evidence.length > 0);
      }
    }

    if (key === 'deadline') {
      const rec = recoverDeadlineFromMessages(messages);
      const recOrder = rec ? maxMessageOrder(rec.evidence, msgMap) : -1;
      const curOrder = maxMessageOrder(evidence, msgMap);
      if (rec && (evidence.length === 0 || recOrder > curOrder)) {
        evidence = rec.evidence;
        value = rec.value;
        status = rec.status;
        for (const oh of rec.history) {
          if (!history.some((h) => datesEqual(h.value, oh.value))) history.push(oh);
        }
        if (rec.conflictDates) {
          const p = evidence[0];
          const ruled = applyStatusRules({
            ...base,
            status: 'unclear',
            value,
            quote: p.quote,
            start: p.start,
            end: p.end,
            evidence,
            history,
            conflictDates: rec.conflictDates,
            conflictMessageId: rec.conflictMessageId,
          });
          return { ...ruled, aiStatus: ruled.status, aiValue: ruled.value };
        }
      }
    }

    if (!evidence.length) {
      return { ...base, status: 'missing', value: '', quote: null, demoted: true, aiStatus: 'missing', aiValue: '' };
    }

    // 3b: If deadline uses an older message while a later client message has a conflicting calendar date with deadline cues
    let conflictDates = null;
    let conflictMessageId = null;
    if (key === 'deadline') {
      const usedOrder = maxMessageOrder(evidence, msgMap);
      const conflict = findConflictingDeadlineDate(messages, usedOrder, value, evidence[0].quote);
      if (conflict) {
        status = 'unclear';
        conflictDates = [conflict.oldDate, conflict.newDate];
        conflictMessageId = conflict.messageId;
      }
    }

    const vague = new Set();
    for (const ev of evidence) {
      const lowerExact = ev.quote.toLowerCase();
      for (const t of f.vagueTerms || []) {
        if (lowerExact.includes(String(t).toLowerCase())) vague.add(String(t).toLowerCase());
      }
      for (const s of vagueSpansByMsg[ev.messageId] || []) {
        if (s.start >= ev.start && s.end <= ev.end) vague.add(s.term);
      }
    }

    const primary = evidence[0];
    const ruled = applyStatusRules({
      ...base,
      status,
      value,
      quote: primary.quote,
      start: primary.start,
      end: primary.end,
      evidence,
      history,
      vagueTerms: [...vague],
      aiStatus: status,
      aiValue: value,
      ...(conflictDates ? { conflictDates, conflictMessageId } : {}),
    });
    return { ...ruled, aiStatus: ruled.status, aiValue: ruled.value };
  });
}

export function normaliseBrief(brief, lexicon = null) {
  const o = brief?.toObject ? brief.toObject() : { ...brief };
  const messages =
    Array.isArray(o.messages) && o.messages.length > 0
      ? o.messages
      : [{ id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: null, kind: 'request', text: o.requestText || '' }];

  const fields = (o.fields || []).map((f) => {
    const trimmed = (f.value || '').trim();
    let status = f.status;
    let value = f.value || '';
    if (status === 'missing' && trimmed) {
      status = 'unclear';
      value = trimmed;
    } else if (status === 'confirmed' && !trimmed) {
      status = 'missing';
      value = '';
    }
    const evidence =
      Array.isArray(f.evidence) && f.evidence.length > 0
        ? f.evidence
        : f.quote && status !== 'missing'
          ? [{ messageId: messages[0].id, quote: f.quote, start: f.start ?? 0, end: f.end ?? 0 }]
          : [];
    const history = Array.isArray(f.history) ? f.history : [];
    return { ...f, status, value, evidence, history };
  });

  let vagueSpansByMsg = o.vagueSpansByMsg && typeof o.vagueSpansByMsg === 'object' ? o.vagueSpansByMsg : null;
  if ((!vagueSpansByMsg || Object.keys(vagueSpansByMsg).length === 0) && Array.isArray(lexicon)) {
    vagueSpansByMsg = Object.fromEntries(messages.map((m) => [m.id, scanVague(m.text || '', lexicon)]));
  }

  return {
    ...o,
    messages,
    fields,
    answeredQuestions: Array.isArray(o.answeredQuestions) ? o.answeredQuestions : [],
    conflicts: Array.isArray(o.conflicts) ? o.conflicts : [],
    vagueSpansByMsg: vagueSpansByMsg || {},
    counts: countStatuses(fields),
  };
}

const conflictPairKey = (a, b) => {
  const ka = `${a.messageId}:${normalizeQuote(a.quote)}`;
  const kb = `${b.messageId}:${normalizeQuote(b.quote)}`;
  return ka < kb ? `${ka}||${kb}` : `${kb}||${ka}`;
};

const ONE_PAGE_RE = /\b(?:one|single|1)[\s-]?page\b/i;
const ONE_PAGE_DOC_RE = /\b(?:one|single|1)[\s-]?page\s+(?:brochure|document|pdf|summary|flyer|guide|sheet)\b/i;
const ONE_PAGE_REJECT_RE = /\b(?:not\s+(?:a\s+)?(?:one|single|1)[\s-]?page|instead\s+of\s+(?:a\s+)?(?:one|single|1)[\s-]?page|no\s+longer\s+(?:a\s+)?(?:one|single|1)[\s-]?page)\b/i;

const isOnePageConflict = (c) =>
  Boolean(c && (ONE_PAGE_RE.test(c.a?.quote || '') || ONE_PAGE_RE.test(c.b?.quote || '')));

function detectOnePageConflict(messages, fields) {
  const pagesField = fields.find((f) => f.key === 'pages');
  if (!pagesField || pagesField.status === 'missing' || !pagesField.evidence?.length) return null;

  const pagesQuote = pagesField.evidence.map((e) => e.quote).join(' ');
  if (/\bsections?\s*(?:for|like|:)/i.test(pagesQuote)) return null;

  const pagesWithoutOnePage = pagesQuote
    .replace(/\b(?:one|single|1)[\s-]?page(?:\s+(?:site|website|app|layout))?\b/gi, '')
    .replace(/\b(?:no|not(?:\s+a)?|without)\s+separate\s+(?:[\w-]+\s+){0,3}pages?\b/gi, '')
    .trim();
  const SEPARATE_PAGE_RE = /\b(?:a\s+)?separate\s+(?:[\w-]+\s+){0,3}pages?\b/i;
  const SEPARATE_PAGE_NEG_RE = /\b(?:no|not(?:\s+a)?|without)\s+separate\s+(?:[\w-]+\s+){0,3}pages?\b/i;
  if (!hasCountedOrMultiplePages(pagesWithoutOnePage) && !SEPARATE_PAGE_RE.test(pagesWithoutOnePage)) return null;

  const msgMap = new Map(messages.map((m) => [m.id, m]));
  const historyEvs = fields.flatMap((f) => (f.history || []).flatMap((h) => h.evidence || []));

  let onePageHit = null;
  for (const f of fields) {
    for (const ev of f.evidence || []) {
      if (ONE_PAGE_RE.test(ev.quote) && !ONE_PAGE_DOC_RE.test(ev.quote) && !ONE_PAGE_REJECT_RE.test(ev.quote) && !historyEvs.some((he) => spansOverlap(ev, he))) {
        onePageHit = ev;
        break;
      }
    }
    if (onePageHit) break;
  }
  if (!onePageHit) {
    for (const m of messages) {
      if (m.role !== 'client') continue;
      if (ONE_PAGE_REJECT_RE.test(m.text)) continue;
      const match = m.text.match(/[^.!?\n]*\b(?:one|single|1)[\s-]?page\b[^.!?\n]*/i);
      if (match && !ONE_PAGE_DOC_RE.test(match[0])) {
        const hit = verifyQuote(m.text, match[0].trim());
        if (hit) {
          const cand = { messageId: m.id, quote: hit.exact, start: hit.start, end: hit.end };
          if (!historyEvs.some((he) => spansOverlap(cand, he))) {
            onePageHit = cand;
            break;
          }
        }
      }
    }
  }
  if (!onePageHit) return null;

  // Finding 2: if a later client message explicitly rejects one-page ("not one page", "instead of one page", "no longer one page"), do not flag
  const hitOrder = msgMap.get(onePageHit.messageId)?.order ?? 0;
  if (messages.some((m) => m.role === 'client' && m.order > hitOrder && ONE_PAGE_REJECT_RE.test(m.text))) {
    return null;
  }

  const multiEv =
    pagesField.evidence.find((e) => {
      if (SEPARATE_PAGE_NEG_RE.test(e.quote)) return false;
      const stripped = e.quote
        .replace(/\b(?:one|single|1)[\s-]?page(?:\s+(?:site|website|app|layout))?\b/gi, '')
        .replace(SEPARATE_PAGE_NEG_RE, '');
      return hasCountedOrMultiplePages(stripped) || SEPARATE_PAGE_RE.test(stripped);
    }) || pagesField.evidence[0];
  if (!multiEv || normalizeQuote(onePageHit.quote) === normalizeQuote(multiEv.quote)) return null;
  if (msgMap.get(onePageHit.messageId)?.role !== 'client' || msgMap.get(multiEv.messageId)?.role !== 'client') return null;

  return {
    fieldKeys: ['deliverable', 'pages'],
    explanation: 'The request mentions a one-page site while also listing multiple separate pages.',
    a: onePageHit,
    b: multiEv,
    question: 'Should this be a single one-page site with sections, or a multi-page website with separate pages?',
  };
}

export function verifyConflicts(messages, modelConflicts = [], fields = [], existingConflicts = []) {
  const msgMap = new Map((messages || []).map((m) => [m.id, m]));
  const historyEvs = (fields || []).flatMap((f) => (f.history || []).flatMap((h) => h.evidence || []));

  const allExisting = (existingConflicts || []).filter((c) => c.a?.quote && c.b?.quote);
  const maxExistingOrder = (ec) => Math.max(msgMap.get(ec.a?.messageId)?.order ?? 0, msgMap.get(ec.b?.messageId)?.order ?? 0);

  // Finding 4: monotonic unique IDs above any existing conflict IDs
  let nextNum = 0;
  for (const ec of existingConflicts || []) {
    const m = String(ec.id || '').match(/^c(\d+)$/);
    if (m) nextNum = Math.max(nextNum, Number(m[1]));
  }

  const out = [];

  const isSameAsExisting = (c) =>
    allExisting.some((ec) => {
      const bothOverlap =
        (spansOverlap(c.a, ec.a) && spansOverlap(c.b, ec.b)) ||
        (spansOverlap(c.a, ec.b) && spansOverlap(c.b, ec.a));
      if (bothOverlap) return true;
      if (isOnePageConflict(c) && isOnePageConflict(ec)) {
        const newMaxOrder = Math.max(msgMap.get(c.a.messageId)?.order ?? 0, msgMap.get(c.b.messageId)?.order ?? 0);
        if (ec.status === 'open' || newMaxOrder <= maxExistingOrder(ec)) return true;
      }
      return false;
    });

  const isDuplicateInOut = (c) =>
    out.some(
      (oc) =>
        (spansOverlap(c.a, oc.a) && spansOverlap(c.b, oc.b)) ||
        (spansOverlap(c.a, oc.b) && spansOverlap(c.b, oc.a)),
    );

  const tryAdd = (c) => {
    if (!c?.a?.messageId || !c?.a?.quote || !c?.b?.messageId || !c?.b?.quote) return;
    const ma = msgMap.get(c.a.messageId);
    const mb = msgMap.get(c.b.messageId);
    if (!ma || !mb || ma.role !== 'client' || mb.role !== 'client') return;
    const ha = verifyQuote(ma.text, c.a.quote);
    const hb = verifyQuote(mb.text, c.b.quote);
    if (!ha || !hb) return;

    const a = { messageId: ma.id, quote: ha.exact, start: ha.start, end: ha.end };
    const b = { messageId: mb.id, quote: hb.exact, start: hb.start, end: hb.end };

    if (ma.id === mb.id && spansOverlap(a, b)) return;
    if (ONE_PAGE_REJECT_RE.test(a.quote) || ONE_PAGE_REJECT_RE.test(b.quote)) return;
    // Finding 1: compare against history by message and overlapping positions
    if (historyEvs.some((he) => spansOverlap(a, he)) || historyEvs.some((he) => spansOverlap(b, he))) return;
    if (isSameAsExisting({ a, b }) || isDuplicateInOut({ a, b })) return;

    const fieldKeys = (Array.isArray(c.fieldKeys) ? c.fieldKeys : []).filter((k) => FIELD_KEYS.includes(k));
    out.push({
      id: `c${++nextNum}`,
      fieldKeys: fieldKeys.length ? fieldKeys : ['pages'],
      explanation: String(c.explanation || 'Two parts of the request disagree with each other.').trim(),
      a,
      b,
      question: String(c.question || 'Could you clarify which of these two requirements we should follow?').trim(),
      status: 'open',
      decidedByUser: false,
      previousFieldStates: {},
    });
  };

  for (const c of modelConflicts || []) {
    if (out.length >= 5) break;
    tryAdd(c);
  }

  if (out.length < 5) {
    const det = detectOnePageConflict(messages, fields);
    if (det) {
      const alreadyCoversOnePage = out.some(
        (c) => (c.fieldKeys.includes('pages') || c.fieldKeys.includes('deliverable')) && isOnePageConflict(c),
      );
      if (!alreadyCoversOnePage) tryAdd(det);
    }
  }

  return out.slice(0, 5);
}

export const getActiveQuestions = (questions = [], fields = []) =>
  questions.filter((q) => !q.resolved && fields.find((f) => f.key === q.key)?.status !== 'confirmed');

export function appendReplyMessages(existingMessages = [], replyInput = '') {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const existingSet = new Set(existingMessages.map((m) => norm(m.text)));
  const roleBySender = new Map();
  for (const m of existingMessages) {
    if (m.sender && m.role) roleBySender.set(m.sender.trim().toLowerCase(), m.role);
  }

  let candidates;
  if (Array.isArray(replyInput)) {
    candidates = replyInput.map((m) => ({
      sender: m.sender || 'Client',
      role: m.role || roleBySender.get(String(m.sender || '').trim().toLowerCase()) || 'client',
      sentAt: m.sentAt ?? null,
      kind: 'reply',
      text: String(m.text || '').trim(),
    }));
  } else {
    const parsed = parseThread(replyInput);
    candidates =
      parsed.length > 1
        ? parsed.map((m) => ({
            ...m,
            role: roleBySender.get(String(m.sender || '').trim().toLowerCase()) || m.role || 'client',
          }))
        : [{ sender: 'Client', role: 'client', sentAt: null, kind: 'reply', text: String(replyInput || '').trim() }];
  }

  const fresh = candidates.filter((m) => m.text && !existingSet.has(norm(m.text)));
  if (fresh.length === 0) {
    return { duplicate: true, messages: existingMessages, addedIds: [] };
  }

  const base = existingMessages.length;
  const added = fresh.map((m, i) => ({
    id: `m${base + i + 1}`,
    order: base + i,
    sender: m.sender || 'Client',
    role: m.role || 'client',
    sentAt: m.sentAt ?? null,
    kind: 'reply',
    text: m.text,
  }));

  return {
    duplicate: false,
    messages: [...existingMessages, ...added],
    addedIds: added.map((m) => m.id),
  };
}

export function mergeReply(previousBrief, newResult, addedIds = [], settings = DEFAULT_SETTINGS) {
  const addedSet = new Set(addedIds);
  const prevFields = previousBrief.fields || [];
  const nextFields = newResult.fields || [];

  let settled = 0;
  let changed = 0;
  const changedKeys = [];

  const fields = FIELD_KEYS.map((key) => {
    const prev = prevFields.find((f) => f.key === key) || {
      key, status: 'missing', value: '', quote: null, evidence: [], history: [], vagueTerms: [], demoted: false, edited: false, aiStatus: 'missing', aiValue: '', pendingClientUpdate: null,
    };
    const next = nextFields.find((f) => f.key === key);
    const touchedByReply =
      next &&
      (next.status !== 'missing' || !!next.conflictMessageId) &&
      ((next.evidence || []).some((ev) => (addedSet.size ? addedSet.has(ev.messageId) : true)) ||
        (next.conflictMessageId && addedSet.has(next.conflictMessageId)));

    if (!touchedByReply) {
      return prev;
    }

    if (prev.edited) {
      return {
        ...prev,
        pendingClientUpdate: {
          value: next.value,
          status: next.status,
          evidence: next.evidence || [],
          history: next.history || [],
        },
      };
    }

    let history = Array.isArray(next.history) ? [...next.history] : [];
    const nextEvKeys = new Set((next.evidence || []).map((e) => `${e.messageId}:${e.start}:${e.end}`));
    const prevEvStillPresent = (prev.evidence || []).some(
      (e) => nextEvKeys.has(`${e.messageId}:${e.start}:${e.end}`) || (next.evidence || []).some((ne) => ne.quote === e.quote),
    );

    // Bug 3: For features, keep non-replaced evidence/values from earlier messages and move only the replaced provider/category to Earlier
    let evidence = next.evidence || [];
    let finalValue = next.value;
    let finalStatus = next.status;
    if (key === 'features' && prev.status !== 'missing' && (prev.evidence || []).length > 0 && !prevEvStillPresent) {
      const catOf = (txt) => FEATURE_CATEGORIES.filter((c) => c.categoryPattern.test(txt || '') || c.providers.some((p) => new RegExp(`\\b${p}\\b`, 'i').test(txt || ''))).map((c) => c.category);
      const nextCats = new Set(evidence.flatMap((e) => catOf(e.quote)));
      const keptPrevEv = [];
      const replacedPrevEv = [];
      for (const pe of prev.evidence || []) {
        const peCats = catOf(pe.quote);
        if (peCats.some((c) => nextCats.has(c))) replacedPrevEv.push(pe);
        else keptPrevEv.push(pe);
      }
      if (keptPrevEv.length > 0) {
        evidence = [...keptPrevEv, ...evidence].slice(0, 5);
        for (const rpe of replacedPrevEv) {
          if (!history.some((h) => (h.evidence || []).some((he) => he.quote === rpe.quote))) {
            history.push({ value: rpe.quote, status: prev.status, evidence: [rpe] });
          }
        }
        // Preserve non-replaced feature names from prev.value alongside new features
        const replacedProviders = FEATURE_CATEGORIES.filter((c) => nextCats.has(c.category)).flatMap((c) => [...c.providers, ...(c.caseSensitiveProviders || [])]);
        const prevParts = String(prev.value || '')
          .split(/[,;\n]+/)
          .map((s) => s.trim())
          .filter((s) => s && !replacedProviders.some((p) => new RegExp(`\\b${p}\\b`, 'i').test(s)));
        const nextParts = String(next.value || '')
          .split(/[,;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        const mergedParts = [...prevParts];
        for (const np of nextParts) {
          if (!mergedParts.some((mp) => mp.toLowerCase() === np.toLowerCase())) mergedParts.push(np);
        }
        if (mergedParts.length) {
          finalValue = mergedParts.join(', ');
          const hasVague = (next.vagueTerms || []).length > 0;
          const nextHasNamedProvider = FEATURE_CATEGORIES.some((c) =>
            c.providers.some((p) => new RegExp(`\\b${p}\\b`, 'i').test(finalValue)) ||
            (c.caseSensitiveProviders || []).some((p) => new RegExp(`\\b${p}\\b`).test(finalValue)),
          );
          const candidateStatus = prev.status === 'confirmed' && !hasVague && nextHasNamedProvider ? 'confirmed' : next.status;
          finalStatus = applyStatusRules({ ...next, status: candidateStatus, value: finalValue, evidence }).status;
        }
      } else if (prev.value?.trim()) {
        if (!history.some((h) => h.value === prev.value)) {
          history.push({ value: prev.value, status: prev.status, evidence: prev.evidence });
        }
      }
    } else if (prev.status !== 'missing' && prev.value?.trim() && (prev.evidence || []).length > 0 && !prevEvStillPresent) {
      // Add to history only when old evidence is no longer in new evidence (replaced, not added to)
      const alreadyInHist = history.some((h) => h.value === prev.value);
      if (!alreadyInHist) {
        history.push({ value: prev.value, status: prev.status, evidence: prev.evidence });
      }
    }
    const histSpans = new Set(history.flatMap((h) => (h.evidence || []).map((e) => `${e.messageId}:${e.start}:${e.end}`)));
    evidence = evidence.filter((e) => !histSpans.has(`${e.messageId}:${e.start}:${e.end}`));

    if (prev.status !== 'confirmed' && finalStatus === 'confirmed') {
      settled++;
      changedKeys.push(key);
    } else if (prev.value !== finalValue || prev.status !== finalStatus) {
      changed++;
      changedKeys.push(key);
    }

    return {
      ...next,
      value: finalValue,
      status: finalStatus,
      aiValue: finalValue,
      aiStatus: finalStatus,
      evidence,
      history,
      quote: evidence[0]?.quote || next.quote || null,
      start: evidence[0]?.start ?? next.start,
      end: evidence[0]?.end ?? next.end,
      pendingClientUpdate: null,
    };
  });

  const changedSet = new Set(changedKeys);
  const prevOpen = previousBrief.questions || [];
  const openMap = new Map(prevOpen.map((q) => [q.key, q]));

  // Update or reopen existing answeredQuestions
  let answeredQuestions = (Array.isArray(previousBrief.answeredQuestions) ? previousBrief.answeredQuestions : [])
    .map((a) => {
      const mf = fields.find((f) => f.key === a.key);
      if (!mf || mf.status !== 'confirmed') return null; // became open again -> move back to open
      if (changedSet.has(a.key)) {
        const replyEv = (mf.evidence || []).find((ev) => addedSet.has(ev.messageId));
        return { ...a, answer: replyEv?.quote || mf.evidence?.[0]?.quote || mf.value, messageId: replyEv?.messageId || mf.evidence?.[0]?.messageId || null };
      }
      return a;
    })
    .filter(Boolean);
  const answeredKeys = new Set(answeredQuestions.map((a) => a.key));

  // Add to answeredQuestions only if the client's reply settled it (not user-typed)
  for (const q of prevOpen) {
    const mf = fields.find((f) => f.key === q.key);
    if (mf?.status === 'confirmed' && changedSet.has(q.key) && !answeredKeys.has(q.key)) {
      const replyEv = (mf.evidence || []).find((ev) => addedSet.has(ev.messageId));
      answeredQuestions.push({
        key: q.key,
        text: q.text,
        answer: replyEv?.quote || mf.evidence?.[0]?.quote || mf.value,
        messageId: replyEv?.messageId || mf.evidence?.[0]?.messageId || null,
      });
      answeredKeys.add(q.key);
      openMap.delete(q.key);
    }
  }

  const ranked = rankQuestions(fields, newResult.questions || [], settings, FIELD_LABELS);
  const questions = ranked.map((rq) => {
    const existing = openMap.get(rq.key);
    if (existing) {
      return { ...rq, text: existing.text, resolved: !!existing.resolved };
    }
    return rq;
  });

  // 4.8: Merge conflicts — keep dismissed/resolved conflicts, keep open conflicts if reply didn't settle them, restore settled fields
  const prevConflicts = Array.isArray(previousBrief.conflicts) ? previousBrief.conflicts : [];
  const replyMsgs = (newResult.messages || previousBrief.messages || []).filter((m) => addedSet.has(m.id));
  const replyRejectsOnePage = replyMsgs.some((m) => m.role === 'client' && ONE_PAGE_REJECT_RE.test(m.text));

  const keptConflicts = [];
  const settledConflicts = [];
  for (const pc of prevConflicts) {
    if (pc.status !== 'open') {
      // Bug 2: If user previously chose First (one-page) and a new client reply rejects one-page, reply wins
      if (pc.status === 'first' && isOnePageConflict(pc) && replyRejectsOnePage) {
        const pf = fields.find((f) => f.key === 'pages');
        if (pf && !pf.edited) {
          const onePageSide = ONE_PAGE_RE.test(pc.a?.quote || '') ? pc.a : pc.b;
          const sepSide = ONE_PAGE_RE.test(pc.a?.quote || '') ? pc.b : pc.a;
          const prevSnap = pc.previousFieldStates?.pages;
          const prevSepEvs = (prevSnap?.evidence || []).filter((e) => !ONE_PAGE_RE.test(e.quote || ''));
          const replyEvs = (pf.evidence || []).filter((e) => !ONE_PAGE_RE.test(e.quote || ''));
          const restoredEvs = [];
          const seenEv = new Set();
          for (const ev of [...prevSepEvs, sepSide, ...replyEvs]) {
            if (!ev?.quote) continue;
            const k = `${ev.messageId}:${ev.start}:${ev.end}`;
            if (!seenEv.has(k)) {
              seenEv.add(k);
              restoredEvs.push(ev);
            }
          }
          const nextHist = (pf.history || []).filter((h) => !h.rejectedByUser);
          if (!nextHist.some((h) => /one-page/i.test(h.value || ''))) {
            nextHist.push({ value: 'One-page site', status: 'confirmed', evidence: onePageSide ? [onePageSide] : [] });
          }
          const cleanedPrevVal = String(prevSnap?.value || '')
            .replace(/\b(?:a\s+)?(?:simple\s+)?(?:one|single|1)[\s-]?page(?:\s+(?:site|website|app|layout))?\b/gi, '')
            .replace(/^[\s,;:-]+|[\s,;:-]+$/g, '')
            .replace(/\s*,\s*,+\s*/g, ', ')
            .trim();
          const newVal = cleanedPrevVal || restoredEvs.map((e) => e.quote).join(', ');
          const ruled = applyStatusRules({ ...pf, status: 'confirmed', value: newVal, evidence: restoredEvs, quote: restoredEvs[0]?.quote || null });
          pf.value = newVal;
          pf.status = ruled.status;
          pf.aiValue = newVal;
          pf.aiStatus = ruled.status;
          pf.evidence = restoredEvs;
          pf.history = nextHist;
          pf.quote = restoredEvs[0]?.quote || null;
          pf.start = restoredEvs[0]?.start;
          pf.end = restoredEvs[0]?.end;
          if (!changedKeys.includes('pages')) {
            changed++;
            changedKeys.push('pages');
          }
        }
        keptConflicts.push({ ...pc, status: 'dismissed', decidedByUser: false, settledByReply: true });
        continue;
      }
      keptConflicts.push(pc);
      continue;
    }
    const anySettledByReply = (pc.fieldKeys || []).some((k) => changedSet.has(k) && fields.find((f) => f.key === k)?.status === 'confirmed');
    const onePageSettled = isOnePageConflict(pc) && replyRejectsOnePage;
    if (!anySettledByReply && !onePageSettled) {
      keptConflicts.push(pc);
    } else {
      settledConflicts.push(pc);
    }
  }

  // If a new client reply rejects one-page, ensure Pages has no "one-page" phrase or one-page evidence (for open, first, or second)
  if (replyRejectsOnePage) {
    const pf = fields.find((f) => f.key === 'pages');
    if (pf && !pf.edited && (ONE_PAGE_RE.test(pf.value || '') || (pf.evidence || []).some((e) => ONE_PAGE_RE.test(e.quote || '') && !ONE_PAGE_REJECT_RE.test(e.quote || '')))) {
      const removedEvs = (pf.evidence || []).filter((e) => ONE_PAGE_RE.test(e.quote || '') && !ONE_PAGE_REJECT_RE.test(e.quote || ''));
      pf.evidence = (pf.evidence || []).filter((e) => !(ONE_PAGE_RE.test(e.quote || '') && !ONE_PAGE_REJECT_RE.test(e.quote || '')));
      if (removedEvs.length && !(pf.history || []).some((h) => /one-page/i.test(h.value || ''))) {
        pf.history = [...(pf.history || []), { value: pf.value || 'One-page site', status: pf.status, evidence: removedEvs }];
      }
      const cleaned = String(pf.value || '')
        .replace(/\b(?:a\s+)?(?:simple\s+)?(?:one|single|1)[\s-]?page(?:\s+(?:site|website|app|layout))?\b/gi, '')
        .replace(/^[\s,;:-]+|[\s,;:-]+$/g, '')
        .replace(/\s*,\s*,+\s*/g, ', ')
        .trim();
      const newVal = cleaned || pf.evidence.map((e) => e.quote).join(', ');
      const ruled = applyStatusRules({ ...pf, status: newVal ? 'confirmed' : 'missing', value: newVal, evidence: pf.evidence, quote: pf.evidence[0]?.quote || null });
      pf.value = newVal;
      pf.status = newVal ? ruled.status : 'missing';
      pf.aiValue = pf.value;
      pf.aiStatus = pf.status;
      pf.quote = pf.evidence[0]?.quote || null;
      pf.start = pf.evidence[0]?.start;
      pf.end = pf.evidence[0]?.end;
      if (!changedKeys.includes('pages')) {
        changed++;
        changedKeys.push('pages');
      }
    }
  }

  // Finding 4 (new): restore pre-conflict status for fields of a removed conflict that the reply did not change
  for (const sc of settledConflicts) {
    for (const k of sc.fieldKeys || []) {
      if (changedSet.has(k)) continue;
      const f = fields.find((x) => x.key === k);
      if (!f || f.edited) continue;
      const stillInOpen = keptConflicts.some((kc) => kc.status === 'open' && (kc.fieldKeys || []).includes(k));
      if (!stillInOpen && sc.previousFieldStates?.[k]?.status) {
        f.status = sc.previousFieldStates[k].status;
        f.aiStatus = f.status;
      }
    }
  }

  const newConflicts = verifyConflicts(
    newResult.messages || previousBrief.messages || [],
    newResult.conflicts || [],
    fields,
    [...keptConflicts, ...settledConflicts],
  );
  const mergedConflicts = [...keptConflicts, ...newConflicts].slice(0, 5);
  const decidedConflicts = mergedConflicts.filter((c) => c.status !== 'open');

  const applied = applyConflictEffects(fields, mergedConflicts, questions.filter((q) => !decidedConflicts.some((dc) => isContradictionQuestion(q, dc))), settings);
  const finalFields = applied.fields;
  const finalQuestions = applied.questions
    .filter((rq) => !decidedConflicts.some((dc) => isContradictionQuestion(rq, dc)))
    .map((rq) => {
      const existing = openMap.get(rq.key);
      return existing && !decidedConflicts.some((dc) => isContradictionQuestion(existing, dc))
        ? { ...rq, text: existing.text, resolved: !!existing.resolved }
        : rq;
    });

  const counts = countStatuses(finalFields);
  return {
    messages: newResult.messages || previousBrief.messages || [],
    fields: finalFields,
    questions: finalQuestions,
    answeredQuestions,
    conflicts: applied.conflicts,
    vagueSpansByMsg: newResult.vagueSpansByMsg || previousBrief.vagueSpansByMsg || {},
    counts,
    model: newResult.model || previousBrief.model,
    summary: {
      settled,
      changed,
      openQuestions: getActiveQuestions(finalQuestions, finalFields).length,
      allConfirmed: finalFields.every((f) => f.status === 'confirmed'),
      changedKeys,
    },
  };
}

export const isEmptyBrief = (fields) => !fields?.length || fields.every((f) => f.status === 'missing');

export function buildBriefTitle(text, fields, maxLen = 60) {
  const deliv = fields?.find((f) => f.key === 'deliverable');
  let candidate = deliv && deliv.status !== 'missing' && deliv.value?.trim() ? deliv.value.trim() : '';

  if (!candidate) {
    const lines = String(text || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !/^(from|date|to|cc|bcc|sent|subject)\s*:/i.test(l));
    let joined = lines.join(' ').replace(/\s+/g, ' ').trim();
    joined = joined.replace(/^(?:(?:hi|hello|hey|dear(?:\s+team|\s+all)?|good\s+(?:morning|afternoon|evening))\b[\s,!.:]*)+/i, '').trim();
    const sentMatch = joined.match(/^(.+?[.!?])(?:\s|$)/);
    candidate = sentMatch ? sentMatch[1].trim() : joined;
  }

  candidate = candidate.replace(/\s+/g, ' ').trim();
  if (!candidate) return 'Untitled brief';
  if (candidate.length <= maxLen) return candidate;

  const sliced = candidate.slice(0, maxLen);
  const space = sliced.lastIndexOf(' ');
  const cut = space > 0 ? sliced.slice(0, space) : sliced;
  return cut.replace(/[,;:\-\s]+$/, '') || sliced;
}
