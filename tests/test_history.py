#!/usr/bin/env python3
"""Änderungsprotokoll (scripts/history.py). Aufruf: python tests/test_history.py → ALL OK"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scripts"))
import history

h = {}
old = {"A": {"n": "Alpha", "cr": 6, "tu": "W", "gr": {"k": 100}}, "B": {"n": "Beta", "cr": 5, "tu": "S"}}
assert history.update(h, {}, old, "2026-12-01") == 0 and h["since"] == "2026-12-01" and h["modules"] == {}, "erster Lauf = Basis"
new = {"A": {"n": "Alpha", "cr": 5, "tu": "W", "gr": {"k": 0}}, "C": {"n": "Gamma", "cr": 6, "tu": "B"}}
n = history.update(h, old, new, "2026-12-02")
assert n == 4, n                                   # A: ECTS + Klausuranteil, C neu, B entfernt
assert h["modules"]["C"]["add"] == "2026-12-02"
assert h["modules"]["B"]["rm"] == "2026-12-02"
assert ["2026-12-02", "cr", 6, 5] in h["modules"]["A"]["ch"] and ["2026-12-02", "k", 100, 0] in h["modules"]["A"]["ch"]
assert history.update(h, new, new, "2026-12-03") == 0
assert h["since"] == "2026-12-01"
print("ALL OK")
