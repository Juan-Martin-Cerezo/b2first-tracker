# B2 First Tracker — Hackathon Demo Video

- **Primary (v2):** [`docs/demo/firsttracker-demo.mp4`](demo/firsttracker-demo.mp4)
- **Fallback (v1, 89s):** [`docs/demo/firsttracker-demo-v1.mp4`](demo/firsttracker-demo-v1.mp4)
- **Live app:** https://firsttracker.app
- **Format:** Full HD · 30 fps · 54 s · 14.6 MB
- **Authenticity:** real UI recorded live from the running app with a demo account. No fabricated UI, no stock footage, no copyrighted music.

## Shot list — v2 (54 s)

1. **0:00 – 0:04 · Hook / contrast:** `$40+/hr` private tutors vs. answer keys that cannot mark Writing or Speaking.
2. **0:04 – 0:08.5 · Reveal:** FirstTracker lockup (*AI study assistant for B2 First students*), then the live landing page showing the three-pillar study loop.
3. **0:08.5 – 0:23.5 · AI Writing:** section card → 147-word essay typed live with visible cursor → Correct click + loading shimmer → `17/20` across four Cambridge bands → quoted evidence and register slips → three concrete rewrites.
4. **0:23.5 – 0:36.5 · AI Speaking:** section card → four Cambridge sample papers → Classic Part 2 desk → 6-second optional 3D exam-room hero beat with camera move and push-to-talk (live voice, in memory only, zero recordings stored).
5. **0:36.5 – 0:50.5 · Adaptive loop:** section card → populated Today daily plan → 65-item Practice Library → non-zero Progress charts crossing the 80% Grade A zone → complete study-loop benefit card (*Practise. Get feedback. Improve.*) → four rapid match-cut flashes.
6. **0:50.5 – 0:54 · CTA:** beat-drop lockup: `firsttracker.app` · *Your AI study assistant for Cambridge B2 First* · *Free during beta*.

## AI features & credits

| Component | Role | Notes |
| --- | --- | --- |
| **AI writing examiner** | Automated Cambridge B2 First writing feedback | Grades essays and exam tasks across all four official Cambridge bands (0–5 per band), quotes exact evidence from the student's draft, flags weaknesses, and proposes three concrete rewrites. |
| **AI speaking examiner** | Interactive Speaking mock (Parts 1–4) | British AI examiner and AI partner across four Cambridge sample papers plus custom tasks, with push-to-talk voice processed in memory only and zero recordings stored. |
| **Optional 3D exam room** | First-person exam room view | Interactive exam table with Part 2 photographs and Part 3 task cards; Classic view remains available at any time. |
| **Adaptive planner** | Daily study plan & progress tracking | Selects each day's session from the student's diagnostic, weakest exam parts, and study log, backed by a 65-item Practice Library and skill evolution charts. |
| **Demo production** | Reproducible video edit | Live 1080p app recordings combined with kinetic typography, original beat-driven underscore, synthesized SFX, and British English voiceover in [`tools/make_demo_video_v2.py`](../tools/make_demo_video_v2.py). |

## Reproduce

```bash
./docs/demo/build_demo.sh          # v2, 54s primary
./docs/demo/build_demo.sh capture  # only capture
./docs/demo/build_demo.sh v1       # 89s fallback
```
