"""Änderungsprotokoll der Module (data/history.json), fortgeschrieben bei jedem nächtlichen Abruf.

Format: {"since": "2026-12-18", "modules": {CODE: {"add": Datum, "rm": Datum, "ch": [[Datum, Feld, alt, neu], ...]}}}
  add  Modul ist neu im MMT-Studienplan (nicht beim ersten Lauf, der ist die Ausgangsbasis)
  rm   Modul ist aus dem Studienplan verschwunden
  ch   geänderte Felder: ECTS, Name, Turnus, Klausuranteil (die letzten 20 Änderungen)
"""

FIELDS = {"cr": "ECTS", "n": "Name", "tu": "Turnus", "k": "Klausuranteil"}


def _val(m, f):
    if f == "k":
        return (m.get("gr") or {}).get("k")
    return m.get(f)


def update(hist, old_mods, new_mods, date):
    """Vergleicht alte und neue Moduldaten und schreibt Änderungen ins Protokoll. Gibt die Anzahl Einträge zurück."""
    hist.setdefault("since", date)
    H = hist.setdefault("modules", {})
    n = 0
    if not old_mods:   # erster Lauf: nur Basis festhalten
        return 0
    for code, m in new_mods.items():
        if m.get("custom") or m.get("x"):
            continue
        h = H.get(code)
        if code not in old_mods:
            h = H.setdefault(code, {})
            h["add"] = date
            h.pop("rm", None)
            n += 1
            continue
        o = old_mods[code]
        for f in FIELDS:
            a, b = _val(o, f), _val(m, f)
            if a != b and a not in (None, "") and b not in (None, ""):
                h = H.setdefault(code, {})
                h.setdefault("ch", []).append([date, f, a, b])
                h["ch"] = h["ch"][-20:]
                n += 1
    for code in old_mods:
        if code not in new_mods and not old_mods[code].get("x"):
            H.setdefault(code, {})["rm"] = date
            n += 1
    return n
