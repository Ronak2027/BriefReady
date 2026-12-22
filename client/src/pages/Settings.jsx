import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Lock, Trash2, User as UserIcon } from 'lucide-react';
import { api, errFields, errMsg } from '../lib/api';
import { useAuth } from '../context/Auth';
import { Button, Card, ConfirmDialog, Modal, PageHeader, Tabs, TextInput } from '../components/ui';
import { fmtDate, initials } from '../lib/utils';
import { pwErrors } from './Auth';

function Profile() {
  const { user, setUser } = useAuth();
  const [name, setName] = useState(user.name);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (name.trim().length < 2) return setErr('Enter your full name.');
    setErr(''); setBusy(true);
    try { const d = await api.updateMe({ name }); setUser(d.user); toast.success('Profile updated'); } catch (x) { setErr(errFields(x).name || errMsg(x)); } finally { setBusy(false); }
  };
  return (
    <Card title="Profile" subtitle="Your name is shown in the app. Your email is your login and can't be changed here.">
      <form onSubmit={submit} className="max-w-md space-y-4" noValidate>
        <div className="flex items-center gap-4">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-tint text-lg font-semibold text-brand">{initials(user.name)}</span>
          <div><p className="font-semibold">{user.name}</p><p className="text-xs text-muted capitalize">{user.role}</p></div>
        </div>
        <TextInput label="Full name" value={name} error={err} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        <TextInput label="Email address" value={user.email} disabled readOnly hint="Contact an admin if you need to change your email." />
        <Button type="submit" loading={busy} disabled={name.trim() === user.name}>Save Profile</Button>
      </form>
    </Card>
  );
}

function Security() {
  const [f, setF] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [errs, setErrs] = useState({});
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    const x = {};
    if (!f.currentPassword) x.currentPassword = 'Enter your current password.';
    const pe = pwErrors(f.newPassword); if (pe) x.newPassword = pe;
    if (f.confirm !== f.newPassword) x.confirm = 'Passwords do not match.';
    setErrs(x);
    if (Object.keys(x).length) return;
    setBusy(true);
    try { await api.updatePassword({ currentPassword: f.currentPassword, newPassword: f.newPassword }); toast.success('Password updated'); setF({ currentPassword: '', newPassword: '', confirm: '' }); }
    catch (err) { setErrs(Object.keys(errFields(err)).length ? errFields(err) : { currentPassword: errMsg(err) }); } finally { setBusy(false); }
  };
  return (
    <Card title="Security" subtitle="Choose a strong password you don't use elsewhere.">
      <form onSubmit={submit} className="max-w-md space-y-4" noValidate>
        <TextInput label="Current password" type="password" autoComplete="current-password" value={f.currentPassword} error={errs.currentPassword} onChange={set('currentPassword')} />
        <TextInput label="New password" type="password" autoComplete="new-password" hint="At least 8 characters, with a letter and a number." value={f.newPassword} error={errs.newPassword} onChange={set('newPassword')} />
        <TextInput label="Confirm new password" type="password" autoComplete="new-password" value={f.confirm} error={errs.confirm} onChange={set('confirm')} />
        <Button type="submit" loading={busy}>Update Password</Button>
      </form>
    </Card>
  );
}

function Account() {
  const { user, setUser } = useAuth();
  const nav = useNavigate();
  const [allOpen, setAllOpen] = useState(false);
  const [accOpen, setAccOpen] = useState(false);
  const [pw, setPw] = useState('');
  const [pwErr, setPwErr] = useState('');
  const [busy, setBusy] = useState(false);

  const delAll = async () => {
    setBusy(true);
    try { await api.deleteAllBriefs(); toast.success('All briefs deleted'); setAllOpen(false); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const delAccount = async () => {
    if (!pw) return setPwErr('Enter your password to confirm.');
    setBusy(true); setPwErr('');
    try { await api.deleteAccount(pw); toast.success('Your account was deleted'); setUser(null); nav('/', { replace: true }); }
    catch (e) { setPwErr(errFields(e).password || errMsg(e)); setBusy(false); }
  };
  return (
    <div className="space-y-5">
      <Card title="Account information">
        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div><dt className="text-xs text-muted">Email</dt><dd className="mt-0.5 font-medium">{user.email}</dd></div>
          <div><dt className="text-xs text-muted">Role</dt><dd className="mt-0.5 font-medium capitalize">{user.role}</dd></div>
          <div><dt className="text-xs text-muted">Member since</dt><dd className="mt-0.5 font-medium">{fmtDate(user.createdAt)}</dd></div>
          <div><dt className="text-xs text-muted">Last login</dt><dd className="mt-0.5 font-medium">{fmtDate(user.lastLoginAt)}</dd></div>
        </dl>
      </Card>
      <section className="rounded-card border border-red-200 bg-white">
        <header className="border-b border-red-100 px-5 py-4"><h2 className="text-[15px] font-semibold text-bad-ink">Danger zone</h2><p className="mt-0.5 text-xs text-muted">These actions are permanent and cannot be undone.</p></header>
        <div className="divide-y divide-red-100">
          <div className="flex flex-wrap items-center justify-between gap-3 p-5"><div><p className="text-[13px] font-semibold">Delete all my briefs</p><p className="text-xs text-muted">Removes every saved brief. Your account stays.</p></div><Button variant="danger-outline" icon={Trash2} onClick={() => setAllOpen(true)}>Delete all briefs</Button></div>
          <div className="flex flex-wrap items-center justify-between gap-3 p-5"><div><p className="text-[13px] font-semibold">Delete account</p><p className="text-xs text-muted">Deletes your account and all your briefs.</p></div><Button variant="danger" onClick={() => { setPw(''); setPwErr(''); setAccOpen(true); }}>Delete Account</Button></div>
        </div>
      </section>
      <ConfirmDialog open={allOpen} onClose={() => setAllOpen(false)} onConfirm={delAll} loading={busy} title="Delete all briefs?" description="Every brief you have saved will be permanently deleted. This cannot be undone." confirmLabel="Delete all briefs" />
      <Modal open={accOpen} onClose={() => setAccOpen(false)} title="Delete your account?" description="Your account and all of your briefs will be permanently deleted. This cannot be undone."
        footer={<><Button variant="secondary" onClick={() => setAccOpen(false)}>Cancel</Button><Button variant="danger" loading={busy} onClick={delAccount}>Delete my account</Button></>}>
        <TextInput label="Confirm with your password" type="password" autoComplete="current-password" value={pw} error={pwErr} onChange={(e) => setPw(e.target.value)} />
      </Modal>
    </div>
  );
}

export default function Settings() {
  const [tab, setTab] = useState('profile');
  const tabs = [{ id: 'profile', label: 'Profile', icon: UserIcon }, { id: 'security', label: 'Security', icon: Lock }, { id: 'account', label: 'Account', icon: Trash2 }];
  return (
    <>
      <PageHeader title="Settings" subtitle="Manage your account and preferences." />
      <div className="grid gap-5 md:grid-cols-[200px_minmax(0,1fr)]">
        <Tabs vertical tabs={tabs} value={tab} onChange={setTab} />
        <div className="max-w-[720px]">{tab === 'profile' ? <Profile /> : tab === 'security' ? <Security /> : <Account />}</div>
      </div>
    </>
  );
}
