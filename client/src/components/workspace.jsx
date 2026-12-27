import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, CornerDownRight, Eraser, Pencil, RotateCcw, Sparkles, CheckCircle2, Circle, Undo2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Button, Card, RiskBadge, StatusBadge, Progress, Select, Switch, Menu, STATUS_COLOR } from './ui';
import { buildSegments, copyText, cx, countsOf, FIELD_LABELS, questionsMessage, STATUS_LABEL } from '../lib/utils';

export const MAX_CHARS = 5000;
const PLACEHOLDER = 'Example: I need a modern e-commerce website for my clothing brand. It should have product listings, payment integration and a clean design...';

/* ---------- input ---------- */
export function InputPanel({ text, setText, title, setTitle, save, setSave, canSave, onAnalyze, loading, onCancel, samples, error, collapsed, onExpand }) {
  if (collapsed) {
    return (
      <div className="card flex items-center justify-between gap-3 px-5 py-3">
        <p className="min-w-0 truncate text-[13px] text-muted"><span className="font-semibold text-ink">Request analysed.</span> <span className="font-mono text-xs">{text.slice(0, 90)}{text.length > 90 ? '…' : ''}</span></p>
        <Button variant="secondary" size="sm" onClick={onExpand}>New analysis</Button>
      </div>
    );
  }
  const over = text.length > MAX_CHARS;
  return (
    <Card title="Original Client Request" subtitle="Paste the message exactly as the client sent it.">
      <div className="relative">
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={PLACEHOLDER} rows={7} disabled={loading} aria-label="Client request"
          className={cx('w-full resize-y rounded-lg border bg-white p-3 pb-8 font-mono text-[13px] leading-6 placeholder:text-faint focus:outline-none focus:ring-2 disabled:bg-soft', over ? 'border-bad focus:ring-red-200' : 'border-line focus:border-brand focus:ring-brand-ring')} />
        <span className={cx('pointer-events-none absolute bottom-2.5 right-3 text-xs', over ? 'font-semibold text-bad' : 'text-faint')}>{text.length.toLocaleString()} / {MAX_CHARS.toLocaleString()}</span>
      </div>
      {error && (
        <div role="alert" className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-bad-tint px-3 py-2 text-[13px] text-bad-ink">
          <span>{error}</span>
          {!loading && <Button size="sm" variant="secondary" onClick={onAnalyze}>Try again</Button>}
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {loading ? (
            <><Button loading disabled>Reading the request</Button><Button variant="secondary" onClick={onCancel}>Cancel</Button></>
          ) : (
            <>
              <Button icon={Sparkles} onClick={onAnalyze} disabled={!text.trim() || over}>Analyse Request</Button>
              <Menu align="left" label="Try a sample" trigger={<span className="btn-secondary cursor-pointer">Try a sample <ChevronDown className="h-4 w-4" /></span>}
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
      <p className="mt-4 text-xs text-faint">Pasted text is processed by Google Gemini. Please don't paste confidential client details.</p>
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

/* ---------- original request ---------- */
export function RequestViewer({ text, fields, vagueSpans, activeKey, onSelect, createdAt }) {
  const segs = useMemo(() => buildSegments(text, fields, vagueSpans), [text, fields, vagueSpans]);
  const active = fields.find((f) => f.key === activeKey);
  const next = (keys) => keys[(keys.indexOf(activeKey) + 1) % keys.length];
  return (
    <Card id="request-card" title="Original Client Request" subtitle={createdAt ? `Created ${new Date(createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : 'Select a highlight to see its linked field'}>
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Highlight legend">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-emerald-200" /> Confirmed</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-amber-200" /> Unclear</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm border-b-2 border-dotted border-slate-400" /> Vague word</span>
      </div>
      <p className="whitespace-pre-wrap break-words rounded-lg border border-line bg-page p-4 font-mono text-[13px] leading-7 text-slate-700">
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
      {active && (
        <div className="mt-3 animate-fadeUp rounded-lg border border-indigo-100 bg-brand-tint/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold">{FIELD_LABELS[active.key]}</span>
            <StatusBadge status={active.status} />
          </div>
          {active.quote && <p className="mt-2 border-l-2 border-brand pl-3 font-mono text-xs leading-5 text-slate-600">“{active.quote}”</p>}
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
export function BriefFieldCard({ field, pulse, active, onSelectQuote, onChange }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ value: field.value, status: field.status });
  const [fieldError, setFieldError] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!editing) { setDraft({ value: field.value, status: field.status }); setFieldError(''); } }, [field.value, field.status, editing]);
  const long = field.value.length > 170;
  const show = field.value || 'To be confirmed';
  const edited = field.status !== field.aiStatus || field.value !== field.aiValue;
  const addedByUser = !!field.value && !field.quote;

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
    <div id={`field-${field.key}`} className={cx('card scroll-mt-24 p-4 transition-colors duration-150', pulse && 'animate-pulseField border-brand', active && !pulse && 'border-indigo-300')}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">{FIELD_LABELS[field.key]}</h3>
          <StatusBadge status={field.status} />
          {edited && <span className="rounded-full bg-brand-tint px-2 py-0.5 text-[11px] font-semibold text-brand">Edited</span>}
          {addedByUser && <span className="rounded-full border border-indigo-100 bg-brand-tint px-2 py-0.5 text-[11px] font-medium text-brand">Added by you</span>}
        </div>
        <div className="flex shrink-0 items-center">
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
          <p className={cx('mt-2 text-sm leading-relaxed', !field.value ? 'text-faint' : 'text-slate-700', long && !open && 'line-clamp-3')}>{show}</p>
          {long && <button className="mt-1 flex items-center gap-1 text-xs font-semibold text-brand" onClick={() => setOpen(!open)}>{open ? <>Show less <ChevronUp className="h-3 w-3" /></> : <>Show more <ChevronDown className="h-3 w-3" /></>}</button>}
        </>
      )}

      {(field.quote || field.vagueTerms?.length > 0) && !editing && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {field.quote && (
            <button onClick={onSelectQuote} title="Show in the original request" className={cx('max-w-full truncate rounded-md border px-2 py-1 text-left font-mono text-[11.5px] hover:bg-soft', active ? 'border-brand bg-brand-tint text-brand' : 'border-line bg-page text-slate-600')}>“{field.quote}”</button>
          )}
          {field.vagueTerms?.map((t) => <span key={t} className="rounded-full border border-amber-200 bg-warn-tint px-2 py-0.5 text-[11px] font-medium text-warn-ink">vague: {t}</span>)}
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
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-tint text-[13px] font-bold text-brand">{rank}</span>
        <div className="min-w-0 flex-1">
          {editing ? (
            <div className="space-y-2">
              <textarea autoFocus rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={500} aria-label="Question text" className="w-full resize-y rounded-lg border border-line p-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-ring" />
              <div className="flex gap-2"><Button size="sm" onClick={() => { if (draft.trim()) onChange({ text: draft.trim() }); setEditing(false); }}>Save</Button><Button size="sm" variant="secondary" onClick={() => { setDraft(q.text); setEditing(false); }}>Cancel</Button></div>
            </div>
          ) : <p className={cx('text-sm font-medium leading-relaxed', resolved && 'line-through decoration-slate-300')}>{q.text}</p>}
          {q.reason && <p className="mt-1 text-xs leading-relaxed text-muted">{q.reason}</p>}
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <RiskBadge risk={q.risk} label={`${q.risk} priority`} />
            <span className="rounded-full bg-soft px-2 py-0.5 text-[11px] font-medium text-muted">{FIELD_LABELS[q.key]}</span>
            {auto && <span className="text-[11px] text-ok-ink">Field now confirmed</span>}
          </div>
        </div>
        <div className="flex shrink-0 items-center">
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
  const copyAll = async () => {
    if (!open.length) return toast('No open questions to copy.');
    (await copyText(questionsMessage(open))) ? toast.success('Questions copied to clipboard') : toast.error('Could not copy');
  };
  return (
    <Card title="Questions to Ask Your Client" subtitle="Resolve the most important unknowns before starting the project." action={<Button size="sm" variant="secondary" icon={Copy} onClick={copyAll}>Copy All Questions</Button>}>
      {questions.length === 0 ? <p className="py-4 text-center text-sm text-muted">Nothing is open - every field is confirmed. No questions needed.</p> : (
        <ol className="space-y-3">{questions.map((q, i) => <QuestionCard key={q.key} q={q} rank={i + 1} field={fields.find((f) => f.key === q.key)} onChange={(p) => onChange(q.key, p)} />)}</ol>
      )}
    </Card>
  );
}
