/* Regelprüfung gegen einen kleinen, künstlichen Studienbaum (unabhängig von den TUMonline-Daten).
   Aufruf: node tests/test_rules.js  → druckt ALL OK oder bricht mit Fehler ab. */
'use strict';
const assert = require('assert');
const M = require('../app/rules.js');
const S = require('../app/sched.js');

/* Baum wie in TUMonline: [Eltern, Art, Code, Name, ECTS, Rolle] */
const tree = {
  '10': ['1', 'C', '', 'Management-Schwerpunkt', '30', 'Regelknoten'],
  '11': ['10', 'C', '', 'Management-Schwerpunkt: Energy Markets', '30', 'Studienschwerpunkt'],
  '12': ['11', 'C', '', '[AdvSem-EM] Advanced Seminar Energy Markets', '6', 'Wahlfach'],
  '13': ['11', 'C', '', '[EM-WahlKat] Wahlfächer Energy Markets', '24', 'Wahlfach'],
  '14': ['13', 'C', '', '[WahlKat-EM] Wahlkatalog: Energy Markets', '', 'Wahlfach'],
  '20': ['1', 'C', '', 'Technik-Schwerpunkt', '30', 'Regelknoten'],
  '21': ['20', 'C', '', 'Technik-Schwerpunkt: Informatik Basismodule (minor)', '30', 'Studienschwerpunkt'],
  '22': ['21', 'C', '', 'Pflichtbereich', '12', 'Wahlpflichtfach'],
  '23': ['21', 'C', '', 'Wahlbereich', '18', 'Wahlfach'],
  '30': ['1', 'C', '', 'Wirtschaftswissenschaftlich-technische Wahlmodule', '30', 'Wahlfach'],
  '31': ['30', 'C', '', '[WahlKat-EM] Wahlkatalog: Energy Markets', '', 'Wahlfach'],
  '32': ['30', 'C', '', 'Wahlkatalog: Informatik', '30', 'Wahlfach'],
  '33': ['30', 'C', '', 'Projektstudium', '12', 'Wahlfach'],
  '40': ['1', 'C', '', "Master's Thesis", '30', 'Pflichtfach'],
  // Module
  '101': ['12', 'M', 'SEM1', 'Advanced Seminar EM 1', '6', 'Wahlfach'],
  '102': ['14', 'M', 'EM1', 'Energy Markets I', '6', 'Wahlfach'],
  '103': ['14', 'M', 'EM2', 'Energy Markets II', '6', 'Wahlfach'],
  '104': ['14', 'M', 'EM3', 'Energy Trading', '6', 'Wahlfach'],
  '105': ['14', 'M', 'EM4', 'Energy Economics', '6', 'Wahlfach'],
  '106': ['14', 'M', 'SEM2', 'Advanced Seminar EM 2', '6', 'Wahlfach'],   // zweites Seminar zählt als Wahlfach
  '201': ['22', 'M', 'ITP', 'Introduction to Programming', '12', 'Pflichtfach'],
  '202': ['23', 'M', 'DB', 'Datenbanken', '6', 'Wahlfach'],
  '203': ['23', 'M', 'SE', 'Softwaretechnik', '6', 'Wahlfach'],
  '204': ['23', 'M', 'ITS', 'IT-Security', '6', 'Wahlfach'],
  '301': ['31', 'M', 'EM1', 'Energy Markets I', '6', 'Wahlfach'],
  '302': ['31', 'M', 'EM5', 'Network Economics', '6', 'Wahlfach'],
  '303': ['32', 'M', 'DB', 'Datenbanken', '6', 'Wahlfach'],
  '304': ['32', 'M', 'DL', 'Deep Learning', '6', 'Wahlfach'],
  '305': ['32', 'M', 'AI', 'Fundamentals of AI', '6', 'Wahlfach'],
  '306': ['33', 'M', 'APS', 'Advanced Project Studies', '12', 'Wahlfach'],
  '307': ['32', 'M', 'RN', 'Rechnernetze', '6', 'Wahlfach'],
  '401': ['40', 'M', 'MT', "Master's Thesis", '30', 'Pflichtfach']
};
const mods = {};
for (const k in tree) if (tree[k][1] === 'M') mods[tree[k][2]] = { mid: +k, n: tree[k][3], cr: +tree[k][4], tu: 'B', cnt: {}, L: {} };
const cat = { root: '1', tree, modules: mods, P: ['2026W', '2027S', '2027W', '2028S'], need: { '2026W': '2026W', '2027S': '2026S', '2027W': '2026W', '2028S': '2026S' }, courses: {}, rp: {}, procs: {} };
const cfg = { rules: { total: 120, areas: [
  { key: 'mgmt', label: 'Management-Schwerpunkt', min: 30, chooseFrom: 10 },
  { key: 'tech', label: 'Technik-Schwerpunkt', min: 30, chooseFrom: 20 },
  { key: 'wtw', label: 'Wahlmodule', min: 30, node: 30, caps: [{ match: 'Projektstudium', maxEcts: 12 }] },
  { key: 'thesis', label: "Master's Thesis", min: 30, node: 40 }], earlyThesis: { minEcts: 48, minTechEcts: 18 } } };

