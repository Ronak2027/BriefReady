import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, CheckCircle2, FileText, FilePlus2, MessageSquare, MoreHorizontal, ExternalLink } from 'lucide-react';
import { api, errMsg } from '../lib/api';
import { useAuth } from '../context/Auth';
import { BriefStatusBadge, Button, Card, EmptyState, ErrorState, Menu, PageHeader, Progress, Skeleton, StatCard, STATUS_COLOR, Table } from '../components/ui';
import { fmtDate, STATUS_LABEL } from '../lib/utils';

const shortDate = (s) => new Date(s + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export default function Dashboard() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [stats, setStats] = useState(null);
  const [recent, setRecent] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    Promise.all([api.stats(), api.briefs({ limit: 5, sort: 'newest' })])
      .then(([s, b]) => { setStats(s); setRecent(b.items); })
      .catch((e) => setError(errMsg(e, 'Could not load your dashboard.')));
  }, []);
  useEffect(load, [load]);

  if (error) return <><PageHeader title="Dashboard" /><div className="card"><ErrorState message={error} onRetry={load} /></div></>;
  const loading = !stats;
  const mix = stats ? Object.entries(stats.statusMix).map(([k, v]) => ({ name: STATUS_LABEL[k], key: k, value: v })) : [];
  const mixTotal = mix.reduce((a, b) => a + b.value, 0);
  const empty = stats && stats.total === 0;

  return (
    <>
      <PageHeader title="Dashboard" subtitle={`Welcome back, ${user?.name?.split(' ')[0]}. Manage your project briefs and track your progress.`}>
        <Button as={Link} to="/workspace/new" icon={FilePlus2}>Create New Brief</Button>
      </PageHeader>

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard loading={loading} label="Total Briefs" value={stats?.total} icon={FileText} tone="brand" hint={stats ? `${stats.thisWeek} this week` : undefined} />
        <StatCard loading={loading} label="Completed Briefs" value={stats?.completed} icon={CheckCircle2} tone="ok" />
        <StatCard loading={loading} label="Needs Clarification" value={stats?.needsClarification} icon={AlertTriangle} tone="warn" />
        <StatCard loading={loading} label="Questions Generated" value={stats?.questionsGenerated} icon={MessageSquare} tone="brand" hint={stats ? `${stats.remainingToday} analyses left today` : undefined} />
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)]">
        <Card title="Brief Activity" subtitle="Briefs created in the last 14 days">
          {loading ? <Skeleton className="h-56 w-full" /> : (
            <div className="h-56" role="img" aria-label="Bar chart of briefs created per day over the last 14 days">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={stats.perDay} margin={{ top: 4, right: 4, left: -22, bottom: 0 }}>
                  <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: '#94A3B8' }} tickLine={false} axisLine={false} interval={1} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#94A3B8' }} tickLine={false} axisLine={false} />
                  <Tooltip cursor={{ fill: '#F1F5F9' }} labelFormatter={shortDate} formatter={(v) => [v, 'Briefs']} contentStyle={{ borderRadius: 8, border: '1px solid #E2E8F0', fontSize: 12 }} />
                  <Bar dataKey="count" fill="#4F46E5" radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card title="Brief Status" subtitle="Fields across all your briefs">
          {loading ? <Skeleton className="h-56 w-full" /> : mixTotal === 0 ? <p className="py-16 text-center text-sm text-muted">No data yet.</p> : (
            <div className="flex flex-col items-center gap-4 sm:flex-row lg:flex-col xl:flex-row">
              <div className="h-40 w-40 shrink-0" role="img" aria-label={mix.map((m) => `${m.name} ${m.value}`).join(', ')}>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={mix} dataKey="value" innerRadius={48} outerRadius={70} paddingAngle={2} stroke="none">{mix.map((m) => <Cell key={m.key} fill={STATUS_COLOR[m.key]} />)}</Pie>
                    <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #E2E8F0', fontSize: 12 }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="w-full space-y-2.5 text-[13px]">
                {mix.map((m) => (
                  <li key={m.key} className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: STATUS_COLOR[m.key] }} />{m.name}</span>
                    <span className="font-semibold">{m.value} <span className="font-normal text-faint">({Math.round((m.value / mixTotal) * 100)}%)</span></span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      </div>

      <Card className="mt-5" title="Recent Briefs" action={<Link to="/history" className="text-[13px] font-semibold text-brand hover:underline">View All</Link>} bodyClass="">
        {!recent ? <div className="space-y-3 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
          : empty || recent.length === 0 ? (
            <EmptyState icon={FileText} title="No briefs yet" text="Create your first brief to get started." action={<Button as={Link} to="/workspace/new" icon={FilePlus2}>Create New Brief</Button>} />
          ) : (
            <Table>
              <thead><tr className="border-b border-line bg-page"><th className="th">Brief Name</th><th className="th">Created Date</th><th className="th">Status</th><th className="th w-44">Completion</th><th className="th w-16"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {recent.map((b) => (
                  <tr key={b.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-page" onClick={() => nav(`/workspace/${b.id}`)}>
                    <td className="td max-w-[320px]"><Link to={`/workspace/${b.id}`} onClick={(e) => e.stopPropagation()} className="block truncate font-medium hover:text-brand">{b.title}</Link></td>
                    <td className="td text-muted">{fmtDate(b.createdAt)}</td>
                    <td className="td"><BriefStatusBadge status={b.status} /></td>
                    <td className="td"><div className="flex items-center gap-2"><Progress value={b.completion} /><span className="w-9 text-right text-xs text-muted">{b.completion}%</span></div></td>
                    <td className="td" onClick={(e) => e.stopPropagation()}>
                      <Menu label={`Actions for ${b.title}`} trigger={<span className="icon-btn cursor-pointer"><MoreHorizontal className="h-4 w-4" /></span>} items={[{ label: 'Open brief', icon: ExternalLink, onClick: () => nav(`/workspace/${b.id}`) }]} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
      </Card>
    </>
  );
}
