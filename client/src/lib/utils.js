export const FIELD_KEYS = ['deliverable', 'style', 'deadline', 'pages', 'features', 'content', 'responsibilities', 'done'];
export const FIELD_LABELS = {
  deliverable: 'Deliverable',
  style: 'Design Style',
  deadline: 'Deadline',
  pages: 'Pages',
  features: 'Features',
  content: 'Content Owner',
  responsibilities: 'Responsibilities',
  done: 'Definition of Done',
};
export const STATUS_LABEL = { confirmed: 'Confirmed', unclear: 'Unclear', missing: 'Missing' };
export const BRIEF_STATUS_LABEL = { completed: 'Completed', needs_review: 'Needs Review', draft: 'Draft' };

export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '-');
export const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '-');
export const initials = (n = '') => n.split(' ').filter(Boolean).slice(0, 2).map((s) => s[0].toUpperCase()).join('') || '?';
export const countsOf = (fields) => ({
  confirmed: fields.filter((f) => f.status === 'confirmed').length,
  unclear: fields.filter((f) => f.status === 'unclear').length,
  missing: fields.filter((f) => f.status === 'missing').length,
});

/**
 * Splits the request into segments. Each segment knows which fields quote it and any vague-term flag.
 * Handles overlapping quotes by cutting at every boundary.
 */
export function buildSegments(text, fields, vagueSpans = []) {
  const spans = fields.filter((f) => f.quote && f.start != null && f.status !== 'missing' && f.end > f.start);
  const cuts = new Set([0, text.length]);
  spans.forEach((f) => { cuts.add(f.start); cuts.add(f.end); });
  vagueSpans.forEach((v) => { cuts.add(v.start); cuts.add(v.end); });
  const pts = [...cuts].filter((n) => n >= 0 && n <= text.length).sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [s, e] = [pts[i], pts[i + 1]];
    if (s === e) continue;
    const covering = spans.filter((f) => f.start <= s && f.end >= e);
    const vague = vagueSpans.find((v) => v.start <= s && v.end >= e);
    out.push({ text: text.slice(s, e), keys: covering.map((f) => f.key), status: covering.some((f) => f.status === 'confirmed') ? 'confirmed' : covering.length ? 'unclear' : null, vague: vague?.term || null });
  }
  return out;
}

export function briefToText(title, fields, questions, messages = [], conflicts = []) {
  const msgMap = Object.fromEntries((messages || []).map((m) => [m.id, m]));
  const lines = [`# ${title || 'Project brief'}`, ''];
  if (conflicts?.length) {
    lines.push('## Contradictions');
    conflicts.forEach((c, idx) => {
      const ma = msgMap[c.a?.messageId];
      const mb = msgMap[c.b?.messageId];
      const wa = ma ? `${ma.sender || 'Client'}${ma.sentAt ? `, ${ma.sentAt}` : ''}` : 'Client';
      const wb = mb ? `${mb.sender || 'Client'}${mb.sentAt ? `, ${mb.sentAt}` : ''}` : 'Client';
      const tag = c.status === 'open' ? 'Open' : c.status === 'dismissed' ? 'Not a conflict (Decided by you)' : `${c.status === 'first' ? 'First' : 'Second'} chosen (Decided by you)`;
      lines.push(`${idx + 1}. [${tag}] ${c.explanation}`);
      lines.push(`   - Quote 1 (${wa}): "${c.a?.quote || ''}"`);
      lines.push(`   - Quote 2 (${wb}): "${c.b?.quote || ''}"`);
      if (c.status === 'open' && c.question) lines.push(`   - Question: ${c.question}`);
    });
    lines.push('');
  }
  fields.forEach((f) => {
    lines.push(`## ${FIELD_LABELS[f.key]} [${STATUS_LABEL[f.status]}]`);
    lines.push(f.status === 'missing' || !f.value ? 'To be confirmed' : f.value);
    if (f.status !== 'missing') {
      const evs = f.evidence?.length ? f.evidence : f.quote ? [{ messageId: messages[0]?.id || 'm1', quote: f.quote }] : [];
      evs.forEach((ev) => {
        const m = msgMap[ev.messageId];
        const who = m ? `${m.sender || 'Client'}${m.sentAt ? `, ${m.sentAt}` : ''}` : 'Client';
        lines.push(`Client said (${who}): "${ev.quote}"`);
      });
      (f.history || []).forEach((h) => {
        const hm = h.evidence?.[0] ? msgMap[h.evidence[0].messageId] : null;
        lines.push(`Earlier: ${h.value}${hm?.sentAt ? ` (${hm.sentAt})` : ''}`);
      });
    }
    lines.push('');
  });
  if (questions?.length) {
    lines.push('## Questions for the client');
    questions.forEach((q, i) => lines.push(`${i + 1}. ${q.text}`));
  }
  return lines.join('\n');
}

