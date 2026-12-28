import { Component, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ArrowLeft, Check, Copy, Download, FileText, MoreHorizontal, Pencil, Save, Trash2, Info, CopyPlus, Loader2 } from 'lucide-react';
import { api, errCode, errMsg, isCancel } from '../lib/api';
import { useAuth } from '../context/Auth';
import { Button, BriefStatusBadge, ConfirmDialog, ErrorState, Logo, Menu, Modal } from '../components/ui';
import { AnalysisOverview, AnsweredQuestionsPanel, BriefFieldCard, CompletenessChecklist, ConflictsPanel, DEFAULT_MAX_CHARS, InputPanel, LoadingResult, QuestionsPanel, ReplyPanel, RequestViewer, ThreadReviewPanel } from '../components/workspace';
import { briefToText, buildWorkspaceData, copyText, cx, countsOf, download, FIELD_KEYS, GUEST_STORAGE_KEY, parseGuestState } from '../lib/utils';
import { resolveConflict } from '../lib/conflictLogic';
import { parseThread } from '../lib/thread';
import { EXAMPLE_RESULT, FALLBACK_SAMPLES } from '../lib/exampleBrief';

function readGuestState() {
  try {
    const raw = window.sessionStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return null;
    const parsed = parseGuestState(raw);
    if (!parsed) {
      window.sessionStorage.removeItem(GUEST_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeGuestState(state) {
  try {
    window.sessionStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore blocked or full sessionStorage
  }
}

function clearGuestState() {
  try {
    window.sessionStorage.removeItem(GUEST_STORAGE_KEY);
  } catch {
    // ignore blocked sessionStorage
  }
}

class WorkspaceErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto max-w-lg px-4 py-16 text-center">
          <div className="card p-8">
            <h2 className="text-lg font-semibold text-ink">Something went wrong</h2>
            <p className="mt-2 text-sm text-muted">We could not restore the previous workspace state.</p>
            <Button
              className="mt-5"
              onClick={() => {
                clearGuestState();
                this.setState({ hasError: false });
              }}
            >
              Start again
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const statusOf = (fields) => { const c = countsOf(fields); return c.missing === 0 && c.unclear === 0 ? 'completed' : c.confirmed === 0 ? 'draft' : 'needs_review'; };

function GuestHeader() {
  return (
    <header className="no-print sticky top-0 z-20 border-b border-line bg-white">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between px-4 lg:px-8">
        <div className="flex items-center gap-3"><Logo /><span className="hidden rounded-full bg-soft px-2.5 py-1 text-xs font-semibold text-muted sm:inline">Guest Workspace</span></div>
        <div className="flex items-center gap-2"><Button as={Link} to="/login" variant="secondary" size="sm">Login</Button><Button as={Link} to="/register" size="sm">Create Account</Button></div>
      </div>
    </header>
  );
}

export default function Workspace(props) {
  return (
    <WorkspaceErrorBoundary>
      <WorkspaceInner {...props} />
    </WorkspaceErrorBoundary>
  );
}

function WorkspaceInner({ guest = false }) {
  const { id: routeId } = useParams();
  const id = guest ? null : routeId;
  const nav = useNavigate();
  const { user } = useAuth();
  const signedIn = !!user && !guest;

  const savedGuest = guest ? readGuestState() : null;
  const [text, setText] = useState(savedGuest?.text || '');
  const [title, setTitle] = useState('');
  const [save, setSave] = useState(true);
  const [samples, setSamples] = useState(FALLBACK_SAMPLES);
  const [maxChars, setMaxChars] = useState(DEFAULT_MAX_CHARS);
  const [maxMessages, setMaxMessages] = useState(20);
  const [reviewMessages, setReviewMessages] = useState([]);
  const [phase, setPhase] = useState(savedGuest?.phase || 'input'); // input | review | loading | result | empty | error
  const [loadError, setLoadError] = useState('');
  const [inputError, setInputError] = useState('');
  const [inputErrorCode, setInputErrorCode] = useState('');
  const [data, setData] = useState(savedGuest?.data || null);
  const [replyDraft, setReplyDraft] = useState(savedGuest?.replyDraft || '');
  const [replySummary, setReplySummary] = useState(savedGuest?.replySummary || null);
  const [replyReviewMessages, setReplyReviewMessages] = useState(null);
  const [replyLoading, setReplyLoading] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [conflictBusyId, setConflictBusyId] = useState(null);
  const [replyError, setReplyError] = useState('');
  const [activeKey, setActiveKey] = useState(null);
  const [pulseKey, setPulseKey] = useState(null);
  const [dirty, setDirty] = useState(savedGuest?.dirty || false);
  const [saving, setSaving] = useState(false);
  const [limitNote, setLimitNote] = useState(savedGuest?.limitNote ?? null);
  const [delOpen, setDelOpen] = useState(false);
  const [delBusy, setDelBusy] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const abort = useRef(null);
  const submittingRef = useRef(false);
  const reqSeqRef = useRef(0);
  const dataRef = useRef(null);
  dataRef.current = data;

  useEffect(() => {
    if (!guest || phase === 'loading') return;
    writeGuestState({ text, data, phase, limitNote, dirty, replyDraft, replySummary });
  }, [guest, text, data, phase, limitNote, dirty, replyDraft, replySummary]);

  useEffect(() => {
    api.samples().then((d) => {
      const items = d.items || [];
      setSamples(items.length >= 3 ? items : FALLBACK_SAMPLES);
      if (d.limits?.maxChars) setMaxChars(d.limits.maxChars);
      if (d.limits?.maxMessages) setMaxMessages(d.limits.maxMessages);
    }).catch(() => setSamples(FALLBACK_SAMPLES));
  }, []);

  /* load a saved brief */
  const load = useCallback(async (briefId) => {
    setPhase('loading'); setLoadError('');
    try {
      const { brief } = await api.brief(briefId);
      setData(brief); setText(brief.requestText); setDirty(false); setPhase('result');
    } catch (e) { setLoadError(errMsg(e, 'Could not load this brief.')); setPhase('error'); }
  }, []);
  useEffect(() => {
    if (id && id !== 'new') { if (dataRef.current?.id !== id) load(id); }
    else if (!guest) { setData(null); setPhase('input'); setText(''); setTitle(''); setDirty(false); }
  }, [id, guest, load]);

  /* analyse */
  const runAnalysis = async (msgsToSend) => {
    if (submittingRef.current) return;
    setInputError('');
    setInputErrorCode('');
    submittingRef.current = true;
    const seq = ++reqSeqRef.current;
    const ctrl = new AbortController();
    abort.current = ctrl;
    setPhase('loading');
    try {
      const payload = msgsToSend?.length
        ? { messages: msgsToSend, title: title || undefined, save: signedIn ? save : false }
        : { text, title: title || undefined, save: signedIn ? save : false };
      const r = await api.analyze(payload, ctrl.signal);
      if (seq !== reqSeqRef.current) return;
      const res = r.result;
      if (res.empty || res.fields.every((f) => f.status === 'missing')) {
        setData(null);
        setLimitNote(guest ? r.remaining : null);
        setPhase('empty');
        setDirty(false);
        return;
      }
      setData(buildWorkspaceData(r, title, text, msgsToSend));
      setLimitNote(guest ? r.remaining : null);
      setPhase('result'); setDirty(false); setActiveKey(null);
      toast.success('Analysis completed');
      if (r.briefId) nav(`/workspace/${r.briefId}`, { replace: true });
    } catch (e) {
      if (seq !== reqSeqRef.current) return;
      if (isCancel(e)) { setPhase('input'); return; }
      setInputError(errMsg(e)); setInputErrorCode(errCode(e) || ''); setPhase('input'); toast.error(errMsg(e));
    } finally {
      if (seq === reqSeqRef.current) submittingRef.current = false;
    }
  };
  const analyze = () => {
    if (submittingRef.current) return;
    setInputError('');
    if (!text.trim()) return setInputError('Paste a client request first.');
    const parsed = parseThread(text);
    if (parsed.length > 1) {
      setReviewMessages(parsed);
      setPhase('review');
      return;
    }
    runAnalysis(parsed);
  };
  const cancel = () => {
    reqSeqRef.current++;
    submittingRef.current = false;
    abort.current?.abort();
    setPhase('input');
  };

  /* edits */
  const patchField = (key, p) => {
    setData((d) => ({
      ...d,
      fields: d.fields.map((f) => {
        if (f.key !== key) return f;
        const nextStatus = p.status ?? f.status;
        const nextValue = p.value !== undefined ? p.value : f.value;
        return {
          ...f,
          ...p,
          edited: nextStatus !== f.aiStatus || nextValue !== f.aiValue,
          pendingClientUpdate: null,
        };
      }),
    }));
    setDirty(true);
  };
  const patchQuestion = (key, p) => {
    setData((d) => ({ ...d, questions: d.questions.map((q) => (q.key === key ? { ...q, ...p } : q)) }));
    setDirty(true);
  };
  const select = (key) => {
    setActiveKey(key); setPulseKey(key);
    document.getElementById(`field-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => setPulseKey((k) => (k === key ? null : k)), 1000);
  };
  const selectQuote = (key, messageId) => {
    setActiveKey(key);
    const el = (messageId && document.getElementById(`msg-${messageId}`)) || document.getElementById('request-card');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  /* persistence */
  const persist = useCallback(async (silent) => {
    const d = dataRef.current;
    if (!d?.id || !signedIn) return true;
    setSaving(true);
    try {
      const { brief } = await api.patchBrief(d.id, {
        title: d.title,
        fields: d.fields.map(({ key, status, value }) => ({ key, status, value })),
        questions: d.questions.map(({ key, text, resolved }) => ({ key, text, resolved })),
      });
      setDirty(false);
      setData((cur) => ({ ...cur, title: brief.title }));
      if (!silent) toast.success('Brief saved');
      return true;
    } catch (e) {
      toast.error(errMsg(e, 'Could not save changes.'));
      return false;
    } finally { setSaving(false); }
  }, [signedIn]);
  useEffect(() => {
    if (!dirty || !signedIn || !data?.id) return;
    const t = setTimeout(() => persist(true), 1500);
    return () => clearTimeout(t);
  }, [dirty, data, signedIn, persist]);

  const rename = async () => {
    const t = newTitle.trim();
    if (!t) return;
    setData((d) => ({ ...d, title: t })); setRenaming(false);
    if (data.id) { try { await api.patchBrief(data.id, { title: t }); toast.success('Brief renamed'); } catch (e) { toast.error(errMsg(e)); } }
  };
  const duplicate = async () => {
    try { const { brief } = await api.duplicateBrief(data.id); toast.success('Brief duplicated'); nav(`/workspace/${brief.id}`); } catch (e) { toast.error(errMsg(e)); }
  };
  const remove = async () => {
    setDelBusy(true);
    try { await api.deleteBrief(data.id); toast.success('Brief deleted'); nav('/history'); } catch (e) { toast.error(errMsg(e)); setDelBusy(false); }
  };
  const exportMd = () => { download(`${(data.title || 'brief').replace(/[^\w-]+/g, '-').slice(0, 50)}.md`, briefToText(data.title, data.fields, data.questions, data.messages, data.conflicts)); toast.success('Brief downloaded'); };
  const copyBrief = async () => { (await copyText(briefToText(data.title, data.fields, data.questions, data.messages, data.conflicts))) ? toast.success('Brief copied to clipboard') : toast.error('Could not copy'); };
  const viewExampleResult = () => {
    setData(EXAMPLE_RESULT);
    setReplySummary(null);
    setReplyError('');
    setDirty(false);
    setPhase('result');
    setActiveKey(null);
  };

  const backToMyText = () => {
    setData(null);
    setPhase('input');
    setDirty(false);
  };

  const reset = () => { if (guest) { clearGuestState(); setData(null); setReviewMessages([]); setReplyDraft(''); setReplySummary(null); setReplyError(''); setPhase('input'); setDirty(false); setInputError(''); setInputErrorCode(''); } else nav('/workspace/new'); };

  const runReply = async (reviewedMsgs = null) => {
    if (replyLoading || !data) return;
    if (!reviewedMsgs && !replyDraft.trim()) return;
    setReplyError('');
    if (signedIn && data.id && dirty) {
      const ok = await persist(true);
      if (!ok) {
        setReplyError('Could not save your pending edits. Please save before updating with a reply.');
        return;
      }
    }
    setReplyLoading(true);
    const body = reviewedMsgs?.length ? { replyMessages: reviewedMsgs } : { replyText: replyDraft };
    try {
      if (signedIn && data.id) {
        const r = await api.replyBrief(data.id, body);
        setData(r.brief);
        setText(r.brief.requestText);
        setReplySummary(r.summary);
        setReplyDraft('');
        setReplyReviewMessages(null);
        setDirty(false);
        toast.success('Brief updated from reply');
      } else {
        const r = await api.replyGuest({
          ...body,
          brief: {
            messages: data.messages || [{ id: 'm1', sender: 'Client', role: 'client', text: data.requestText }],
            fields: data.fields,
            questions: data.questions,
            answeredQuestions: data.answeredQuestions || [],
            conflicts: data.conflicts || [],
          },
        });
        const snap = {
          messages: data.messages,
          requestText: data.requestText,
          fields: data.fields,
          questions: data.questions,
          answeredQuestions: data.answeredQuestions || [],
          conflicts: data.conflicts || [],
          vagueSpansByMsg: data.vagueSpansByMsg || {},
        };
        setData((cur) => ({
          ...cur,
          ...r.result,
          lastSnapshot: snap,
        }));
        setText(r.result.requestText);
        setLimitNote(guest ? r.remaining : null);
        setReplySummary(r.summary);
        setReplyDraft('');
        setReplyReviewMessages(null);
        toast.success('Brief updated from reply');
      }
    } catch (e) {
      setReplyError(errMsg(e));
      toast.error(errMsg(e));
    } finally {
      setReplyLoading(false);
    }
  };

  const submitReply = () => {
    if (replyLoading || !replyDraft.trim() || !data) return;
    const parsed = parseThread(replyDraft);
    const roleBySender = new Map((data.messages || []).map((m) => [String(m.sender || '').trim().toLowerCase(), m.role]));
    const withRoles = parsed.map((m) => ({
      ...m,
      role: roleBySender.get(String(m.sender || '').trim().toLowerCase()) || m.role || 'client',
    }));
    const distinctSenders = new Set(withRoles.map((m) => String(m.sender || '').trim().toLowerCase()));
    if (withRoles.length > 1 && distinctSenders.size > 1) {
      setReplyReviewMessages(withRoles);
      return;
    }
    runReply(null);
  };

  const undoLastReply = async () => {
    if (!data || undoing) return;
    setUndoing(true);
    try {
      if (signedIn && data.id) {
        const r = await api.undoReply(data.id);
        setData(r.brief);
        setText(r.brief.requestText);
        setReplySummary(null);
        toast.success('Last reply undone');
      } else if (data.lastSnapshot) {
        const snap = data.lastSnapshot;
        setData((cur) => ({ ...cur, ...snap, lastSnapshot: null }));
        setText(snap.requestText);
        setReplySummary(null);
        toast.success('Last reply undone');
      }
    } catch (e) {
      toast.error(errMsg(e, 'Could not undo.'));
    } finally {
      setUndoing(false);
    }
  };

  const resolvePending = async (key, choice) => {
    if (signedIn && data?.id) {
      if (dirty && !(await persist(true))) return;
      try {
        const r = await api.patchBrief(data.id, { fields: [{ key, resolvePending: choice }] });
        setData(r.brief);
        toast.success(choice === 'client' ? 'Updated to client answer' : 'Kept your edit');
      } catch (e) {
        toast.error(errMsg(e));
      }
      return;
    }
    setData((cur) => ({
      ...cur,
      fields: cur.fields.map((f) => {
        if (f.key !== key || !f.pendingClientUpdate) return f;
        if (choice === 'mine') return { ...f, pendingClientUpdate: null };
        const p = f.pendingClientUpdate;
        return {
          ...f,
          value: p.value,
          status: p.status,
          evidence: p.evidence || [],
          history: p.history || f.history,
          quote: p.evidence?.[0]?.quote || null,
          start: p.evidence?.[0]?.start,
          end: p.evidence?.[0]?.end,
          edited: false,
          pendingClientUpdate: null,
        };
      }),
    }));
  };

  const handleConflictChoice = async (conflictId, choice) => {
    if (!data) return;
    if (signedIn && data.id) {
      if (dirty && !(await persist(true))) return;
      setConflictBusyId(conflictId);
      try {
        const r = await api.resolveConflict(data.id, { conflictId, choice });
        setData(r.brief);
        toast.success(choice === 'open' ? 'Conflict restored' : 'Choice saved');
      } catch (e) {
        toast.error(errMsg(e));
      } finally {
        setConflictBusyId(null);
      }
      return;
    }
    setData((cur) => resolveConflict(cur, conflictId, choice));
    toast.success(choice === 'open' ? 'Conflict restored' : 'Choice saved');
  };

  const hasResult = phase === 'result' && data;
  const busyLoad = phase === 'loading' && !!id && id !== 'new' && !data;

  const body = (
    <div className={cx('space-y-5', guest && 'mx-auto w-full max-w-[1440px] px-4 py-7 lg:px-8')}>
      {guest && !hasResult && (
        <div>
          <h1 className="text-[26px] font-bold tracking-tight">Turn your request into a clear brief.</h1>
          <p className="mt-1 text-sm text-muted">Paste a client message to extract requirements and identify missing information.</p>
        </div>
      )}
      {!guest && !hasResult && phase !== 'error' && (
        <div><h1 className="text-[26px] font-bold tracking-tight">New Brief</h1><p className="mt-1 text-sm text-muted">Paste a client message to extract requirements and identify missing information.</p></div>
      )}

      {phase === 'error' && <div className="card"><ErrorState message={loadError} onRetry={() => load(id)} /></div>}

      {!busyLoad && phase !== 'error' && phase !== 'empty' && phase !== 'review' && (
        <InputPanel text={text} setText={setText} title={title} setTitle={setTitle} save={save} setSave={setSave} canSave={signedIn && !hasResult}
          onAnalyze={analyze} loading={phase === 'loading'} onCancel={cancel} samples={samples} error={inputError} errorCode={inputErrorCode} onViewExample={viewExampleResult} collapsed={hasResult} onExpand={data?.isExample ? backToMyText : reset} maxChars={maxChars} />
      )}

      {phase === 'review' && (
        <ThreadReviewPanel
          messages={reviewMessages}
          onChange={setReviewMessages}
          onAnalyze={() => runAnalysis(reviewMessages)}
          onTreatAsOne={() => runAnalysis([{ id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: null, kind: 'request', text }])}
          onBack={() => setPhase('input')}
          loading={phase === 'loading'}
        />
      )}

      {guest && !hasResult && (
        <p className="flex items-start gap-2 text-xs text-muted"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Guests can run a few analyses per hour and nothing is saved. <Link to="/register" className="font-semibold text-brand hover:underline">Create an account</Link> to keep your briefs.</p>
      )}

      {phase === 'loading' && <LoadingResult />}

      {phase === 'empty' && (
        <div className="card flex flex-col items-center px-6 py-12 text-center">
          <p className="text-base font-semibold text-ink">We could not find a project request in this text</p>
          <p className="mt-1.5 max-w-md text-sm text-muted">Paste a real client message describing what needs to be built, or try one of the built-in samples.</p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <Button onClick={() => setPhase('input')}>Edit text</Button>
            <Menu align="left" label="Try a sample" triggerClassName="btn-secondary" trigger="Try a sample"
              items={(samples.length ? samples : [{ id: 'none', title: 'No samples available', text: '' }]).map((s) => ({ label: s.title, disabled: !s.text, onClick: () => { setText(s.text); setInputError(''); setPhase('input'); } }))} />
          </div>
        </div>
      )}

      {hasResult && (
        <>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="overflow-anywhere min-w-0 pb-0.5 text-[22px] font-bold leading-snug tracking-tight sm:text-[26px]">{data.title}</h1>
                <BriefStatusBadge status={statusOf(data.fields)} />
                {signedIn && data.id && <button className="icon-btn" aria-label="Rename brief" onClick={() => { setNewTitle(data.title); setRenaming(true); }}><Pencil className="h-4 w-4" /></button>}
              </div>
              <p className="mt-1 flex items-center gap-1.5 text-xs text-muted" aria-live="polite">
                {guest || !data.id ? 'Not saved - this brief only lives in this tab' : saving ? <><Loader2 className="h-3 w-3 animate-spin" /> Saving…</> : dirty ? 'Unsaved changes' : <><Check className="h-3 w-3 text-ok" /> All changes saved</>}
              </p>
            </div>
            <div className="no-print flex flex-wrap items-center gap-2">
              {signedIn && data.id && <Button icon={Save} onClick={() => persist(false)} loading={saving} disabled={!dirty}>Save Changes</Button>}
              <Menu label="Export" triggerClassName="btn-secondary" trigger={<><Download className="h-4 w-4" /> Export</>}
                items={[{ label: 'Download as Markdown', icon: FileText, onClick: exportMd }, { label: 'Copy as text', icon: Copy, onClick: copyBrief }]} />
              {signedIn && data.id && (
                <Menu label="More options" triggerClassName="icon-btn border border-line bg-white !h-10 !w-10" trigger={<MoreHorizontal className="h-4 w-4" />}
                  items={[{ label: 'Rename', icon: Pencil, onClick: () => { setNewTitle(data.title); setRenaming(true); } }, { label: 'Duplicate', icon: CopyPlus, onClick: duplicate }, { label: 'Delete brief', icon: Trash2, danger: true, onClick: () => setDelOpen(true) }]} />
              )}
            </div>
          </div>

          {data.isExample && guest && (
            <div role="status" className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-warn-tint px-4 py-3 text-[13px] text-warn-ink">
              <span><strong>Saved example brief.</strong> This is a sample result, not an analysis of your pasted text.</span>
              <Button size="sm" variant="secondary" onClick={backToMyText}>Back to my text</Button>
            </div>
          )}

          {data.isExample && !guest && (
            <div role="status" className="no-print rounded-lg border border-amber-200 bg-warn-tint px-4 py-3 text-[13px] text-warn-ink">
              <strong>Example brief.</strong> Try the buttons, your changes can be undone.
            </div>
          )}

          {guest && !data.isExample && (
            <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border border-indigo-100 bg-brand-tint px-4 py-3 text-[13px]">
              <span className="text-slate-700"><Info className="mr-1.5 inline h-4 w-4 text-brand" />Edits here stay in this tab and nothing is saved. Create an account to save briefs{limitNote != null && ` (${limitNote} guest ${limitNote === 1 ? 'analysis' : 'analyses'} left this hour)`}.</span>
              <Link to="/register" className="font-semibold text-brand hover:underline">Create account</Link>
            </div>
          )}

          {replySummary && (
            <div
              role="status"
              className={cx(
                'rounded-lg border px-4 py-3 text-[13px] font-medium',
                !replySummary.allConfirmed && replySummary.settled === 0 && replySummary.changed === 0
                  ? 'border-amber-200 bg-warn-tint text-warn-ink'
                  : 'border-emerald-200 bg-ok-tint text-ok-ink',
              )}
            >
              {replySummary.allConfirmed
                ? 'All fields are Confirmed — this brief is ready!'
                : replySummary.settled === 0 && replySummary.changed === 0
                  ? "This reply did not answer any open question, so nothing changed. Paste the client's answers, for example: Launch on 15 March 2027. Use Razorpay."
                  : `${replySummary.settled} ${replySummary.settled === 1 ? 'field' : 'fields'} settled, ${replySummary.changed} changed, ${replySummary.openQuestions} ${replySummary.openQuestions === 1 ? 'question' : 'questions'} still open.`}
            </div>
          )}

          {(() => {
            const allConfirmed = data.fields?.every((f) => f.status === 'confirmed');
            const hasOpenConflict = (data.conflicts || []).some((c) => c.status === 'open');
            const goToQuestions = () => document.getElementById('questions-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            const goToReply = () => {
              const card = document.getElementById('reply-card');
              const ta = document.getElementById('reply-textarea');
              card?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              if (ta) setTimeout(() => ta.focus({ preventScroll: true }), 150);
            };
            return (
              <div className="no-print rounded-lg border border-line bg-white px-4 py-3 text-[13px] shadow-card">
                <p className="font-semibold text-ink">What to do next</p>
                {allConfirmed ? (
                  <p className="mt-1 text-slate-700">Your brief is complete. Export it and start the project.</p>
                ) : (
                  <ol className="mt-1.5 list-inside list-decimal space-y-1 text-slate-700">
                    <li>Check the brief below.</li>
                    {hasOpenConflict && <li>Choose which statement is right in Contradictions.</li>}
                    <li>
                      <button type="button" onClick={goToQuestions} className="text-left font-medium text-brand hover:underline">
                        Copy the questions and send them to your client.
                      </button>
                    </li>
                    <li>
                      <button type="button" onClick={goToReply} className="text-left font-medium text-brand hover:underline">
                        When the client answers, paste their reply in the reply box.
                      </button>
                    </li>
                  </ol>
                )}
              </div>
            );
          })()}

          <div className="grid items-start gap-5 lg:grid-cols-[38%_minmax(0,1fr)]">
            <div className="min-w-0 space-y-5 lg:sticky lg:top-24">
              <RequestViewer text={data.requestText} messages={data.messages} fields={data.fields} vagueSpans={data.vagueSpans || []} vagueSpansByMsg={data.vagueSpansByMsg || {}} activeKey={activeKey} onSelect={select} createdAt={data.createdAt} />
              <AnalysisOverview fields={data.fields} />
            </div>
            <div className="min-w-0 space-y-5">
              <ConflictsPanel
                conflicts={data.conflicts || []}
                messages={data.messages || []}
                onSelectQuote={(k, msgId) => selectQuote(k, msgId)}
                onResolve={handleConflictChoice}
                busyId={conflictBusyId}
              />
              <section className="card">
                <header className="border-b border-line px-5 py-4"><h2 className="text-[15px] font-semibold">Generated Project Brief</h2><p className="mt-0.5 text-xs text-muted">Review and refine the information extracted from the request.</p></header>
                <div className="space-y-3 p-4">
                  {FIELD_KEYS.map((k) => data.fields.find((f) => f.key === k)).filter(Boolean).map((f) => (
                    <BriefFieldCard key={f.key} field={f} messages={data.messages || []} active={activeKey === f.key} pulse={pulseKey === f.key} highlighted={replySummary?.changedKeys?.includes(f.key)} onSelectQuote={(msgId) => selectQuote(f.key, msgId)} onChange={(p) => patchField(f.key, p)} onResolvePending={(c) => resolvePending(f.key, c)} />
                  ))}
                </div>
              </section>
              <CompletenessChecklist fields={data.fields} />
              <QuestionsPanel questions={data.questions} fields={data.fields} onChange={patchQuestion} />
              <AnsweredQuestionsPanel items={data.answeredQuestions || []} />
              <div className="no-print">
                {replyReviewMessages ? (
                <ThreadReviewPanel
                  messages={replyReviewMessages}
                  onChange={setReplyReviewMessages}
                  onAnalyze={() => runReply(replyReviewMessages)}
                  onTreatAsOne={() => runReply([{ id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: null, kind: 'reply', text: replyDraft }])}
                  onBack={() => setReplyReviewMessages(null)}
                  loading={replyLoading}
                />
              ) : (
                <ReplyPanel
                  value={replyDraft}
                  onChange={(v) => { setReplyDraft(v); setReplyError(''); }}
                  onSubmit={submitReply}
                  onUndo={undoLastReply}
                  canUndo={!!data.lastSnapshot}
                  loading={replyLoading}
                  undoing={undoing}
                  error={replyError}
                  maxChars={maxChars}
                  currentChars={(data.messages || []).reduce((n, m) => n + (m.text?.length || 0), 0) || data.requestText?.length || 0}
                  messageCount={(data.messages || []).length || 1}
                  maxMessages={maxMessages}
                />
              )}
              </div>
            </div>
          </div>

          <div className="no-print flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
            <Button variant="ghost" as={Link} to={guest ? '/' : '/dashboard'} icon={ArrowLeft}>{guest ? 'Back to home' : 'Back to Dashboard'}</Button>
            <div className="flex flex-wrap gap-2">
              {signedIn && data.id && <Button icon={Save} onClick={() => persist(false)} loading={saving} disabled={!dirty}>Save Brief</Button>}
              <Button variant="secondary" icon={Download} onClick={exportMd}>Export Brief</Button>
            </div>
          </div>
        </>
      )}

      <ConfirmDialog open={delOpen} onClose={() => setDelOpen(false)} onConfirm={remove} loading={delBusy} title="Delete this brief?" description={`“${data?.title || ''}” will be permanently deleted. This cannot be undone.`} confirmLabel="Delete brief" />
      <Modal open={renaming} onClose={() => setRenaming(false)} title="Rename brief" footer={<><Button variant="secondary" onClick={() => setRenaming(false)}>Cancel</Button><Button onClick={rename} disabled={!newTitle.trim()}>Save</Button></>}>
        <input className="input" value={newTitle} maxLength={120} onChange={(e) => setNewTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && rename()} aria-label="Brief title" />
      </Modal>
    </div>
  );

  if (guest) return <div className="min-h-screen bg-page"><GuestHeader />{body}</div>;
  return body;
}