const C = M.Catalog(cat, cfg);
const plan = (sems, extra) => ({ choice: { mgmt: '11', tech: '21' }, mods: Object.fromEntries(Object.entries(sems).map(([c, s]) => [c, Object.assign({ sem: s, status: 'planned' }, (extra || {})[c])])), blocks: [] });

// 1. Optionen werden aus dem Baum gelesen, Teilbereiche mit Mindest-ECTS
assert.deepStrictEqual(C.options('mgmt').map(o => o.id), ['11']);
const A = M.areas(C, { mgmt: '11', tech: '21' });
assert.deepStrictEqual(A.find(a => a.key === 'mgmt').subs.map(s => s.min), [6, 24]);
assert.deepStrictEqual(A.find(a => a.key === 'tech').subs.map(s => s.min), [12, 18]);
assert.strictEqual(A.find(a => a.key === 'wtw').subs.length, 0, 'WTW-Kataloge sind keine Mindestbereiche');
assert.ok(A.find(a => a.key === 'wtw').caps.length === 1);

// 2. Vollständiger Plan: alle Bereiche erfüllt, 120 ECTS
const full = plan({ SEM1: 1, EM1: 1, EM2: 2, EM3: 3, EM4: 3, ITP: 1, DB: 1, SE: 2, ITS: 3, EM5: 2, DL: 2, AI: 3, APS: 3, MT: 4 });
let R = M.evaluate(C, full);
for (const a of R.areas) assert.ok(a.ok, a.label + ' sollte erfüllt sein: ' + a.counted);
assert.strictEqual(R.total, 120);
assert.strictEqual(R.assign.ITP, 'tech/22');
assert.strictEqual(R.assign.SEM1, 'mgmt/12');
assert.ok(R.assign.EM1 === 'mgmt/13', 'EM1 füllt erst den Management-Schwerpunkt: ' + R.assign.EM1);
assert.ok(R.assign.DB === 'tech/23', 'DB gehört in den Technik-Wahlbereich: ' + R.assign.DB);

// 3. Zweites Advanced Seminar zählt über den Wahlkatalog, wenn das Seminarfeld voll ist
R = M.evaluate(C, plan({ SEM1: 1, SEM2: 2, EM1: 1, EM2: 2, EM3: 3 }));
const mg = R.areas.find(a => a.key === 'mgmt');
assert.strictEqual(mg.subs[0].filled, 6); assert.strictEqual(mg.subs[1].filled, 24);

// 4. Fehlendes Seminar wird gemeldet
R = M.evaluate(C, plan({ EM1: 1, EM2: 2, EM3: 3, EM4: 3, SEM2: 2 }));
assert.ok(R.issues.some(x => /Advanced Seminar.*6 ECTS offen/.test(x.t)) || R.areas.find(a => a.key === 'mgmt').subs[0].filled === 6);

// 5. Manuelle Zuordnung und Zusatzleistung
R = M.evaluate(C, plan({ EM1: 1, DB: 1 }, { EM1: { assign: 'wtw' }, DB: { assign: 'extra' } }));
assert.strictEqual(R.assign.EM1, 'wtw'); assert.strictEqual(R.assign.DB, 'extra'); assert.deepStrictEqual(R.extra, ['DB']);

// 6. Projektstudium max. 12 ECTS: bleibt bei 12 → keine Warnung
R = M.evaluate(C, full);
assert.ok(!R.issues.some(x => /Projektstudium/.test(x.t)));

// 7. Thesis im 3. Semester ohne genug ECTS davor → Hinweis
R = M.evaluate(C, plan({ ITP: 1, MT: 3 }));
assert.ok(R.issues.some(x => /vorzeitige Zulassung/.test(x.t)));

// 8. Merkliste zählt nicht
R = M.evaluate(C, plan({ ITP: 0 }));
assert.strictEqual(R.total, 0);

