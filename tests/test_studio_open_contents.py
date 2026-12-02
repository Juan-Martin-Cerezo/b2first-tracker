"""Studio Open Contents: every studio links cleanly to the unified Contents tab.

Replaces the removed inline #gUeChips / collapsible .wtf-panel tests: each of
the four session studios (R&UoE, Writing, Listening, Speaking) now exposes a
single Open contents button (#openContentsRue/W/L/Sp inside #wtfSection*) that
switches to #sessionTabContents filtered to that unit.
"""
import json

from playwright.sync_api import sync_playwright

from helpers import isolated_server, login_owner

URL = isolated_server() + "/"

STUDIOS = [
    ("rue", 1, "studioMonA", "wtfSectionRue", "openContentsRue"),
    ("w", "Essay", "studioMonB", "wtfSectionW", "openContentsW"),
    ("l", 1, "studioFriA", "wtfSectionL", "openContentsL"),
    ("sp", 2, "studioFriB", "wtfSectionSp", "openContentsSp"),
]

out = {}
with sync_playwright() as p:
    browser = p.chromium.launch()
    pg = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page_errors = []
    pg.on("pageerror", lambda e: page_errors.append(str(e)))
    pg.goto(URL + "app", wait_until="networkidle")
    login_owner(pg, URL)
    pg.evaluate("setLang('en')")
    pg.wait_for_function("() => typeof openUnitSession === 'function'", timeout=5000)

    for skill, val, studio_id, sec_id, btn_id in STUDIOS:
        pg.evaluate(
            "([skill, val]) => openUnitSession({skill, value: val, min: 10}, {origin: 'practice', initialTab: 'session'})",
            [skill, val],
        )
        pg.wait_for_function(
            f"() => !document.getElementById('sessionWorkspace').hidden && !document.getElementById('sessionTabSession').hidden && getComputedStyle(document.getElementById('{studio_id}')).display !== 'none'",
            timeout=5000,
        )
        info = pg.evaluate(
            """([secId, btnId]) => {
                const sec = document.getElementById(secId);
                const btn = document.getElementById(btnId);
                if (!sec || !btn) return null;
                const r = btn.getBoundingClientRect();
                return {
                    text: btn.textContent.trim(),
                    w: Math.round(r.width),
                    h: Math.round(r.height),
                    right: Math.round(r.right),
                    sw: document.documentElement.scrollWidth,
                    cw: document.documentElement.clientWidth,
                };
            }""",
            [sec_id, btn_id],
        )
        assert info is not None, f"{skill}: #{sec_id}/#{btn_id} missing"
        assert info["text"] == "Open contents", f"{skill}: unexpected EN label {info['text']!r}"
        assert info["h"] >= 44 and info["w"] >= 44, f"{skill}: button < 44x44: {info}"
        assert info["right"] <= info["cw"] + 1 and info["sw"] <= info["cw"] + 1, f"{skill}: overflow: {info}"

        pg.click(f"#{btn_id}")
        pg.wait_for_function("() => !document.getElementById('sessionTabContents').hidden", timeout=5000)
        rows = pg.eval_on_selector_all("#exLibList a.exlib-row", "els => els.map(e => e.dataset.skill)")
        assert rows and all(s == skill for s in rows), f"{skill}: Contents rows wrong: {rows[:5]}"
        out[skill] = {"btn": info["text"], "rows": len(rows)}

    # Spanish translation check on R&UoE studio
    pg.evaluate("setLang('es'); openUnitSession({skill: 'rue', value: 1, min: 8}, {origin: 'practice', initialTab: 'session'})")
    pg.wait_for_function("() => !document.getElementById('sessionTabSession').hidden", timeout=5000)
    es_label = pg.inner_text("#openContentsRue").strip()
    assert es_label and es_label != "Open contents", f"ES label not translated: {es_label!r}"
    out["es_label"] = es_label

    assert page_errors == [], f"page errors: {page_errors}"
    browser.close()

print(json.dumps(out, ensure_ascii=False, indent=1))
