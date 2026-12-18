#!/usr/bin/env python3
"""Fetch the MMT module data from TUMonline (read-only GET requests, no login).

Reads config.json and writes
  data/catalog.json   study plan tree, modules, courses with dates and places, registration periods, exams
  data/desc.json      module descriptions (loaded by the planner only when a module is opened)
  data/report.txt     short summary of the run

Usage: python scripts/fetch.py [--only CODE,CODE] [--out data]
Exit code 0 = data written, 1 = run failed (nothing written).
"""
import argparse, concurrent.futures as cf, datetime, html, json, os, re, sys, threading, time
import urllib.request, urllib.error, urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from grading import grading  # noqa: E402
import history  # noqa: E402

BASE = "https://campus.tum.de/tumonline"
REST = BASE + "/ee/rest/"
MOD = REST + "slc.cm.reg/student/modules/detail/"
GRP = REST + "slc.tm.cp/student/courseGroups/"
CP = REST + "slc.tm.cp/student/"
EXAMS = REST + "slc.xm.exd/exExamOffer"
TREE = (BASE + "/wbStpCs.cbSpoTree?pStStudiumNr=&pStPersonNr=&pIsStudSicht=FALSE&pShowErg=J"
        "&pHideInactive=TRUE&pCaller=&pAction=0")
UA = "Mozilla/5.0 (X11; Linux x86_64) MMT-Modulplaner (read-only, github.com)"
WORKERS = 4

DESC = {"Turnus": "turnus", "Sprache": "sprache", "Moduldauer": "dauer", "(Empfohlene) Voraussetzungen": "vora",
        "Angestrebte Lernergebnisse": "lern", "Inhalt": "inhalt", "Lehr- und Lernmethode": "lehr", "Literatur": "lit",
        "Name(n)": "verantw", "Beschreibung der Studien-/Prüfungsleistungen": "pruef", "Gesamtstunden": "h0",
        "Präsenzstunden": "h1", "Eigenstudiumstunden": "h2", "Prüfungswiederholung im Folgesemester": "whF",
        "Prüfungswiederholung am Semesterende": "whE", "Modulniveau": "niveau"}
DESC_EN = {"Frequency": "turnus", "Language": "sprache", "Duration": "dauer", "(Recommended) Prerequisites": "vora",
           "Intended Learning Outcomes": "lern", "Content": "inhalt", "Teaching and Learning Methods": "lehr",
           "Reading List": "lit", "Description of exams and course work": "pruef"}

stats = {"req": 0, "err": 0}
lock = threading.Lock()


def log(*a):
    print(datetime.datetime.now().strftime("%H:%M:%S"), *a, flush=True)


def get(url, text=False):
    last = ""
    for k in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html" if text else "application/json"})
            with urllib.request.urlopen(req, timeout=60) as r:
                body = r.read().decode("utf-8", "replace")
                with lock:
                    stats["req"] += 1
                return body if text else json.loads(body)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            last = f"HTTP {e.code}"
            if e.code in (401, 403):
                break
        except Exception as e:  # network errors, timeouts, bad JSON
            last = str(e)[:80]
        time.sleep(0.8 * (k + 1))
    with lock:
        stats["err"] += 1
    raise RuntimeError(f"{last} {url[len(BASE):][:100]}")


def val(x):
    return x.get("value") if isinstance(x, dict) and "value" in x else x


def good(s):
    s = "" if s is None else str(s).strip()
    return s not in ("", "-") and not re.match(r"^(siehe (englische|deutsche)|see (english|german))", s, re.I)


def txt(x, prefer="de"):
    """Text of a langdata value: preferred language first, then the other, then the session value."""
    if not isinstance(x, dict):
        return str(x) if good(x) else ""
    tr = (x.get("translations") or {}).get("translation") or []
    for lg in (prefer, "en" if prefer == "de" else "de"):
        for t in tr:
            if t.get("lang") == lg and good(t.get("value")):
                return str(t["value"])
    return str(x["value"]) if good(x.get("value")) else ""


def sem_key(s):  # "2026W" -> sortable
    return int(s[:4]) * 2 + (1 if s[4] == "W" else 0)


def sem_add(s, n):
    k = sem_key(s) + n
    return f"{k // 2}{'W' if k % 2 else 'S'}"