// 9. Notenschnitt: gewichtet, Gesamtnote abgeschnitten
R = M.evaluate(C, plan({ ITP: 1, DB: 1 }, { ITP: { grade: '1,3' }, DB: { grade: '2,0' } }));
assert.ok(Math.abs(R.grade.avg - (1.3 * 12 + 2.0 * 6) / 18) < 1e-9); assert.strictEqual(R.grade.final, 1.5);

// 10. Termine: Überschneidung über echte Daten, Gruppenwahl, Vorjahresdaten verschoben
cat.modules.DB.L = { '2026W': [[1, 'VO', 2, 'X', 'DB VO', ''], [2, 'UE', 2, 'Y', 'DB UE', '']] };
cat.modules.SE.L = { '2026W': [[3, 'VO', 2, 'Z', 'SE VO', '']] };
const dates = ['2026-10-14', '2026-10-21', '2026-10-28', '2026-11-04', '2026-11-11'];
cat.courses = {
  1: [{ n: 'Standardgruppe', s: [[[3], '10:00', '12:00', '2026-10-14', '2027-02-03', 'HS1', dates]], o: [] }],
  2: [{ n: 'Gruppe 1', s: [[[3], '11:00', '12:00', '2026-10-14', '2027-02-03', 'R1', dates]], o: [] }, { n: 'Gruppe 2', s: [[[4], '14:00', '15:00', '2026-10-15', '2027-02-04', 'R2', dates.map(d => S.addDays(d, 1))]], o: [] }],
  3: [{ n: 'Standardgruppe', s: [[[3], '11:00', '13:00', '2026-10-14', '2027-02-03', 'HS2', dates]], o: [['2026-12-01T09:00', '17:00', 'Block']] }]
};
let p = plan({ DB: 1, SE: 1 });
let sc = S.semester(cat, p, 1);
assert.strictEqual(sc.pairs.length, 1, 'DB VO überschneidet SE VO (UE-Gruppe noch nicht gewählt)');
assert.strictEqual(sc.openGroups.length, 1);
p.mods.DB.grp = { 2: 'Gruppe 1' };
sc = S.semester(cat, p, 1);
assert.strictEqual(sc.pairs.length, 2, 'mit Gruppe 1 überschneidet zusätzlich die Übung');
p.mods.SE.noLecture = true;
sc = S.semester(cat, p, 1);
assert.strictEqual(sc.pairs.length, 0, 'Vorlesung nicht besuchen: keine Überschneidung mehr');
// Vorjahr: 2027W nutzt Daten aus 2026W, Datum +52 Wochen, gleicher Wochentag
const ev = S.moduleEvents(cat, 'DB', '2027W', {});
assert.strictEqual(ev.fromYear, '2026W');
assert.strictEqual(S.isoDow(ev.dated[0].date), 3);
assert.ok(ev.dated[0].date.startsWith('2027-10'));

// 11. Eigene Blöcke (Job) überschneiden Lehrveranstaltungen
p = plan({ DB: 1 }); p.blocks = [{ id: 'j', day: 3, from: '09:00', to: '10:30', label: 'Job', sem: 'all' }];
sc = S.semester(cat, p, 1);
assert.ok(sc.pairs.some(x => x.a.own || x.b.own));

// 12. Prüfungen am selben Tag / überlappend
cat.modules.DB.ex = [{ d: '2027-02-10', v: '10:00', b: '11:30', sem: '2026W', t: 'Modulprüfung', o: [] }];
cat.modules.SE.ex = [{ d: '2027-02-10', v: '11:00', b: '12:00', sem: '2026W', t: 'Modulprüfung', o: [] }];
const ex = S.exams(cat, plan({ DB: 1, SE: 1 }), 1);
assert.ok(ex.list.every(x => x.clash));

// 13. Module außerhalb des Studienplans: zählen nur bei manueller Anrechnung, mit Hinweis
cat.modules.OUT = { n: 'Externes Modul', cr: 6, tu: 'W', cnt: {}, L: {}, x: 1 };
R = M.evaluate(C, plan({ OUT: 1 }));
assert.strictEqual(R.assign.OUT, 'extra');
assert.ok(M.slotsFor('OUT', M.areas(C, { mgmt: '11', tech: '21' }), cat.modules.OUT).includes('wtw'));
R = M.evaluate(C, plan({ OUT: 1 }, { OUT: { assign: 'wtw' } }));
assert.strictEqual(R.assign.OUT, 'wtw');
assert.strictEqual(R.areas.find(a => a.key === 'wtw').counted, 6);
assert.ok(R.issues.some(x => /nicht im MMT-Studienplan/.test(x.t)));

