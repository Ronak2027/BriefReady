import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Logo, Button, TextInput } from '../components/ui';
import { useAuth } from '../context/Auth';
import { errFields, errMsg } from '../lib/api';

const emailOk = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
export const pwErrors = (p) => (p.length < 8 ? 'Use at least 8 characters.' : !/[A-Za-z]/.test(p) ? 'Include a letter.' : !/\d/.test(p) ? 'Include a number.' : p.length > 72 ? 'Use at most 72 characters.' : '');

function Shell({ title, subtitle, children, footer }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-page px-4 py-10">
      <div className="mb-6"><Logo /></div>
      <div className="card w-full max-w-[440px] p-7 sm:p-8">
        <h1 className="text-[22px] font-bold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-muted">{subtitle}</p>
        <div className="mt-6">{children}</div>
      </div>
      <p className="mt-6 text-[13px] text-muted">{footer}</p>
    </div>
  );
}

export function Login() {
  const { user, login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [f, setF] = useState({ email: '', password: '' });
  const [errs, setErrs] = useState({});
  const [formErr, setFormErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/dashboard" replace />;

  const submit = async (e) => {
    e.preventDefault();
    const x = {};
    if (!emailOk(f.email)) x.email = 'Enter a valid email address.';
    if (!f.password) x.password = 'Enter your password.';
    setErrs(x); setFormErr('');
    if (Object.keys(x).length) return;
    setBusy(true);
    try {
      await login(f);
      nav(loc.state?.from && loc.state.from !== '/login' ? loc.state.from : '/dashboard', { replace: true });
    } catch (err) { setFormErr(errMsg(err, 'Could not sign in.')); } finally { setBusy(false); }
  };

  return (
    <Shell title="Welcome back" subtitle="Log in to your BriefReady account." footer={<>Don't have an account? <Link to="/register" className="font-semibold text-brand hover:underline">Create one</Link></>}>
      <form onSubmit={submit} noValidate className="space-y-4">
        {formErr && <div role="alert" className="rounded-lg border border-red-200 bg-bad-tint px-3 py-2.5 text-[13px] text-bad-ink">{formErr}</div>}
        <TextInput label="Email address" type="email" autoComplete="email" placeholder="you@company.com" value={f.email} error={errs.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <TextInput label="Password" type="password" autoComplete="current-password" value={f.password} error={errs.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        <div className="flex justify-end -mt-1">
          <button type="button" className="text-xs font-medium text-brand hover:underline" onClick={() => toast('Password reset by email is not available yet. Ask an admin to help.', { icon: 'ℹ️' })}>Forgot password?</button>
        </div>
        <Button type="submit" className="w-full" loading={busy}>Sign In</Button>
        <Button as={Link} to="/guest" variant="secondary" className="w-full">Continue as guest</Button>
      </form>
    </Shell>
  );
}

export function Register() {
  const { user, register } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ name: '', email: '', password: '', confirm: '', terms: false });
  const [errs, setErrs] = useState({});
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/dashboard" replace />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    const x = {};
    if (f.name.trim().length < 2) x.name = 'Enter your full name.';
    if (!emailOk(f.email)) x.email = 'Enter a valid email address.';
    const pe = pwErrors(f.password); if (pe) x.password = pe;
    if (f.confirm !== f.password) x.confirm = 'Passwords do not match.';
    if (!f.terms) x.terms = 'Please accept to continue.';
    setErrs(x);
    if (Object.keys(x).length) return;
    setBusy(true);
    try {
      await register({ name: f.name, email: f.email, password: f.password });
      toast.success('Account created. Welcome to BriefReady!');
      nav('/dashboard', { replace: true });
    } catch (err) { setErrs({ ...errFields(err), ...(Object.keys(errFields(err)).length ? {} : { form: errMsg(err) }) }); } finally { setBusy(false); }
  };

  return (
    <Shell title="Create your account" subtitle="Start turning unclear requests into clear project briefs." footer={<>Already have an account? <Link to="/login" className="font-semibold text-brand hover:underline">Log in</Link></>}>
      <form onSubmit={submit} noValidate className="space-y-4">
        {errs.form && <div role="alert" className="rounded-lg border border-red-200 bg-bad-tint px-3 py-2.5 text-[13px] text-bad-ink">{errs.form}</div>}
        <TextInput label="Full name" autoComplete="name" placeholder="Jane Cooper" value={f.name} error={errs.name} onChange={set('name')} />
        <TextInput label="Email address" type="email" autoComplete="email" placeholder="you@company.com" value={f.email} error={errs.email} onChange={set('email')} />
        <TextInput label="Password" type="password" autoComplete="new-password" hint="At least 8 characters, with a letter and a number." value={f.password} error={errs.password} onChange={set('password')} />
        <TextInput label="Confirm password" type="password" autoComplete="new-password" value={f.confirm} error={errs.confirm} onChange={set('confirm')} />
        <div>
          <label className="flex cursor-pointer items-start gap-2.5 text-[13px] text-muted">
            <input type="checkbox" checked={f.terms} onChange={set('terms')} className="mt-0.5 h-4 w-4 rounded border-line accent-brand" />
            <span>I understand my briefs are stored and I can delete them at any time. I agree to the <a href="/#privacy" className="text-brand hover:underline">Terms and Privacy note</a>.</span>
          </label>
          {errs.terms && <p role="alert" className="mt-1.5 text-xs text-bad">{errs.terms}</p>}
        </div>
        <Button type="submit" className="w-full" loading={busy}>Create Account</Button>
      </form>
    </Shell>
  );
}
