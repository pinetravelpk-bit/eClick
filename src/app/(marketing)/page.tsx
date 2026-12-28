import { ArrowRight, BadgeCheck, BarChart3, BookOpenCheck, CalendarCheck2, Check, Globe, Languages, Mail, MessageCircle, MessagesSquare, ShieldCheck, Smartphone, UserRoundCheck } from 'lucide-react';
import Link from 'next/link';
import { Avatar, Badge, buttonClass } from '@/components/ui';
import { getT } from '@/lib/i18n-server';
import { TEMPLATES } from '@/server/templates';

export default async function HomePage() {
  const t = await getT();

  const channels = [
    { icon: Globe, title: t('Website chat'), text: t('Built in. Paste one line into your site.') },
    { icon: MessageCircle, title: 'WhatsApp', text: t('Through your own Meta business account.') },
    { icon: Mail, title: t('Email'), text: t('Through your own mail server (SMTP).') },
    { icon: Smartphone, title: 'SMS', text: t('Through your own Twilio account.') },
  ];
  const steps = [
    { title: t('Pick a role'), text: t('Start from one of 20 role templates — receptionist, sales, appointments, support and more — or a blank one.') },
    { title: t('Add approved knowledge'), text: t('Paste text, upload PDF, Word or Excel files, or import pages from your website. The employee answers only from what you approved.') },
    { title: t('Decide what it may do'), text: t('Every tool is off by default. Switch on lead capture, appointment requests or handover, and choose which ones need a person’s approval.') },
    { title: t('Test, then activate'), text: t('Try it in a sandbox that writes nothing. Activate when you are happy, pause any time, and roll back to an earlier version.') },
  ];
  const features = [
    { icon: BookOpenCheck, title: t('Answers that show their source'), text: t('Business answers come from your approved knowledge and name the document they came from. If the answer is not there, the employee says so and offers a person.') },
    { icon: UserRoundCheck, title: t('A person approves what matters'), text: t('An appointment is a request until a team member confirms it. A drafted message is a draft until someone approves it.') },
    { icon: CalendarCheck2, title: t('Leads and appointments'), text: t('Contact details become leads on a board. Appointment requests respect your opening hours, and a calendar feed shows them in your own calendar.') },
    { icon: BarChart3, title: t('Analytics you can export'), text: t('See conversations, answer rate, handovers and the questions your knowledge could not answer — and download the numbers as CSV.') },
    { icon: ShieldCheck, title: t('Team roles and security'), text: t('Five team roles, two-step sign-in, an audit log, and a full export of your organization’s data whenever you want it.') },
    { icon: Languages, title: t('English, Urdu and Roman Urdu'), text: t('The employee replies in the language the customer writes in. The dashboard itself is available in English and Urdu.') },
  ];
  const principles = [
    { title: t('Approved knowledge only'), text: t('It does not guess prices, hours or policies.') },
    { title: t('Says what it did — only after it did it'), text: t('An action is reported as done only once the record has been written and read back.') },
    { title: t('Your data stays yours'), text: t('Each organization’s data is separated on the server and checked on every request.') },
    { title: t('No final decisions about people'), text: t('It never makes a final hiring or medical decision. Those stay with your team.') },
  ];
  const working = [
    t('Organizations, team roles and invitations'),
    t('Employee builder with versions and rollback'),
    t('Knowledge from text, PDF, Word, Excel and web pages, with cited answers'),
    t('Chat widget for your own website'),
    t('WhatsApp, email and SMS through your own provider accounts'),
    t('Leads, appointments with opening hours, approvals and simple workflows'),
    t('Analytics with CSV export'),
    t('Two-step sign-in, audit log and data export'),
    t('English and Urdu interface'),
  ];
  const notLive = [t('WhatsApp and SMS were tested against stand-in servers, not yet against the live Meta and Twilio services'), t('In Urdu, the public pages, the chat window and the dashboard are translated; error messages from the server, browser tab titles, emails the system sends and text you typed yourself stay in English')];
  const planned = [t('Voice calls'), t('Online card or wallet payments — plans are invoiced by hand'), t('Two-way Google or Outlook calendar sync'), t('Mobile apps')];

  return (
    <>
      {/* ── Hero ── */}
      <section className="relative isolate overflow-hidden bg-ink text-white">
        <div className="bg-grid absolute inset-0 -z-10" aria-hidden="true" />
        <div className="glow-brand absolute -top-56 left-1/2 -z-10 h-[620px] w-[980px] -translate-x-1/2 blur-2xl" aria-hidden="true" />
        <div className="glow-citrus absolute -bottom-40 -left-24 -z-10 h-[420px] w-[520px] blur-2xl" aria-hidden="true" />
        <div className="mx-auto grid max-w-6xl gap-12 px-5 pb-16 pt-14 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:pb-24 lg:pt-20">
          <div className="rise">
            <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-xs font-medium text-white/80">
              <span className="h-1.5 w-1.5 rounded-full bg-citrus" aria-hidden="true" />
              {t('Workforce as a service · by eClick.pk')}
            </p>
            <h1 className="headline mt-5 text-[2.6rem] font-bold leading-[1.05] tracking-tight sm:text-6xl lg:text-[4rem]">
              {t('Your business.')}
              <br />
              {t('Your AI')} <span className="rounded-lg bg-citrus px-2.5 text-ink">{t('workforce')}</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-white/70">
              {t('Build role-based AI employees that answer from your approved knowledge, capture leads and appointment requests, and hand over to your team — with a person approving anything sensitive.')}
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/register" className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-citrus px-6 text-base font-semibold text-ink transition-colors hover:bg-[#e6fa6e]">
                {t('Create a workspace')} <ArrowRight size={18} className="flip-rtl" aria-hidden="true" />
              </Link>
              <Link href="/ai-employees" className="inline-flex h-12 items-center justify-center rounded-lg border border-white/20 bg-white/[0.06] px-6 text-base font-medium text-white transition-colors hover:bg-white/10">
                {t('See the 20 roles')}
              </Link>
            </div>
            <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-white/60">
              {[t('Runs on your own server'), t('No paid AI service needed to try it'), t('English + اردو')].map((item) => (
                <li key={item} className="flex items-center gap-1.5">
                  <Check size={15} className="text-citrus" aria-hidden="true" /> {item}
                </li>
              ))}
            </ul>
          </div>

          <figure className="rise rise-2 relative mx-auto w-full max-w-md lg:max-w-none" dir="ltr">
            <div className="relative rounded-[22px] border border-white/10 bg-white p-4 text-ink shadow-[var(--shadow-float)] sm:p-5">
              <div className="flex items-center gap-3 border-b border-line-soft pb-3">
                <Avatar name="AI Receptionist" department="Operations" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">AI Receptionist</p>
                  <p className="truncate text-xs text-muted">Lakeview Hotel · website chat</p>
                </div>
                <span className="ms-auto">
                  <Badge tone="ok" dot>
                    Active
                  </Badge>
                </span>
              </div>
              <div className="space-y-3 py-4 text-sm">
                <p className="ms-auto w-fit max-w-[85%] rounded-2xl rounded-ee-md bg-ink px-3.5 py-2 text-white">When is breakfast served? I&apos;m Sara, 0300 1234567.</p>
                <div className="w-fit max-w-[92%] rounded-2xl rounded-es-md bg-paper px-3.5 py-2.5">
                  <p>According to &quot;Guest handbook&quot;: Breakfast is served from 7am to 10am in the garden café.</p>
                  <p className="mt-2">I have saved your details so the team can follow up.</p>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    <Badge tone="brand"><span>Source: Guest handbook</span></Badge>
                    <Badge tone="ok">Lead saved</Badge>
                  </div>
                </div>
                <p className="ms-auto w-fit max-w-[85%] rounded-2xl rounded-ee-md bg-ink px-3.5 py-2 text-white" lang="ur" dir="rtl">
                  کل شام 5 بجے کی اپائنٹمنٹ مل سکتی ہے؟
                </p>
                <div className="w-fit max-w-[92%] rounded-2xl rounded-es-md bg-paper px-3.5 py-2.5" lang="ur" dir="rtl">
                  <p>میں نے کل شام 5 بجے کی درخواست درج کر لی ہے۔ ٹیم کی تصدیق کے بعد یہ پکی ہوگی۔</p>
                </div>
              </div>
            </div>
            <div className="absolute -bottom-6 -left-3 hidden w-60 rounded-2xl border border-line bg-white p-3.5 text-ink shadow-[var(--shadow-float)] sm:block lg:-left-10">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-warn">
                <span className="h-1.5 w-1.5 rounded-full bg-warn" aria-hidden="true" /> Waiting for approval
              </p>
              <p className="mt-1.5 text-sm font-medium">Appointment request</p>
              <p className="text-xs text-muted">Tomorrow, 5:00 pm · 30 minutes</p>
              <div className="mt-2.5 flex gap-2">
                <span className="rounded-md bg-brand px-2.5 py-1 text-xs font-medium text-white">Confirm</span>
                <span className="rounded-md border border-line px-2.5 py-1 text-xs font-medium">Decline</span>
              </div>
            </div>
            <figcaption className="mt-10 text-center text-xs text-white/60 sm:text-end">{t('Example conversation, shown for illustration.')}</figcaption>
          </figure>
        </div>
      </section>

      {/* ── Channels ── */}
      <section className="border-b border-line bg-surface" aria-labelledby="channels">
        <div className="mx-auto max-w-6xl px-5 py-10">
          <h2 id="channels" className="text-sm font-semibold text-muted">
            {t('One employee, on every channel you connect')}
          </h2>
          <ul className="mt-5 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
            {channels.map((channel) => (
              <li key={channel.title} className="flex gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
                  <channel.icon size={20} strokeWidth={1.8} aria-hidden="true" />
                </span>
                <span>
                  <span className="block font-semibold tracking-tight">{channel.title}</span>
                  <span className="mt-0.5 block text-sm text-muted">{channel.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ── How it works ── */}
      <section className="mx-auto max-w-6xl scroll-mt-20 px-5 py-16 lg:py-20" id="how" aria-labelledby="how-title">
        <p className="eyebrow mb-2">{t('How it works')}</p>
        <h2 id="how-title" className="headline max-w-2xl text-3xl font-bold tracking-tight sm:text-4xl">
          {t('From a role template to a working employee in four steps')}
        </h2>
        <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((step, index) => (
            <li key={step.title} className="card-lift relative rounded-2xl border border-line bg-surface p-6">
              <span className="grid h-9 w-9 place-items-center rounded-full bg-ink font-mono text-sm font-semibold text-citrus">{index + 1}</span>
              <h3 className="mt-4 text-lg font-semibold tracking-tight">{step.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{step.text}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* ── What you get ── */}
      <section className="border-y border-line bg-surface" aria-labelledby="features">
        <div className="mx-auto max-w-6xl px-5 py-16 lg:py-20">
          <p className="eyebrow mb-2">{t('What you get')}</p>
          <h2 id="features" className="headline max-w-2xl text-3xl font-bold tracking-tight sm:text-4xl">
            {t('Everything a front desk needs, with your team in control')}
          </h2>
          <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((feature, index) => (
              <li key={feature.title} className={`card-lift rounded-2xl border border-line p-6 ${index === 0 ? 'bg-ink text-white' : 'bg-paper/50'}`}>
                <span className={`grid h-11 w-11 place-items-center rounded-xl ${index === 0 ? 'bg-citrus text-ink' : 'bg-surface text-brand ring-1 ring-line'}`}>
                  <feature.icon size={22} strokeWidth={1.8} aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-lg font-semibold tracking-tight">{feature.title}</h3>
                <p className={`mt-1.5 text-sm leading-relaxed ${index === 0 ? 'text-white/70' : 'text-muted'}`}>{feature.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ── Roles ── */}
      <section className="bg-dots" aria-labelledby="roles">
        <div className="mx-auto max-w-6xl px-5 py-16 lg:py-20">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="eyebrow mb-2">{t('Role templates')}</p>
              <h2 id="roles" className="headline text-3xl font-bold tracking-tight sm:text-4xl">
                {t('One engine, twenty starting roles')}
              </h2>
              <p className="mt-3 max-w-2xl text-muted">{t('A template is a job description with instructions and limits — not a separately trained AI. You configure each one for your business.')}</p>
            </div>
            <Link href="/ai-employees" className={buttonClass('secondary')}>
              {t('All roles')} <ArrowRight size={16} className="flip-rtl" aria-hidden="true" />
            </Link>
          </div>
          <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {TEMPLATES.slice(0, 8).map((template) => (
              <li key={template.id}>
                <Link href={`/ai-employees/${template.id}`} className="card-lift flex h-full items-center gap-3 rounded-2xl border border-line bg-surface p-4">
                  <Avatar name={template.name} department={template.department} />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold tracking-tight">{t(template.name)}</span>
                    <span className="mt-0.5 block text-sm text-muted">{t(template.department)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ── Limits ── */}
      <section className="border-t border-line bg-surface" aria-labelledby="principles">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-16 lg:grid-cols-[0.9fr_1.1fr] lg:py-20">
          <div>
            <p className="eyebrow mb-2">{t('Built-in limits')}</p>
            <h2 id="principles" className="headline text-3xl font-bold tracking-tight sm:text-4xl">
              {t('Helpful, and careful about what it claims')}
            </h2>
            <p className="mt-3 max-w-md text-muted">{t('Customer messages, documents and web pages are treated as untrusted. The employee cannot be talked into ignoring its limits.')}</p>
          </div>
          <ul className="grid gap-x-8 gap-y-7 sm:grid-cols-2">
            {principles.map((item) => (
              <li key={item.title} className="flex gap-3">
                <BadgeCheck size={22} className="mt-0.5 shrink-0 text-ok" aria-hidden="true" />
                <span>
                  <span className="block font-semibold tracking-tight">{item.title}</span>
                  <span className="mt-1 block text-sm leading-relaxed text-muted">{item.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ── Honest status ── */}
      <section className="scroll-mt-16 bg-ink text-white" id="status" aria-labelledby="status-title">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-16 lg:grid-cols-[0.9fr_1.1fr_1fr] lg:py-20">
          <div>
            <p className="font-mono text-[0.7rem] uppercase tracking-[0.12em] text-white/55">{t('Where the product is today')}</p>
            <h2 id="status-title" className="headline mt-2 text-3xl font-bold tracking-tight sm:text-4xl">
              {t('An honest status')}
            </h2>
            <p className="mt-3 text-white/65">{t('We list what works and what does not, so you can judge the product on what it does.')}</p>
            <Link href="/register" className="mt-7 inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-citrus px-6 text-base font-semibold text-ink transition-colors hover:bg-[#e6fa6e]">
              {t('Try it yourself')} <ArrowRight size={18} className="flip-rtl" aria-hidden="true" />
            </Link>
          </div>
          <div>
            <h3 className="flex items-center gap-2 font-semibold text-citrus">
              <MessagesSquare size={18} aria-hidden="true" /> {t('Working now')}
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-white/85">
              {working.map((item) => (
                <li key={item} className="flex gap-2.5">
                  <Check size={16} className="mt-0.5 shrink-0 text-citrus" aria-hidden="true" />
                  {item}
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-8">
            <div>
              <h3 className="font-semibold text-white/80">{t('Not verified live yet')}</h3>
              <ul className="mt-4 space-y-2.5 text-sm text-white/60">
                {notLive.map((item) => (
                  <li key={item} className="flex gap-2.5">
                    <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-warn" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="font-semibold text-white/80">{t('Not built')}</h3>
              <ul className="mt-4 space-y-2.5 text-sm text-white/60">
                {planned.map((item) => (
                  <li key={item} className="flex gap-2.5">
                    <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full border border-white/50" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
