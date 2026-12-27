import { FIELD_LABELS } from '../config/index.js';
import { generateBrief, MODEL } from './gemini.js';
import { applyConflictEffects, getLexicon, getSettings, scanVague, verifyConflicts, verifyThreadFields } from './core.js';
import { parseThread } from './thread.js';

const escapePromptTags = (s) =>
  String(s || '')
    .replace(/<\/\s*(client_request|message|open_questions)\s*>/gi, '&lt;/$1&gt;')
    .replace(/<\s*(client_request|message|open_questions)(\b[^>]*)>/gi, '&lt;$1$2&gt;');

const unescapePromptTags = (s) =>
  String(s || '')
    .replace(/&lt;\/(client_request|message|open_questions)&gt;/gi, '</$1>')
    .replace(/&lt;(client_request|message|open_questions)([^&]*)&gt;/gi, '<$1$2>');

const escAttr = (s) => String(s || '').replace(/"/g, "'").replace(/[<>]/g, '');

export async function analyzeText(input) {
  const rawText = typeof input === 'string' ? input : input?.text || '';
  const messages =
    typeof input === 'object' && Array.isArray(input.messages) && input.messages.length > 0
      ? input.messages.map((m, i) => ({
          id: `m${i + 1}`,
          order: i,
          sender: m.sender || 'Client',
          role: m.role || 'client',
          sentAt: m.sentAt ?? null,
          kind: i === 0 ? 'request' : m.kind || 'reply',
          text: String(m.text || ''),
        }))
      : parseThread(rawText);

  const [settings, lexicon] = await Promise.all([getSettings(), getLexicon()]);
  const terms = lexicon.map((t) => t.term).join(', ');
  const msgXml = messages
    .map((m) => `<message id="${escAttr(m.id)}" sender="${escAttr(m.sender)}" role="${escAttr(m.role)}">\n${escapePromptTags(m.text)}\n</message>`)
    .join('\n');
  const openQuestions = typeof input === 'object' && Array.isArray(input.openQuestions) ? input.openQuestions : [];
  const qXml = openQuestions.length
    ? `\n\n<open_questions>\n${openQuestions.map((q, i) => `${i + 1}. [key=${escAttr(q.key)}] ${escapePromptTags(q.text)}`).join('\n')}\n</open_questions>`
    : '';
  const contents = `Known vague terms: ${terms || '(none)'}${qXml}\n\n<client_request>\n${msgXml}\n</client_request>`;

  const model = await generateBrief(contents);
  const unescapedFields = model.fields.map((f) => ({
    ...f,
    evidence: (f.evidence || []).map((ev) => ({ ...ev, quote: unescapePromptTags(ev.quote) })),
    history: (f.history || []).map((h) => ({
      ...h,
      evidence: (h.evidence || []).map((ev) => ({ ...ev, quote: unescapePromptTags(ev.quote) })),
    })),
  }));

  const vagueSpansByMsg = Object.fromEntries(messages.map((m) => [m.id, scanVague(m.text, lexicon)]));
  const vagueSpans = messages.length === 1 ? vagueSpansByMsg[messages[0].id] || [] : [];
  const rawFields = verifyThreadFields(messages, unescapedFields, vagueSpansByMsg);
  const unescapedConflicts = (model.conflicts || []).map((c) => ({
    ...c,
    a: c.a ? { ...c.a, quote: unescapePromptTags(c.a.quote) } : c.a,
    b: c.b ? { ...c.b, quote: unescapePromptTags(c.b.quote) } : c.b,
  }));
  const existingConflicts = typeof input === 'object' && Array.isArray(input.existingConflicts) ? input.existingConflicts : [];
  const conflicts = verifyConflicts(messages, unescapedConflicts, rawFields, existingConflicts);
  const applied = applyConflictEffects(rawFields, conflicts, model.questions, settings);
  return {
    messages,
    fields: applied.fields,
    questions: applied.questions,
    conflicts: applied.conflicts,
    vagueSpans,
    vagueSpansByMsg,
    counts: applied.counts,
    model: MODEL,
  };
}