# ---------------- study plan tree ----------------
def tree_children(cv, sj, k):
    t = get(f"{TREE}&pStpStpNr={cv}&pSJNr={sj}&pStpKnotenNr={k}&pId=kn{k}", text=True) or ""
    out = []
    for m in re.finditer(r'<tr class="coRow[^"]*" id="kn(\d+)">([\s\S]*?)</tr>', t):
        s = re.search(r'<span class="KnotenText[^"]*" title="([^"]*)">([\s\S]*?)</span>', m.group(2))
        if not s:
            continue
        title = html.unescape(s.group(1))
        label = html.unescape(re.sub(r"<[^>]+>", "", s.group(2))).strip()
        is_mod = bool(re.search(r"Modulknoten|Module node", title))
        kind = "M" if is_mod else ("C" if re.search(r"Regelknoten|SPO-Version|Rule node", title) else "")
        if not kind:
            continue
        light = re.search(r"detail/light/(\d+)/", m.group(2))
        ects = (re.search(r'<div class="R[^"]*">\s*<span>([^<]*)</span>', m.group(2)) or [None, ""])[1].strip()
        code, name = "", label
        mm = re.match(r"^\[([^\]]+)\]\s*(.*)$", label)
        if mm:
            code, name = mm.group(1), mm.group(2)
        role = re.sub(r"\s*\[.*$", "", title).strip()   # Pflichtfach, Wahlfach, Wahlpflichtfach, Studienschwerpunkt, Regelknoten
        out.append({"id": m.group(1), "kind": kind, "code": code, "name": name, "ects": ects, "role": role,
                    "mid": int(light.group(1)) if light else 0, "exp": "cs_loadSubElems" in m.group(2)})
    return out


def crawl_tree(cv, sj, root):
    tree, queue, errors = {}, [str(root)], 0
    with cf.ThreadPoolExecutor(WORKERS) as ex:
        while queue:
            futs = {ex.submit(tree_children, cv, sj, int(k)): k for k in queue}
            queue = []
            for f in cf.as_completed(futs):
                k = futs[f]
                try:
                    kids = f.result()
                except Exception as e:
                    errors += 1
                    log("Baumfehler", k, e)
                    continue
                for x in kids:
                    if x["id"] in tree:
                        continue
                    x["parent"] = k
                    tree[x["id"]] = x
                    if x["kind"] == "C" and x["exp"]:
                        queue.append(x["id"])
    return tree, errors


# ---------------- modules ----------------
def classify_exam(p):
    """Short exam form tags from the free text of the exam description."""
    p = (p or "").lower()
    tags = []
    for tag, pat in (("Klausur", r"klausur|written exam|schriftliche prüfung|written examination"),
                     ("Mündlich", r"mündlich|oral exam"),
                     ("Ausarbeitung", r"seminararbeit|wissenschaftliche ausarbeitung|hausarbeit|term paper|seminar paper|written paper|essay|report|bericht"),
                     ("Präsentation", r"präsentation|presentation|vortrag"),
                     ("Projekt", r"projektarbeit|project work|projekt"),
                     ("Übungsleistung", r"übungsleistung|assignment|exercise")):
        if re.search(pat, p):
            tags.append(tag)
    return tags


def module_detail(mid, tid):
    j = get(f"{MOD}{mid}/{tid}")
    d = j and j.get("resource") and j["resource"][0]["content"].get("moduleTemplateDetailDto")
    if not d:
        return None
    f = {}
    for g in ((d.get("nodeDescription") or {}).get("nodeDescriptionGroupingDtos") or []):
        for v in g.get("nodeDescriptionValueDtos") or []:
            dn = v.get("descriptionName")
            key = DESC.get(txt(dn)) or DESC_EN.get(txt(dn, "en")) or DESC.get(val(dn)) or DESC_EN.get(val(dn))
            if not key:
                continue
            vals = v.get("descriptionValues")
            vals = vals if isinstance(vals, list) else list((vals or {}).values())
            got = []
            for x in vals:
                t = txt(x)
                if t and t not in got:
                    got.append(t)
            if got:
                f[key] = "\n".join(got)
    cr = d.get("credits")
    return {"code": d.get("identification") or "", "n": txt(d.get("name")), "ne": txt(d.get("name"), "en"),
            "cr": cr.get("value") if isinstance(cr, dict) else cr, "dept": txt((d.get("organisation") or {}).get("name")),
            "f": f}