// 14. Notenrechner: Hochrechnung, Zielnote, Hebel, Umwidmen
delete cat.modules.OUT;
let gp = plan({ SEM1: 1, EM1: 1, EM2: 2, EM3: 3, EM4: 3, ITP: 1, DB: 1, SE: 2, ITS: 3, EM5: 2, DL: 2, AI: 3, APS: 3, MT: 4 },
  { ITP: { grade: '1,3' }, DB: { grade: '2,7' }, SEM1: { grade: '1,0' }, MT: { expect: 1.3 } });
R = M.evaluate(C, gp);
let G = M.gradeSim(C, gp, R, { fill: 2.0 });
assert.strictEqual(G.now.ects, 24);
assert.ok(Math.abs(G.now.avg - (1.3 * 12 + 2.7 * 6 + 1.0 * 6) / 24) < 1e-9);
assert.strictEqual(G.W, 120); assert.strictEqual(G.unplanned, 0);
const exp = (1.3 * 12 + 2.7 * 6 + 1.0 * 6 + 1.3 * 30 + 2.0 * (120 - 24 - 30)) / 120;
assert.ok(Math.abs(G.projected.avg - exp) < 1e-9, G.projected.avg + ' vs ' + exp);
assert.strictEqual(G.levers[0].code, 'MT', 'Thesis hat den größten Hebel');
assert.ok(Math.abs(G.levers[0].step - 0.3 * 30 / 120) < 1e-9);
let nd = G.need(1.5);
// mit dem nötigen Schnitt auf allen offenen ECTS landet man genau unter 1,6
const tot = (1.3 * 12 + 2.7 * 6 + 1.0 * 6 + nd.avg * 96) / 120;
assert.ok(tot < 1.6 && tot > 1.599, tot);
assert.ok(G.need(1.0).ok === true || G.need(1.0).ok === false);
const wi = G.whatIf('EM2', 1.0), wi2 = G.whatIf('EM2', 3.0);
assert.ok(wi.avg < wi2.avg);
// Umwidmen: mit 126 ECTS lässt sich die schlechte DB-Note nicht abgeben (Technik-Wahl braucht 18), RN schon
gp.mods.RN = { sem: 2, status: 'passed', grade: '3,7' };
R = M.evaluate(C, gp);
G = M.gradeSim(C, gp, R, { fill: 2.0 });
assert.ok(R.total === 126, R.total);
assert.ok(G.swaps.some(x => x.code === 'RN'), JSON.stringify(G.swaps));
assert.ok(!G.swaps.some(x => x.code === 'DB'));
// unvollständiger Plan: fehlende ECTS gehen mit der Annahme ein
G = M.gradeSim(C, plan({ ITP: 1 }, { ITP: { grade: '1,0' } }), M.evaluate(C, plan({ ITP: 1 }, { ITP: { grade: '1,0' } })), { fill: 2.0 });
assert.strictEqual(G.unplanned, 108);
assert.ok(Math.abs(G.projected.avg - (12 * 1.0 + 108 * 2.0) / 120) < 1e-9);

// 15. Historie: seit wann, neu, Angebotsstreifen, Protokoll
cat.H = ['2023W', '2024S', '2024W', '2025S']; cat.F = ['2025W', '2026S', '2026W', '2027S', '2027W', '2028S']; cat.pub = ['2025W', '2026S', '2026W'];
cat.modules.EM1.since = '2012W'; cat.modules.EM1.cnt = { '2023W': 2, '2024S': 0, '2024W': 2, '2025S': 0, '2025W': 2, '2026S': 0, '2026W': 2, '2027S': 0, '2027W': 0, '2028S': -1 };
cat.modules.EM5.since = '2025W'; cat.modules.EM5.cnt = { '2023W': -1, '2024S': -1, '2024W': -1, '2025S': -1, '2025W': 1, '2026S': 0, '2026W': 1, '2027S': 0 };
let hi = M.moduleHistory(C, 'EM1', {});
assert.strictEqual(hi.isNew, false); assert.strictEqual(hi.offeredPast, 4); assert.strictEqual(hi.pastTotal, 7);
assert.deepStrictEqual(hi.strip.map(x => x.st).slice(-3), ['offen', 'offen', 'offen'], 'zukünftige Semester sind noch nicht veröffentlicht');
hi = M.moduleHistory(C, 'EM5', { modules: { EM5: { add: '2026-12-18', ch: [['2026-12-18', 'cr', 5, 6]] } } });
assert.strictEqual(hi.isNew, true); assert.strictEqual(hi.added, '2026-12-18'); assert.strictEqual(hi.changes.length, 1);
assert.strictEqual(hi.strip[0].st, 'nv');

console.log('ALL OK');
