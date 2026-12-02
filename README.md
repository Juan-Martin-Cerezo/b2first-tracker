<p align="left">
  <img src="assets/logo-192.png" alt="B2 First Tracker logo" width="72" height="72">
</p>

# B2 First Tracker

**An AI examiner for the Cambridge B2 First.** A 4-band AI Writing corrector, a timed 4-part Speaking exam with a British AI examiner and an AI partner inside an optional 3D exam room, and a daily plan derived from what you actually logged.

[![Live app](https://img.shields.io/badge/live-firsttracker.app-2563eb)](https://firsttracker.app)
[![Python 3.11+ stdlib](https://img.shields.io/badge/python-3.11%2B%20stdlib-3f3f46)](server.py)
[![Vanilla JS, no build](https://img.shields.io/badge/vanilla%20JS-no%20build-3f3f46)](index.html)
[![Tests](https://img.shields.io/badge/tests-142%20suites-16a34a)](tests/run_all.sh)
[![AI](https://img.shields.io/badge/AI-DeepSeek%20%2B%20Gemini-0f766e)](#the-ai-is-the-product)
[![License: MIT](https://img.shields.io/badge/license-MIT-3f3f46)](LICENSE)

**Live service:** https://firsttracker.app  
**Hackathon:** built for **Build Your First AI App 2026** — AI is the product, not a bolt-on.  
**Privacy in one line:** accounts and progress live in private per-account JSON files; speaking audio and speaking transcripts are never written to disk; the only analytics is cookie-free aggregate Cloudflare Web Analytics.

---

## Why it exists

Self-study candidates can mark Reading, Use of English and Listening with an answer key. Writing and Speaking have no key. And with 17 parts across four papers, most learners repeat what feels comfortable until exam week.

B2 First Tracker puts AI exactly where answer keys stop working:

- **Writing** gets rubric-grounded band scores with evidence quoted from the candidate's own text.
- **Speaking** becomes a real timed oral exam with an examiner voice, a candidate partner, Part 2 photographs, Part 3 task cards and an audio-only exam room.
- **The weekly plan** is deterministic, but it is seeded by an AI-independent diagnostic and by every session the learner logs, so weak parts come back before exam day.

---

## The AI is the product

### 1. AI Writing corrector — four Cambridge bands, quoted evidence

Essays, Articles, Reports, Reviews and Emails are scored 0–5 on **Content**, **Communicative Achievement**, **Organisation** and **Language** against the published B2 First scales.

Every result returns:

- a band and a written rationale per criterion;
- **quotes from the candidate's draft**, not generic advice;
- concrete weaknesses, including content-point coverage when the task is supplied;
- three targeted rewrites of the candidate's own sentences;
- a strict JSON contract capped at 8 KB, validated server-side before it reaches the browser.

The server is a strict proxy: it enforces input size, schema, injection and prompt-leak guards, and it never exposes the provider key to the client.

### 2. AI Speaking examiner — voice in, voice out, no scripts on screen

A full 14-minute mock (Parts 1–4) or any single part, with four complete Cambridge sample papers plus **Use my own task**.

- **Examiner:** a formal British examiner (Mr Thompson) with a mandatory introduction, distinct TTS voice and exam-appropriate turn-taking.
- **Partner:** an AI candidate who answers first, reacts to what the candidate said and keeps Parts 3–4 moving.
- **Candidate:** push-to-talk audio, transcribed in memory for that single turn and discarded immediately.
- **Semantic validation:** silence, non-English or off-topic answers get a formal British re-prompt instead of being accepted blindly.
- **Report:** estimated bands for **Grammar & Vocabulary**, **Discourse Management** and **Interactive Communication**. Pronunciation is not guessed or shown. Nothing is saved until the learner presses **Save report**, and then only compact band summaries and flags are stored — never audio or transcripts.

### 3. Optional 3D exam room

The Speaking exam has two views over the same engine:

- **Classic view:** a clean two-column exam desk with photographs, task cards, countdown and the push-to-talk control.
- **3D room:** a first-person Cambridge-style table with an examiner, a partner, the candidate's own hands, Part 2 photographs on the desk and a Part 3 task card — rendered with a vendored Three.js build. It is optional, loads only when requested, and the classic view remains fully usable.

The 3D room is presentation, not a second scoring system: the same AI examiner, the same timings and the same privacy contract drive both views.

### 4. Adaptive plan — deterministic where it should be

The plan is deliberately **not** an LLM output. A 12-question diagnostic ranks weak Reading & Use of English parts, then two rotations (*By part* and *Full paper each session*) build today's session from logged units, official timings and the exam date. AI is reserved for the two skills where judgement is actually needed: Writing and Speaking.

### Providers, models and cost

| Provider | Task | Model | Approx. cost | Fallback |
| --- | --- | --- | --- | --- |
| **Google Gemini API** *(Speaking voice)* | Push-to-talk STT + formal British examiner/partner TTS (`/api/speaking/v3/sessions/...`) | `gemini-2.5-flash` + `gemini-2.5-flash-preview-tts` | ~$0.047 per 14-min mock | Returns `503 speech_not_configured`; never simulates voices |
| **DeepSeek** *(default)* or **Gemini** | Writing 4-band grading and Speaking partner reactions | `deepseek-chat` (strict JSON) or `gemini-2.0-flash` | ~$0.0011–$0.0022 per writing; ~$0.0003 per partner line | Bring-your-own key (BYO); scripted partner lines from the test bank |

- **Server-side keys only:** shared keys live in a `chmod 600` environment file outside the repository.
- **BYO key:** a user can paste their own provider key in **Settings → AI provider**. It stays in browser `localStorage`, is forwarded only on that user's requests, is never stored server-side, and bypasses shared quotas.
- **Honest failure:** with no speech key the server returns `503 speech_not_configured` instead of faking a voice.

---

## Demo

Watch the 54-second launch film recorded directly from the live app (**1080p30 H.264**, 24 cuts, English voiceover + real AI Writing, Speaking & 3D exam room interactions):

- **Video (v2, primary):** [`docs/demo/firsttracker-demo.mp4`](docs/demo/firsttracker-demo.mp4)
- **Fallback (v1, 89s):** [`docs/demo/firsttracker-demo-v1.mp4`](docs/demo/firsttracker-demo-v1.mp4)
- **Shot list, AI credits & reproducible build:** [`docs/DEMO.md`](docs/DEMO.md) · [`docs/demo/build_demo.sh`](docs/demo/build_demo.sh)

---

## Screenshots

<a href="https://firsttracker.app"><img src="docs/screenshots/landing-hero.webp" alt="B2 First Tracker landing page: AI writing corrector, AI speaking examiner and adaptive plan"></a>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/speaking-3d.webp" alt="3D Speaking exam room: British AI examiner, AI partner, Part 2 photographs on the table and push-to-talk control"></td>
    <td width="50%"><img src="docs/screenshots/writing.webp" alt="AI Writing corrector: Cambridge B2 First band scores, quoted evidence and three rewrites"></td>
  </tr>
  <tr>
    <td align="center"><sub><b>AI Speaking · 3D room:</b> examiner, partner, photos and push-to-talk</sub></td>
    <td align="center"><sub><b>AI Writing corrector:</b> four Cambridge bands, 17/20, quoted evidence</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/today.webp" alt="Today: scheduled Reading session with official timing, streak and exam countdown"></td>
    <td width="50%"><img src="docs/screenshots/progress.webp" alt="Progress: evolution over time chart across Reading, Writing, Listening and Speaking"></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Today:</b> the next session, the timer and the plan</sub></td>
    <td align="center"><sub><b>Progress:</b> skill trends, weakest parts and weekly consistency</sub></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="docs/screenshots/practice-library.webp" alt="Practice Library: searched and filtered official B2 First sources with part, time and progress"></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><sub><b>Library:</b> searched and filtered practice sources, free ones first</sub></td>
  </tr>
</table>

---

## The Speaking exam

The Speaking engine runs one part at a time or the full 14 minutes of Parts 1–4, using **B2 First Sample Paper 1 & 2** and **B2 First for Schools Sample Paper 1 & 2**, plus **Use my own task**.

| Phase / Part | Time | What happens |
| --- | --- | --- |
| **Introduction** | Mandatory (untimed) | The examiner greets the candidate, asks name and where they live, and introduces the AI partner before the requested part. |
| **Part 1** | 2 min | Personal interview questions alternating between candidate and partner. |
| **Part 2** | 4 min | Two photographs appear on the table; the candidate compares them for 1 minute, the partner answers a 30-second follow-up, then roles swap. |
| **Part 3** | 4 min | Task card appears for 15 seconds of preparation, then a 2-minute discussion and a 1-minute decision phase with the partner. |
| **Part 4** | 4 min | Discussion questions extending the Part 3 topic, alternating with the partner. |

**Audio-only exam room.** Like the real exam, the screen shows only what sits on the table: Part 2 photographs, the Part 3 task card, the official countdown, the active speaker indicator (Examiner · Partner · You) and the **Hold to speak** button. No question scripts, chat bubbles or transcripts are shown.

**Own tasks.** Under **Use my own task**, a learner can create single-part or full tasks with a standard form (title, part, prompts, optional photographs or a Part 3 card image). Uploaded images stay private to the account until the task or account is deleted. Sample-paper imagery credits are in [`assets/speaking/exams/CREDITS.md`](assets/speaking/exams/CREDITS.md) and [`assets/speaking/CREDITS.json`](assets/speaking/CREDITS.json).

---

## What it does not do

This is a practice tool, not an exam board. Writing and Speaking bands are estimates against published Cambridge scales: useful for finding the next thing to fix, but not an official result, a certificate or a promise of the grade a real examiner will give. The app is independent and not affiliated with or endorsed by Cambridge.

- **No pronunciation scoring.** Speaking reports assess Grammar & Vocabulary, Discourse Management and Interactive Communication only; pronunciation is not measured or guessed.
- **No simulated voice fallback.** Speaking voice requires server speech configuration (`B2_SPK_GOOGLE_KEY`). Without it the server returns a clear `503 speech_not_configured`.
- **No anonymous mode.** Every session belongs to an account (username + 12-character password, Google sign-in or passkey).
- **No payments in the beta.** There is no checkout, subscription or stored card, so there is no payment flow to make idempotent. Limits are fair-use quotas, not paid tiers.

---

## How the plan works

Two rotations, both driven by the exam date and by the units already in the log:

- **By part:** Reading & Use of English with Listening, then Writing with Speaking. A session holds 1–4 units, where a unit is one exam part or one writing task.
- **Full paper each session:** Reading & Use of English → Listening → Writing → Speaking, one complete paper at a time.

| Paper | Units | Total |
| --- | --- | --- |
| Reading & Use of English | part 1: 8, part 2: 8, part 3: 8, part 4: 10, part 5: 13, part 6: 13, part 7: 15 | 75 |
| Listening | part 1: 10, part 2: 10, part 3: 10, part 4: 10 | 40 |
| Writing | 40 per task (Essay, Article, Report, Review, Email) | 80 |
| Speaking | part 1: 2, part 2: 4, part 3: 4, part 4: 4 | 14 |

The cycles are fixed and repeat in order:

- Reading & Use of English: parts 1–7.
- Writing: Essay, Article, Report, Review, Email.
- Listening: parts 1–4.
- Speaking: parts 1–4.

The queue position comes from the units already in the log, so a session never restarts at Part 1 after the first week. Gate thresholds and rotation settings are editable in **Plan**, and the weekly plan is pure frontend logic — no AI call, no network round-trip. Session length is clamped to the same 1–4 range in every view.

---

## Architecture

Zero third-party Python dependencies (`http.server.ThreadingHTTPServer`), zero frontend build step, zero external database.

```text
browser (index.html · push-to-talk MediaRecorder + Web Audio + optional Three.js room)
  │
  └── HTTPS ──► server.py (Python 3.11+ stdlib)
                  ├── static HTML/assets (landing.html, index.html, material/, assets/speaking/…)
                  ├── auth & security (PBKDF2-600k, OAuth, WebAuthn, TOTP MFA, CSP, same-origin CORS)
                  ├── store.py ──► per-account atomic JSON + 20-version backups
                  ├── plans.py ──► per-account UTC daily usage meter
                  ├── speaking_v3/ ──► exam state machine, British tone rules, 4 sample exams, own-task images
                  └── AI proxies ──► DeepSeek / Gemini (writing, speaking STT/TTS, partner lines)
```

### Main files

| File | Role |
| --- | --- |
| [`server.py`](server.py) | Standard-library `ThreadingHTTPServer`: routing, auth, CSP/security headers, rate limits, AI and Speaking v3 APIs. |
| [`speaking_v3/`](speaking_v3/) | Speaking engine (`engine.py`), British examiner tone rules (`tone.py`), catalog and multipart own tasks (`catalog.py`, `multipart.py`), semantic validation (`validation.py`), Gemini STT/TTS client (`voice.py`). |
| [`assets/speaking3d/room.js`](assets/speaking3d/room.js) | Optional Three.js exam room: environment, avatars, gaze, mouth-sync, Part 2 photos and Part 3 card. Vendored Three.js, no CDN. |
| [`store.py`](store.py) | Storage seam for atomic JSON reads/writes, per-account progress, backups and speaking ledgers. |
| [`plans.py`](plans.py) | Service-level daily caps (`service`, `byo`, `owner`) and UTC day/week/month usage meter (`data/usage.json`). |
| [`prompts.py`](prompts.py) | Official Cambridge B2 First Writing rubric and strict-JSON grading prompts. |
| [`oauth_google.py`](oauth_google.py) | Stdlib Google OAuth 2.0 + PKCE and RS256 JWKS `id_token` verification. |
| [`webauthn.py`](webauthn.py) | Stdlib CBOR/COSE WebAuthn passkey registration and assertion verification. |
| [`mfa.py`](mfa.py) | RFC 6238 TOTP two-factor authentication and hashed one-time recovery codes. |
| [`legal.py`](legal.py) | Sanitized stdlib Markdown renderer serving `/privacy`, `/terms` and `/security` from `docs/`. |
| [`wordlist.py`](wordlist.py) | Embedded 1,000-entry sourced password blocklist plus deterministic derivatives (22,492 candidates). |
| [`index.html`](index.html) | Complete single-file tracker UI (EN/ES i18n, light/dark oklch themes, SVG charts, exam timers, Speaking v3 room). |
| [`landing.html`](landing.html) | Public landing page served at `/`. |
| [`material/`](material/speaking/tests/) | Static exam banks (`speaking/tests/01..04.json`, `diagnostico.json`, `writing-samples.json`). |

---

## Quick start

### Try the hosted app

1. Open https://firsttracker.app and click **Start free**.
2. Choose a username and a password of at least 12 characters (no email required), or sign in with Google.
3. Set the exam date in onboarding (the 12-question diagnostic can be skipped and run later).
4. Submit a 140–190 word essay in **Writing**, or open **Speaking Exam** from **Today**.

### Run locally from source

Requires Python 3.11+ (stdlib only — no `pip install`, no Node.js):

```bash
git clone https://github.com/Juan-Martin-Cerezo/b2first-tracker.git
cd b2first-tracker
python3 server.py
```

The server listens on `http://127.0.0.1:8088` (`/` is the landing page, `/app` is the tracker) and stores accounts and progress under `./data/`.

- **Create a local account:** open `http://127.0.0.1:8088/app`, click **Create an account**, pick a username and a 12+ character password. There is no anonymous or demo mode in `server.py`.
- **Enable AI locally:** export a text provider key and/or a Google Gemini key before starting `server.py` (see [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md)), or paste your own key in **Settings → AI provider**.
- **Docker:** `docker build -t b2first . && docker run -p 8088:8088 -v b2data:/app/data b2first`

---

## Configuration

All runtime settings are environment variables and are never committed. Full reference: [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md).

| Setting | Default | Effect |
| --- | --- | --- |
| Text AI provider | `deepseek` | Selects `deepseek` or `gemini` for Writing grading, Speaking partner lines and Speaking reports. |
| Text AI model | `deepseek-chat` (`gemini-2.0-flash` for Gemini) | Model ID forwarded to the text provider. |
| Text AI API key | *(unset)* | Shared server-side key. When unset, server grading returns `503 ai_not_configured` unless a BYO key is supplied. |
| Speaking Google key | *(unset)* | Enables Speaking v3 push-to-talk transcription (`gemini-2.5-flash`) and British examiner/partner TTS (`gemini-2.5-flash-preview-tts`). |
| Instance daily AI / voice caps | `1200` text calls / `600` voice min | Instance-wide ceilings across non-owner accounts. |
| Global monthly voice guard | `900` min / month | Hard monthly ceiling tracked in `data/spk_spend.json`; enforced on every account. |
| Owner account IDs | `owner` | Comma-separated user IDs exempt from daily writing/speaking caps (monthly guard and per-minute limits still apply). |
| Bind address & port | `127.0.0.1` · `8088` | Loopback by default for reverse-proxy deployments; override with `PORT` and the bind host setting. |
| Data directory | `./data` | Accounts, hashed tokens, progress, backups, usage meter and audit log (`DATA_DIR`). |
| Registration policy | `open` | Set to `closed` to disable new public signups. |

---

## Limits & cost

| Tier | Writing evaluations | Speaking mocks / minutes | Global monthly voice guard |
| --- | --- | --- | --- |
| **Standard account (`service`)** | **5 / UTC day** (`plans.py`) | **3 mocks · 45 min / UTC day** (`plans.py`) | Enforced (`900` min/month default) |
| **Bring-your-own key (`byo`)** | Unmetered by server | Unmetered by server | Billed to the user's own key |
| **Owner account (`owner`)** | Uncapped per day | Uncapped per day | **Enforced** (applies to everyone) |
| **Hosted instance ceiling** | Configurable (20 text calls/day on the hosted instance) | Configurable (25 voice min/day on the hosted instance) | Enforced across all accounts |

Measured against published provider pricing (documented in `plans.py`):

| Action | Provider / model | Estimated cost |
| --- | --- | --- |
| Writing evaluation (140–190 words + rubric prompt) | DeepSeek (`deepseek-chat`) | ~$0.0011 (off-peak) – $0.0022 (peak) |
| Speaking partner reaction (1 line) | DeepSeek (`deepseek-chat`) | ~$0.0003 |
| Full 14-minute Speaking mock (STT + TTS) | Google (`gemini-2.5-flash` + TTS) | ~$0.047 |

---

## Production & security posture

The checklist below is implemented and covered by tests; it is written down so operators can verify it instead of trusting a landing page.

| Control | Implementation |
| --- | --- |
| **Input validation** | Every API validates types, sizes and schemas server-side; progress writes are capped at 2 MB; Writing results must satisfy the strict JSON contract before reaching the browser. |
| **Password hashing** | PBKDF2-HMAC-SHA256, 600,000 iterations, per-account salt; legacy SHA-256/200k hashes are re-hashed transparently on the next login. 12+ characters, 1,000-entry blocklist plus derivatives. |
| **Secrets out of the repo** | Provider and OAuth keys live in a `chmod 600` environment file outside the working tree. BYO keys never touch the server. |
| **Auth on the server** | Every protected route verifies `Authorization: Bearer` against `sha256(token)`; account objects are scoped to the token, and cross-account reads return `403`. |
| **Login and reset rate limits** | Register 5/h/IP, login 10/10min/IP + 20/h/username, exponential backoff after failures, 15-minute lockout after 5 failures. Password reset is a local operator tool (`tools/reset_password.py`), not an unauthenticated HTTP endpoint. |
| **Timeouts on external calls** | All provider calls use explicit timeouts; Speaking has a bounded queue, per-turn deadline and `503`/`429` with `Retry-After` instead of hanging. |
| **Retries only on transient errors** | Provider retries are bounded and skip non-transient/key errors; JSON-repair retries are capped. |
| **Transactions for multi-write paths** | No database. Per-account locks plus atomic rename serialize progress, backup and ledger writes; concurrent writers either serialize or get `429`. |
| **Indexes / N+1** | Not applicable: there is no SQL database or ORM. Filtering happens in memory over one account's JSON document, and the provider proxy is one call per request. |
| **Versioned migrations** | Progress documents carry `schema_version`; older documents are upgraded on read and the original is copied to `backups/pre-migration-<ts>.json` first. Columns are never dropped in-place. |
| **Logs without secrets** | Every response carries `X-Request-Id`; auth and security events go to a hash-chained audit log that never records tokens or passwords. |
| **Health check** | `GET /api/health` reports the service and data directory state, AI speech configuration and Speaking queue counters. |
| **Backups with tested restore** | Per-save rotation (20 per user) plus a daily verified tarball (14 kept); every backup run performs a test restore and parses every JSON file. |
| **CORS closed** | Same-origin enforcement on mutating API requests; preflights are answered without permissive CORS headers. |
| **429 instead of 500 under load** | Rate and quota limits return `429` (or `503` for a bounded busy queue) with `Retry-After`; the server fails fast instead of melting into 500s. |
| **No horizontal data access** | A user can only read and write their own account and progress; owner checks are explicit and tested. |
| **Payments** | Not applicable in the free beta: no checkout, no stored card, no payment idempotency surface. |

Detailed threat model and residual risks: [`SECURITY.md`](SECURITY.md). ASVS 4.0.3 mapping: [`docs/SECURITY-CHECKLIST.md`](docs/SECURITY-CHECKLIST.md). Data map: [`docs/DATA-MAP.md`](docs/DATA-MAP.md).

---

## Testing

The repository ships **142 standalone test suites** under `tests/test_*.py` (no pytest required). Every suite boots an isolated server with a throwaway `DATA_DIR`, a free port and offline provider stubs, so real user data is never touched and no network calls are made.

```bash
cd tests
uv run --no-project --with playwright --with httpx python test_final.py
uv run --no-project --with playwright --with httpx python test_readme_plan.py
uv run --no-project --with playwright --with httpx python test_landing_honest.py

# Run every suite with one exit code (logs saved to tests/out/run_all/)
./run_all.sh
./run_all.sh speaking    # only suites matching a substring
```

| Group | Representative suites | What they verify |
| --- | --- | --- |
| **UI, layout & i18n** | `test_final.py`, `test_layout.py`, `test_mobile.py`, `test_i18n.py`, `test_landing_honest.py` | Every view renders with zero JS/CSP errors, light/dark contrast ≥ 4.5:1, EN/ES parity, 360/390/768/1440 px layout. |
| **Plan, diagnostic & progress** | `test_plan.py`, `test_diag.py`, `test_streak.py`, `test_progression.py`, `test_graf.py`, `test_progress_view.py` | Deterministic rotation, 12-item diagnostic, streak shields, stage gates, three SVG charts. |
| **Writing AI & guards** | `test_ai.py`, `test_ai_guard.py`, `test_writing_progress.py` | Strict JSON schema validation, injection/leak guards, live progress bar and elapsed timer, rate limits. |
| **Speaking v3 & 3D room** | `test_speaking_v3_catalog.py`, `test_speaking_v3_intro.py`, `test_speaking_v3_parts.py`, `test_speaking_v3_validation.py`, `test_speaking_v3_tone.py`, `test_speaking_v3_own_task.py`, `test_speaking_v3_privacy.py`, `test_speaking_3d_room.py` | Four sample exams, mandatory British intro, push-to-talk order, Part 2 photos, Part 3 prep, multipart own tasks, 3D mount/teardown, gaze and mouth-sync, zero transcripts/audio stored. |
| **Materials & sources** | `test_practice_real.py`, `test_exercise_library.py`, `test_listening_own_material.py` | Real exam resources, paired keys, searched and filtered Library, private Listening uploads. |
| **Auth & accounts** | `test_register.py`, `test_multiuser.py`, `test_auth_methods.py`, `test_mfa.py`, `test_owner_unlimited.py` | Account isolation, Google OAuth, WebAuthn passkeys, TOTP MFA, owner limits, export and deletion. |
| **Security, legal & load** | `test_security2.py`, `test_security3.py`, `test_server_hardening.py`, `test_legal.py`, `test_readme_plan.py`, `test_capacity.py` | Lockout/backoff, hash-chained audit log, CSP, raw HTTP limits, `/privacy` `/terms` `/security`, measured p95 throughput. |

Screenshots used in this README are reproducible with `tests/make_screenshots.py` against an isolated demo account.

---

## Privacy & security

Progress lives in private per-account JSON files on the server (PBKDF2-HMAC-SHA256 @ 600,000 iterations, SHA-256 hashed tokens, hash-chained audit log, zero speaking audio or speaking transcripts written to disk, and only cookie-free aggregate Cloudflare Web Analytics — no ads or profiling).

- [Privacy Policy](docs/PRIVACY.md) (`/privacy`)
- [Terms of Use](docs/TERMS.md) (`/terms`)
- [Security Policy](docs/SECURITY.md) (`/security`) and [Security Model](SECURITY.md)
- [Data Map](docs/DATA-MAP.md) and [ASVS 4.0.3 Checklist](docs/SECURITY-CHECKLIST.md)
- [Hackathon Submission Notes](docs/HACKATHON.md)
- [Documentation Index](docs/README.md)

---

## Credits & attribution

- **Runtime & web platform:** Python 3.11+ standard library (`http.server`, `hashlib`, `hmac`, `secrets`, `urllib.request`, `json`), vanilla HTML/CSS/JavaScript, `MediaRecorder`, Web Audio API and a vendored Three.js build. Zero third-party Python or JS runtime dependencies.
- **AI APIs & pretrained models:** [DeepSeek API](https://platform.deepseek.com/) (`deepseek-chat`) for Writing grading and Speaking partner replies; [Google Gemini API](https://ai.google.dev/) (`gemini-2.5-flash` and `gemini-2.5-flash-preview-tts`) for push-to-talk Speaking STT and examiner/partner TTS.
- **Photography & exam visual credits:** sample-paper visuals are credited for personal educational practice in [`assets/speaking/exams/CREDITS.md`](assets/speaking/exams/CREDITS.md), Wikimedia Commons photography credits in [`assets/speaking/CREDITS.json`](assets/speaking/CREDITS.json), and 3D environment textures in [`assets/speaking3d/env/CREDITS.md`](assets/speaking3d/env/CREDITS.md).
- **Testing & tooling (dev-only):** [Playwright](https://playwright.dev/python/) (Apache-2.0) and [HTTPX](https://www.python-httpx.org/) (BSD-3-Clause), invoked via `uv` for automated verification only.
- **Exam framework disclaimer:** Cambridge and B2 First are trademarks of Cambridge University Press & Assessment. Assessment criteria follow the publicly published B2 First handbook scales; this project is an independent study tool and is not affiliated with or endorsed by Cambridge.
- **AI coding assistants:** parts of the codebase, refactoring, automated test suites and documentation were drafted and reviewed with AI coding assistants under the author's direction and verification.

---

## Roadmap

- **Rubric calibration against real marked scripts:** benchmark Writing and Speaking band estimates against published Cambridge examiner commentaries (`tools/calibrate.py`).
- **Full ASVS top-3,000 password blocklist:** expand `wordlist.py` from the current 1,000 sourced entries plus derivatives.
- **Teacher / classroom view:** optional read-only progress summary for academies or tutors.
- **Offline practice packs:** service-worker caching for static practice papers and answer keys.

---

## License

[MIT](LICENSE) © 2026 Juan Martín Cerezo
