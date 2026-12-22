import { FIELD_LABELS } from '../config/index.js';
import { generateBrief, MODEL } from './gemini.js';
import { getLexicon, getSettings, scanVague, verifyFields, rankQuestions, countStatuses } from './core.js';

export async function analyzeText(text) {
  const [settings, lexicon] = await Promise.all([getSettings(), getLexicon()]);
  // escape closing tags so pasted text cannot end the sandbox early
  const safe = text.replace(/<\/\s*client_request\s*>/gi, '&lt;/client_request&gt;');
  // vague terms are shown to the model; offsets are always computed on the original text
  const terms = lexicon.map((t) => t.term).join(', ');
  const contents = `Known vague terms: ${terms || '(none)'}\n\n<client_request>\n${safe}\n</client_request>`;

  const model = await generateBrief(contents);
  // the escaped text is what the model saw; map any escaped quote back to the original
  const unescaped = {
    ...model,
    fields: model.fields.map((f) => ({ ...f, quote: f.quote.replaceAll('&lt;/client_request&gt;', '</client_request>') })),
  };
  const vagueSpans = scanVague(text, lexicon);
  const fields = verifyFields(text, unescaped.fields, vagueSpans);
  const questions = rankQuestions(fields, model.questions, settings, FIELD_LABELS);
  return { fields, questions, vagueSpans, counts: countStatuses(fields), model: MODEL };
}
