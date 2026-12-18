# MMT-Modulplaner

Modulplaner für den **M.Sc. Management and Technology** an der TUM (FPSO vom 11.03.2025, gültig ab WiSe 2025/26). Idee und TUMonline-Zugriff nach dem [TUM Modulplaner für Maschinenwesen](https://github.com/DucaLemming/tum-modulplaner) von DucaLemming, hier als schlanker Neubau: statische Seite plus ein Python-Skript, das jede Nacht die Daten holt.

## Was er kann

| Ansicht | Inhalt |
|---|---|
| Übersicht | Regelprüfung nach FPSO § 43: Management-Schwerpunkt (z. B. Energy Markets: 6 ECTS Advanced Seminar + 24 ECTS Wahlkatalog), Technik-Schwerpunkt (z. B. Informatik minor: 12 ECTS Pflicht + 18 ECTS Wahl), 30 ECTS wirtschaftswissenschaftlich-technische Wahlmodule (Projektstudium max. 12), Master's Thesis; Gesamt-ECTS, Notenschnitt, Anmeldefristen der nächsten 3 Wochen, offene Punkte |
| Module | Alle 550 Module des MMT-Studienbaums mit Suche und Filtern (Bereich, WiSe/SoSe, Benotung: ohne Klausur, Klausur höchstens 50 %, Notenbonus, nur Klausur, mündlich; Sprache), Plätze bei begrenzten Kursen |
| Plan | Merkliste und 4 Semester, Verschieben per Auswahl oder Ziehen, Angebot je Semester (✓ aktuell, ≈ Vorjahr, T nur Turnus, ✕ nicht angeboten) |
| Woche | Stundenplan je Semester mit Überschneidungen (auf echten Terminen), Gruppenwahl, Block- und Einzeltermine, eigene Termine (z. B. Werkstudentenjob) |
| Noten | Notenrechner: aktueller Schnitt, Hochrechnung mit angenommenen bzw. erwarteten Noten, nötiger Schnitt für eine Zielnote, Module mit dem größten Hebel, mögliche Zusatzleistungen bei mehr als 120 ECTS |
| Prüfungen | Prüfungstermine je Semester aus TUMonline, Konflikte und Prüfungen am selben Tag, An- und Abmeldefristen |
| Historie | Je Modul: seit wann es in TUMonline existiert, in welchen Semestern seit WiSe 23/24 es angeboten wurde, Kennzeichnung „neu“ und Filter „Nur neue Module“. Der nächtliche Abruf protokolliert in `data/history.json`, wenn Module neu in den Studienplan kommen, wegfallen oder sich ECTS, Name, Turnus oder Klausuranteil ändern |
| Modul-Panel | Lehrveranstaltungen mit Gruppen, Terminen, Plätzen und Anmeldeverfahren, Prüfungstermine, Stelle im Studienplan, Beschreibung, Anrechnung (automatisch, manuell oder als Zusatzleistung), Status und Note |

**Module außerhalb des Studienplans** (andere Studiengänge, Ausland): unter *Module → Modul außerhalb des Studienplans hinzufügen* anlegen. Sie zählen erst, wenn du im Modul eine Anrechnung wählst (Genehmigung des Prüfungsausschusses vorher klären). Damit auch Termine, Plätze und Prüfungen geholt werden, den Modulcode in `config.json` unter `"extra"` eintragen, z. B. `"extra": ["CS0338"]`.

Die Zuordnung der Module zu den Bereichen passiert automatisch (ein Modul kann in mehreren Katalogen stehen); sie lässt sich je Modul überschreiben.

## Wie es funktioniert

```
GitHub Actions, täglich 02:41 UTC (oder Actions → "Moduldaten aktualisieren" → Run workflow)
  scripts/fetch.py   TUMonline, nur GET, ohne Login, ca. 15 min:
                     Studienbaum (Studienplan 5386, SPO-Version 20251), 550 Module, Lehrveranstaltungen,
                     Gruppen und Termine, Plätze, Anmeldeverfahren, Prüfungstermine
                  →  data/catalog.json, data/desc.json, data/report.txt
  tests/             Regel- und Datenprüfung
  commit             nur wenn sich die Daten geändert haben → GitHub Pages zeigt sie sofort
```

Schutzregeln: Bei unvollständigem Studienbaum, mehr als 20 % Fehlern oder deutlich weniger Modulen als vorher werden keine Daten geschrieben.

Noch nicht veröffentlichte Semester (z. B. SoSe 2027 im Dezember) werden mit den Terminen des Vorjahres geplant und so gekennzeichnet.

## Dein Plan

Der Plan liegt im Browser (localStorage `mmt-plan`), nicht in diesem Repo. Optional synchronisiert **Einstellungen → Gerätesync** ihn über eine Datei `plan.json` in einem **privaten** Repo (z. B. `mmt-modulplaner-data`) mit einem fine-grained Token nur für dieses Repo (Contents: Read and write). Neuerer Stand gewinnt; der Link „für weiteres Gerät“ enthält das Token.

## Entwicklung

```
python scripts/fetch.py                 # Daten holen (Testlauf: --only WI000946,IN0008 → data/test/)
python -m http.server                   # http://localhost:8000
node tests/test_rules.js                # Regelprüfung und Termine (künstlicher Studienbaum)
node tests/test_data.js                 # Plausibilität der echten Daten
python tests/test_ui.py [--shots DIR]   # Playwright, Handy und Desktop
python tests/test_grading.py            # Erkennung der Benotungsform (scripts/grading.py)
python tests/test_history.py            # Änderungsprotokoll (scripts/history.py)
```

| Datei | Inhalt |
|---|---|
| `config.json` | Studienplan-Nummer, Wurzelknoten, Startsemester, Regeln (Bereiche, Mindest-ECTS, Grenzen) |
| `app/rules.js` | Katalog, Bereiche aus dem Studienbaum, automatische Zuordnung, Auswertung |
| `app/sched.js` | Termine, Überschneidungen, Prüfungen, Fristen |
| `app/sync.js` | Gerätesync über die GitHub-API |
| `app/app.js`, `app/style.css` | Oberfläche |

Für einen anderen Studiengang: `cv`, `root` und `rules` in `config.json` anpassen. Die Nummern stehen in TUMonline im Link „Studienplan“ einer Lehrveranstaltung (`pStpStpNr`, `pStpKnotenNr`) oder über `/slc.cm.curriculumposition/positions/<Kurs-ID>/course/allCurriculumPositions`.

## Was dieses Repo nie tut

Kein Login, keine Passwörter, nur lesende Abrufe. Es meldet nirgends an und verschickt keine Belegwünsche. Ohne Gewähr: Regeln und Termine immer in TUMonline und in der FPSO prüfen.
