"""Benotungsform aus dem Prüfungstext eines Moduls (Heuristik, deutsch und englisch). Getestet in tests/test_grading.py."""
import re
EXAM = re.compile(r"klausur|schriftliche[nr]? (?:abschluss)?(?:prüfung|test)|written (?:final |end[- ]of[- ]term |open[- ]book |online )?(?:exam|test)\b|(?:final|mid-?term|end[- ]of[- ]term|open[- ]book)(?: written)? (?:exam|test)\b|exam(?:ination)? of \d+ ?min|\d+[- ]?min(?:ute)?s?\.?(?: long)? (?:written )?(?:exam|test)\b|\d+[- ]?minütige[nr]? (?:schriftliche|klausur)|e-?klausur|test of \d+ min|abschlusstestat", re.I)
NOEXAM = re.compile(r"kein(?:e|en)? (?:schriftliche[nr]? )?(?:prüfung|klausur)|no (?:written |final )?(?:exam|test)\b|there is no (?:written |final )?exam|without (?:a )?(?:written |final )?exam", re.I)
ORAL = re.compile(r"mündliche[nr]? (?:prüfung|einzelprüfung|abschlussprüfung)|oral exam", re.I)
OTHER = re.compile(r"präsentation|presentation|vortrag|seminararbeit|hausarbeit|ausarbeitung|paper|report|bericht|essay|projekt|project|assignment|übungsleistung|case stud|fallstudie|participation|mitarbeit|portfolio|pitch|poster|homework|hausaufgabe|simulation|blog|discussion|diskussion|reflection|teilnahme", re.I)
BONUS = re.compile(r"notenbonus|bonus|notenverbesserung|grade improvement|improve (?:the|your) (?:final )?grade|um (?:eine|0[,.]3) notenstufe|by 0[.,]3", re.I)
PCT = re.compile(r"(\d{1,3}(?:[.,]\d)?)\s?(?:%|prozent|percent)", re.I)

def _last(rx, s):
    m = None
    for m in rx.finditer(s):
        pass
    return m.end() if m else -1

def grading(text):
    """Benotung aus dem Prüfungstext. k: Anteil der Klausur an der Note (0..100), -1 = Klausur, Anteil unklar;
       m: mündliche Prüfung; b: Notenbonus durch Zusatzleistung möglich."""
    t = re.sub(r"\s+", " ", text or "")
    if not t.strip():
        return None
    has_exam = bool(EXAM.search(t)) and not NOEXAM.search(t)
    r = {"k": 0}
    if has_exam:
        tot = ex = oth = 0.0
        prev = 0
        for m in PCT.finditer(t):
            p = float(m.group(1).replace(",", "."))
            if not 0 < p <= 100:
                continue
            win = t[max(prev, m.start() - 180):m.start()]
            prev = m.end()
            e, o = _last(EXAM, win), _last(OTHER, win)
            if e < 0 and o < 0:   # Bezug steht dahinter: "50 % Klausur"
                after = t[m.end():m.end() + 60]
                e, o = (0 if EXAM.search(after) else -1), (0 if OTHER.search(after) else -1)
                if e == 0 and o == 0:
                    e = 1 if EXAM.search(after).start() < OTHER.search(after).start() else -1
            tot += p
            if e > o:
                ex += p
            elif o > e:
                oth += p
        if ex > 0 and oth == 0:
            r["k"] = 100          # Prozente beschreiben nur Teile der Klausur
        elif ex > 0:
            r["k"] = min(100, round(100 * ex / (ex + oth)))
        elif oth > 0:
            r["k"] = -1
        elif OTHER.search(EXAM.sub(" ", t)) and re.search(r"\d{1,3}\s?%|teilprüfung|gewicht|weight|zusammen|combined|consists of|besteht aus|two parts|zwei teile|components", t, re.I):
            r["k"] = -1
        else:
            r["k"] = 100
        if BONUS.search(t):
            r["b"] = 1
    if ORAL.search(t) and not re.search(r"keine mündliche|no oral", t, re.I):
        r["m"] = 1
    return r
