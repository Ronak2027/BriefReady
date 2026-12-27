import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Activity, AlertTriangle, BookText, Download, FileText, Plus, Search, Pencil, Trash2, Sliders, Users as UsersIcon, ScrollText, LayoutGrid, FlaskConical, UserCog, Zap } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, errFields, errMsg, http } from '../lib/api';
import { useAuth } from '../context/Auth';
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Modal, PageHeader, Pagination, Select, Skeleton, StatCard, Switch, Table, Tabs, TextInput } from '../components/ui';
import { cx, FIELD_LABELS, fmtDate, fmtDateTime } from '../lib/utils';

const shortDate = (s) => new Date(s + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const Pill = ({ tone = 'slate', children }) => (
  <span className={cx('inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold capitalize', { ok: 'border-emerald-200 bg-ok-tint text-ok-ink', warn: 'border-amber-200 bg-warn-tint text-warn-ink', bad: 'border-red-200 bg-bad-tint text-bad-ink', brand: 'border-indigo-100 bg-brand-tint text-brand', slate: 'border-line bg-soft text-muted' }[tone])}>{children}</span>
);
const useDebounced = (v, ms = 350) => { const [d, setD] = useState(v); useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]); return d; };

/* ---------------- Overview ---------------- */
function Overview() {
  const [s, setS] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => { setErr(''); api.admin.stats().then(setS).catch((e) => setErr(errMsg(e))); }, []);
  useEffect(load, [load]);
  if (err) return <div className="card"><ErrorState message={err} onRetry={load} /></div>;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard loading={!s} label="Total Users" value={s?.users} icon={UsersIcon} />
        <StatCard loading={!s} label="Total Briefs" value={s?.briefs} icon={FileText} tone="ok" />
        <StatCard loading={!s} label="Total Analyses" value={s?.analyses} icon={Zap} tone="brand" hint={s ? `${s.analysesToday} today, ${s.failedToday} failed` : undefined} />
        <StatCard loading={!s} label="Avg. analysis time" value={s ? `${(s.avgLatencyMs / 1000).toFixed(1)}s` : ''} icon={Activity} tone="warn" />
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,60fr)_minmax(0,40fr)]">
        <Card title="System Activity" subtitle="Analyses per day, with failures">
          {!s ? <Skeleton className="h-56" /> : (
            <div className="h-56" role="img" aria-label="Stacked bar chart of successful and failed analyses per day">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={s.perDay} margin={{ top: 4, right: 4, left: -22, bottom: 0 }}>
                  <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: '#94A3B8' }} tickLine={false} axisLine={false} interval={1} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#94A3B8' }} tickLine={false} axisLine={false} />
                  <Tooltip labelFormatter={shortDate} contentStyle={{ borderRadius: 8, border: '1px solid #E2E8F0', fontSize: 12 }} />
                  <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="ok" name="Successful" stackId="a" fill="#4F46E5" maxBarSize={26} />
                  <Bar dataKey="failed" name="Failed" stackId="a" fill="#EF4444" radius={[4, 4, 0, 0]} maxBarSize={26} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
        <Card title="Recent Activity" bodyClass="p-0">
          {!s ? <div className="space-y-3 p-5"><Skeleton className="h-10" /><Skeleton className="h-10" /></div> : s.recent.length === 0 ? <p className="p-8 text-center text-sm text-muted">No analyses yet.</p> : (
            <ul className="divide-y divide-line">
              {s.recent.map((r) => (
                <li key={r.id} className="flex items-start justify-between gap-3 px-5 py-3">
                  <div className="min-w-0"><p className="text-[13px] font-medium">{r.event}</p><p className="truncate text-xs text-muted">{r.user} - {r.description}</p></div>
                  <span className="shrink-0 text-xs text-faint">{fmtDateTime(r.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

/* ---------------- Users ---------------- */
function Users({ readOnly = false }) {
  const { user: me } = useAuth();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState(null);
  const [form, setForm] = useState({ role: 'user', isActive: true });
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const dq = useDebounced(q);
  const load = useCallback(() => { setErr(''); api.admin.users({ q: dq || undefined, page, limit: 10 }).then(setRes).catch((e) => setErr(errMsg(e))); }, [dq, page]);
  useEffect(load, [load]);
  useEffect(() => setPage(1), [dq]);

  const save = async () => {
    setBusy(true);
    try { await api.admin.patchUser(edit.id, form); toast.success('User updated'); setEdit(null); load(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try { await api.admin.deleteUser(del.id); toast.success('User deleted'); setDel(null); load(); } catch (e) { toast.error(errMsg(e)); setDel(null); } finally { setBusy(false); }
  };
  return (
    <Card title="Users" subtitle="Manage roles and account status." bodyClass="p-0"
      action={<div className="relative w-56"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" /><input className="input !h-9 pl-9" placeholder="Search users" aria-label="Search users" value={q} onChange={(e) => setQ(e.target.value)} /></div>}>
      {err ? <ErrorState message={err} onRetry={load} /> : !res ? <div className="space-y-3 p-5"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div> : res.items.length === 0 ? <EmptyState icon={UsersIcon} title="No users found" /> : (
        <>
          <Table>
            <thead><tr className="border-b border-line bg-page"><th className="th">User</th><th className="th">Email</th><th className="th">Role</th><th className="th">Account Status</th><th className="th">Briefs</th><th className="th">Joined</th><th className="th text-right">Actions</th></tr></thead>
            <tbody>
              {res.items.map((u) => (
                <tr key={u.id} className="border-b border-line last:border-0 hover:bg-page">
                  <td className="td font-medium">{u.name}{u.id === me.id && <span className="ml-1.5 text-xs text-faint">(you)</span>}</td>
                  <td className="td text-muted">{u.email}</td>
                  <td className="td"><Pill tone={u.role === 'admin' ? 'brand' : 'slate'}>{u.role}</Pill></td>
                  <td className="td"><Pill tone={u.isActive ? 'ok' : 'bad'}>{u.isActive ? 'Active' : 'Disabled'}</Pill></td>
                  <td className="td text-muted">{u.briefCount}</td>
                  <td className="td whitespace-nowrap text-muted">{fmtDate(u.createdAt)}</td>
                  <td className="td"><div className="flex justify-end">
                    <button className="icon-btn" title="Change role or status" aria-label={`Change ${u.name}`} disabled={readOnly || u.id === me.id} onClick={() => { setEdit(u); setForm({ role: u.role, isActive: u.isActive }); }}><UserCog className="h-4 w-4" /></button>
                    <button className="icon-btn hover:!bg-bad-tint hover:!text-bad" title="Delete user" aria-label={`Delete ${u.name}`} disabled={readOnly || u.id === me.id} onClick={() => setDel(u)}><Trash2 className="h-4 w-4" /></button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={res.page} limit={res.limit} total={res.total} onPage={setPage} />
        </>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Change user role" description={edit ? `${edit.name} (${edit.email})` : ''} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
        <div className="space-y-4">
          <Select label="Role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}><option value="user">User</option><option value="admin">Admin</option></Select>
          <label className="flex items-center justify-between gap-3 text-[13px] font-medium">Account active <Switch checked={form.isActive} onChange={(v) => setForm({ ...form, isActive: v })} label="Account active" /></label>
        </div>
      </Modal>
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} onConfirm={remove} loading={busy} title="Delete this user?" description={`${del?.name || ''} and all of their briefs will be permanently deleted. This cannot be undone.`} confirmLabel="Delete user" />
    </Card>
  );
}

/* ---------------- generic CRUD tab (terms, samples) ---------------- */
function CrudTab({ kind, title, subtitle, addLabel, columns, blank, renderForm, validate, noun, rowName, readOnly = false }) {
  const [items, setItems] = useState(null);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState(null); // {id?, ...}
  const [errs, setErrs] = useState({});
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setErr(''); api.admin.list(kind).then((d) => setItems(d.items)).catch((e) => setErr(errMsg(e))); }, [kind]);
  useEffect(load, [load]);

  const save = async () => {
    const v = validate(edit); setErrs(v);
    if (Object.keys(v).length) return;
    setBusy(true);
    const { _id, id, createdAt, updatedAt, __v, ...body } = edit;
    try {
      if (_id) await api.admin.update(kind, _id, body); else await api.admin.create(kind, body);
      toast.success(`${noun} ${_id ? 'updated' : 'added'}`); setEdit(null); load();
    } catch (e) { const f = errFields(e); if (Object.keys(f).length) setErrs(f); else toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const toggle = async (it, v) => {
    setItems((l) => l.map((x) => (x._id === it._id ? { ...x, isActive: v } : x)));
    try { await api.admin.update(kind, it._id, { isActive: v }); } catch (e) { toast.error(errMsg(e)); load(); }
  };
  const remove = async () => {
    setBusy(true);
    try { await api.admin.remove(kind, del._id); toast.success(`${noun} deleted`); setDel(null); load(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Card title={title} subtitle={subtitle} bodyClass="p-0" action={<Button size="sm" icon={Plus} disabled={readOnly} onClick={() => { setErrs({}); setEdit({ ...blank }); }}>{addLabel}</Button>}>
      {err ? <ErrorState message={err} onRetry={load} /> : !items ? <div className="space-y-3 p-5"><Skeleton className="h-10" /><Skeleton className="h-10" /></div> : items.length === 0 ? <EmptyState icon={BookText} title={`No ${noun.toLowerCase()}s yet`} action={<Button icon={Plus} disabled={readOnly} onClick={() => { setErrs({}); setEdit({ ...blank }); }}>{addLabel}</Button>} /> : (
        <Table>
          <thead><tr className="border-b border-line bg-page">{columns.map((c) => <th key={c.label} className="th">{c.label}</th>)}<th className="th">Status</th><th className="th text-right">Actions</th></tr></thead>
          <tbody>
            {items.map((it) => (
              <tr key={it._id} className="border-b border-line last:border-0 hover:bg-page">
                {columns.map((c) => <td key={c.label} className={cx('td', c.cls)}>{c.render(it)}</td>)}
                <td className="td"><Switch checked={it.isActive} disabled={readOnly} onChange={(v) => toggle(it, v)} label={`${it.isActive ? 'Disable' : 'Enable'} ${rowName(it)}`} /></td>
                <td className="td"><div className="flex justify-end">
                  <button className="icon-btn" title="Edit" aria-label={`Edit ${rowName(it)}`} disabled={readOnly} onClick={() => { setErrs({}); setEdit({ ...it }); }}><Pencil className="h-4 w-4" /></button>
                  <button className="icon-btn hover:!bg-bad-tint hover:!text-bad" title="Delete" aria-label={`Delete ${rowName(it)}`} disabled={readOnly} onClick={() => setDel(it)}><Trash2 className="h-4 w-4" /></button>
                </div></td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} size="lg" title={`${edit?._id ? 'Edit' : 'Add'} ${noun.toLowerCase()}`} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
        {edit && <div className="space-y-4">{renderForm(edit, (p) => setEdit({ ...edit, ...p }), errs)}
          <label className="flex items-center justify-between gap-3 text-[13px] font-medium">Active <Switch checked={edit.isActive} onChange={(v) => setEdit({ ...edit, isActive: v })} label="Active" /></label></div>}
      </Modal>
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} onConfirm={remove} loading={busy} title={`Delete this ${noun.toLowerCase()}?`} description={del ? `“${rowName(del)}” will be permanently deleted.` : ''} confirmLabel="Delete" />
    </Card>
  );
}

const riskTone = { high: 'bad', medium: 'warn', low: 'slate' };
const Terms = ({ readOnly }) => (
  <CrudTab kind="lexicon" noun="Vague term" readOnly={readOnly} title="Vague Terms Management" subtitle="Manage words and phrases that may indicate unclear client requirements." addLabel="Add Vague Term"
    blank={{ term: '', category: 'style', risk: 'medium', hint: '', isActive: true }} rowName={(t) => t.term}
    columns={[{ label: 'Term', render: (t) => <span className="font-mono text-[13px] font-medium">{t.term}</span> }, { label: 'Category', render: (t) => <Pill>{t.category}</Pill> }, { label: 'Risk Level', render: (t) => <Pill tone={riskTone[t.risk]}>{t.risk}</Pill> }]}
    validate={(t) => (t.term.trim().length < 2 ? { term: 'Enter at least 2 characters.' } : {})}
    renderForm={(t, set, e) => (<>
      <TextInput label="Term" value={t.term} error={e.term} maxLength={40} onChange={(x) => set({ term: x.target.value })} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="Category" value={t.category} onChange={(x) => set({ category: x.target.value })}>{['style', 'time', 'scope', 'quantity', 'other'].map((c) => <option key={c} value={c}>{c}</option>)}</Select>
        <Select label="Risk level" value={t.risk} onChange={(x) => set({ risk: x.target.value })}>{['low', 'medium', 'high'].map((c) => <option key={c} value={c}>{c}</option>)}</Select>
      </div>
      <TextInput label="Question hint (optional)" value={t.hint || ''} maxLength={200} hint="The kind of question this term needs." onChange={(x) => set({ hint: x.target.value })} />
    </>)} />
);

const Samples = ({ readOnly }) => (
  <CrudTab kind="samples" noun="Sample" readOnly={readOnly} title="Sample Requests" subtitle="Example client requests shown in the “Try a sample” menu." addLabel="Add Sample"
    blank={{ title: '', category: 'General', text: '', isActive: true }} rowName={(s) => s.title}
    columns={[{ label: 'Sample name', render: (s) => <span className="font-medium">{s.title}</span> }, { label: 'Category', render: (s) => <Pill>{s.category}</Pill> }, { label: 'Preview', cls: 'max-w-[260px] truncate text-muted', render: (s) => s.text }]}
    validate={(s) => ({ ...(!s.title.trim() ? { title: 'Enter a name.' } : {}), ...(!s.text.trim() ? { text: 'Enter the request text.' } : {}) })}
    renderForm={(s, set, e) => (<>
      <TextInput label="Name" value={s.title} error={e.title} maxLength={80} onChange={(x) => set({ title: x.target.value })} />
      <TextInput label="Category" value={s.category} maxLength={40} onChange={(x) => set({ category: x.target.value })} />
      <div><label className="label" htmlFor="st">Request text</label><textarea id="st" rows={6} maxLength={5000} value={s.text} onChange={(x) => set({ text: x.target.value })} className={cx('w-full rounded-lg border p-3 font-mono text-[13px] focus:outline-none focus:ring-2', e.text ? 'border-bad focus:ring-red-200' : 'border-line focus:border-brand focus:ring-brand-ring')} />{e.text && <p role="alert" className="mt-1.5 text-xs text-bad">{e.text}</p>}</div>
    </>)} />
);

/* ---------------- Risk weights ---------------- */
function Weights({ readOnly = false }) {
  const [s, setS] = useState(null);
  const [defaults, setDefaults] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [errs, setErrs] = useState({});
  const load = useCallback(() => { setErr(''); api.admin.settings().then((d) => { const { _id, __v, key, createdAt, updatedAt, ...rest } = d.settings; setS(rest); setDefaults(d.defaults); }).catch((e) => setErr(errMsg(e))); }, []);
  useEffect(load, [load]);
  if (err) return <div className="card"><ErrorState message={err} onRetry={load} /></div>;
  if (!s) return <Skeleton className="h-96" />;

  const setW = (k, v) => setS({ ...s, fieldWeights: { ...s.fieldWeights, [k]: v } });
  const setF = (k, v) => setS({ ...s, statusFactors: { ...s.statusFactors, [k]: v } });
  const num = (k) => (e) => setS({ ...s, [k]: e.target.value === '' ? '' : Number(e.target.value) });
  const save = async () => {
    const x = {};
    if (!(s.maxChars >= 500 && s.maxChars <= 20000)) x.maxChars = '500 to 20000';
    if (!(s.guestAnalysesPerHour >= 1 && s.guestAnalysesPerHour <= 50)) x.guestAnalysesPerHour = '1 to 50';
    if (!(s.userAnalysesPerDay >= 1 && s.userAnalysesPerDay <= 200)) x.userAnalysesPerDay = '1 to 200';
    if (!(s.minQuestions >= 1 && s.maxQuestions <= 10 && s.minQuestions <= s.maxQuestions)) x.minQuestions = 'Min 1, max 10, min not above max';
    setErrs(x);
    if (Object.keys(x).length) return toast.error('Please fix the highlighted values.');
    setBusy(true);
    try { await api.admin.saveSettings(s); toast.success('Settings saved. The next analysis uses them.'); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const Slider = ({ label, desc, value, onChange }) => (
    <div className="grid items-center gap-x-4 gap-y-1 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_60px]">
      <div><p className="text-[13px] font-medium">{label}</p><p className="text-xs text-muted">{desc}</p></div>
      <input type="range" min="0" max="1" step="0.05" value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} className="w-full accent-[#4F46E5]" />
      <input type="number" min="0" max="1" step="0.05" value={value} onChange={(e) => onChange(Math.min(1, Math.max(0, Number(e.target.value))))} aria-label={`${label} value`} className="input !h-9 !px-2 text-center" />
    </div>
  );
  return (
    <div className="space-y-5">
      <Card title="Field weights" subtitle="How costly it is to leave each field unanswered (0 to 1). Higher weights rank a field's question higher.">
        <div className="divide-y divide-line">{Object.keys(FIELD_LABELS).map((k) => <Slider key={k} label={FIELD_LABELS[k]} desc={`Weight for ${FIELD_LABELS[k].toLowerCase()}`} value={s.fieldWeights[k]} onChange={(v) => setW(k, v)} />)}</div>
      </Card>
      <Card title="Status factors" subtitle="Multiplier applied to the weight depending on how unclear the field is.">
        <div className="divide-y divide-line">
          <Slider label="Missing" desc="Field is not mentioned at all" value={s.statusFactors.missing} onChange={(v) => setF('missing', v)} />
          <Slider label="Unclear" desc="Field is mentioned but vague" value={s.statusFactors.unclear} onChange={(v) => setF('unclear', v)} />
        </div>
      </Card>
      <Card title="Limits" subtitle="Request size, rate limits and question count.">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextInput label="Maximum request length" type="number" value={s.maxChars} error={errs.maxChars} hint="Characters, 500-20000" onChange={num('maxChars')} />
          <TextInput label="Guest analyses per hour" type="number" value={s.guestAnalysesPerHour} error={errs.guestAnalysesPerHour} hint="1-50" onChange={num('guestAnalysesPerHour')} />
          <TextInput label="User analyses per day" type="number" value={s.userAnalysesPerDay} error={errs.userAnalysesPerDay} hint="1-200" onChange={num('userAnalysesPerDay')} />
          <div className="grid grid-cols-2 gap-3"><TextInput label="Min questions" type="number" value={s.minQuestions} error={errs.minQuestions} onChange={num('minQuestions')} /><TextInput label="Max questions" type="number" value={s.maxQuestions} onChange={num('maxQuestions')} /></div>
        </div>
      </Card>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={readOnly} onClick={() => { setS({ ...defaults }); setErrs({}); toast('Defaults loaded - press Save to apply.', { icon: 'ℹ️' }); }}>Reset to defaults</Button>
        <Button loading={busy} disabled={readOnly} onClick={save}>Save settings</Button>
      </div>
    </div>
  );
}

/* ---------------- Logs ---------------- */
function Logs() {
  const [f, setF] = useState({ result: 'all', from: '' });
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => { setErr(''); api.admin.logs({ result: f.result, from: f.from || undefined, page, limit: 10 }).then(setRes).catch((e) => setErr(errMsg(e))); }, [f, page]);
  useEffect(load, [load]);
  useEffect(() => setPage(1), [f]);
  const exportCsv = async () => {
    try {
      const r = await http.get('/admin/logs', { params: { format: 'csv', result: f.result, from: f.from || undefined }, responseType: 'blob' });
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(r.data), download: 'analysis-logs.csv' }); a.click(); URL.revokeObjectURL(a.href);
    } catch (e) { toast.error(errMsg(e, 'Could not export logs.')); }
  };
  const tone = { ok: 'ok', error: 'bad', blocked: 'warn' };
  return (
    <Card title="Usage Logs" subtitle="Every analysis attempt. Logs never contain the pasted text." bodyClass="p-0" action={<Button size="sm" variant="secondary" icon={Download} onClick={exportCsv}>Export CSV</Button>}>
      <div className="flex flex-wrap gap-3 border-b border-line p-4">
        <div><label htmlFor="lr" className="label">Result</label><select id="lr" className="input !h-10 w-40" value={f.result} onChange={(e) => setF({ ...f, result: e.target.value })}><option value="all">All results</option><option value="ok">Successful</option><option value="error">Errors</option><option value="blocked">Blocked</option></select></div>
        <div><label htmlFor="ld" className="label">From date</label><input id="ld" type="date" className="input !h-10 w-44" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></div>
      </div>
      {err ? <ErrorState message={err} onRetry={load} /> : !res ? <div className="space-y-3 p-5"><Skeleton className="h-10" /><Skeleton className="h-10" /></div> : res.items.length === 0 ? <EmptyState icon={ScrollText} title="No log entries" text="Nothing matches these filters." /> : (
        <>
          <Table>
            <thead><tr className="border-b border-line bg-page"><th className="th">Event</th><th className="th">User</th><th className="th">Timestamp</th><th className="th">Description</th></tr></thead>
            <tbody>{res.items.map((l) => (
              <tr key={l.id} className="border-b border-line last:border-0 hover:bg-page">
                <td className="td"><Pill tone={tone[l.result]}>{l.event}</Pill></td>
                <td className="td">{l.user}</td>
                <td className="td whitespace-nowrap text-muted">{fmtDateTime(l.createdAt)}</td>
                <td className="td text-muted">{l.description}{l.model ? <span className="ml-2 font-mono text-xs text-faint">{l.model}</span> : null}</td>
              </tr>))}
            </tbody>
          </Table>
          <Pagination page={res.page} limit={res.limit} total={res.total} onPage={setPage} />
        </>
      )}
    </Card>
  );
}

/* ---------------- page ---------------- */
export default function Admin() {
  const { user } = useAuth();
  const [tab, setTab] = useState('overview');
  if (user?.role !== 'admin') return <Navigate to="/dashboard" replace />;
  const readOnly = !!user?.isDemo;
  const tabs = [
    { id: 'overview', label: 'Overview', icon: LayoutGrid }, { id: 'users', label: 'Users', icon: UsersIcon }, { id: 'terms', label: 'Vague Terms', icon: AlertTriangle },
    { id: 'weights', label: 'Risk Weights', icon: Sliders }, { id: 'samples', label: 'Samples', icon: FlaskConical }, { id: 'logs', label: 'Logs', icon: ScrollText },
  ];
  return (
    <>
      <PageHeader title="Admin Console" subtitle="Manage users, analysis settings and application data." />
      {readOnly && (
        <div role="status" className="mb-5 rounded-lg border border-amber-200 bg-warn-tint px-4 py-3 text-[13px] font-medium text-warn-ink">
          Shared demo account - admin pages are read-only
        </div>
      )}
      <div className="mb-5"><Tabs tabs={tabs} value={tab} onChange={setTab} /></div>
      {tab === 'overview' ? <Overview /> : tab === 'users' ? <Users readOnly={readOnly} /> : tab === 'terms' ? <Terms readOnly={readOnly} /> : tab === 'weights' ? <Weights readOnly={readOnly} /> : tab === 'samples' ? <Samples readOnly={readOnly} /> : <Logs />}
    </>
  );
}
