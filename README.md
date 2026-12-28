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

1. Create an organization and sign in; invite team members with roles; recover or change a password.
2. Pick one of 20 role templates (or a blank one) and edit its name, instructions and tone.
3. Add approved knowledge (pasted text or a `.txt` / `.md` / `.csv` file).
4. Choose which tools the employee may use and whether a person must approve each one.
5. Test it in a sandbox that writes nothing, then activate, pause, archive or roll back.
6. Chat with it inside the dashboard: answers quote your knowledge and name the source; if nothing
   matches, it says so and offers a person.
7. Put the same employee on your own website as a chat button: visitors talk to it without signing
   in, it answers only from knowledge marked Public, and a team member can take over in the same window.
8. See captured leads, appointment requests, the approvals queue, simple workflows, usage against
   plan limits, and an audit log.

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

All settings are in [.env.example](.env.example). None is a secret.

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

Email addresses are **not verified** at sign-up, and there is no second factor.

### Website chat

Each employee has a "Website chat" tab. It is off by default. Switch it on, list the websites that
may show it (https only; up to 10), and paste the one-line snippet into those sites:

```html
<script src="https://YOUR-APP/widget.js" data-key="wk_…" async></script>
```

Optional: `data-color="#0f766e"` and `data-position="left"`.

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
- Not built: file or image upload, visitor name/email form before the chat, opening hours, typing
  indicators, sound or browser notifications for the team, languages other than English in the
  interface.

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

Browser run of the whole journey against a running app, with screenshots:

```bash
BASE_URL=http://localhost:3000 npm run test:e2e
```

```bash
BASE_URL=http://localhost:3000 npm run test:e2e:widget
```

The second one covers website chat and passwords. It starts two small stand-in "customer websites"
on local ports 3201 and 3202. To check emailed links as well, start the app with
`SMTP_URL=smtp://127.0.0.1:3225` and a `MAIL_FROM`, and run the test with `SMTP_PORT=3225`: the test
then runs its own local mail catcher on that port. Nothing leaves the machine. Both runs sign in
several times, so leave a minute between them (sign-in is rate limited).

This needs Playwright and a Chromium build, which are **not** dependencies of this project
(`npm i -D playwright && npx playwright install chromium` — free and open source).

### Results from this build (27 Dec 2026)

| Check | Result |
|---|---|
| `tsc --noEmit` | clean |
| `next build` | succeeds |
| `vitest run` | 78 tests in 9 files, all pass (including the Redis worker test) |
| Browser journey (`tests/e2e/slice.mjs`, production build, offline mode) | 14 of 14 steps pass; no console errors or 5xx responses; 13 pages checked for sideways scrolling at phone width |
| Website chat and passwords (`tests/e2e/widget-account.mjs`, production build), without a mail server | 15 of 15 steps pass; no unexpected console errors or 5xx responses |
| The same, with a local mail catcher (`SMTP_URL` set) | 15 of 15 steps pass; the reset link arrives by email and works |

The browser run found two phone-layout faults (the Leads and Usage pages scrolled sideways) which
were fixed before the final run. Screenshots from the final run are in
[docs/screenshots/](docs/screenshots/).

What the automated tests cover: the full sign-up-to-usage journey; cross-tenant access to every
resource type; each role's permissions; invitations; same-origin checks; sign-in rate limiting;
approve-twice, reject and retry races; overlapping appointment requests; idempotency keys; contact
de-duplication; workflow run-once guarantees; sandbox isolation; handover; pause and rollback;
instruction-like passages in knowledge; monthly budget; streaming; password reset (single use,
expiry, two people using one link at once, unknown addresses, request limits, production without a
mail server, delivery through a local SMTP server); change password; who may create a reset link for
whom; website chat settings and roles; allowed-website rules; the frame's security headers; public
knowledge only; visitor tokens; lead approval, handover, team reply and restart from the website;
the chat going away on pause or at the monthly limit; website chat rate limits.

The second browser run uses two stand-in customer websites: one listed, one not. It checks that the
listed one shows the chat and the other shows nothing and cannot frame it, that the host page's
styles do not change the chat button, that text typed by a visitor is displayed as text, that a
lead waits for approval, that a team reply reaches the visitor, that the conversation survives a
reload, the phone layout, and the three password journeys.

Faults this run found, fixed before the final run: a wrong current password in Settings answered
with "not signed in" and sent the person to the sign-in page (it now reports the mistake in place);
the newest chat message could be hidden behind the "a team member will reply" line.