def list_term(mid, tid):
    """Courses of a module in one semester: [[courseId, type, sws, lecturers, title, grouping]]"""
    l = get(f"{MOD}{mid}/{tid}/courseGroupings/courses")
    out = []
    for r in (l or {}).get("resource") or []:
        g = r["content"].get("cmNodeListItemDto") or {}
        c = get(f"{MOD}{mid}/{tid}/courseGroupings/courses/{g.get('id')}")
        for rr in (c or {}).get("resource") or []:
            d = rr["content"].get("coPersonalCourseDetailsDto")
            if not d:
                continue
            ppl = []
            for x in sorted(d.get("lectureships") or [], key=lambda x: x.get("sort") or 0):
                p = x.get("identityLibDto") or {}
                nm = f"{p.get('firstName', '')} {p.get('lastName', '')}".strip()
                if nm and nm not in ppl:
                    ppl.append(nm)
            out.append([d["id"], txt(d.get("courseTypeShortName")), d.get("duration"), ", ".join(ppl),
                        txt(d.get("courseTitle")), txt(g.get("name"))])
    return out


def letter(t):
    t = (t or "").lower()
    w, s = "winter" in t, "sommer" in t or "summer" in t
    return "B" if w and s else "W" if w else "S" if s else "U"


def offered(mid, tid):
    """Gab es in diesem Semester Lehrveranstaltungen? (nur ein Abruf, für die Historie)"""
    l = get(f"{MOD}{mid}/{tid}/courseGroupings/courses")
    return len((l or {}).get("resource") or [])


def fetch_module(mid, F, P, H=()):
    j = get(f"{MOD}{mid}/availableSemesters")
    terms = {}
    for r in (j or {}).get("resource") or []:
        s = r["content"]["selectableSemesterLibDto"]
        terms[val(s["optionText"])] = s["id"]
    keys = sorted(terms, key=sem_key)
    p0 = P[0]
    dterm = p0 if p0 in terms else ([k for k in keys if sem_key(k) <= sem_key(p0)] or keys or [None])[-1]
    det = module_detail(mid, terms[dterm]) if dterm else None
    rec = {"mid": mid, "cnt": {}, "L": {}, "since": keys[0] if keys else ""}
    for s in H:   # frühere Semester: nur ob angeboten
        rec["cnt"][s] = offered(mid, terms[s]) if s in terms else -1
    for s in F:
        if s not in terms:
            rec["cnt"][s] = -1
            continue
        l = list_term(mid, terms[s])
        rec["cnt"][s] = len(l)
        if l:
            rec["L"][s] = l
    if det:
        rec.update(det)
        rec["tu"] = letter(det["f"].get("turnus"))
    return rec, terms


def fetch_groups(cid):
    a = get(f"{GRP}firstGroups/{cid}") or {}
    gs = a.get("courseGroupDtos") or []
    if (a.get("totalCount") or 0) > len(gs):
        b = get(f"{GRP}remainingGroups/{cid}") or {}
        gs += b.get("courseGroupDtos") or []
    out = []
    for g in gs:
        ap = [p for p in g.get("appointmentDtos") or [] if p.get("appointmentStatusType") == "CONFIRMED"]
        ser = []
        for s in g.get("appointmentSeriesDtos") or []:
            own = sorted(p["timestampFrom"]["value"][:10] for p in ap if p.get("appointmentSeriesId") == s["id"])
            if not own:
                continue
            wds = sorted({datetime.date.fromisoformat(d).isoweekday() for d in own})
            b, e = s["seriesBegin"]["value"][:10], s["seriesEnd"]["value"][:10]
            # [weekdays (1=Mo), from, to, first date, last date, room, dates]
            ser.append([wds, s.get("seriesBeginTime"), s.get("seriesEndTime"), b, e, s.get("resourceName") or "", own])
        ids = {s["id"] for s in g.get("appointmentSeriesDtos") or []}
        one = [[p["timestampFrom"]["value"][:16], p["timestampTo"]["value"][11:16], p.get("resourceName") or ""]
               for p in ap if p.get("appointmentSeriesId") not in ids]
        r = {"n": (g.get("name") or "").strip(), "s": ser, "o": one}
        if g.get("maxNumberOfParticipants") is not None:
            r["mx"], r["cf"] = g["maxNumberOfParticipants"], g.get("confirmedPlaces") or 0
        out.append(r)
    return out


