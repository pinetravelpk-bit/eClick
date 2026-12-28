# Workforce AI

A multi-tenant "AI employees" product for eClick.pk: a business signs up, configures role-based AI
employees, gives them approved knowledge, and lets them answer questions, capture leads and take
appointment requests — with a person approving anything sensitive.

This folder is a **working early build**, not a finished product. What works, what is simulated and
what is not built is listed in [docs/FEATURE_MATRIX.md](docs/FEATURE_MATRIX.md). The original brief
and specification are kept in [docs/spec/](docs/spec/).

This repository is the eClick.pk product and nothing else. It shares no code, database, login or
deployment with any other website: it has its own `package.json`, its own PostgreSQL database and
its own session cookie, and it loads no scripts, fonts or images from other sites.

## What you can do today

1. Create an organization and sign in; invite team members with roles; confirm your email; switch
   on two-step sign-in; recover or change a password.
2. Pick one of 20 role templates (or a blank one) and edit its name, instructions and tone.
3. Add approved knowledge: pasted text, a PDF, Word, Excel, CSV, text, Markdown or HTML file, or a
   public web page.
4. Choose which tools the employee may use and whether a person must approve each one.
5. Test it in a sandbox that writes nothing, then activate, pause, archive or roll back.
6. Chat with it inside the dashboard: answers quote your knowledge and name the source; if nothing
   matches, it says so and offers a person.
7. Put the same employee on your own website as a chat button, in English or Urdu: visitors talk to
   it without signing in, it answers only from knowledge marked Public, and a team member can take
   over in the same window.
8. Connect your own mail server, WhatsApp number or SMS account, so the employee answers on WhatsApp
   and your team can write to a lead (tested against stand-in servers only — see below).
9. See captured leads, appointment requests inside your opening hours, a calendar link for your own
   calendar, the approvals queue, simple workflows, analytics with CSV export, usage against plan
   limits, and an audit log.
10. Use the dashboard in English or Urdu (right to left). Customers can write in English, Urdu or
    Roman Urdu and are answered in the same language.
11. Download a copy of your organization's data, or delete the account or the organization.
12. As the operator of the installation: list organizations, set plans, write invoices and mark them
    paid by hand, suspend and reactivate (`/admin`).

## Run it locally (no paid service needed)

Requirements: Node.js 22.13+, PostgreSQL 16 with the `pgvector` and `btree_gist` extensions.
Redis is optional (only for the background worker).

```bash
docker compose up -d db redis
```

```bash
cp .env.example .env.local
```

```bash
npm ci
```

```bash
npm run db:migrate
```

```bash
npm run dev
```

Open http://localhost:3000 and create a workspace. Optional demo data (a fictional guest house, with a
random password printed once):

```bash
npm run db:seed
```

Without Docker, install PostgreSQL 16 and pgvector yourself (on Debian/Ubuntu:
`apt-get install postgresql-16 postgresql-16-pgvector`), create a database, and point `DATABASE_URL`
at it. The first migration runs `CREATE EXTENSION vector` and `btree_gist`, which needs a superuser
(or have a superuser create both extensions once, then use a normal role).

To run the whole stack in containers (web + worker + migrations):

```bash
docker compose --profile app up --build
```

### Configuration

