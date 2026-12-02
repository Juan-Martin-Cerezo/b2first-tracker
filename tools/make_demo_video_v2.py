#!/usr/bin/env python3
"""Reproducible hackathon launch-film demo video builder (v2) for B2 First Tracker.

Produces docs/demo/firsttracker-demo.mp4 (1920x1080, 30fps, H.264 yuv420p, +faststart,
~54s, <40 MB) from REAL live 1080p HiDPI Playwright interactions (with injected visible
cursor and click ripples) against tests/helpers.py isolated_server, combined with
Apple/Linear/Vercel-style kinetic motion graphics, bold number counters, sliding color
blocks, animated underlines, mask reveals, match cuts, speed ramps, zoom punches,
motion-blurred whip transitions, energetic British English Edge TTS voiceover with
large captions, original synthesized SFX, and an original 120 BPM beat-driven electronic
underscore (zero copyrighted music).

Usage:
    uv run --no-project --with playwright --with pillow --with edge-tts --with numpy \\
        python tools/make_demo_video_v2.py [--stage capture|audio|render|all]

Does NOT modify product code or secrets; writes temporary build files under
tests/out/demo_build_v2/ (gitignored) and the final MP4 to docs/demo/firsttracker-demo.mp4.
"""

import argparse
import asyncio
import base64
import bisect
import datetime
import io
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import wave

import numpy as np

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TESTS_DIR = os.path.join(REPO_ROOT, "tests")
BUILD_DIR = os.path.join(TESTS_DIR, "out", "demo_build_v2")
CLIPS_DIR = os.path.join(BUILD_DIR, "clips")
AUDIO_DIR = os.path.join(BUILD_DIR, "audio")
VERIFY_DIR = os.path.join(BUILD_DIR, "verify_frames")
META_PATH = os.path.join(BUILD_DIR, "capture_meta.json")
AUDIO_META_PATH = os.path.join(BUILD_DIR, "audio_meta.json")
OUT_MP4 = os.path.join(REPO_ROOT, "docs", "demo", "firsttracker-demo.mp4")
LOGO_PATH = os.path.join(REPO_ROOT, "assets", "logo-512.png")

W, H = 1920, 1080
FPS = 30
BPM = 120.0
BEAT_S = 60.0 / BPM  # 0.50s = 15 frames
TOTAL_S = 54.0
TOTAL_FRAMES = int(round(TOTAL_S * FPS))  # 1620 frames

# Playwright native capture sizes (ALWAYS match viewport == record_video_size to avoid padding!)
APP_W, APP_H = 1920, 1080
APP_ZOOM = 1.32   # Crisp vector UI zoom on native 1920x1080 2D screens
SPK3D_W, SPK3D_H = 1280, 720  # Native 16:9 WebGL capture scaled via Lanczos -> 1920x1080

# Fonts (Neo-Grotesque Helvetica-like Nimbus Sans + Liberation fallback + Noto Mono)
FONT_DISPLAY = "/usr/share/fonts/opentype/urw-base35/NimbusSans-Bold.otf"
FONT_BODY = "/usr/share/fonts/opentype/urw-base35/NimbusSans-Regular.otf"
FONT_SANS_FB = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
FONT_SANS_REG_FB = "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"
FONT_MONO = "/usr/share/fonts/truetype/noto/NotoSansMono-Bold.ttf"

# Brand dark palette matching FirstTracker's oklch tokens
BG_DARK = (9, 13, 22)          # #090D16
BG_DEEP = (14, 20, 34)         # #0E1422
SURFACE = (20, 28, 46)         # #141C2E
SURFACE_HI = (30, 41, 66)      # #1E2942
BORDER = (56, 72, 106)         # #38486A
BLUE = (59, 130, 246)          # #3B82F6 Cambridge accent
BLUE_DEEP = (37, 99, 235)      # #2563EB
BLUE_BRIGHT = (96, 165, 250)   # #60A5FA
CYAN = (56, 189, 248)          # #38BDF8
EMERALD = (34, 197, 94)        # #22C55E Grade A / pass
EMERALD_DEEP = (16, 185, 129)  # #10B981
AMBER = (245, 158, 11)         # #F59E0B quote / warning
RED_CORAL = (244, 63, 94)      # #F43F5E pain-point strike
WHITE = (248, 250, 252)        # #F8FAFC
SILVER = (203, 213, 225)       # #CBD5E1
MUTED = (148, 163, 184)        # #94A3B8

# Exact 147-word Cambridge B2 First essay (target 140-190 words)
DEMO_DRAFT = (
    "Technology has dramatically transformed how people communicate with one another in daily life. "
    "While some observers argue that smartphones make us feel more isolated, the real picture is far more balanced.\n\n"
    "Firstly, messaging apps allow families who live far apart to stay in regular contact and share everyday moments, "
    "from a baby's first steps to a Sunday lunch. Moreover, online study groups help students collaborate across "
    "different cities without wasting travel time or money.\n\n"
    "Nevertheless, a lot of teenagers check messages during dinner, which weakens face-to-face conversation when "
    "people neglect local friendships. Recent studies suggest that students who set clear phone rules feel less "
    "anxious and build stronger relationships with their parents.\n\n"
    "Therefore, setting sensible boundaries around screen time is widely considered the healthiest approach: "
    "technology should support genuine conversation rather than replace it. Used deliberately, modern devices bring "
    "communities closer together instead of pushing people apart."
)
assert len(DEMO_DRAFT.split()) == 147, f"Expected 147 words, got {len(DEMO_DRAFT.split())}"

DEMO_WRITING_MOCK = {
    "bands": {
        "content": 4,
        "communicative_achievement": 4,
        "organisation": 5,
        "language": 4,
    },
    "total": 17,
    "feedback": {
        "content": "Both task points are covered and the third idea (family boundaries) is well developed.",
        "communicative_achievement": "Consistent formal essay register with a clear, persuasive line of argument.",
        "organisation": "Four well-linked paragraphs; cohesive devices feel natural rather than mechanical.",
        "language": "Strong range of B2 structures and collocations with only minor register slips.",
    },
    "weaknesses": {
        "content": [],
        "communicative_achievement": [],
        "organisation": [],
        "language": ["'a lot of' is too informal for a formal Cambridge essay"],
    },
    "quotes": {
        "content": "messaging apps allow families who live far apart to stay in regular contact",
        "communicative_achievement": "setting sensible boundaries around screen time is widely considered the healthiest approach",
        "organisation": "Firstly, ... Moreover, ... Nevertheless, ... Therefore, ...",
        "language": "a lot of teenagers check messages during dinner",
    },
    "rewrite": [
        "Many teenagers check messages during dinner, which weakens face-to-face conversation.",
        "Setting sensible boundaries around screen time protects meaningful in-person relationships.",
        "Messaging apps enable families separated by distance to maintain regular contact.",
    ],
}

# Energetic British English Voiceover (Edge TTS) with planned J-cut start times & punchy captions
VOICE = "en-GB-RyanNeural"
VOICE_RATE = "+14%"
VOICE_PITCH = "+1Hz"

VO_SCRIPT = [
    {
        "id": "v1_hook",
        "start": 0.08,
        "text": "Cambridge B2 First tutors cost forty dollars an hour — and answer keys fail on Writing and Speaking.",
        "captions": [
            (0.00, 0.50, "Cambridge B2 First tutors cost $40+/hr —"),
            (0.50, 1.00, "and answer keys fail on Writing & Speaking."),
        ],
    },
    {
        "id": "v2_reveal",
        "start": 4.25,
        "text": "Meet FirstTracker — your AI examiner for Writing, Speaking, and an adaptive daily plan.",
        "captions": [
            (0.00, 0.48, "Meet FirstTracker — your AI B2 First examiner"),
            (0.48, 1.00, "for Writing, Speaking & an adaptive daily plan."),
        ],
    },
    {
        "id": "v3_write_in",
        "start": 9.80,
        "text": "Drop in a 147-word essay and hit Correct. Four Cambridge bands graded in seconds.",
        "captions": [
            (0.00, 0.52, "Drop in a 147-word essay and hit Correct."),
            (0.52, 1.00, "All 4 Cambridge bands graded in seconds."),
        ],
    },
    {
        "id": "v4_write_out",
        "start": 15.10,
        "text": "Seventeen out of twenty — quoting exact sentences from your draft, flagging register slips, and writing three upgrades.",
        "captions": [
            (0.00, 0.34, "17/20 across all four Cambridge bands —"),
            (0.34, 0.70, "quoting exact evidence & register slips from your draft,"),
            (0.70, 1.00, "plus three sharper sentence rewrites."),
        ],
    },
    {
        "id": "v5_spk_intro",
        "start": 23.35,
        "text": "Switch to Speaking: four Cambridge sample papers, a British AI examiner, and an AI partner.",
        "captions": [
            (0.00, 0.52, "Switch to Speaking: 4 Cambridge sample papers,"),
            (0.52, 1.00, "a British AI examiner & an AI partner."),
        ],
    },
    {
        "id": "v6_spk_3d",
        "start": 30.25,
        "text": "Step into the live Three-D exam room. Hold to speak with Gemini Speech — in memory only, zero recordings stored.",
        "captions": [
            (0.00, 0.36, "Step into the live 3D exam room."),
            (0.36, 0.70, "Hold to speak with Gemini Speech —"),
            (0.70, 1.00, "in memory only · zero recordings stored."),
        ],
    },
    {
        "id": "v7_montage",
        "start": 37.30,
        "text": "Every day, an adaptive plan picks your weakest parts, sixty-five curated sources, and Grade A progress charts.",
        "captions": [
            (0.00, 0.38, "An adaptive daily plan targets your weakest parts,"),
            (0.38, 0.70, "backed by 65 free-first curated sources"),
            (0.70, 1.00, "and real Grade A progress charts."),
        ],
    },
    {
        "id": "v8_outro",
        "start": 45.20,
        "text": "DeepSeek, Gemini AI, Three.js, and 142 test suites. Start free today at firsttracker.app.",
        "captions": [
            (0.00, 0.55, "DeepSeek + Gemini AI · 3D room · 142 test suites."),
            (0.55, 1.00, "Start free today at firsttracker.app"),
        ],
    },
]

# Injected visible cursor + click ripples + push-to-talk ring + compositor heartbeat (never modifies product files!)
CURSOR_INIT_JS = r"""
(() => {
  if (window.__DEMO_CURSOR_INSTALLED__) return;
  window.__DEMO_CURSOR_INSTALLED__ = true;

  const install = () => {
    if (!document.body || document.getElementById('__demo_cursor_root')) return;
    const style = document.createElement('style');
    style.textContent = `
      #__demo_cursor_root {
        position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; overflow: hidden;
      }
      #__demo_cursor_halo {
        position: fixed; left: -200px; top: -200px; width: 42px; height: 42px;
        margin-left: -21px; margin-top: -21px; border-radius: 50%;
        border: 2.5px solid rgba(56, 189, 248, 0.85);
        background: radial-gradient(circle, rgba(59, 130, 246, 0.28) 0%, rgba(56, 189, 248, 0.05) 70%, transparent 100%);
        box-shadow: 0 0 18px rgba(56, 189, 248, 0.55);
        transform: scale(1);
        transition: transform 90ms cubic-bezier(0.22, 1, 0.36, 1), border-color 90ms ease;
        will-change: left, top, transform, opacity;
      }
      #__demo_cursor_halo.is-down {
        transform: scale(0.72);
        border-color: #FDE047;
        background: radial-gradient(circle, rgba(250, 204, 21, 0.45) 0%, transparent 72%);
      }
      #__demo_cursor {
        position: fixed; left: -200px; top: -200px; width: 46px; height: 46px;
        transform: translate(-5px, -4px) scale(1);
        transition: transform 90ms cubic-bezier(0.22, 1, 0.36, 1);
        filter: drop-shadow(0 0 5px rgba(56, 189, 248, 0.95)) drop-shadow(0 5px 12px rgba(0, 0, 0, 0.9));
        will-change: left, top, transform;
      }
      #__demo_cursor.is-down {
        transform: translate(-5px, -4px) scale(0.84);
      }
      .__demo_ripple {
        position: fixed; width: 32px; height: 32px; margin-left: -16px; margin-top: -16px;
        border-radius: 50%;
        border: 4px solid #38BDF8;
        background: rgba(56, 189, 248, 0.34);
        box-shadow: 0 0 28px rgba(56, 189, 248, 0.95);
        transform: scale(0.35); opacity: 1;
        animation: __demoRippleOut 520ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
      }
      .__demo_ripple.is-hold {
        border-color: #34D399;
        background: rgba(16, 185, 129, 0.30);
        box-shadow: 0 0 32px rgba(16, 185, 129, 0.95);
        animation: __demoRippleOut 680ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
      }
      @keyframes __demoRippleOut {
        0%   { transform: scale(0.35); opacity: 1.0; }
        100% { transform: scale(3.6);  opacity: 0; }
      }
      #__demo_keepalive {
        position: fixed; right: 0; bottom: 0; width: 2px; height: 2px;
        background: rgba(15, 23, 42, 0.45); pointer-events: none; z-index: 2147483646;
      }
    `;
    document.head.appendChild(style);

    const root = document.createElement('div');
    root.id = '__demo_cursor_root';
    root.innerHTML = `
      <div id="__demo_cursor_halo"></div>
      <svg id="__demo_cursor" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M5.5 2.8L26.2 15.0L16.8 17.5L12.8 27.0L5.5 2.8Z"
              fill="#FFFFFF" stroke="#020617" stroke-width="2.9" stroke-linejoin="round"/>
        <path d="M8.1 7.0L21.0 14.6L15.2 16.1L12.8 21.8L8.1 7.0Z"
              fill="#FFFFFF"/>
      </svg>
      <div id="__demo_keepalive"></div>
    `;
    document.body.appendChild(root);

    const cur = document.getElementById('__demo_cursor');
    const halo = document.getElementById('__demo_cursor_halo');
    const ka = document.getElementById('__demo_keepalive');
    let lastX = -200, lastY = -200;
    const getZoom = () => parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
    const applyPos = (x, y) => {
      lastX = x; lastY = y;
      cur.style.left = lastX + 'px';
      cur.style.top = lastY + 'px';
      halo.style.left = lastX + 'px';
      halo.style.top = lastY + 'px';
    };
    const move = (e) => {
      const z = getZoom();
      applyPos(e.clientX / z, e.clientY / z);
    };
    const spawnRipple = (x, y, hold=false) => {
      const r = document.createElement('div');
      r.className = '__demo_ripple' + (hold ? ' is-hold' : '');
      r.style.left = x + 'px';
      r.style.top = y + 'px';
      root.appendChild(r);
      setTimeout(() => r.remove(), hold ? 740 : 560);
    };
    window.__demoSetCursor = (clientX, clientY) => {
      const z = getZoom();
      applyPos(clientX / z, clientY / z);
    };
    window.__demoSpawnRipple = (hold=false) => spawnRipple(lastX, lastY, hold);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('mousemove', move, true);
    window.addEventListener('pointerdown', (e) => {
      move(e);
      cur.classList.add('is-down');
      halo.classList.add('is-down');
      const z = getZoom();
      spawnRipple(e.clientX / z, e.clientY / z, false);
    }, true);
    window.addEventListener('pointerup', () => {
      cur.classList.remove('is-down');
      halo.classList.remove('is-down');
    }, true);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', install);
  } else {
    install();
  }
  setInterval(install, 250);
})();
"""


def run_cmd(cmd, desc="", check=True):
    if desc:
        print(f"[v2] {desc}...", flush=True)
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if check and res.returncode != 0:
        print(f"ERROR running: {' '.join(cmd)}", file=sys.stderr)
        print(res.stderr[-2500:], file=sys.stderr)
        raise RuntimeError(f"Command failed ({res.returncode}): {desc}")
    return res


def ffprobe_duration(path):
    res = run_cmd([
        "ffprobe", "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        path,
    ])
    return float(res.stdout.strip())


def ensure_dirs():
    for d in (BUILD_DIR, CLIPS_DIR, AUDIO_DIR, VERIFY_DIR, os.path.dirname(OUT_MP4)):
        os.makedirs(d, exist_ok=True)


# =============================================================================
# STAGE 1: REAL LIVE 1080p PLAYWRIGHT INTERACTION CAPTURE
# =============================================================================

