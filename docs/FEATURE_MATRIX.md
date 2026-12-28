# Feature status — candid

Status words used here:

- **Working** — implemented, stored in PostgreSQL, enforced on the server and covered by an automated test.
- **Local simulation** — behaves as described but stands in for something real (a model, a payment, a delivery).
- **Adapter only** — code exists and is tested against a stand-in, never against the real service.
- **Not built** — nothing in the codebase does this.

Last updated 27 Dec 2026. Evidence: 78 automated tests and two browser runs, 14 and 15 steps (see README).

## Vertical slice requested in the brief

| Step | Status | Notes |
|---|---|---|
| Sign up, create tenant | Working | Password reset and change exist. No email verification |
| Create / activate agent | Working | 20 templates + blank; immutable versions; activate, pause, archive, roll back |
| Ingest knowledge | Working | Pasted text and `.txt`/`.md`/`.csv` up to 200,000 characters. No PDF, Word or website import |
| Test local chat | Working, **local simulation** by default | Offline mode quotes knowledge; it is not a generative model |
| Conversation history | Working | Transcript with sources and action outcomes; operator takeover and reply |
| Lead capture | Working | From chat (rule-based) or manual; contacts de-duplicated by email/phone |
| Appointment request | Working | A request that holds a slot; a person confirms. No calendar sync |
| Task approval | Working | Approve / reject / retry; runs exactly once; result verified |
| Usage | Working | Replies counted per month against plan limits; limit enforced |

## By area

| Area | Status | What exists | What is missing |
|---|---|---|---|
| Accounts & organizations | Working | Register, sign in/out, several organizations per user, switching | Email verification, MFA, SSO, account deletion |
| Password recovery | Working | One-time 60-minute reset link (emailed if a mail server is set; otherwise created by an owner/admin, or read from the server log in development); change password in Settings; all sessions ended on reset | Email verification, password-strength rules beyond length, breach checks, notification email after a change |
| Account email | Working when configured / off by default | Reset links and invitations over any SMTP server (`SMTP_URL`, `MAIL_FROM`); tested against a local mail catcher only | A real provider test, HTML templates, bounce handling, any email to customers |
| Roles | Working | Owner, admin, operator, analyst, billing; enforced per route and page; last-owner protection | Custom roles, per-employee permissions |
| Invitations | Working | One-time 7-day link, revocable; emailed when a mail server is configured | Without a mail server the link must be shared manually |
| Tenant isolation | Working | `org_id` scoping everywhere, composite foreign keys, cross-tenant requests return 404 | PostgreSQL row-level security as a second layer; external review |
| Agent builder | Working | Name, department, description, instructions, language, tone, knowledge scope, tools and approval rules | Visual flow editor, per-channel settings, evaluation sets |
| Templates ("marketplace") | Working | 20 role templates with duties and boundaries | Publishing, third-party templates, industry packs. Templates are job descriptions, not separately trained models |
| Knowledge base | Working | Chunking, embeddings in pgvector, per-source visibility, employee scoping, duplicate detection, re-index, stale warning, injection flagging | PDF/DOCX/spreadsheet/website import, file storage, scheduled re-crawl |
| Retrieval | Working | Offline vectors are word-overlap, not semantic. With an Ollama embedding model, matching is by meaning (sentence-sized passages, neighbouring sentences added back, per-model match threshold); checked with `nomic-embed-text-v2-moe` incl. Urdu script | Other embedding models need their own threshold (`EMBEDDINGS_MIN_SCORE`); pure Roman Urdu is matched only after the chat model restates it in English |
| AI answers | **Local simulation** (offline) / **Working, small models only** (Ollama) | Offline extractive answers with citations; refusal when nothing matches. Ollama: streamed answers from matched knowledge only, fixed replies when nothing matches or a message tries to change the rules, checks for leaked setup and false "I booked it" claims. Run against `llama3.2:3b` (21/23 checks) and `gemma3:4b` (22/23) on a CPU — see README | Larger models and GPU untested; small models reason poorly over rules and write unreliable Urdu; commercial providers (no adapter) |
| Tools | Working | Capture lead, request appointment, hand over — validated input, idempotent, verified | Any tool that contacts the outside world |
| Tool selection | Working (rule-based) | Email, phone, date/time and "talk to a person" patterns, English-centric | Model-driven tool use; Urdu/Arabic phrasing |
| Conversations & handover | Working | Sandbox, internal live channel and website chat; streaming in the dashboard; takeover, operator reply, return to AI, close; inbox refreshes itself | Assignment, notifications to the team, channels other than the website |
| CRM | Working | Contacts, leads, stages, consent flag, de-duplication | Pipelines, owners, notes, import/export, external CRM sync |
| Appointments | Working | Requests, overlap prevention across the organization, confirm/complete/cancel, timezone-aware | Staff calendars, opening hours, availability, reminders, Google/Outlook sync |
| Approvals & tasks | Working | Queue with decision notes; atomic claim; retry of failures | Assignment, due dates, notifications |
| Workflows | Working (simple) | One trigger (manual or lead created) → one action (task or draft); run-once per event | Multi-step graphs, conditions, schedules, more triggers |
| Drafted messages | **Local simulation** | Approved drafts are recorded as "not sent" | Any sending (no email/WhatsApp/SMS channel) |
| Background jobs | Working | BullMQ worker with retries, or inline mode | Dead-letter handling, job dashboard |
| Usage & plans | Working / **Local simulation** | Real counts and enforced limits; plans switch without charge | Payments, invoices, metered billing, trials |
| Audit log | Working | Who did what, without message bodies or contact details | Tamper-evidence, export, retention policy |
| Integrations page | Working | Honest status and cost note for each model/channel | The integrations themselves |
| Public site | Working | Home, role pages, pricing; not indexed by search engines unless enabled | Legal pages, real pricing decisions, SEO work, case studies |
| Dashboard UI | Working | Responsive (desktop and phone), loading/empty/error states | Accessibility audit, dark mode, localisation (English only) |
| Website chat widget | Working | One-line snippet per employee; allowed-website list enforced by the browser; replaceable public key; public knowledge only; tools under the employee's approval rules; handover with team replies in the same window; phone layout; colour and position options; rate limits; counts towards the monthly limit | Tested only on local stand-in sites in Chromium. No CAPTCHA/bot protection, streaming, file upload, pre-chat form, opening hours, team notifications, or interface languages other than English. Rate limits are in memory per process |
| WhatsApp / voice / SMS / email to customers | Not built | — | Provider accounts, consent rules, adapters |
| Calendar sync | Not built | — | — |
| Payments | Not built | — | — |
| Platform (super) admin | Not built | — | — |
| Analytics beyond counts | Not built | Overview shows live counts only | Answer-quality metrics, funnels, exports |
| Data export / deletion | Not built | Sources and workflows can be deleted | Per-contact erasure, full tenant export, retention |
| Monitoring & backups | Not built | `/api/v1/health` only | Error tracking, metrics, automated backups |
| Deployment | Not done | Dockerfile and compose written, **not built or run** | A real deployment, TLS, hardening |

## Not production-ready

This build has not had a security review, load test, accessibility audit or real-model evaluation.
It should not be offered to paying customers, or given real customer data, until those are done and
the "Before putting this on the internet" list in the README is addressed.
