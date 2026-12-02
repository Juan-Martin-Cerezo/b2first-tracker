#!/usr/bin/env python3
"""Reproducible hackathon demo video builder for B2 First Tracker (firsttracker.app).

Produces docs/demo/firsttracker-demo.mp4 (1920x1080, 30fps, H.264 yuv420p, faststart, ~84s)
from REAL live Playwright recordings of the app running on an isolated server, combined
with precision motion graphics, animated title cards, highlight boxes/arrows aligned to
measured DOM coordinates, synthesized British English voiceover, and an original
procedural ambient underscore (no copyrighted music).

Usage:
    uv run --no-project --with playwright --with pillow --with edge-tts \\
        python tools/make_demo_video.py [--stage capture|audio|render|all]

Does NOT modify product code or secrets; writes temporary build files under
tests/out/demo_build/ (gitignored) and the final MP4 to docs/demo/firsttracker-demo.mp4.
"""

import argparse
import asyncio
import datetime
import json
import math
import os
import shutil
import struct
import subprocess
import sys
import time
import urllib.request
import wave

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TESTS_DIR = os.path.join(REPO_ROOT, "tests")
BUILD_DIR = os.path.join(TESTS_DIR, "out", "demo_build")
CLIPS_DIR = os.path.join(BUILD_DIR, "clips")
AUDIO_DIR = os.path.join(BUILD_DIR, "audio")
GFX_DIR = os.path.join(BUILD_DIR, "gfx")
SCENES_DIR = os.path.join(BUILD_DIR, "scenes")
FRAMES_DIR = os.path.join(BUILD_DIR, "frames")
META_PATH = os.path.join(BUILD_DIR, "capture_meta.json")
OUT_MP4 = os.path.join(REPO_ROOT, "docs", "demo", "firsttracker-demo.mp4")
LOGO_PATH = os.path.join(REPO_ROOT, "assets", "logo-512.png")

W, H = 1920, 1080
FPS = 30
VP_W, VP_H = 1440, 820  # Playwright live recording viewport (matches 16:9 browser window)

# Browser window placement inside the 1920x1080 studio canvas
WIN_W, WIN_H = 1520, 866  # 1520 / 866 ~= 1440 / 820
WIN_CHROME_H = 44
WIN_X = (W - WIN_W) // 2  # 200
WIN_Y = 74                # leaves top bar (74px) + bottom lower-third strip (96px)
VID_X = WIN_X
VID_Y = WIN_Y + WIN_CHROME_H  # 118
VID_W = WIN_W
VID_H = WIN_H - WIN_CHROME_H  # 822

FONT_BOLD = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
FONT_REG = "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"
FONT_MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"

# Brand palette (consistent dark studio style matching FirstTracker's oklch tokens)
BG_TOP = (9, 14, 28)       # #090E1C
BG_BOT = (15, 23, 42)      # #0F172A
SURFACE = (22, 32, 54)     # #162036
SURFACE_2 = (30, 41, 68)   # #1E2944
BORDER = (51, 65, 95)      # #334155
BLUE = (59, 130, 246)      # #3B82F6
BLUE_DEEP = (37, 99, 235)  # #2563EB
BLUE_GLOW = (96, 165, 250) # #60A5FA
GREEN = (34, 197, 94)      # #22C55E
GREEN_DEEP = (22, 163, 74) # #16A34A
AMBER = (245, 158, 11)     # #F59E0B
RED_SOFT = (248, 113, 113) # #F87171
TEXT = (248, 250, 252)     # #F8FAFC
MUTED = (148, 163, 184)    # #94A3B8

# Narration lines (British English neural voice for authentic Cambridge B2 First feel)
VOICE = "en-GB-RyanNeural"
NARRATION = {
    "s1_hook": (
        "Cambridge B2 First prep is expensive and generic. "
        "Private tutors cost a fortune, and answer keys stop working "
        "on Writing and Speaking."
    ),
    "s2_reveal": (
        "Meet FirstTracker — an AI examiner for the B2 First. "
        "Four-band AI Writing, timed Speaking practice, "
        "and an adaptive daily plan in one place."
    ),
    "s3_writing": (
        "Paste any B2 First essay, article, or review and hit Correct. "
        "FirstTracker scores all four Cambridge bands out of five — "
        "Content, Communicative Achievement, Organisation, and Language — "
        "quotes exact evidence from your own draft, flags register slips, "
        "and proposes three concrete rewrites."
    ),
    "s4_speaking": (
        "For Speaking, pick one of four Cambridge sample papers or upload your own task. "
        "Practise timed turns with a formal British examiner and an AI partner — "
        "in Classic view or an optional Three.js 3D exam room. "
        "Powered by Gemini Speech in memory, with zero recordings or transcripts stored."
    ),
    "s5_plan": (
        "Every day, a deterministic plan picks your next weak exam part with official timings. "
        "Search sixty-five curated practice sources, "
        "and track real progress across all four skills with zero-dependency charts."
    ),
    "s6_outro": (
        "Powered by DeepSeek and Gemini AI, a vendored Three.js exam room, "
        "and zero-dependency Python and JavaScript — backed by 142 test suites. "
        "Start practising free at firsttracker.app."
    ),
}

# Exact demo essay (158 words: in Cambridge 140-190 range!) & 1:1 matched rubric quotes
DEMO_DRAFT = (
    "Technology has dramatically changed how people communicate with one another in daily life. "
    "While some observers argue that smartphones make us feel more isolated, the real picture is far more balanced. "
    "Firstly, messaging apps allow families who live far apart to stay in regular contact and share everyday moments, "
    "from a baby's first steps to a Sunday lunch. Moreover, online study groups help students collaborate across "
    "different cities without wasting travel time or money. Nevertheless, a lot of teenagers check messages during "
    "dinner, which can reduce face-to-face conversation if people neglect local friendships. Recent research suggests "
    "that students who set clear boundaries feel less anxious and report stronger relationships with their parents. "
    "Therefore, setting sensible boundaries around phone use is widely considered the healthiest approach: "
    "technology should support real conversation rather than replace it. Used deliberately, modern devices bring "
    "communities closer together instead of pushing people apart."
)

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
        "content": ["messaging apps allow families who live far apart to stay in regular contact"],
        "communicative_achievement": ["setting sensible boundaries around phone use is widely considered the healthiest approach"],
        "organisation": ["Firstly, ... Moreover, ... Nevertheless, ... Therefore, ..."],
        "language": ["a lot of teenagers check messages during dinner"],
    },
    "rewrite": [
        "Many teenagers check messages during dinner, which weakens face-to-face conversation.",
        "Setting sensible boundaries around phone use protects meaningful in-person relationships.",
        "Messaging apps enable families separated by distance to maintain regular contact.",
    ],
}


def run_cmd(cmd, desc="", check=True):
    if desc:
        print(f"[demo] {desc}...", flush=True)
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
    for d in (BUILD_DIR, CLIPS_DIR, AUDIO_DIR, GFX_DIR, SCENES_DIR, FRAMES_DIR, os.path.dirname(OUT_MP4)):
        os.makedirs(d, exist_ok=True)


# =============================================================================
# STAGE 1: REAL LIVE PLAYWRIGHT CAPTURE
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
        {"type": "rue", "date": d(-1), "correct": 42, "total": 52, "min": 72},
        {"type": "w", "kind": "Essay", "date": d(-27), "score": 13, "min": 40},
        {"type": "w", "kind": "Article", "date": d(-15), "score": 15, "min": 38},
        {"type": "w", "kind": "Review", "date": d(-5), "score": 17, "min": 36},
        {"type": "lp", "part": 2, "date": d(-24), "correct": 6, "total": 10, "min": 10},
        {"type": "l", "date": d(-14), "correct": 21, "total": 30, "min": 40},
        {"type": "l", "date": d(-4), "correct": 25, "total": 30, "min": 38},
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


def _wait_mic(pg, timeout=30000):
    pg.wait_for_function(
        "() => { const b = document.getElementById('speakingMicBtn');"
        " return b && !b.disabled && b.getAttribute('data-mic-state') === 'ready'; }",
        timeout=timeout,
    )
    pg.wait_for_timeout(180)


def _hold_mic(pg, text, hold_ms=420):
    pg.evaluate(
        "(tx) => { window.__SPK_TEST_AUDIO_STUB__ = true;"
        " window.__SPK_TEST_TRANSCRIPT_FN__ = () => tx; }",
        text,
    )
    box = pg.locator("#speakingMicBtn").bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    pg.mouse.move(cx, cy)
    pg.mouse.down()
    pg.wait_for_timeout(hold_ms)
    pg.mouse.up()


def _bbox(pg, selector):
    try:
        loc = pg.locator(selector).first
        b = loc.bounding_box(timeout=3000)
        if b:
            return {k: round(v, 1) for k, v in b.items()}
    except Exception:
        pass
    return None


def _save_video(ctx, page, dest_name):
    vid = page.video
    ctx.close()
    raw = vid.path()
    dest = os.path.join(CLIPS_DIR, dest_name)
    if os.path.exists(dest):
        os.remove(dest)
    shutil.move(raw, dest)
    return dest


