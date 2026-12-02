# B2 First Tracker — Hackathon Submission (Build Your First AI App 2026)

Ready-to-paste submission for **Build Your First AI App 2026** (deadline December 10, 2026). Every claim below reflects the shipped app.

---

## Project title

**B2 First Tracker**

## Tagline

An AI study assistant for the Cambridge B2 First: four-band Writing feedback, a timed Speaking exam with a British AI examiner and a daily plan built from your practice.

## Links

- **Live app:** https://firsttracker.app
- **Source code:** https://github.com/Juan-Martin-Cerezo/b2first-tracker
- **Demo video:** [`docs/demo/firsttracker-demo.mp4`](demo/firsttracker-demo.mp4)
- **Screenshots:** [`docs/screenshots/`](screenshots/)
- **Privacy:** https://firsttracker.app/privacy
- **Terms:** https://firsttracker.app/terms

---

## The problem

Self-study candidates can mark Reading, Use of English and Listening with an answer key. Writing and Speaking have no key. Private tutoring and mock exams are expensive, and generic apps do not explain what to fix in your own sentences or in a real spoken exam.

With 17 parts across four papers, learners also tend to repeat comfortable parts until exam week.

## The solution

**B2 First Tracker** is an AI study assistant for self-study Cambridge B2 First candidates. It focuses AI on the two skills an answer key cannot mark, and keeps the rest of the study loop simple.

- **AI Writing corrector:** grades Essays, Articles, Reports, Reviews and Emails from 0–5 on Content, Communicative Achievement, Organisation and Language, quotes evidence from the draft, names two weaknesses and proposes three rewrites.
- **AI Speaking examiner:** a full 14-minute mock or a single part, with four Cambridge sample papers plus **Use my own task**, a formal British examiner, an AI partner, push-to-talk and a 3-band report.
- **Optional 3D exam room:** the same Speaking exam presented as a first-person exam table with an examiner, a partner and Part 2 photographs. The Classic view is always available.
- **Adaptive daily plan:** a 12-question diagnostic ranks weak Reading & Use of English parts; two rotations build today's session from logged units, official timings and the exam date.
- **Practice Library and Progress:** 65 practice contents, 30 verified online sources, skill trends, weakest parts and weekly consistency.

**Who it helps:** self-study Cambridge B2 First candidates who cannot afford daily tutoring but need feedback on Writing and Speaking.

## How AI is used

- **Writing:** DeepSeek (`deepseek-chat`) by default, or Google Gemini (`gemini-2.0-flash`). The prompt embeds the four published Cambridge B2 First criteria and requires quoted evidence, weaknesses and three rewrites. Results are validated on the server before reaching the browser.
- **Speaking:** Google Gemini Speech transcribes each push-to-talk turn and generates distinct British examiner and partner voices. Silence, non-English and off-topic answers get a formal re-prompt instead of being accepted blindly.
- **Privacy:** Speaking audio and transcripts are held in memory for one turn and discarded. Only compact band summaries are saved when the learner clicks **Save report**.
- **Keys:** API keys stay on the server and are never sent to the browser. With no speech key, the app says so instead of simulating a voice.

AI is deliberately not used for the daily schedule. The plan is deterministic so the learner can understand why a part comes back.

---

## Demo

- **Video:** [firsttracker-demo.mp4](demo/firsttracker-demo.mp4) — 54 seconds, recorded from the live app.
- **Shots:** landing, AI Writing with a 147-word essay and 17/20 across four bands, AI Speaking and the 3D room, Today plan, Practice Library, Progress charts.

Screenshots: [`docs/screenshots/`](screenshots/) — landing, Writing, Speaking 3D, Today, Progress and Library.

## How to try it

1. Open https://firsttracker.app and click **Start free**.
2. Create an account with a username and a 12+ character password, or use Google. No email or card is required.
3. Set the exam date. The diagnostic can be skipped and run later.
4. Open **Writing**, paste a 140–190 word essay and click **Correct**. Then open **Speaking** from **Today**.

## Run locally

Requires Python 3.11+.

```bash
git clone https://github.com/Juan-Martin-Cerezo/b2first-tracker.git
cd b2first-tracker
python3 server.py
```

Open `http://127.0.0.1:8088`. To enable AI locally, add provider keys (see [`docs/CONFIGURATION.md`](CONFIGURATION.md)) or paste your own key in **Settings → AI provider**.

## Technologies

- Python 3.11+ backend.
- HTML, CSS and JavaScript frontend.
- Optional Three.js 3D exam room.
- Private per-account JSON storage with versioned backups.
- DeepSeek for Writing and partner lines; Google Gemini Speech for Speaking.

## What I built and what I learned

I designed and built the product end to end: the study plan, the Writing rubric prompts, the Speaking exam flow, the 3D room, the progress views, the landing page and the deployment. I used AI coding assistants (Claude and Gemini) for implementation drafts, refactoring and documentation, and reviewed and verified everything myself.

What I learned:

- **Rubric grounding matters more than model size.** Quoting the learner's own sentences and forcing the four Cambridge bands produced useful feedback; generic advice did not.
- **Voice UX is turn-taking, not transcription.** Silence, off-topic answers and interruptions needed explicit handling before Speaking felt real.
- **Privacy is a product decision.** Keeping audio and transcripts out of storage shaped the whole Speaking design.
- **A simple plan beats a clever one.** A deterministic schedule the learner can understand was more useful than asking an LLM to invent one.

## Limitations

- Writing and Speaking bands are practice estimates, not official Cambridge scores.
- Pronunciation is not scored.
- An account is required; there is no anonymous mode.
- The free beta has daily fair-use quotas and no payments.

B2 First Tracker is independent and is not affiliated with or endorsed by Cambridge.

## Credits

- [DeepSeek API](https://platform.deepseek.com/) for Writing grading and partner replies.
- [Google Gemini API](https://ai.google.dev/) for Speaking transcription and British examiner/partner voices.
- [Three.js](https://threejs.org/) for the optional 3D room.
- Sample-paper imagery credits: [`assets/speaking/exams/CREDITS.md`](../assets/speaking/exams/CREDITS.md) and [`assets/speaking/CREDITS.json`](../assets/speaking/CREDITS.json).
- AI coding assistants: Claude and Gemini, under my direction and reviewed before shipping.
- Cambridge and B2 First are trademarks of Cambridge University Press & Assessment.
