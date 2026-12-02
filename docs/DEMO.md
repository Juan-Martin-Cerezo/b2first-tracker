# B2 First Tracker — Hackathon Demo Video

- **Video file:** [`docs/demo/firsttracker-demo.mp4`](demo/firsttracker-demo.mp4)
- **Live app:** https://firsttracker.app
- **Format:** 1920×1080 · 30 fps · H.264 (`yuv420p`, `+faststart`) · AAC 48 kHz stereo · ~89 s · < 20 MB
- **Authenticity:** 100% real UI captured live with Playwright against an isolated `server.py` (`tests/helpers.py isolated_server`) with a seeded demo account; zero fabricated UI and zero copyrighted music.

## Shot list

1. **0:00 – 0:09 · Hook:** Cambridge B2 First self-study problem — expensive tutors ($40+/hr), answer keys stop working on Writing & Speaking, and generic unfocused drills across 17 exam parts.
2. **0:09 – 0:20 · Product reveal:** FirstTracker brand reveal (`firsttracker.app`) transitioning into the live dark-mode landing page highlighting the unified 3-pillar study loop (Writing AI, Speaking AI, Adaptive Plan).
3. **0:20 – 0:40 · AI Writing corrector:** Live paste of a 147-word essay and real submission returning four Cambridge B2 First bands (`17/20`), expanded **Student quotes** citing exact draft evidence & register slips, and **3 improved sentences**.
4. **0:40 – 1:00 · AI Speaking examiner & optional 3D exam room:** Real Speaking catalog (4 Cambridge sample papers + **Use my own task**), Classic Part 2 exam desk with push-to-talk **Hold to speak**, live Three.js 3D exam room (British examiner Mr Thompson, AI partner Alex, Part 2 photos on desk), and the zero-recording in-memory privacy contract.
5. **1:00 – 1:14 · Adaptive plan, 65-source library & progress:** Deterministic **Today** session with official timings, searchable **65 contents** Practice Library (free sources first), and **Progress** SVG charts (`Evolution over time` crossing the 80% Grade A zone, `Weakest parts`, `Weekly consistency`).
6. **1:14 – 1:29 · AI stack, impact & closing CTA:** Architecture summary (DeepSeek / Gemini LLM, Gemini Speech, vendored Three.js 3D room, Python 3.11 stdlib + Vanilla JS, 142 test suites) closing on **`firsttracker.app`** (*Free during beta · No credit card · No email required*).

## AI tools & components credited

| Component | Shipped implementation | Notes |
| --- | --- | --- |
| **LLM Writing corrector & partner lines** | **DeepSeek** (`deepseek-chat`, default) or **Google Gemini** (`gemini-2.0-flash`) via `prompts.py` + `POST /api/ai` | Official 4-band Cambridge B2 First rubric (0–5 per band), quoted student evidence, weaknesses, 3 rewrites; strict 8 KB JSON validation server-side. |
| **Speaking voice engine (STT + TTS)** | **Google Gemini Speech** (`gemini-2.5-flash` STT + `gemini-2.5-flash-preview-tts` British examiner & partner TTS) via `speaking_v3/voice.py` | Push-to-talk turns processed in memory only; zero candidate audio or transcripts written to disk. *(Speaking v3 replaced an earlier Azure Speech pronunciation prototype; Azure Speech is not used in the shipped runtime.)* |
| **Optional 3D exam room** | **Vendored Three.js** (`assets/speaking3d/room.js`) | First-person Cambridge-style exam table with procedural avatars, gaze, mouth-sync, Part 2 photographs, and Part 3 task card; Classic view remains always available. |
| **Demo production pipeline** | **Playwright** + **Pillow** + **ffmpeg** + **Edge TTS** (`en-GB-RyanNeural`) | Reproducible capture & edit in [`tools/make_demo_video.py`](../tools/make_demo_video.py) and [`docs/demo/build_demo.sh`](demo/build_demo.sh); background underscore is an original pure-Python synthesized ambient pad (zero copyrighted music). |

## Reproduce the demo video

```bash
./docs/demo/build_demo.sh
# Or run individual stages:
# ./docs/demo/build_demo.sh capture
# ./docs/demo/build_demo.sh audio
# ./docs/demo/build_demo.sh render
```