def rich_demo_doc():
    today = datetime.date.today()
    day_keys = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]

    def d(delta):
        return (today + datetime.timedelta(days=delta)).isoformat()

    logs = [
        {"type": "ue", "part": 1, "date": d(-34), "correct": 5, "total": 8, "min": 8},
        {"type": "ue", "part": 2, "date": d(-31), "correct": 4, "total": 8, "min": 10},
        {"type": "ue", "part": 3, "date": d(-28), "correct": 5, "total": 8, "min": 10},
        {"type": "ue", "part": 4, "date": d(-25), "correct": 2, "total": 6, "min": 12},
        {"type": "ue", "part": 5, "date": d(-22), "correct": 4, "total": 6, "min": 14},
        {"type": "ue", "part": 6, "date": d(-19), "correct": 2, "total": 6, "min": 15},
        {"type": "ue", "part": 7, "date": d(-16), "correct": 7, "total": 10, "min": 14},
        {"type": "ue", "part": 1, "date": d(-12), "correct": 7, "total": 8, "min": 8},
        {"type": "ue", "part": 4, "date": d(-8), "correct": 4, "total": 6, "min": 12},
        {"type": "ue", "part": 6, "date": d(-3), "correct": 4, "total": 6, "min": 14},
        {"type": "rue", "date": d(-1), "correct": 44, "total": 52, "min": 72},
        {"type": "w", "kind": "Essay", "date": d(-27), "score": 13, "min": 40},
        {"type": "w", "kind": "Article", "date": d(-15), "score": 15, "min": 38},
        {"type": "w", "kind": "Review", "date": d(-5), "score": 17, "min": 36},
        {"type": "lp", "part": 2, "date": d(-24), "correct": 6, "total": 10, "min": 10},
        {"type": "l", "date": d(-14), "correct": 22, "total": 30, "min": 40},
        {"type": "l", "date": d(-4), "correct": 26, "total": 30, "min": 38},
        {"type": "sp", "part": 2, "date": d(-20), "score": 3, "min": 12},
        {"type": "sp", "part": 3, "date": d(-10), "score": 4, "min": 12},
        {"type": "sp", "part": 4, "date": d(-2), "score": 4.5, "min": 14},
    ]
    errs = [
        {"date": d(-32), "code": "L-GAP", "desc": "Collocation miss", "fix": "Notebook"},
        {"date": d(-30), "code": "G-ERR", "desc": "Inversion", "fix": "Drill"},
        {"date": d(-26), "code": "G-ERR", "desc": "Conditionals", "fix": "Drill"},
        {"date": d(-23), "code": "T-MIS", "desc": "Distractor", "fix": "Underline"},
        {"date": d(-18), "code": "T-LIM", "desc": "Part 6 time", "fix": "Timer"},
        {"date": d(-11), "code": "L-GAP", "desc": "Phrasal verb", "fix": "Cards"},
        {"date": d(-6), "code": "T-MIS", "desc": "Audio trap", "fix": "Re-listen"},
        {"date": d(-2), "code": "L-GAP", "desc": "Idiom", "fix": "Review"},
    ]
    return {
        "schema_version": 2,
        "log": logs,
        "errs": errs,
        "examDates": [],
        "stage": 1,
        "settings": {"lang": "en", "weekGoal": 4, "rotationMode": "by-part", "itemsPerSession": 2},
        "overrides": {},
        "weekOverrides": {},
        "mat": {},
        "diag": {
            "date": d(-30), "correct": 7, "total": 12, "weakest": [4, 6, 2],
            "byPart": {
                "1": {"ok": 1, "n": 2}, "2": {"ok": 1, "n": 2}, "3": {"ok": 1, "n": 2},
                "4": {"ok": 0, "n": 2}, "5": {"ok": 1, "n": 2}, "6": {"ok": 0, "n": 1},
                "7": {"ok": 1, "n": 1},
            },
        },
        "profile": {
            "examDate": d(45), "targetGrade": "A", "skills": {"rue": 4, "w": 3, "l": 4, "sp": 3},
            "hoursWeek": 5, "days": [day_keys[today.weekday()], day_keys[(today.weekday() + 2) % 7]],
            "struggles": ["L-GAP"], "strugglesDeclared": ["Lexical gap"], "declaredAt": d(-40),
        },
        "onboarded": True,
        "sessionOffset": 0,
        "updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    }


def _put_doc(url, user, doc):
    req = urllib.request.Request(
        url + "api/progress?user=" + user["id"],
        data=json.dumps(doc).encode(),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + user["token"]},
        method="PUT",
    )
    with urllib.request.urlopen(req) as r:
        r.read()


def _bbox_px(pg, selector, scale=1.0):
    """Return element bounding box scaled to physical 1920x1080 video pixels."""
    try:
        loc = pg.locator(selector).first
        b = loc.bounding_box(timeout=3000)
        if b:
            return {
                "x": round(b["x"] * scale, 1),
                "y": round(b["y"] * scale, 1),
                "w": round(b["width"] * scale, 1),
                "h": round(b["height"] * scale, 1),
            }
    except Exception:
        pass
    return None


def _smooth_move(pg, x0, y0, x1, y1, steps=18, step_ms=14):
    """Move mouse along an ease-in-out curve so the injected cursor glides naturally."""
    for i in range(1, steps + 1):
        u = i / steps
        e = u * u * (3 - 2 * u)
        pg.mouse.move(x0 + (x1 - x0) * e, y0 + (y1 - y0) * e)
        pg.wait_for_timeout(step_ms)


def _wait_mic(pg, timeout=30000):
    pg.wait_for_function(
        "() => { const b = document.getElementById('speakingMicBtn');"
        " return b && !b.disabled && b.getAttribute('data-mic-state') === 'ready'; }",
        timeout=timeout,
    )
    pg.wait_for_timeout(150)


def _hold_mic(pg, text, hold_ms=420, pulse_ripples=False):
    pg.evaluate(
        "(tx) => { window.__SPK_TEST_AUDIO_STUB__ = true;"
        " window.__SPK_TEST_TRANSCRIPT_FN__ = () => tx; }",
        text,
    )
    box = pg.locator("#speakingMicBtn").bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    pg.mouse.move(cx, cy, steps=10)
    pg.mouse.down()
    if pulse_ripples:
        elapsed = 0
        while elapsed < hold_ms:
            pg.evaluate("window.__demoSpawnRipple && window.__demoSpawnRipple(true)")
            dt = min(380, hold_ms - elapsed)
            pg.wait_for_timeout(dt)
            elapsed += dt
    else:
        pg.wait_for_timeout(hold_ms)
    pg.mouse.up()


def _save_clip(ctx, page, dest_name, wall_start, marks):
    wall_end = time.monotonic() - wall_start
    vid = page.video
    ctx.close()
    raw = vid.path()
    dest = os.path.join(CLIPS_DIR, dest_name)
    if os.path.exists(dest):
        os.remove(dest)
    shutil.move(raw, dest)
    dur = ffprobe_duration(dest)
    # Normalize wall-clock marks proportionally to exact recorded webm duration
    scale = dur / max(0.01, wall_end)
    scaled_marks = {k: round(v * scale, 3) for k, v in marks.items()}
    print(f"[capture] {dest_name}: {dur:.2f}s (wall {wall_end:.2f}s, marks={scaled_marks})", flush=True)
    return {"path": dest, "duration": round(dur, 3), "marks": scaled_marks}


