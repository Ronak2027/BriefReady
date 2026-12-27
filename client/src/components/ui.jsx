import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Eye, EyeOff, Loader2, MinusCircle, X, AlertCircle } from 'lucide-react';
import { cx, STATUS_LABEL, BRIEF_STATUS_LABEL } from '../lib/utils';

/* ---------- brand ---------- */
export function Logo({ to = '/', size = 'md', dark }) {
  return (
    <Link to={to} className="inline-flex items-center gap-2.5" aria-label="BriefReady home">
      <span className={cx('flex items-center justify-center rounded-lg bg-brand text-white', size === 'sm' ? 'h-7 w-7' : 'h-8 w-8')}>
        <Check className="h-4 w-4" strokeWidth={3} />
      </span>
      <span className={cx('text-[19px] font-bold tracking-tight', dark ? 'text-white' : 'text-ink')}>BriefReady</span>
    </Link>
  );
}

/* ---------- buttons ---------- */
export function Button({ variant = 'primary', size, loading, icon: Icon, children, className, as: As = 'button', ...p }) {
  const cls = cx(`btn-${variant}`, size === 'sm' && 'btn-sm', className);
  return (
    <As className={cls} disabled={loading || p.disabled} {...(As === 'button' ? { type: p.type || 'button' } : {})} {...p}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : Icon ? <Icon className="h-4 w-4" /> : null}
      {children}
    </As>
  );
}

