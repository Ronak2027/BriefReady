import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, Check, FileSearch, ListChecks, MinusCircle, Quote, ShieldCheck, Sparkles, MessageSquareQuote } from 'lucide-react';
import { Button, Logo } from '../components/ui';
import { Footer, PublicNav } from '../layouts/PublicLayout';

const mark = { ok: 'rounded bg-emerald-100 px-0.5 text-emerald-900', warn: 'rounded bg-amber-100 px-0.5 text-amber-900' };

function ProductPreview() {
  const rows = [
    ['Deliverable', 'confirmed', 'E-commerce website for a clothing brand'],
    ['Features', 'unclear', 'Payment integration - provider not named'],
    ['Deadline', 'unclear', '“End of next month” is not a date'],
    ['Content Owner', 'missing', 'To be confirmed'],
  ];
  const tone = { confirmed: ['bg-ok-tint text-ok-ink border-emerald-200', Check], unclear: ['bg-warn-tint text-warn-ink border-amber-200', AlertCircle], missing: ['bg-bad-tint text-bad-ink border-red-200', MinusCircle] };
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-white shadow-pop" aria-label="Preview of the BriefReady workspace">
      <div className="flex items-center gap-1.5 border-b border-line bg-page px-4 py-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-red-300" /><span className="h-2.5 w-2.5 rounded-full bg-amber-300" /><span className="h-2.5 w-2.5 rounded-full bg-emerald-300" />
        <span className="ml-3 rounded-md bg-white px-3 py-0.5 text-[11px] text-faint ring-1 ring-line">briefready.app/workspace</span>
      </div>
      <div className="grid gap-4 p-4 sm:grid-cols-5">
        <div className="sm:col-span-2">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">Original request</p>
          <p className="rounded-lg border border-line bg-white p-3 font-mono text-[11.5px] leading-6 text-slate-700">
            I need a <span className={mark.warn}>modern</span> <span className={mark.ok}>e-commerce website for my clothing brand</span>. It should have <span className={mark.ok}>product listings</span>, <span className={mark.warn}>payment integration</span> and a <span className={mark.warn}>clean design</span>. I'd like it live <span className={mark.warn}>by the end of next month</span>.
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {['confirmed', 'unclear', 'missing'].map((s, i) => { const [c, I] = tone[s]; return <span key={s} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${c}`}><I className="h-3 w-3" />{[1, 3, 4][i]} {s}</span>; })}
          </div>
        </div>
        <div className="space-y-2 sm:col-span-3">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">Generated brief</p>
          {rows.map(([t, s, v]) => { const [c, I] = tone[s]; return (
            <div key={t} className="rounded-lg border border-line p-2.5">
              <div className="flex items-center justify-between gap-2"><span className="text-xs font-semibold">{t}</span><span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold capitalize ${c}`}><I className="h-2.5 w-2.5" />{s}</span></div>
              <p className={`mt-1 text-xs ${s === 'missing' ? 'text-faint' : 'text-slate-600'}`}>{v}</p>
            </div>); })}
        </div>
        <div className="sm:col-span-5 grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-line p-3">
            <p className="mb-2 flex justify-between text-xs font-semibold">Completeness <span className="text-muted">1 of 8</span></p>
            <div className="h-1.5 rounded-full bg-soft"><div className="h-full w-[12.5%] rounded-full bg-brand" /></div>
            <ul className="mt-2.5 space-y-1.5 text-xs text-slate-600">
              <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-ok" /> Deliverable</li>
              <li className="flex items-center gap-2 text-faint"><span className="h-3.5 w-3.5 rounded-full border border-line" /> Deadline - needs a real date</li>
              <li className="flex items-center gap-2 text-faint"><span className="h-3.5 w-3.5 rounded-full border border-line" /> Content owner - to be confirmed</li>
            </ul>
          </div>
          <div className="rounded-lg border border-line p-3">
            <p className="mb-2 text-xs font-semibold">Questions to ask</p>
            {[['1', 'What exact date should the site go live?', 'Medium', 'bg-warn-tint text-warn-ink'], ['2', 'Which payment service should we integrate?', 'Medium', 'bg-warn-tint text-warn-ink']].map(([n, q, p, c]) => (
              <div key={n} className="mb-1.5 flex items-center gap-2 rounded-md bg-page px-2 py-1.5 text-xs"><span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-tint text-[10px] font-bold text-brand">{n}</span><span className="flex-1 truncate">{q}</span><span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${c}`}>{p}</span></div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

const features = [
  [Sparkles, 'Smart Extraction', 'Pull project requirements out of messy client messages into eight clear fields.'],
  [Quote, 'Quote Verification', 'Every extracted detail links back to the exact words the client wrote.'],
  [FileSearch, 'Missing Information Detection', 'See what is clear, what is vague and what was never mentioned.'],
  [ListChecks, 'Question Prioritisation', 'Get the most important questions to ask first, ranked by delivery risk.'],
];

export default function Landing() {
  return (
    <div className="bg-white">
      <PublicNav />
      <main>
        <section className="mx-auto grid max-w-[1200px] items-center gap-12 px-5 pb-20 pt-16 lg:grid-cols-[1fr_1.1fr] lg:pt-20">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-100 bg-brand-tint px-3 py-1 text-xs font-semibold text-brand"><Sparkles className="h-3.5 w-3.5" /> AI-powered project briefing</span>
            <h1 className="mt-5 text-4xl font-bold leading-[1.1] tracking-tight sm:text-[46px]">Turn unclear requests into <span className="text-brand">clear project briefs.</span></h1>
            <p className="mt-5 max-w-lg text-base leading-relaxed text-muted">Stop guessing what clients mean. BriefReady extracts requirements, identifies missing details and helps you ask the right questions before work begins.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button as={Link} to="/guest" className="h-11 px-5">Create Your First Brief <ArrowRight className="h-4 w-4" /></Button>
              <Button as="a" href="#how-it-works" variant="secondary" className="h-11 px-5">See How It Works</Button>
            </div>
            <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-muted">
              {['Structured requirements', 'Verified information', 'Better client questions'].map((t) => <li key={t} className="flex items-center gap-1.5"><Check className="h-4 w-4 text-ok" strokeWidth={3} /> {t}</li>)}
            </ul>
            <p className="mt-4 text-xs text-faint">No account needed to try. <Link to="/guest" className="font-medium text-brand hover:underline">Try as a guest</Link></p>
          </div>
          <ProductPreview />
        </section>

        <section id="features" className="scroll-mt-20 border-t border-line bg-page py-20">
          <div className="mx-auto max-w-[1200px] px-5">
            <h2 className="mx-auto max-w-xl text-center text-3xl font-bold tracking-tight">Everything you need to clarify a project.</h2>
            <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {features.map(([I, t, d]) => (
                <div key={t} className="card flex flex-col p-6">
                  <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-tint text-brand"><I className="h-5 w-5" /></span>
                  <h3 className="mt-4 text-[15px] font-semibold">{t}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted">{d}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="how-it-works" className="scroll-mt-20 py-20">
          <div className="mx-auto max-w-[1000px] px-5">
            <h2 className="text-center text-3xl font-bold tracking-tight">How it works</h2>
            <div className="relative mt-14 grid gap-10 md:grid-cols-3">
              <div className="absolute left-[16.7%] right-[16.7%] top-5 hidden h-px bg-line md:block" />
              {[['Paste the request', 'Drop in the client message exactly as it arrived.'], ['Review the generated brief', 'Check each field against the highlighted quotes and edit anything.'], ['Ask the right questions', 'Copy the ranked questions and send them back to the client.']].map(([t, d], i) => (
                <div key={t} className="relative text-center">
                  <span className="relative mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-brand text-sm font-bold text-white ring-8 ring-white">{i + 1}</span>
                  <h3 className="mt-4 text-[15px] font-semibold">{t}</h3>
                  <p className="mx-auto mt-1.5 max-w-xs text-sm text-muted">{d}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="benefits" className="scroll-mt-20 border-t border-line bg-page py-20">
          <div className="mx-auto grid max-w-[1000px] gap-5 px-5 md:grid-cols-3">
            {[[ShieldCheck, 'No guessing', 'A point is only marked Confirmed when its quote exists in the request. Everything else is flagged.'], [MessageSquareQuote, 'Fewer revisions', 'Surface the vague words early so scope disputes never reach the invoice.'], [ListChecks, 'Faster kickoff', 'Go from a two-line message to a checklist and a question list in seconds.']].map(([I, t, d]) => (
              <div key={t} className="rounded-card border border-line bg-white p-6"><I className="h-5 w-5 text-brand" /><h3 className="mt-3 font-semibold">{t}</h3><p className="mt-1.5 text-sm text-muted">{d}</p></div>
            ))}
          </div>
          <p id="privacy" className="mx-auto mt-10 max-w-2xl scroll-mt-24 px-5 text-center text-xs leading-relaxed text-muted">
            <strong className="text-ink">Your data.</strong> Guest briefs stay in this browser tab and are not saved on our server. Signed-in briefs are saved on our server only when you choose to save, and you can delete them at any time. Pasted text is processed by Google Gemini, so please do not paste confidential client details. The API key never reaches your browser.
          </p>
        </section>

        <section className="bg-ink py-20 text-center">
          <div className="mx-auto max-w-2xl px-5">
            <div className="mb-6 flex justify-center"><Logo dark /></div>
            <h2 className="text-3xl font-bold tracking-tight text-white">Start every project with clarity.</h2>
            <Button as={Link} to="/guest" className="mt-8 h-11 px-6">Get Started for Free</Button>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