def fetch_procs(cid, procs):
    j = get(f"{CP}courses/{cid}/registrationProcedures")
    ids = []
    for r in (j or {}).get("resource") or []:
        d = ((r.get("content") or {}).get("cpCourseRegProcRelationsDto") or {}).get("registrationProcedureDto")
        if not d or d.get("id") is None:
            continue
        ids.append(d["id"])
        with lock:
            if d["id"] not in procs:
                procs[d["id"]] = {"n": txt(d.get("name")), "b": val(d.get("registrationBegin")) or "",
                                  "e": val(d.get("registrationEnd")) or "", "de": val(d.get("deregistrationEnd")) or "",
                                  "st": d.get("registrationInfoStatus") or "", "auto": bool(d.get("isAutomaticAllocationEnabled"))}
    return ids


def proc_detail(pid, p):
    j = get(f"{CP}registrationProcedures/{pid}")
    d = j and j.get("resource") and j["resource"][0]["content"].get("rpRegistrationToRegProcDto")
    if not d:
        return
    p["z"] = val(d.get("allocationDate")) or ""
    p["r"] = "; ".join(t for t in (txt(x.get("name")) for x in d.get("rankingOptions") or []) if t)
    if d.get("maxNumberOfParticipants") is not None:
        p["mx"] = d["maxNumberOfParticipants"]