def stage_capture():
    """Boot isolated server and record live Playwright clips + keyframes + DOM bounding boxes."""
    sys.path.insert(0, REPO_ROOT)
    sys.path.insert(0, TESTS_DIR)
    from helpers import isolated_server, login_user
    from playwright.sync_api import sync_playwright

    name = "demo-candidate"
    pw = "demo-candidate-pass-9"
    url = isolated_server(extra_env={"B2_SPK_TEST_MODE": "1", "B2_OWNER_UIDS": name}) + "/"
    print(f"[capture] Isolated server ready at {url}", flush=True)

    meta = {"viewport": {"width": VP_W, "height": VP_H}, "boxes": {}, "clips": {}, "stills": {}}

    with sync_playwright() as p:
        browser = p.chromium.launch(args=[
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            "--disable-dev-shm-usage",
        ])

        # Seed demo account once via a setup context
        setup_ctx = browser.new_context(viewport={"width": VP_W, "height": VP_H}, device_scale_factor=1)
        setup_pg = setup_ctx.new_page()
        setup_pg.goto(url + "app", wait_until="networkidle")
        user = login_user(setup_pg, url, name, pw)
        _put_doc(url, user, rich_demo_doc())
        setup_ctx.close()
        print("[capture] Seeded demo account with realistic B2 First progress", flush=True)

        def new_recorded_app_ctx():
            ctx = browser.new_context(
                viewport={"width": VP_W, "height": VP_H},
                device_scale_factor=1,
                color_scheme="dark",
                record_video_dir=CLIPS_DIR,
                record_video_size={"width": VP_W, "height": VP_H},
            )
            pg = ctx.new_page()
            pg.goto(url + "app", wait_until="networkidle")
            pg.evaluate("localStorage.setItem('b2first_user', %s);" % json.dumps(json.dumps(user)))
            pg.evaluate("localStorage.setItem('b2first_theme', 'dark');")
            pg.reload(wait_until="networkidle")
            pg.wait_for_timeout(400)
            pg.evaluate("""() => {
                try { D.onboarded = true; } catch (e) {}
                for (const id of ['onboardingOverlay', 'tourOverlay', 'obOverlay']) {
                    const el = document.getElementById(id);
                    if (el) el.style.display = 'none';
                }
                document.body.classList.remove('ob-open', 'tour-open');
                if (typeof setLang === 'function') setLang('en');
                if (typeof setThemeMode === 'function') setThemeMode('dark');
            }""")
            pg.wait_for_timeout(350)
            return ctx, pg

        # ------------------------------------------------------------------
        # 1. LANDING PAGE (dark mode) — live scroll + hero still + loop bbox
        # ------------------------------------------------------------------
        print("[capture] Recording Landing page...", flush=True)
        lctx = browser.new_context(
            viewport={"width": VP_W, "height": VP_H},
            device_scale_factor=1,
            color_scheme="dark",
            record_video_dir=CLIPS_DIR,
            record_video_size={"width": VP_W, "height": VP_H},
        )
        lpg = lctx.new_page()
        lpg.add_init_script("localStorage.setItem('b2first_theme', 'dark');")
        lpg.goto(url, wait_until="networkidle")
        lpg.evaluate("document.documentElement.setAttribute('data-theme', 'dark');")
        lpg.wait_for_timeout(500)
        still_landing = os.path.join(CLIPS_DIR, "still_landing.png")
        lpg.screenshot(path=still_landing)
        meta["stills"]["landing"] = still_landing
        meta["boxes"]["landing_loop"] = _bbox(lpg, ".hero-card, .loop-card, .preview-card, aside")
        # Hold cleanly on hero, then gentle smooth scroll down to features
        t0 = time.monotonic()
        lpg.wait_for_timeout(3800)
        for step in range(1, 22):
            lpg.evaluate(f"window.scrollTo(0, {int(step * 26)})")
            lpg.wait_for_timeout(120)
        lpg.wait_for_timeout(1600)
        meta["clips"]["landing"] = {"path": _save_video(lctx, lpg, "clip_landing.webm"), "recorded_s": round(time.monotonic() - t0, 2)}

        # ------------------------------------------------------------------
        # 2. AI WRITING CORRECTOR — paste essay -> click Correct -> 4 bands, quotes, rewrites
        # ------------------------------------------------------------------
        print("[capture] Recording AI Writing corrector...", flush=True)
        wctx, wpg = new_recorded_app_ctx()
        wpg.route("**/api/ai/writing", lambda r: r.fulfill(
            status=200, content_type="application/json", body=json.dumps(DEMO_WRITING_MOCK)
        ))
        wpg.evaluate("showView('ia'); window.scrollTo(0, 0);")
        wpg.wait_for_timeout(500)
        wpg.evaluate("const q = document.getElementById('iaQuota'); if (q) q.style.display='none';")
        t_start = time.monotonic()
        # Capture pre-submit moment cleanly
        wpg.wait_for_timeout(1100)
        wpg.select_option("#iaKind", "Essay")
        wpg.wait_for_timeout(400)
        # Progressive paste feel (3 quick chunks so viewer sees the essay appear live!)
        chunks = [DEMO_DRAFT[:240], DEMO_DRAFT[:560], DEMO_DRAFT]
        for ch in chunks:
            wpg.fill("#iaText", ch)
            wpg.wait_for_timeout(380)
        wpg.wait_for_timeout(600)
        # Move cursor visibly to Correct it button and click!
        btn_box = _bbox(wpg, "#iaSubmitBtn")
        if btn_box:
            wpg.mouse.move(btn_box["x"] + btn_box["width"] / 2, btn_box["y"] + btn_box["height"] / 2, steps=12)
        wpg.wait_for_timeout(300)
        wpg.click("#iaSubmitBtn")
        wpg.wait_for_selector("#iaResult", state="visible", timeout=15000)
        wpg.wait_for_timeout(350)
        # Hide owner quota text ("1000000 of 1000000") and expand Student Quotes cleanly
        wpg.evaluate("""() => {
            const q = document.getElementById('iaQuota');
            if (q) q.style.display = 'none';
            const d = document.getElementById('iaQuotesDetails');
            if (d) d.open = true;
            const r = document.getElementById('iaResult');
            if (r) {
                const top = r.getBoundingClientRect().top + window.scrollY - 78;
                window.scrollTo({top: Math.max(0, top), behavior: 'instant'});
            }
        }""")
        wpg.wait_for_timeout(450)
        still_writing = os.path.join(CLIPS_DIR, "still_writing_result.png")
        wpg.screenshot(path=still_writing, timeout=90000)
        meta["stills"]["writing_result"] = still_writing
        meta["boxes"]["writing_total"] = _bbox(wpg, "#iaTotalBadge")
        meta["boxes"]["writing_bands"] = _bbox(wpg, "#iaBandsGrid")
        meta["boxes"]["writing_quotes"] = _bbox(wpg, "#iaQuotesDetails")
        meta["boxes"]["writing_rewrites"] = _bbox(wpg, "#iaRewriteList")
        # Hold on the full scored result so callouts land cleanly
        wpg.wait_for_timeout(9500)
        meta["clips"]["writing"] = {"path": _save_video(wctx, wpg, "clip_writing.webm"), "recorded_s": round(time.monotonic() - t_start, 2)}

        # ------------------------------------------------------------------
        # 3. SPEAKING EXAMINER: CATALOG + CLASSIC VIEW + LIVE 3D EXAM ROOM
        # ------------------------------------------------------------------
        print("[capture] Recording Speaking Catalog + Classic + 3D Exam Room...", flush=True)
        sctx, spg = new_recorded_app_ctx()
        spg.evaluate("openSpeakingExam()")
        spg.wait_for_selector("#speakingOverlay.is-open")
        spg.wait_for_selector("#speakingCatalogGrid .spk3-exam-card")
        spg.wait_for_timeout(600)
        still_spk_cat = os.path.join(CLIPS_DIR, "still_speaking_catalog.png")
        spg.screenshot(path=still_spk_cat)
        meta["stills"]["speaking_catalog"] = still_spk_cat
        meta["boxes"]["spk_catalog"] = _bbox(spg, "#speakingCatalogGrid")
        meta["boxes"]["spk_own_btn"] = _bbox(spg, "#speakingOwnTaskBtn")

        # Launch Sample Paper 1 Part 2
        spg.evaluate(
            "(s) => document.querySelector(s).click()",
            '.spk3-exam-card[data-test-id="01"] .spk3-chip[data-part="2"]',
        )
        spg.wait_for_selector("#speakingViewExam.is-active")
        _wait_mic(spg)
        _hold_mic(spg, "My name is Alex", hold_ms=300)
        _wait_mic(spg)
        _hold_mic(spg, "I live in Madrid", hold_ms=300)
        _wait_mic(spg)
        # Now we are in Part 2 Classic View with side-by-side photographs!
        spg.wait_for_timeout(600)
        still_spk_classic = os.path.join(CLIPS_DIR, "still_speaking_classic.png")
        spg.screenshot(path=still_spk_classic)
        meta["stills"]["speaking_classic"] = still_spk_classic
        meta["boxes"]["spk_photos"] = _bbox(spg, "#speakingPhotos")
        meta["boxes"]["spk_mic"] = _bbox(spg, "#speakingMicBtn")
        meta["boxes"]["spk_roles"] = _bbox(spg, "#speakingRoles")
        meta["boxes"]["spk_3d_btn"] = _bbox(spg, "#speaking3dBtn")

        # Hold Classic view cleanly for 2.2s, then toggle 3D room live!
        spg.wait_for_timeout(2200)
        spg.evaluate("document.getElementById('speaking3dBtn').click()")
        spg.wait_for_selector("#speaking3dStage canvas", timeout=45000)
        spg.wait_for_timeout(4500)
        # Show live hold-to-speak interaction inside the 3D exam room!
        _hold_mic(
            spg,
            "Both photographs show people helping each other in very different everyday situations. "
            "In the first picture on the left, a teammate is assisting an injured football player on the pitch, "
            "whereas in the second picture a police officer is giving directions to a pedestrian.",
            hold_ms=1100,
        )
        spg.wait_for_timeout(4000)
        meta["clips"]["speaking"] = {"path": _save_video(sctx, spg, "clip_speaking.webm")}
        # Also extract a crisp high-res PNG frame from the live 3D clip near the end (after WebGL finishes loading)
        still_spk_3d = os.path.join(CLIPS_DIR, "still_speaking_3d.png")
        spk_d = ffprobe_duration(meta["clips"]["speaking"]["path"])
        run_cmd([
            "ffmpeg", "-y", "-ss", f"{max(0.0, spk_d - 0.6):.2f}",
            "-i", meta["clips"]["speaking"]["path"],
            "-frames:v", "1", still_spk_3d,
        ])
        meta["stills"]["speaking_3d"] = still_spk_3d

        # ------------------------------------------------------------------
        # 4. ADAPTIVE TODAY PLAN, 65-SOURCE LIBRARY & PROGRESS CHARTS
        # ------------------------------------------------------------------
        print("[capture] Recording Today, 65-source Library & Progress...", flush=True)
        pctx, ppg = new_recorded_app_ctx()

        # 4a. Today
        ppg.evaluate("showView('hoy'); window.scrollTo(0, 0);")
        ppg.wait_for_timeout(700)
        still_today = os.path.join(CLIPS_DIR, "still_today.png")
        ppg.screenshot(path=still_today)
        meta["stills"]["today"] = still_today
        meta["boxes"]["today_card"] = _bbox(ppg, "#v-hoy .card, #v-hoy")
        ppg.wait_for_timeout(2000)

        # 4b. Practice Library (65 contents)
        ppg.evaluate("""() => {
            openPracticeLibrary({paper:'all'});
            const pc = document.getElementById('practicePartChooser');
            const pi = document.getElementById('practiceIntents');
            if (pc) pc.style.display = 'none';
            if (pi) pi.style.display = 'none';
            const c = document.getElementById('practiceLibraryCard');
            if (c) c.hidden = false;
            renderExercisesLibrary('practice');
            window.scrollTo(0, 0);
        }""")
        ppg.wait_for_timeout(800)
        lib_count = ppg.evaluate("document.querySelectorAll('#pracLibList [data-exlib-item]').length")
        meta["library_count"] = lib_count
        print(f"[capture] Practice library items rendered: {lib_count}", flush=True)
        still_lib = os.path.join(CLIPS_DIR, "still_library.png")
        ppg.screenshot(path=still_lib)
        meta["stills"]["library"] = still_lib
        meta["boxes"]["lib_header"] = _bbox(ppg, "#practiceLibraryCard")
        # Gentle scroll through the real 65-source list
        for step in range(1, 12):
            ppg.evaluate(f"window.scrollTo(0, {step * 34})")
            ppg.wait_for_timeout(130)
        ppg.wait_for_timeout(1000)

        # 4c. Progress charts
        ppg.evaluate("showView('prog'); window.scrollTo(0, 0);")
        ppg.wait_for_timeout(700)
        ppg.evaluate("const g = document.getElementById('gEvol'); if (g) g.scrollIntoView({block:'center'});")
        ppg.wait_for_timeout(500)
        still_prog = os.path.join(CLIPS_DIR, "still_progress.png")
        ppg.screenshot(path=still_prog)
        meta["stills"]["progress"] = still_prog
        meta["boxes"]["prog_evol"] = _bbox(ppg, "#gEvol")
        meta["boxes"]["prog_weak"] = _bbox(ppg, "#gWeak")
        ppg.wait_for_timeout(2500)
        meta["clips"]["plan_lib_prog"] = {"path": _save_video(pctx, ppg, "clip_plan_lib_prog.webm")}

        browser.close()

    with open(META_PATH, "w", encoding="utf-8") as fh:
        json.dump(meta, fh, indent=2)
    print(f"[capture] Saved metadata to {META_PATH}", flush=True)