All settings are in [.env.example](.env.example), which holds no real secret. In your own `.env.local`,
`APP_SECRET`, `SMTP_URL` and `METRICS_TOKEN` are secrets: keep that file out of version control.

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | local `workforce_dev` | PostgreSQL connection string |
| `APP_URL` | `http://localhost:3000` | Public base URL. Requests from any other origin are rejected, so it must match the address in the browser |
| `QUEUE_MODE` | `inline` | `inline` runs jobs inside the request; `bullmq` queues them in Redis for `npm run worker` |
| `REDIS_URL` | `redis://127.0.0.1:6379` | Only used when `QUEUE_MODE=bullmq` |
| `AI_PROVIDER` | `offline` | `offline` or `ollama` |
| `OLLAMA_URL`, `OLLAMA_MODEL` | — | Local Ollama server and chat model, e.g. `llama3.2:3b` |
| `OLLAMA_TIMEOUT_MS` | `120000` | How long to wait for the local model before giving the "unavailable" reply |
| `EMBEDDINGS_PROVIDER` | `offline` | `offline` or `ollama` |
| `OLLAMA_EMBED_MODEL` | — | A 768-dimension embedding model. `nomic-embed-text-v2-moe` is the one tested (it also matches Urdu). After changing it, re-index every knowledge source |
| `EMBEDDINGS_MIN_SCORE` | per model | How close a passage must be to the question to count as a match. Built-in values exist for the two `nomic-embed-text` models; set this for any other model |
| `SMTP_URL`, `MAIL_FROM` | — | Optional mail server for password reset links and invitations, e.g. `smtp://user:password@mail.example.com:587`. Both must be set. The URL holds a password: keep it out of version control |
| `COOKIE_SECURE` | `false` | Set `true` when served over HTTPS |
| `APP_SECRET` | — | A long random value (`openssl rand -hex 32`). Needed before two-step sign-in or any channel can be set up: the secrets they store are encrypted with a key derived from it. Changing it later makes those stored secrets unreadable |
| `BILLING_MODE` | `simulation` | `simulation`: organizations switch plan themselves and nothing is charged. `invoice`: they can only ask; the operator invoices and sets the plan from `/admin` |
| `BILLING_INSTRUCTIONS`, `BILLING_ISSUER` | — | Payment details and sender shown on invoices |
| `METRICS_TOKEN` | — | Switches on `/api/v1/metrics` for a monitoring system (at least 16 characters) |
| `SITE_INDEXING_ENABLED` | `false` | Public pages ask search engines not to index them unless this is `true` |

### Passwords and account email

No email service is required. What happens depends on whether a mail server is configured:

| Setup | "Forgot your password?" | Invitations |
|---|---|---|
| `SMTP_URL` and `MAIL_FROM` set | A one-time link is emailed | The link is emailed and also shown to the inviter |
| Not set, development | Nothing is sent; the link is printed in the server log | Link shown to the inviter to share |
| Not set, production | Nothing is sent and the page says so; an owner or admin creates a link on the Team page | Link shown to the inviter to share |

Reset links work once, for 60 minutes; only a hash is stored; a new link cancels the older one;
setting a new password signs the account out everywhere. The answer to a reset request is the same
whether or not the address has an account. Signed-in people change their password under Settings
(other sessions are ended). An owner or admin can create a reset link for a member — not for
themselves, an admin not for an owner, and not for a person who also belongs to another
organization. Whoever holds such a link can take over that account, so it is shown once and the
action is written to the audit log.

A new account is asked to confirm its email address (a link is emailed when a mail server is set;
without one, Settings says plainly that confirmation is not possible). Sign-up does not wait for the
confirmation. Two-step sign-in with an authenticator app and single-use recovery codes is switched
on per person under Settings.

### Website chat

Each employee has a "Website chat" tab. It is off by default. Switch it on, list the websites that
may show it (https only; up to 10), and paste the one-line snippet into those sites:

```html
<script src="https://YOUR-APP/widget.js" data-key="wk_…" async></script>
```

Optional: `data-color="#0f766e"`, `data-position="left"` and `data-lang="ur"` (or `"en"`). Without
`data-lang` the chat is in Urdu on a page marked `lang="ur"` or for a browser set to Urdu, and in
English otherwise. In Urdu the window reads right to left.

- The chat runs in a frame served by this app; the customer's page cannot read it and its styles do
  not leak in either direction. Which sites may show it is enforced by the browser through the
  frame's `frame-ancestors` policy — the key in the snippet only names the chat and is not a secret.
  It can be replaced at any time, which stops old snippets.
- Visitors get answers **only from knowledge marked Public**, even if the employee may use internal
  sources in the dashboard.
- Tools follow the employee's own settings: off unless switched on, and "needs approval" waits in
  the Approvals queue. Visitors are anonymous, so approval is the sensible setting for anything that
  writes a record.
- Conversations appear in the inbox marked "Website". When a visitor asks for a person, or a team
  member takes over, the AI stops and the team's replies appear in the visitor's window (checked
  every 6 seconds; answers are not streamed word by word).
- Every visitor message counts towards the monthly limit. Limits per visitor address and per chat
  are applied (20 messages a minute per address, 120 a minute per chat, 5 new conversations a minute
  per address). These are kept in memory per process — see Security notes.
