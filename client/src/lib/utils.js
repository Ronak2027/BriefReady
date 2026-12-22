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

export function briefToText(title, fields, questions) {
  const lines = [`# ${title || 'Project brief'}`, ''];
  fields.forEach((f) => {
    lines.push(`## ${FIELD_LABELS[f.key]} [${STATUS_LABEL[f.status]}]`);
    lines.push(f.status === 'missing' || !f.value ? 'To be confirmed' : f.value);
    if (f.quote && f.status !== 'missing') lines.push(`Client said: "${f.quote}"`);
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
