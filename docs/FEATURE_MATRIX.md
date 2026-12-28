# Feature status — candid

Status words used here:

- **Working** — implemented, stored in PostgreSQL, enforced on the server and covered by an automated test.
- **Local simulation** — behaves as described but stands in for something real (a model, a payment, a delivery).
- **Adapter only** — code exists and is tested against a stand-in, never against the real service.
- **Not built** — nothing in the codebase does this.

Last updated 28 Dec 2026. Evidence: 187 automated tests, five browser runs (14, 15, 12, 11 and 10 steps), an
automated accessibility run and a Docker run of the whole stack (see README, "Results from this build").

## Vertical slice requested in the brief

| Step | Status | Notes |
|---|---|---|
| Sign up, create tenant | Working | Email confirmation by link (does not block sign-up), two-step sign-in, password reset and change |
| Create / activate agent | Working | 20 templates + blank; immutable versions; activate, pause, archive, roll back |
| Ingest knowledge | Working | Pasted text; PDF, Word, Excel, CSV, text, Markdown and HTML files; public web pages |
| Test local chat | Working, **local simulation** by default | Offline mode quotes knowledge; it is not a generative model |
| Conversation history | Working | Transcript with sources and action outcomes; operator takeover and reply |
| Lead capture | Working | From chat (rule-based, English / Urdu / Roman Urdu) or manual; contacts de-duplicated by email/phone |
| Appointment request | Working | A request inside opening hours that holds a slot; a person confirms. One-way calendar link, no two-way sync |
| Task approval | Working | Approve / reject / retry; runs exactly once; result verified |
| Usage | Working | Replies counted per month against plan limits; limit enforced |

## By area