/* ---------- forms ---------- */
export function Field({ label, error, hint, children, htmlFor }) {
  return (
    <div>
      {label && <label htmlFor={htmlFor} className="label">{label}</label>}
      {children}
      {error ? <p role="alert" className="mt-1.5 text-xs text-bad">{error}</p> : hint ? <p className="mt-1.5 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export function TextInput({ label, error, hint, type = 'text', className, ...p }) {
  const id = useId();
  const [show, setShow] = useState(false);
  const isPw = type === 'password';
  return (
    <Field label={label} error={error} hint={hint} htmlFor={id}>
      <div className="relative">
        <input id={id} type={isPw && show ? 'text' : type} aria-invalid={!!error} className={cx('input', error && 'input-err', isPw && 'pr-11', className)} {...p} />
        {isPw && (
          <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-muted hover:bg-soft">
            {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}
      </div>
    </Field>
  );
}

export function Select({ label, error, children, className, ...p }) {
  const id = useId();
  return (
    <Field label={label} error={error} htmlFor={id}>
      <select id={id} className={cx('input pr-8', className)} {...p}>{children}</select>
    </Field>
  );
}

export function Switch({ checked, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} className={cx('relative h-6 w-11 shrink-0 rounded-full transition-colors duration-150', checked ? 'bg-brand' : 'bg-slate-300')}>
      <span className={cx('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all duration-150', checked ? 'left-[22px]' : 'left-0.5')} />
    </button>
  );
}

/* ---------- badges ---------- */
const S = {
  confirmed: { cls: 'bg-ok-tint text-ok-ink border-emerald-200', icon: Check },
  unclear: { cls: 'bg-warn-tint text-warn-ink border-amber-200', icon: AlertCircle },
  missing: { cls: 'bg-bad-tint text-bad-ink border-red-200', icon: MinusCircle },
};
export const STATUS_COLOR = { confirmed: '#10B981', unclear: '#F59E0B', missing: '#EF4444' };

export function StatusBadge({ status, className }) {
  const s = S[status];
  const Icon = s.icon;
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold', s.cls, className)}>
      <Icon className="h-3 w-3" strokeWidth={2.5} /> {STATUS_LABEL[status]}
    </span>
  );
}

const BS = { completed: 'bg-ok-tint text-ok-ink border-emerald-200', needs_review: 'bg-warn-tint text-warn-ink border-amber-200', draft: 'bg-soft text-muted border-line' };
export function BriefStatusBadge({ status }) {
  return <span className={cx('inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold', BS[status])}>{BRIEF_STATUS_LABEL[status]}</span>;
}

const RISK = { high: 'bg-bad-tint text-bad-ink border-red-200', medium: 'bg-warn-tint text-warn-ink border-amber-200', low: 'bg-soft text-muted border-line' };
export function RiskBadge({ risk, label }) {
  return <span className={cx('inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold capitalize', RISK[risk])}>{label || risk}</span>;
}

export function Progress({ value, className }) {
  const color = value >= 100 ? 'bg-ok' : value >= 50 ? 'bg-brand' : 'bg-warn';
  return (
    <div className={cx('h-1.5 w-full overflow-hidden rounded-full bg-soft', className)} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className={cx('h-full rounded-full transition-all duration-300', color)} style={{ width: `${value}%` }} />
    </div>
  );
}

/* ---------- layout bits ---------- */
export function PageHeader({ title, subtitle, children }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[26px] font-bold leading-tight tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Card({ title, subtitle, action, children, className, bodyClass = 'p-5', id }) {
  return (
    <section id={id} className={cx('card', className)}>
      {(title || action) && (
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
          </div>
          {action}
        </header>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

export function StatCard({ label, value, icon: Icon, tone = 'brand', loading, hint }) {
  const tones = { brand: 'bg-brand-tint text-brand', ok: 'bg-ok-tint text-ok', warn: 'bg-warn-tint text-warn', bad: 'bg-bad-tint text-bad', slate: 'bg-soft text-muted' };
  return (
    <div className="card flex items-start justify-between gap-3 p-5">
      <div className="min-w-0">
        <p className="text-[13px] text-muted">{label}</p>
        {loading ? <div className="skeleton mt-2 h-8 w-16" /> : <p className="mt-1 text-[28px] font-bold leading-tight tracking-tight">{value}</p>}
        {hint && <p className="mt-1 text-xs text-faint">{hint}</p>}
      </div>
      <span className={cx('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg', tones[tone])}><Icon className="h-5 w-5" /></span>
    </div>
  );
}

export function EmptyState({ icon: Icon, title, text, action }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-soft text-faint"><Icon className="h-6 w-6" /></span>
      <h3 className="mt-4 text-[15px] font-semibold">{title}</h3>
      {text && <p className="mt-1 max-w-sm text-sm text-muted">{text}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export const Skeleton = ({ className }) => <div className={cx('skeleton', className)} />;

export function ErrorState({ message, onRetry }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-bad-tint text-bad"><AlertTriangle className="h-6 w-6" /></span>
      <p className="mt-4 text-sm font-medium">{message || 'Something went wrong.'}</p>
      {onRetry && <Button variant="secondary" className="mt-4" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function Pagination({ page, limit, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  const nums = [];
  for (let i = 1; i <= pages; i++) if (i === 1 || i === pages || Math.abs(i - page) <= 1) nums.push(i);
  const withGaps = nums.flatMap((n, i) => (i && n - nums[i - 1] > 1 ? ['…' + n, n] : [n]));
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3">
      <p className="text-xs text-muted">{total === 0 ? 'No results' : `Showing ${(page - 1) * limit + 1}-${Math.min(page * limit, total)} of ${total}`}</p>
      <div className="flex items-center gap-1">
        <button className="icon-btn !h-8 !w-8" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
        {withGaps.map((n) => typeof n === 'string' ? <span key={n} className="px-1 text-faint">…</span> : (
          <button key={n} onClick={() => onPage(n)} aria-current={n === page ? 'page' : undefined} className={cx('h-8 min-w-8 rounded-md px-2 text-xs font-semibold', n === page ? 'bg-brand text-white' : 'text-muted hover:bg-soft')}>{n}</button>
        ))}
        <button className="icon-btn !h-8 !w-8" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></button>
      </div>
    </div>
  );
}

/* ---------- dropdown menu ---------- */
export function Menu({ trigger, triggerClassName = '', items, align = 'right', direction = 'down', label = 'More options' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const triggerRef = useRef(null);
  const itemRefs = useRef([]);
  const validItems = items.filter(Boolean);

  const focusItem = (idx) => {
    const enabled = itemRefs.current.filter((el) => el && !el.disabled);
    if (!enabled.length) return;
    const clamped = ((idx % enabled.length) + enabled.length) % enabled.length;
    enabled[clamped]?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const onTriggerKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      if (!open) {
        e.preventDefault();
        setOpen(true);
        requestAnimationFrame(() => focusItem(0));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        focusItem(0);
      }
    }
  };

  const onMenuKeyDown = (e) => {
    const enabled = itemRefs.current.filter((el) => el && !el.disabled);
    if (!enabled.length) return;
    const cur = enabled.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusItem(cur + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusItem(cur - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusItem(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusItem(enabled.length - 1);
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        className={triggerClassName}
      >
        {trigger}
      </button>
      {open && (
        <div role="menu" onKeyDown={onMenuKeyDown} className={cx('absolute z-40 min-w-[180px] animate-fadeUp rounded-lg border border-line bg-white p-1 shadow-pop', direction === 'up' ? 'bottom-full mb-1' : 'mt-1', align === 'right' ? 'right-0' : 'left-0')}>
          {validItems.map((it, idx) => (
            <button
              key={it.label}
              ref={(el) => { itemRefs.current[idx] = el; }}
              type="button"
              role="menuitem"
              disabled={it.disabled}
              onClick={() => { setOpen(false); it.onClick(); }}
              className={cx('flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-[13px] hover:bg-soft focus:bg-soft focus:outline-none disabled:opacity-50', it.danger ? 'text-bad hover:bg-bad-tint focus:bg-bad-tint' : 'text-ink')}
            >
              {it.icon && <it.icon className="h-4 w-4 shrink-0" />} {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- modal ---------- */
export function Modal({ open, onClose, title, description, children, footer, size = 'md', dismissible = true }) {
  const box = useRef(null);
  const opener = useRef(null);
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    const first = box.current?.querySelector('input, textarea, select, button:not([data-close])') || box.current;
    first?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape' && dismissible) onClose();
      if (e.key === 'Tab') {
        const els = box.current?.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), textarea, select, [tabindex]:not([tabindex="-1"])');
        if (!els?.length) return;
        const [a, z] = [els[0], els[els.length - 1]];
        if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
        else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; opener.current?.focus?.(); };
  }, [open, onClose, dismissible]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-4 sm:items-center" onMouseDown={(e) => e.target === e.currentTarget && dismissible && onClose()}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={cx('flex max-h-[calc(100vh-2rem)] w-full animate-fadeUp flex-col rounded-xl border border-line bg-white shadow-pop', size === 'lg' ? 'max-w-xl' : 'max-w-md')}>
        <header className="flex items-start justify-between gap-4 px-6 pt-5">
          <div>
            <h2 className="text-[17px] font-semibold">{title}</h2>
            {description && <p className="mt-1 text-sm text-muted">{description}</p>}
          </div>
          {dismissible && <button data-close onClick={onClose} className="icon-btn -mr-2 -mt-1" aria-label="Close"><X className="h-4 w-4" /></button>}
        </header>
        {children && <div className="overflow-y-auto px-6 py-4">{children}</div>}
        {footer && <footer className="flex flex-wrap justify-end gap-2 px-6 pb-5 pt-2">{footer}</footer>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ open, onClose, onConfirm, title, description, confirmLabel = 'Delete', loading, danger = true, children }) {
  return (
    <Modal open={open} onClose={onClose} title={title} description={description}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>{confirmLabel}</Button></>}>
      {children}
    </Modal>
  );
}

/* ---------- tabs ---------- */
export function Tabs({ tabs, value, onChange, vertical }) {
  return (
    <div role="tablist" className={cx(vertical ? 'flex gap-1 overflow-x-auto md:flex-col' : 'flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line')}>
      {tabs.map((t) => {
        const on = t.id === value;
        return (
          <button key={t.id} role="tab" aria-selected={on} onClick={() => onChange(t.id)}
            className={cx('flex shrink-0 items-center gap-2 whitespace-nowrap text-[13px] font-semibold transition-colors duration-150',
              vertical ? cx('h-10 rounded-lg px-3', on ? 'bg-brand-tint text-brand' : 'text-muted hover:bg-soft') : cx('-mb-px h-11 border-b-2 px-4', on ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'))}>
            {t.icon && <t.icon className="h-4 w-4" />} {t.label}
          </button>
        );
      })}
    </div>
  );
}

export const Table = ({ children }) => <div className="overflow-x-auto"><table className="w-full min-w-[640px] border-collapse">{children}</table></div>;
