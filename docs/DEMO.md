# B2 First Tracker — Hackathon Demo Video

- **Primary (v2):** [`docs/demo/firsttracker-demo.mp4`](demo/firsttracker-demo.mp4)
- **Fallback (v1, 89s):** [`docs/demo/firsttracker-demo-v1.mp4`](demo/firsttracker-demo-v1.mp4)
- **Live app:** https://firsttracker.app
- **Format:** 1920×1080 · 30 fps · H.264 (`yuv420p`, `+faststart`) · AAC 48 kHz stereo · 54 s · 15 MB · **24 cuts**
- **Authenticity:** real UI recorded live with Playwright against an isolated `server.py` (`tests/helpers.py isolated_server`) and a seeded demo account. No fabricated UI, no stock footage, no copyrighted music.

## Shot list — v2 (54 s, 24 cuts)

1. **0:00 – 0:04 · Hook / contrast:** `$40+/hr` private tutors vs. answer keys that cannot mark Writing or Speaking.
2. **0:04 – 0:08.5 · Reveal:** FirstTracker lockup, then the live landing page with the three-pillar study loop.
3. **0:08.5 – 0:23.5 · AI Writing (six cuts):** section card → 147-word essay typed live with visible cursor → Correct click + loading shimmer → `17/20` across four Cambridge bands → quoted evidence and register slips → three concrete rewrites.
4. **0:23.5 – 0:36.5 · AI Speaking (four cuts):** section card → four Cambridge sample papers → Classic Part 2 desk → 6-second 3D exam-room hero beat with camera move and push-to-talk (Gemini Speech, zero recordings stored).
5. **0:36.5 – 0:50.5 · Adaptive loop (six cuts):** section card → populated Today session → 65-source Practice Library → non-zero Progress charts (`8/8` sessions, `5-day` streak, `72%` average) → stats → four rapid 0.6s match-cut flashes.
6. **0:50.5 – 0:54 · CTA:** beat-drop lockup on `firsttracker.app` (free beta, no card, zero audio stored).

## AI tools & components credited

| Component | Shipped implementation | Notes |
| --- | --- | --- |
| **LLM Writing corrector & partner lines** | **DeepSeek** (`deepseek-chat`, default) or **Google Gemini** (`gemini-2.0-flash`) via `prompts.py` + `POST /api/ai` | Official 4-band Cambridge B2 First rubric (0–5 per band), quoted student evidence, weaknesses, 3 rewrites; strict 8 KB JSON validation server-side. |
| **Speaking voice engine (STT + TTS)** | **Google Gemini Speech** (`gemini-2.5-flash` STT + `gemini-2.5-flash-preview-tts` British examiner & partner TTS) via `speaking_v3/voice.py` | Push-to-talk turns processed in memory only; zero candidate audio or transcripts written to disk. |
| **Optional 3D exam room** | **Vendored Three.js** (`assets/speaking3d/room.js`) | First-person Cambridge-style exam table with procedural avatars, gaze, mouth-sync, Part 2 photographs and Part 3 task card; Classic view remains always available. |
| **Demo production pipeline** | **Playwright** + **Pillow** + **NumPy** + **ffmpeg** + **Edge TTS** (`en-GB-RyanNeural`) | 1080p CDP screencast capture, kinetic typography, whip transitions, beat-driven original underscore and synthesized SFX. Reproducible in [`tools/make_demo_video_v2.py`](../tools/make_demo_video_v2.py). |

## Reproduce

```bash
./docs/demo/build_demo.sh          # v2, 54s primary
./docs/demo/build_demo.sh capture  # only capture
./docs/demo/build_demo.sh v1       # 89s fallback
```