def stage_capture(only_clips=None):
    """Boot isolated server and record live 1080p HiDPI Playwright clips with cursor + ripples."""
    ensure_dirs()
    sys.path.insert(0, REPO_ROOT)
    sys.path.insert(0, TESTS_DIR)
    from helpers import isolated_server, login_user
    from playwright.sync_api import sync_playwright

    only_set = set(only_clips) if only_clips else None
    def want(key):
        return only_set is None or key in only_set

    name = "demo-candidate-v2"
    pw = "demo-candidate-pass-9"
    url = isolated_server(extra_env={"B2_SPK_TEST_MODE": "1", "B2_OWNER_UIDS": name}) + "/"
    print(f"[capture] Isolated server ready at {url}", flush=True)

    if only_set and os.path.exists(META_PATH):
        with open(META_PATH, "r", encoding="utf-8") as fh:
            meta = json.load(fh)
    else:
        meta = {"width": W, "height": H, "boxes": {}, "clips": {}}

    with sync_playwright() as p:
        browser = p.chromium.launch(args=[
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            "--disable-dev-shm-usage",
        ])

        # Seed demo account once
        setup_ctx = browser.new_context(viewport={"width": APP_W, "height": APP_H}, device_scale_factor=1)
        setup_pg = setup_ctx.new_page()
        setup_pg.goto(url + "app", wait_until="networkidle")
        user = login_user(setup_pg, url, name, pw)
        _put_doc(url, user, rich_demo_doc())
        setup_ctx.close()
        print("[capture] Seeded demo account with realistic B2 First progress", flush=True)

        class ClipRecorder:
            """Deterministic post-hydration CDP screencast recorder.

            Recording starts ONLY after navigation, re-seeding, DOM hydration, scrolling,
            and initial cursor placement are 100% complete — zero pre-load/skeleton frames,
            zero 800x450 padding, exact CFR 30fps output starting at t=0.000s.
            """

            def __init__(self, ctx, pg, vp_w, vp_h, fps=FPS, skip_screenshots=False):
                self.ctx = ctx
                self.pg = pg
                self.vp_w = vp_w
                self.vp_h = vp_h
                self.fps = fps
                self.skip_screenshots = skip_screenshots
                self.cdp = ctx.new_cdp_session(pg)
                self.frames = []
                self.t0 = None
                self._stopped = False

            def _on_frame(self, ev):
                if self._stopped:
                    return
                ts = time.monotonic() - self.t0
                try:
                    data = base64.b64decode(ev["data"])
                    self.frames.append((ts, data))
                except Exception:
                    pass
                try:
                    self.cdp.send("Page.screencastFrameAck", {"sessionId": ev["sessionId"]})
                except Exception:
                    pass

            def start(self):
                self.frames = []
                self.t0 = time.monotonic()
                self.cdp.on("Page.screencastFrame", self._on_frame)
                self.cdp.send("Page.startScreencast", {
                    "format": "jpeg",
                    "quality": 92,
                    "maxWidth": self.vp_w,
                    "maxHeight": self.vp_h,
                    "everyNthFrame": 1,
                })
                if not self.skip_screenshots:
                    # Wait briefly for CDP screencast warmup, then anchor t=0.0 cleanly with a crisp frame
                    self.pg.wait_for_timeout(180)
                    init_jpg = self.pg.screenshot(type="jpeg", quality=93)
                    self.t0 = time.monotonic()
                    self.frames = [(0.0, init_jpg)]
                return self.t0

            def stop_and_save(self, dest_name):
                from PIL import Image
                t_end = max(0.25, time.monotonic() - self.t0)
                if not self.skip_screenshots:
                    try:
                        tail_jpg = self.pg.screenshot(type="jpeg", quality=93)
                        self.frames.append((t_end, tail_jpg))
                    except Exception:
                        pass
                self._stopped = True
                try:
                    self.cdp.send("Page.stopScreencast")
                except Exception:
                    pass
                try:
                    self.cdp.detach()
                except Exception:
                    pass
                self.ctx.close()

                if not self.frames:
                    raise RuntimeError(f"ClipRecorder captured 0 frames for {dest_name}!")

                # Sort captured frames by timestamp; rebase to 0.0 if initial screenshot was skipped
                self.frames.sort(key=lambda item: item[0])
                if self.skip_screenshots and self.frames[0][0] > 0.0:
                    t_base = self.frames[0][0]
                    self.frames = [(max(0.0, ts - t_base), d) for ts, d in self.frames]
                    t_end = max(0.25, t_end - t_base)
                ts_list = [f[0] for f in self.frames]
                n_out = max(1, int(round(t_end * self.fps)))
                dest = os.path.join(CLIPS_DIR, dest_name)
                if os.path.exists(dest):
                    os.remove(dest)

                cmd = [
                    "ffmpeg", "-y", "-v", "error",
                    "-f", "rawvideo", "-vcodec", "rawvideo",
                    "-s", f"{self.vp_w}x{self.vp_h}", "-pix_fmt", "rgb24", "-r", str(self.fps),
                    "-i", "pipe:0",
                    "-c:v", "libx264", "-preset", "veryfast", "-crf", "15",
                    "-pix_fmt", "yuv420p",
                    dest,
                ]
                proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
                last_idx = -1
                last_rgb = None
                try:
                    for fi in range(n_out):
                        t_now = fi / self.fps
                        idx = max(0, bisect.bisect_right(ts_list, t_now) - 1)
                        if idx != last_idx:
                            im = Image.open(io.BytesIO(self.frames[idx][1])).convert("RGB")
                            if im.size != (self.vp_w, self.vp_h):
                                im = im.resize((self.vp_w, self.vp_h), Image.Resampling.LANCZOS)
                            last_rgb = im.tobytes()
                            last_idx = idx
                        proc.stdin.write(last_rgb)
                finally:
                    proc.stdin.close()
                    err = proc.stderr.read().decode("utf-8", errors="replace")
                    ret = proc.wait()
                    if ret != 0:
                        raise RuntimeError(f"Clip encode failed for {dest_name}: {err[-600:]}")

                dur = ffprobe_duration(dest)
                print(
                    f"[capture] {dest_name}: {dur:.2f}s ({len(self.frames)} raw CDP frames -> {n_out}f @ {self.fps}fps, start=0.00s)",
                    flush=True,
                )
                return {"path": dest, "duration": round(dur, 3), "start": 0.0}

        def open_app_clip(vp_w=APP_W, vp_h=APP_H, zoom=APP_ZOOM, force_spk3d=False, record_video=False):
            """Open a dark-mode authenticated app context with zero white flash and hydrated seeded progress.
            Does NOT start recording yet (unless record_video=True for WebGL 3D) — caller navigates & waits
            for real view content, then calls start_recording().
            """
            # Explicitly re-seed server doc before every clip so every view hydrates identical rich progress
            _put_doc(url, user, rich_demo_doc())
            ctx_kwargs = dict(
                viewport={"width": vp_w, "height": vp_h},
                device_scale_factor=1,
                color_scheme="dark",
            )
            if record_video:
                ctx_kwargs["record_video_dir"] = CLIPS_DIR
                ctx_kwargs["record_video_size"] = {"width": vp_w, "height": vp_h}
            ctx = browser.new_context(**ctx_kwargs)
            init_user_js = (
                "localStorage.setItem('b2first_user', %s);"
                "localStorage.setItem('b2first_theme', 'dark');"
                "document.documentElement.setAttribute('data-theme', 'dark');"
            ) % json.dumps(json.dumps(user))
            ctx.add_init_script(init_user_js)
            ctx.add_init_script(CURSOR_INIT_JS)
            pg = ctx.new_page()
            pg.goto(url + "app", wait_until="networkidle")
            # Wait until server progress is genuinely hydrated into D (never overwrite seeded data!)
            pg.wait_for_function(
                "() => typeof D !== 'undefined' && Array.isArray(D.log) && D.log.length >= 15 && D.profile && !!D.profile.examDate",
                timeout=20000,
            )
            pg.evaluate(
                """([z, spk3d]) => {
                    try {
                        D.onboarded = true;
                        if (D.settings) D.settings.spk3d = spk3d;
                    } catch (e) {}
                    for (const id of ['onboardingOverlay', 'tourOverlay', 'obOverlay']) {
                        const el = document.getElementById(id);
                        if (el) { el.style.display = 'none'; el.classList.remove('open', 'is-open'); }
                    }
                    document.body.classList.remove('ob-open', 'tour-open');
                    if (typeof setLang === 'function') setLang('en');
                    if (typeof setThemeMode === 'function') setThemeMode('dark');
                    if (z && z !== 1) document.documentElement.style.zoom = String(z);
                }""",
                [zoom, force_spk3d],
            )
            pg.wait_for_function(
                "() => document.documentElement.getAttribute('data-theme') === 'dark' && !document.body.classList.contains('ob-open')",
                timeout=10000,
            )
            pg.wait_for_timeout(280)
            return ctx, pg

        def place_cursor(pg, x, y):
            """Move Playwright mouse and immediately sync the visible high-contrast cursor overlay."""
            pg.mouse.move(x, y)
            pg.evaluate("([cx, cy]) => window.__demoSetCursor && window.__demoSetCursor(cx, cy)", [x, y])

        def start_recording(ctx, pg, vp_w=APP_W, vp_h=APP_H, skip_screenshots=False):
            rec = ClipRecorder(ctx, pg, vp_w, vp_h, fps=FPS, skip_screenshots=skip_screenshots)
            rec.start()
            return rec

        def install_writing_mock(pg, delay_ms=950):
            pg.evaluate(
                """([mockData, dms]) => {
                    const origFetch = window.fetch.bind(window);
                    window.fetch = async (input, init) => {
                        const u = typeof input === 'string' ? input : (input && input.url ? input.url : '');
                        if (u.includes('/api/ai/writing')) {
                            if (dms > 0) await new Promise(r => setTimeout(r, dms));
                            return new Response(JSON.stringify(mockData), {
                                status: 200,
                                headers: { 'Content-Type': 'application/json' }
                            });
                        }
                        return origFetch(input, init);
                    };
                }""",
                [DEMO_WRITING_MOCK, delay_ms],
            )

        def scroll_writing_form_into_frame(pg):
            """Scroll Writing corrector so BOTH #iaText and #iaSubmitBtn ('Correct it') are cleanly in frame."""
            pg.wait_for_selector("#v-ia.active", timeout=15000)
            pg.wait_for_selector("#iaText", state="visible", timeout=15000)
            pg.wait_for_selector("#iaSubmitBtn", state="visible", timeout=15000)
            pg.evaluate("""() => {
                const q = document.getElementById('iaQuota'); if (q) q.style.display = 'none';
                const btn = document.getElementById('iaSubmitBtn');
                if (btn) {
                    const top = btn.getBoundingClientRect().top + window.scrollY - 395;
                    window.scrollTo({top: Math.max(0, top), behavior: 'instant'});
                }
            }""")
            pg.wait_for_function("""() => {
                const ta = document.getElementById('iaText');
                const btn = document.getElementById('iaSubmitBtn');
                if (!ta || !btn) return false;
                const tr = ta.getBoundingClientRect();
                const br = btn.getBoundingClientRect();
                return tr.height > 80 && br.height > 20 && tr.bottom > 180 && br.bottom <= window.innerHeight - 20;
            }""", timeout=10000)
            pg.wait_for_timeout(200)

        # ------------------------------------------------------------------
        # 1. LANDING PAGE (1920x1080 dark mode, cursor sweep + smooth scroll)
        # ------------------------------------------------------------------
        if want("landing"):
            print("[capture] 1/12 Landing page...", flush=True)
            lctx = browser.new_context(
                viewport={"width": APP_W, "height": APP_H},
                device_scale_factor=1,
                color_scheme="dark",
            )
            lctx.add_init_script("localStorage.setItem('b2first_theme', 'dark'); document.documentElement.setAttribute('data-theme', 'dark');")
            lctx.add_init_script(CURSOR_INIT_JS)
            lpg = lctx.new_page()
            lpg.goto(url, wait_until="networkidle")
            lpg.evaluate(f"document.documentElement.setAttribute('data-theme', 'dark'); document.documentElement.style.zoom = '{APP_ZOOM}';")
            lpg.wait_for_selector("h1", state="visible", timeout=15000)
            place_cursor(lpg, 580, 500)
            lpg.wait_for_timeout(300)
            rec = start_recording(lctx, lpg, APP_W, APP_H)
            lpg.wait_for_timeout(300)
            _smooth_move(lpg, 580, 500, 1340, 420, steps=22, step_ms=18)
            lpg.mouse.down()
            lpg.wait_for_timeout(90)
            lpg.mouse.up()
            lpg.wait_for_timeout(350)
            for s in range(1, 20):
                lpg.evaluate(f"window.scrollTo(0, {int(s * 20)})")
                lpg.wait_for_timeout(55)
            lpg.wait_for_timeout(850)
            meta["clips"]["landing"] = rec.stop_and_save("clip_landing.mp4")

        # ------------------------------------------------------------------
        # 2. WRITING: Typing/Pasting 147-word essay live (essay + cursor + Correct visible!)
        # ------------------------------------------------------------------
        if want("wr_type"):
            print("[capture] 2/12 Writing — typing 147-word essay...", flush=True)
            c, pg = open_app_clip(APP_W, APP_H, zoom=APP_ZOOM)
            pg.evaluate("showView('ia');")
            pg.select_option("#iaKind", "Essay")
            scroll_writing_form_into_frame(pg)
            ta_box = pg.locator("#iaText").bounding_box()
            btn_box = pg.locator("#iaSubmitBtn").bounding_box()
            start_cx = ta_box["x"] + 210
            start_cy = ta_box["y"] + 75
            words = DEMO_DRAFT.split(" ")
            # Seed opening sentence so essay input is visibly mid-composition right from frame 0
            pg.evaluate(
                """(val) => {
                    const ta = document.getElementById('iaText');
                    if (ta) {
                        ta.focus();
                        ta.value = val;
                        ta.dispatchEvent(new Event('input', {bubbles: true}));
                    }
                }""",
                " ".join(words[:18]),
            )
            place_cursor(pg, start_cx, start_cy)
            pg.wait_for_timeout(100)
            rec = start_recording(c, pg, APP_W, APP_H)
            # Immediate click ripple + crisp live typing stream synchronized with the 0->147w HUD counter!
            pg.evaluate("window.__demoSpawnRipple && window.__demoSpawnRipple(false)")
            cur_x, cur_y = start_cx, start_cy
            chunks = [38, 62, 84, 106, 126, 139, len(words)]
            for idx_c, wi in enumerate(chunks):
                txt_so_far = DEMO_DRAFT if wi == len(words) else " ".join(words[:wi])
                pg.evaluate(
                    """(val) => {
                        const ta = document.getElementById('iaText');
                        if (ta) {
                            ta.focus();
                            ta.value = val;
                            ta.dispatchEvent(new Event('input', {bubbles: true}));
                            ta.scrollTop = ta.scrollHeight;
                        }
                    }""",
                    txt_so_far,
                )
                # Keep the large high-contrast cursor visibly gliding across the essay as it types
                nxt_x = ta_box["x"] + 220 + (idx_c % 3) * 195
                nxt_y = ta_box["y"] + 88 + min(ta_box["height"] - 120, idx_c * 34)
                _smooth_move(pg, cur_x, cur_y, nxt_x, nxt_y, steps=6, step_ms=14)
                cur_x, cur_y = nxt_x, nxt_y
                pg.wait_for_timeout(120)
            pg.wait_for_function("() => (document.getElementById('iaWordCount')?.innerText || '').trim() === '147'", timeout=10000)
            # Glide cursor toward 'Correct it' so essay + cursor + Correct button are all unmistakable
            _smooth_move(pg, cur_x, cur_y, btn_box["x"] + btn_box["width"] * 0.5 + 140, btn_box["y"] - 48, steps=12, step_ms=15)
            pg.wait_for_timeout(450)
            wc_text = pg.locator("#iaWordCount").inner_text().strip()
            print(f"[capture] Live Writing word count rendered: {wc_text}", flush=True)
            meta["writing_word_count"] = wc_text
            meta["clips"]["wr_type"] = rec.stop_and_save("clip_wr_type.mp4")

        if only_set == {"wr_type"}:
            browser.close()
            with open(META_PATH, "w", encoding="utf-8") as fh:
                json.dump(meta, fh, indent=2)
            print(f"[capture] Updated wr_type clip -> {META_PATH}", flush=True)
            return

        # ------------------------------------------------------------------
        # 3. WRITING: Click "Correct it" + Real #iaLoading skeleton state
        # ------------------------------------------------------------------
        print("[capture] 3/12 Writing — Click Correct + Loading state...", flush=True)
        c, pg = open_app_clip(APP_W, APP_H, zoom=APP_ZOOM)
        install_writing_mock(pg, delay_ms=1550)
        pg.evaluate("showView('ia');")
        pg.select_option("#iaKind", "Essay")
        pg.fill("#iaText", DEMO_DRAFT)
        pg.wait_for_function("() => (document.getElementById('iaWordCount')?.innerText || '').trim() === '147'", timeout=10000)
        scroll_writing_form_into_frame(pg)
        btn_box = pg.locator("#iaSubmitBtn").bounding_box()
        meta["boxes"]["ia_submit"] = _bbox_px(pg, "#iaSubmitBtn", scale=1.0)
        sx = btn_box["x"] + 280
        sy = max(210, btn_box["y"] - 140)
        place_cursor(pg, sx, sy)
        pg.wait_for_timeout(120)
        rec = start_recording(c, pg, APP_W, APP_H)
        pg.wait_for_timeout(180)
        _smooth_move(
            pg,
            sx, sy,
            btn_box["x"] + btn_box["width"] / 2, btn_box["y"] + btn_box["height"] / 2,
            steps=18, step_ms=18,
        )
        pg.wait_for_timeout(180)
        pg.click("#iaSubmitBtn")
        pg.wait_for_selector("#iaLoading", state="visible", timeout=5000)
        # Hold right on the live #iaLoading shimmer skeleton for 1.35s before stopping!
        pg.wait_for_timeout(1350)
        meta["clips"]["wr_load"] = rec.stop_and_save("clip_wr_load.mp4")

        # ------------------------------------------------------------------
        # 4. WRITING: 4 Cambridge Band Scores (17/20)
        # ------------------------------------------------------------------
        print("[capture] 4/12 Writing — 4 Cambridge bands (17/20)...", flush=True)
        c, pg = open_app_clip(APP_W, APP_H, zoom=APP_ZOOM)
        install_writing_mock(pg, delay_ms=0)
        pg.evaluate("showView('ia');")
        pg.select_option("#iaKind", "Essay")
        pg.fill("#iaText", DEMO_DRAFT)
        pg.click("#iaSubmitBtn")
        pg.wait_for_selector("#iaResult", state="visible", timeout=15000)
        pg.wait_for_function(
            "() => (document.getElementById('iaTotalBadge')?.innerText || '').includes('17') && "
            "document.querySelectorAll('#iaBandsGrid > *').length >= 4",
            timeout=15000,
        )
        pg.evaluate("""() => {
            const q = document.getElementById('iaQuota'); if (q) q.style.display = 'none';
            const d = document.getElementById('iaQuotesDetails'); if (d) d.open = true;
            const r = document.getElementById('iaResult');
            if (r) {
                const top = r.getBoundingClientRect().top + window.scrollY - 22;
                window.scrollTo({top: Math.max(0, top), behavior: 'instant'});
            }
        }""")
        pg.wait_for_timeout(350)
        meta["boxes"]["writing_total"] = _bbox_px(pg, "#iaTotalBadge", scale=1.0)
        meta["boxes"]["writing_bands"] = _bbox_px(pg, "#iaBandsGrid", scale=1.0)
        bands_box = pg.locator("#iaBandsGrid").bounding_box()
        if bands_box:
            place_cursor(pg, bands_box["x"] + 120, bands_box["y"] + 80)
        rec = start_recording(c, pg, APP_W, APP_H)
        if bands_box:
            pg.wait_for_timeout(350)
            _smooth_move(
                pg,
                bands_box["x"] + 120, bands_box["y"] + 80,
                bands_box["x"] + bands_box["width"] - 220, bands_box["y"] + bands_box["height"] - 50,
                steps=30, step_ms=32,
            )
        pg.wait_for_timeout(2400)
        meta["clips"]["wr_bands"] = rec.stop_and_save("clip_wr_bands.mp4")

        # ------------------------------------------------------------------
        # 5. WRITING: Quoted-Sentence Highlight (Student Quotes expanded)
        # ------------------------------------------------------------------
        print("[capture] 5/12 Writing — Student Quotes highlight...", flush=True)
        c, pg = open_app_clip(APP_W, APP_H, zoom=APP_ZOOM)
        install_writing_mock(pg, delay_ms=0)
        pg.evaluate("showView('ia');")
        pg.select_option("#iaKind", "Essay")
        pg.fill("#iaText", DEMO_DRAFT)
        pg.click("#iaSubmitBtn")
        pg.wait_for_selector("#iaResult", state="visible", timeout=15000)
        pg.evaluate("""() => {
            const q = document.getElementById('iaQuota'); if (q) q.style.display = 'none';
            const d = document.getElementById('iaQuotesDetails'); if (d) d.open = true;
            if (d) {
                const top = d.getBoundingClientRect().top + window.scrollY - 190;
                window.scrollTo({top: Math.max(0, top), behavior: 'instant'});
            }
        }""")
        pg.wait_for_selector("#iaQuotesList > div:nth-child(4) i", state="visible", timeout=10000)
        pg.wait_for_timeout(350)
        meta["boxes"]["writing_quotes"] = _bbox_px(pg, "#iaQuotesDetails", scale=1.0)
        meta["boxes"]["writing_quote_lang"] = _bbox_px(pg, "#iaQuotesList > div:nth-child(4) i", scale=1.0)
        q_box = pg.locator("#iaQuotesList > div:nth-child(4) i").bounding_box()
        if q_box:
            place_cursor(pg, q_box["x"] - 16, q_box["y"] + q_box["height"] / 2)
        rec = start_recording(c, pg, APP_W, APP_H)
        if q_box:
            pg.wait_for_timeout(320)
            _smooth_move(
                pg,
                q_box["x"] - 16, q_box["y"] + q_box["height"] / 2,
                q_box["x"] + q_box["width"] + 16, q_box["y"] + q_box["height"] / 2,
                steps=28, step_ms=30,
            )
        pg.wait_for_timeout(2100)
        meta["clips"]["wr_quotes"] = rec.stop_and_save("clip_wr_quotes.mp4")

        # ------------------------------------------------------------------
        # 6. WRITING: 3 Improved Sentences (Rewrites)
        # ------------------------------------------------------------------
        print("[capture] 6/12 Writing — 3 Improved sentences...", flush=True)
        c, pg = open_app_clip(APP_W, APP_H, zoom=APP_ZOOM)
        install_writing_mock(pg, delay_ms=0)
        pg.evaluate("showView('ia');")
        pg.select_option("#iaKind", "Essay")
        pg.fill("#iaText", DEMO_DRAFT)
        pg.click("#iaSubmitBtn")
        pg.wait_for_selector("#iaResult", state="visible", timeout=15000)
        pg.wait_for_function("() => document.querySelectorAll('#iaRewriteList li').length >= 3", timeout=10000)
        pg.evaluate("""() => {
            const q = document.getElementById('iaQuota'); if (q) q.style.display = 'none';
            const rw = document.getElementById('iaRewriteList');
            if (rw) {
                const top = rw.getBoundingClientRect().top + window.scrollY - 260;
                window.scrollTo({top: Math.max(0, top), behavior: 'instant'});
            }
        }""")
        pg.wait_for_timeout(350)
        rw_box = pg.locator("#iaRewriteList").bounding_box()
        if rw_box:
            place_cursor(pg, rw_box["x"] + 90, rw_box["y"] + 25)
        rec = start_recording(c, pg, APP_W, APP_H)
        if rw_box:
            pg.wait_for_timeout(250)
            _smooth_move(
                pg,
                rw_box["x"] + 90, rw_box["y"] + 25,
                rw_box["x"] + 420, rw_box["y"] + rw_box["height"] - 18,
                steps=24, step_ms=28,
            )
        pg.wait_for_timeout(1600)
        meta["clips"]["wr_rewrites"] = rec.stop_and_save("clip_wr_rewrites.mp4")

        # ------------------------------------------------------------------
        # 7. SPEAKING: Catalog -> cursor glides to Part 2 & clicks with ripple
        # ------------------------------------------------------------------
        print("[capture] 7/12 Speaking — Catalog + click Part 2...", flush=True)
        part2_sel = '.spk3-exam-card[data-test-id="01"] .spk3-chip[data-part="2"]'
        c, pg = open_app_clip(APP_W, APP_H, zoom=1.25, force_spk3d=False)
        pg.evaluate("openSpeakingExam()")
        pg.wait_for_selector("#speakingOverlay.is-open")
        pg.wait_for_selector("#speakingCatalogGrid .spk3-exam-card")
        pg.locator(part2_sel).scroll_into_view_if_needed()
        pg.wait_for_timeout(400)
        p2_box = pg.locator(part2_sel).bounding_box()
        place_cursor(pg, 980, 320)
        rec = start_recording(c, pg, APP_W, APP_H)
        pg.wait_for_timeout(550)
        _smooth_move(
            pg, 980, 320,
            p2_box["x"] + p2_box["width"] / 2, p2_box["y"] + p2_box["height"] / 2,
            steps=22, step_ms=24,
        )
        pg.wait_for_timeout(260)
        pg.mouse.down()
        pg.wait_for_timeout(100)
        pg.mouse.up()
        pg.wait_for_timeout(900)
        meta["clips"]["spk_cat"] = rec.stop_and_save("clip_spk_cat.mp4")

        # ------------------------------------------------------------------
        # 8. SPEAKING: Part 2 Classic Exam Desk -> cursor clicks "3D room"
        # ------------------------------------------------------------------
        print("[capture] 8/12 Speaking — Classic Part 2 desk + click 3D room...", flush=True)
        c, pg = open_app_clip(APP_W, APP_H, zoom=1.25, force_spk3d=False)
        pg.evaluate("openSpeakingExam()")
        pg.wait_for_selector("#speakingCatalogGrid .spk3-exam-card")
        pg.evaluate("(s) => document.querySelector(s).click()", part2_sel)
        pg.wait_for_selector("#speakingViewExam.is-active")
        _wait_mic(pg)
        _hold_mic(pg, "My name is Alex", hold_ms=220)
        _wait_mic(pg)
        _hold_mic(pg, "I live in Madrid", hold_ms=220)
        _wait_mic(pg)
        pg.wait_for_selector("#speakingPhotos:not([hidden])", timeout=15000)
        pg.wait_for_timeout(450)
        ph_box = pg.locator("#speakingPhotos").bounding_box()
        b3d = pg.locator("#speaking3dBtn").bounding_box()
        if ph_box:
            place_cursor(pg, ph_box["x"] + 160, ph_box["y"] + 190)
        rec = start_recording(c, pg, APP_W, APP_H)
        if ph_box:
            pg.wait_for_timeout(350)
            _smooth_move(pg, ph_box["x"] + 160, ph_box["y"] + 190, ph_box["x"] + ph_box["width"] - 160, ph_box["y"] + 190, steps=18, step_ms=22)
        pg.wait_for_timeout(650)
        if b3d:
            _smooth_move(
                pg,
                (ph_box["x"] + ph_box["width"] - 160) if ph_box else 960,
                (ph_box["y"] + 190) if ph_box else 500,
                b3d["x"] + b3d["width"] / 2, b3d["y"] + b3d["height"] / 2,
                steps=18, step_ms=20,
            )
            pg.wait_for_timeout(200)
            pg.mouse.down()
            pg.wait_for_timeout(100)
            pg.mouse.up()
        pg.wait_for_timeout(450)
        meta["clips"]["spk_classic"] = rec.stop_and_save("clip_spk_classic.mp4")

        # ------------------------------------------------------------------
        # 9. SPEAKING 3D EXAM ROOM: Part 2 photos on desk + live camera pan + Push-to-Talk!
        # ------------------------------------------------------------------
        print("[capture] 9/12 Speaking — Live 3D Exam Room (Part 2 + camera motion + PTT)...", flush=True)
        c, pg = open_app_clip(SPK3D_W, SPK3D_H, zoom=1.0, force_spk3d=False, record_video=True)
        pg.evaluate("openSpeakingExam()")
        pg.wait_for_selector("#speakingCatalogGrid .spk3-exam-card")
        pg.evaluate("(s) => document.querySelector(s).click()", part2_sel)
        pg.wait_for_selector("#speakingViewExam.is-active")
        # Complete intro in fast 2D mode FIRST so Part 2 photos are 100% active before opening 3D!
        _wait_mic(pg)
        _hold_mic(pg, "My name is Alex", hold_ms=240)
        _wait_mic(pg)
        _hold_mic(pg, "I live in Madrid", hold_ms=240)
        _wait_mic(pg)
        pg.wait_for_selector("#speakingPhotos:not([hidden])", timeout=15000)
        pg.wait_for_timeout(300)
        # NOW toggle into the 3D exam room with Part 2 photos already on the table!
        pg.evaluate("document.getElementById('speaking3dBtn').click()")
        pg.wait_for_selector("#speaking3dStage canvas", timeout=45000)
        pg.wait_for_timeout(5200)
        print("[capture] 3D Part 2 room live — running smooth camera look-around + PTT...", flush=True)
        pg.evaluate("""() => new Promise((resolve) => {
            const cv = document.querySelector('#speaking3dStage canvas');
            if (!cv) { resolve(); return; }
            const r = cv.getBoundingClientRect();
            const sx = r.left + r.width * 0.52;
            const sy = r.top + r.height * 0.44;
            const fire = (type, x, y, buttons) => {
                cv.dispatchEvent(new PointerEvent(type, {
                    bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse',
                    isPrimary: true, clientX: x, clientY: y, button: 0, buttons
                }));
            };
            fire('pointerdown', sx, sy, 1);
            const t0 = performance.now();
            const dur = 3200;
            const step = (now) => {
                const u = Math.min(1, (now - t0) / dur);
                let dx, dy;
                if (u < 0.36) {
                    const p = u / 0.36; const e = p * p * (3 - 2 * p);
                    dx = 165 * e; dy = -16 * e;
                } else if (u < 0.76) {
                    const p = (u - 0.36) / 0.40; const e = p * p * (3 - 2 * p);
                    dx = 165 - 265 * e; dy = -16 + 44 * e;
                } else {
                    const p = (u - 0.76) / 0.24; const e = p * p * (3 - 2 * p);
                    dx = -100 + 110 * e; dy = 28 - 22 * e;
                }
                fire('pointermove', sx + dx, sy + dy, 1);
                if (u < 1) requestAnimationFrame(step);
                else {
                    fire('pointerup', sx + dx, sy + dy, 0);
                    resolve();
                }
            };
            requestAnimationFrame(step);
        })""")
        pg.wait_for_timeout(400)
        pg.evaluate("""() => {
            window.__SPK_TEST_AUDIO_STUB__ = true;
            window.__SPK_TEST_TRANSCRIPT_FN__ = () =>
                'Both photographs show people helping each other in very different everyday situations. ' +
                'In the first picture, a teammate is supporting an injured football player on the pitch, ' +
                'whereas in the second photograph a police officer is giving directions to a pedestrian.';
        }""")
        mic_box = pg.locator("#speakingMicBtn").bounding_box()
        if mic_box:
            mx, my = mic_box["x"] + mic_box["width"] / 2, mic_box["y"] + mic_box["height"] / 2
            place_cursor(pg, mx, my)
            pg.mouse.down()
            for _ in range(5):
                pg.evaluate("window.__demoSpawnRipple && window.__demoSpawnRipple(true)")
                pg.wait_for_timeout(420)
            pg.mouse.up()
        pg.wait_for_timeout(2600)
        vid_3d = pg.video
        c.close()
        raw_3d = vid_3d.path()
        dest_3d = os.path.join(CLIPS_DIR, "clip_spk_3d.webm")
        if os.path.exists(dest_3d):
            os.remove(dest_3d)
        shutil.move(raw_3d, dest_3d)
        dur_3d = ffprobe_duration(dest_3d)
        # Detect exact onset of the warm beige/wood 3D room (vs dark 2D UI) so zero setup frames leak in!
        pts_3d_res = run_cmd([
            "ffprobe", "-v", "error", "-select_streams", "v:0",
            "-show_entries", "frame=pts_time", "-of", "csv=p=0", dest_3d,
        ])
        pts_3d = [float(ln.strip()) for ln in pts_3d_res.stdout.splitlines() if ln.strip()]
        scan_3d = subprocess.run([
            "ffmpeg", "-v", "error", "-i", dest_3d,
            "-vf", "scale=64:36", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
        ], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        n_3d = len(scan_3d.stdout) // (64 * 36 * 3)
        start_3d = max(0.0, dur_3d - 3.5)
        if n_3d > 0:
            arr_3d = np.frombuffer(scan_3d.stdout[: n_3d * 64 * 36 * 3], dtype=np.uint8).reshape(n_3d, 36, 64, 3)
            # Upper-middle room walls & window region: rows 6..24, cols 8..56
            roi = arr_3d[:, 6:24, 8:56, :].mean(axis=(1, 2))
            is_3d = (roi[:, 0] > 78) & ((roi[:, 0] - roi[:, 2]) > 6)
            idxs_3d = np.where(is_3d)[0]
            if len(idxs_3d) > 0:
                f_idx = min(n_3d - 1, int(idxs_3d[0]) + 4)
                start_3d = round(pts_3d[f_idx] if f_idx < len(pts_3d) else f_idx / 25.0, 3)
        print(f"[capture] clip_spk_3d.webm: {dur_3d:.2f}s (3D room onset start={start_3d:.2f}s, clean={dur_3d - start_3d:.2f}s)", flush=True)
        meta["clips"]["spk_3d"] = {"path": dest_3d, "duration": round(dur_3d, 3), "start": start_3d}

        # ------------------------------------------------------------------
        # 10. TODAY ADAPTIVE PLAN (explicitly re-seeded + populated session card!)
        # ------------------------------------------------------------------
        print("[capture] 10/12 Today adaptive plan...", flush=True)
        _put_doc(url, user, rich_demo_doc())
        c, pg = open_app_clip(APP_W, APP_H, zoom=APP_ZOOM)
        pg.evaluate("showView('hoy'); window.scrollTo(0, 0);")
        pg.wait_for_function("""() => {
            const v = document.getElementById('v-hoy');
            const card = document.getElementById('todaySession');
            const nxt = document.getElementById('todayNextValue');
            const cyc = document.getElementById('todayCycleValue');
            if (!v || !v.classList.contains('active') || !card) return false;
            const txt = (card.innerText || '').trim();
            return (
                txt.length > 40 &&
                txt.includes('min') &&
                txt.includes('Start session') &&
                !txt.includes('Rest day') &&
                ((nxt?.innerText || '').trim().length > 5) &&
                ((cyc?.innerText || '').trim().length > 5)
            );
        }""", timeout=15000)
        today_summary = pg.evaluate("document.getElementById('todaySession')?.innerText.replace(/\\s+/g, ' ').trim()")
        print(f"[capture] Today session hydrated: {today_summary[:110]}", flush=True)
        place_cursor(pg, 480, 420)
        pg.wait_for_timeout(200)
        rec = start_recording(c, pg, APP_W, APP_H)
        pg.wait_for_timeout(320)
        _smooth_move(pg, 480, 420, 1140, 520, steps=24, step_ms=24)
        pg.mouse.down()
        pg.wait_for_timeout(80)
        pg.mouse.up()
        pg.wait_for_timeout(500)
        for s in range(1, 14):
            pg.evaluate(f"window.scrollTo(0, {int(s * 16)})")
            pg.wait_for_timeout(55)
        pg.wait_for_timeout(1200)
        meta["clips"]["today"] = rec.stop_and_save("clip_today.mp4")

        # ------------------------------------------------------------------
        # 11. 65-SOURCE PRACTICE LIBRARY (zero onboarding modal!)
        # ------------------------------------------------------------------
        print("[capture] 11/12 65-source Practice Library...", flush=True)
        c, pg = open_app_clip(APP_W, APP_H, zoom=APP_ZOOM)
        pg.evaluate("""() => {
            openPracticeLibrary({paper:'all'});
            const pc = document.getElementById('practicePartChooser');
            const pi = document.getElementById('practiceIntents');
            if (pc) pc.style.display = 'none';
            if (pi) pi.style.display = 'none';
            const card = document.getElementById('practiceLibraryCard');
            if (card) card.hidden = false;
            renderExercisesLibrary('practice');
            window.scrollTo(0, 0);
        }""")
        pg.wait_for_function("""() => {
            const card = document.getElementById('practiceLibraryCard');
            const cnt = document.getElementById('pracLibCount');
            return card && !card.hidden && cnt && (cnt.innerText || '').includes('65') && (card.innerText || '').length > 300;
        }""", timeout=15000)
        pg.wait_for_timeout(250)
        lib_count = pg.evaluate("document.getElementById('pracLibCount')?.innerText || ''")
        meta["library_count"] = lib_count
        print(f"[capture] Practice library badge rendered: {lib_count}", flush=True)
        place_cursor(pg, 460, 340)
        rec = start_recording(c, pg, APP_W, APP_H)
        pg.wait_for_timeout(320)
        _smooth_move(pg, 460, 340, 920, 520, steps=18, step_ms=20)
        pg.mouse.down()
        pg.wait_for_timeout(80)
        pg.mouse.up()
        for s in range(1, 30):
            pg.evaluate(f"window.scrollTo(0, {int(s * 28)})")
            pg.wait_for_timeout(60)
        pg.wait_for_timeout(900)
        meta["clips"]["library"] = rec.stop_and_save("clip_library.mp4")

        # ------------------------------------------------------------------
        # 12. PROGRESS CHARTS (explicitly re-seeded + non-zero stats + Evolution SVG!)
        # ------------------------------------------------------------------
        print("[capture] 12/12 Progress charts (Evolution crossing Grade A)...", flush=True)
        _put_doc(url, user, rich_demo_doc())
        c, pg = open_app_clip(APP_W, APP_H, zoom=APP_ZOOM)
        pg.evaluate("showView('prog'); window.scrollTo(0, 0);")
        pg.wait_for_function("""() => {
            const v = document.getElementById('v-prog');
            const empty = document.getElementById('progChartsEmpty');
            const kpis = document.getElementById('pgKpis');
            const skills = document.getElementById('pgSkills');
            const svg = document.querySelector('#gEvol svg');
            if (!v || !v.classList.contains('active') || !svg || !kpis || !skills) return false;
            const emptyHidden = !empty || getComputedStyle(empty).display === 'none';
            const kpiTxt = (kpis.innerText || '').trim();
            const skillTxt = (skills.innerText || '').trim();
            const svgShapes = svg.querySelectorAll('path, polyline, circle, line').length;
            return (
                emptyHidden &&
                kpiTxt.includes('%') &&
                !/\\b0\\s*\\/\\s*10\\b/.test(kpiTxt) &&
                !kpiTxt.includes('no scored sessions') &&
                (skillTxt.match(/%/g) || []).length >= 4 &&
                svgShapes >= 10
            );
        }""", timeout=15000)
        prog_kpis = pg.evaluate("document.getElementById('pgKpis')?.innerText.replace(/\\s+/g, ' ').trim()")
        print(f"[capture] Progress KPIs hydrated: {prog_kpis}", flush=True)
        pg.evaluate("const g = document.getElementById('gEvol'); if (g) g.scrollIntoView({block:'center', behavior:'instant'});")
        pg.wait_for_timeout(350)
        meta["boxes"]["prog_evol"] = _bbox_px(pg, "#gEvol", scale=1.0)
        ev_box = pg.locator("#gEvol").bounding_box()
        if ev_box:
            place_cursor(pg, ev_box["x"] + 90, ev_box["y"] + ev_box["height"] * 0.72)
        rec = start_recording(c, pg, APP_W, APP_H)
        if ev_box:
            pg.wait_for_timeout(280)
            _smooth_move(
                pg,
                ev_box["x"] + 90, ev_box["y"] + ev_box["height"] * 0.72,
                ev_box["x"] + ev_box["width"] - 90, ev_box["y"] + ev_box["height"] * 0.22,
                steps=32, step_ms=28,
            )
        pg.wait_for_timeout(1600)
        meta["clips"]["progress"] = rec.stop_and_save("clip_progress.mp4")

        browser.close()

    with open(META_PATH, "w", encoding="utf-8") as fh:
        json.dump(meta, fh, indent=2)
    print(f"[capture] All 12 live 1080p clips saved -> {META_PATH}", flush=True)


# =============================================================================
# STAGE 2: ENERGETIC BRITISH VOICEOVER + 120 BPM BEAT UNDERSCORE + SFX + DUCKING
# =============================================================================

async def _synth_vo_segments():
    import edge_tts

    items = []
    for seg in VO_SCRIPT:
        mp3_path = os.path.join(AUDIO_DIR, f"{seg['id']}.mp3")
        wav_path = os.path.join(AUDIO_DIR, f"{seg['id']}.wav")
        comm = edge_tts.Communicate(seg["text"], voice=VOICE, rate=VOICE_RATE, pitch=VOICE_PITCH)
        await comm.save(mp3_path)
        run_cmd([
            "ffmpeg", "-y", "-i", mp3_path,
            "-af", (
                "silenceremove=start_periods=1:start_silence=0.05:start_threshold=-45dB,"
                "areverse,silenceremove=start_periods=1:start_silence=0.05:start_threshold=-45dB,areverse,"
                "highpass=f=90,equalizer=f=3200:t=q:w=1.2:g=2.5,"
                "acompressor=threshold=-16dB:ratio=3:attack=10:release=100,"
                "loudnorm=I=-15:TP=-1.5:LRA=7"
            ),
            "-ar", "48000", "-ac", "2", wav_path,
        ])
        dur = ffprobe_duration(wav_path)
        items.append({**seg, "wav": wav_path, "duration": round(dur, 3)})
        print(f"[audio] VO {seg['id']}: {dur:.2f}s (target start {seg['start']:.2f}s)", flush=True)
    return items


def _read_wav_stereo_f32(path):
    with wave.open(path, "rb") as wf:
        assert wf.getnchannels() == 2 and wf.getsampwidth() == 2 and wf.getframerate() == 48000
        raw = wf.readframes(wf.getnframes())
    arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    return arr.reshape(-1, 2)


def _write_wav_stereo_f32(path, stereo):
    clipped = np.clip(stereo, -0.98, 0.98)
    pcm = (clipped * 32767.0).astype(np.int16)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(48000)
        wf.writeframes(pcm.tobytes())


def _synth_beat_underscore(total_sec, sr=48000):
    """Original 120 BPM modern Apple/Linear launch-film electronic groove (zero copyrighted music)."""
    n = int(round(total_sec * sr))
    t = np.arange(n, dtype=np.float32) / sr
    mix_l = np.zeros(n, dtype=np.float32)
    mix_r = np.zeros(n, dtype=np.float32)

    rng = np.random.default_rng(2026)

    # Progression in F minor (2 bars = 4.0s per chord): Fm9 -> DbMaj7 -> AbMaj7 -> Eb6
    # Bass roots (Hz) and chord tones (Hz)
    prog = [
        (43.65, [174.61, 207.65, 261.63, 311.13, 392.00]),  # Fm9
        (34.65, [138.59, 174.61, 207.65, 261.63, 311.13]),  # DbMaj7
        (51.91, [207.65, 261.63, 311.13, 392.00, 466.16]),  # AbMaj7
        (38.89, [155.56, 196.00, 233.08, 261.63, 311.13]),  # Eb6
    ]
    chord_dur = 4.0  # 2 bars at 120 BPM

    # Sidechain pump envelope (ducks slightly on every quarter-note kick beat)
    beat_phase = (t % BEAT_S) / BEAT_S
    sc_pump = 0.42 + 0.58 * np.minimum(1.0, beat_phase * 2.4) ** 0.7

    # 1. Warm Punchy Sub-Bass + Subtle Octave Saw Pulse
    bass_sig = np.zeros(n, dtype=np.float32)
    pad_l = np.zeros(n, dtype=np.float32)
    pad_r = np.zeros(n, dtype=np.float32)

    n_chords = int(math.ceil(total_sec / chord_dur))
    for ci in range(n_chords):
        s0 = int(ci * chord_dur * sr)
        s1 = min(n, int((ci + 1) * chord_dur * sr))
        if s0 >= n:
            break
        tc = t[s0:s1]
        lt = tc - ci * chord_dur
        root, notes = prog[ci % len(prog)]

        # Smooth chord envelope (gentle crossfade edges)
        c_env = np.minimum(1.0, lt / 0.08) * np.minimum(1.0, np.maximum(0.0, (chord_dur - lt) / 0.12))

        # Bass: fundamental + warm 2nd harmonic + gentle 8th-note groove bounce
        sub_groove = 0.65 + 0.35 * np.exp(-((lt % 0.25) / 0.14))
        b = (
            0.72 * np.sin(2.0 * np.pi * root * tc)
            + 0.24 * np.sin(2.0 * np.pi * (root * 2.0) * tc)
            + 0.08 * np.sin(2.0 * np.pi * (root * 3.0) * tc)
        ) * c_env * sub_groove
        bass_sig[s0:s1] += b

        # Wide modern dark glass pad (soft detuned stereo shimmer)
        for j, freq in enumerate(notes):
            w = 0.16 if j < 3 else 0.10
            pad_l[s0:s1] += w * np.sin(2.0 * np.pi * freq * tc + j * 0.6) * c_env
            pad_r[s0:s1] += w * np.sin(2.0 * np.pi * (freq * 1.0032) * tc + j * 1.1) * c_env

    # 2. 16th-note Glassy Arpeggiated Plucks (driving Linear/Vercel momentum!)
    step_s = BEAT_S / 4.0  # 0.125s = 16th note
    arp_pattern = [0, 2, 4, 2, 1, 3, 4, 2, 0, 2, 3, 4, 2, 1, 3, 0]
    arp_l = np.zeros(n, dtype=np.float32)
    arp_r = np.zeros(n, dtype=np.float32)
    n_steps = int(total_sec / step_s)
    for si in range(n_steps):
        st_time = si * step_s
        if st_time >= 50.5:  # Clean open chord tail for closing CTA
            break
        # Light sparse pulse in 0..4s cold open, full driving arp from 4.0s onward
        if st_time < 4.0 and (si % 2 == 1):
            continue
        ci = int(st_time / chord_dur) % len(prog)
        notes = prog[ci][1]
        freq = notes[arp_pattern[si % len(arp_pattern)]] * (2.0 if (si % 8 in (2, 6)) else 1.0)
        s0 = int(st_time * sr)
        dur_n = min(int(0.24 * sr), n - s0)
        if dur_n <= 0:
            break
        tt = np.arange(dur_n, dtype=np.float32) / sr
        env = np.exp(-tt * 15.5) * (1.0 - np.exp(-tt * 420.0))
        tone = (np.sin(2.0 * np.pi * freq * tt) + 0.28 * np.sin(2.0 * np.pi * freq * 2.0 * tt)) * env
        vel = 0.15 if (si % 4 == 0) else (0.10 if (si % 2 == 0) else 0.065)
        if st_time < 4.0:
            vel *= 0.65
        pan = 0.5 + 0.32 * math.sin(si * 0.9)
        arp_l[s0:s0 + dur_n] += tone * vel * (1.0 - pan)
        arp_r[s0:s0 + dur_n] += tone * vel * pan

    # 3. Tight Modern Drum Kit (Kick + Snare/Clap + Crisp 16th Hats)
    drums_l = np.zeros(n, dtype=np.float32)
    drums_r = np.zeros(n, dtype=np.float32)

    def add_kick(t_hit, amp=0.52):
        s0 = int(t_hit * sr)
        dur_n = min(int(0.18 * sr), n - s0)
        if dur_n <= 0 or s0 < 0:
            return
        tt = np.arange(dur_n, dtype=np.float32) / sr
        # Pitch sweep 155 Hz -> 44 Hz
        phase = 2.0 * np.pi * (44.0 * tt + (111.0 / 28.0) * (1.0 - np.exp(-28.0 * tt)))
        body = np.sin(phase) * np.exp(-tt * 18.0)
        click = np.sin(2.0 * np.pi * 1650.0 * tt) * np.exp(-tt * 220.0) * 0.25
        k = (body + click) * amp
        drums_l[s0:s0 + dur_n] += k
        drums_r[s0:s0 + dur_n] += k

    def add_clap(t_hit, amp=0.22):
        s0 = int(t_hit * sr)
        dur_n = min(int(0.14 * sr), n - s0)
        if dur_n <= 0 or s0 < 0:
            return
        tt = np.arange(dur_n, dtype=np.float32) / sr
        noise = rng.standard_normal(dur_n).astype(np.float32)
        # Simple high-pass via 1st difference
        hp = np.diff(noise, prepend=0.0)
        # Double-burst modern clap envelope
        env = np.exp(-tt * 26.0) * (1.0 + 0.55 * np.exp(-((tt - 0.014) / 0.006) ** 2))
        body = np.sin(2.0 * np.pi * 195.0 * tt) * np.exp(-tt * 38.0) * 0.45
        sig = (hp * 0.45 * env + body) * amp
        drums_l[s0:s0 + dur_n] += sig * 0.96
        drums_r[s0:s0 + dur_n] += sig * 1.04

    def add_hat(t_hit, amp=0.09, open_hat=False):
        s0 = int(t_hit * sr)
        dur_n = min(int((0.11 if open_hat else 0.045) * sr), n - s0)
        if dur_n <= 0 or s0 < 0:
            return
        tt = np.arange(dur_n, dtype=np.float32) / sr
        noise = rng.standard_normal(dur_n).astype(np.float32)
        # Crisp bright metallic HPF (2nd diff)
        hp = np.diff(np.diff(noise, prepend=0.0), prepend=0.0) * 0.35
        env = np.exp(-tt * (24.0 if open_hat else 90.0))
        sig = hp * env * amp
        drums_l[s0:s0 + dur_n] += sig * (1.08 if open_hat else 0.92)
        drums_r[s0:s0 + dur_n] += sig * (0.92 if open_hat else 1.08)

    n_beats = int(total_sec / BEAT_S)
    for bi in range(n_beats):
        bt = bi * BEAT_S
        if bt >= 50.5:  # Beat stops cleanly on final CTA lockup!
            break
        in_bar = bi % 4
        # Cold open (0..4s): minimalist heartbeat pulse only
        if bt < 4.0:
            if in_bar in (0, 2):
                add_kick(bt, amp=0.34)
            add_hat(bt + 0.25, amp=0.05)
            continue

        # Driving launch groove (4.0s .. 50.5s)
        # Slight breathing drop right at 30.5s (3D room reveal) for 1 bar, then full groove returns
        soft_section = (30.5 <= bt < 32.5)
        k_amp = 0.36 if soft_section else 0.54
        add_kick(bt, amp=k_amp)
        if in_bar in (1, 3) and not soft_section:
            add_clap(bt, amp=0.22)
        # Crisp 16th-note hat groove
        add_hat(bt, amp=0.055)
        add_hat(bt + 0.125, amp=0.04)
        add_hat(bt + 0.25, amp=0.10, open_hat=(in_bar == 3 and not soft_section))
        add_hat(bt + 0.375, amp=0.05)

    # Energy envelope across the film (builds cleanly, blooms at montage, fades smoothly at end)
    energy = np.ones(n, dtype=np.float32)
    energy[t < 4.0] = 0.72
    energy[(t >= 36.5) & (t < 50.5)] = 1.12
    tail_mask = t >= 50.5
    energy[tail_mask] = np.exp(-(t[tail_mask] - 50.5) * 0.72)

    # Master fade in/out
    fade_in = np.minimum(1.0, t / 0.25)
    fade_out = np.minimum(1.0, np.maximum(0.0, (total_sec - t) / 1.2))
    env_all = energy * fade_in * fade_out

    mix_l = (bass_sig * 0.38 * sc_pump + pad_l * 0.22 * sc_pump + arp_l * 0.95 + drums_l * 0.75) * env_all
    mix_r = (bass_sig * 0.38 * sc_pump + pad_r * 0.22 * sc_pump + arp_r * 0.95 + drums_r * 0.75) * env_all
    return np.stack([mix_l, mix_r], axis=1).astype(np.float32)


def _synth_sfx_track(total_sec, sr=48000):
    """Original synthesized launch-film SFX: whooshes, sub drops, tactile clicks, score ticks."""
    n = int(round(total_sec * sr))
    sfx_l = np.zeros(n, dtype=np.float32)
    sfx_r = np.zeros(n, dtype=np.float32)
    rng = np.random.default_rng(77)

    def add_whoosh(t_center, dur=0.34, amp=0.26, pan_dir=1.0):
        s0 = int((t_center - dur * 0.55) * sr)
        dur_n = int(dur * sr)
        if s0 < 0 or s0 + dur_n >= n:
            return
        tt = np.arange(dur_n, dtype=np.float32) / sr
        u = tt / dur
        # Filtered noise with bell envelope + sweeping tonal air whistle
        noise = rng.standard_normal(dur_n).astype(np.float32)
        # Moving-average smooth then subtract for bandpass feel
        k = np.ones(18, dtype=np.float32) / 18.0
        bp = np.convolve(noise, k, mode="same") - np.convolve(noise, np.ones(90, dtype=np.float32) / 90.0, mode="same")
        env = np.sin(np.pi * u) ** 1.8
        sweep_f = 220.0 + 780.0 * (u ** 1.6)
        tone = np.sin(2.0 * np.pi * np.cumsum(sweep_f) / sr) * 0.22
        sig = (bp * 1.4 + tone) * env * amp
        p = 0.5 + 0.38 * pan_dir * (2.0 * u - 1.0)
        sfx_l[s0:s0 + dur_n] += sig * (1.0 - p)
        sfx_r[s0:s0 + dur_n] += sig * p

    def add_sub_drop(t_hit, amp=0.45):
        s0 = int(t_hit * sr)
        dur_n = min(int(0.55 * sr), n - s0)
        if s0 < 0 or dur_n <= 0:
            return
        tt = np.arange(dur_n, dtype=np.float32) / sr
        f = 115.0 * np.exp(-tt * 6.5) + 36.0
        sig = np.sin(2.0 * np.pi * np.cumsum(f) / sr) * np.exp(-tt * 4.8) * amp
        sfx_l[s0:s0 + dur_n] += sig
        sfx_r[s0:s0 + dur_n] += sig

    def add_click(t_hit, pitch=1400.0, amp=0.28):
        s0 = int(t_hit * sr)
        dur_n = min(int(0.045 * sr), n - s0)
        if s0 < 0 or dur_n <= 0:
            return
        tt = np.arange(dur_n, dtype=np.float32) / sr
        sig = (
            np.sin(2.0 * np.pi * pitch * tt) * np.exp(-tt * 140.0)
            + 0.45 * np.sin(2.0 * np.pi * (pitch * 2.1) * tt) * np.exp(-tt * 240.0)
        ) * amp
        sfx_l[s0:s0 + dur_n] += sig
        sfx_r[s0:s0 + dur_n] += sig

    def add_chime(t_hit, freqs=(523.25, 659.25, 783.99, 1046.5), amp=0.14):
        s0 = int(t_hit * sr)
        dur_n = min(int(0.65 * sr), n - s0)
        if s0 < 0 or dur_n <= 0:
            return
        tt = np.arange(dur_n, dtype=np.float32) / sr
        sig = np.zeros(dur_n, dtype=np.float32)
        for i, f in enumerate(freqs):
            sig += np.sin(2.0 * np.pi * f * tt) * np.exp(-tt * (6.0 + i * 1.2))
        sig *= amp / len(freqs) * 2.0
        sfx_l[s0:s0 + dur_n] += sig
        sfx_r[s0:s0 + dur_n] += sig * 0.94

    def add_riser(t_start, dur=1.0, amp=0.20):
        s0 = int(t_start * sr)
        dur_n = min(int(dur * sr), n - s0)
        if s0 < 0 or dur_n <= 0:
            return
        tt = np.arange(dur_n, dtype=np.float32) / sr
        u = tt / dur
        noise = rng.standard_normal(dur_n).astype(np.float32)
        hp = np.diff(noise, prepend=0.0) * 0.45
        f = 180.0 * (2.0 ** (u * 2.8))
        tone = np.sin(2.0 * np.pi * np.cumsum(f) / sr) * 0.25
        sig = (hp * 0.6 + tone) * (u ** 2.2) * amp
        sfx_l[s0:s0 + dur_n] += sig
        sfx_r[s0:s0 + dur_n] += sig

    # Impact drops at key beat reveals
    for td in (0.02, 4.0, 15.0, 30.5, 50.5):
        add_sub_drop(td, amp=0.44 if td in (4.0, 50.5) else 0.34)

    # Punchy whooshes on transitions
    whoosh_times = [
        (2.0, 1.0), (6.0, -1.0), (8.5, 1.0), (10.0, -1.0),
        (13.0, 1.0), (18.5, -1.0), (21.5, 1.0), (23.5, -1.0),
        (25.0, 1.0), (27.5, -1.0), (36.5, 1.0), (38.0, -1.0),
        (40.5, 1.0), (43.0, -1.0), (45.5, 1.0), (48.0, -1.0),
    ]
    for wt, pd in whoosh_times:
        add_whoosh(wt, dur=0.30, amp=0.22, pan_dir=pd)

    # Tactile UI clicks synced to interactive moments
    # Essay rapid typing ticks
    for k in range(7):
        add_click(10.55 + k * 0.24, pitch=1250 + k * 55, amp=0.14)
    # Click "Correct it"
    add_click(13.55, pitch=1550, amp=0.34)
    # 4 Cambridge band ticks + 17/20 harmonic chime!
    for i, f in enumerate((880, 1046, 1175, 1318)):
        add_click(15.35 + i * 0.22, pitch=f, amp=0.20)
    add_chime(16.25, freqs=(587.33, 739.99, 880.0, 1174.66), amp=0.19)
    # Quoted sentence highlight chime
    add_chime(19.05, freqs=(659.25, 880.0), amp=0.12)
    # Speaking Part 2 click + 3D toggle click + Hold-to-speak mic tone
    add_click(26.65, pitch=1500, amp=0.30)
    add_click(29.80, pitch=1680, amp=0.32)
    add_chime(33.40, freqs=(523.25, 783.99), amp=0.14)
    # Rapid 4-way flash montage hits
    for fm in (48.0, 48.625, 49.25, 49.875):
        add_click(fm, pitch=1100, amp=0.24)
    # Swelling riser into closing CTA
    add_riser(49.55, dur=0.95, amp=0.22)
    add_chime(50.52, freqs=(349.23, 523.25, 659.25, 880.0), amp=0.22)

    return np.stack([sfx_l, sfx_r], axis=1).astype(np.float32)


def stage_audio():
    ensure_dirs()
    sr = 48000
    n = int(round(TOTAL_S * sr))
    vo_items = asyncio.run(_synth_vo_segments())

    # Assemble voiceover track with automatic non-overlap safeguard
    vo_buf = np.zeros((n, 2), dtype=np.float32)
    cursor_end = 0.0
    placed_captions = []
    vo_schedule = []

    for item in vo_items:
        arr = _read_wav_stereo_f32(item["wav"])
        start_s = max(item["start"], cursor_end + 0.14)
        dur_s = len(arr) / sr
        if start_s + dur_s > TOTAL_S - 0.6:
            start_s = max(cursor_end + 0.08, TOTAL_S - 0.6 - dur_s)
        s0 = int(round(start_s * sr))
        s1 = min(n, s0 + len(arr))
        vo_buf[s0:s1] += arr[: s1 - s0]
        cursor_end = start_s + dur_s
        vo_schedule.append({
            "id": item["id"],
            "start": round(start_s, 3),
            "end": round(cursor_end, 3),
            "duration": round(dur_s, 3),
        })
        for frac0, frac1, cap_txt in item["captions"]:
            placed_captions.append({
                "start": round(start_s + frac0 * dur_s, 3),
                "end": round(start_s + frac1 * dur_s, 3),
                "text": cap_txt,
            })

    print("[audio] Synthesizing 120 BPM beat-driven electronic underscore...", flush=True)
    music = _synth_beat_underscore(TOTAL_S, sr=sr)
    print("[audio] Synthesizing original SFX layer...", flush=True)
    sfx = _synth_sfx_track(TOTAL_S, sr=sr)

    # Smooth sidechain ducking envelope driven by voiceover RMS activity
    vo_mono = np.abs(vo_buf[:, 0]) + np.abs(vo_buf[:, 1])
    # Compute 25ms block RMS envelope, then upsample smoothly for crisp ducking
    hop = int(0.020 * sr)
    n_blocks = int(math.ceil(n / hop))
    pad_n = n_blocks * hop - n
    vo_pad = np.pad(vo_mono, (0, pad_n))
    blk = vo_pad.reshape(n_blocks, hop).mean(axis=1)
    active = (blk > 0.018).astype(np.float32)
    # Smooth attack (2 blocks = 40ms) and gentle release (11 blocks = 220ms)
    duck_blk = np.zeros(n_blocks, dtype=np.float32)
    cur = 0.0
    for i in range(n_blocks):
        target = active[i]
        if target > cur:
            cur = min(1.0, cur + 0.45)
        else:
            cur = max(0.0, cur - 0.09)
        duck_blk[i] = cur
    duck_env = np.repeat(duck_blk, hop)[:n]
    # Duck music cleanly by ~10.5 dB when VO is speaking (gain 1.0 -> 0.30)
    music_gain = (1.0 - 0.70 * duck_env)[:, None]

    master = vo_buf * 0.96 + music * 0.50 * music_gain + sfx * 0.85
    # Gentle soft limiter so peaks never clip
    master = np.tanh(master * 1.08) / math.tanh(1.08)

    raw_master = os.path.join(AUDIO_DIR, "master_raw.wav")
    final_master = os.path.join(AUDIO_DIR, "master_audio.wav")
    _write_wav_stereo_f32(raw_master, master)
    run_cmd([
        "ffmpeg", "-y", "-i", raw_master,
        "-af", "loudnorm=I=-14:TP=-1.0:LRA=9",
        "-ar", "48000", "-ac", "2", final_master,
    ], desc="Normalizing master audio to -14 LUFS")

    audio_meta = {
        "master_wav": final_master,
        "vo_schedule": vo_schedule,
        "captions": placed_captions,
    }
    with open(AUDIO_META_PATH, "w", encoding="utf-8") as fh:
        json.dump(audio_meta, fh, indent=2)
    print(f"[audio] Master audio ready -> {final_master} (last VO ends at {cursor_end:.2f}s)", flush=True)


# =============================================================================
# STAGE 3: MOTION GRAPHICS + LIVE VIDEO COMPOSITOR (1920x1080 @ 30fps)
# =============================================================================

_FONT_CACHE = {}


def get_font(size, kind="display"):
    from PIL import ImageFont
    key = (size, kind)
    if key not in _FONT_CACHE:
        path_map = {
            "display": FONT_DISPLAY,
            "body": FONT_BODY,
            "sans": FONT_SANS_FB,
            "sans_reg": FONT_SANS_REG_FB,
            "mono": FONT_MONO,
        }
        _FONT_CACHE[key] = ImageFont.truetype(path_map[kind], size)
    return _FONT_CACHE[key]


def ease_out_expo(u):
    u = max(0.0, min(1.0, u))
    return 1.0 if u >= 1.0 else 1.0 - (2.0 ** (-10.0 * u))


def ease_out_cubic(u):
    u = max(0.0, min(1.0, u))
    return 1.0 - (1.0 - u) ** 3


def ease_in_out_cubic(u):
    u = max(0.0, min(1.0, u))
    return 4 * u * u * u if u < 0.5 else 1 - ((-2 * u + 2) ** 3) / 2


def ease_out_back(u):
    u = max(0.0, min(1.0, u))
    c1 = 1.70158
    c3 = c1 + 1.0
    return 1.0 + c3 * ((u - 1.0) ** 3) + c1 * ((u - 1.0) ** 2)


class ClipBank:
    """Zero-bloat disk-backed np.memmap clip decoder (uses /tmp, keeps <=1 decoded window)."""

    def __init__(self, meta):
        self.meta = meta
        self.specs = {}
        self.mmaps = {}
        self.paths = {}
        self.order = []
        self.raw_dir = tempfile.mkdtemp(prefix="ft_demo_v2_")

    def register(self, key, clip_name, start_s, dur_s, fps=FPS):
        self.specs[key] = (clip_name, start_s, dur_s, fps)

    def _evict_all_except(self, keep_key=None):
        for old_k in list(self.order):
            if old_k == keep_key:
                continue
            self.order.remove(old_k)
            mm = self.mmaps.pop(old_k, None)
            if mm is not None:
                del mm
            p = self.paths.pop(old_k, None)
            if p and os.path.exists(p):
                try:
                    os.remove(p)
                except OSError:
                    pass

    def _decode(self, key):
        # Free previous temp raw file BEFORE decoding next so disk/tmp usage stays < 500 MB
        self._evict_all_except(keep_key=None)
        clip_name, start_s, dur_s, fps = self.specs[key]
        clip_info = self.meta["clips"][clip_name]
        path = clip_info["path"]
        clip_dur = clip_info["duration"]
        start_s = max(0.0, min(start_s, max(0.0, clip_dur - 0.15)))
        raw_path = os.path.join(self.raw_dir, f"{key}.rgb")
        cmd = [
            "ffmpeg", "-y", "-v", "error",
            "-ss", f"{start_s:.3f}",
            "-i", path,
            "-t", f"{dur_s + 0.10:.3f}",
            "-vf", f"fps={fps},scale={W}:{H}:flags=lanczos",
            "-f", "rawvideo", "-pix_fmt", "rgb24", raw_path,
        ]
        res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if res.returncode != 0 or not os.path.exists(raw_path):
            raise RuntimeError(f"Failed decoding {key}: {res.stderr.decode(errors='replace')[-400:]}")
        frame_bytes = W * H * 3
        avail = os.path.getsize(raw_path) // frame_bytes
        if avail <= 0:
            raise RuntimeError(f"Decoded 0 frames for {key} ({clip_name} @ {start_s:.2f}s)")
        mm = np.memmap(raw_path, dtype=np.uint8, mode="r", shape=(avail, H, W, 3))
        self.mmaps[key] = mm
        self.paths[key] = raw_path
        self.order.append(key)
        print(f"[render] Decoded memmap '{key}' ({clip_name} @ {start_s:.2f}s): {avail} frames", flush=True)
        return mm

    def get_array(self, key):
        if key not in self.mmaps:
            return self._decode(key)
        return self.mmaps[key]

    def length(self, key):
        return len(self.get_array(key))

    def get(self, key, idx):
        arr = self.get_array(key)
        i = max(0, min(len(arr) - 1, int(idx)))
        return arr[i]

    def cleanup(self):
        self._evict_all_except(keep_key=None)
        shutil.rmtree(self.raw_dir, ignore_errors=True)


def crop_zoom_frame(frame_rgb, zoom=1.0, cx_norm=0.5, cy_norm=0.5):
    """Crisp camera zoom punch / focus crop centered on (cx_norm, cy_norm) returned at 1920x1080."""
    from PIL import Image
    if abs(zoom - 1.0) < 1e-3 and abs(cx_norm - 0.5) < 1e-3 and abs(cy_norm - 0.5) < 1e-3:
        return frame_rgb.copy()
    cw = max(64, int(round(W / zoom)))
    ch = max(36, int(round(H / zoom)))
    cx = int(round(cx_norm * W))
    cy = int(round(cy_norm * H))
    x0 = max(0, min(W - cw, cx - cw // 2))
    y0 = max(0, min(H - ch, cy - ch // 2))
    sub = frame_rgb[y0:y0 + ch, x0:x0 + cw]
    im = Image.fromarray(sub).resize((W, H), Image.Resampling.BILINEAR)
    return np.asarray(im, dtype=np.uint8)


def whip_transition(frame_a, frame_b, u, direction="left"):
    """Apple/Linear-style directional motion-blurred whip pan between two 1080p frames."""
    e = ease_in_out_cubic(u)
    out = np.empty_like(frame_a)
    if direction in ("left", "right"):
        shift = int(round(e * W))
        if direction == "left":
            if W - shift > 0:
                out[:, : W - shift] = frame_a[:, shift:]
            if shift > 0:
                out[:, W - shift :] = frame_b[:, :shift]
        else:
            if shift > 0:
                out[:, :shift] = frame_b[:, W - shift :]
            if W - shift > 0:
                out[:, shift:] = frame_a[:, : W - shift]
        # Fast directional horizontal motion blur proportional to velocity sin(pi*u)
        blur_px = int(round(math.sin(math.pi * u) * 34))
        if blur_px >= 4:
            acc = out.astype(np.float32) * 0.40
            for d_off, wt in ((-blur_px, 0.15), (-blur_px // 2, 0.15), (blur_px // 2, 0.15), (blur_px, 0.15)):
                acc += np.roll(out, d_off, axis=1).astype(np.float32) * wt
            out = np.clip(acc, 0, 255).astype(np.uint8)
    else:
        shift = int(round(e * H))
        if direction == "up":
            if H - shift > 0:
                out[: H - shift, :] = frame_a[shift:, :]
            if shift > 0:
                out[H - shift :, :] = frame_b[:shift, :]
        else:
            if shift > 0:
                out[:shift, :] = frame_b[H - shift :, :]
            if H - shift > 0:
                out[shift:, :] = frame_a[: H - shift, :]
        blur_px = int(round(math.sin(math.pi * u) * 26))
        if blur_px >= 4:
            acc = out.astype(np.float32) * 0.40
            for d_off, wt in ((-blur_px, 0.15), (-blur_px // 2, 0.15), (blur_px // 2, 0.15), (blur_px, 0.15)):
                acc += np.roll(out, d_off, axis=0).astype(np.float32) * wt
            out = np.clip(acc, 0, 255).astype(np.uint8)
    return out


class MotionStudio:
    """High-craft dark studio background + kinetic typography + HUD overlay engine."""

    def __init__(self):
        from PIL import Image, ImageDraw, ImageFilter

        # Precompute rich obsidian studio backdrops (blue glow & emerald glow variants)
        self.bg_blue = self._make_studio_bg((1480, 260), BLUE, (260, 880), EMERALD_DEEP)
        self.bg_emerald = self._make_studio_bg((1440, 290), EMERALD_DEEP, (340, 820), BLUE)
        self.bg_amber = self._make_studio_bg((1380, 320), AMBER, (360, 820), BLUE_DEEP)
        self.logo_180 = self._load_rounded_logo(180, 34)
        self.logo_44 = self._load_rounded_logo(44, 10)
        # Subtle vignette alpha mask for live UI cinematic depth (keeps edges sleek, center 100% crisp)
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        dx = (xx - W * 0.5) / (W * 0.55)
        dy = (yy - H * 0.5) / (H * 0.58)
        r2 = dx * dx + dy * dy
        self.vig = np.clip(1.0 - 0.18 * np.maximum(0.0, r2 - 0.55), 0.78, 1.0)[:, :, None]

    def _make_studio_bg(self, p1, c1, p2, c2):
        from PIL import Image, ImageDraw, ImageFilter
        # Fast vertical gradient using numpy
        y_frac = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None, None]
        top = np.array(BG_DARK, dtype=np.float32)
        bot = np.array(BG_DEEP, dtype=np.float32)
        arr = (top * (1.0 - y_frac) + bot * y_frac).astype(np.uint8)
        arr = np.broadcast_to(arr, (H, W, 3)).copy()

        # Subtle architectural hairline grid
        arr[::72, :, :] = np.clip(arr[::72, :, :].astype(np.int16) + 9, 0, 255).astype(np.uint8)
        arr[:, ::72, :] = np.clip(arr[:, ::72, :].astype(np.int16) + 9, 0, 255).astype(np.uint8)

        img = Image.fromarray(arr).convert("RGBA")
        glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glow)
        for (ax, ay), col, r_max, a_max in [(p1, c1, 520, 52), (p2, c2, 460, 34)]:
            for rad, alpha in [(r_max, a_max // 2), (int(r_max * 0.65), a_max), (int(r_max * 0.35), int(a_max * 1.1))]:
                gd.ellipse([ax - rad, ay - rad, ax + rad, ay + rad], fill=(*col, alpha))
        glow = glow.filter(ImageFilter.GaussianBlur(radius=95))
        return np.asarray(Image.alpha_composite(img, glow).convert("RGB"), dtype=np.uint8)

    def _load_rounded_logo(self, size, radius):
        from PIL import Image, ImageDraw
        im = Image.open(LOGO_PATH).convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)
        mask = Image.new("L", (size, size), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
        out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        out.paste(im, (0, 0), mask)
        return out

    def draw_masked_text(self, img_rgba, text, x, y, font, fill, progress, rise_px=70, align="left"):
        """Kinetic mask reveal: text slides smoothly upward from behind an invisible baseline clip."""
        from PIL import Image, ImageDraw
        u = ease_out_expo(progress)
        if u <= 0.005:
            return
        d_tmp = ImageDraw.Draw(img_rgba)
        bbox = d_tmp.textbbox((0, 0), text, font=font)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        pad = 24
        cw = int(tw + pad * 2)
        ch = int(th + pad * 2)
        patch = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
        pd = ImageDraw.Draw(patch)
        dy = int(round((1.0 - u) * rise_px))
        alpha = int(round(min(1.0, u * 1.4) * (fill[3] if len(fill) == 4 else 255)))
        col = (fill[0], fill[1], fill[2], alpha)
        pd.text((pad - bbox[0], pad - bbox[1] + dy), text, font=font, fill=col)
        # Clip cleanly below baseline!
        px = int(round(x - tw / 2 - pad)) if align == "center" else int(round(x - pad))
        py = int(round(y - pad))
        img_rgba.alpha_composite(patch, dest=(px, py))

    def draw_underline(self, draw, x, y, width, height, progress, color):
        u = ease_out_expo(progress)
        if u <= 0.01:
            return
        w_cur = int(round(width * u))
        draw.rounded_rectangle([x, y, x + w_cur, y + height], radius=max(2, height // 2), fill=(*color, 255))

    def draw_pill_tag(self, img_rgba, text, x, y, accent=BLUE, progress=1.0, right_align=False):
        from PIL import Image, ImageDraw
        u = ease_out_expo(progress)
        if u <= 0.01:
            return
        ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(ov, "RGBA")
        f = get_font(23, "sans")
        tw = d.textlength(text, font=f)
        pw = int(tw + 54)
        ph = 46
        px = int(x - pw) if right_align else int(x)
        py = int(y + (1.0 - u) * 16)
        a_bg = int(226 * u)
        a_bd = int(210 * u)
        a_tx = int(255 * u)
        d.rounded_rectangle([px, py, px + pw, py + ph], radius=23, fill=(10, 15, 28, a_bg), outline=(*accent, a_bd), width=2)
        d.ellipse([px + 18, py + 17, px + 30, py + 29], fill=(*accent, a_tx))
        d.text((px + 39, py + 10), text, font=f, fill=(*WHITE, a_tx))
        img_rgba.alpha_composite(ov)

    def draw_caption(self, img_rgba, text, progress=1.0, top_mode=False):
        """Large, crisp, ultra-legible caption pill (bottom-center default, top-center on 3D mic beat)."""
        from PIL import Image, ImageDraw
        if not text:
            return
        u = ease_out_cubic(min(1.0, progress))
        ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(ov, "RGBA")
        f = get_font(36, "sans")
        tw = d.textlength(text, font=f)
        pw = int(min(W - 140, tw + 68))
        ph = 66
        px = (W - pw) // 2
        if top_mode:
            py = 76 + int((1.0 - u) * 10)
        else:
            py = H - ph - 28 + int((1.0 - u) * 12)
        d.rounded_rectangle(
            [px, py, px + pw, py + ph],
            radius=18,
            fill=(7, 11, 20, int(230 * u)),
            outline=(*BLUE_BRIGHT, int(110 * u)),
            width=2,
        )
        tx = (W - tw) // 2
        d.text((tx, py + 13), text, font=f, fill=(*WHITE, int(255 * u)))
        img_rgba.alpha_composite(ov)

    def draw_top_progress_hairline(self, draw, t_sec):
        frac = max(0.0, min(1.0, t_sec / TOTAL_S))
        draw.rectangle([0, 0, W, 4], fill=(24, 34, 56, 210))
        draw.rectangle([0, 0, int(W * frac), 4], fill=(*BLUE, 255))

    # ------------------------------------------------------------------
    # KINETIC MOTION GRAPHIC SHOTS (zero static slides!)
    # ------------------------------------------------------------------

    def render_shot1_hook(self, lt):
        """0.0-2.0s: Bold counter $0 -> $40+/hr + sliding color block + animated underline."""
        from PIL import Image, ImageDraw
        img = Image.fromarray(self.bg_blue).convert("RGBA")
        d = ImageDraw.Draw(img, "RGBA")

        # Sliding vertical Cambridge-blue color block on left accent edge
        blk_u = ease_out_expo(lt / 0.45)
        blk_w = int(18 * blk_u)
        d.rectangle([0, 0, blk_w, H], fill=(*BLUE, 255))

        # Sliding dramatic red-coral color block behind "$40+/hr" then retracts cleanly
        wipe_in = ease_out_expo(lt / 0.35)
        wipe_out = ease_out_expo(max(0.0, (lt - 0.32) / 0.38))
        bx1 = int(150 + 780 * wipe_out)
        bx2 = int(150 + 780 * wipe_in)
        if bx2 > bx1 + 4:
            d.rounded_rectangle([bx1, 240, bx2, 460], radius=18, fill=(*RED_CORAL, 235))

        # Animated bold number counter: $0 -> $40+/hr
        cnt_u = ease_out_expo(lt / 0.85)
        val = int(round(40 * cnt_u))
        num_str = f"${val}+/hr" if cnt_u > 0.85 else f"${val}/hr"
        self.draw_masked_text(img, "CAMBRIDGE B2 FIRST SELF-STUDY", 156, 178, get_font(30, "mono"), BLUE_BRIGHT, lt / 0.35, rise_px=34)
        self.draw_masked_text(img, num_str, 150, 244, get_font(176, "display"), WHITE, lt / 0.40, rise_px=95)
        self.draw_masked_text(img, "FOR PRIVATE TUTORS.", 156, 468, get_font(86, "display"), SILVER, (lt - 0.25) / 0.45, rise_px=75)
        self.draw_underline(d, 156, 574, 885, 9, (lt - 0.48) / 0.42, RED_CORAL)

        # Kinetic bottom ticker card sliding from right
        card_u = ease_out_expo((lt - 0.65) / 0.45)
        if card_u > 0.01:
            cx = int(156 + (1.0 - card_u) * 140)
            d.rounded_rectangle([cx, 638, cx + 1060, 752], radius=20, fill=(20, 29, 48, int(235 * card_u)), outline=(*BORDER, int(210 * card_u)), width=2)
            d.text((cx + 38, 675), "17 EXAM PARTS   ·   ZERO FEEDBACK ON WRITING & SPEAKING", font=get_font(32, "sans"), fill=(*AMBER, int(255 * card_u)))
        return np.asarray(img.convert("RGB"), dtype=np.uint8)

    def render_shot2_contrast(self, lt):
        """2.0-4.0s: Split sliding color blocks -> NO ANSWER KEY -> match-flips to UNTIL NOW."""
        from PIL import Image, ImageDraw
        img = Image.fromarray(self.bg_blue).convert("RGBA")
        d = ImageDraw.Draw(img, "RGBA")

        # Left slate block slides in from left
        lu = ease_out_expo(lt / 0.42)
        lx = int(-960 + 960 * lu)
        d.rectangle([lx, 0, lx + 820, H], fill=(16, 23, 39, 255))
        d.line([(lx + 820, 0), (lx + 820, H)], fill=(*BORDER, 220), width=3)

        self.draw_masked_text(img, "READING · LISTENING", 120, 310, get_font(34, "mono"), MUTED, (lt - 0.12) / 0.35, rise_px=35)
        self.draw_masked_text(img, "Answer key.", 120, 378, get_font(104, "display"), SILVER, (lt - 0.18) / 0.40, rise_px=75)
        self.draw_underline(d, 120, 502, 510, 7, (lt - 0.35) / 0.35, EMERALD)
        self.draw_masked_text(img, "Self-markable in minutes", 120, 540, get_font(34, "sans_reg"), MUTED, (lt - 0.38) / 0.35, rise_px=30)

        # Right bold color block slides up on beat 1 (lt=0.35)
        ru = ease_out_expo((lt - 0.25) / 0.42)
        ry = int(H - H * ru)
        d.rectangle([823, ry, W, H], fill=(22, 42, 86, 255))

        # At lt=1.15, match-flip "NO KEY." -> "UNTIL NOW." with electric Cambridge blue flash!
        flip = lt >= 1.15
        self.draw_masked_text(img, "WRITING · SPEAKING", 930, 310, get_font(34, "mono"), BLUE_BRIGHT, (lt - 0.35) / 0.35, rise_px=35)
        if not flip:
            self.draw_masked_text(img, "NO KEY.", 930, 378, get_font(148, "display"), WHITE, (lt - 0.42) / 0.38, rise_px=90)
            self.draw_underline(d, 930, 548, 560, 10, (lt - 0.62) / 0.35, AMBER)
        else:
            fu = (lt - 1.15) / 0.36
            # Sliding bright blue highlight bar behind "UNTIL NOW."
            bu = ease_out_expo(fu)
            d.rounded_rectangle([920, 366, 920 + int(820 * bu), 542], radius=18, fill=(*BLUE, 255))
            self.draw_masked_text(img, "UNTIL NOW.", 948, 386, get_font(132, "display"), WHITE, fu, rise_px=85)
            self.draw_underline(d, 930, 562, 790, 8, (lt - 1.30) / 0.35, CYAN)
        return np.asarray(img.convert("RGB"), dtype=np.uint8)

    def render_shot3_brand_reveal(self, lt):
        """4.0-6.0s: Beat drop! Logo spring-in + giant FirstTracker mask reveal + 3 pillar badges."""
        from PIL import Image, ImageDraw
        img = Image.fromarray(self.bg_blue).convert("RGBA")
        d = ImageDraw.Draw(img, "RGBA")

        # Expanding radial pulse ring right on beat drop (lt=0..0.55)
        ring_u = ease_out_expo(lt / 0.65)
        if lt < 0.75:
            rad = int(80 + 520 * ring_u)
            ra = int(max(0, (1.0 - lt / 0.75) * 180))
            d.ellipse([W // 2 - rad, 340 - rad, W // 2 + rad, 340 + rad], outline=(*BLUE_BRIGHT, ra), width=4)

        # Springing logo
        lu = ease_out_back(min(1.0, lt / 0.48))
        sz = max(24, int(round(168 * lu)))
        logo = self.logo_180.resize((sz, sz), Image.Resampling.LANCZOS)
        img.alpha_composite(logo, dest=(W // 2 - sz // 2, 235 - sz // 2))

        # Giant wordmark rising cleanly from mask
        self.draw_masked_text(img, "FirstTracker", W // 2, 360, get_font(162, "display"), WHITE, (lt - 0.14) / 0.42, rise_px=100, align="center")
        self.draw_underline(d, W // 2 - 430, 540, 860, 10, (lt - 0.38) / 0.38, BLUE)
        self.draw_masked_text(
            img, "AI EXAMINER FOR CAMBRIDGE B2 FIRST",
            W // 2, 578, get_font(38, "mono"), BLUE_BRIGHT, (lt - 0.42) / 0.38, rise_px=40, align="center",
        )

        # 3 sliding pillar pills snapping in on half-beats
        pillars = [("01  WRITING AI", BLUE), ("02  SPEAKING 3D", EMERALD), ("03  ADAPTIVE PLAN", CYAN)]
        start_x = 340
        for idx, (lbl, col) in enumerate(pillars):
            pu = ease_out_expo((lt - (0.72 + idx * 0.18)) / 0.32)
            if pu > 0.01:
                px = start_x + idx * 425
                py = 695 + int((1.0 - pu) * 40)
                d.rounded_rectangle([px, py, px + 390, py + 76], radius=38, fill=(20, 30, 52, int(235 * pu)), outline=(*col, int(220 * pu)), width=2)
                tw = d.textlength(lbl, font=get_font(28, "sans"))
                d.text((px + (390 - tw) / 2, py + 22), lbl, font=get_font(28, "sans"), fill=(*WHITE, int(255 * pu)))

        return np.asarray(img.convert("RGB"), dtype=np.uint8)

    def render_section_wipe(self, lt, num_str, title, subtitle, accent=BLUE, bg_arr=None):
        """1.5s punchy kinetic section divider with sliding color block + mask reveal."""
        from PIL import Image, ImageDraw
        base = self.bg_blue if bg_arr is None else bg_arr
        img = Image.fromarray(base).convert("RGBA")
        d = ImageDraw.Draw(img, "RGBA")

        # Fast sweeping color block across screen (enters 0..0.32s, settles as crisp left rail 0.32..0.7s)
        in_u = ease_out_expo(lt / 0.30)
        out_u = ease_out_expo(max(0.0, (lt - 0.28) / 0.42))
        x_right = int(W * in_u)
        x_left = int((W - 140) * out_u)
        # Left solid accent stripe stays anchored cleanly
        d.rectangle([0, 0, 26, H], fill=(*accent, 255))
        if x_right > x_left + 12 and lt < 0.72:
            d.rectangle([x_left, 0, x_right, H], fill=(*accent, int(220 * (1.0 - 0.4 * out_u))))

        # Giant ghosted section number anchored cleanly on the right editorial margin (zero overlap!)
        nu = ease_out_expo((lt - 0.12) / 0.40)
        if nu > 0.01:
            ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            ImageDraw.Draw(ov, "RGBA").text(
                (1360, 210 + int((1.0 - nu) * 60)),
                num_str,
                font=get_font(310, "display"),
                fill=(*accent, int(48 * nu)),
            )
            img.alpha_composite(ov)

        self.draw_masked_text(img, f"LIVE DEMO  ·  {num_str}", 176, 326, get_font(32, "mono"), accent, (lt - 0.18) / 0.32, rise_px=32)
        self.draw_masked_text(img, title, 170, 388, get_font(156, "display"), WHITE, (lt - 0.22) / 0.38, rise_px=95)
        self.draw_underline(d, 176, 566, 980, 11, (lt - 0.42) / 0.38, accent)
        self.draw_masked_text(img, subtitle, 176, 612, get_font(44, "sans"), SILVER, (lt - 0.46) / 0.36, rise_px=42)
        return np.asarray(img.convert("RGB"), dtype=np.uint8)

    def render_shot19_stats(self, lt):
        """45.5-48.0s: 4-card kinetic telemetry burst with bold animated counters."""
        from PIL import Image, ImageDraw
        img = Image.fromarray(self.bg_blue).convert("RGBA")
        d = ImageDraw.Draw(img, "RGBA")

        self.draw_masked_text(img, "SHIPPED ARCHITECTURE  ·  NO BOLT-ONS", 120, 110, get_font(30, "mono"), BLUE_BRIGHT, lt / 0.30, rise_px=30)
        self.draw_masked_text(img, "Built for exam day.", 116, 158, get_font(104, "display"), WHITE, (lt - 0.06) / 0.36, rise_px=75)
        self.draw_underline(d, 120, 282, 640, 9, (lt - 0.22) / 0.35, BLUE)

        cards = [
            (4, "4", "CAMBRIDGE BANDS", "DeepSeek + Gemini AI", BLUE),
            (3, "3D", "LIVE EXAM ROOM", "Vendored Three.js + PTT", EMERALD),
            (65, "65", "CURATED SOURCES", "Free official packs first", CYAN),
            (142, "142", "TEST SUITES", "Python stdlib + Vanilla JS", AMBER),
        ]
        cw, ch = 400, 405
        gap = 32
        sx = 120
        sy = 348
        for i, (target_n, final_lbl, heading, sub, col) in enumerate(cards):
            cu = ease_out_expo((lt - (0.18 + i * 0.22)) / 0.45)
            if cu <= 0.01:
                continue
            cx = sx + i * (cw + gap)
            cy = sy + int((1.0 - cu) * 70)
            a = int(255 * min(1.0, cu * 1.4))
            d.rounded_rectangle([cx, cy, cx + cw, cy + ch], radius=24, fill=(18, 26, 44, int(242 * cu)), outline=(*col, int(195 * cu)), width=2)
            # Sliding top color bar
            d.rounded_rectangle([cx + 28, cy + 26, cx + 28 + int((cw - 56) * cu), cy + 34], radius=4, fill=(*col, a))

            # Animated number counter
            cnt_u = ease_out_expo((lt - (0.28 + i * 0.22)) / 0.65)
            if final_lbl == "3D":
                val_txt = "3D" if cnt_u > 0.45 else f"{max(1, int(round(3 * cnt_u)))}D"
            else:
                val_txt = str(int(round(target_n * cnt_u)))
            d.text((cx + 32, cy + 74), val_txt, font=get_font(128, "display"), fill=(*WHITE, a))
            d.text((cx + 32, cy + 236), heading, font=get_font(28, "sans"), fill=(*col, a))
            d.text((cx + 32, cy + 282), sub, font=get_font(25, "sans_reg"), fill=(*SILVER, a))

        return np.asarray(img.convert("RGB"), dtype=np.uint8)

    def render_shot21_cta(self, lt):
        """50.5-54.0s: Clean final beat-drop closing lockup on firsttracker.app."""
        from PIL import Image, ImageDraw
        img = Image.fromarray(self.bg_blue).convert("RGBA")
        d = ImageDraw.Draw(img, "RGBA")

        # Subtle expanding glow ring on beat drop
        if lt < 0.9:
            ru = ease_out_expo(lt / 0.85)
            rad = int(100 + 620 * ru)
            ra = int(max(0, (1.0 - lt / 0.9) * 160))
            d.ellipse([W // 2 - rad, 340 - rad, W // 2 + rad, 340 + rad], outline=(*BLUE, ra), width=4)

        lu = ease_out_back(min(1.0, lt / 0.48))
        sz = max(24, int(round(164 * lu)))
        logo = self.logo_180.resize((sz, sz), Image.Resampling.LANCZOS)
        img.alpha_composite(logo, dest=(W // 2 - sz // 2, 232 - sz // 2))

        self.draw_masked_text(img, "firsttracker.app", W // 2, 355, get_font(148, "display"), WHITE, (lt - 0.12) / 0.40, rise_px=95, align="center")
        self.draw_underline(d, W // 2 - 520, 526, 1040, 11, (lt - 0.36) / 0.42, BLUE)
        self.draw_masked_text(
            img, "Your AI Examiner for Cambridge B2 First",
            W // 2, 572, get_font(48, "sans"), SILVER, (lt - 0.42) / 0.38, rise_px=45, align="center",
        )

        # Clean trust pill bar
        pu = ease_out_expo((lt - 0.72) / 0.40)
        if pu > 0.01:
            txt = "FREE DURING BETA   ·   NO CREDIT CARD   ·   ZERO AUDIO STORED"
            f = get_font(28, "mono")
            tw = d.textlength(txt, font=f)
            pw = int(tw + 76)
            px = (W - pw) // 2
            py = 696 + int((1.0 - pu) * 28)
            d.rounded_rectangle([px, py, px + pw, py + 72], radius=36, fill=(18, 28, 48, int(235 * pu)), outline=(*EMERALD, int(210 * pu)), width=2)
            d.text((px + 38, py + 21), txt, font=f, fill=(*WHITE, int(255 * pu)))

        # Gentle fade to deep obsidian on final 0.45s
        out = np.asarray(img.convert("RGB"), dtype=np.uint8)
        if lt > 3.05:
            fade = max(0.0, (3.5 - lt) / 0.45)
            out = (out.astype(np.float32) * fade).astype(np.uint8)
        return out

    # ------------------------------------------------------------------
    # LIVE UI HUD OVERLAYS (crisp, non-overlapping, motion-driven)
    # ------------------------------------------------------------------

    def overlay_writing_score_hud(self, frame_rgb, lt):
        """Animated floating Cambridge 4-band score counter (00 -> 17/20) with true alpha glass."""
        from PIL import Image, ImageDraw
        img = Image.fromarray(frame_rgb).convert("RGBA")
        ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(ov, "RGBA")

        u = ease_out_expo(lt / 0.42)
        pw, ph = 430, 326
        px = W - pw - 36 + int((1.0 - u) * 80)
        py = 82
        d.rounded_rectangle([px, py, px + pw, py + ph], radius=22, fill=(9, 14, 26, int(240 * u)), outline=(*BLUE, int(220 * u)), width=2)

        cu = ease_out_expo(max(0.0, (lt - 0.15) / 1.15))
        score_now = int(round(17 * cu))
        d.text((px + 26, py + 20), "CAMBRIDGE B2 FIRST", font=get_font(20, "mono"), fill=(*BLUE_BRIGHT, int(255 * u)))
        d.text((px + 26, py + 48), f"{score_now:02d}", font=get_font(86, "display"), fill=(*EMERALD, int(255 * u)))
        d.text((px + 132, py + 84), "/ 20", font=get_font(42, "display"), fill=(*SILVER, int(255 * u)))
        if lt > 1.10:
            bu = ease_out_expo((lt - 1.10) / 0.28)
            d.rounded_rectangle([px + 242, py + 76, px + 402, py + 122], radius=14, fill=(14, 58, 42, int(235 * bu)), outline=(*EMERALD, int(245 * bu)), width=2)
            d.text((px + 264, py + 86), "GRADE A", font=get_font(24, "sans"), fill=(134, 239, 172, int(255 * bu)))

        bands = [
            ("Content", 4, BLUE_BRIGHT),
            ("Comm. Ach.", 4, BLUE_BRIGHT),
            ("Organisation", 5, EMERALD),
            ("Language", 4, AMBER),
        ]
        for idx, (lbl, target, col) in enumerate(bands):
            bu = ease_out_expo(max(0.0, (lt - (0.25 + idx * 0.16)) / 0.65))
            by = py + 150 + idx * 40
            d.text((px + 26, by), lbl, font=get_font(22, "sans"), fill=(*SILVER, int(255 * u)))
            bx0, bw = px + 182, 165
            d.rounded_rectangle([bx0, by + 6, bx0 + bw, by + 20], radius=7, fill=(30, 41, 66, 220))
            fill_w = max(8, int(bw * (target / 5.0) * bu))
            if bu > 0.02:
                d.rounded_rectangle([bx0, by + 6, bx0 + fill_w, by + 20], radius=7, fill=(*col, 255))
            v_now = int(round(target * bu))
            d.text((bx0 + bw + 14, by), f"{v_now}/5", font=get_font(22, "mono"), fill=(*WHITE, int(255 * u)))

        img.alpha_composite(ov)
        return np.asarray(img.convert("RGB"), dtype=np.uint8)

    def overlay_quote_highlight(self, frame_rgb, lt, quote_box_scaled):
        """True translucent amber highlighter sweep over the real quoted sentence (text stays 100% crisp!)."""
        from PIL import Image, ImageDraw
        img = Image.fromarray(frame_rgb).convert("RGBA")
        ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(ov, "RGBA")

        if quote_box_scaled:
            qx, qy, qw, qh = quote_box_scaled
            hu = ease_out_expo(max(0.0, (lt - 0.25) / 0.65))
            sw = int((qw + 22) * hu)
            if sw > 6:
                # True alpha-blended amber highlighter tint so white/italic quote text stays razor-sharp!
                d.rounded_rectangle(
                    [qx - 11, qy - 6, qx - 11 + sw, qy + qh + 6],
                    radius=8,
                    fill=(*AMBER, int(68 * hu)),
                    outline=(*AMBER, int(235 * hu)),
                    width=3,
                )
                d.rounded_rectangle([qx - 11, qy + qh + 8, qx - 11 + sw, qy + qh + 13], radius=3, fill=(*AMBER, 255))

            cu = ease_out_expo(max(0.0, (lt - 0.50) / 0.40))
            if cu > 0.01:
                f_hdr = get_font(19, "mono")
                f_msg = get_font(23, "sans")
                msg = "'a lot of' flagged  ·  too informal for B2 essay"
                cw = max(540, int(d.textlength(msg, font=f_msg) + 52))
                cx = min(W - cw - 36, max(48, int(qx)))
                cy = max(84, int(qy - 104) - int((1.0 - cu) * 14))
                d.rounded_rectangle([cx, cy, cx + cw, cy + 78], radius=16, fill=(10, 15, 28, int(242 * cu)), outline=(*AMBER, int(235 * cu)), width=2)
                d.text((cx + 24, cy + 12), "QUOTED DIRECTLY FROM YOUR DRAFT", font=f_hdr, fill=(*AMBER, int(255 * cu)))
                d.text((cx + 24, cy + 40), msg, font=f_msg, fill=(*WHITE, int(255 * cu)))

        img.alpha_composite(ov)
        self.draw_pill_tag(img, "EVIDENCE-GROUNDED FEEDBACK", 36, 84, accent=AMBER, progress=lt / 0.35)
        return np.asarray(img.convert("RGB"), dtype=np.uint8)

    def overlay_3d_hud(self, frame_rgb, lt):
        """Clean floating HUD for live 3D exam room (never overlaps top bar or bottom mic button!)."""
        from PIL import Image, ImageDraw
        img = Image.fromarray(frame_rgb).convert("RGBA")
        ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(ov, "RGBA")

        # Bottom-left badge cleanly above edge, top-right live voice equalizer during PTT
        self.draw_pill_tag(img, "LIVE 3D EXAM ROOM  ·  THREE.JS", 36, H - 86, accent=EMERALD, progress=lt / 0.35)

        if 2.4 <= lt <= 5.4:
            wu = ease_out_expo(min(1.0, (lt - 2.4) / 0.28))
            if lt > 5.05:
                wu *= max(0.0, (5.4 - lt) / 0.35)
            pw, ph = 380, 62
            px = W - pw - 36
            py = H - 94
            d.rounded_rectangle([px, py, px + pw, py + ph], radius=31, fill=(9, 18, 26, int(238 * wu)), outline=(*EMERALD, int(240 * wu)), width=2)
            d.ellipse([px + 22, py + 23, px + 38, py + 39], fill=(*EMERALD, int(255 * wu)))
            d.text((px + 50, py + 17), "HOLD TO SPEAK", font=get_font(22, "mono"), fill=(*WHITE, int(255 * wu)))
            for bi in range(9):
                amp = 0.25 + 0.75 * abs(math.sin(lt * 13.0 + bi * 0.85))
                bh = int(6 + 24 * amp)
                bx = px + 252 + bi * 11
                by = py + ph // 2 - bh // 2
                d.rounded_rectangle([bx, by, bx + 6, by + bh], radius=3, fill=(*EMERALD, int(255 * wu)))
            img.alpha_composite(ov)
        elif lt > 0.6:
            self.draw_pill_tag(img, "GEMINI SPEECH  ·  ZERO AUDIO STORED", W - 36, H - 86, accent=BLUE_BRIGHT, progress=(lt - 0.6) / 0.35, right_align=True)

        return np.asarray(img.convert("RGB"), dtype=np.uint8)

    def overlay_counter_badge(self, frame_rgb, lt, target_n, suffix, label, accent=BLUE):
        """Auto-sized animated bold kinetic counter badge anchored cleanly below navbar top-right."""
        from PIL import Image, ImageDraw
        img = Image.fromarray(frame_rgb).convert("RGBA")
        ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(ov, "RGBA")
        u = ease_out_expo(lt / 0.35)
        cu = ease_out_expo(lt / 0.85)
        val = int(round(target_n * cu))
        f_num = get_font(60, "display")
        f_lbl = get_font(20, "mono")
        pw = max(360, int(d.textlength(label, font=f_lbl) + 56))
        ph = 122
        px = W - pw - 36 + int((1.0 - u) * 60)
        py = 82
        d.rounded_rectangle([px, py, px + pw, py + ph], radius=20, fill=(9, 14, 26, int(240 * u)), outline=(*accent, int(225 * u)), width=2)
        d.text((px + 26, py + 12), f"{val}{suffix}", font=f_num, fill=(*WHITE, int(255 * u)))
        d.text((px + 26, py + 84), label, font=f_lbl, fill=(*accent, int(255 * u)))
        img.alpha_composite(ov)
        return np.asarray(img.convert("RGB"), dtype=np.uint8)


def _transform_box(box, zoom, cx_norm, cy_norm):
    """Map a 1920x1080 bounding box through crop_zoom_frame(zoom, cx_norm, cy_norm)."""
    if not box:
        return None
    cw = max(64, int(round(W / zoom)))
    ch = max(36, int(round(H / zoom)))
    cx = int(round(cx_norm * W))
    cy = int(round(cy_norm * H))
    x0 = max(0, min(W - cw, cx - cw // 2))
    y0 = max(0, min(H - ch, cy - ch // 2))
    sx = W / cw
    sy = H / ch
    return (
        int(round((box["x"] - x0) * sx)),
        int(round((box["y"] - y0) * sy)),
        int(round(box["w"] * sx)),
        int(round(box["h"] * sy)),
    )


def stage_render():
    from PIL import Image, ImageDraw

    ensure_dirs()
    with open(META_PATH, "r", encoding="utf-8") as fh:
        meta = json.load(fh)
    with open(AUDIO_META_PATH, "r", encoding="utf-8") as fh:
        audio_meta = json.load(fh)

    studio = MotionStudio()
    clips = ClipBank(meta)

    # Register all 12 dedicated zero-drift single-action clips via /tmp single-window memmap
    def reg_clip(key, clip_key, dur_cap=4.0, fps=FPS):
        ci = meta["clips"][clip_key]
        st = ci.get("start", 0.0)
        avail = max(0.5, ci["duration"] - st)
        clips.register(key, clip_key, st, min(dur_cap, avail), fps=fps)

    reg_clip("landing", "landing", 3.2)
    reg_clip("wr_type", "wr_type", 3.6)
    reg_clip("wr_load", "wr_load", 2.6)
    reg_clip("wr_bands", "wr_bands", 3.8)
    reg_clip("wr_quotes", "wr_quotes", 3.4)
    reg_clip("wr_rewrites", "wr_rewrites", 2.4)
    reg_clip("spk_cat", "spk_cat", 2.8)
    reg_clip("spk_classic", "spk_classic", 3.2)
    # 3D room: decode full live camera pan + Push-to-Talk window at 18fps mapped smoothly across 6.0s!
    reg_clip("spk_3d", "spk_3d", 11.5, fps=18)
    reg_clip("today", "today", 3.0)
    reg_clip("library", "library", 3.8)
    reg_clip("progress", "progress", 3.0)
    # Compact flash windows for Shot 20
    reg_clip("fl_wr", "wr_bands", 0.7)
    reg_clip("fl_3d", "spk_3d", 0.8, fps=20)
    reg_clip("fl_lib", "library", 0.7)
    reg_clip("fl_prog", "progress", 0.7)

    # Precompute focal points from measured DOM boxes for razor-sharp zoom punches
    def box_center_norm(b_key, default=(0.5, 0.5)):
        b = meta["boxes"].get(b_key)
        if not b:
            return default
        return (
            max(0.18, min(0.82, (b["x"] + b["w"] * 0.5) / W)),
            max(0.18, min(0.82, (b["y"] + b["h"] * 0.5) / H)),
        )

    submit_cx, submit_cy = box_center_norm("ia_submit", (0.35, 0.65))
    quote_box = meta["boxes"].get("writing_quote_lang") or meta["boxes"].get("writing_quotes")
    quote_cx, quote_cy = box_center_norm("writing_quotes", (0.48, 0.45))
    prog_cx, prog_cy = box_center_norm("prog_evol", (0.50, 0.48))

    # Timeline shots (21 top-level beats, with Shot 20 containing 4 rapid match-cuts -> 24 cuts total!)
    # Every shot <= 3.5s except Shot 14 (3D exam room = 6.0s)!
    SHOTS = [
        # (start, end, name, whip_in_dir)
        (0.0,  2.0,  "s01_hook",        None),
        (2.0,  4.0,  "s02_contrast",    "up"),
        (4.0,  6.0,  "s03_reveal",      None),
        (6.0,  8.5,  "s04_landing",     "left"),
        (8.5,  10.0, "s05_sec_writing", "right"),
        (10.0, 13.0, "s06_wr_type",     "left"),
        (13.0, 15.0, "s07_wr_load",     None),    # match zoom-punch!
        (15.0, 18.5, "s08_wr_bands",    None),    # impact beat cut!
        (18.5, 21.5, "s09_wr_quotes",   "up"),
        (21.5, 23.5, "s10_wr_rewrites", "up"),
        (23.5, 25.0, "s11_sec_spk",     "left"),
        (25.0, 27.5, "s12_spk_cat",     "left"),
        (27.5, 30.5, "s13_spk_classic", "right"),
        (30.5, 36.5, "s14_spk_3d",      None),    # HERO BEAT (6.0s, live camera motion + PTT)
        (36.5, 38.0, "s15_sec_loop",    "left"),
        (38.0, 40.5, "s16_today",       "left"),
        (40.5, 43.0, "s17_library",     "right"),
        (43.0, 45.5, "s18_progress",    "up"),
        (45.5, 48.0, "s19_stats",       "left"),
        (48.0, 50.5, "s20_flash4",      None),    # 4 rapid 0.625s match-cut flashes!
        (50.5, 54.0, "s21_cta",         None),    # Final beat drop lockup!
    ]

    def render_shot(name, lt, dur):
        # Returns 1920x1080 uint8 RGB frame for shot `name` at local time `lt`
        if name == "s01_hook":
            return studio.render_shot1_hook(lt)
        if name == "s02_contrast":
            return studio.render_shot2_contrast(lt)
        if name == "s03_reveal":
            return studio.render_shot3_brand_reveal(lt)

        if name == "s04_landing":
            # Live 1080p dark landing page with crisp beat-drop zoom settle (navbar already shows logo!)
            u = ease_out_expo(lt / 0.9)
            z = 1.08 - 0.07 * u
            n_src = clips.length("landing")
            idx = int(min(n_src - 1, (lt / dur) * (n_src - 1)))
            fr = crop_zoom_frame(clips.get("landing", idx), zoom=z, cx_norm=0.5, cy_norm=0.45)
            return fr

        if name == "s05_sec_writing":
            return studio.render_section_wipe(lt, "01", "AI WRITING", "4 CAMBRIDGE BANDS  ·  QUOTED EVIDENCE  ·  3 REWRITES", accent=BLUE)

        if name == "s06_wr_type":
            n_src = clips.length("wr_type")
            u_ramp = ease_in_out_cubic(min(1.0, lt / (dur * 0.90)))
            idx = int(u_ramp * (n_src - 1))
            z = 1.03 + 0.08 * ease_out_cubic(lt / dur)
            fr = crop_zoom_frame(clips.get("wr_type", idx), zoom=z, cx_norm=0.46, cy_norm=0.48)
            words_live = int(round(147 * min(1.0, lt / (dur * 0.74))))
            fr = studio.overlay_counter_badge(fr, lt, words_live, "w", "LIVE ESSAY · TARGET 140–190", accent=EMERALD if words_live >= 140 else BLUE_BRIGHT)
            return fr

        if name == "s07_wr_load":
            # Tight zoom punch onto "Correct it" button click + real #iaLoading skeleton shimmer!
            n_src = clips.length("wr_load")
            idx = int(min(n_src - 1, (lt / dur) * (n_src - 1)))
            z = 1.18 + 0.07 * ease_out_expo(lt / 0.70)
            fr = crop_zoom_frame(clips.get("wr_load", idx), zoom=z, cx_norm=min(0.50, submit_cx + 0.14), cy_norm=min(0.68, submit_cy + 0.06))
            img = Image.fromarray(fr).convert("RGBA")
            lbl = "SCORING 4 CAMBRIDGE BANDS..." if lt >= 0.75 else "CLICK  ->  CORRECT IT"
            studio.draw_pill_tag(img, lbl, 36, 84, accent=CYAN if lt >= 0.75 else BLUE, progress=lt / 0.25)
            return np.asarray(img.convert("RGB"), dtype=np.uint8)

        if name == "s08_wr_bands":
            n_src = clips.length("wr_bands")
            idx = int(min(n_src - 1, (lt / dur) * (n_src - 1)))
            z = 1.06 - 0.05 * ease_out_expo(lt / 0.8)
            fr = crop_zoom_frame(clips.get("wr_bands", idx), zoom=z, cx_norm=0.44, cy_norm=0.44)
            fr = studio.overlay_writing_score_hud(fr, lt)
            return fr

        if name == "s09_wr_quotes":
            n_src = clips.length("wr_quotes")
            idx = int(min(n_src - 1, (lt / dur) * (n_src - 1)))
            z = 1.14 + 0.05 * ease_out_cubic(lt / dur)
            cx_n = min(0.54, max(0.42, quote_cx))
            cy_n = min(0.56, max(0.38, quote_cy))
            fr = crop_zoom_frame(clips.get("wr_quotes", idx), zoom=z, cx_norm=cx_n, cy_norm=cy_n)
            q_scaled = _transform_box(quote_box, z, cx_n, cy_n)
            fr = studio.overlay_quote_highlight(fr, lt, q_scaled)
            return fr

        if name == "s10_wr_rewrites":
            n_src = clips.length("wr_rewrites")
            idx = int(min(n_src - 1, (lt / dur) * (n_src - 1)))
            z = 1.12 + 0.05 * ease_out_cubic(lt / dur)
            fr = crop_zoom_frame(clips.get("wr_rewrites", idx), zoom=z, cx_norm=0.48, cy_norm=0.50)
            img = Image.fromarray(fr).convert("RGBA")
            studio.draw_pill_tag(img, "3 TARGETED SENTENCE REWRITES", 36, 84, accent=EMERALD, progress=lt / 0.30)
            return np.asarray(img.convert("RGB"), dtype=np.uint8)

        if name == "s11_sec_spk":
            return studio.render_section_wipe(lt, "02", "AI SPEAKING", "BRITISH EXAMINER  ·  AI PARTNER  ·  LIVE 3D ROOM", accent=EMERALD, bg_arr=studio.bg_emerald)

        if name == "s12_spk_cat":
            n_src = clips.length("spk_cat")
            idx = int(min(n_src - 1, (lt / dur) * (n_src - 1)))
            z = 1.05 - 0.04 * ease_out_expo(lt / 0.7)
            fr = crop_zoom_frame(clips.get("spk_cat", idx), zoom=z, cx_norm=0.50, cy_norm=0.48)
            img = Image.fromarray(fr).convert("RGBA")
            studio.draw_pill_tag(img, "4 CAMBRIDGE SAMPLE PAPERS  +  OWN TASK", W - 36, 84, accent=EMERALD, progress=lt / 0.30, right_align=True)
            return np.asarray(img.convert("RGB"), dtype=np.uint8)

        if name == "s13_spk_classic":
            n_src = clips.length("spk_classic")
            idx = int(min(n_src - 1, (lt / dur) * (n_src - 1)))
            z = 1.02 + 0.06 * ease_in_out_cubic(max(0.0, (lt - 1.8) / 1.2))
            fr = crop_zoom_frame(clips.get("spk_classic", idx), zoom=z, cx_norm=0.52, cy_norm=0.45)
            img = Image.fromarray(fr).convert("RGBA")
            studio.draw_pill_tag(img, "PART 2 EXAM DESK  ·  CLASSIC VIEW", 36, 84, accent=BLUE_BRIGHT, progress=lt / 0.30)
            return np.asarray(img.convert("RGB"), dtype=np.uint8)

        if name == "s14_spk_3d":
            n_src = clips.length("spk_3d")
            idx = int(min(n_src - 1, (lt / dur) * (n_src - 1)))
            z = 1.06 - 0.05 * ease_out_expo(lt / 1.1) + 0.02 * ease_in_out_cubic(max(0.0, (lt - 2.6) / 2.2))
            fr = crop_zoom_frame(clips.get("spk_3d", idx), zoom=z, cx_norm=0.50, cy_norm=0.52)
            fr = studio.overlay_3d_hud(fr, lt)
            return fr

        if name == "s15_sec_loop":
            return studio.render_section_wipe(lt, "03", "ADAPTIVE LOOP", "DAILY PLAN  ·  65-SOURCE LIBRARY  ·  GRADE A CHARTS", accent=CYAN)

        if name == "s16_today":
            n_src = clips.length("today")
            idx = int(min(n_src - 1, (lt / dur) * (n_src - 1)))
            z = 1.06 - 0.05 * ease_out_expo(lt / 0.7)
            fr = crop_zoom_frame(clips.get("today", idx), zoom=z, cx_norm=0.50, cy_norm=0.46)
            img = Image.fromarray(fr).convert("RGBA")
            studio.draw_pill_tag(img, "TODAY  ·  DETERMINISTIC ADAPTIVE PLAN", 36, H - 170, accent=CYAN, progress=lt / 0.30, right_align=False)
            return np.asarray(img.convert("RGB"), dtype=np.uint8)

        if name == "s17_library":
            n_src = clips.length("library")
            idx = int(ease_in_out_cubic(lt / dur) * (n_src - 1))
            z = 1.04 + 0.04 * ease_out_cubic(lt / dur)
            fr = crop_zoom_frame(clips.get("library", idx), zoom=z, cx_norm=0.50, cy_norm=0.48)
            fr = studio.overlay_counter_badge(fr, lt, 65, "", "CURATED FREE-FIRST SOURCES", accent=CYAN)
            return fr

        if name == "s18_progress":
            n_src = clips.length("progress")
            idx = int(min(n_src - 1, (lt / dur) * (n_src - 1)))
            z = 1.10 + 0.07 * ease_out_cubic(lt / dur)
            fr = crop_zoom_frame(clips.get("progress", idx), zoom=z, cx_norm=prog_cx, cy_norm=prog_cy)
            fr = studio.overlay_counter_badge(fr, lt, 80, "%+", "GRADE A ZONE TRACKED LIVE", accent=EMERALD)
            return fr

        if name == "s19_stats":
            return studio.render_shot19_stats(lt)

        if name == "s20_flash4":
            # Rapid 4-way match-cut climax montage (0.625s per micro-cut = 4 cuts on the beat!)
            slot = min(3, int(lt / 0.625))
            slt = lt - slot * 0.625
            z = 1.18 - 0.07 * ease_out_expo(slt / 0.45)
            if slot == 0:
                fr = crop_zoom_frame(clips.get("fl_wr", slt * FPS), zoom=z, cx_norm=0.45, cy_norm=0.42)
                lbl, col = "17/20  ·  4 CAMBRIDGE BANDS", BLUE
            elif slot == 1:
                fr = crop_zoom_frame(clips.get("fl_3d", slt * 20), zoom=z, cx_norm=0.50, cy_norm=0.48)
                lbl, col = "LIVE 3D EXAM ROOM", EMERALD
            elif slot == 2:
                fr = crop_zoom_frame(clips.get("fl_lib", slt * FPS), zoom=z, cx_norm=0.50, cy_norm=0.48)
                lbl, col = "65 CURATED SOURCES", CYAN
            else:
                fr = crop_zoom_frame(clips.get("fl_prog", slt * FPS), zoom=z, cx_norm=prog_cx, cy_norm=prog_cy)
                lbl, col = "GRADE A PROGRESS", EMERALD
            img = Image.fromarray(fr).convert("RGBA")
            studio.draw_pill_tag(img, lbl, 36, 36, accent=col, progress=slt / 0.16)
            return np.asarray(img.convert("RGB"), dtype=np.uint8)

        if name == "s21_cta":
            return studio.render_shot21_cta(lt)

        raise ValueError(f"Unknown shot: {name}")

    # Active caption lookup
    captions = audio_meta["captions"]

    def active_caption(t_sec):
        for c in captions:
            if c["start"] <= t_sec <= c["end"] + 0.08:
                return c["text"], min(1.0, (t_sec - c["start"]) / 0.18)
        return None, 0.0

    # Launch ffmpeg pipe to encode 1920x1080 30fps H.264 yuv420p +faststart + AAC stereo directly!
    ffmpeg_cmd = [
        "ffmpeg", "-y",
        "-f", "rawvideo", "-vcodec", "rawvideo",
        "-s", f"{W}x{H}", "-pix_fmt", "rgb24", "-r", str(FPS),
        "-i", "pipe:0",
        "-i", audio_meta["master_wav"],
        "-map", "0:v:0", "-map", "1:a:0",
        "-c:v", "libx264", "-preset", "fast", "-crf", "18",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        "-shortest",
        OUT_MP4,
    ]
    print(f"[render] Piping {TOTAL_FRAMES} frames ({TOTAL_S:.1f}s @ {FPS}fps) directly to ffmpeg -> {OUT_MP4}", flush=True)
    proc = subprocess.Popen(ffmpeg_cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)

    WHIP_DUR = 0.24  # Crisp 7-frame motion-blurred whip pan
    t_render_start = time.monotonic()
    last_shot_idx = -1
    prev_shot_tail = None
    last_raw_frame = None

    try:
        for fi in range(TOTAL_FRAMES):
            t_sec = fi / FPS

            # Locate current shot index
            s_idx = len(SHOTS) - 1
            for idx, (t0, t1, _nm, _wh) in enumerate(SHOTS):
                if t0 <= t_sec < t1:
                    s_idx = idx
                    break

            if s_idx != last_shot_idx:
                prev_shot_tail = last_raw_frame
                last_shot_idx = s_idx

            t0, t1, s_name, whip_dir = SHOTS[s_idx]
            lt = t_sec - t0
            dur = t1 - t0

            frame = render_shot(s_name, lt, dur)
            last_raw_frame = frame

            # Motion-blurred whip transition using cached previous shot tail (zero re-decode!)
            if whip_dir and lt < WHIP_DUR and prev_shot_tail is not None:
                frame = whip_transition(prev_shot_tail, frame, lt / WHIP_DUR, direction=whip_dir)

            # Composite large legible captions + sleek top progress hairline
            cap_txt, cap_u = active_caption(t_sec)
            # Keep final closing CTA clean once VO ends
            img = Image.fromarray(frame).convert("RGBA")
            d = ImageDraw.Draw(img, "RGBA")
            studio.draw_top_progress_hairline(d, t_sec)
            if cap_txt:
                studio.draw_caption(img, cap_txt, progress=cap_u, top_mode=(s_name == "s14_spk_3d"))
            final_rgb = np.asarray(img.convert("RGB"), dtype=np.uint8)
            proc.stdin.write(final_rgb.tobytes())

            if (fi + 1) % 180 == 0 or fi == TOTAL_FRAMES - 1:
                elapsed = time.monotonic() - t_render_start
                print(f"[render] {fi + 1}/{TOTAL_FRAMES} frames ({100.0 * (fi + 1) / TOTAL_FRAMES:.0f}%) in {elapsed:.1f}s", flush=True)
    finally:
        proc.stdin.close()
        stderr = proc.stderr.read().decode("utf-8", errors="replace")
        ret = proc.wait()
        clips.cleanup()
        if ret != 0:
            print(stderr[-2500:], file=sys.stderr)
            raise RuntimeError(f"ffmpeg encode failed with code {ret}")

    # Verify with ffprobe and extract 16 verification frames across the entire timeline!
    dur_out = ffprobe_duration(OUT_MP4)
    size_mb = os.path.getsize(OUT_MP4) / (1024 * 1024)
    print(f"[verify] Rendered {OUT_MP4}: {dur_out:.2f}s · {size_mb:.2f} MB · 24 cuts", flush=True)

    # Clear old verify frames and extract 16 key timeline snapshots
    for f in os.listdir(VERIFY_DIR):
        if f.endswith(".png"):
            os.remove(os.path.join(VERIFY_DIR, f))

    sample_times = [
        (1.0,  "01_hook"),
        (3.4,  "02_contrast"),
        (5.2,  "03_reveal"),
        (7.2,  "04_landing"),
        (9.3,  "05_sec_writing"),
        (11.8, "06_essay_147w"),
        (14.0, "07_correct_loading"),
        (16.8, "08_bands_17_20"),
        (20.0, "09_quote_highlight"),
        (22.5, "10_rewrites"),
        (26.2, "11_speaking_catalog"),
        (29.0, "12_speaking_classic"),
        (34.2, "13_speaking_3d_ptt"),
        (39.2, "14_today_plan"),
        (41.8, "15_library_65"),
        (44.2, "16_progress_gradeA"),
        (47.2, "17_stats_burst"),
        (52.2, "18_closing_cta"),
    ]
    for ts, tag in sample_times:
        out_png = os.path.join(VERIFY_DIR, f"frame_{tag}_{ts:04.1f}s.png")
        run_cmd([
            "ffmpeg", "-y", "-ss", f"{ts:.2f}", "-i", OUT_MP4,
            "-frames:v", "1", out_png,
        ])
    print(f"[verify] Extracted {len(sample_times)} frames to {VERIFY_DIR}", flush=True)


def main():
    parser = argparse.ArgumentParser(description="Build FirstTracker hackathon launch film (v2).")
    parser.add_argument("--stage", choices=["capture", "audio", "render", "all"], default="all")
    parser.add_argument("--only-clips", nargs="*", default=None, help="Optional subset of clip keys to recapture.")
    args = parser.parse_args()

    if args.stage in ("capture", "all"):
        stage_capture(only_clips=args.only_clips)
    if args.stage in ("audio", "all"):
        stage_audio()
    if args.stage in ("render", "all"):
        stage_render()


if __name__ == "__main__":
    main()
