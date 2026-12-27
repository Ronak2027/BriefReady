import { AppSetting, LexiconTerm } from '../models/index.js';
import { DEFAULT_SETTINGS, FEATURE_CATEGORIES, FIELD_KEYS, FIELD_LABELS } from '../config/index.js';
import { normalizeWithMap, normalizeQuote } from '../utils/index.js';
import { parseThread } from './thread.js';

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

/** Rules that can only LOWER a field status, never raise it. */
const MONTHS = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATE_PATTERNS = [
  /\b(?:19|20)\d{2}[-/](?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01])\b/,
  /\b(?:0?[1-9]|[12]\d|3[01])[/-](?:0?[1-9]|1[0-2])[/-](?:19|20)?\d{2}\b/,
  /\b(?:0?[1-9]|[12]\d|3[01])\.(?:0?[1-9]|1[0-2])\.(?:19|20)\d{2}\b/,
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTHS}(?:,?\\s+\\d{2,4})?\\b`, 'i'),
  new RegExp(`\\b${MONTHS}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{2,4})?\\b`, 'i'),
];

function extractCalendarDate(text = '') {
  for (const re of DATE_PATTERNS) {
    const m = text.match(re);
    if (m) return m[0];
  }
  return null;
}

function hasRealCalendarDate(text = '') {
  return DATE_PATTERNS.some((re) => re.test(text));
}

function hasUnspecifiedFeatureCategory(text = '') {
  for (const entry of FEATURE_CATEGORIES) {
    if (!entry.categoryPattern.test(text)) continue;
    const hasProvider =
      entry.providers.some((p) => new RegExp(`\\b${esc(p)}\\b`, 'i').test(text)) ||
      (entry.caseSensitiveProviders || []).some((p) => new RegExp(`\\b${esc(p)}\\b`).test(text));
    if (!hasProvider) return true;
  }
  return false;
}

function hasCountedOrMultiplePages(text = '') {
  if (/\b(?:\d+|one|single|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)[\s-]+(?:pages?|page|screens?|screen|views?|view|tabs?)\b/i.test(text)) {
    return true;
  }
  // A singular "page" without a count or list (e.g. "a clean, modern page") is not multiple pages
  if (/\bpage\b/i.test(text) && !/\bpages\b/i.test(text) && !/\band\b/i.test(text)) {
    return false;
  }
  const cleaned = text
    .replace(/\b(?:some|a\s+few|few|several|multiple|standard|basic|main|key|core|other)\s+(?:pages?|screens?|views?)\b/gi, '')
    .replace(/\b(?:pages?|screens?|views?|etc\.?)\b/gi, '');
  const parts = cleaned
    .split(/[,/&+\n]|\band\b|\bplus\b/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  return parts.length >= 2;
}

export function applyStatusRules(field) {
  if (!field || field.status === 'missing') return field;
  if (field.status !== 'confirmed') return field;

  const allQuotes = [
    ...(Array.isArray(field.evidence) ? field.evidence.map((e) => e?.quote || '') : []),
    field.quote || '',
  ]
    .filter(Boolean)
    .join(' ');

  if (!field.value || !field.value.trim()) {
    return { ...field, status: allQuotes ? 'unclear' : 'missing' };
  }
  if (field.key === 'deadline' && !hasRealCalendarDate(allQuotes)) {
    return { ...field, status: 'unclear' };
  }
  if (field.key === 'features' && hasUnspecifiedFeatureCategory(`${allQuotes} ${field.value || ''}`)) {
    return { ...field, status: 'unclear' };
  }
  if (field.key === 'pages' && !hasCountedOrMultiplePages(`${allQuotes} ${field.value || ''}`)) {
    return { ...field, status: 'unclear' };
  }
  return field;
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

function verifyEvidenceList(rawEvidence, msgMap) {
  const seen = new Set();
  const out = [];
  for (const ev of rawEvidence || []) {
    if (!ev || !ev.messageId || !ev.quote) continue;
    const msg = msgMap.get(ev.messageId);
    if (!msg || msg.role !== 'client') continue; // only client messages can be evidence
    const hit = verifyQuote(msg.text, ev.quote);
    if (!hit) continue;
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

const DEADLINE_CUE_RE = /\b(launch|deadline|deliver|delivery|live|make\s+it|move\s+it|go\s+live)\b/i;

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
    if (!f || f.status === 'missing') {
      return { ...base, status: 'missing', value: '', quote: null, aiStatus: 'missing', aiValue: '' };
    }

    let value = f.value || '';
    let status = f.status;
    const rawEvidence = f.evidence?.length ? f.evidence : f.quote ? [{ messageId: messages[0]?.id, quote: f.quote }] : [];
    let evidence = verifyEvidenceList(rawEvidence, msgMap);

    let history = [];
    for (const h of f.history || []) {
      if (!h || !h.value?.trim()) continue;
      const hEv = verifyEvidenceList(h.evidence, msgMap);
      if (!hEv.length) continue;
      const hRuled = applyStatusRules({ key, status: h.status || 'confirmed', value: h.value, evidence: hEv, quote: hEv[0].quote });
      history.push({ value: h.value, status: hRuled.status, evidence: hEv });
    }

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

    // Enforce latest client message wins in code against history, and strip any history quotes from current evidence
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
      evidence = evidence.filter((e) => !histSpans.has(`${e.messageId}:${e.start}:${e.end}`));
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

function detectOnePageConflict(messages, fields) {
  const pagesField = fields.find((f) => f.key === 'pages');
  if (!pagesField || pagesField.status === 'missing' || !pagesField.evidence?.length) return null;

  const pagesQuote = pagesField.evidence.map((e) => e.quote).join(' ');
  if (/\bsections?\s*(?:for|like|:)/i.test(pagesQuote)) return null;

  const pagesWithoutOnePage = pagesQuote.replace(/\b(?:one|single|1)[\s-]?page(?:\s+(?:site|website|app|layout))?\b/gi, '').trim();
  if (!hasCountedOrMultiplePages(pagesWithoutOnePage)) return null;

  const msgMap = new Map(messages.map((m) => [m.id, m]));
  const historySpans = new Set(
    fields.flatMap((f) => (f.history || []).flatMap((h) => (h.evidence || []).map((e) => `${e.messageId}:${e.start}:${e.end}`))),
  );

  let onePageHit = null;
  // Prefer deliverable/pages/features current evidence first, then scan client messages
  for (const f of fields) {
    for (const ev of f.evidence || []) {
      if (ONE_PAGE_RE.test(ev.quote) && !ONE_PAGE_DOC_RE.test(ev.quote)) {
        onePageHit = ev;
        break;
      }
    }
    if (onePageHit) break;
  }
  if (!onePageHit) {
    for (const m of messages) {
      if (m.role !== 'client') continue;
      const match = m.text.match(/[^.!?\n]*\b(?:one|single|1)[\s-]?page\b[^.!?\n]*/i);
      if (match && !ONE_PAGE_DOC_RE.test(match[0])) {
        const hit = verifyQuote(m.text, match[0].trim());
        if (hit && !historySpans.has(`${m.id}:${hit.start}:${hit.end}`)) {
          onePageHit = { messageId: m.id, quote: hit.exact, start: hit.start, end: hit.end };
          break;
        }
      }
    }
  }
  if (!onePageHit) return null;

  const multiEv = pagesField.evidence.find((e) => hasCountedOrMultiplePages(e.quote.replace(/\b(?:one|single|1)[\s-]?page(?:\s+(?:site|website|app|layout))?\b/gi, ''))) || pagesField.evidence[0];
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
  const historySpans = new Set(
    (fields || []).flatMap((f) => (f.history || []).flatMap((h) => (h.evidence || []).map((e) => `${e.messageId}:${normalizeQuote(e.quote)}`))),
  );
  const blockedPairs = new Set(
    (existingConflicts || [])
      .filter((c) => c.status !== 'open' && c.a?.quote && c.b?.quote)
      .map((c) => conflictPairKey(c.a, c.b)),
  );
  const seenPairs = new Set();
  const out = [];

  const tryAdd = (c) => {
    if (!c?.a?.messageId || !c?.a?.quote || !c?.b?.messageId || !c?.b?.quote) return;
    const ma = msgMap.get(c.a.messageId);
    const mb = msgMap.get(c.b.messageId);
    if (!ma || !mb || ma.role !== 'client' || mb.role !== 'client') return;
    const ha = verifyQuote(ma.text, c.a.quote);
    const hb = verifyQuote(mb.text, c.b.quote);
    if (!ha || !hb) return;
    if (normalizeQuote(ha.exact) === normalizeQuote(hb.exact) && ma.id === mb.id) return;
    if (historySpans.has(`${ma.id}:${normalizeQuote(ha.exact)}`) || historySpans.has(`${mb.id}:${normalizeQuote(hb.exact)}`)) return;

    const a = { messageId: ma.id, quote: ha.exact, start: ha.start, end: ha.end };
    const b = { messageId: mb.id, quote: hb.exact, start: hb.start, end: hb.end };
    const pk = conflictPairKey(a, b);
    if (blockedPairs.has(pk) || seenPairs.has(pk)) return;
    seenPairs.add(pk);

    const fieldKeys = (Array.isArray(c.fieldKeys) ? c.fieldKeys : []).filter((k) => FIELD_KEYS.includes(k));
    out.push({
      id: `c${out.length + 1}`,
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
      // Avoid duplicating if an existing verified conflict already flags pages/deliverable with one-page
      const alreadyCoversOnePage = out.some(
        (c) => (c.fieldKeys.includes('pages') || c.fieldKeys.includes('deliverable')) && (ONE_PAGE_RE.test(c.a.quote) || ONE_PAGE_RE.test(c.b.quote)),
      );
      if (!alreadyCoversOnePage) tryAdd(det);
    }
  }

  return out.slice(0, 5);
}

export function applyConflictEffects(fields, conflicts, modelQuestions = [], settings = DEFAULT_SETTINGS) {
  const openConflicts = (conflicts || []).filter((c) => c.status === 'open');
  const nextFields = (fields || []).map((f) => ({ ...f }));
  const extraQuestions = [...(modelQuestions || [])];

  for (const c of openConflicts) {
    const affectedKeys = new Set(c.fieldKeys || []);
    for (const f of nextFields) {
      if ((f.evidence || []).some((e) => (e.messageId === c.a.messageId && e.start === c.a.start) || (e.messageId === c.b.messageId && e.start === c.b.start))) {
        affectedKeys.add(f.key);
      }
    }
    const prevStates = { ...(c.previousFieldStates || {}) };
    for (const k of affectedKeys) {
      const f = nextFields.find((x) => x.key === k);
      if (!f || f.edited) continue; // 4.8b: never change hand-edited fields without showing user
      if (!prevStates[k]) {
        prevStates[k] = { status: f.status, value: f.value, evidence: f.evidence || [], history: f.history || [] };
      }
      if (f.status === 'confirmed') f.status = 'unclear';
    }
    c.previousFieldStates = prevStates;

    const qKey = [...affectedKeys][0] || 'pages';
    if (c.question && !extraQuestions.some((q) => q.key === qKey && q.text === c.question)) {
      extraQuestions.unshift({ key: qKey, text: c.question, reason: c.explanation });
    }
  }

  const questions = rankQuestions(nextFields, extraQuestions, settings, FIELD_LABELS);
  return { fields: nextFields, conflicts, questions, counts: countStatuses(nextFields) };
}

export function resolveConflict(brief, conflictId, choice, settings = DEFAULT_SETTINGS) {
  const conflicts = (brief.conflicts || []).map((c) => ({ ...c, previousFieldStates: { ...(c.previousFieldStates || {}) } }));
  const c = conflicts.find((x) => x.id === conflictId);
  if (!c) return null;

  let fields = (brief.fields || []).map((f) => ({ ...f, evidence: [...(f.evidence || [])], history: [...(f.history || [])] }));

  if (choice === 'open') {
    // Undo the user's conflict choice
    for (const [k, snap] of Object.entries(c.previousFieldStates || {})) {
      const f = fields.find((x) => x.key === k);
      if (!f || f.edited) continue;
      f.status = snap.status;
      f.value = snap.value ?? f.value;
      f.evidence = snap.evidence ?? f.evidence;
      f.history = snap.history ?? f.history;
      f.quote = f.evidence[0]?.quote || null;
      f.start = f.evidence[0]?.start;
      f.end = f.evidence[0]?.end;
    }
    c.status = 'open';
    c.decidedByUser = false;
    const applied = applyConflictEffects(fields, conflicts, brief.questions || [], settings);
    return { ...brief, ...applied };
  }

  if (choice === 'dismissed') {
    c.status = 'dismissed';
    c.decidedByUser = true;
    for (const [k, snap] of Object.entries(c.previousFieldStates || {})) {
      const f = fields.find((x) => x.key === k);
      if (!f || f.edited) continue;
      const stillInOtherOpen = conflicts.some((oc) => oc.id !== c.id && oc.status === 'open' && oc.fieldKeys.includes(k));
      if (!stillInOtherOpen) f.status = snap.status;
    }
  } else if (choice === 'first' || choice === 'second') {
    c.status = choice;
    c.decidedByUser = true;
    const chosen = choice === 'first' ? c.a : c.b;
    const rejected = choice === 'first' ? c.b : c.a;

    for (const k of new Set([...(c.fieldKeys || []), ...Object.keys(c.previousFieldStates || {})])) {
      const f = fields.find((x) => x.key === k);
      if (!f || f.edited) continue;
      if (!c.previousFieldStates[k]) {
        c.previousFieldStates[k] = { status: f.status, value: f.value, evidence: [...f.evidence], history: [...f.history] };
      }
      const hadRejected = f.evidence.some((e) => e.messageId === rejected.messageId && (e.start === rejected.start || normalizeQuote(e.quote) === normalizeQuote(rejected.quote)));
      if (hadRejected) {
        f.evidence = f.evidence.filter((e) => !(e.messageId === rejected.messageId && (e.start === rejected.start || normalizeQuote(e.quote) === normalizeQuote(rejected.quote))));
        if (!f.history.some((h) => h.evidence?.some((e) => e.quote === rejected.quote))) {
          f.history.push({ value: rejected.quote, status: 'unclear', evidence: [rejected] });
        }
      }
      f.quote = f.evidence[0]?.quote || null;
      f.start = f.evidence[0]?.start;
      f.end = f.evidence[0]?.end;
      if (f.evidence.length === 0) {
        f.status = 'unclear';
      } else if (f.evidence.some((e) => e.messageId === chosen.messageId && e.start === chosen.start) || !hadRejected) {
        const prevStatus = c.previousFieldStates[k]?.status || 'confirmed';
        f.status = applyStatusRules({ ...f, status: prevStatus === 'missing' ? 'unclear' : prevStatus }).status;
      }
    }
  }

  const applied = applyConflictEffects(fields, conflicts, brief.questions || [], settings);
  return { ...brief, ...applied };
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
    // Add to history only when old evidence is no longer in new evidence (replaced, not added to)
    if (prev.status !== 'missing' && prev.value?.trim() && (prev.evidence || []).length > 0 && !prevEvStillPresent) {
      const alreadyInHist = history.some((h) => h.value === prev.value);
      if (!alreadyInHist) {
        history.push({ value: prev.value, status: prev.status, evidence: prev.evidence });
      }
    }
    const histSpans = new Set(history.flatMap((h) => (h.evidence || []).map((e) => `${e.messageId}:${e.start}:${e.end}`)));
    const evidence = (next.evidence || []).filter((e) => !histSpans.has(`${e.messageId}:${e.start}:${e.end}`));

    if (prev.status !== 'confirmed' && next.status === 'confirmed') {
      settled++;
      changedKeys.push(key);
    } else if (prev.value !== next.value || prev.status !== next.status) {
      changed++;
      changedKeys.push(key);
    }

    return {
      ...next,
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
        return { ...a, answer: mf.evidence?.[0]?.quote || mf.value, messageId: mf.evidence?.[0]?.messageId || null };
      }
      return a;
    })
    .filter(Boolean);
  const answeredKeys = new Set(answeredQuestions.map((a) => a.key));

  // Add to answeredQuestions only if the client's reply settled it (not user-typed)
  for (const q of prevOpen) {
    const mf = fields.find((f) => f.key === q.key);
    if (mf?.status === 'confirmed' && changedSet.has(q.key) && !answeredKeys.has(q.key)) {
      answeredQuestions.push({
        key: q.key,
        text: q.text,
        answer: mf.evidence?.[0]?.quote || mf.value,
        messageId: mf.evidence?.[0]?.messageId || null,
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

  // 4.8: Merge conflicts — keep dismissed/resolved conflicts, keep open conflicts if reply didn't settle them, add new conflicts
  const prevConflicts = Array.isArray(previousBrief.conflicts) ? previousBrief.conflicts : [];
  const keptConflicts = [];
  for (const pc of prevConflicts) {
    if (pc.status !== 'open') {
      keptConflicts.push(pc);
      continue;
    }
    const anySettledByReply = (pc.fieldKeys || []).some((k) => changedSet.has(k) && fields.find((f) => f.key === k)?.status === 'confirmed');
    if (!anySettledByReply) {
      keptConflicts.push(pc);
    }
  }
  const newConflicts = verifyConflicts(newResult.messages || previousBrief.messages || [], newResult.conflicts || [], fields, keptConflicts);
  const existingKeys = new Set(keptConflicts.map((c) => conflictPairKey(c.a, c.b)));
  const mergedConflicts = [
    ...keptConflicts,
    ...newConflicts.filter((nc) => !existingKeys.has(conflictPairKey(nc.a, nc.b))),
  ].slice(0, 5);
  mergedConflicts.forEach((c, idx) => { c.id = c.id || `c${idx + 1}`; });

  const applied = applyConflictEffects(fields, mergedConflicts, questions, settings);
  const finalFields = applied.fields;
  const finalQuestions = applied.questions.map((rq) => {
    const existing = openMap.get(rq.key);
    return existing ? { ...rq, text: existing.text, resolved: !!existing.resolved } : rq;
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

/* ---------- risk ranking ---------- */
export const riskBand = (s) => (s >= 0.8 ? 'high' : s >= 0.5 ? 'medium' : 'low');

const DEFAULT_FALLBACK_QUESTION = {
  deadline: 'What exact calendar date do you need this delivered by?',
};

export function rankQuestions(fields, modelQuestions, settings, labels) {
  const order = FIELD_KEYS;
  const scored = fields
    .filter((f) => f.status !== 'confirmed')
    .map((f) => {
      const score = +(settings.fieldWeights[f.key] * settings.statusFactors[f.status]).toFixed(2);
      const q = modelQuestions.find((x) => x.key === f.key);
      if (f.conflictDates?.length === 2) {
        return {
          key: f.key,
          text: `Which deadline date is correct: ${f.conflictDates[0]} or ${f.conflictDates[1]}?`,
          reason: 'Two different deadline dates appear in the client messages.',
          score,
          risk: riskBand(score),
          resolved: false,
        };
      }
      const qValid = q?.text?.trim() && (f.status !== 'unclear' || f.key !== 'deadline' || /date/i.test(q.text));
      return {
        key: f.key,
        text: qValid ? q.text.trim() : DEFAULT_FALLBACK_QUESTION[f.key] || `Could you tell us more about the ${labels[f.key].toLowerCase()}?`,
        reason:
          q?.reason?.trim() ||
          (f.status === 'missing' ? `${labels[f.key]} is not mentioned in the request.` : `${labels[f.key]} is only partly described.`),
        score,
        risk: riskBand(score),
        resolved: false,
      };
    });
  scored.sort((a, b) => b.score - a.score || order.indexOf(a.key) - order.indexOf(b.key));
  return scored.slice(0, settings.maxQuestions);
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

export const countStatuses = (fields) => ({
  confirmed: fields.filter((f) => f.status === 'confirmed').length,
  unclear: fields.filter((f) => f.status === 'unclear').length,
  missing: fields.filter((f) => f.status === 'missing').length,
});