export const questionsMessage = (questions) =>
  `Hi! Thanks for sending this over. Before I start, a few quick questions so I get it right:\n\n${questions.map((q, i) => `${i + 1}. ${q.text}`).join('\n')}\n\nThanks!`;

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export function download(filename, text, type = 'text/markdown') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}

export const cx = (...c) => c.filter(Boolean).join(' ');

export function buildWorkspaceData(r, fallbackTitle = '', fallbackText = '', fallbackMsgs = []) {
  const res = r?.result || r || {};
  return {
    id: r?.briefId ?? res.id ?? null,
    title: fallbackTitle || res.title || String(fallbackText || '').replace(/\s+/g, ' ').slice(0, 60),
    requestText: res.requestText || fallbackText,
    messages: res.messages || fallbackMsgs,
    fields: res.fields || [],
    questions: res.questions || [],
    answeredQuestions: res.answeredQuestions || [],
    conflicts: res.conflicts || [],
    vagueSpans: res.vagueSpans || [],
    vagueSpansByMsg: res.vagueSpansByMsg || {},
    model: res.model,
    createdAt: res.createdAt || new Date().toISOString(),
    lastSnapshot: res.lastSnapshot || null,
  };
}

export const GUEST_STORAGE_KEY = 'briefready.guest.v2';
const VALID_STATUSES = new Set(['confirmed', 'unclear', 'missing']);
const VALID_KEYS = new Set(FIELD_KEYS);

export function parseGuestState(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const text = typeof parsed.text === 'string' ? parsed.text : '';
    let data = null;
    if (parsed.data !== null && parsed.data !== undefined) {
      const d = parsed.data;
      const fieldsOk =
        d &&
        typeof d === 'object' &&
        typeof d.requestText === 'string' &&
        Array.isArray(d.fields) &&
        d.fields.length === FIELD_KEYS.length &&
        d.fields.every(
          (f) =>
            f &&
            typeof f === 'object' &&
            VALID_KEYS.has(f.key) &&
            VALID_STATUSES.has(f.status) &&
            typeof f.value === 'string' &&
            (f.quote === null || f.quote === undefined || typeof f.quote === 'string') &&
            (f.vagueTerms === undefined || (Array.isArray(f.vagueTerms) && f.vagueTerms.every((t) => typeof t === 'string'))),
        );
      const questionsOk =
        fieldsOk &&
        Array.isArray(d.questions) &&
        d.questions.every(
          (q) =>
            q &&
            typeof q === 'object' &&
            VALID_KEYS.has(q.key) &&
            typeof q.text === 'string' &&
            (q.resolved === undefined || typeof q.resolved === 'boolean'),
        );
      const spansOk =
        questionsOk &&
        (d.vagueSpans === undefined ||
          (Array.isArray(d.vagueSpans) &&
            d.vagueSpans.every((s) => s && typeof s === 'object' && typeof s.term === 'string' && typeof s.start === 'number' && typeof s.end === 'number')));
      if (!spansOk) return null;
      data = d;
    }
    const phase = data && parsed.phase === 'result' ? 'result' : parsed.phase === 'empty' ? 'empty' : 'input';
    return {
      text,
      data,
      phase,
      limitNote: typeof parsed.limitNote === 'number' ? parsed.limitNote : null,
      dirty: !!parsed.dirty,
      replyDraft: typeof parsed.replyDraft === 'string' ? parsed.replyDraft : '',
      replySummary: parsed.replySummary && typeof parsed.replySummary === 'object' ? parsed.replySummary : null,
    };
  } catch {
    return null;
  }
}