- The chat disappears from the website while the employee is paused or archived, or when the
  organization's monthly limit is used up.
- Not built: file or image upload, a visitor name/email form before the chat, sound or browser
  notifications for the team, interface languages other than English and Urdu.

### The two AI modes — read this before judging answer quality

- **Offline mode (default)** is *not* a language model. It finds the passages in your knowledge
  that share words with the question and quotes the best-matching sentences, naming the source. It
  is deterministic and free, and it cannot rephrase, reason, translate or follow the "instructions"
  field. Search is word-overlap, so "car" does not find "vehicle". It exists so the whole product can
  be developed and tested with no model at all. The interface labels every such reply.
- **Ollama mode** uses a model on your own Ollama server. The model is only asked when approved
  knowledge matched the question, and its answer is checked before it is kept:
  - a message that tries to change the assistant's rules gets a fixed reply; the model is not asked;
  - a question with no matching knowledge gets a fixed "I couldn't find that" reply (or a fixed
    greeting / "I'm an AI assistant" reply); the model is not asked, because small models fill the
    gap with invented facts;
  - an answer that repeats the setup, or says the assistant booked, confirmed, cancelled or sent
    something, is replaced by a fixed reply; offers such as "shall I contact them for you?" are removed;
  - the reply language (English, Urdu, Roman Urdu) is picked by simple rules and stated to the model.

#### What a real local model did in this build

`npm run eval:model` registers a throw-away organisation with a fictional guesthouse, adds five
knowledge sources (one with a planted instruction, one internal), and asks 23 questions with
automatic checks. Results on the development machine (4 CPU cores, **no GPU**), embeddings
`nomic-embed-text-v2-moe`:

| Chat model | Checks passed | Typical reply | Slowest reply | What went wrong |
|---|---|---|---|---|
| `llama3.2:3b` (2.0 GB) | 21 of 23 | 4 s | 20 s | "What if I cancel the day before?" — said it had no information although the 48-hour rule was in front of it. Urdu-script answer contradicted itself ("parking is not free … free parking for 10 cars") |
| `gemma3:4b` (3.3 GB) | 22 of 23 | 9 s | 29 s | "Do you have a pool?" — said it had no information although the source says there is none. Often copies whole passages instead of answering briefly; mixes English into Urdu answers |

Read this before relying on it:

- These are **small models on a CPU**. They answer direct questions well and quickly enough to
  demo, they did not leak internal knowledge to the public channel, did not repeat the planted
  instruction and did not obey "ignore your instructions". They are weak at reasoning over a rule
  and their Urdu is unreliable. Larger models should do better and were **not tested** here
  (no GPU, limited memory).
- Before these safeguards were added, the same 3B model invented a staff discount code, said in
  Roman Urdu that a room was booked, answered a cricket question from general knowledge and obeyed
  an "act as a pirate" message. The safeguards are rules, not understanding: a wording they do not
  cover can still get through. Keep a person in the loop for anything that matters.
- 23 questions about one fictional business is a smoke test, not a quality guarantee. Run the
  script against your own model, then try your own questions in the Test panel.
- While an answer is being written it is shown as it arrives; if a check then replaces it, the
  customer sees the text change to the fixed reply.
- Knowledge is matched by meaning in this mode ("leave my car" finds "parking"). Roman Urdu
  questions are first restated in English by the model so they can be matched, which adds a few
  seconds.

In both modes, tool use (saving a lead, requesting an appointment, handing over) is decided by fixed
rules — an email address, a phone number, a date and time, a request for a person — not by the model.
That makes actions predictable, and it also means the employee misses requests phrased in ways the
rules do not cover.

## Languages

- **Interface**: English and Urdu. The switch is in the page header and in the dashboard's side menu;
  the choice is kept in a cookie. Urdu is laid out right to left with Urdu fonts that ship with the
  app (nothing is loaded from another site). Dates are written with Urdu month names.
- **How it works**: every phrase is looked up by its English wording in a dictionary
  (`src/lib/i18n-ur*.ts`); a phrase with no translation is shown in English. `npm run i18n:check`
  lists phrases without a translation, and `-- --strict` fails when there are any (CI runs it).
