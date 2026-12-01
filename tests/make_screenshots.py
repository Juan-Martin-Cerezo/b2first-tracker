#!/usr/bin/env python3
"""Regenerate the README screenshots from the real app on an isolated server.

Run from tests/:  uv run --no-project --with playwright python make_screenshots.py
Prints raw PNGs to tests/out/showcase-*.png; tools/webp_showcase.py converts them.
"""
import datetime
import json
import os
import sys
import urllib.request

from playwright.sync_api import sync_playwright

TESTS_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(TESTS_DIR)
sys.path.insert(0, REPO_ROOT)
sys.path.insert(0, TESTS_DIR)

from helpers import isolated_server, login_user  # noqa: E402

OUT = os.path.join(TESTS_DIR, "out")
os.makedirs(OUT, exist_ok=True)
NAME = "showcase-demo"
PASS = "showcase-demo-pass-9"
URL = isolated_server(extra_env={"B2_SPK_TEST_MODE": "1", "B2_OWNER_UIDS": NAME}) + "/"
TODAY = datetime.date.today()
DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


def d(delta):
    return (TODAY + datetime.timedelta(days=delta)).isoformat()


def rich_doc():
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
            "byPart": {"1": {"ok": 1, "n": 2}, "2": {"ok": 1, "n": 2}, "3": {"ok": 1, "n": 2},
                       "4": {"ok": 0, "n": 2}, "5": {"ok": 1, "n": 2}, "6": {"ok": 0, "n": 1},
                       "7": {"ok": 1, "n": 1}},
        },
        "profile": {
            "examDate": d(45), "targetGrade": "A", "skills": {"rue": 4, "w": 3, "l": 4, "sp": 3},
            "hoursWeek": 5, "days": [DAY_KEYS[TODAY.weekday()], DAY_KEYS[(TODAY.weekday() + 2) % 7]],
            "struggles": ["L-GAP"], "strugglesDeclared": ["Lexical gap"], "declaredAt": d(-40),
        },
        "onboarded": True,
        "sessionOffset": 0,
        "updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    }


def put_doc(user, doc):
    req = urllib.request.Request(
        URL + "api/progress?user=" + user["id"],
        data=json.dumps(doc).encode(),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + user["token"]},
        method="PUT",
    )
    with urllib.request.urlopen(req) as r:
        r.read()


MOCK = {
    "bands": {"content": 4, "communicative_achievement": 4, "organisation": 5, "language": 4},
    "total": 17,
    "feedback": {
        "content": "Both task points are covered and the third idea (family habits) is developed.",
        "communicative_achievement": "Consistent formal essay register with a clear line of argument.",
        "organisation": "Four well-linked paragraphs; cohesion never feels mechanical.",
        "language": "Good range of B2 structures with only two noticeable slips.",
    },
    "weaknesses": {
        "content": [], "communicative_achievement": [],
        "organisation": [], "language": ["'a lot of' is informal for this register"],
    },
    "quotes": {"language": ["a lot of teenagers check messages"]},
    "rewrite": [
        "Setting sensible boundaries around phone use protects real conversation.",
        "Messaging apps let families who live far apart stay in regular contact.",
        "Excessive screen time can reduce face-to-face conversation if local friendships are neglected.",
    ],
}

DRAFT = (
    "Technology has dramatically changed how people communicate with one another in daily life. "
    "While some observers argue that smartphones make us feel more isolated, the real picture is more balanced. "
    "Firstly, messaging apps allow families who live far apart to stay in regular contact and share everyday moments, "
    "from a baby's first steps to a Sunday lunch. Moreover, online study groups help students collaborate across "
    "different cities without wasting travel time or money. Nevertheless, excessive screen use can reduce "
    "face-to-face conversation if people neglect local friendships and rely on a phone during dinner. Recent "
    "research suggests that teenagers who set clear boundaries feel less anxious and report stronger relationships "
    "with their parents. Therefore, setting sensible boundaries around phone use is widely considered the healthiest "
    "approach: technology should support real conversation rather than replace it. Used deliberately, it brings "
    "people together instead of pushing them apart."
)


def wait_mic(pg, timeout=30000):
    pg.wait_for_function(
        "() => { const b = document.getElementById('speakingMicBtn');"
        " return b && !b.disabled && b.getAttribute('data-mic-state') === 'ready'; }",
        timeout=timeout,
    )
    pg.wait_for_timeout(160)


def hold(pg, text):
    pg.evaluate("(tx) => { window.__SPK_TEST_AUDIO_STUB__ = true;"
                " window.__SPK_TEST_TRANSCRIPT_FN__ = () => tx; }", text)
    box = pg.locator("#speakingMicBtn").bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    pg.mouse.move(cx, cy)
    pg.mouse.down()
    pg.wait_for_timeout(120)
    pg.mouse.up()


