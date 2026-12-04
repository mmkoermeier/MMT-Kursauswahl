#!/usr/bin/env python3
"""Benotungsform-Erkennung an typischen Prüfungstexten. Aufruf: python tests/test_grading.py → ALL OK"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scripts"))
from grading import grading

cases = [
    ("Die Modulprüfung stellt eine schriftliche Klausur von 90 Minuten dar.", {"k": 100}),
    ("The examination consists of a written exam (60 minutes, 100%).", {"k": 100}),
    ("Grading is based on a final exam (60%), written presentation of the homework (40%).", {"k": 60}),
    ("Grading is based on a written seminar paper (15-20 pages) (60%), presentation (20%). Class participation (20%).", {"k": 0}),
    ("Die Abschlussprüfung besteht aus drei Komponenten (es gibt keine schriftliche Prüfung): Präsentation (50%), Bericht (50%).", {"k": 0}),
    ("The final examination consists of two components: a final report (50%) and a 15 minute presentation (50%).", {"k": 0}),
    ("The module examination is based on a written exam (60 minutes). The first part (20%) consists of multiple-choice questions, the second part (80%) of open questions.", {"k": 100}),
    ("Die Modulprüfung erfolgt in Form von zwei Teilprüfungen (schriftliche Klausur und Projektarbeit).", {"k": -1}),
    ("Klausur (90 min). Durch eine freiwillige Mid-term-Leistung kann ein Notenbonus von 0,3 erreicht werden.", {"k": 100, "b": 1}),
    ("Die Prüfung erfolgt als mündliche Prüfung (30 min).", {"k": 0, "m": 1}),
]
for text, want in cases:
    got = grading(text)
    assert got == want, f"{text[:60]} → {got}, erwartet {want}"
print("ALL OK")
