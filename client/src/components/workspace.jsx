import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, Check, ChevronDown, ChevronUp, Copy, CornerDownRight, Eraser, Pencil, RotateCcw, Sparkles, CheckCircle2, Circle, Trash2, Undo2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Button, Card, RiskBadge, StatusBadge, Progress, Select, Switch, Menu, STATUS_COLOR } from './ui';
import { buildSegments, copyText, cx, countsOf, FIELD_LABELS, questionsMessage, STATUS_LABEL } from '../lib/utils';
import { SAMPLE_REPLY } from '../lib/exampleBrief';

export const DEFAULT_MAX_CHARS = 20000;
const PLACEHOLDER = 'Example: I need a modern e-commerce website for my clothing brand. It should have product listings, payment integration and a clean design...';

/* ---------- input ---------- */
export function InputPanel({ text, setText, title, setTitle, save, setSave, canSave, onAnalyze, loading, onCancel, samples, error, errorCode, onViewExample, collapsed, onExpand, maxChars = DEFAULT_MAX_CHARS }) {
  if (collapsed) {
    return (
      <div className="no-print card flex items-center justify-between gap-3 px-5 py-3">
        <p className="min-w-0 truncate text-[13px] text-muted"><span className="font-semibold text-ink">Request analysed.</span> <span className="font-mono text-xs">{text.slice(0, 90)}{text.length > 90 ? '…' : ''}</span></p>
        <Button variant="secondary" size="sm" onClick={onExpand}>New analysis</Button>
      </div>
    );
  }
  const over = text.length > maxChars;
  const isRateLimit = errorCode === 'RATE_LIMITED';
  const showExampleBtn = !!onViewExample && (isRateLimit || errorCode === 'AI_UNAVAILABLE' || /busy|quota|unavailable|limit/i.test(error || ''));
  return (
    <Card title="Original Client Request" subtitle="Paste a message or email thread, or pick a sample below to see how it works.">
      <div className="relative">
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={PLACEHOLDER} rows={7} disabled={loading} aria-label="Client request"
          className={cx('w-full resize-y rounded-lg border bg-white p-3 pb-8 font-mono text-[13px] leading-6 placeholder:text-faint focus:outline-none focus:ring-2 disabled:bg-soft', over ? 'border-bad focus:ring-red-200' : 'border-line focus:border-brand focus:ring-brand-ring')} />
        <span className={cx('pointer-events-none absolute bottom-2.5 right-3 text-xs', over ? 'font-semibold text-bad' : 'text-faint')}>{text.length.toLocaleString()} / {maxChars.toLocaleString()}</span>
      </div>
      {error && (
        <div role="alert" className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-bad-tint px-3 py-2 text-[13px] text-bad-ink">
          <span>{error}</span>
          {!loading && (
            <div className="flex flex-wrap items-center gap-2">
              {!isRateLimit && <Button size="sm" variant="secondary" onClick={onAnalyze}>Try again</Button>}
              {showExampleBtn && <Button size="sm" variant="secondary" onClick={onViewExample}>View an example result</Button>}
            </div>
          )}
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {loading ? (
            <><Button loading disabled>Reading the request</Button><Button variant="secondary" onClick={onCancel}>Cancel</Button></>
          ) : (
            <>
              <Button icon={Sparkles} onClick={onAnalyze} disabled={!text.trim() || over}>Analyse Request</Button>
              <Menu align="left" label="Try a sample" triggerClassName="btn-secondary" trigger={<>Try a sample <ChevronDown className="h-4 w-4" /></>}
                items={(samples.length ? samples : [{ id: 'none', title: 'No samples available', text: '' }]).map((s) => ({ label: s.title, disabled: !s.text, onClick: () => setText(s.text) }))} />
              <Button variant="ghost" icon={Eraser} onClick={() => setText('')} disabled={!text}>Clear</Button>
            </>
          )}
        </div>
        {canSave && (
          <label className="flex items-center gap-2 text-[13px] text-muted">
            <Switch checked={save} onChange={setSave} label="Save to history" /> Save to history
          </label>
        )}
      </div>
      {canSave && save && (
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Brief title (optional)" maxLength={120} aria-label="Brief title" className="input mt-4 !h-10 max-w-md" />
      )}
      <p className="mt-4 text-xs text-faint">Guest briefs stay in this browser tab and are not saved on our server. Pasted text is processed by Google Gemini — please don't paste confidential client details.</p>
    </Card>
  );
}

export function LoadingResult() {
  return (
    <div className="grid gap-5 lg:grid-cols-[38%_1fr]" aria-busy="true" aria-live="polite">
      <div className="card p-5"><div className="skeleton h-4 w-40" /><div className="mt-4 space-y-2.5"><div className="skeleton h-3.5 w-full" /><div className="skeleton h-3.5 w-11/12" /><div className="skeleton h-3.5 w-3/4" /><div className="skeleton h-3.5 w-5/6" /></div></div>
      <div className="space-y-3">{Array.from({ length: 4 }, (_, i) => <div key={i} className="card p-4"><div className="skeleton h-4 w-36" /><div className="skeleton mt-3 h-3.5 w-3/4" /></div>)}</div>
    </div>
  );
}

/* ---------- thread review step ---------- */
export function ThreadReviewPanel({ messages, onChange, onAnalyze, onTreatAsOne, onBack, loading }) {
  const move = (idx, dir) => {
    const next = [...messages];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    onChange(next.map((m, i) => ({ ...m, order: i, kind: i === 0 ? 'request' : 'reply' })));
  };
  const setRole = (idx, role) => onChange(messages.map((m, i) => (i === idx ? { ...m, role } : m)));
  const remove = (idx) => {
    if (messages.length <= 1) return;
    onChange(messages.filter((_, i) => i !== idx).map((m, i) => ({ ...m, order: i, kind: i === 0 ? 'request' : 'reply' })));
  };

  return (
    <Card title={`We found ${messages.length} messages`} subtitle="Confirm who sent each message and their order (oldest first) before analysing.">
      <p className="mb-3 rounded-lg border border-indigo-100 bg-brand-tint/60 px-3 py-2 text-xs text-slate-700">
        Mark your own messages as Me, so they are not treated as client requirements.
      </p>
      <div className="space-y-3">
        {messages.map((m, i) => (
          <div key={m.id} className="rounded-lg border border-line bg-page p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded bg-white px-2 py-0.5 font-semibold text-ink ring-1 ring-line">{m.sender || 'Client'}</span>
                <span className="text-muted">{m.sentAt || 'No date'}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="inline-flex rounded-md border border-line bg-white p-0.5 text-xs">
                  <button type="button" onClick={() => setRole(i, 'client')} className={cx('rounded px-2 py-1 font-medium', m.role === 'client' ? 'bg-brand text-white' : 'text-muted hover:text-ink')}>Client</button>
                  <button type="button" onClick={() => setRole(i, 'me')} className={cx('rounded px-2 py-1 font-medium', m.role === 'me' ? 'bg-brand text-white' : 'text-muted hover:text-ink')}>Me</button>
                </div>
                <button type="button" className="icon-btn !h-7 !w-7" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move message up" title="Move up"><ArrowUp className="h-3.5 w-3.5" /></button>
                <button type="button" className="icon-btn !h-7 !w-7" disabled={i === messages.length - 1} onClick={() => move(i, 1)} aria-label="Move message down" title="Move down"><ArrowDown className="h-3.5 w-3.5" /></button>
                <button type="button" className="icon-btn !h-7 !w-7 hover:!bg-bad-tint hover:!text-bad" disabled={messages.length <= 1} onClick={() => remove(i)} aria-label="Remove message" title="Remove"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            </div>
            <p className="mt-2 line-clamp-2 font-mono text-xs leading-relaxed text-slate-600">{m.text}</p>
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button icon={Sparkles} onClick={onAnalyze} loading={loading}>Analyse Request</Button>
        <Button variant="secondary" onClick={onTreatAsOne} disabled={loading}>Treat as one message</Button>
        <Button variant="ghost" onClick={onBack} disabled={loading}>Back to edit</Button>
      </div>
    </Card>
  );
}

/* ---------- original request ---------- */
function MessageBody({ message, fields, vagueSpans, activeKey, onSelect }) {
  const msgFields = useMemo(
    () =>
      fields
        .filter((f) => f.status !== 'missing')
        .flatMap((f) => {
          const evs = f.evidence?.length ? f.evidence : f.quote ? [{ messageId: message.id, quote: f.quote, start: f.start, end: f.end }] : [];
          return evs
            .filter((ev) => ev.messageId === message.id && ev.start != null && ev.end > ev.start)
            .map((ev) => ({ key: f.key, status: f.status, quote: ev.quote, start: ev.start, end: ev.end }));
        }),
    [fields, message.id],
  );
  const segs = useMemo(() => buildSegments(message.text, msgFields, vagueSpans), [message.text, msgFields, vagueSpans]);
  const next = (keys) => keys[(keys.indexOf(activeKey) + 1) % keys.length];
  return (
    <p className="overflow-anywhere whitespace-pre-wrap rounded-lg border border-line bg-page p-3.5 font-mono text-[13px] leading-7 text-slate-700">
      {segs.map((s, i) => {
        if (!s.status && !s.vague) return <span key={i}>{s.text}</span>;
        const cls = cx(
          'rounded-[3px] px-0.5 transition-colors duration-150',
          s.status === 'confirmed' && 'bg-emerald-100 text-emerald-950 hover:bg-emerald-200',
          s.status === 'unclear' && 'bg-amber-100 text-amber-950 hover:bg-amber-200',
          s.vague && 'border-b-2 border-dotted border-slate-500',
          s.keys.includes(activeKey) && 'ring-2 ring-brand',
          s.keys.length > 0 && 'cursor-pointer',
        );
        const label = s.keys.length ? `${s.keys.map((k) => FIELD_LABELS[k]).join(', ')}${s.vague ? ` (vague: ${s.vague})` : ''}` : `Vague word: ${s.vague}`;
        return s.keys.length ? (
          <span key={i} role="button" tabIndex={0} title={label} aria-label={label} className={cls}
            onClick={() => onSelect(next(s.keys))}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onSelect(next(s.keys)))}>{s.text}</span>
        ) : <span key={i} title={label} className={cls}>{s.text}</span>;
      })}
    </p>
  );
}

export function RequestViewer({ text, messages, fields, vagueSpans = [], vagueSpansByMsg = {}, activeKey, onSelect, createdAt }) {
  const list = messages?.length ? messages : [{ id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: null, kind: 'request', text }];
  const active = fields.find((f) => f.key === activeKey);
  return (
    <Card id="request-card" title="Original Client Request" subtitle={createdAt ? `Created ${new Date(createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : 'Select a highlight to see its linked field'}>
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Highlight legend">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-emerald-200" /> Confirmed</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-amber-200" /> Unclear</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm border-b-2 border-dotted border-slate-400" /> Vague word</span>
      </div>
      <div className="space-y-3">
        {list.map((m) => (
          <div key={m.id} id={`msg-${m.id}`} className="scroll-mt-24 space-y-1.5">
            {list.length > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-ink">{m.sender || 'Client'}</span>
                  <span className={cx('rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase', m.role === 'me' ? 'bg-soft text-muted' : 'bg-brand-tint text-brand')}>{m.role === 'me' ? 'Me' : 'Client'}</span>
                </div>
                {m.sentAt && <span className="text-faint">{m.sentAt}</span>}
              </div>
            )}
            <MessageBody message={m} fields={fields} vagueSpans={vagueSpansByMsg[m.id] || (list.length === 1 ? vagueSpans : [])} activeKey={activeKey} onSelect={onSelect} />
          </div>
        ))}
      </div>
      {active && (
        <div className="mt-3 animate-fadeUp rounded-lg border border-indigo-100 bg-brand-tint/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold">{FIELD_LABELS[active.key]}</span>
            <StatusBadge status={active.status} />
          </div>
          {active.quote && <p className="overflow-anywhere mt-2 border-l-2 border-brand pl-3 font-mono text-xs leading-5 text-slate-600">“{active.quote}”</p>}
          <button className="mt-2 flex items-center gap-1 text-xs font-semibold text-brand hover:underline" onClick={() => document.getElementById(`field-${active.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}><CornerDownRight className="h-3.5 w-3.5" /> Go to field</button>
        </div>
      )}
    </Card>
  );
}

export function AnalysisOverview({ fields }) {
  const c = countsOf(fields);
  return (
    <Card title="Analysis Overview">
      <dl className="grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-soft p-3"><dt className="text-xs text-muted">Extracted fields</dt><dd className="mt-0.5 text-xl font-bold">{fields.length}</dd></div>
        {['confirmed', 'unclear', 'missing'].map((s) => (
          <div key={s} className="rounded-lg bg-soft p-3"><dt className="flex items-center gap-1.5 text-xs text-muted"><span className="h-2 w-2 rounded-full" style={{ background: STATUS_COLOR[s] }} />{STATUS_LABEL[s]}</dt><dd className="mt-0.5 text-xl font-bold">{c[s]}</dd></div>
        ))}
      </dl>
    </Card>
  );
}

/* ---------- brief fields ---------- */
export function BriefFieldCard({ field, messages = [], pulse, active, highlighted, onSelectQuote, onChange, onResolvePending }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ value: field.value, status: field.status });
  const [fieldError, setFieldError] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!editing) { setDraft({ value: field.value, status: field.status }); setFieldError(''); } }, [field.value, field.status, editing]);
  const long = field.value.length > 170;
  const show = field.value || 'To be confirmed';
  const edited = field.status !== field.aiStatus || field.value !== field.aiValue;
  const evs = field.evidence?.length ? field.evidence : field.quote ? [{ messageId: messages[0]?.id || 'm1', quote: field.quote }] : [];
  const addedByUser = !!field.value && evs.length === 0;
  const msgMap = useMemo(() => Object.fromEntries(messages.map((m) => [m.id, m])), [messages]);
  const hasHistory = Array.isArray(field.history) && field.history.length > 0;
  const pending = field.pendingClientUpdate;

  const saveEdit = () => {
    const trimmed = draft.value.trim();
    if (draft.status === 'confirmed' && !trimmed) {
      return setFieldError('Enter a value before marking this field as Confirmed.');
    }
    if (draft.status === 'missing' && trimmed) {
      return setFieldError('Missing fields cannot have a value. Clear the text or choose Confirmed or Unclear.');
    }
    setFieldError('');
    onChange({ status: draft.status, value: trimmed });
    setEditing(false);
  };

  return (
    <div id={`field-${field.key}`} className={cx('card scroll-mt-24 p-4 transition-colors duration-150', (pulse || highlighted) && 'animate-pulseField border-brand', active && !pulse && !highlighted && 'border-indigo-300')}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">{FIELD_LABELS[field.key]}</h3>
          <StatusBadge status={field.status} />
          {hasHistory && <span className="rounded-full border border-indigo-100 bg-brand-tint px-2 py-0.5 text-[11px] font-semibold text-brand">Updated</span>}
          {edited && <span className="rounded-full bg-brand-tint px-2 py-0.5 text-[11px] font-semibold text-brand">Edited</span>}
          {addedByUser && <span className="rounded-full border border-indigo-100 bg-brand-tint px-2 py-0.5 text-[11px] font-medium text-brand">Added by you</span>}
        </div>
        <div className="no-print flex shrink-0 items-center">
          {edited && !editing && <button className="icon-btn !h-8 !w-8" title="Reset to the verified AI value" aria-label={`Reset ${FIELD_LABELS[field.key]}`} onClick={() => onChange({ status: field.aiStatus, value: field.aiValue })}><RotateCcw className="h-4 w-4" /></button>}
          {!editing && <button className="icon-btn !h-8 !w-8" aria-label={`Edit ${FIELD_LABELS[field.key]}`} onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /></button>}
        </div>
      </div>

      {editing ? (
        <div className="mt-3 space-y-3">
          <textarea autoFocus rows={3} value={draft.value}
            onChange={(e) => {
              const v = e.target.value;
              setFieldError('');
              setDraft((cur) => ({ ...cur, value: v, status: cur.status === 'missing' && v.trim() ? 'confirmed' : cur.status }));
            }}
            aria-label={`${FIELD_LABELS[field.key]} value`} maxLength={2000}
            className="w-full resize-y rounded-lg border border-line p-2.5 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-ring" placeholder="To be confirmed" />
          <div className="max-w-[200px]"><Select aria-label="Status" value={draft.status} onChange={(e) => { setFieldError(''); setDraft({ ...draft, status: e.target.value }); }} className="!h-9 text-[13px]">
            {['confirmed', 'unclear', 'missing'].map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </Select></div>
          {fieldError && <p role="alert" className="text-xs text-bad">{fieldError}</p>}
          <div className="flex gap-2">
            <Button size="sm" icon={Check} onClick={saveEdit}>Save</Button>
            <Button size="sm" variant="secondary" onClick={() => { setFieldError(''); setEditing(false); }}>Cancel</Button>
          </div>
        </div>
      ) : (
        <>
          <p className={cx('overflow-anywhere mt-2 text-sm leading-relaxed', !field.value ? 'text-faint' : 'text-slate-700', long && !open && 'line-clamp-3')}>{show}</p>
          {long && <button className="mt-1 flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => setOpen(!open)}>{open ? <>Show less <ChevronUp className="h-3 w-3" /></> : <>Show more <ChevronDown className="h-3 w-3" /></>}</button>}
          {hasHistory && field.history.map((h, idx) => {
            const hm = h.evidence?.[0] ? msgMap[h.evidence[0].messageId] : null;
            return (
              <p key={idx} className="overflow-anywhere mt-1.5 text-xs text-muted">
                Earlier: {h.value}{h.rejectedByUser ? ' (Rejected by you)' : hm?.sentAt ? ` (${hm.sentAt})` : ''}
              </p>
            );
          })}
        </>
      )}

      {(evs.length > 0 || field.vagueTerms?.length > 0) && !editing && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {evs.map((ev, idx) => {
            const m = msgMap[ev.messageId];
            const attr = m ? `${m.sender || 'Client'}${m.sentAt ? `, ${m.sentAt}` : ''}` : 'Client';
            return (
              <button key={`${ev.messageId}-${idx}`} onClick={() => onSelectQuote(ev.messageId)} title="Show in the original request"
                className={cx('overflow-anywhere max-w-full rounded-md border px-2 py-1 text-left font-mono text-[11.5px] hover:bg-soft', active ? 'border-brand bg-brand-tint text-brand' : 'border-line bg-page text-slate-600')}>
                <span className="font-sans font-semibold">{attr}:</span> “{ev.quote}”
              </button>
            );
          })}
          {field.vagueTerms?.map((t) => <span key={t} className="rounded-full border border-amber-200 bg-warn-tint px-2 py-0.5 text-[11px] font-medium text-warn-ink">vague: {t}</span>)}
        </div>
      )}

      {pending && !editing && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-warn-tint/60 p-3 text-xs">
          <p className="font-semibold text-warn-ink">New client reply for your edited field:</p>
          <p className="mt-1 text-slate-700">{pending.value}</p>
          {pending.evidence?.[0]?.quote && <p className="mt-1 font-mono text-[11px] text-muted">“{pending.evidence[0].quote}”</p>}
          <div className="mt-2.5 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => onResolvePending?.('client')}>Use client's answer</Button>
            <Button size="sm" variant="secondary" onClick={() => onResolvePending?.('mine')}>Keep mine</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- checklist ---------- */
export function CompletenessChecklist({ fields }) {
  const done = fields.filter((f) => f.status === 'confirmed').length;
  const pct = Math.round((done / fields.length) * 100);
  const note = (f) => (f.status === 'confirmed' ? f.value : f.status === 'unclear' ? `Needs clarification${f.quote ? ` - client said “${f.quote}”` : ''}` : 'Not mentioned - to be confirmed');
  return (
    <Card title="Project Completeness" subtitle="What is confirmed before the project can begin." action={<span className="text-[13px] font-semibold">{done} of {fields.length} confirmed</span>}>
      <Progress value={pct} className="mb-4" />
      <ul className="divide-y divide-line">
        {fields.map((f) => (
          <li key={f.key} className="flex items-start gap-3 py-2.5">
            {f.status === 'confirmed' ? <CheckCircle2 className="mt-0.5 h-[18px] w-[18px] shrink-0 text-ok" /> : <Circle className="mt-0.5 h-[18px] w-[18px] shrink-0 text-slate-300" />}
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium">{FIELD_LABELS[f.key]}</p>
              <p className={cx('truncate text-xs', f.status === 'confirmed' ? 'text-muted' : 'text-faint')} title={note(f)}>{note(f)}</p>
            </div>
            <StatusBadge status={f.status} className="shrink-0" />
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ---------- questions ---------- */
function QuestionCard({ q, rank, field, onChange }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(q.text);
  const auto = field?.status === 'confirmed';
  const resolved = q.resolved || auto;
  const copy = async () => { (await copyText(q.text)) ? toast.success('Question copied to clipboard') : toast.error('Could not copy'); };
  return (
    <li className={cx('rounded-lg border border-line p-4 transition-opacity', resolved && 'opacity-60')}>
      <div className="flex items-start gap-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-tint text-[13px] font-bold text-brand">{rank ?? '✓'}</span>
        <div className="min-w-0 flex-1">
          {editing ? (
            <div className="space-y-2">
              <textarea autoFocus rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={500} aria-label="Question text" className="w-full resize-y rounded-lg border border-line p-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-ring" />
              <div className="flex gap-2"><Button size="sm" onClick={() => { if (draft.trim()) onChange({ text: draft.trim() }); setEditing(false); }}>Save</Button><Button size="sm" variant="secondary" onClick={() => { setDraft(q.text); setEditing(false); }}>Cancel</Button></div>
            </div>
          ) : <p className={cx('overflow-anywhere text-sm font-medium leading-relaxed', resolved && 'line-through decoration-slate-300')}>{q.text}</p>}
          {q.reason && <p className="overflow-anywhere mt-1 text-xs leading-relaxed text-muted">{q.reason}</p>}
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <RiskBadge risk={q.risk} label={`${q.risk} priority`} />
            <span className="rounded-full bg-soft px-2 py-0.5 text-[11px] font-medium text-muted">{FIELD_LABELS[q.key]}</span>
            {auto && <span className="text-[11px] text-ok-ink">Field now confirmed</span>}
          </div>
        </div>
        <div className="no-print flex shrink-0 items-center">
          <button className="icon-btn !h-8 !w-8" onClick={copy} aria-label={`Copy question ${rank}`} title="Copy"><Copy className="h-4 w-4" /></button>
          {!editing && <button className="icon-btn !h-8 !w-8" onClick={() => { setDraft(q.text); setEditing(true); }} aria-label={`Edit question ${rank}`} title="Edit"><Pencil className="h-4 w-4" /></button>}
          <button className="icon-btn !h-8 !w-8" disabled={auto} onClick={() => onChange({ resolved: !q.resolved })} aria-label={q.resolved ? 'Mark as open' : 'Mark as resolved'} title={q.resolved ? 'Mark as open' : 'Mark as resolved'}>{q.resolved ? <Undo2 className="h-4 w-4" /> : <Check className="h-4 w-4" />}</button>
        </div>
      </div>
    </li>
  );
}

export function QuestionsPanel({ questions, fields, onChange }) {
  const open = questions.filter((q) => !q.resolved && fields.find((f) => f.key === q.key)?.status !== 'confirmed');
  let activeRank = 0;
  const copyAll = async () => {
    if (!open.length) return toast('No open questions to copy.');
    (await copyText(questionsMessage(open))) ? toast.success('Questions copied to clipboard') : toast.error('Could not copy');
  };
  return (
    <Card id="questions-card" className="scroll-mt-24" title="Questions to Ask Your Client" subtitle="Resolve the most important unknowns before starting the project." action={<span className="no-print"><Button size="sm" variant="secondary" icon={Copy} onClick={copyAll}>Copy All Questions</Button></span>}>
      {questions.length === 0 ? <p className="py-4 text-center text-sm text-muted">Nothing is open - every field is confirmed. No questions needed.</p> : (
        <ol className="space-y-3">{questions.map((q) => {
          const field = fields.find((f) => f.key === q.key);
          const isOpen = !q.resolved && field?.status !== 'confirmed';
          const rank = isOpen ? ++activeRank : null;
          return <QuestionCard key={q.key} q={q} rank={rank} field={field} onChange={(p) => onChange(q.key, p)} />;
        })}</ol>
      )}
    </Card>
  );
}

export function AnsweredQuestionsPanel({ items = [] }) {
  if (!items.length) return null;
  return (
    <Card title="Answered" subtitle="Questions settled by the client's reply.">
      <ul className="divide-y divide-line">
        {items.map((it) => (
          <li key={it.key} className="py-2.5 first:pt-0 last:pb-0">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-ok" />
              <span className="text-xs font-semibold text-ink">{FIELD_LABELS[it.key] || it.key}</span>
            </div>
            <p className="mt-1 pl-6 text-xs text-muted">{it.text}</p>
            <p className="mt-1 pl-6 font-mono text-xs text-slate-700">Answer: “{it.answer}”</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function ReplyPanel({ value, onChange, onSubmit, onUndo, canUndo, loading, undoing, error, maxChars = DEFAULT_MAX_CHARS, currentChars = 0, messageCount = 1, maxMessages = 20 }) {
  const overChars = currentChars + value.trim().length > maxChars;
  const overMsgs = messageCount + 1 > maxMessages;
  const limitMsg = overMsgs
    ? `This thread already has ${maxMessages} messages.`
    : overChars
      ? `Adding this reply would exceed the ${maxChars.toLocaleString()}-character limit.`
      : '';

  return (
    <Card id="reply-card" className="scroll-mt-24" title="Got a reply? Paste the client's answers here" subtitle="Paste what your client wrote back to your questions. Only new or changed fields will update.">
      <textarea
        id="reply-textarea"
        rows={4}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={loading}
        aria-label="Client reply"
        placeholder={'Example:\n1. 15 March 2027\n2. Razorpay\n3. We will send all photos'}
        className="w-full resize-y rounded-lg border border-line bg-white p-3 font-mono text-[13px] leading-6 placeholder:text-faint focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-ring disabled:bg-soft"
      />
      {(limitMsg || error) && (
        <p role="alert" className="mt-2 text-[13px] text-bad">{limitMsg || error}</p>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button icon={Sparkles} onClick={onSubmit} loading={loading} disabled={!value.trim() || !!limitMsg}>Update brief</Button>
          <Button variant="ghost" size="sm" onClick={() => onChange(SAMPLE_REPLY)} disabled={loading}>Try sample reply</Button>
          {canUndo && (
            <Button variant="secondary" icon={Undo2} onClick={onUndo} loading={undoing} disabled={loading}>Undo last reply</Button>
          )}
        </div>
        <span className="text-xs text-faint">{(currentChars + value.length).toLocaleString()} / {maxChars.toLocaleString()} chars</span>
      </div>
    </Card>
  );
}

/* ---------- contradictions ---------- */
export function ConflictsPanel({ conflicts = [], messages = [], onSelectQuote, onResolve, busyId }) {
  if (!conflicts.length) return null;
  const msgMap = Object.fromEntries(messages.map((m) => [m.id, m]));
  const attr = (ev) => {
    const m = msgMap[ev?.messageId];
    return m ? `${m.sender || 'Client'}${m.sentAt ? `, ${m.sentAt}` : ''}` : 'Client';
  };

  return (
    <Card title="Contradictions" subtitle="Statements in the request that disagree with each other.">
      <div className="space-y-4">
        {conflicts.map((c) => {
          const isOpen = c.status === 'open';
          const busy = busyId === c.id;
          return (
            <div key={c.id} className={cx('rounded-lg border p-4', isOpen ? 'border-amber-200 bg-warn-tint/40' : 'border-line bg-page')}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <AlertTriangle className={cx('h-4 w-4 shrink-0', isOpen ? 'text-warn' : 'text-muted')} />
                  <p className="overflow-anywhere text-sm font-semibold text-ink">{c.explanation}</p>
                </div>
                {!isOpen && (
                  <div className="flex items-center gap-2">
                    <span className="rounded-full border border-indigo-100 bg-brand-tint px-2 py-0.5 text-[11px] font-medium text-brand">
                      {c.settledByReply ? "Settled by the client's reply" : `Decided by you (${c.status === 'first' ? 'First is right' : c.status === 'second' ? 'Second is right' : 'Not a conflict'})`}
                    </span>
                    {!c.settledByReply && <Button className="no-print" size="sm" variant="ghost" icon={Undo2} loading={busy} onClick={() => onResolve(c.id, 'open')}>Undo</Button>}
                  </div>
                )}
              </div>

              {isOpen && (
                <>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {[c.a, c.b].map((ev, idx) => (
                      <button key={idx} type="button" onClick={() => onSelectQuote?.(c.fieldKeys?.[0], ev?.messageId)}
                        className="min-w-0 rounded-lg border border-line bg-white p-3 text-left transition-colors hover:border-brand">
                        <p className="text-[11px] font-semibold text-muted">{idx === 0 ? 'First' : 'Second'} · {attr(ev)}</p>
                        <p className="overflow-anywhere mt-1 font-mono text-xs leading-relaxed text-slate-700">“{ev?.quote}”</p>
                      </button>
                    ))}
                  </div>
                  {c.question && <p className="overflow-anywhere mt-3 text-xs text-slate-700"><span className="font-semibold">Question to ask:</span> {c.question}</p>}
                  <div className="no-print mt-3 flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" loading={busy} onClick={() => onResolve(c.id, 'first')}>First is right</Button>
                    <Button size="sm" variant="secondary" loading={busy} onClick={() => onResolve(c.id, 'second')}>Second is right</Button>
                    <Button size="sm" variant="ghost" loading={busy} onClick={() => onResolve(c.id, 'dismissed')}>Not a conflict</Button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
