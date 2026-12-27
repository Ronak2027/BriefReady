import { AppSetting, LexiconTerm } from '../models/index.js';
import { DEFAULT_SETTINGS, FEATURE_CATEGORIES, FIELD_KEYS } from '../config/index.js';
import { normalizeWithMap, normalizeQuote } from '../utils/index.js';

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

  if (!field.value || !field.value.trim()) {
    return { ...field, status: field.quote ? 'unclear' : 'missing' };
  }
  if (field.key === 'deadline' && !hasRealCalendarDate(field.quote || '')) {
    return { ...field, status: 'unclear' };
  }
  if (field.key === 'features' && hasUnspecifiedFeatureCategory(`${field.quote || ''} ${field.value || ''}`)) {
    return { ...field, status: 'unclear' };
  }
  if (field.key === 'pages' && !hasCountedOrMultiplePages(`${field.quote || ''} ${field.value || ''}`)) {
    return { ...field, status: 'unclear' };
  }
  return field;
}

/** Takes validated model output, enforces our rules, returns verified fields. */
export function verifyFields(text, modelFields, vagueSpans) {
  return FIELD_KEYS.map((key) => {
    const f = modelFields.find((x) => x.key === key);
    const base = { key, vagueTerms: [], demoted: false, edited: false };
    if (!f || f.status === 'missing') {
      return { ...base, status: 'missing', value: '', quote: null, aiStatus: 'missing', aiValue: '' };
    }
    const hit = verifyQuote(text, f.quote);
    if (!hit) {
      return { ...base, status: 'missing', value: '', quote: null, demoted: true, aiStatus: 'missing', aiValue: '' };
    }
    const vague = new Set((f.vagueTerms || []).map((t) => t.toLowerCase()).filter((t) => hit.exact.toLowerCase().includes(t)));
    for (const s of vagueSpans) if (s.start >= hit.start && s.end <= hit.end) vague.add(s.term);
    const ruled = applyStatusRules({
      ...base,
      status: f.status,
      value: f.value,
      quote: hit.exact,
      start: hit.start,
      end: hit.end,
      vagueTerms: [...vague],
      aiStatus: f.status,
      aiValue: f.value,
    });
    return { ...ruled, aiStatus: ruled.status };
  });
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
    joined = joined.replace(/^(?:(?:hi|hello|hey|dear(?:\s+team|\s+all)?|good\s+(?:morning|afternoon|evening))[\s,!.]*)+/i, '').trim();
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
