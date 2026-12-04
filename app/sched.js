/* MMT-Modulplaner: Termine, Überschneidungen, Prüfungen, Anmeldungen. Reine Logik, mit Node testbar. */
(function (root) {
  'use strict';
  const toMin = t => { const [h, m] = String(t || '0:0').split(':'); return +h * 60 + +m; };
  const isoDow = d => { const x = new Date(d + 'T12:00:00Z').getUTCDay(); return x === 0 ? 7 : x; };
  const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const mondayOf = d => addDays(d, 1 - isoDow(d));
  const BLOCK_DAYS = 28;

  /* Gruppen eines Kurses, die für den Plan zählen: gewählte Gruppe, sonst die einzige, sonst null (= noch wählen) */
  function chosenGroups(cat, cid, choice) {
    const gs = (cat.courses[cid] || []).filter(g => g.s.length || g.o.length);
    if (!gs.length) return { groups: [], open: false, all: cat.courses[cid] || [] };
    if (choice != null) { const g = gs.find(x => x.n === choice); if (g) return { groups: [g], open: false, all: gs }; }
    if (gs.length === 1) return { groups: gs, open: false, all: gs };
    const std = gs.filter(g => /standard|vorlesung|lecture|zentral/i.test(g.n));
    if (std.length === 1) return { groups: std, open: false, all: gs, guessed: true };
    return { groups: [], open: true, all: gs };
  }

  /* Alle Termine eines Moduls in einem Planungssemester.
     q = Semester, aus dem die Daten stammen (Vorjahr möglich): Daten werden dann um ganze Jahre verschoben (gleicher Wochentag). */
  function moduleEvents(cat, code, p, pm) {
    const m = cat.modules[code], q = cat.need[p];
    const out = { regular: [], dated: [], openGroups: [], fromYear: q && q !== p ? q : null };
    if (!m || !q || !m.L || !m.L[q]) return out;
    const shiftWeeks = q === p ? 0 : Math.round((Date.UTC(+p.slice(0, 4), 0, 1) - Date.UTC(+q.slice(0, 4), 0, 1)) / (7 * 864e5));
    const sh = d => shiftWeeks ? addDays(d, shiftWeeks * 7) : d;
    for (const [cid, typ, sws, doz, title] of m.L[q]) {
      const ch = chosenGroups(cat, cid, ((pm && pm.grp) || {})[cid]);
      if (ch.open) out.openGroups.push({ cid, typ, title, groups: ch.all.map(g => g.n) });
      for (const g of ch.groups) {
        for (const s of g.s) {
          const [wds, from, to, b, e, room, dates] = s;
          const span = (new Date(e) - new Date(b)) / 864e5;
          const ev = { code, cid, typ, title, group: g.n, from, to, room, guessed: !!ch.guessed };
          if (span >= BLOCK_DAYS && dates.length >= 4) out.regular.push(Object.assign({ days: wds, b: sh(b), e: sh(e), n: dates.length }, ev));
          for (const d of dates) out.dated.push(Object.assign({ date: sh(d), series: span >= BLOCK_DAYS && dates.length >= 4 }, ev));
        }
        for (const [ts, to, room] of g.o) out.dated.push({ code, cid, typ, title, group: g.n, date: sh(ts.slice(0, 10)), from: ts.slice(11, 16), to, room, series: false });
      }
    }
    /* gleiche Veranstaltung zur selben Zeit in mehreren Räumen (Übertragung): einmal zeigen, Räume zusammenfassen */
    const dedupe = (L, key) => { const seen = new Map(); for (const e of L) { const k = key(e); const x = seen.get(k); if (x) { if (e.room && !String(x.room).includes(e.room)) x.room += '; ' + e.room; } else seen.set(k, e); } return [...seen.values()]; };
    out.regular = dedupe(out.regular, e => [e.cid, e.days.join(), e.from, e.to].join('|'));
    out.dated = dedupe(out.dated, e => [e.cid, e.date, e.from, e.to].join('|'));
    return out;
  }

  /* Eigene Termine (z. B. Werkstudentenjob) als wöchentliche Blöcke im Semesterzeitraum */
  function blockEvents(plan, i, range) {
    const out = [];
    for (const b of plan.blocks || []) {
      if (b.sem !== 'all' && +b.sem !== i) continue;
      out.push({ code: '__block', title: b.label || 'Eigener Termin', typ: 'Job', days: [+b.day], from: b.from, to: b.to, b: range[0], e: range[1], own: true, id: b.id });
    }
    return out;
  }

  /* Ungefährer Semesterzeitraum (Vorlesungszeit TUM): WiSe Mitte Okt. bis Mitte Feb., SoSe Ende Apr. bis Ende Juli */
  function lecturePeriod(p) {
    const y = +p.slice(0, 4);
    return p[4] === 'W' ? [`${y}-10-12`, `${y + 1}-02-12`] : [`${y}-04-20`, `${y}-07-31`];
  }

  /* Alle Termine eines Planungssemesters i (1..4) und deren Überschneidungen */
  function semester(cat, plan, i) {
    const p = cat.P[i - 1], range = lecturePeriod(p);
    const codes = Object.keys(plan.mods || {}).filter(c => plan.mods[c].sem === i && cat.modules[c]);
    const regular = [], dated = [], openGroups = [], fromYear = {};
    for (const c of codes) {
      const pm = plan.mods[c];
      const r = moduleEvents(cat, c, p, pm);
      const skipLec = !!pm.noLecture;   /* Vorlesung nicht besuchen (z. B. Aufzeichnung): VO zählen nicht für Überschneidungen */
      for (const e of r.regular) { e.skip = skipLec && /^(VO|VI)$/.test(e.typ); regular.push(e); }
      for (const e of r.dated) { e.skip = skipLec && /^(VO|VI)$/.test(e.typ); dated.push(e); }
      openGroups.push(...r.openGroups.map(x => Object.assign({ code: c }, x)));
      if (r.fromYear) fromYear[c] = r.fromYear;
    }
    const blocks = blockEvents(plan, i, range);
    regular.push(...blocks);
    /* Überschneidungen auf den echten Daten (Blöcke werden in ihre Wochentage im Zeitraum entfaltet) */
    const all = dated.filter(e => !e.skip).slice();
    for (const b of blocks) for (let d = mondayOf(range[0]); d <= range[1]; d = addDays(d, 7)) { const x = addDays(d, b.days[0] - 1); if (x >= range[0] && x <= range[1]) all.push(Object.assign({ date: x, series: true }, b)); }
    const byDate = {};
    for (const e of all) (byDate[e.date] = byDate[e.date] || []).push(e);
    const clashes = {}, pairs = {};
    for (const d in byDate) {
      const L = byDate[d];
      for (let a = 0; a < L.length; a++) for (let b = a + 1; b < L.length; b++) {
        const x = L[a], y = L[b];
        if (x.code === y.code) continue;
        if (toMin(x.from) < toMin(y.to) && toMin(y.from) < toMin(x.to)) {
          const k = [x.code + '|' + x.typ, y.code + '|' + y.typ].sort().join(' ~ ');
          (pairs[k] = pairs[k] || { a: x, b: y, dates: [] }).dates.push(d);
          clashes[x.code] = clashes[y.code] = true;
        }
      }
    }
    return { p, range, codes, regular, dated, openGroups, fromYear, clashes, pairs: Object.values(pairs), byDate };
  }

  /* Prüfungen der Module eines Semesters */
  function exams(cat, plan, i) {
    const p = cat.P[i - 1], out = [], missing = [];
    for (const c of Object.keys(plan.mods || {}).filter(c => plan.mods[c].sem === i && cat.modules[c])) {
      const L = (cat.modules[c].ex || []).filter(x => x.sem === p);
      if (!L.length) { missing.push(c); continue; }
      L.forEach((x, k) => out.push(Object.assign({ code: c, retake: k > 0 }, x)));
    }
    out.sort((a, b) => (a.d + a.v).localeCompare(b.d + b.v));
    for (const a of out) {
      a.clash = out.some(b => b !== a && !b.retake && !a.retake && b.code !== a.code && b.d === a.d && toMin(a.v) < toMin(b.b) && toMin(b.v) < toMin(a.b));
      a.sameDay = !a.clash && out.some(b => b !== a && !b.retake && !a.retake && b.code !== a.code && b.d === a.d);
    }
    return { p, list: out, missing };
  }

  /* Anmeldefristen (LV-Anmeldung und Prüfungsanmeldung) der geplanten Module, sortiert nach Dringlichkeit */
  function deadlines(cat, plan, now) {
    now = now || new Date().toISOString().slice(0, 16);
    const soon = new Date(Date.parse(now + 'Z') + 21 * 864e5).toISOString().slice(0, 16);
    const out = [];
    for (const c of Object.keys(plan.mods || {})) {
      const pm = plan.mods[c], m = cat.modules[c];
      if (!m || !pm.sem || pm.status === 'passed') continue;
      const p = cat.P[pm.sem - 1], q = cat.need[p];
      if (q === p && m.L && m.L[q]) for (const [cid, typ] of m.L[q]) for (const pid of cat.rp[cid] || []) {
        const r = cat.procs[pid]; if (!r || !r.e) continue;
        const b = r.b.slice(0, 16), e = r.e.slice(0, 16);
        if (e < now || b > soon) continue;
        const gs = cat.courses[cid] || [], lim = gs.filter(g => g.mx > 0), full = lim.length > 0 && lim.every(g => g.cf >= g.mx);
        const sum = lim.reduce((t, g) => [t[0] + g.cf, t[1] + g.mx], [0, 0]);
        out.push({ kind: 'LV', code: c, typ, open: b <= now, b, e, name: r.n, lim: lim.length ? `${sum[0]}/${sum[1]}${lim.length > 1 ? ' in ' + lim.length + ' Gruppen' : ''}` : '', full, done: pm.status === 'registered' });
      }
      for (const x of m.ex || []) {
        if (x.sem !== p || !x.re || x.re < now || x.rb > soon) continue;
        out.push({ kind: 'Prüfung', code: c, open: x.rb <= now, b: x.rb, e: x.re, name: x.t, date: x.d, from: x.v, done: pm.examReg });
      }
    }
    /* je Modul und Art eine Zeile: früheste offene bzw. nächste Frist, Typen und Plätze zusammengefasst */
    const merged = new Map();
    for (const d of out) {
      const k = d.code + '|' + d.kind + '|' + d.open, x = merged.get(k);
      if (!x) { merged.set(k, Object.assign({}, d, { typs: d.typ ? [d.typ] : [], lims: d.lim ? [d.lim] : [] })); continue; }
      if (d.typ && !x.typs.includes(d.typ)) x.typs.push(d.typ);
      if (d.lim) x.lims.push(d.lim);
      if (d.e < x.e) { x.e = d.e; x.name = d.name; }
      if (d.b < x.b) x.b = d.b;
      x.full = x.full && d.full;
    }
    const res = [...merged.values()].map(d => Object.assign(d, { typ: d.typs.join(', '), lim: d.lims.length === 1 ? d.lims[0] : '' }));
    res.sort((a, b) => (a.open === b.open ? 0 : a.open ? -1 : 1) || a.e.localeCompare(b.e));
    return res;
  }

  const api = { toMin, isoDow, addDays, mondayOf, chosenGroups, moduleEvents, semester, exams, deadlines, lecturePeriod };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SCHED = api;
})(typeof window !== 'undefined' ? window : globalThis);
