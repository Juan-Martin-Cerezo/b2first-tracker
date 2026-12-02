"""Phase 48 acceptance: the six surgical UI fixes.

Runs against the isolated server and the shared throwaway account. The
listening cards are checked with a seeded MAT index so the test does not
depend on the PDFs being present on the machine.
"""
import os

from playwright.sync_api import sync_playwright

from helpers import isolated_server, login_owner

URL = isolated_server() + "/"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
os.makedirs(OUT, exist_ok=True)

ALLOWED_RESOURCE_NAMES = {
    "Questions",
    "Audio",
    "Tapescript",
    "Answer key",
    "Lesson plan",
    "Lesson plan audio",
    "Teacher guide",
    "Tapescript and key",
    "Online practice",
}

out = {}
with sync_playwright() as p:
    browser = p.chromium.launch()
    pg = browser.new_page(viewport={"width": 1280, "height": 1000})
    page_errors = []
    pg.on("pageerror", lambda e: page_errors.append(str(e)))
    pg.goto(URL + "app", wait_until="networkidle")
    login_owner(pg, URL)
    pg.evaluate("setLang('en')")
    pg.wait_for_timeout(400)

    # 1. On desktop (1280px), Today's header "Log session" button (.today-log-btn) opens #soloModal
    #    (while #qlFab is reserved for mobile/tablet compact scroll).
    pg.evaluate("showView('hoy')")
    pg.wait_for_function("() => document.querySelector('.view.active')?.id === 'v-hoy'", timeout=5000)
    modal_title = pg.eval_on_selector(
        "#soloModal [data-i18n='solo_title']", "el => el.textContent.trim()"
    )
    log_btn_title = pg.get_attribute("#v-hoy .today-log-btn", "title")
    pg.click("#v-hoy .today-log-btn")
    pg.wait_for_selector("#soloModal", state="visible")
    assert pg.is_visible("#soloModal"), "Today Log session button did not open #soloModal"
    assert log_btn_title.lower() == modal_title.lower(), (
        f"Log button title {log_btn_title!r} does not match modal title {modal_title!r}"
    )
    pg.evaluate("closeSoloModal()")
    out["1_log_btn_opens_solo"] = {"title": log_btn_title, "modal": modal_title}

    # 2. No rotation matrix anywhere.
    body = pg.evaluate("document.body.innerText")
    for banned in ("Fortnightly", "AUTOMATED CYCLE", "WEEK A"):
        assert banned not in body, f"rotation text still rendered: {banned!r}"
    assert not pg.evaluate("!!document.getElementById('rotCardWkA')"), "rotCardWkA still in the DOM"
    out["2_rotation_gone"] = True

    # 3. Parts live inside Practice (#practicePartChooser), in paper order.
    assert not pg.evaluate("!!document.getElementById('v-partes')"), "#v-partes still exists"
    assert not pg.evaluate("!!document.querySelector(\"nav button[data-view='partes']\")"), (
        "Parts nav entry still exists"
    )
    pg.click("nav button[data-view='practice']")
    pg.wait_for_function("() => document.querySelector('.view.active')?.id === 'v-practice'", timeout=5000)
    assert pg.evaluate("!!document.querySelector('#v-practice #practicePartChooser')"), (
        "#practicePartChooser is not inside #v-practice"
    )
    folders = pg.eval_on_selector_all(
        "#practicePartChooser .ppc-group h3", "els => els.map(e => e.textContent.trim())"
    )
    order = ["Reading & Use of English", "Listening", "Speaking", "Writing"]
    positions = [folders.index(name) for name in order]
    assert positions == sorted(positions), f"paper order wrong: {folders}"
    out["3_parts_in_practice"] = folders

    # 4. Listening resources live inside Session Contents with human-readable labels (no internal codes).
    pg.evaluate(
        """() => {
        const keys = ['lS1','lS2','lFS1','lFS2','auS1',
          'auS2p1','auS2p2','auS2p3','auS2p4',
          'auFS1p1','auFS1p2','auFS1p3','auFS1p4','auFS2',
          'tsS1','tsFS1','lkS1','lkFS1',
          'lpL1','lpL2','lpL3','lpL4','fL1','fL2','fL3','fL4',
          'fL1a','fL2a','fL3a','fL4a',
          'hbA1','hbA2p1','hbA2p2','hbA2p3','hbA2p4',
          'hbFSp1','hbFSp2','hbFSp3','hbFSp4','hbFS2','hb','hbFS','lGuide'];
        MAT = {};
        keys.forEach(k => { MAT[k] = '/files/test-' + k + '.pdf'; });
        openUnitSession({skill:'l',value:1,min:10},{origin:'practice',initialTab:'contents',expanded:true,exlibPaper:'l',exlibPart:'all'});
    }"""
    )
    pg.wait_for_function("() => !document.getElementById('sessionTabContents').hidden", timeout=5000)
    rows = pg.eval_on_selector_all(
        "#exLibList a.exlib-row",
        "els => els.map(a => a.dataset.name || a.textContent.trim())",
    )
    assert rows, "no listening rows rendered in Session Contents"
    for opaque in ("auS2p3", "hbA2p1", "tsS1", "lkS1"):
        assert not any(opaque in r for r in rows), f"internal code shown as a row label: {opaque}"
    pg.click("#sessionCloseBtn")
    pg.wait_for_function("() => document.getElementById('sessionWorkspace').hidden", timeout=5000)
    out["4_listening_rows"] = len(rows)

    # 5. One Progress screen with the charts inside it.
    assert not pg.evaluate("!!document.querySelector(\"nav button[data-view='graf']\")"), (
        "Charts nav entry still exists"
    )
    assert not pg.evaluate("!!document.getElementById('v-graf')"), "#v-graf still exists"
    pg.click("nav button[data-view='prog']")
    pg.wait_for_function("() => document.querySelector('.view.active')?.id === 'v-prog'", timeout=5000)
    for chart_id in ("gEvol", "gPart", "gCons"):
        assert pg.evaluate(f"!!document.querySelector('#v-prog #{chart_id}')"), (
            f"{chart_id} is not inside #v-prog"
        )
    out["5_one_progress"] = True

    # 6. The progression gates are read-only cards (3 stages) and PLAN has no thresholds/timers.
    assert pg.eval_on_selector_all("#gates input", "els => els.length") == 0, (
        "the matrix still has inputs"
    )
    assert pg.eval_on_selector_all("#gates .gate-stage-card", "els => els.length") == 3, (
        "the matrix does not have one card per stage"
    )
    pg.click("nav button[data-view='plan']")
    pg.wait_for_function("() => document.querySelector('.view.active')?.id === 'v-plan'", timeout=5000)
    assert not pg.evaluate("!!document.getElementById('pE0w')"), (
        "PLAN still exposes the threshold input"
    )
    plan_text = pg.evaluate("document.getElementById('v-plan').innerText")
    assert "Thresholds" not in plan_text, "PLAN still shows the thresholds card"
    assert "Exam Timers" not in plan_text, "PLAN still shows the exam timers card"
    pg.click("nav button[data-view='prog']")
    pg.wait_for_function("() => document.querySelector('.view.active')?.id === 'v-prog'", timeout=5000)
    stage_cards = pg.eval_on_selector_all(
        "#gates .gate-stage-card",
        "cards => cards.map(c => ({title: c.querySelector('h3').innerText.trim(), gates: c.querySelectorAll('.gate-row').length}))",
    )
    assert len(stage_cards) == 3 and all(sc["gates"] >= 3 for sc in stage_cards), (
        f"unexpected stage cards: {stage_cards}"
    )
    pg.locator("#gates").screenshot(path=os.path.join(OUT, "progress_matrix.png"))
    out["6_matrix_read_only"] = stage_cards

    # 7. Errors legend: every code explained, every log pill titled.
    pg.evaluate(
        """() => {
        D.errs = [
          {date: today(), code: 'L-GAP', desc: 'vocabulary', fix: 'review'},
          {date: today(), code: 'G-ERR', desc: 'grammar', fix: 'review'},
          {date: today(), code: 'T-MIS', desc: 'distractor', fix: 'review'},
          {date: today(), code: 'T-LIM', desc: 'time', fix: 'review'}
        ];
        save(); refreshAll();
    }"""
    )
    pg.evaluate("showView('err')")
    pg.wait_for_timeout(400)
    legend = pg.evaluate("document.getElementById('errLegend').innerText")
    rows = pg.eval_on_selector_all(
        "#errLegend tbody tr",
        "els => els.map(tr => [...tr.children].map(td => td.innerText.trim()))",
    )
    assert len(rows) == 4, f"legend does not list four codes: {rows}"
    for row in rows:
        assert row[0], f"legend row has no code: {row}"
        assert row[2], f"legend row has no explanation: {row}"
        assert row[3], f"legend row has no example: {row}"
    titles = pg.eval_on_selector_all(
        "#errList .pill", "els => els.map(e => e.getAttribute('title') || '')"
    )
    for code in ("L-GAP", "G-ERR", "T-MIS", "T-LIM"):
        assert code in legend, f"{code} missing from the legend"
        assert any(code in title for title in titles), f"{code} missing from a log pill title"
    pg.locator("#errLegend").screenshot(path=os.path.join(OUT, "errors_legend.png"))
    out["7_errors_legend"] = [row[0] for row in rows]

    # 8. No page errors for the whole run.
    assert page_errors == [], f"page errors: {page_errors}"
    out["8_errors"] = page_errors
    browser.close()

print(__import__("json").dumps(out, ensure_ascii=False, indent=1))