def open_part(pg, part, test_id="01"):
    pg.evaluate("openSpeakingExam()")
    pg.wait_for_selector("#speakingOverlay.is-open")
    pg.wait_for_selector("#speakingCatalogGrid .spk3-exam-card")
    pg.evaluate("(s) => document.querySelector(s).click()",
                f'.spk3-exam-card[data-test-id="{test_id}"] .spk3-chip[data-part="{part}"]')
    pg.wait_for_selector("#speakingViewExam.is-active")
    wait_mic(pg)
    hold(pg, "My name is Juan")
    wait_mic(pg)
    hold(pg, "I live in Buenos Aires")
    wait_mic(pg)
    pg.evaluate("document.getElementById('speaking3dBtn').click()")
    pg.wait_for_selector("#speaking3dStage canvas", timeout=30000)
    pg.wait_for_timeout(3000)


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(args=[
            "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-dev-shm-usage"])
        ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
        pg = ctx.new_page()
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))

        pg.goto(URL + "app", wait_until="networkidle")
        user = login_user(pg, URL, NAME, PASS)
        put_doc(user, rich_doc())
        pg.reload(wait_until="networkidle")
        pg.wait_for_timeout(700)
        pg.evaluate("setLang('en')")
        pg.wait_for_timeout(300)

        # Today
        pg.evaluate("showView('hoy'); window.scrollTo(0,0);")
        pg.wait_for_timeout(600)
        pg.locator("#v-hoy").screenshot(timeout=90000, path=os.path.join(OUT, "showcase-today.png"))

        # Progress
        pg.evaluate("showView('prog'); window.scrollTo(0,0);")
        pg.wait_for_timeout(700)
        pg.evaluate("document.getElementById('gEvol').scrollIntoView({block:'center'})")
        pg.wait_for_timeout(300)
        pg.screenshot(timeout=90000, path=os.path.join(OUT, "showcase-progress.png"))

        # Exam sources / Library
        pg.evaluate("""() => {
            openPracticeLibrary({paper:'all'});
            document.getElementById('practicePartChooser').style.display='none';
            document.getElementById('practiceIntents').style.display='none';
            const c=document.getElementById('practiceLibraryCard');
            c.hidden=false;
            renderExercisesLibrary('practice');
            window.scrollTo(0,0);
        }""")
        pg.wait_for_timeout(700)
        print("library rows:", pg.evaluate("document.querySelectorAll('#pracLibList [data-exlib-item]').length"))
        pg.screenshot(timeout=90000, path=os.path.join(OUT, "showcase-sources.png"))

        # Writing corrector, mocked offline provider so the shot is deterministic
        pg.evaluate("showView('ia'); window.scrollTo(0,0);")
        pg.wait_for_timeout(300)
        pg.route("**/api/ai/writing", lambda r: r.fulfill(
            status=200, content_type="application/json", body=json.dumps(MOCK)))
        pg.select_option("#iaKind", "Essay")
        pg.fill("#iaText", DRAFT)
        pg.click("#iaSubmitBtn")
        pg.wait_for_selector("#iaResult", state="visible", timeout=15000)
        pg.wait_for_timeout(500)
        pg.evaluate("document.getElementById('iaQuota').style.display='none'")
        pg.locator("#iaCard").screenshot(timeout=90000, path=os.path.join(OUT, "showcase-writing.png"))

        # Speaking 3D room, Part 2 (photos on the table)
        open_part(pg, 2)
        pg.screenshot(timeout=90000, path=os.path.join(OUT, "showcase-speaking3d.png"))
        ctx.close()

        # Landing, desktop and mobile full page
        lctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
        lpg = lctx.new_page()
        lpg.goto(URL, wait_until="networkidle")
        lpg.wait_for_timeout(700)
        lpg.screenshot(timeout=90000, path=os.path.join(OUT, "showcase-landing.png"), full_page=True)
        lpg.screenshot(timeout=90000, path=os.path.join(OUT, "showcase-landing-hero.png"))
        lctx.close()

        lmctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=1)
        lmpg = lmctx.new_page()
        lmpg.goto(URL, wait_until="networkidle")
        lmpg.wait_for_timeout(700)
        lmpg.screenshot(timeout=90000, path=os.path.join(OUT, "showcase-landing-mobile.png"), full_page=True)
        lmctx.close()
        browser.close()
        print("page errors:", errors)
        print("shots in", OUT)


if __name__ == "__main__":
    main()