def fetch_exams(codes, course_ids):
    """All published exam offers; keeps those whose module code or course belongs to the catalog."""
    out, skip, top, total = {}, 0, 500, None
    upper = {c.upper(): c for c in codes}
    while total is None or skip < total:
        j = get(f"{EXAMS}?$orderBy=examStart%3Dascnf&$skip={skip}&$top={top}")
        total = j.get("totalCount") or 0
        for e in j.get("examOffers") or []:
            code = (e.get("displayCourseNumber") or "").strip()   # the module code (identificationName is internal)
            if code not in codes:
                code = upper.get(code.upper()) or course_ids.get(e.get("courseId"), "")
            if not code:
                continue
            out.setdefault(code, []).append({
                "id": e.get("id"), "d": val(e.get("examDate")) or "", "v": (val(e.get("examStart")) or "")[:5],
                "b": (val(e.get("examEnd")) or "")[:5], "sem": txt(e.get("courseSemesterShortName")).replace(" ", ""),
                "t": txt(e.get("examType")), "o": [a.get("displayName") or "" for a in e.get("appointments") or []],
                "rb": (val(e.get("registrationDateStart")) or "")[:16], "re": (val(e.get("registrationDateEnd")) or "")[:16],
                "de": (val(e.get("deRegistrationEnd")) or "")[:16], "n": txt(e.get("courseName")),
                "p": ", ".join(f"{i.get('firstName', '')} {i.get('lastName', '')}".strip()
                               for g in (e.get("examPersons") or [])[:1] for i in g.get("identities") or [])})
        skip += top
    for v in out.values():
        v.sort(key=lambda x: (x["d"], x["v"]))
    return out, total


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default="config.json")
    ap.add_argument("--out", default="data")
    ap.add_argument("--only", help="comma separated module codes (test run)")
    a = ap.parse_args()
    cfg = json.load(open(a.config, encoding="utf-8"))
    t0 = time.time()
    P = [sem_add(cfg["start"], i) for i in range(cfg.get("semesters", 4))]
    F = [sem_add(P[0], -2), sem_add(P[0], -1)] + P
    H = [sem_add(P[0], -k) for k in range(cfg.get("history", 6), 2, -1)]   # Historie davor (Standard: 4 Semester)
    log(f"Studienplan {cfg['cv']}, Planungssemester {' '.join(P)}")

    tree, tree_err = crawl_tree(cfg["cv"], cfg["sj"], cfg["root"])
    mods = {x["mid"]: x["code"] for x in tree.values() if x["kind"] == "M" and x["mid"]}
    log(f"Baum: {sum(1 for x in tree.values() if x['kind'] == 'C')} Regelknoten, {len(mods)} Module, Fehler {tree_err}")
    if tree_err or not mods:
        log("FEHLER: Studienplanbaum unvollständig, nichts geschrieben")
        return 1
    # Zusatzmodule außerhalb des Studienplans (config.json "extra": Modulcodes)
    in_tree = set(mods.values())
    extra_mids = set()
    for code in cfg.get("extra", []):
        if code in in_tree:
            log(f"Zusatzmodul {code} steht schon im Studienplan")
            continue
        j = get(f"{REST}slc.cm.reg/student/modules?q={urllib.parse.quote(code)}") or {}
        hit = [r["content"]["moduleTemplateDto"] for r in j.get("resource") or []
               if (r["content"].get("moduleTemplateDto") or {}).get("identification", "").upper() == code.upper()]
        if not hit:
            log(f"Zusatzmodul {code} nicht in TUMonline gefunden")
            continue
        mid = max(h["id"] for h in hit)
        mods[mid] = hit[0]["identification"]
        extra_mids.add(mid)
    if extra_mids:
        log(f"Zusatzmodule: {', '.join(mods[m] for m in extra_mids)}")
    todo = sorted(mods)
    if a.only:
        want = set(a.only.split(","))
        todo = [m for m in todo if mods[m] in want]

    recs, sem_ids, errs = {}, {}, []
    done = [0]

    def one(mid):
        try:
            r, terms = fetch_module(mid, F, P, H)
            recs[mid] = r
            with lock:
                sem_ids.update(terms)
        except Exception as e:
            errs.append(f"{mods[mid]} {e}")
        done[0] += 1
        if done[0] % 50 == 0:
            log(f"Module {done[0]}/{len(todo)}")

    with cf.ThreadPoolExecutor(WORKERS) as ex:
        list(ex.map(one, todo))
    log(f"Module fertig: {len(recs)}, Fehler {len(errs)}")
    if len(errs) > 0.2 * max(1, len(todo)):
        log("FEHLER: zu viele fehlgeschlagene Module, nichts geschrieben")
        print("\n".join(errs[:20]))
        return 1

    # published / needed semesters (same rule as the Maschinenwesen planner)
    n = {s: sum(1 for r in recs.values() if r["cnt"].get(s, 0) > 0) for s in F}   # H zählt nicht für "veröffentlicht"
    mx = {k: max([n[s] for s in F if s[-1] == k] or [0]) for k in "WS"}
    pub = [s for s in F if n[s] > 0 and n[s] >= 0.7 * mx[s[-1]]]
    need = {}
    for p in P:
        q = p if p in pub else ([s for s in pub if s[-1] == p[-1] and sem_key(s) < sem_key(p)] or [None])[-1]
        if q:
            need[p] = q
    log(f"Veröffentlicht: {' '.join(pub)} | genutzt: " + ", ".join(f"{p}<-{q}" for p, q in need.items()))

    used = set(need.values())
    course_ids, cids = {}, set()
    for r in recs.values():
        for s, l in list(r["L"].items()):
            if s not in used:
                del r["L"][s]
                continue
            for c in l:
                cids.add(c[0])
                course_ids[c[0]] = r.get("code") or mods[r["mid"]]

    courses, procs, rp = {}, {}, {}

    def grp(cid):
        try:
            courses[cid] = fetch_groups(cid)
            rp[cid] = fetch_procs(cid, procs)
        except Exception as e:
            errs.append(f"Kurs {cid} {e}")

    with cf.ThreadPoolExecutor(WORKERS) as ex:
        list(ex.map(grp, sorted(cids)))
    log(f"Kurse {len(courses)}, Anmeldeverfahren {len(procs)}")

    def pd(pid):
        try:
            proc_detail(pid, procs[pid])
        except Exception as e:
            errs.append(f"Verfahren {pid} {e}")

    with cf.ThreadPoolExecutor(WORKERS) as ex:
        list(ex.map(pd, list(procs)))

    codes = {r.get("code") or mods[r["mid"]] for r in recs.values()}
    try:
        exams, n_exams = fetch_exams(codes, course_ids)
    except Exception as e:
        exams, n_exams = {}, 0
        errs.append(f"Prüfungen {e}")
    log(f"Prüfungstermine: {sum(len(v) for v in exams.values())} für {len(exams)} Module (von {n_exams} insgesamt)")

    # ---- write ----
    modules, desc = {}, {}
    # mehrere TUMonline-IDs mit demselben Modulcode: die Fassung mit Lehrveranstaltungen bzw. die neuere nehmen
    best = {}
    for r in recs.values():
        code = r.get("code") or mods[r["mid"]]
        k = (sum(len(v) for v in r["L"].values()), r["mid"])
        if code not in best or k > best[code][0]:
            best[code] = (k, r)
    for code, (_, r) in sorted(best.items()):
        f = r.get("f") or {}
        modules[code] = {k: v for k, v in {
            "mid": r["mid"], "n": r.get("n") or "", "ne": r.get("ne") or "", "cr": r.get("cr"), "tu": r.get("tu", "U"),
            "sp": f.get("sprache", ""), "dept": r.get("dept", ""), "pf": classify_exam(f.get("pruef")), "gr": grading(f.get("pruef")),
            "h": [f.get("h0", ""), f.get("h1", ""), f.get("h2", "")], "cnt": r["cnt"], "L": r["L"],
            "ex": exams.get(code) or None, "x": 1 if r["mid"] in extra_mids else None, "since": r.get("since") or None}.items() if v not in (None, "", [], {})}
        desc[code] = {k: f[k] for k in ("lern", "inhalt", "pruef", "vora", "lehr", "lit", "verantw", "dauer", "turnus", "whF", "whE", "niveau") if f.get(k)}
    tree_out = {k: [x["parent"], x["kind"], x["code"], x["name"], x["ects"], x["role"]] for k, x in tree.items()}
    now = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
    catalog = {"v": 1, "fetched": now, "program": cfg["program"], "cv": cfg["cv"], "root": str(cfg["root"]),
               "P": P, "F": F, "H": H, "pub": pub, "need": need, "nTerm": n, "semIds": sem_ids, "tree": tree_out, "modules": modules,
               "courses": {str(k): v for k, v in courses.items()}, "rp": {str(k): v for k, v in rp.items() if v},
               "procs": {str(k): v for k, v in procs.items()}, "errors": errs[-100:]}
    if a.only:
        a.out = os.path.join(a.out, "test")
    os.makedirs(a.out, exist_ok=True)
    old_path = os.path.join(a.out, "catalog.json")
    if os.path.exists(old_path) and not a.only:
        try:
            old = json.load(open(old_path, encoding="utf-8"))
        except Exception:
            old = {}
        n_old = len(old.get("modules") or {})
        if n_old and len(modules) < 0.8 * n_old:   # Schutz: TUMonline hat nur einen Teil geliefert
            log(f"FEHLER: nur {len(modules)} statt bisher {n_old} Module, Daten bleiben unverändert")
            return 1
        hist_path = os.path.join(a.out, "history.json")
        try:
            hist = json.load(open(hist_path, encoding="utf-8"))
        except Exception:
            hist = {}
        n_hist = history.update(hist, old.get("modules") or {}, json.loads(json.dumps(modules)), now[:10])
        if n_hist or not os.path.exists(hist_path):
            log(f"Historie: {n_hist} Änderungen")
            with open(hist_path, "w", encoding="utf-8") as fh:
                json.dump(hist, fh, ensure_ascii=False, indent=0, sort_keys=True)
        same = {k: v for k, v in old.items() if k not in ("fetched", "errors")} == \
               json.loads(json.dumps({k: v for k, v in catalog.items() if k not in ("fetched", "errors")}))
        if same:
            log("Keine Änderung gegenüber den gespeicherten Daten")
            catalog["fetched"] = old.get("fetched", now)
    with open(os.path.join(a.out, "catalog.json"), "w", encoding="utf-8") as fh:
        json.dump(catalog, fh, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    with open(os.path.join(a.out, "desc.json"), "w", encoding="utf-8") as fh:
        json.dump(desc, fh, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    lim = sum(1 for v in courses.values() if any("mx" in g for g in v))
    rep = [f"Stand: {now}", f"Module: {len(modules)} (Fehler {len([e for e in errs if not e.startswith(('Kurs', 'Verfahren', 'Prüfungen'))])})",
           f"Semester veröffentlicht: {' '.join(pub)}; genutzt: " + ", ".join(f"{p}<-{q}" for p, q in need.items()),
           f"Kurse: {len(courses)}, davon mit Platzbegrenzung {lim}; Anmeldeverfahren {len(procs)}",
           f"Prüfungstermine: {sum(len(v) for v in exams.values())} für {len(exams)} Module",
           f"Abrufe: {stats['req']}, Fehler {stats['err']}, Dauer {int(time.time() - t0)} s"]
    with open(os.path.join(a.out, "report.txt"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(rep + ([""] + ["Fehler:"] + errs[:30] if errs else [])) + "\n")
    print("\n".join(rep))
    return 0


if __name__ == "__main__":
    sys.exit(main())