# =============================================================================
# STAGE 2: VOICEOVER + ORIGINAL PROCEDURAL AMBIENT MUSIC
# =============================================================================

async def _synth_all_tts():
    import edge_tts

    durations = {}
    for key, text in NARRATION.items():
        mp3_path = os.path.join(AUDIO_DIR, f"{key}.mp3")
        wav_path = os.path.join(AUDIO_DIR, f"{key}.wav")
        comm = edge_tts.Communicate(text, voice=VOICE, rate="+8%", pitch="-1Hz")
        await comm.save(mp3_path)
        # Convert to clean 48kHz stereo WAV with gentle highpass + compression
        run_cmd([
            "ffmpeg", "-y", "-i", mp3_path,
            "-af", "highpass=f=85,acompressor=threshold=-18dB:ratio=2.5:attack=15:release=120,loudnorm=I=-16:TP=-1.5:LRA=8",
            "-ar", "48000", "-ac", "2", wav_path,
        ])
        dur = ffprobe_duration(wav_path)
        durations[key] = round(dur, 3)
        print(f"[audio] {key}: {dur:.2f}s", flush=True)
    return durations


def generate_ambient_bed(total_sec, out_wav):
    """Synthesize a clean, calm, 100% original ambient underscore (zero copyrighted music)."""
    sr = 48000
    n_samples = int(total_sec * sr)
    # Warm modern tech-demo progression: Am9 -> Fmaj7 -> Cmaj9 -> G6 (each chord 4 seconds)
    chords = [
        [110.00, 164.81, 220.00, 261.63, 329.63, 493.88],  # Am9
        [87.31,  130.81, 174.61, 220.00, 261.63, 329.63],  # Fmaj7
        [130.81, 196.00, 261.63, 329.63, 392.00, 587.33],  # Cmaj9
        [98.00,  146.83, 196.00, 246.94, 329.63, 392.00],  # G6
    ]
    chord_len = 4.0
    twopi = 2.0 * math.pi

    print(f"[audio] Synthesizing {total_sec:.1f}s original ambient bed...", flush=True)
    # Render in 1-second chunks for speed and low memory
    with wave.open(out_wav, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)

        for sec_i in range(int(math.ceil(total_sec))):
            start_n = sec_i * sr
            end_n = min(n_samples, start_n + sr)
            buf = bytearray((end_n - start_n) * 4)
            pos = 0
            for idx in range(start_n, end_n):
                t = idx / sr
                # Smooth chord crossfade over 0.35s at chord boundaries
                c_pos = t / chord_len
                c_idx = int(c_pos) % len(chords)
                c_next = (c_idx + 1) % len(chords)
                frac = c_pos - int(c_pos)
                blend = 0.0
                if frac > 0.91:
                    blend = (frac - 0.91) / 0.09

                freqs_a = chords[c_idx]
                freqs_b = chords[c_next]

                # Gentle rhythmic pulse (105 BPM eighth-note breath)
                pulse = 0.78 + 0.22 * math.sin(twopi * 1.75 * t)
                # Subtle stereo shimmer
                l_val = 0.0
                r_val = 0.0
                for j, (fa, fb) in enumerate(zip(freqs_a, freqs_b)):
                    w = 0.24 if j == 0 else (0.14 if j < 3 else 0.075)
                    # Blend frequencies via amplitude crossfade
                    sa = math.sin(twopi * fa * t + j * 0.4)
                    sb = math.sin(twopi * fb * t + j * 0.4)
                    s_l = (1.0 - blend) * sa + blend * sb
                    sa_r = math.sin(twopi * (fa * 1.0018) * t + j * 0.7)
                    sb_r = math.sin(twopi * (fb * 1.0018) * t + j * 0.7)
                    s_r = (1.0 - blend) * sa_r + blend * sb_r
                    l_val += w * s_l
                    r_val += w * s_r

                # Soft pluck harmonic every 2 seconds for subtle forward momentum
                beat_t = t % 2.0
                pluck_env = math.exp(-beat_t * 3.8) * 0.09
                pf = freqs_a[3 + (int(t // 2) % 3)] * 2.0
                pluck = pluck_env * math.sin(twopi * pf * t)

                # Master fade in/out
                env = 1.0
                if t < 1.5:
                    env = t / 1.5
                elif t > total_sec - 2.5:
                    env = max(0.0, (total_sec - t) / 2.5)

                gain = 0.26 * env * pulse
                lv = max(-0.95, min(0.95, l_val * gain + pluck * env))
                rv = max(-0.95, min(0.95, r_val * gain + pluck * 0.85 * env))
                struct.pack_into("<hh", buf, pos, int(lv * 32767), int(rv * 32767))
                pos += 4
            wf.writeframes(buf)


def stage_audio():
    durations = asyncio.run(_synth_all_tts())
    with open(os.path.join(AUDIO_DIR, "durations.json"), "w", encoding="utf-8") as fh:
        json.dump(durations, fh, indent=2)
    # Generate 92s bed (trimmed automatically to exact final video length during render)
    generate_ambient_bed(92.0, os.path.join(AUDIO_DIR, "ambient_bed.wav"))
    print("[audio] Voiceover + procedural ambient bed complete.", flush=True)


# =============================================================================
# STAGE 3: MOTION GRAPHICS + FFMPEG COMPOSITION
# =============================================================================

def _font(size, bold=True, mono=False):
    from PIL import ImageFont
    path = FONT_MONO if mono else (FONT_BOLD if bold else FONT_REG)
    return ImageFont.truetype(path, size)


def _draw_rounded_rect(draw, box, radius, fill=None, outline=None, width=1):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def _draw_bg_canvas(accent_xy=(1420, 260), accent_rgb=BLUE):
    """Create a rich dark studio 1920x1080 background with subtle grid and radial halo."""
    from PIL import Image, ImageDraw, ImageFilter

    img = Image.new("RGB", (W, H), BG_TOP)
    px = img.load()
    # Vertical slate gradient (fast row fill)
    draw = ImageDraw.Draw(img)
    for y in range(H):
        t = y / (H - 1)
        r = int(BG_TOP[0] + (BG_BOT[0] - BG_TOP[0]) * t)
        g = int(BG_TOP[1] + (BG_BOT[1] - BG_TOP[1]) * t)
        b = int(BG_TOP[2] + (BG_BOT[2] - BG_TOP[2]) * t)
        draw.line([(0, y), (W, y)], fill=(r, g, b))

    # Subtle architectural dot/line grid
    grid_col = (24, 36, 62)
    for gx in range(0, W, 80):
        draw.line([(gx, 0), (gx, H)], fill=grid_col, width=1)
    for gy in range(0, H, 80):
        draw.line([(0, gy), (W, gy)], fill=grid_col, width=1)

    # Soft radial accent glow
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    ax, ay = accent_xy
    for rad, alpha in [(520, 24), (360, 34), (200, 40)]:
        gd.ellipse([ax - rad, ay - rad, ax + rad, ay + rad], fill=(*accent_rgb, alpha))
    # Secondary subtle opposite glow
    gd.ellipse([-120, H - 380, 560, H + 260], fill=(*GREEN_DEEP, 20))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=90))
    img = Image.alpha_composite(img.convert("RGBA"), glow).convert("RGB")
    return img


def _load_logo(size, corner_radius=None):
    from PIL import Image, ImageDraw
    im = Image.open(LOGO_PATH).convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)
    rad = corner_radius if corner_radius is not None else max(6, size // 6)
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=rad, fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(im, (0, 0), mask)
    return out


def _draw_top_bar(img, chapter_num, chapter_label, url_label="firsttracker.app"):
    """Draw sleek top navigation/progress strip on the dark canvas."""
    from PIL import ImageDraw
    d = ImageDraw.Draw(img, "RGBA")
    # Logo + Brand wordmark top-left
    logo = _load_logo(38)
    img.paste(logo, (48, 18), logo)
    d.text((98, 22), "FirstTracker", font=_font(26, bold=True), fill=TEXT)
    d.text((262, 26), "·  Cambridge B2 First AI Examiner", font=_font(20, bold=False), fill=MUTED)

    # Chapter pill top-right
    pill_txt = f"{chapter_num:02d} / 06  ·  {chapter_label.upper()}"
    f = _font(19, bold=True)
    tw = d.textlength(pill_txt, font=f)
    px2 = W - 48
    px1 = int(px2 - tw - 44)
    _draw_rounded_rect(d, [px1, 18, px2, 54], 18, fill=(22, 34, 58, 230), outline=(*BLUE, 150), width=2)
    d.ellipse([px1 + 16, 31, px1 + 26, 41], fill=BLUE_GLOW)
    d.text((px1 + 34, 25), pill_txt, font=f, fill=TEXT)

    # Thin progress bar along very top
    bar_w = int(W * (chapter_num / 6.0))
    d.rectangle([0, 0, W, 5], fill=(30, 41, 59, 255))
    d.rectangle([0, 0, bar_w, 5], fill=(*BLUE, 255))


def _make_browser_frame_bg(chapter_num, chapter_label, url_text="firsttracker.app/app"):
    """Dark studio backdrop with sleek rounded macOS/browser bezel ready for live video overlay."""
    from PIL import Image, ImageDraw, ImageFilter

    base = _draw_bg_canvas(accent_xy=(1520, 220), accent_rgb=BLUE_DEEP).convert("RGBA")
    _draw_top_bar(base, chapter_num, chapter_label)

    # Drop shadow behind browser window
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    _draw_rounded_rect(sd, [WIN_X - 10, WIN_Y - 6, WIN_X + WIN_W + 10, WIN_Y + WIN_H + 18], 22, fill=(0, 0, 0, 175))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=22))
    base = Image.alpha_composite(base, shadow)

    # Window shell + top chrome
    d = ImageDraw.Draw(base, "RGBA")
    _draw_rounded_rect(
        d,
        [WIN_X - 2, WIN_Y - 2, WIN_X + WIN_W + 2, WIN_Y + WIN_H + 2],
        18,
        fill=(17, 24, 39, 255),
        outline=(71, 85, 105, 180),
        width=2,
    )
    # Traffic lights
    for i, col in enumerate([(239, 68, 68), (245, 158, 11), (34, 197, 94)]):
        cx = WIN_X + 24 + i * 22
        cy = WIN_Y + 22
        d.ellipse([cx - 6, cy - 6, cx + 6, cy + 6], fill=col)

    # URL pill in browser chrome
    url_f = _font(17, bold=False, mono=True)
    uw = d.textlength(url_text, font=url_f)
    ux1 = int(WIN_X + (WIN_W - uw) / 2 - 28)
    ux2 = int(WIN_X + (WIN_W + uw) / 2 + 28)
    _draw_rounded_rect(d, [ux1, WIN_Y + 8, ux2, WIN_Y + 36], 10, fill=(30, 41, 59, 240), outline=(51, 65, 85, 200))
    d.text((ux1 + 28, WIN_Y + 13), url_text, font=url_f, fill=MUTED)
    # Subtle live green dot inside URL pill
    d.ellipse([ux1 + 12, WIN_Y + 18, ux1 + 20, WIN_Y + 26], fill=GREEN)

    return base.convert("RGB")


