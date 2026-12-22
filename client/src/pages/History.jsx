import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { CopyPlus, ExternalLink, FilePlus2, FileText, Pencil, Search, Trash2, X } from 'lucide-react';
import { api, errMsg } from '../lib/api';
import { BriefStatusBadge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Menu, Modal, PageHeader, Pagination, Progress, Skeleton, Table } from '../components/ui';
import { fmtDate } from '../lib/utils';

const LIMIT = 10;
const useDebounced = (v, ms = 350) => { const [d, setD] = useState(v); useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]); return d; };

export default function History() {
  const nav = useNavigate();
  const [f, setF] = useState({ q: '', status: 'all', sort: 'newest', from: '' });
  const [page, setPage] = useState(1);
  const [res, setRes] = useState(null);
  const [error, setError] = useState('');
  const [del, setDel] = useState(null);
  const [delBusy, setDelBusy] = useState(false);
  const [ren, setRen] = useState(null);
  const [renVal, setRenVal] = useState('');
  const q = useDebounced(f.q);

  const load = useCallback(() => {
    setError('');
    api.briefs({ q: q || undefined, status: f.status, sort: f.sort, from: f.from || undefined, page, limit: LIMIT })
      .then(setRes).catch((e) => setError(errMsg(e, 'Could not load your briefs.')));
  }, [q, f.status, f.sort, f.from, page]);
  useEffect(load, [load]);
  useEffect(() => setPage(1), [q, f.status, f.sort, f.from]);

  const filtered = f.q || f.status !== 'all' || f.from || f.sort !== 'newest';
  const clear = () => setF({ q: '', status: 'all', sort: 'newest', from: '' });

  const doDelete = async () => {
    setDelBusy(true);
    try { await api.deleteBrief(del.id); toast.success('Brief deleted'); setDel(null); if (res.items.length === 1 && page > 1) setPage(page - 1); else load(); } catch (e) { toast.error(errMsg(e)); } finally { setDelBusy(false); }
  };
  const duplicate = async (b) => { try { await api.duplicateBrief(b.id); toast.success('Brief duplicated'); load(); } catch (e) { toast.error(errMsg(e)); } };
  const rename = async () => {
    if (!renVal.trim()) return;
    try { await api.patchBrief(ren.id, { title: renVal.trim() }); toast.success('Brief renamed'); setRen(null); load(); } catch (e) { toast.error(errMsg(e)); }
  };

  return (
    <>
      <PageHeader title="Brief History" subtitle="View and manage all your previous project briefs."><Button as={Link} to="/workspace/new" icon={FilePlus2}>New Brief</Button></PageHeader>

      <Card className="mb-5" bodyClass="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="relative min-w-[220px] flex-1">
            <label htmlFor="hs" className="label">Search</label>
            <Search className="pointer-events-none absolute bottom-3 left-3 h-4 w-4 text-faint" />
            <input id="hs" className="input !h-10 pl-9" placeholder="Search by brief name or request text" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          </div>
          <div><label htmlFor="hst" className="label">Status</label>
            <select id="hst" className="input !h-10 w-44" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
              <option value="all">All statuses</option><option value="completed">Completed</option><option value="needs_review">Needs Review</option><option value="draft">Draft</option>
            </select></div>
          <div><label htmlFor="hso" className="label">Sort</label>
            <select id="hso" className="input !h-10 w-40" value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value })}>
              <option value="newest">Newest</option><option value="oldest">Oldest</option><option value="updated">Recently updated</option><option value="name">Name (A-Z)</option>
            </select></div>
          <div><label htmlFor="hd" className="label">Created after</label><input id="hd" type="date" className="input !h-10 w-44" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></div>
          <Button variant="ghost" icon={X} onClick={clear} disabled={!filtered}>Clear filters</Button>
        </div>
      </Card>

      <section className="card overflow-hidden">
        {error ? <ErrorState message={error} onRetry={load} /> : !res ? (
          <div className="space-y-3 p-5">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
        ) : res.items.length === 0 ? (
          filtered ? <EmptyState icon={Search} title="No briefs match your filters" text="Try a different search or clear the filters." action={<Button variant="secondary" onClick={clear}>Clear filters</Button>} />
            : <EmptyState icon={FileText} title="No briefs yet" text="Create your first brief to get started." action={<Button as={Link} to="/workspace/new" icon={FilePlus2}>Create New Brief</Button>} />
        ) : (
          <>
            <Table>
              <thead><tr className="border-b border-line bg-page"><th className="th">Brief Name</th><th className="th">Created</th><th className="th">Last Updated</th><th className="th">Status</th><th className="th w-40">Completion</th><th className="th w-36 text-right">Actions</th></tr></thead>
              <tbody>
                {res.items.map((b) => (
                  <tr key={b.id} className="h-14 border-b border-line last:border-0 hover:bg-page">
                    <td className="td max-w-[300px]"><Link to={`/workspace/${b.id}`} className="block truncate font-medium hover:text-brand">{b.title}</Link></td>
                    <td className="td whitespace-nowrap text-muted">{fmtDate(b.createdAt)}</td>
                    <td className="td whitespace-nowrap text-muted">{fmtDate(b.updatedAt)}</td>
                    <td className="td"><BriefStatusBadge status={b.status} /></td>
                    <td className="td"><div className="flex items-center gap-2"><Progress value={b.completion} /><span className="w-9 text-right text-xs text-muted">{b.completion}%</span></div></td>
                    <td className="td">
                      <div className="flex justify-end">
                        <button className="icon-btn" title="Open" aria-label={`Open ${b.title}`} onClick={() => nav(`/workspace/${b.id}`)}><ExternalLink className="h-4 w-4" /></button>
                        <button className="icon-btn" title="Rename" aria-label={`Rename ${b.title}`} onClick={() => { setRen(b); setRenVal(b.title); }}><Pencil className="h-4 w-4" /></button>
                        <button className="icon-btn" title="Duplicate" aria-label={`Duplicate ${b.title}`} onClick={() => duplicate(b)}><CopyPlus className="h-4 w-4" /></button>
                        <button className="icon-btn hover:!bg-bad-tint hover:!text-bad" title="Delete" aria-label={`Delete ${b.title}`} onClick={() => setDel(b)}><Trash2 className="h-4 w-4" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={res.page} limit={res.limit} total={res.total} onPage={setPage} />
          </>
        )}
      </section>

      <ConfirmDialog open={!!del} onClose={() => setDel(null)} onConfirm={doDelete} loading={delBusy} title="Delete this brief?" description={`“${del?.title || ''}” will be permanently deleted. This cannot be undone.`} confirmLabel="Delete brief" />
      <Modal open={!!ren} onClose={() => setRen(null)} title="Rename brief" footer={<><Button variant="secondary" onClick={() => setRen(null)}>Cancel</Button><Button onClick={rename} disabled={!renVal.trim()}>Save</Button></>}>
        <label htmlFor="rn" className="label">Title</label>
        <input id="rn" className="input" value={renVal} maxLength={120} onChange={(e) => setRenVal(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && rename()} />
      </Modal>
    </>
  );
}
