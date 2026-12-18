/* MMT-Modulplaner: Katalog, Regelprüfung und Zuordnung der Module zu den Bereichen der FPSO.
   Reine Logik ohne DOM, auch mit Node testbar (tests/test_rules.js). */
(function (root) {
  'use strict';

  const semKey = s => +s.slice(0, 4) * 2 + (s[4] === 'W' ? 1 : 0);
  const semAdd = (s, n) => { const k = semKey(s) + n; return Math.floor(k / 2) + (k % 2 ? 'W' : 'S'); };
  const semLabel = s => s[4] === 'W' ? `WiSe ${s.slice(2, 4)}/${(+s.slice(2, 4) + 1).toString().padStart(2, '0')}` : `SoSe ${s.slice(2, 4)}`;

  /* ---------- Katalog ---------- */
  function Catalog(cat, cfg) {
    const T = cat.tree, kids = {}, under = {}, parentsOf = {};
    for (const id in T) { const p = T[id][0]; (kids[p] = kids[p] || []).push(id); }
    const node = id => { const x = T[id]; return x ? { id, parent: x[0], kind: x[1], code: x[2], name: x[3], ects: x[4] === '' ? null : +x[4], role: x[5] } : null; };
    for (const id in T) if (T[id][1] === 'M' && T[id][2]) (parentsOf[T[id][2]] = parentsOf[T[id][2]] || []).push(T[id][0]);
    function codesUnder(id) {   // alle Modulcodes unterhalb eines Regelknotens
      id = String(id);
      if (under[id]) return under[id];
      const s = new Set();
      for (const k of kids[id] || []) { if (T[k][1] === 'M') { if (T[k][2]) s.add(T[k][2]); } else for (const c of codesUnder(k)) s.add(c); }
      return (under[id] = s);
    }
    const children = id => (kids[String(id)] || []).map(node).filter(n => n.kind === 'C');
    function path(id) { const out = []; let n = node(id); while (n && String(n.id) !== String(cat.root)) { out.unshift(n.name); n = node(n.parent); } return out; }
    const label = n => n.name.replace(/^(Management-Schwerpunkt|Technik-Schwerpunkt):\s*/, '');
    return {
      raw: cat, cfg, node, children, codesUnder, path, label,
      modules: cat.modules,
      mod: c => cat.modules[c],
      /* Wo hängt das Modul im Studienbaum? Liste von Pfaden */
      placesOf: c => (parentsOf[c] || []).map(p => path(p)),
      options: areaKey => { const a = cfg.rules.areas.find(x => x.key === areaKey); return a && a.chooseFrom ? children(a.chooseFrom) : []; },
      cr: c => { const m = cat.modules[c]; return m && m.cr != null ? +m.cr : 0; }
    };
  }

  /* ---------- Bereiche für die gewählten Schwerpunkte ---------- */
  function areas(C, choice) {
    const out = [];
    for (const a of C.cfg.rules.areas) {
      const nodeId = a.node || (choice && choice[a.key]);
      const area = { key: a.key, label: a.label, min: a.min, nodeId: nodeId ? String(nodeId) : null, subs: [], caps: [] };
      if (!nodeId) { area.unset = true; out.push(area); continue; }
      const n = C.node(nodeId);
      area.option = n ? C.label(n) : '';
      const ch = C.children(nodeId);
      const sum = ch.reduce((s, x) => s + (x.ects || 0), 0);
      if (ch.length > 1 && ch.every(x => x.ects > 0) && sum === a.min) {
        area.subs = ch.map(x => ({ id: x.id, label: x.name.replace(/^\[[^\]]+\]\s*/, ''), min: x.ects, codes: C.codesUnder(x.id) })).sort((p, q) => p.min - q.min || p.label.localeCompare(q.label));
      }
      area.codes = C.codesUnder(nodeId);
      for (const cap of a.caps || []) {
        const hit = ch.flatMap(x => [x, ...C.children(x.id)]).find(x => x.name.includes(cap.match));
        if (hit) area.caps.push(Object.assign({ id: hit.id, label: hit.name, codes: C.codesUnder(hit.id) }, cap));
      }
      out.push(area);
    }
    return out;
  }

  /* Plätze, in die ein Modul passt: "area" oder "area/sub" */
  const isOut = m => !!(m && (m.x || m.custom));   /* Modul außerhalb des Studienplans (Zusatz aus config.json oder selbst angelegt) */
  function slotsFor(code, A, m) {
    const out = [];
    if (isOut(m)) {   /* nur manuell anrechenbar, in jeden Bereich außer der Thesis */
      for (const a of A) { if (a.unset || a.key === 'thesis') continue; if (a.subs.length) for (const s of a.subs) out.push(a.key + '/' + s.id); else out.push(a.key); }
      return out;
    }
    for (const a of A) {
      if (a.unset || !a.codes || !a.codes.has(code)) continue;
      if (a.subs.length) { for (const s of a.subs) if (s.codes.has(code)) out.push(a.key + '/' + s.id); }
      else out.push(a.key);
    }
    return out;
  }

  /* ---------- Zuordnung ---------- */
  function assign(C, plan, A) {
    const mods = Object.keys(plan.mods || {}).filter(c => counts(plan.mods[c]) && C.mod(c));
    const slotMin = {}, fill = {};
    for (const a of A) { if (a.subs.length) for (const s of a.subs) slotMin[a.key + '/' + s.id] = s.min; else slotMin[a.key] = a.min; }
    for (const k in slotMin) fill[k] = 0;
    const res = {}, elig = {};
    for (const c of mods) elig[c] = slotsFor(c, A, C.mod(c));
    const put = (c, k) => { res[c] = k; if (k in fill) fill[k] += C.cr(c); };
    const free = [];
    for (const c of mods) {
      const o = plan.mods[c].assign;
      if (o === 'extra') res[c] = 'extra';
      else if (o && elig[c].includes(o)) put(c, o);
      else if (isOut(C.mod(c))) res[c] = 'extra';   /* ohne Genehmigung zählt es nicht automatisch */
      else free.push(c);
    }
    const nCand = {};
    for (const k in slotMin) nCand[k] = free.filter(c => elig[c].includes(k)).length;
    free.sort((x, y) => elig[x].length - elig[y].length || C.cr(y) - C.cr(x) || (x < y ? -1 : 1));
    for (const c of free) {
      const e = elig[c];
      if (!e.length) { res[c] = 'none'; continue; }
      const open = e.filter(k => slotMin[k] - fill[k] > 0);
      let k;
      if (open.length) k = open.sort((p, q) => nCand[p] - nCand[q] || (slotMin[q] - fill[q]) - (slotMin[p] - fill[p]))[0];
      else k = e.find(x => x.startsWith('wtw')) || e[0];   /* alles voll: Überschuss in den freien Wahlbereich */
      put(c, k);
    }
    /* Nachbessern (lokale Suche): Verschieben und Tauschen automatisch zugeordneter Module, solange
       1. mehr ECTS auf Mindestanforderungen angerechnet werden, bei Gleichstand
       2. mehr davon in den Schwerpunkten liegen (der freie Wahlbereich nimmt fast alles und wird zuletzt gefüllt). */
    const score = () => { let a = 0, b = 0; for (const k in slotMin) { const v = Math.min(fill[k], slotMin[k]); a += v; if (!k.startsWith('wtw')) b += v; } return a * 1000 + b; };
    const mv = (c, k) => { fill[res[c]] -= C.cr(c); res[c] = k; fill[k] += C.cr(c); };
    const movable = free.filter(c => res[c] in fill && elig[c].length > 1);
    for (let round = 0; round < 50; round++) {
      let best = score(), improved = false;
      for (const c of movable) for (const k of elig[c]) {
        if (k === res[c]) continue;
        const from = res[c]; mv(c, k);
        const s = score(); if (s > best) { best = s; improved = true; } else mv(c, from);
      }
      for (let x = 0; x < movable.length && !improved; x++) for (let y = x + 1; y < movable.length; y++) {
        const a = movable[x], b = movable[y], ka = res[a], kb = res[b];
        if (ka === kb || !elig[a].includes(kb) || !elig[b].includes(ka)) continue;
        mv(a, kb); mv(b, ka);
        const s = score(); if (s > best) { best = s; improved = true; break; } mv(a, ka); mv(b, kb);
      }
      if (!improved) break;
    }
    return { res, fill, slotMin, elig };
  }

  const counts = m => m && m.sem !== undefined && m.sem !== null && m.sem !== 0 && m.status !== 'failed';

  /* ---------- Angebot eines Moduls in einem Planungssemester ---------- */
  function offer(C, code, p) {
    const m = C.mod(code); if (!m) return { st: 'unbekannt' };
    const q = C.raw.need[p];
    if (q && m.L && m.L[q] && m.L[q].length) return { st: q === p ? 'ja' : 'vj', from: q };
    const season = p[4], tu = m.tu || 'U';
    const anyCourse = Object.keys(m.cnt || {}).some(s => s[4] === season && m.cnt[s] > 0);
    if (anyCourse) return { st: 'vj', from: Object.keys(m.cnt).filter(s => s[4] === season && m.cnt[s] > 0).sort().pop() };
    if (tu === 'B' || tu === season) return { st: 'turnus' };
    if (tu === 'U') return { st: 'unklar' };
    return { st: 'nein' };
  }

  /* ---------- Auswertung ---------- */
  function evaluate(C, plan) {
    const P = C.raw.P;
    const A = areas(C, plan.choice || {});
    const { res, fill, slotMin, elig } = assign(C, plan, A);
    const issues = [];
    const R = { areas: [], total: 0, extra: [], none: [], assign: res, elig, issues, sem: [], grade: null };
    for (const a of A) {
      const ar = { key: a.key, label: a.label, option: a.option, min: a.min, unset: !!a.unset, filled: 0, subs: [], mods: [] };
      for (const c in res) if (res[c] === a.key || res[c].startsWith(a.key + '/')) { ar.mods.push(c); ar.filled += C.cr(c); }
      for (const s of a.subs) { const k = a.key + '/' + s.id; ar.subs.push({ id: s.id, key: k, label: s.label, min: s.min, filled: fill[k] || 0, mods: Object.keys(res).filter(c => res[c] === k) }); }
      /* Grenzen (Projektstudium max. 12 ECTS, Ethik max. 2 Module) */
      ar.capped = 0;
      for (const cap of a.caps) {
        const hit = ar.mods.filter(c => cap.codes.has(c));
        if (cap.maxEcts != null) { const e = hit.reduce((s, c) => s + C.cr(c), 0); if (e > cap.maxEcts) { ar.capped += e - cap.maxEcts; issues.push({ lv: 'warn', t: `${cap.label}: höchstens ${cap.maxEcts} ECTS anrechenbar (geplant ${e}).` }); } }
        if (cap.maxCount != null && hit.length > cap.maxCount) { const extra = hit.slice(cap.maxCount).reduce((s, c) => s + C.cr(c), 0); ar.capped += extra; issues.push({ lv: 'warn', t: `${cap.label}: höchstens ${cap.maxCount} Module anrechenbar (geplant ${hit.length}).` }); }
      }
      ar.counted = ar.filled - ar.capped;
      ar.ok = !a.unset && ar.counted >= a.min && ar.subs.every(s => s.filled >= s.min);
      if (a.unset) issues.push({ lv: 'info', t: `${a.label}: noch nicht gewählt (Einstellungen).` });
      else {
        for (const s of ar.subs) if (s.filled < s.min) issues.push({ lv: 'open', t: `${a.label} · ${s.label}: noch ${s.min - s.filled} ECTS offen.` });
        if (ar.counted < a.min && !ar.subs.some(s => s.filled < s.min)) issues.push({ lv: 'open', t: `${a.label}: noch ${a.min - ar.counted} ECTS offen.` });
      }
      R.total += ar.counted;
      R.areas.push(ar);
    }
    for (const c in res) { if (res[c] === 'extra') R.extra.push(c); if (res[c] === 'none') R.none.push(c); }
    for (const c in res) if (isOut(C.mod(c)) && res[c] !== 'extra') issues.push({ lv: 'warn', t: `${c} ${C.mod(c).n}: steht nicht im MMT-Studienplan. Anrechnung nur mit Genehmigung des Prüfungsausschusses (Antrag vor Belegung klären).` });
    for (const c of R.none) issues.push({ lv: 'warn', t: `${c} ${C.mod(c).n}: passt in keinen Bereich der gewählten Schwerpunkte (zählt nicht).` });
    if (R.total < C.cfg.rules.total) issues.push({ lv: 'open', t: `Gesamt: ${R.total} von ${C.cfg.rules.total} ECTS angerechnet.` });

    /* Semester */
    for (let i = 1; i <= P.length; i++) {
      const p = P[i - 1], ms = Object.keys(plan.mods || {}).filter(c => plan.mods[c].sem === i && C.mod(c));
      const ects = ms.reduce((s, c) => s + C.cr(c), 0);
      R.sem.push({ i, p, label: semLabel(p), mods: ms, ects });
      for (const c of ms) {
        const o = offer(C, c, p);
        if (o.st === 'nein') issues.push({ lv: 'warn', t: `${c} ${C.mod(c).n}: wird im ${semLabel(p)} laut Turnus nicht angeboten.` });
      }
    }
    /* Master's Thesis: regulär im 4. Semester; früher nur mit 48 ECTS, davon 18 im Technik-Schwerpunkt */
    const th = R.areas.find(a => a.key === 'thesis');
    if (th) for (const c of th.mods) {
      const ts = plan.mods[c].sem, before = Object.keys(res).filter(x => plan.mods[x].sem < ts && res[x] !== 'extra' && res[x] !== 'none' && !R.areas.find(a => a.key === 'thesis').mods.includes(x));
      const e = before.reduce((s, x) => s + C.cr(x), 0), et = before.filter(x => res[x].startsWith('tech')).reduce((s, x) => s + C.cr(x), 0);
      const r = C.cfg.rules.earlyThesis;
      if (ts < P.length && (e < r.minEcts || et < r.minTechEcts)) issues.push({ lv: 'warn', t: `Master's Thesis im ${ts}. Semester: vorzeitige Zulassung braucht ${r.minEcts} ECTS (geplant davor ${e}), davon ${r.minTechEcts} im Technik-Schwerpunkt (${et}).` });
    }
    /* Noten: gewichtetes Mittel der angerechneten Module mit Note */
    let w = 0, s = 0;
    for (const c in res) { const m = plan.mods[c]; if (res[c] === 'extra' || res[c] === 'none') continue; const g = parseFloat(String(m.grade || '').replace(',', '.')); if (g >= 1 && g <= 5) { w += C.cr(c); s += g * C.cr(c); } }
    if (w) R.grade = { avg: s / w, ects: w, final: Math.floor((s / w) * 10 + 1e-9) / 10 };
    R.done = Object.keys(res).filter(c => plan.mods[c].status === 'passed' && res[c] !== 'extra' && res[c] !== 'none').reduce((t, c) => t + C.cr(c), 0);
    return R;
  }

  /* ---------- Notenrechner ----------
     Gesamtnote = nach ECTS gewichtetes Mittel der angerechneten Module, nach der ersten Nachkommastelle abgeschnitten.
     opts.fill: angenommene Note für offene Module ohne eigene Erwartung (Standard 2,0) */
  const GRADES = [1.0, 1.3, 1.7, 2.0, 2.3, 2.7, 3.0, 3.3, 3.7, 4.0];
  const num = v => { const g = parseFloat(String(v == null ? '' : v).replace(',', '.')); return g >= 1 && g <= 4 ? g : null; };
  const trunc = a => Math.floor(a * 10 + 1e-9) / 10;
  function gradeSim(C, plan, R, opts) {
    opts = opts || {};
    const fill = num(opts.fill) || 2.0, total = C.cfg.rules.total;
    const counted = Object.keys(R.assign).filter(c => R.assign[c] !== 'extra' && R.assign[c] !== 'none');
    const graded = [], open = [];
    for (const c of counted) {
      const pm = plan.mods[c], g = num(pm.grade);
      if (g !== null) graded.push({ code: c, cr: C.cr(c), g });
      else open.push({ code: c, cr: C.cr(c), exp: num(pm.expect), slot: R.assign[c] });
    }
    const crSum = L => L.reduce((t, x) => t + x.cr, 0);
    const Wg = crSum(graded), Sg = graded.reduce((t, x) => t + x.cr * x.g, 0);
    const unplanned = Math.max(0, total - Wg - crSum(open));   /* ECTS, die im Plan noch fehlen */
    const W = Wg + crSum(open) + unplanned;
    const project = f => {   /* Hochrechnung: offene Module mit Erwartung oder f */
      const s = Sg + open.reduce((t, x) => t + x.cr * (x.exp || f), 0) + unplanned * f;
      return W ? s / W : null;
    };
    const avg = project(fill);
    const res = {
      now: Wg ? { avg: Sg / Wg, final: trunc(Sg / Wg), ects: Wg } : null,
      openEcts: crSum(open), unplanned, W,
      projected: avg !== null ? { avg, final: trunc(avg) } : null,
      scenarios: GRADES.slice(0, 7).map(f => { const a = project(f); return { f, avg: a, final: trunc(a) }; }),
      /* Hebel: Wirkung einer Notenstufe (0,3 bzw. 0,4) im Modul auf den Gesamtschnitt */
      levers: open.map(x => Object.assign({ w: x.cr / W, step: 0.3 * x.cr / W }, x)).sort((a, b) => b.cr - a.cr || a.code.localeCompare(b.code))
    };
    /* nötiger Schnitt in allen offenen ECTS für eine Zielnote (abgeschnitten: Ziel 1,5 heißt Schnitt unter 1,6) */
    const Wo = W - Wg;
    res.need = target => {
      const t = num(target); if (t === null || !Wo) return null;
      const x = ((t + 0.1 - 1e-6) * W - Sg) / Wo;
      return { avg: x, ok: x >= 1.0, easy: x >= 4.0 };
    };
    /* Wirkung einzelner Noten in einem Modul auf den Gesamtschnitt (übrige offene Module mit Annahme) */
    res.whatIf = (code, g) => {
      const x = open.find(o => o.code === code); if (!x || !W) return null;
      const s = Sg + open.reduce((t, o) => t + o.cr * (o.code === code ? g : (o.exp || fill)), 0) + unplanned * fill;
      return { avg: s / W, final: trunc(s / W) };
    };
    /* Umwidmen: benotetes Modul als Zusatzleistung führen, wenn alle Mindestanforderungen trotzdem erfüllt bleiben */
    res.swaps = [];
    if (R.total > total) for (const x of graded) {
      const k = R.assign[x.code], [ak, sk] = k.split('/');
      const ar = R.areas.find(a => a.key === ak); if (!ar || ak === 'thesis') continue;
      const sub = sk && ar.subs.find(s => s.id === sk);
      if (ar.counted - x.cr < ar.min || (sub && sub.filled - x.cr < sub.min) || R.total - x.cr < total) continue;
      const W2 = W - x.cr, s2 = Sg - x.cr * x.g + open.reduce((t, o) => t + o.cr * (o.exp || fill), 0) + unplanned * fill;
      const a2 = s2 / W2;
      if (avg !== null && a2 < avg - 1e-9) res.swaps.push({ code: x.code, g: x.g, cr: x.cr, avg: a2, final: trunc(a2), gain: avg - a2 });
    }
    res.swaps.sort((a, b) => b.gain - a.gain);
    return res;
  }

  /* ---------- Historie eines Moduls ----------
     since: erstes Semester, in dem es das Modul in TUMonline gibt; isNew: höchstens 2 Semester vor Studienbeginn.
     strip: je Semester ja (Lehrveranstaltungen), nein, offen (noch nicht veröffentlicht), nv (Modul gab es noch nicht). */
  function moduleHistory(C, code, hist) {
    const m = C.mod(code), cat = C.raw;
    if (!m) return null;
    const sems = [...(cat.H || []), ...(cat.F || [])];
    const lastPub = (cat.pub || []).slice(-1)[0];
    const strip = sems.map(s => {
      const n = (m.cnt || {})[s];
      let st;
      if (n > 0) st = 'ja';
      else if (lastPub && semKey(s) > semKey(lastPub)) st = 'offen';
      else if (n === -1 || (m.since && semKey(s) < semKey(m.since))) st = 'nv';
      else if (n === 0) st = 'nein';
      else st = 'offen';
      return { s, st, n: n > 0 ? n : 0 };
    });
    const h = ((hist || {}).modules || {})[code] || {};
    const since = m.since || '';
    const isNew = !!since && semKey(since) >= semKey(cat.P[0]) - 2;
    const past = strip.filter(x => x.st === 'ja' || x.st === 'nein');
    return { since, isNew, strip, added: h.add || null, removed: h.rm || null, changes: h.ch || [], offeredPast: past.filter(x => x.st === 'ja').length, pastTotal: past.length };
  }

  const api = { semKey, semAdd, semLabel, Catalog, areas, slotsFor, assign, offer, evaluate, isOut, gradeSim, GRADES, moduleHistory };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MMT = api;
})(typeof window !== 'undefined' ? window : globalThis);