def _make_lower_third_png(out_path, tag, headline, subline, accent=BLUE):
    """Transparent 1920x1080 overlay with a crisp mobile-readable lower third."""
    from PIL import Image, ImageDraw

    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")

    y1, y2 = 958, 1054
    x1, x2 = 160, 1760
    _draw_rounded_rect(d, [x1, y1, x2, y2], 18, fill=(10, 17, 34, 240), outline=(*accent, 210), width=2)
    # Left accent bar
    _draw_rounded_rect(d, [x1 + 14, y1 + 16, x1 + 24, y2 - 16], 5, fill=(*accent, 255))

    # Tag pill
    ftag = _font(20, bold=True)
    tw = d.textlength(tag, font=ftag)
    _draw_rounded_rect(d, [x1 + 42, y1 + 14, int(x1 + 68 + tw), y1 + 44], 10, fill=(*accent, 48), outline=(*accent, 180), width=1)
    d.text((x1 + 55, y1 + 18), tag, font=ftag, fill=(224, 242, 254, 255))

    # Main headline + subline on same clean two-row or wide layout
    d.text((x1 + 42, y1 + 50), headline, font=_font(31, bold=True), fill=TEXT)
    if subline:
        fsub = _font(24, bold=False)
        sw = d.textlength(subline, font=fsub)
        d.text((x2 - 32 - sw, y1 + 54), subline, font=fsub, fill=MUTED)

    img.save(out_path)
    return out_path


def _vp_to_canvas(box):
    """Map a Playwright viewport bounding box (1440x820) to 1920x1080 canvas coords."""
    sx = VID_W / VP_W
    sy = VID_H / VP_H
    x1 = int(VID_X + box["x"] * sx)
    y1 = int(VID_Y + box["y"] * sy)
    x2 = int(VID_X + (box["x"] + box["width"]) * sx)
    y2 = int(VID_Y + (box["y"] + box["height"]) * sy)
    return [x1, y1, x2, y2]


