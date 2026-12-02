<p align="left">
  <img src="assets/logo-192.png" alt="B2 First Tracker logo" width="72" height="72">
</p>

# B2 First Tracker

**An AI study assistant for the Cambridge B2 First.** It grades your Writing against the four official bands, runs a timed Speaking exam with a British AI examiner and an AI partner in an optional 3D room, and builds a daily plan from what you actually practised.

[![Live app](https://img.shields.io/badge/live-firsttracker.app-2563eb)](https://firsttracker.app)
[![AI study assistant](https://img.shields.io/badge/AI-Writing%20%2B%20Speaking-0f766e)](#what-the-ai-does)
[![Free beta](https://img.shields.io/badge/free-during%20beta-16a34a)](https://firsttracker.app)
[![License: MIT](https://img.shields.io/badge/license-MIT-3f3f46)](LICENSE)

**Live app:** https://firsttracker.app  
**Demo video:** [`docs/demo/firsttracker-demo.mp4`](docs/demo/firsttracker-demo.mp4)  
**Source:** https://github.com/Juan-Martin-Cerezo/b2first-tracker  
**Built for:** Build Your First AI App 2026

---

## The problem

Self-study candidates can mark Reading, Use of English and Listening with an answer key. Writing and Speaking have no key. Private tutoring and mock exams are expensive, and generic practice apps do not explain what to fix in your own sentences or in a real spoken exam.

With 17 parts across four papers, most learners also repeat what feels comfortable until exam week.

**B2 First Tracker helps self-study Cambridge B2 First candidates practise the two skills an answer key cannot mark, and spend their study time on their weakest parts.**

## What the AI does

### 1. AI Writing corrector

Paste an Essay, Article, Report, Review or Email and get:

- a score from 0–5 on **Content**, **Communicative Achievement**, **Organisation** and **Language**;
- **evidence quoted from your own draft**, not generic advice;
- two concrete weaknesses, with content-point coverage when you paste the task;
- three targeted rewrites of your own sentences.

The AI is prompted with the published Cambridge B2 First assessment criteria. Results are validated before they reach the browser.

### 2. AI Speaking examiner

A full 14-minute mock (Parts 1–4) or any single part, using four complete Cambridge sample papers plus **Use my own task**.

- **Examiner:** a formal British examiner with a mandatory introduction and exam-appropriate turn-taking.
- **Partner:** an AI candidate who answers first, reacts to what you said and keeps Parts 3–4 moving.
- **You:** push-to-talk audio, transcribed in memory for that single turn and discarded immediately.
- **Report:** estimated bands for **Grammar & Vocabulary**, **Discourse Management** and **Interactive Communication**. Pronunciation is not scored or guessed.

The Speaking exam has a Classic view and an optional **3D exam room** with an examiner, a partner, Part 2 photographs on the table and a Part 3 task card. Both views use the same questions, timings and privacy rules.

### 3. Adaptive daily plan

A 12-question diagnostic ranks weak Reading & Use of English parts. Two rotations (*By part* and *Full paper each session*) then build today's session from the units you have already logged, official Cambridge timings and your exam date.

The plan is deterministic on purpose: AI is used where judgement is needed (Writing and Speaking), not to invent a schedule.

### Which AI is used

- **Writing:** DeepSeek (`deepseek-chat`) by default, or Google Gemini (`gemini-2.0-flash`).
- **Speaking:** Google Gemini Speech for push-to-talk transcription and British examiner/partner voices.

API keys stay on the server and are never sent to the browser. A user can also connect their own provider key in Settings. With no speech key, Speaking returns a clear "not configured" message instead of faking a voice.

---

## Demo

A 54-second demo recorded from the live app:

- **Video:** [`docs/demo/firsttracker-demo.mp4`](docs/demo/firsttracker-demo.mp4)
- **Shot list and credits:** [`docs/DEMO.md`](docs/DEMO.md)

## Screenshots

<a href="https://firsttracker.app"><img src="docs/screenshots/landing-hero.webp" alt="B2 First Tracker landing page: AI writing corrector, AI speaking examiner and adaptive plan"></a>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/speaking-3d.webp" alt="3D Speaking exam room with a British AI examiner, an AI partner, Part 2 photographs and push-to-talk"></td>
    <td width="50%"><img src="docs/screenshots/writing.webp" alt="AI Writing corrector with Cambridge B2 First band scores, quoted evidence and three rewrites"></td>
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
    <td colspan="2" align="center"><img src="docs/screenshots/practice-library.webp" alt="Practice Library with searched and filtered B2 First practice materials"></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><sub><b>Library:</b> practice materials and verified online sources, free ones first</sub></td>
  </tr>
</table>

---

## Features

- **AI Writing feedback** for Essays, Articles, Reports, Reviews and Emails.
- **AI Speaking exam** with four Cambridge sample papers, own tasks, push-to-talk, an AI partner and a 3-band report.
- **Optional 3D exam room** plus a clean Classic view.
- **Adaptive daily plan** with official timings and a 1–4 unit session.
- **Practice Library** with 65 practice contents and 30 verified online sources, free ones first.
- **Progress** with skill trends, weakest parts, weekly consistency and exam countdown.
- **Accounts** with username/password, Google sign-in or a passkey. No email required.

## How to try it

1. Open https://firsttracker.app and click **Start free**.
2. Choose a username and a password of at least 12 characters, or sign in with Google.
3. Set your exam date in onboarding. You can skip the 12-question diagnostic and run it later.
4. Open **Writing**, paste a 140–190 word essay and click **Correct**. Then open **Speaking** from **Today**.

No card and no email are required during the free beta.

## Run locally

Requires Python 3.11+.

```bash
git clone https://github.com/Juan-Martin-Cerezo/b2first-tracker.git
cd b2first-tracker
python3 server.py
```

Open `http://127.0.0.1:8088` (`/` is the landing page, `/app` is the tracker) and create a local account.

To enable AI locally, add a text provider key and/or a Google Gemini key before starting the server (see [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md)), or paste your own key in **Settings → AI provider**.

Docker:

```bash
docker build -t b2first .
docker run -p 8088:8088 -v b2data:/app/data b2first
```

## Technologies

- **Backend:** Python 3.11+.
- **Frontend:** HTML, CSS and JavaScript, with an optional Three.js 3D exam room.
- **Storage:** private per-account JSON files with versioned backups.
- **AI:** DeepSeek for Writing and partner lines; Google Gemini Speech for Speaking transcription and voices.
- **Hosting:** the live beta runs on a small self-managed server.

## What I built and what I learned

I designed and built the product end to end: the study plan, the Writing rubric prompts, the Speaking exam flow, the 3D room, the progress views, the landing page and the deployment. I used AI coding assistants (Claude and Gemini) for implementation drafts, refactoring and documentation, and reviewed and verified everything myself.

What I learned:

- **Rubric grounding matters more than model size.** Quoting the candidate's own sentences and forcing the four Cambridge bands produced feedback that felt useful; a generic "improve your writing" answer did not.
- **Voice UX is turn-taking, not transcription.** Silence, off-topic answers and interruptions needed explicit handling before the Speaking exam felt real.
- **Privacy has to be a product decision.** Keeping audio and transcripts out of storage shaped the whole Speaking design.
- **A simple plan beats a clever one.** A deterministic schedule the learner can understand was more useful than asking an LLM to invent one.

## Privacy and safety

- Speaking audio and transcripts are never written to disk; only compact band summaries are saved when the learner clicks **Save report**.
- Passwords are hashed. Session tokens are hashed. API keys live outside the repository and are never sent to the browser.
- Accounts and progress are private to each user.
- The only analytics is cookie-free aggregate Cloudflare Web Analytics.

## What it does not do

This is a practice tool, not an exam board. Writing and Speaking bands are estimates against published Cambridge scales. They are useful for finding the next thing to fix, but they are not an official result, a certificate or a promise of the grade a real examiner will give.

- **No pronunciation scoring.** Speaking reports assess Grammar & Vocabulary, Discourse Management and Interactive Communication only.
- **No simulated voice.** Speaking voice requires server speech configuration; without it the app says so.
- **No anonymous mode.** Every session belongs to an account.
- **No payments in the beta.** There is no checkout, subscription or stored card.

B2 First Tracker is independent and is not affiliated with or endorsed by Cambridge.

## Credits

- **AI APIs:** [DeepSeek](https://platform.deepseek.com/) for Writing grading and partner replies; [Google Gemini](https://ai.google.dev/) for Speaking transcription and British examiner/partner voices.
- **3D room:** built with [Three.js](https://threejs.org/).
- **Sample-paper imagery:** credited in [`assets/speaking/exams/CREDITS.md`](assets/speaking/exams/CREDITS.md) and [`assets/speaking/CREDITS.json`](assets/speaking/CREDITS.json).
- **AI coding assistants:** Claude and Gemini, used under my direction and reviewed before shipping.
- **Trademarks:** Cambridge and B2 First are trademarks of Cambridge University Press & Assessment.

## License

MIT. See [`LICENSE`](LICENSE).