### What was not verified

- **Docker**: `Dockerfile` and the `app` profile of `docker-compose.yml` were written but never
  built or run (no Docker daemon was available). The `db` and `redis` services use stock images.
- **A real Ollama model**: run only with two small models on a CPU (results above). Not run on a
  GPU, with a larger model, under several conversations at once, or with real customer questions.
- **A real mail provider**: email was only sent to a mail catcher on the same machine. Delivery
  through an actual provider (authentication, TLS, spam filtering, sender-domain records) is untested.
- **Website chat on a real site**: tested on two local stand-in pages over plain http on
  `127.0.0.1`. Not tested on a real https website, behind a CDN, inside site builders (WordPress,
  Wix, Shopify), on a site with its own strict Content-Security-Policy (such a site must allow this
  app's address for scripts and frames), or in Safari/Firefox, whose third-party storage rules may
  make a conversation start afresh on each page load.
- **Accessibility**: built with labels, roles, focus states and keyboard-usable controls, but no
  screen-reader or automated accessibility audit was run.
- **Browsers**: only Chromium, at one desktop and one phone size.
- **Load, backup/restore and security testing**: none performed. No external security review.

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

```
src/app          pages (marketing, auth, dashboard) and the API mount
src/components   interface components
src/server       domain modules: agents, knowledge, engine, tools, tasks, crm, appointments,
                 workflows, usage, orgs, auth, api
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
- The AI has no database, shell, file, web or outbound access. Its three tools each write one
  internal record through validated input, and each can be switched off or put behind approval.
- Knowledge and customer messages are treated as untrusted: passages that look like instructions
  to the AI are flagged at indexing time and never used; in Ollama mode sources are fenced in the
  prompt. This reduces prompt-injection risk; it does not eliminate it.
- An action is reported as done only after the record is written and read back.
- **Before putting this on the internet**: serve it over HTTPS with `COOKIE_SECURE=true`; put it
  behind a reverse proxy that sets `X-Forwarded-For` itself (the rate limiter trusts that header);
  note that the rate limiter is in memory, per process, and resets on restart; add email
  verification (it does not exist — anyone can register with an address they do not own); change
  the database password; do not expose PostgreSQL or Redis ports.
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
  `SMTP_URL` contains the mail password; treat the environment file as a secret.
- No provider secrets are stored today because no provider needs one. Adding a paid provider
  requires encrypted secret storage first.
- Not for regulated or sensitive data (health, HR decisions, payments) without a separate privacy
  and compliance review. Nothing here makes employment or healthcare decisions.

## Costs

Development and local use cost nothing beyond your own computer: every component is open source.
**Running it for real customers is not free.** Expect to pay for:

| Item | Needed when | Rough nature of cost |
|---|---|---|
| A server (VPS) for the app, PostgreSQL and Redis | Any hosted use | Monthly; grows with customers |
| A GPU server, or enough CPU/RAM, for Ollama | Generative answers | Monthly; the largest likely cost. A small VPS will be slow or unusable for real-time chat |
| A commercial model API instead of Ollama | If you choose one (no adapter is built) | Per token |
| Domain, TLS (free via Let's Encrypt), backups, monitoring | Hosted use | Small monthly |
| Email provider (any SMTP service) | Only if you want reset links and invitations emailed — optional, off by default. Follow-up emails to customers are not built | Free tier at most providers, then per message |
| WhatsApp Business, telephony/voice | Those channels (not built) | Per conversation / per minute, plus provider fees |
| Payment processor | Charging customers (not built) | Per transaction |

No paid account was created, no paid API was called and nothing was deployed while building this.

## Deployment (when you decide to)

Not deployed anywhere. It is meant to run at eClick.pk on its own — its own server process, database
and Redis, not shared with other sites (a shared database or cookie domain would undo the separation).
To host it: provide PostgreSQL 16 with pgvector and (optionally) Redis; set the
environment variables above with `APP_URL` equal to the public HTTPS address; run `npm ci`,
`npm run build`, `npm run db:migrate`, then `npm run start` (and `npm run worker` if
`QUEUE_MODE=bullmq`) under a process manager behind a TLS reverse proxy. Back up the database with
`pg_dump` on a schedule and test a restore — knowledge, conversations and customer contacts all live
there. With several web processes, the in-memory rate limiter must be replaced by a shared one.
