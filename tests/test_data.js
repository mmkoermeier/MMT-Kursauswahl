/* Plausibilitätsprüfung der abgerufenen TUMonline-Daten (data/catalog.json). Aufruf: node tests/test_data.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const M = require('../app/rules.js');
const cat = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'catalog.json'), 'utf8'));
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8'));
const C = M.Catalog(cat, cfg);

assert.ok(Object.keys(cat.modules).length > 400, 'zu wenige Module: ' + Object.keys(cat.modules).length);
assert.ok(cat.pub.length >= 2, 'zu wenige veröffentlichte Semester');
for (const p of cat.P.slice(0, 3)) assert.ok(cat.need[p], 'keine Daten für ' + p);
/* Struktur, auf die sich config.json verlässt */
for (const a of cfg.rules.areas) {
  const id = a.node || a.chooseFrom;
  assert.ok(cat.tree[String(id)], `Regelknoten ${id} (${a.label}) fehlt im Studienbaum`);
  if (a.chooseFrom) assert.ok(C.options(a.key).length >= 2, a.label + ': keine Optionen');
}
const em = C.options('mgmt').find(o => /Energy Markets/.test(o.name));
const inf = C.options('tech').find(o => /Informatik Basismodule/.test(o.name));
assert.ok(em && inf, 'Energy Markets / Informatik minor nicht gefunden');
const A = M.areas(C, { mgmt: em.id, tech: inf.id });
assert.deepStrictEqual(A.find(a => a.key === 'mgmt').subs.map(s => s.min), [6, 24]);
assert.deepStrictEqual(A.find(a => a.key === 'tech').subs.map(s => s.min), [12, 18]);
assert.ok(A.find(a => a.key === 'tech').subs[0].codes.has('CIT5230000'), 'Introduction to Programming ist Pflicht im Informatik minor');
const nEx = Object.values(cat.modules).filter(m => m.ex).length;
assert.ok(nEx > 50, 'zu wenige Prüfungstermine: ' + nEx);
const nC = Object.keys(cat.courses).length;
assert.ok(nC > 300, 'zu wenige Lehrveranstaltungen: ' + nC);
console.log(`ALL OK (${Object.keys(cat.modules).length} Module, ${nC} LV, Prüfungen für ${nEx} Module)`);
