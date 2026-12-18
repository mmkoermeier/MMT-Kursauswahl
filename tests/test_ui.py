#!/usr/bin/env python3
"""Browser-Test der Oberfläche (Playwright, Chromium): alle Ansichten auf Handy und Desktop ohne JS-Fehler.
Aufruf: python tests/test_ui.py [--shots DIR]   → druckt ALL OK
"""
import argparse, functools, http.server, json, os, threading, sys
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    h = functools.partial(Quiet, directory=ROOT)
    s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), h)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--shots")
    a = ap.parse_args()
    if a.shots:
        os.makedirs(a.shots, exist_ok=True)
    srv = serve()
    base = f"http://127.0.0.1:{srv.server_address[1]}/"
    cat = json.load(open(os.path.join(ROOT, "data", "catalog.json"), encoding="utf-8"))
    tree = cat["tree"]
    opt = lambda parent, pat: next(k for k, v in tree.items() if v[0] == parent and pat in v[3])
    choice = {"mgmt": opt("4331199", "Energy Markets"), "tech": opt("4323768", "Informatik Basismodule")}
    want = ["CIT5230000", "IN0008", "WI000946", "WI001145", "WIB36001", "WI000992", "IN2346", "WI900249"]
    mods = {c: {"sem": s, "status": "planned"} for c, s in zip(want, [1, 1, 1, 1, 2, 2, 3, 4]) if c in cat["modules"]}
    plan = {"v": 1, "choice": choice, "mods": mods, "blocks": [{"id": "j1", "day": 2, "from": "09:00", "to": "13:00", "label": "Werkstudent", "sem": "all"}], "updatedAt": "2026-12-01T00:00:00Z"}
    errors = []
    with sync_playwright() as p:
        b = p.chromium.launch()
        for name, vp in (("phone", {"width": 390, "height": 844}), ("desktop", {"width": 1440, "height": 900})):
            ctx = b.new_context(viewport=vp, locale="de-DE")
            pg = ctx.new_page()
            pg.on("pageerror", lambda e: errors.append(f"{name}: {e}"))
            pg.on("console", lambda m: errors.append(f"{name} console: {m.text}") if m.type == "error" else None)
            pg.goto(base)
            pg.evaluate("p => localStorage.setItem('mmt-plan', JSON.stringify(p))", plan)
            for view in ("uebersicht", "module", "plan", "woche/1", "woche/3", "pruefungen/1", "noten", "einstellungen"):
                pg.goto(base + "#/" + view)
                pg.reload()
                pg.wait_for_selector("#view > *:not(.loading)")
                pg.wait_for_timeout(250)
                txt = pg.inner_text("#view")
                assert len(txt) > 30, f"{name} {view}: leer"
                over = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
                if name == "phone" and view.split("/")[0] not in ("woche",):
                    assert over <= 1, f"{name} {view}: horizontales Scrollen ({over}px)"
                if a.shots:
                    pg.screenshot(path=os.path.join(a.shots, f"{name}_{view.replace('/', '_')}.png"), full_page=True)
            # Übersicht: Bereiche erkannt, Introduction to Programming im Pflichtbereich
            pg.goto(base + "#/uebersicht"); pg.wait_for_timeout(300)
            r = pg.evaluate("() => PLANER.R.assign")
            assert r.get("CIT5230000", "").startswith("tech/"), r
            # Modul-Panel öffnen, Semester ändern
            pg.goto(base + "#/module?m=WI000946"); pg.wait_for_selector(".sheet h2")
            pg.wait_for_timeout(400)
            assert "Energy Markets I" in pg.inner_text(".sheet h2")
            if a.shots:
                pg.screenshot(path=os.path.join(a.shots, f"{name}_sheet.png"))
            pg.select_option(".sheet [data-f=sem]", "2")
            pg.wait_for_timeout(200)
            assert pg.evaluate("() => PLANER.plan.mods.WI000946.sem") == 2
            pg.keyboard.press("Escape"); pg.wait_for_timeout(200)
            assert pg.is_hidden("#sheet")
            # Suche und Hinzufügen
            pg.goto(base + "#/module"); pg.fill("#mq", "energy trading"); pg.wait_for_timeout(200)
            assert pg.locator(".mrow").count() >= 1
            # Filter Benotung: ohne Klausur → keine Modulzeile mit "Klausur 100 %"
            pg.goto(base + "#/module"); pg.fill("#mq", ""); pg.select_option("[data-mf=form]", "k0"); pg.wait_for_timeout(300)
            assert pg.locator(".mrow").count() > 20
            assert "Klausur 100 %" not in pg.inner_text("#mlist")
            pg.select_option("[data-mf=form]", "k100"); pg.wait_for_timeout(300)
            assert "ohne Klausur" not in pg.inner_text("#mlist")
            pg.select_option("[data-mf=form]", ""); pg.wait_for_timeout(100)
            # Notenrechner: Note und Erwartung eintragen, Hochrechnung reagiert
            pg.evaluate("() => { const p = PLANER.plan; p.mods.CIT5230000.grade = '1,3'; p.mods.CIT5230000.status = 'passed'; localStorage.setItem('mmt-plan', JSON.stringify(p)); }")
            pg.goto(base + "#/noten"); pg.reload(); pg.wait_for_selector(".lev")
            before = pg.inner_text(".lev")
            first = pg.locator("[data-expect]").first
            first.select_option("1"); pg.wait_for_timeout(300)
            assert pg.inner_text(".lev") != before or "1,0" in pg.inner_text(".lev")
            pg.select_option("#gTarget", "1.3"); pg.wait_for_timeout(200)
            assert "Zielnote" in pg.inner_text("#view")
            if a.shots:
                pg.screenshot(path=os.path.join(a.shots, f"{name}_noten.png"), full_page=True)
            # Historie: neue Module filtern, Historie im Modul
            pg.goto(base + "#/module"); pg.fill("#mq", ""); pg.check("[data-mf=neu]"); pg.wait_for_timeout(300)
            assert pg.locator(".mrow").count() >= 1 and "neu" in pg.inner_text("#mlist")
            pg.uncheck("[data-mf=neu]"); pg.wait_for_timeout(100)
            pg.goto(base + "#/module?m=WI000946"); pg.wait_for_selector(".sheet .hist")
            assert "In TUMonline seit" in pg.inner_text(".sheet")
            if a.shots:
                pg.locator(".sheet .hist").scroll_into_view_if_needed(); pg.screenshot(path=os.path.join(a.shots, f"{name}_historie.png"))
            pg.keyboard.press("Escape")
            # Modul außerhalb des Studienplans anlegen
            pg.goto(base + "#/module"); pg.click(".addout summary")
            pg.fill("#outForm [name=code]", "XY0001"); pg.fill("#outForm [name=n]", "Externes Seminar"); pg.fill("#outForm [name=cr]", "5")
            pg.click("#outForm button"); pg.wait_for_selector(".sheet h2")
            assert pg.evaluate("() => PLANER.plan.custom.XY0001.cr") == 5
            pg.select_option(".sheet [data-f=sem]", "2"); pg.wait_for_timeout(200)
            pg.select_option(".sheet [data-f=assign]", "wtw"); pg.wait_for_timeout(200)
            assert pg.evaluate("() => PLANER.R.assign.XY0001") == "wtw"
            pg.keyboard.press("Escape")
            # Eigener Termin
            pg.goto(base + "#/woche/1"); pg.wait_for_timeout(200)
            n0 = pg.evaluate("() => PLANER.plan.blocks.length")
            pg.click("#blk button"); pg.wait_for_timeout(200)
            assert pg.evaluate("() => PLANER.plan.blocks.length") == n0 + 1
            ctx.close()
        b.close()
    srv.shutdown()
    if errors:
        print("\n".join(errors))
        sys.exit(1)
    print("ALL OK")


if __name__ == "__main__":
    main()