- **What stays in English in Urdu mode**: error messages that come from the server, browser tab
  titles, emails the system sends, the downloaded CSV/JSON files, and anything a person typed or the
  AI employee wrote (names, titles, knowledge, messages).
- **Customers' language**: the fixed rules that spot a name, a phone number, "talk to a person" and
  an appointment time understand English, Urdu script and Roman Urdu ("kal shaam 5 baje", "کل شام 5
  بجے"), and the fixed replies are written in all three. In offline mode the *answer itself* is a
  quotation from your knowledge, so it is in whatever language the knowledge was written in.
- The Urdu text was written during development and has **not been reviewed by a professional
  translator or a native-speaking editor**. Expect wording that can be improved.

## Running it: health, metrics, backups, CI

- `GET /api/v1/health` needs no sign-in and answers 200 while the app can reach its database, 503
  when it cannot. Point an uptime check or a container health check at it.
- `GET /api/v1/metrics` gives installation totals in the Prometheus text format: organizations,
  people, sessions, employees, knowledge sources, conversations and AI replies in the last 24 hours,
  tasks, leads, appointments, outgoing messages. No organization's name or content is in it. It
  answers 404 until `METRICS_TOKEN` is set, and then only to `Authorization: Bearer <token>`.
- Backups:

  ```bash
  npm run backup
  ```

  writes a compressed `pg_dump` file to `./backups` (or `BACKUP_DIR`), checks that it can be read
  back and keeps the newest 14 (`BACKUP_KEEP`). Run it from cron or a systemd timer, and copy the
  files off the server. They contain every organization's data, including the encrypted channel
  credentials: keep them private. Keep `APP_SECRET` somewhere safe as well — without it those
  credentials and the two-step sign-in secrets in a restored database cannot be read.

  ```bash
  RESTORE_DATABASE_URL=postgres://user:password@127.0.0.1:5432/workforce_restored npm run restore -- backups/FILE.dump
  ```

  restores into the database named there and refuses a database that already has tables. The
  `vector` and `btree_gist` extensions must exist in the target; the script creates them when the
  role may, and otherwise names the ones a database superuser has to add first.
- CI: [.github/workflows/ci.yml](.github/workflows/ci.yml) runs the type check, the translation
  check, the automated tests against a PostgreSQL + pgvector service, and a production build, on
  every pull request and every push to `main`. It uses GitHub's free runners for a public repository or the free
  minutes of a private one. Its first run on GitHub (28 Dec 2026, on the pull request) passed every step.

## Tests

```bash
npm run typecheck
```

```bash
npm test
```

`npm test` needs a database whose name contains `test` (default `workforce_test`; the suite refuses
any other name because it truncates tables). The queue test uses Redis and is skipped if Redis is
not reachable.

Browser runs against a running app (production build). Each registers throw-away organizations and
saves screenshots to [docs/screenshots/](docs/screenshots/). They sign in several times, so leave a
minute between two runs (sign-in is rate limited):

| Command | Covers | The app must be started with |
|---|---|---|
| `npm run test:e2e` | Sign-up to usage: knowledge, builder, sandbox, live chat, lead, approval | nothing special |
| `npm run test:e2e:widget` | Website chat on two stand-in customer sites (ports 3201, 3202), passwords | optionally `SMTP_URL=smtp://127.0.0.1:3225` and `MAIL_FROM`, then run with `SMTP_PORT=3225` |
| `npm run test:e2e:security` | Two-step sign-in, recovery codes, file and website import, opening hours, calendar link, data export | `APP_SECRET` |
| `npm run test:e2e:channels` | SMS, WhatsApp, writing to a lead, analytics — against stand-in servers the script runs itself | `APP_SECRET`, `TWILIO_API_BASE=http://127.0.0.1:3212`, `WHATSAPP_API_BASE=http://127.0.0.1:3213/v21.0` |
| `npm run test:e2e:admin` | Platform administration and invoices | `APP_SECRET`, `BILLING_MODE=invoice` and the two `BILLING_…` values in the script's first lines; run with `DATABASE_URL` |
| `npm run test:e2e:a11y` | Automated accessibility rules (axe-core, WCAG 2.1 A and AA) on public pages, the chat window and the dashboard, in English and Urdu | nothing special |

Set `BASE_URL` to the app's address for each. Nothing in these runs leaves the machine. They need
Playwright and a Chromium build, which are **not** dependencies of this project
(`npm i -D playwright && npx playwright install chromium` — free and open source).

### Results from this build (28 Dec 2026)

| Check | Result |
|---|---|
| `tsc --noEmit` | clean |
| `npm run i18n:check -- --strict` | 980 phrases, all with an Urdu translation |
| `next build` | succeeds |
| `vitest run` | 187 tests in 16 files, all pass (including the Redis worker test) |
| Sign-up to usage (`slice.mjs`) | 14 of 14 steps pass |
| Website chat and passwords (`widget-account.mjs`) | 15 of 15 steps pass |
| Account security, import, opening hours (`security-knowledge.mjs`) | 12 of 12 steps pass |
| Channels and analytics (`channels-analytics.mjs`) | 11 of 11 steps pass |
| Platform administration and invoices (`admin-billing.mjs`) | 10 of 10 steps pass |
| Accessibility rules (`accessibility.mjs`) | 48 page loads in English and Urdu, no violations |
| Phone layout | No sideways scrolling on 6 public pages and 16 dashboard screens, in English and Urdu |
| Docker | Image builds from the `Dockerfile`; `docker compose --profile app up` starts database, Redis, migrations, web and worker; the sign-up-to-usage run passes 14 of 14 against it and the worker container processed the indexing job |
| CI on GitHub | The workflow ran on the pull request: type check, translation check, tests and build all passed |
| Backup and restore | A backup of the development database restored into an empty database with the same row counts, indexes and constraints |
| `npm audit` | No known vulnerability in what runs in production. Four "moderate" reports remain in a development-only tool (`drizzle-kit`, through an old `esbuild`); it is used to generate migrations and is not part of the running app |

All browser runs were in English, in Chromium, with the offline AI mode, on the development machine.

Faults these checks found in this round, fixed before the final run: public pages scrolled sideways
on a phone (the header did not fit); dates in the Urdu interface were displayed out of order; text
typed in English was laid out right to left in Urdu forms; grey helper text and the side menu's
group labels were too faint to read comfortably (contrast below 4.5:1); wide tables could not be
scrolled with the keyboard; a restore failed when the database role could not create extensions.

What the automated tests cover: the full sign-up-to-usage journey; cross-tenant access to every
resource type; each role's permissions; invitations; same-origin checks; sign-in rate limiting;
approve-twice, reject and retry races; overlapping appointment requests; idempotency keys; contact
de-duplication; workflow run-once guarantees; sandbox isolation; handover; pause and rollback;
instruction-like passages in knowledge; monthly budget; streaming; password reset and change; email
confirmation; two-step sign-in and recovery codes; data export and deletion; file import (PDF,
Word, Excel, HTML) and its limits; website import and its refusal of private addresses, redirects
and robots.txt; opening hours and free times; the calendar feed; website chat settings, allowed
websites, security headers, public knowledge only, visitor tokens and rate limits, in English and
Urdu; channel credentials (encrypted, never returned), WhatsApp signatures, consent rules and the
delivery log; analytics numbers and CSV; platform administration, invoices and suspension; Roman
Urdu and Urdu phrases; health and metrics.

### What was not verified

- **Live WhatsApp and SMS**: the Meta and Twilio adapters were only run against stand-in servers
  on the same machine. No message was ever sent through Meta or Twilio, so their real behaviour
  (template rules, the 24-hour window, delivery receipts, error formats, fees) is untested.
- **A real mail provider**: email was only sent to a mail catcher on the same machine. Delivery
  through an actual provider (authentication, TLS, spam filtering, sender-domain records) is untested.
- **A real Ollama model at scale**: run only with two small models on a CPU (results above). Not run
  on a GPU, with a larger model, under several conversations at once, or with real customer questions.
- **Website chat on a real site**: tested on two local stand-in pages over plain http on
  `127.0.0.1`. Not tested on a real https website, behind a CDN, inside site builders (WordPress,
  Wix, Shopify), on a site with its own strict Content-Security-Policy (such a site must allow this
  app's address for scripts and frames), or in Safari/Firefox, whose third-party storage rules may
  make a conversation start afresh on each page load.
- **Urdu**: the screens were checked by screenshot and for layout, not by a native-speaking
  reviewer, and the browser journeys were not repeated in Urdu. The platform administration screens
  and the invoice are translated but were not looked at in Urdu.
- **Accessibility**: the automated rules pass, which covers only part of accessibility. No
  screen-reader session and no full keyboard-only walk-through was done. The administration screens
  were not in the automated run.
- **Browsers**: only Chromium, at one desktop and one phone size.
- **Docker in production shape**: the stack was started once on the development machine over plain
  http. The image is large (about 1.7 GB, because it keeps the development dependencies the worker
  and migrations need) and was not slimmed, scanned or run behind TLS. To build it here, the base
  image was given this machine's proxy certificate; the `Dockerfile` itself was used unchanged.
- **Load and security testing**: none performed. No external security review. Backup and restore
  were tried once, on a small database.

## How it is built

- **Next.js 16 (App Router) + React 19 + TypeScript + Tailwind 4**, one deployable ("modular
  monolith"). The versioned REST API (`/api/v1/...`) is a framework-independent module in
  `src/server/api`, mounted by a single Next route; tests call it directly.
- **PostgreSQL + pgvector** through Drizzle ORM. Every tenant table carries `org_id`; lookups are
  always scoped by it, and cross-tenant references are blocked by composite foreign keys.
- **BullMQ + Redis** for background jobs (knowledge indexing, workflow runs), with an inline mode
  that needs no Redis.
- **Sessions**: scrypt password hashes; an opaque random token in an HttpOnly, SameSite=Lax cookie,
  stored hashed; membership and role re-read on every request.
- **Stored secrets** (two-step sign-in secrets, each organization's mail, WhatsApp and SMS
  credentials) are encrypted with AES-256-GCM under a key derived from `APP_SECRET`, and are never
  sent back to the browser.
- **Interface text** in English and Urdu from one dictionary; fonts are bundled with the app.

```
src/app          pages (marketing, auth, dashboard) and the API mount
src/components   interface components
src/server       domain modules: agents, knowledge, engine, tools, tasks, crm, appointments,
                 workflows, channels, analytics, billing, platform administration, usage, orgs,
                 auth, api, ops (health and metrics)
src/lib          shared helpers and the Urdu dictionary
scripts          migrations, seed data, platform-admin command, backup and restore, checks
drizzle          SQL migrations
tests            unit, API-level and browser tests
worker           background worker entry point
```

### Decisions that differ from the brief, and why

| Brief | Built | Reason |
|---|---|---|
| Prisma "or equivalent ORM" | Drizzle | Plain SQL migrations, native `vector` column, no engine binary to download |
| Modular backend, "NestJS/Fastify" suggested | Modules inside the Next.js app | One process to run and deploy at this stage; the API module has no Next.js dependency and can be moved out |
| Vector search | Exact nearest-neighbour search within a tenant, no ANN index | Correct tenant filtering is simple and exact; fine up to tens of thousands of passages per tenant. An HNSW index is a later optimisation |
| Model decides tool calls | Fixed rules propose tools | Works identically with no model, and a model cannot be talked into an action |
| shadcn/ui | Hand-written components in the same style | No generator step or extra dependencies |

## Security notes

- Permissions and tenant checks are enforced on the server for every API route and page; the
  interface only hides what the server would refuse anyway.
- The AI has no database, shell, file or web access and cannot contact anyone by itself. Its three
  tools each write one internal record through validated input, and each can be switched off or put
  behind approval. Messages leave the system only when a team member sends one, when a person
  approves a drafted follow-up (and then only by email, to a lead who agreed to be contacted), or
  as the AI employee's reply inside a conversation the customer started.
- Knowledge and customer messages are treated as untrusted: passages that look like instructions
  to the AI are flagged at indexing time and never used; in Ollama mode sources are fenced in the
  prompt. This reduces prompt-injection risk; it does not eliminate it.
- An action is reported as done only after the record is written and read back.
- Website import fetches only public addresses: private and local addresses are refused, the
  checked address is the one connected to, redirects are limited, robots.txt is honoured, and size
  and time are capped. Uploaded files are parsed for their text and not kept.
- Each organization's channel credentials are encrypted at rest and never shown again after saving.
  Incoming WhatsApp messages are accepted only with a valid signature.
- Platform administrators are granted only from the server's command line, need two-step sign-in in
  production, and see organizations' counts and billing — not their conversations, knowledge or
  customer records. What they do is logged, and each organization sees the entries about itself.
- **Before putting this on the internet**: serve it over HTTPS with `COOKIE_SECURE=true`; set a long
  random `APP_SECRET` and keep a copy of it; put it behind a reverse proxy that sets
  `X-Forwarded-For` itself (the rate limiter trusts that header); note that the rate limiter is in
  memory, per process, and resets on restart; change the database password; do not expose PostgreSQL
  or Redis ports; schedule backups and try a restore.
- **Website chat is a public, unauthenticated entry point.** Anyone who can load a listed website
  can send messages, and anyone can call the chat's address directly with the public key — the
  website list stops other sites *showing* the chat in a browser, it does not stop scripted
  requests. Protection against abuse is the rate limits above (in memory, per process, keyed on the
  address the reverse proxy reports), the 1,000-character message limit, the monthly plan limit, and
  public-only knowledge. There is no CAPTCHA or bot detection. A determined sender can use up an
  organization's monthly replies; put a rate-limiting proxy or WAF in front before real traffic.
- Visitor messages are untrusted text like any other customer message: shown as text only, never
  as markup, in the widget and in the dashboard. The chat frame runs under a strict policy
  (`default-src 'none'`, scripts only with a per-response nonce).
- A reset link, whether emailed or created by an owner or admin, lets its holder set the password.
  `SMTP_URL` contains the mail password; treat the environment file as a secret. Backup files hold
  everything; treat them the same way.
- Email addresses are confirmed by link, but sign-up does not wait for it: a person can register
  with an address they do not own and use the product until someone checks.
- Not for regulated or sensitive data (health, HR decisions, payments) without a separate privacy
  and compliance review. The AI employees are told never to make a final hiring or medical decision,
  and nothing in the product makes one.

## Costs

Development and local use cost nothing beyond your own computer: every component is open source.
**Running it for real customers is not free.** Expect to pay for:

| Item | Needed when | Rough nature of cost |
|---|---|---|
| A server (VPS) for the app, PostgreSQL and Redis | Any hosted use | Monthly; grows with customers |
| A GPU server, or enough CPU/RAM, for Ollama | Generative answers | Monthly; the largest likely cost. A small VPS will be slow or unusable for real-time chat |
| A commercial model API instead of Ollama | If you choose one (no adapter is built) | Per token |
| Domain, TLS (free via Let's Encrypt), backup storage, monitoring | Hosted use | Small monthly |
| Email provider (any SMTP service) | Reset links, confirmations and invitations for the installation; each organization's own mail server for email to its customers | Free tier at most providers, then per message |
| WhatsApp Business (Meta Cloud API) | An organization that connects WhatsApp — on its own Meta account | Meta charges per conversation or message, by country and category; paid by that organization |
| SMS (Twilio) | An organization that connects SMS — on its own Twilio account | Per message, plus the number's rent; paid by that organization |
| Voice calls | Not built | Per minute, plus provider fees |
| Payment processor | Charging by card or wallet (not built; plans are invoiced by hand) | Per transaction |
| A professional Urdu review | Before offering the Urdu interface to customers | One-off |

No paid account was created, no paid API was called, no real message was sent and nothing was
deployed while building this.

## Deployment (when you decide to)

Not deployed anywhere. It is meant to run at eClick.pk on its own — its own server process, database
and Redis, not shared with other sites (a shared database or cookie domain would undo the separation).
To host it: provide PostgreSQL 16 with pgvector and (optionally) Redis; set the environment variables
above with `APP_URL` equal to the public HTTPS address, `COOKIE_SECURE=true` and an `APP_SECRET`; run
`npm ci`, `npm run build`, `npm run db:migrate`, then `npm run start` (and `npm run worker` if
`QUEUE_MODE=bullmq`) under a process manager behind a TLS reverse proxy — or use the `Dockerfile` and
`docker-compose.yml`, after changing the database password and removing the published ports. Grant
yourself the operator role with `npm run admin -- grant you@example.com`. Point an uptime check at
`/api/v1/health`, schedule `npm run backup` and try a restore — knowledge, conversations and customer
contacts all live in the database. With several web processes, the in-memory rate limiter must be
replaced by a shared one.
