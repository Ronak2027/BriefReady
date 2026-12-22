import { AppSetting, LexiconTerm } from '../models/index.js';
import { DEFAULT_SETTINGS, FIELD_KEYS } from '../config/index.js';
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
    return {
      ...base,
      status: f.status,
      value: f.value,
      quote: hit.exact,
      start: hit.start,
      end: hit.end,
      vagueTerms: [...vague],
      aiStatus: f.status,
      aiValue: f.value,
    };
  });
}

/* ---------- risk ranking ---------- */
export const riskBand = (s) => (s >= 0.8 ? 'high' : s >= 0.5 ? 'medium' : 'low');

export function rankQuestions(fields, modelQuestions, settings, labels) {
  const order = FIELD_KEYS;
  const scored = fields
    .filter((f) => f.status !== 'confirmed')
    .map((f) => {
      const score = +(settings.fieldWeights[f.key] * settings.statusFactors[f.status]).toFixed(2);
      const q = modelQuestions.find((x) => x.key === f.key);
      return {
        key: f.key,
        text: q?.text?.trim() || `Could you tell us more about the ${labels[f.key].toLowerCase()}?`,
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

export const countStatuses = (fields) => ({
  confirmed: fields.filter((f) => f.status === 'confirmed').length,
  unclear: fields.filter((f) => f.status === 'unclear').length,
  missing: fields.filter((f) => f.status === 'missing').length,
});