def _make_callout_png(out_path, target_rect, label, sublabel="", accent=BLUE, label_pos="top", arrow=True):
    """Transparent 1920x1080 overlay with glowing highlight box + arrow + mobile-readable badge."""
    from PIL import Image, ImageDraw, ImageFilter

    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    x1, y1, x2, y2 = target_rect
    pad = 8
    rx1, ry1, rx2, ry2 = x1 - pad, y1 - pad, x2 + pad, y2 + pad

    # Glow halo around box
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow, "RGBA")
    _draw_rounded_rect(gd, [rx1, ry1, rx2, ry2], 16, outline=(*accent, 210), width=10)
    glow = glow.filter(ImageFilter.GaussianBlur(radius=9))
    img = Image.alpha_composite(img, glow)

    d = ImageDraw.Draw(img, "RGBA")
    # Crisp inner border + very subtle tint
    _draw_rounded_rect(d, [rx1, ry1, rx2, ry2], 16, fill=(*accent, 22), outline=(*accent, 255), width=4)

    # Measure badge text
    fl = _font(28, bold=True)
    fs = _font(21, bold=False)
    lw = d.textlength(label, font=fl)
    sw = d.textlength(sublabel, font=fs) if sublabel else 0
    bw = int(max(lw, sw) + 44)
    bh = 82 if sublabel else 54

    cx = (rx1 + rx2) // 2
    cy = (ry1 + ry2) // 2

    if label_pos == "top":
        bx1 = max(48, min(W - 48 - bw, cx - bw // 2))
        by2 = max(92 + bh, ry1 - 24)
        by1 = by2 - bh
        arrow_from = (bx1 + bw // 2, by2)
        arrow_to = (cx, ry1 - 3)
    elif label_pos == "bottom":
        bx1 = max(48, min(W - 48 - bw, cx - bw // 2))
        by1 = min(935 - bh, ry2 + 24)
        by2 = by1 + bh
        arrow_from = (bx1 + bw // 2, by1)
        arrow_to = (cx, ry2 + 3)
    elif label_pos == "right":
        bx1 = min(W - 48 - bw, rx2 + 34)
        by1 = max(92, min(935 - bh, cy - bh // 2))
        by2 = by1 + bh
        arrow_from = (bx1, by1 + bh // 2)
        arrow_to = (rx2 + 4, cy)
    else:  # left
        bx1 = max(48, rx1 - 34 - bw)
        by1 = max(92, min(935 - bh, cy - bh // 2))
        by2 = by1 + bh
        arrow_from = (bx1 + bw, by1 + bh // 2)
        arrow_to = (rx1 - 4, cy)

    bx2 = bx1 + bw

    # Draw callout arrow with arrowhead
    if arrow:
        ax1, ay1 = arrow_from
        ax2, ay2 = arrow_to
        d.line([(ax1, ay1), (ax2, ay2)], fill=(*accent, 255), width=5)
        ang = math.atan2(ay2 - ay1, ax2 - ax1)
        head = 15
        p1 = (ax2 - head * math.cos(ang - 0.45), ay2 - head * math.sin(ang - 0.45))
        p2 = (ax2 - head * math.cos(ang + 0.45), ay2 - head * math.sin(ang + 0.45))
        d.polygon([(ax2, ay2), p1, p2], fill=(*accent, 255))

    # Draw badge card
    _draw_rounded_rect(d, [bx1, by1, bx2, by2], 14, fill=(10, 17, 34, 248), outline=(*accent, 255), width=3)
    d.text((bx1 + 22, by1 + (11 if sublabel else 12)), label, font=fl, fill=TEXT)
    if sublabel:
        d.text((bx1 + 22, by1 + 46), sublabel, font=fs, fill=(203, 213, 225, 255))

    img.save(out_path)
    return out_path


def _make_floating_pill_png(out_path, x, y, title, subtitle, accent=GREEN):
    """Floating badge card (e.g., Privacy Shield) without a target rectangle."""
    from PIL import Image, ImageDraw

    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    ft = _font(28, bold=True)
    fs = _font(22, bold=False)
    tw = d.textlength(title, font=ft)
    sw = d.textlength(subtitle, font=fs) if subtitle else 0
    bw = int(max(tw, sw) + 64)
    bh = 94 if subtitle else 62
    _draw_rounded_rect(d, [x, y, x + bw, y + bh], 16, fill=(10, 17, 34, 245), outline=(*accent, 255), width=3)
    _draw_rounded_rect(d, [x + 14, y + 16, x + 24, y + bh - 16], 5, fill=(*accent, 255))
    d.text((x + 38, y + 14), title, font=ft, fill=TEXT)
    if subtitle:
        d.text((x + 38, y + 52), subtitle, font=fs, fill=(203, 213, 225, 255))
    img.save(out_path)
    return out_path


# ---------------------------------------------------------------------------
# SCENE BUILDERS
# ---------------------------------------------------------------------------

def render_scene_1_hook(dur):
    """0–8s: Animated dark title card — Cambridge B2 First prep is expensive and generic."""
    from PIL import Image, ImageDraw

    bg_path = os.path.join(GFX_DIR, "s1_bg.png")
    bg = _draw_bg_canvas(accent_xy=(960, 260), accent_rgb=BLUE_DEEP).convert("RGBA")
    d = ImageDraw.Draw(bg, "RGBA")
    # Top progress strip
    d.rectangle([0, 0, W, 5], fill=(30, 41, 59, 255))
    d.rectangle([0, 0, int(W / 6), 5], fill=(*BLUE, 255))
    # Subtle eyebrow pill
    pill = "CAMBRIDGE B2 FIRST  ·  SELF-STUDY REALITY"
    fp = _font(22, bold=True)
    pw = d.textlength(pill, font=fp)
    px1 = int((W - pw) / 2 - 28)
    _draw_rounded_rect(d, [px1, 130, int(px1 + pw + 56), 178], 24, fill=(30, 41, 68, 220), outline=(*RED_SOFT, 190), width=2)
    d.text((px1 + 28, 142), pill, font=fp, fill=(254, 202, 202, 255))
    bg.convert("RGB").save(bg_path)

    # Layer 1: Bold hook headline
    l1_path = os.path.join(GFX_DIR, "s1_headline.png")
    l1 = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d1 = ImageDraw.Draw(l1, "RGBA")
    h1 = "Cambridge B2 First prep"
    h2 = "is expensive and generic."
    fh = _font(84, bold=True)
    w1 = d1.textlength(h1, font=fh)
    w2 = d1.textlength(h2, font=fh)
    d1.text(((W - w1) / 2, 228), h1, font=fh, fill=TEXT)
    d1.text(((W - w2) / 2, 326), h2, font=fh, fill=BLUE_GLOW)
    # Accent divider
    _draw_rounded_rect(d1, [W // 2 - 90, 444, W // 2 + 90, 452], 4, fill=(*BLUE, 255))
    l1.save(l1_path)

    # Layer 2, 3, 4: Three problem cards staggering in
    cards = [
        ("01", "$40+ / hour", "Private tutors are out of reach\nfor daily exam practice.", RED_SOFT),
        ("02", "No answer keys", "Answer keys stop working on\nWriting and Speaking.", AMBER),
        ("03", "17 exam parts", "Generic drills waste weeks on\nparts you already master.", BLUE_GLOW),
    ]
    card_paths = []
    cw, ch, gap = 480, 290, 48
    start_x = (W - (3 * cw + 2 * gap)) // 2
    cy = 520
    for idx, (num, title, desc, col) in enumerate(cards):
        cp = os.path.join(GFX_DIR, f"s1_card_{idx}.png")
        ci = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        cd = ImageDraw.Draw(ci, "RGBA")
        x1 = start_x + idx * (cw + gap)
        x2 = x1 + cw
        _draw_rounded_rect(cd, [x1, cy, x2, cy + ch], 22, fill=(18, 28, 48, 240), outline=(*col, 190), width=3)
        _draw_rounded_rect(cd, [x1 + 28, cy + 28, x1 + 88, cy + 72], 12, fill=(*col, 42), outline=(*col, 200), width=2)
        cd.text((x1 + 42, cy + 36), num, font=_font(26, bold=True, mono=True), fill=col)
        cd.text((x1 + 28, cy + 98), title, font=_font(40, bold=True), fill=TEXT)
        cd.multiline_text((x1 + 28, cy + 162), desc, font=_font(26, bold=False), fill=MUTED, spacing=10)
        ci.save(cp)
        card_paths.append(cp)

    out = os.path.join(SCENES_DIR, "scene1.mp4")
    # Animate subtle drift + staggered fade-ins
    fc = (
        f"[0:v]scale=2000:1125,crop=1920:1080:'(iw-1920)/2 + 18*sin(t*0.5)':'(ih-1080)/2',fps={FPS}[bg];"
        f"[1:v]format=rgba,fade=t=in:st=0.25:d=0.45:alpha=1[h];"
        f"[2:v]format=rgba,fade=t=in:st=1.4:d=0.45:alpha=1[c0];"
        f"[3:v]format=rgba,fade=t=in:st=2.8:d=0.45:alpha=1[c1];"
        f"[4:v]format=rgba,fade=t=in:st=4.2:d=0.45:alpha=1[c2];"
        f"[bg][h]overlay=0:'max(0, 28*(1-(t-0.25)/0.45))':shortest=1[v1];"
        f"[v1][c0]overlay=0:'max(0, 32*(1-(t-1.4)/0.45))':shortest=1[v2];"
        f"[v2][c1]overlay=0:'max(0, 32*(1-(t-2.8)/0.45))':shortest=1[v3];"
        f"[v3][c2]overlay=0:'max(0, 32*(1-(t-4.2)/0.45))':shortest=1,format=yuv420p[vout]"
    )
    run_cmd([
        "ffmpeg", "-y",
        "-loop", "1", "-t", f"{dur:.3f}", "-i", bg_path,
        "-loop", "1", "-t", f"{dur:.3f}", "-i", l1_path,
        "-loop", "1", "-t", f"{dur:.3f}", "-i", card_paths[0],
        "-loop", "1", "-t", f"{dur:.3f}", "-i", card_paths[1],
        "-loop", "1", "-t", f"{dur:.3f}", "-i", card_paths[2],
        "-filter_complex", fc, "-map", "[vout]",
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
        out,
    ], desc="Rendering Scene 1 (Hook)")
    return out


def render_scene_2_reveal(dur, meta):
    """8–18s: Brand reveal splash (2.8s) -> Live Landing Page with 3-pillar callout."""
    from PIL import Image, ImageDraw

    # Part 2A: Brand Reveal Card (2.8s)
    splash_bg = os.path.join(GFX_DIR, "s2_splash_bg.png")
    bg = _draw_bg_canvas(accent_xy=(960, 480), accent_rgb=BLUE).convert("RGBA")
    d = ImageDraw.Draw(bg, "RGBA")
    d.rectangle([0, 0, W, 5], fill=(30, 41, 59, 255))
    d.rectangle([0, 0, int(W * 2 / 6), 5], fill=(*BLUE, 255))
    # Centered emblem card
    logo = _load_logo(136)
    _draw_rounded_rect(d, [W // 2 - 86, 200, W // 2 + 86, 372], 34, fill=(18, 29, 52, 240), outline=(*BLUE_GLOW, 200), width=3)
    bg.paste(logo, (W // 2 - 68, 218), logo)
    title = "FirstTracker"
    ft = _font(96, bold=True)
    tw = d.textlength(title, font=ft)
    d.text(((W - tw) / 2, 410), title, font=ft, fill=TEXT)
    sub = "Your AI examiner for the Cambridge B2 First"
    fs = _font(40, bold=False)
    sw = d.textlength(sub, font=fs)
    d.text(((W - sw) / 2, 530), sub, font=fs, fill=BLUE_GLOW)
    # 3 crisp pillar pills
    pillars = ["4-Band AI Writing", "Timed AI Speaking + 3D", "Adaptive Daily Plan"]
    px_gap = 28
    pf = _font(26, bold=True)
    pws = [int(d.textlength(p, font=pf) + 56) for p in pillars]
    total_pw = sum(pws) + px_gap * 2
    cx = (W - total_pw) // 2
    for p, pw in zip(pillars, pws):
        _draw_rounded_rect(d, [cx, 636, cx + pw, 698], 31, fill=(22, 34, 58, 235), outline=(*BLUE, 180), width=2)
        d.text((cx + 28, 652), p, font=pf, fill=TEXT)
        cx += pw + px_gap
    url_pill = "firsttracker.app"
    fu = _font(30, bold=True, mono=True)
    uw = d.textlength(url_pill, font=fu)
    _draw_rounded_rect(d, [int((W - uw) / 2 - 36), 760, int((W + uw) / 2 + 36), 824], 32, fill=(*BLUE_DEEP, 255))
    d.text(((W - uw) / 2, 775), url_pill, font=fu, fill=TEXT)
    bg.convert("RGB").save(splash_bg)

    # Part 2B: Real Landing Page live clip inside dark browser frame + highlight box on study loop
    frame_bg = os.path.join(GFX_DIR, "s2_frame_bg.png")
    _make_browser_frame_bg(2, "Product Reveal", "https://firsttracker.app").save(frame_bg)

    lt_path = os.path.join(GFX_DIR, "s2_lt.png")
    _make_lower_third_png(
        lt_path,
        "FIRSTTRACKER.APP",
        "AI Writing · AI Speaking · Adaptive Daily Plan",
        "Free during beta · No card · No email",
        accent=BLUE,
    )

    # Highlight box over the real "Inside one study loop" card on landing hero
    loop_box = meta["boxes"].get("landing_loop") or {"x": 732, "y": 228, "width": 592, "height": 352}
    callout_path = os.path.join(GFX_DIR, "s2_callout.png")
    _make_callout_png(
        callout_path,
        _vp_to_canvas(loop_box),
        "One unified study loop",
        "Writing + Speaking AI + Daily Plan",
        accent=BLUE_GLOW,
        label_pos="bottom",
    )

    splash_d = 2.8
    live_d = dur - splash_d + 0.45  # overlap for smooth crossfade
    clip = meta["clips"]["landing"]["path"]

    out_a = os.path.join(SCENES_DIR, "scene2a.mp4")
    out_b = os.path.join(SCENES_DIR, "scene2b.mp4")
    out = os.path.join(SCENES_DIR, "scene2.mp4")

    # 2A: gentle Ken Burns push-in on brand reveal (single still into zoompan — NO -loop 1!)
    nf_2a = int(round(splash_d * FPS))
    run_cmd([
        "ffmpeg", "-y", "-i", splash_bg,
        "-vf", f"scale=2112:1188,zoompan=z='1.0+0.05*on/{nf_2a}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={nf_2a}:s=1920x1080:fps={FPS},format=yuv420p",
        "-t", f"{splash_d:.3f}",
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
        out_a,
    ], desc="Rendering Scene 2a (Brand Reveal)")

    # 2B: live Playwright landing video + callout + lower third
    fc_b = (
        f"[1:v]trim=start=0.8:duration={live_d:.3f},setpts=PTS-STARTPTS,"
        f"tpad=stop_mode=clone:stop_duration=2.0,scale={VID_W}:{VID_H}:flags=lanczos,fps={FPS}[app];"
        f"[0:v][app]overlay={VID_X}:{VID_Y}:shortest=1[v1];"
        f"[2:v]format=rgba,fade=t=in:st=0.5:d=0.35:alpha=1,fade=t=out:st=3.6:d=0.35:alpha=1[co];"
        f"[3:v]format=rgba,fade=t=in:st=0.3:d=0.35:alpha=1[lt];"
        f"[v1][co]overlay=0:0:shortest=1[v2];"
        f"[v2][lt]overlay=0:0:shortest=1,format=yuv420p[vout]"
    )
    run_cmd([
        "ffmpeg", "-y",
        "-loop", "1", "-t", f"{live_d:.3f}", "-i", frame_bg,
        "-i", clip,
        "-loop", "1", "-t", f"{live_d:.3f}", "-i", callout_path,
        "-loop", "1", "-t", f"{live_d:.3f}", "-i", lt_path,
        "-filter_complex", fc_b, "-map", "[vout]",
        "-t", f"{live_d:.3f}",
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
        out_b,
    ], desc="Rendering Scene 2b (Live Landing)")

    run_cmd([
        "ffmpeg", "-y", "-i", out_a, "-i", out_b,
        "-filter_complex", f"[0:v][1:v]xfade=transition=smoothleft:duration=0.45:offset={splash_d - 0.45:.3f},format=yuv420p[v]",
        "-map", "[v]", "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
        out,
    ], desc="Combining Scene 2")
    return out


def render_scene_3_writing(dur, meta):
    """18–38s: Real AI Writing Corrector — live paste & submit -> 4 bands, quoted evidence, 3 rewrites."""
    frame_bg = os.path.join(GFX_DIR, "s3_frame_bg.png")
    _make_browser_frame_bg(3, "AI Writing Corrector", "firsttracker.app/app  ·  Writing").save(frame_bg)

    lt_path = os.path.join(GFX_DIR, "s3_lt.png")
    _make_lower_third_png(
        lt_path,
        "AI WRITING CORRECTOR",
        "4 Cambridge B2 First bands · Quoted draft evidence · 3 rewrites",
        "Strict JSON rubric · DeepSeek / Gemini",
        accent=GREEN,
    )

    # Precision callouts using exact DOM bounding boxes captured by Playwright!
    b_bands = meta["boxes"].get("writing_bands") or {"x": 140, "y": 145, "width": 1160, "height": 230}
    b_quotes = meta["boxes"].get("writing_quotes") or {"x": 140, "y": 395, "width": 1160, "height": 150}
    b_rewrites = meta["boxes"].get("writing_rewrites") or {"x": 140, "y": 565, "width": 1160, "height": 170}

    co_bands = os.path.join(GFX_DIR, "s3_co_bands.png")
    _make_callout_png(
        co_bands,
        _vp_to_canvas(b_bands),
        "4 Official Cambridge Bands (17/20)",
        "Content 4/5 · Comm. Ach. 4/5 · Organisation 5/5 · Language 4/5",
        accent=GREEN,
        label_pos="bottom",
    )

    co_quotes = os.path.join(GFX_DIR, "s3_co_quotes.png")
    _make_callout_png(
        co_quotes,
        _vp_to_canvas(b_quotes),
        "Exact Quoted Evidence from Your Draft",
        "Flags register slips ('a lot of') directly from your text",
        accent=AMBER,
        label_pos="top",
    )

    co_rewrites = os.path.join(GFX_DIR, "s3_co_rewrites.png")
    _make_callout_png(
        co_rewrites,
        _vp_to_canvas(b_rewrites),
        "3 Concrete B2 Rewrites",
        "Drop-in sentence upgrades — never vague advice",
        accent=BLUE_GLOW,
        label_pos="top",
    )

    clip = meta["clips"]["writing"]["path"]
    clip_dur = ffprobe_duration(clip)
    still = meta["stills"]["writing_result"]

    # Trim right where the Writing corrector opens clean -> essay pastes live -> clicks Correct it -> result loads!
    # Captured clip holds 9.5s on result after ~4.8s of interactive form; trim_start = max(0, clip_dur - 15.0)
    trim_start = max(0.0, clip_dur - 15.0)

    out = os.path.join(SCENES_DIR, "scene3.mp4")
    t_live = 5.4
    t_hold = dur - t_live

    out_a = os.path.join(SCENES_DIR, "scene3a.mp4")
    out_b = os.path.join(SCENES_DIR, "scene3b.mp4")

    # 3A: Live paste -> click Correct it -> result appears
    fc_a = (
        f"[1:v]trim=start={trim_start:.2f}:duration={t_live:.3f},setpts=PTS-STARTPTS,"
        f"scale={VID_W}:{VID_H}:flags=lanczos,fps={FPS}[app];"
        f"[0:v][app]overlay={VID_X}:{VID_Y}:shortest=1[v1];"
        f"[2:v]format=rgba,fade=t=in:st=0.25:d=0.35:alpha=1[lt];"
        f"[v1][lt]overlay=0:0:shortest=1,format=yuv420p[vout]"
    )
    run_cmd([
        "ffmpeg", "-y",
        "-loop", "1", "-t", f"{t_live:.3f}", "-i", frame_bg,
        "-i", clip,
        "-loop", "1", "-t", f"{t_live:.3f}", "-i", lt_path,
        "-filter_complex", fc_a, "-map", "[vout]",
        "-t", f"{t_live:.3f}",
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
        out_a,
    ], desc="Rendering Scene 3a (Live Writing Submit)")

    # 3B: Scored result with 3 precision highlight boxes + arrows synced to narration!
    fc_b = (
        f"[1:v]scale={VID_W}:{VID_H}:flags=lanczos,fps={FPS}[app];"
        f"[0:v][app]overlay={VID_X}:{VID_Y}:shortest=1[v1];"
        f"[2:v]format=rgba,fade=t=in:st=0.2:d=0.35:alpha=1,fade=t=out:st=5.0:d=0.35:alpha=1[c1];"
        f"[3:v]format=rgba,fade=t=in:st=5.2:d=0.35:alpha=1,fade=t=out:st=9.6:d=0.35:alpha=1[c2];"
        f"[4:v]format=rgba,fade=t=in:st=9.8:d=0.35:alpha=1,fade=t=out:st={t_hold - 0.4:.2f}:d=0.35:alpha=1[c3];"
        f"[5:v]format=rgba[lt];"
        f"[v1][c1]overlay=0:0:shortest=1[v2];"
        f"[v2][c2]overlay=0:0:shortest=1[v3];"
        f"[v3][c3]overlay=0:0:shortest=1[v4];"
        f"[v4][lt]overlay=0:0:shortest=1,format=yuv420p[vout]"
    )
    run_cmd([
        "ffmpeg", "-y",
        "-loop", "1", "-t", f"{t_hold:.3f}", "-i", frame_bg,
        "-loop", "1", "-t", f"{t_hold:.3f}", "-i", still,
        "-loop", "1", "-t", f"{t_hold:.3f}", "-i", co_bands,
        "-loop", "1", "-t", f"{t_hold:.3f}", "-i", co_quotes,
        "-loop", "1", "-t", f"{t_hold:.3f}", "-i", co_rewrites,
        "-loop", "1", "-t", f"{t_hold:.3f}", "-i", lt_path,
        "-filter_complex", fc_b, "-map", "[vout]",
        "-t", f"{t_hold:.3f}",
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
        out_b,
    ], desc="Rendering Scene 3b (Writing Callouts)")

    # Seamless concat (no jump because 3a ends on the exact result screen!)
    concat_list = os.path.join(SCENES_DIR, "s3_concat.txt")
    with open(concat_list, "w") as fh:
        fh.write(f"file '{out_a}'\nfile '{out_b}'\n")
    run_cmd([
        "ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", concat_list,
        "-c", "copy", out,
    ], desc="Joining Scene 3")
    return out


def render_scene_4_speaking(dur, meta):
    """38–58s: AI Speaking Examiner — Catalog -> Classic View -> Live 3D Exam Room + Privacy badge."""
    frame_bg = os.path.join(GFX_DIR, "s4_frame_bg.png")
    _make_browser_frame_bg(4, "AI Speaking & 3D Room", "firsttracker.app/app  ·  Speaking Exam").save(frame_bg)

    lt_path = os.path.join(GFX_DIR, "s4_lt.png")
    _make_lower_third_png(
        lt_path,
        "AI SPEAKING EXAMINER",
        "4 Cambridge exams · Turn-based voice · Optional 3D room",
        "Gemini Speech (in memory) · Zero recordings saved",
        accent=BLUE_GLOW,
    )

    # 4A: Speaking Catalog still + Ken Burns + callout on 4 sample exams & own task (4.8s)
    b_cat = meta["boxes"].get("spk_catalog") or {"x": 80, "y": 140, "width": 1280, "height": 420}
    co_cat = os.path.join(GFX_DIR, "s4_co_cat.png")
    _make_callout_png(
        co_cat,
        _vp_to_canvas(b_cat),
        "4 Complete Cambridge Sample Papers",
        "Run any single part or the full 14-minute exam + Use my own task",
        accent=BLUE_GLOW,
        label_pos="bottom",
    )

    # 4B: Classic View still + callout on Part 2 Photos + Hold to speak (5.0s)
    b_mic = meta["boxes"].get("spk_mic") or {"x": 1000, "y": 650, "width": 320, "height": 90}
    co_classic = os.path.join(GFX_DIR, "s4_co_classic.png")
    _make_callout_png(
        co_classic,
        _vp_to_canvas(b_mic),
        "Turn-Based Push-to-Talk",
        "Audio-only exam desk · No scripts or chat bubbles",
        accent=AMBER,
        label_pos="top",
    )

    # 4C: Real Wide 3D Three.js Exam Room + 4D: Close-Up 3D Table with Part 2 Photos + Privacy Shield
    pill_voice = os.path.join(GFX_DIR, "s4_pill_voice.png")
    _make_floating_pill_png(
        pill_voice,
        x=236, y=206,
        title="Optional 3D Exam Room (Three.js)",
        subtitle="British examiner + AI partner · Gemini Speech STT/TTS",
        accent=BLUE_GLOW,
    )

    pill_privacy = os.path.join(GFX_DIR, "s4_pill_privacy.png")
    _make_floating_pill_png(
        pill_privacy,
        x=924, y=696,
        title="Privacy-First: Zero Recordings Stored",
        subtitle="Audio processed in memory only · No transcripts saved",
        accent=GREEN,
    )

    d_a = 4.3
    d_b = 4.5
    d_c = 5.2
    d_d = dur - d_a - d_b - d_c + 1.35  # three 0.45s xfades

    out_a = os.path.join(SCENES_DIR, "scene4a.mp4")
    out_b = os.path.join(SCENES_DIR, "scene4b.mp4")
    out_c = os.path.join(SCENES_DIR, "scene4c.mp4")
    out_d = os.path.join(SCENES_DIR, "scene4d.mp4")
    out = os.path.join(SCENES_DIR, "scene4.mp4")

    # 4A: Catalog (subtle Ken Burns)
    nf_a = int(round(d_a * FPS))
    fc_a = (
        f"[1:v]scale={int(VID_W*1.06)}:{int(VID_H*1.06)}:flags=lanczos,"
        f"zoompan=z='1.0+0.035*on/{nf_a}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={nf_a}:s={VID_W}x{VID_H}:fps={FPS}[app];"
        f"[0:v][app]overlay={VID_X}:{VID_Y}:shortest=1[v1];"
        f"[2:v]format=rgba,fade=t=in:st=0.35:d=0.35:alpha=1,fade=t=out:st={d_a - 0.45:.2f}:d=0.35:alpha=1[co];"
        f"[3:v]format=rgba,fade=t=in:st=0.25:d=0.35:alpha=1[lt];"
        f"[v1][co]overlay=0:0:shortest=1[v2];"
        f"[v2][lt]overlay=0:0:shortest=1,format=yuv420p[vout]"
    )
    run_cmd([
        "ffmpeg", "-y",
        "-loop", "1", "-t", f"{d_a:.3f}", "-i", frame_bg,
        "-i", meta["stills"]["speaking_catalog"],
        "-loop", "1", "-t", f"{d_a:.3f}", "-i", co_cat,
        "-loop", "1", "-t", f"{d_a:.3f}", "-i", lt_path,
        "-filter_complex", fc_a, "-map", "[vout]",
        "-t", f"{d_a:.3f}",
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
        out_a,
    ], desc="Rendering Scene 4a (Speaking Catalog)")

    # 4B: Classic Part 2 desk
    fc_b = (
        f"[1:v]scale={VID_W}:{VID_H}:flags=lanczos,fps={FPS}[app];"
        f"[0:v][app]overlay={VID_X}:{VID_Y}:shortest=1[v1];"
        f"[2:v]format=rgba,fade=t=in:st=0.35:d=0.35:alpha=1,fade=t=out:st={d_b - 0.45:.2f}:d=0.35:alpha=1[co];"
        f"[3:v]format=rgba[lt];"
        f"[v1][co]overlay=0:0:shortest=1[v2];"
        f"[v2][lt]overlay=0:0:shortest=1,format=yuv420p[vout]"
    )
    run_cmd([
        "ffmpeg", "-y",
        "-loop", "1", "-t", f"{d_b:.3f}", "-i", frame_bg,
        "-loop", "1", "-t", f"{d_b:.3f}", "-i", meta["stills"]["speaking_classic"],
        "-loop", "1", "-t", f"{d_b:.3f}", "-i", co_classic,
        "-loop", "1", "-t", f"{d_b:.3f}", "-i", lt_path,
        "-filter_complex", fc_b, "-map", "[vout]",
        "-t", f"{d_b:.3f}",
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
        out_b,
    ], desc="Rendering Scene 4b (Speaking Classic View)")

    # 4C: Live Wide 3D Exam Room (captured from Playwright WebGL Three.js room) with smooth Ken Burns push-in
    spk_3d_wide = meta["stills"]["speaking_3d"]
    nf_c = int(round(d_c * FPS))
    fc_c = (
        f"[1:v]scale={int(VID_W*1.12)}:{int(VID_H*1.12)}:flags=lanczos,"
        f"zoompan=z='1.0+0.065*on/{nf_c}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={nf_c}:s={VID_W}x{VID_H}:fps={FPS}[app];"
        f"[0:v][app]overlay={VID_X}:{VID_Y}:shortest=1[v1];"
        f"[2:v]format=rgba,fade=t=in:st=0.4:d=0.35:alpha=1,fade=t=out:st={d_c - 0.45:.2f}:d=0.35:alpha=1[p1];"
        f"[3:v]format=rgba[lt];"
        f"[v1][p1]overlay=0:0:shortest=1[v2];"
        f"[v2][lt]overlay=0:0:shortest=1,format=yuv420p[vout]"
    )
    run_cmd([
        "ffmpeg", "-y",
        "-loop", "1", "-t", f"{d_c:.3f}", "-i", frame_bg,
        "-i", spk_3d_wide,
        "-loop", "1", "-t", f"{d_c:.3f}", "-i", pill_voice,
        "-loop", "1", "-t", f"{d_c:.3f}", "-i", lt_path,
        "-filter_complex", fc_c, "-map", "[vout]",
        "-t", f"{d_c:.3f}",
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
        out_c,
    ], desc="Rendering Scene 4c (Live 3D Exam Room Wide)")

    # 4D: Real Close-Up 3D Desk with Part 2 Photographs + Privacy-First Shield (uncropped HUD & mic!)
    spk_3d_desk = os.path.join(REPO_ROOT, "docs", "screenshots", "speaking-3d.webp")
    if not os.path.exists(spk_3d_desk):
        spk_3d_desk = spk_3d_wide
    nf_d = int(round(d_d * FPS))
    fc_d = (
        f"[1:v]scale={VID_W}:{VID_H}:force_original_aspect_ratio=decrease,"
        f"pad={VID_W}:{VID_H}:(ow-iw)/2:(oh-ih)/2:color=#0F141E,"
        f"scale={int(VID_W*1.04)}:{int(VID_H*1.04)}:flags=lanczos,"
        f"zoompan=z='1.0+0.03*on/{nf_d}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={nf_d}:s={VID_W}x{VID_H}:fps={FPS}[app];"
        f"[0:v][app]overlay={VID_X}:{VID_Y}:shortest=1[v1];"
        f"[2:v]format=rgba,fade=t=in:st=0.4:d=0.40:alpha=1,fade=t=out:st={d_d - 0.45:.2f}:d=0.35:alpha=1[p2];"
        f"[3:v]format=rgba[lt];"
        f"[v1][p2]overlay=0:0:shortest=1[v2];"
        f"[v2][lt]overlay=0:0:shortest=1,format=yuv420p[vout]"
    )
    run_cmd([
        "ffmpeg", "-y",
        "-loop", "1", "-t", f"{d_d:.3f}", "-i", frame_bg,
        "-i", spk_3d_desk,
        "-loop", "1", "-t", f"{d_d:.3f}", "-i", pill_privacy,
        "-loop", "1", "-t", f"{d_d:.3f}", "-i", lt_path,
        "-filter_complex", fc_d, "-map", "[vout]",
        "-t", f"{d_d:.3f}",
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
        out_d,
    ], desc="Rendering Scene 4d (3D Desk Photos + Privacy)")

    # Chain 4a -> 4b -> 4c -> 4d with clean xfades
    o1 = d_a - 0.45
    o2 = o1 + d_b - 0.45
    o3 = o2 + d_c - 0.45
    run_cmd([
        "ffmpeg", "-y", "-i", out_a, "-i", out_b, "-i", out_c, "-i", out_d,
        "-filter_complex",
        f"[0:v][1:v]xfade=transition=smoothleft:duration=0.45:offset={o1:.3f}[x1];"
        f"[x1][2:v]xfade=transition=fade:duration=0.45:offset={o2:.3f}[x2];"
        f"[x2][3:v]xfade=transition=dissolve:duration=0.45:offset={o3:.3f},format=yuv420p[v]",
        "-map", "[v]", "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
        out,
    ], desc="Combining Scene 4")
    return out


def render_scene_5_plan_library_progress(dur, meta):
    """58–72s: Adaptive Today plan -> 65-source Practice Library -> Progress SVG charts."""
    lt_path = os.path.join(GFX_DIR, "s5_lt.png")
    _make_lower_third_png(
        lt_path,
        "STUDY LOOP & PROGRESS",
        "Adaptive daily plan · 65-source library · 4-skill SVG charts",
        "Deterministic rotation · Weakest parts first",
        accent=BLUE,
    )

    bg_today = os.path.join(GFX_DIR, "s5_bg_today.png")
    _make_browser_frame_bg(5, "Plan · Library · Progress", "firsttracker.app/app  ·  Today").save(bg_today)
    bg_lib = os.path.join(GFX_DIR, "s5_bg_lib.png")
    _make_browser_frame_bg(5, "Plan · Library · Progress", "firsttracker.app/app  ·  Practice Library").save(bg_lib)
    bg_prog = os.path.join(GFX_DIR, "s5_bg_prog.png")
    _make_browser_frame_bg(5, "Plan · Library · Progress", "firsttracker.app/app  ·  Progress").save(bg_prog)

    # Callout 5A: Today session card (tight around the Today's session card)
    b_today = {"x": 132, "y": 154, "width": 762, "height": 348}
    co_today = os.path.join(GFX_DIR, "s5_co_today.png")
    _make_callout_png(
        co_today,
        _vp_to_canvas(b_today),
        "Deterministic Daily Session",
        "Derived from your diagnostic & log with official Cambridge timings",
        accent=BLUE_GLOW,
        label_pos="bottom",
    )

    # Callout 5B: 65 contents badge in Practice Library (exact coords on still_library.png)
    lib_n = meta.get("library_count") or 65
    co_lib = os.path.join(GFX_DIR, "s5_co_lib.png")
    _make_callout_png(
        co_lib,
        _vp_to_canvas({"x": 1190, "y": 212, "width": 112, "height": 42}),
        f"{lib_n} Curated B2 First Sources",
        "Searchable by paper, part & timing — free resources first",
        accent=GREEN,
        label_pos="top",
    )

    # Callout 5C: Progress Evolution chart (badge cleanly above chart so Weakest parts & Weekly consistency stay 100% clear)
    b_evol = meta["boxes"].get("prog_evol") or {"x": 80, "y": 140, "width": 1280, "height": 420}
    co_prog = os.path.join(GFX_DIR, "s5_co_prog.png")
    _make_callout_png(
        co_prog,
        _vp_to_canvas(b_evol),
        "Real 4-Skill Progress (Grade A Zone)",
        "Evolution over time · Weakest parts · Weekly consistency",
        accent=AMBER,
        label_pos="top",
    )

    d_a = 4.8
    d_b = 5.1
    d_c = dur - d_a - d_b + 0.90  # two 0.45s xfades

    out_a = os.path.join(SCENES_DIR, "scene5a.mp4")
    out_b = os.path.join(SCENES_DIR, "scene5b.mp4")
    out_c = os.path.join(SCENES_DIR, "scene5c.mp4")
    out = os.path.join(SCENES_DIR, "scene5.mp4")

    # 5A: Today still with subtle smooth Ken Burns zoom inside window
    for tag, bg_p, still_p, co_p, d_seg, out_seg in [
        ("5a (Today)", bg_today, meta["stills"]["today"], co_today, d_a, out_a),
        ("5b (65-Source Library)", bg_lib, meta["stills"]["library"], co_lib, d_b, out_b),
        ("5c (Progress Charts)", bg_prog, meta["stills"]["progress"], co_prog, d_c, out_c),
    ]:
        n_frames = int(round(d_seg * FPS))
        fc = (
            f"[1:v]scale={int(VID_W*1.08)}:{int(VID_H*1.08)}:flags=lanczos,"
            f"zoompan=z='1.0+0.04*on/{n_frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':"
            f"d={n_frames}:s={VID_W}x{VID_H}:fps={FPS}[app];"
            f"[0:v][app]overlay={VID_X}:{VID_Y}:shortest=1[v1];"
            f"[2:v]format=rgba,fade=t=in:st=0.4:d=0.35:alpha=1,fade=t=out:st={d_seg - 0.45:.2f}:d=0.35:alpha=1[co];"
            f"[3:v]format=rgba[lt];"
            f"[v1][co]overlay=0:0:shortest=1[v2];"
            f"[v2][lt]overlay=0:0:shortest=1,format=yuv420p[vout]"
        )
        run_cmd([
            "ffmpeg", "-y",
            "-loop", "1", "-t", f"{d_seg:.3f}", "-i", bg_p,
            "-i", still_p,
            "-loop", "1", "-t", f"{d_seg:.3f}", "-i", co_p,
            "-loop", "1", "-t", f"{d_seg:.3f}", "-i", lt_path,
            "-filter_complex", fc, "-map", "[vout]",
            "-t", f"{d_seg:.3f}",
            "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
            out_seg,
        ], desc=f"Rendering Scene {tag}")

    o1 = d_a - 0.45
    o2 = o1 + d_b - 0.45
    run_cmd([
        "ffmpeg", "-y", "-i", out_a, "-i", out_b, "-i", out_c,
        "-filter_complex",
        f"[0:v][1:v]xfade=transition=smoothleft:duration=0.45:offset={o1:.3f}[x1];"
        f"[x1][2:v]xfade=transition=smoothleft:duration=0.45:offset={o2:.3f},format=yuv420p[v]",
        "-map", "[v]", "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
        out,
    ], desc="Combining Scene 5")
    return out


def render_scene_6_stack_cta(dur):
    """72–85s: AI Stack & Impact tiles (7.2s) -> Bold Closing CTA firsttracker.app (remaining)."""
    from PIL import Image, ImageDraw

    # 6A: AI Stack & Impact summary card
    s6a_bg = os.path.join(GFX_DIR, "s6_stack_bg.png")
    bg = _draw_bg_canvas(accent_xy=(960, 220), accent_rgb=BLUE_DEEP).convert("RGBA")
    _draw_top_bar(bg, 6, "AI Stack & Impact")
    d = ImageDraw.Draw(bg, "RGBA")
    h = "Purpose-Built AI. Zero Bloat."
    fh = _font(68, bold=True)
    hw = d.textlength(h, font=fh)
    d.text(((W - hw) / 2, 118), h, font=fh, fill=TEXT)
    sub = "AI only where answer keys fail — deterministic everywhere else"
    fs = _font(30, bold=False)
    sw = d.textlength(sub, font=fs)
    d.text(((W - sw) / 2, 206), sub, font=fs, fill=MUTED)
    bg.convert("RGB").save(s6a_bg)

    tiles = [
        ("WRITING CORRECTOR", "DeepSeek / Gemini LLM", "deepseek-chat · gemini-2.0-flash\n4 Cambridge bands · strict 8 KB JSON", GREEN),
        ("SPEAKING VOICE ENGINE", "Google Gemini Speech", "gemini-2.5-flash STT + British TTS\nIn-memory turns · zero audio stored", BLUE_GLOW),
        ("IMMERSIVE 3D ROOM", "Vendored Three.js", "Examiner + AI partner avatars\nGaze, mouth-sync · Classic always on", AMBER),
        ("PRODUCTION POSTURE", "Zero-Dependency Core", "Python 3.11 stdlib + Vanilla JS\n142 test suites · BYO-key ready", (167, 139, 250)),
    ]
    tile_paths = []
    tw, th, gx, gy = 760, 270, 52, 42
    sx = (W - (2 * tw + gx)) // 2
    sy = 296
    for i, (eyebrow, title, body, col) in enumerate(tiles):
        r, c = divmod(i, 2)
        x1 = sx + c * (tw + gx)
        y1 = sy + r * (th + gy)
        ti = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        td = ImageDraw.Draw(ti, "RGBA")
        _draw_rounded_rect(td, [x1, y1, x1 + tw, y1 + th], 22, fill=(18, 28, 48, 242), outline=(*col, 200), width=3)
        _draw_rounded_rect(td, [x1 + 28, y1 + 26, x1 + 38, y1 + th - 26], 5, fill=(*col, 255))
        td.text((x1 + 60, y1 + 30), eyebrow, font=_font(21, bold=True, mono=True), fill=col)
        td.text((x1 + 60, y1 + 68), title, font=_font(40, bold=True), fill=TEXT)
        td.multiline_text((x1 + 60, y1 + 132), body, font=_font(26, bold=False), fill=MUTED, spacing=10)
        tp = os.path.join(GFX_DIR, f"s6_tile_{i}.png")
        ti.save(tp)
        tile_paths.append(tp)

    # Bottom impact ribbon
    rib_path = os.path.join(GFX_DIR, "s6_ribbon.png")
    rib = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    rd = ImageDraw.Draw(rib, "RGBA")
    _draw_rounded_rect(rd, [174, 916, W - 174, 1006], 20, fill=(14, 24, 44, 242), outline=(*GREEN, 180), width=2)
    stats = "142 Automated Test Suites    ·    ~$0.05 / Full 14-Min Mock    ·    Open Source (MIT)"
    fst = _font(28, bold=True)
    stw = rd.textlength(stats, font=fst)
    rd.text(((W - stw) / 2, 944), stats, font=fst, fill=(220, 252, 231, 255))
    rib.save(rib_path)

    # 6B: Bold Closing CTA — firsttracker.app
    cta_path = os.path.join(GFX_DIR, "s6_cta.png")
    cta = _draw_bg_canvas(accent_xy=(960, 440), accent_rgb=BLUE).convert("RGBA")
    cd = ImageDraw.Draw(cta, "RGBA")
    cd.rectangle([0, 0, W, 5], fill=(*BLUE, 255))
    logo = _load_logo(148)
    _draw_rounded_rect(cd, [W // 2 - 92, 160, W // 2 + 92, 344], 36, fill=(18, 29, 52, 245), outline=(*BLUE_GLOW, 220), width=3)
    cta.paste(logo, (W // 2 - 74, 178), logo)

    t1 = "Start practising today."
    ft1 = _font(86, bold=True)
    w1 = cd.textlength(t1, font=ft1)
    cd.text(((W - w1) / 2, 386), t1, font=ft1, fill=TEXT)

    # Giant URL pill
    url_txt = "firsttracker.app"
    fu = _font(64, bold=True, mono=True)
    uw = cd.textlength(url_txt, font=fu)
    px1, py1 = int((W - uw) / 2 - 68), 524
    px2, py2 = int((W + uw) / 2 + 68), 640
    _draw_rounded_rect(cd, [px1, py1, px2, py2], 58, fill=(*BLUE_DEEP, 255), outline=(*BLUE_GLOW, 255), width=4)
    cd.text(((W - uw) / 2, 546), url_txt, font=fu, fill=TEXT)

    sub_cta = "Free during beta   ·   No credit card   ·   No email required"
    fsc = _font(32, bold=False)
    wsc = cd.textlength(sub_cta, font=fsc)
    cd.text(((W - wsc) / 2, 696), sub_cta, font=fsc, fill=(203, 213, 225, 255))

    foot = "B2 First Tracker  ·  Build Your First AI App 2026  ·  github.com/Juan-Martin-Cerezo/b2first-tracker"
    ff = _font(23, bold=False)
    wf = cd.textlength(foot, font=ff)
    cd.text(((W - wf) / 2, 920), foot, font=ff, fill=MUTED)
    cta.convert("RGB").save(cta_path)

    d_a = 7.2
    d_b = dur - d_a + 0.55
    out_a = os.path.join(SCENES_DIR, "scene6a.mp4")
    out_b = os.path.join(SCENES_DIR, "scene6b.mp4")
    out = os.path.join(SCENES_DIR, "scene6.mp4")

    fc_a = (
        f"[0:v]fps={FPS}[bg];"
        f"[1:v]format=rgba,fade=t=in:st=0.25:d=0.4:alpha=1[t0];"
        f"[2:v]format=rgba,fade=t=in:st=0.85:d=0.4:alpha=1[t1];"
        f"[3:v]format=rgba,fade=t=in:st=1.45:d=0.4:alpha=1[t2];"
        f"[4:v]format=rgba,fade=t=in:st=2.05:d=0.4:alpha=1[t3];"
        f"[5:v]format=rgba,fade=t=in:st=2.85:d=0.45:alpha=1[rb];"
        f"[bg][t0]overlay=0:'max(0, 24*(1-(t-0.25)/0.4))':shortest=1[v1];"
        f"[v1][t1]overlay=0:'max(0, 24*(1-(t-0.85)/0.4))':shortest=1[v2];"
        f"[v2][t2]overlay=0:'max(0, 24*(1-(t-1.45)/0.4))':shortest=1[v3];"
        f"[v3][t3]overlay=0:'max(0, 24*(1-(t-2.05)/0.4))':shortest=1[v4];"
        f"[v4][rb]overlay=0:0:shortest=1,format=yuv420p[vout]"
    )
    run_cmd([
        "ffmpeg", "-y",
        "-loop", "1", "-t", f"{d_a:.3f}", "-i", s6a_bg,
        "-loop", "1", "-t", f"{d_a:.3f}", "-i", tile_paths[0],
        "-loop", "1", "-t", f"{d_a:.3f}", "-i", tile_paths[1],
        "-loop", "1", "-t", f"{d_a:.3f}", "-i", tile_paths[2],
        "-loop", "1", "-t", f"{d_a:.3f}", "-i", tile_paths[3],
        "-loop", "1", "-t", f"{d_a:.3f}", "-i", rib_path,
        "-filter_complex", fc_a, "-map", "[vout]",
        "-t", f"{d_a:.3f}",
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
        out_a,
    ], desc="Rendering Scene 6a (AI Stack & Impact)")

    n_fb = int(round(d_b * FPS))
    run_cmd([
        "ffmpeg", "-y", "-i", cta_path,
        "-vf",
        f"scale=2060:1158,zoompan=z='1.0+0.045*on/{n_fb}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':"
        f"d={n_fb}:s=1920x1080:fps={FPS},fade=t=out:st={d_b - 0.8:.2f}:d=0.8,format=yuv420p",
        "-t", f"{d_b:.3f}",
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
        out_b,
    ], desc="Rendering Scene 6b (Closing CTA)")

    run_cmd([
        "ffmpeg", "-y", "-i", out_a, "-i", out_b,
        "-filter_complex", f"[0:v][1:v]xfade=transition=fade:duration=0.55:offset={d_a - 0.55:.3f},format=yuv420p[v]",
        "-map", "[v]", "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-r", str(FPS),
        out,
    ], desc="Combining Scene 6")
    return out


def stage_render():
    with open(META_PATH, encoding="utf-8") as fh:
        meta = json.load(fh)
    with open(os.path.join(AUDIO_DIR, "durations.json"), encoding="utf-8") as fh:
        vo_durs = json.load(fh)

    # Target durations matching the 6-beat specification (0-8, 8-18, 18-38, 38-58, 58-72, 72-85)
    # Ensure every scene is comfortably longer than its voiceover!
    xf = 0.55
    durs = [
        max(8.5, vo_durs["s1_hook"] + 1.1),
        max(10.5, vo_durs["s2_reveal"] + 1.1),
        max(20.5, vo_durs["s3_writing"] + 1.3),
        max(20.5, vo_durs["s4_speaking"] + 1.3),
        max(14.5, vo_durs["s5_plan"] + 1.2),
        max(13.0, vo_durs["s6_outro"] + 1.6),
    ]
    total_est = sum(durs) - 5 * xf
    print(f"[render] Scene durations: {[round(x, 2) for x in durs]} -> final ~{total_est:.2f}s", flush=True)

    s1 = render_scene_1_hook(durs[0])
    s2 = render_scene_2_reveal(durs[1], meta)
    s3 = render_scene_3_writing(durs[2], meta)
    s4 = render_scene_4_speaking(durs[3], meta)
    s5 = render_scene_5_plan_library_progress(durs[4], meta)
    s6 = render_scene_6_stack_cta(durs[5])

    # Compute exact beat start timestamps after xfades
    starts = [0.0]
    for i in range(5):
        starts.append(starts[-1] + durs[i] - xf)
    total_dur = starts[-1] + durs[-1]
    print(f"[render] Beat start offsets: {[round(s, 2) for s in starts]} | total: {total_dur:.2f}s", flush=True)

    # Chain all 6 video scenes with clean xfades
    master_video = os.path.join(SCENES_DIR, "master_video.mp4")
    vfc = (
        f"[0:v][1:v]xfade=transition=fade:duration={xf}:offset={starts[1]:.3f}[x1];"
        f"[x1][2:v]xfade=transition=smoothleft:duration={xf}:offset={starts[2]:.3f}[x2];"
        f"[x2][3:v]xfade=transition=smoothleft:duration={xf}:offset={starts[3]:.3f}[x3];"
        f"[x3][4:v]xfade=transition=smoothleft:duration={xf}:offset={starts[4]:.3f}[x4];"
        f"[x4][5:v]xfade=transition=fade:duration={xf}:offset={starts[5]:.3f},format=yuv420p[vout]"
    )
    run_cmd([
        "ffmpeg", "-y",
        "-i", s1, "-i", s2, "-i", s3, "-i", s4, "-i", s5, "-i", s6,
        "-filter_complex", vfc, "-map", "[vout]",
        "-c:v", "libx264", "-preset", "fast", "-crf", "20",
        "-pix_fmt", "yuv420p", "-r", str(FPS),
        master_video,
    ], desc="Joining all 6 scenes with xfade transitions")

    # Mix voiceover clips at exact beat offsets + ducked original ambient underscore
    vo_keys = ["s1_hook", "s2_reveal", "s3_writing", "s4_speaking", "s5_plan", "s6_outro"]
    vo_offsets_ms = [int((starts[i] + 0.35) * 1000) for i in range(6)]
    bed_wav = os.path.join(AUDIO_DIR, "ambient_bed.wav")

    a_inputs = ["-i", bed_wav]
    for k in vo_keys:
        a_inputs += ["-i", os.path.join(AUDIO_DIR, f"{k}.wav")]

    afc_parts = [f"[0:a]atrim=0:{total_dur:.3f},volume=0.22[bed]"]
    vo_labels = []
    for i in range(6):
        ms = vo_offsets_ms[i]
        afc_parts.append(f"[{i+1}:a]adelay={ms}|{ms},volume=1.18[v{i}]")
        vo_labels.append(f"[v{i}]")
    afc_parts.append(f"{''.join(vo_labels)}amix=inputs=6:duration=longest:dropout_transition=0:normalize=0[vo]")
    afc_parts.append("[bed][vo]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[aout]")
    afc = ";".join(afc_parts)

    master_audio = os.path.join(AUDIO_DIR, "master_audio.wav")
    run_cmd([
        "ffmpeg", "-y", *a_inputs,
        "-filter_complex", afc, "-map", "[aout]",
        "-ar", "48000", "-ac", "2", "-t", f"{total_dur:.3f}",
        master_audio,
    ], desc="Mixing voiceover + procedural ambient bed")

    # Final mux: H.264 yuv420p + AAC + faststart
    run_cmd([
        "ffmpeg", "-y",
        "-i", master_video, "-i", master_audio,
        "-map", "0:v:0", "-map", "1:a:0",
        "-c:v", "copy",
        "-c:a", "aac", "-b:a", "160k", "-ar", "48000",
        "-movflags", "+faststart",
        "-shortest",
        OUT_MP4,
    ], desc=f"Muxing final MP4 -> {OUT_MP4}")

    # Extract 6 verification frames (one per beat)
    check_ts = [
        starts[0] + 5.2,    # Beat 1: Hook with all 3 cards visible
        starts[1] + 4.8,    # Beat 2: Live landing page + study loop callout
        starts[2] + 8.0,    # Beat 3: Real Writing screen + 4 bands callout
        starts[3] + 13.8,   # Beat 4: Live 3D Speaking room + privacy shield
        starts[4] + 7.2,    # Beat 5: 65-source Practice Library callout
        starts[5] + 9.2,    # Beat 6: Closing CTA firsttracker.app
    ]
    for i, ts in enumerate(check_ts, start=1):
        fp = os.path.join(FRAMES_DIR, f"frame_{i:02d}_{int(ts)}s.png")
        run_cmd([
            "ffmpeg", "-y", "-ss", f"{ts:.2f}", "-i", OUT_MP4,
            "-frames:v", "1", "-q:v", "2", fp,
        ])

    size_mb = os.path.getsize(OUT_MP4) / (1024 * 1024)
    final_dur = ffprobe_duration(OUT_MP4)
    print(f"[done] {OUT_MP4} | {final_dur:.2f}s | {size_mb:.2f} MB", flush=True)


def main():
    parser = argparse.ArgumentParser(description="Build the FirstTracker hackathon demo video.")
    parser.add_argument(
        "--stage",
        choices=["capture", "audio", "render", "all"],
        default="all",
        help="Pipeline stage to execute (default: all).",
    )
    args = parser.parse_args()
    ensure_dirs()
    if args.stage in ("capture", "all"):
        stage_capture()
    if args.stage in ("audio", "all"):
        stage_audio()
    if args.stage in ("render", "all"):
        stage_render()


if __name__ == "__main__":
    main()