| Area | Status | What exists | What is missing |
|---|---|---|---|
| Accounts & organizations | Working | Register, sign in/out, several organizations per user, switching, email confirmation, two-step sign-in (authenticator app, single-use recovery codes), sign out on other devices | SSO, passkeys, sign-up that waits for confirmation |
| Password recovery | Working | One-time 60-minute reset link (emailed if a mail server is set; otherwise created by an owner/admin, or read from the server log in development); change password in Settings; all sessions ended on reset | Password-strength rules beyond length, breach checks, notification email after a change |
| Account email | Working when configured / off by default | Confirmation links, reset links and invitations over any SMTP server (`SMTP_URL`, `MAIL_FROM`); tested against a local mail catcher only | A real provider test, HTML templates, bounce handling, Urdu emails |
| Roles | Working | Owner, admin, operator, analyst, billing; enforced per route and page; last-owner protection | Custom roles, per-employee permissions |
| Invitations | Working | One-time 7-day link, revocable; emailed when a mail server is configured | Without a mail server the link must be shared manually |
| Tenant isolation | Working | `org_id` scoping everywhere, composite foreign keys, cross-tenant requests return 404 | PostgreSQL row-level security as a second layer; external review |
| Agent builder | Working | Name, department, description, instructions, language, tone, knowledge scope, tools and approval rules | Visual flow editor, per-channel settings, evaluation sets |
| Templates ("marketplace") | Working | 20 role templates with duties and boundaries, searchable in English and Urdu | Publishing, third-party templates, industry packs. Templates are job descriptions, not separately trained models |
| Knowledge base | Working | Chunking, embeddings in pgvector, per-source visibility, employee scoping, duplicate detection, re-index, stale warning, injection flagging; file upload (PDF, Word, Excel, CSV, text, Markdown, HTML — only the text is kept); public web page import with same-site links, robots.txt and private-address refusal | Scanned PDFs (no OCR), images, file storage, scheduled re-crawl, pages that need a login or JavaScript |
| Retrieval | Working | Offline vectors are word-overlap, not semantic. With an Ollama embedding model, matching is by meaning (sentence-sized passages, neighbouring sentences added back, per-model match threshold); checked with `nomic-embed-text-v2-moe` incl. Urdu script | Other embedding models need their own threshold (`EMBEDDINGS_MIN_SCORE`); pure Roman Urdu is matched only after the chat model restates it in English or Urdu; no ANN index, no re-ranking |
| AI answers | **Local simulation** (offline) / **Working, small models only** (Ollama) | Offline extractive answers with citations; refusal when nothing matches. Ollama: streamed answers from matched knowledge only, fixed replies when nothing matches or a message tries to change the rules, checks for leaked setup and false "I booked it" claims. Run against `llama3.2:3b` (21/23 checks) and `gemma3:4b` (22/23) on a CPU | Larger models, GPU, load, real customer questions; commercial model adapters (none built) |
| Tools | Working | Capture lead, request appointment, hand over — validated input, idempotent, verified | Any tool that contacts the outside world by itself |
| Tool selection | Working (rule-based) | Email, phone, name, date/time and "talk to a person" patterns in English, Urdu script and Roman Urdu; fixed replies in the customer's language | Model-driven tool use; other languages; dates and times written in less common ways |
| Conversations & handover | Working | Sandbox, internal live channel, website chat and WhatsApp; streaming in the dashboard; takeover, operator reply, return to AI, close; inbox refreshes itself | Assignment, notifications to the team |
| CRM | Working | Contacts, leads, stages, consent flag, de-duplication, writing to a lead by email, SMS or WhatsApp | Pipelines, owners, notes, import, external CRM sync |
| Appointments | Working | Requests, opening hours and appointment length, free times, overlap prevention, confirm/complete/cancel, timezone-aware, private read-only calendar link (ICS) | Staff calendars, reminders, two-way Google/Outlook sync |
| Approvals & tasks | Working | Queue with decision notes; atomic claim; retry of failures | Assignment, due dates, notifications |
| Workflows | Working (simple) | One trigger (manual or lead created) → one action (task or draft); run-once per event | Multi-step graphs, conditions, schedules, more triggers |
| Email to customers | Working with the organization's own mail server; tested against a local mail catcher | Team members write to a lead; an approved follow-up draft is emailed only when email is connected and the lead agreed to be contacted; every attempt is logged | A real provider test, incoming email, templates, bounce handling |
| WhatsApp | **Adapter only** | Meta Cloud API: signed incoming messages answered by an AI employee from public knowledge, team takeover with replies delivered on WhatsApp, writing to a lead | Never run against Meta. Message templates, the 24-hour rule, media, delivery receipts |
| SMS | **Adapter only** | Twilio: test message and writing to a lead, with a confirmation when no consent is recorded | Never run against Twilio. Incoming SMS, delivery receipts |
| Voice | Not built | Labelled as not built on the Channels screen | Everything |
| Background jobs | Working | BullMQ worker with retries, or inline mode; the worker container was run in Docker | Dead-letter handling, job dashboard |
| Usage & plans | Working / **Local simulation** | Real counts and enforced limits. `BILLING_MODE=simulation`: plans switch without charge. `invoice`: organizations ask, the operator invoices and marks paid by hand | Online payment, metered billing, automatic renewals and reminders |
| Invoices | Working (manual) | Written by the operator, shown to the organization with payment instructions and a printable page, marked paid by hand, which activates the plan | Tax handling, PDF files, numbering rules per jurisdiction, any online payment |
| Platform administration | Working | `/admin`: organizations with counts (never their content), plan and payment status, suspend and reactivate, activity log; granted only from the command line; two-step sign-in required in production | Impersonation (deliberately absent), support tooling, several operator roles |
| Analytics | Working | Conversations, AI replies, answer rate, handovers, leads and appointments for 7, 30 or 90 days in the organization's timezone; charts; questions that had no answer; CSV export | Answer-quality review, funnels, per-employee comparison, scheduled reports |
| Data export / deletion | Working | Download the organization's data as JSON; delete your account or the whole organization | Per-contact erasure, retention rules, export of uploaded originals (they are not kept) |
| Audit log | Working | Who did what, without message bodies or contact details; platform actions about an organization are visible to it | Tamper-evidence, export, retention policy |
| Integrations page | Working | Honest status and cost note for each model and channel | — |
| Public site | Working | Home, role pages, pricing, in English and Urdu; not indexed by search engines unless enabled | Legal pages, real pricing decisions, SEO work, case studies |
| Dashboard UI | Working | Responsive (desktop and phone), loading/empty/error states, redesigned in this round; automated accessibility rules pass | Screen-reader and keyboard audit by a person, dark mode |
| Urdu interface | Working, **not reviewed by a translator** | Public pages, sign-in, dashboard, administration screens and the website chat window, right to left, with bundled Urdu fonts and Urdu dates; 980 phrases | Server error messages, browser tab titles, emails and downloaded files stay in English. No native-speaker review. Browser journeys were run in English only |
| Website chat widget | Working | One-line snippet per employee; English or Urdu; allowed-website list enforced by the browser; replaceable public key; public knowledge only; tools under the employee's approval rules; handover with team replies in the same window; phone layout; colour and position options; rate limits; counts towards the monthly limit | Tested only on local stand-in sites in Chromium. No CAPTCHA/bot protection, streaming, file upload or pre-chat form |
| Calendar sync (two-way) | Not built | The one-way calendar link above | Google / Outlook accounts and their approval processes |
| Online payments | Not built | — | A payment processor account and adapter |
| Mobile apps | Not built | The web app works on a phone | — |
| Monitoring | Working (basic) | `/api/v1/health` (checks the database); `/api/v1/metrics` in Prometheus format behind a token, totals only | Error tracking, alerting, dashboards, log shipping |
| Backups | Working (script) | `npm run backup` (verified dump, keeps the newest 14) and `npm run restore` (refuses a non-empty database); tried once on a small database | Scheduling and off-site copies are the operator's job; point-in-time recovery |
| CI | Working | GitHub Actions: type check, translation check, tests with PostgreSQL + pgvector, build; the first run on the pull request passed | Browser runs are not part of CI; deployment steps (none, on purpose) |
| Deployment | Not done | Dockerfile and compose built and run once locally (image about 1.7 GB) | A real deployment, TLS, hardening, a slimmer image |

## Not production-ready

This build has not had a security review, a load test, a human accessibility audit, a native-speaker review
of the Urdu text, a real-model evaluation at scale, or a single message through the live WhatsApp and SMS
services. It should not be offered to paying customers, or given real customer data, until those are done
and the "Before putting this on the internet" list in the README is addressed.
