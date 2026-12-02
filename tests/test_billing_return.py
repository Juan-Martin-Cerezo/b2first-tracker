"""Free beta: there is no billing module, checkout or billing portal.

The product no longer ships Stripe/billing code, so this suite pins the
current shipped shape instead of a checkout round-trip:

  1. No importable `billing` module exists.
  2. /api/billing/{checkout,portal,status} are not routes (404).
  3. /api/plan serves the free "service" tier (no "pro"/Stripe source).
  4. `/app?billing=success` (an old provider return URL) is harmless: the app
     loads with no JS errors and shows no billing/checkout copy.

    cd tests && uv run --no-project --quiet --with playwright --with httpx python test_billing_return.py
"""
import importlib.util
import json
import sys
import urllib.error
import urllib.request

from helpers import isolated_server, login_user

failed = []


def check(name, cond, detail=""):
    print(("OK   " if cond else "FAIL ") + name + ((" :: " + str(detail)) if not cond and detail else ""))
    if not cond:
        failed.append(name)


def api(base, method, path, payload=None, token=None):
    data = json.dumps(payload).encode() if payload is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(base + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req) as r:
            body = r.read().decode()
            return r.status, body
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def main():
    URL = isolated_server()

    check("no billing module is shipped", importlib.util.find_spec("billing") is None)

    user = json.loads(api(URL, "POST", "/api/register",
                          {"name": "billing-return", "password": "billing-return-pass-9"})[1])
    token = user["token"]

    for path in ("/api/billing/checkout", "/api/billing/portal"):
        st, body = api(URL, "POST", path, {}, token)
        check(f"{path} is not a route (404)", st == 404, f"{st} {body[:80]}")
    st, body = api(URL, "GET", "/api/billing/status", token=token)
    check("/api/billing/status is not a route (404)", st == 404, f"{st} {body[:80]}")

    st, body = api(URL, "GET", "/api/plan", token=token)
    plan = json.loads(body) if st == 200 else {}
    check("/api/plan is reachable", st == 200, f"{st} {body[:80]}")
    check("plan is the free service tier",
          plan.get("plan") == "service" and plan.get("source") == "service",
          f"{plan.get('plan')}/{plan.get('source')}")
    check("plan carries no Stripe/billing source",
          "stripe" not in json.dumps(plan).lower() and "billing" not in json.dumps(plan).lower(),
          body[:120])

    # ---- Browser side: an old provider return URL must be harmless ----------
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        browser = p.chromium.launch()
        pg = browser.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(URL + "/app", wait_until="networkidle")
        login_user(pg, URL + "/", "billing-return", "billing-return-pass-9")

        pg.goto(URL + "/app?billing=success", wait_until="networkidle")
        pg.wait_for_timeout(1000)

        check("app boots from an old billing return URL", pg.evaluate("!!document.getElementById('topbar')"))
        check("no JS errors on the billing return URL", errs == [], str(errs[:3]))
        text = pg.evaluate("document.body.innerText").lower()
        for word in ("stripe", "checkout", "subscribe", "billing"):
            check(f"no {word!r} copy on screen", word not in text)
        browser.close()

    print()
    print("NOTE: no billing integration exists (free beta) — nothing to verify against Stripe.")
    if failed:
        print("VERDICT: FAIL", failed)
        sys.exit(1)
    print("VERDICT: ok")


if __name__ == "__main__":
    main()
