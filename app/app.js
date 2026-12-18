/* MMT-Modulplaner: Oberfläche (Übersicht, Module, Plan, Woche, Prüfungen, Einstellungen, Modul-Panel). */
(function () {
  'use strict';
  const { semLabel, Catalog, evaluate, offer, slotsFor, areas, isOut, gradeSim, GRADES, moduleHistory } = window.MMT;
  const S = window.SCHED;
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtD = d => d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(2, 4)}` : '';
  const fmtDT = d => d ? `${fmtD(d.slice(0, 10))}${d.length > 10 && d.slice(11, 16) !== '00:00' ? ' ' + d.slice(11, 16) : ''}` : '';
  const WD = ['', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  const PLAN_KEY = 'mmt-plan', UI_KEY = 'mmt-ui';
  const STATUS = { planned: 'geplant', registered: 'angemeldet', passed: 'bestanden', failed: 'nicht bestanden' };
  const OFFER = { ja: ['✓', 'angeboten (aktuelle Daten)', 'ok'], vj: ['≈', 'angeboten laut Vorjahr', 'vj'], turnus: ['T', 'nur laut Turnus', 'tu'], unklar: ['?', 'Turnus unbekannt', 'tu'], nein: ['✕', 'nicht angeboten', 'no'], unbekannt: ['?', '', 'tu'] };

  let CFG, CAT, C, DESC = null, HIST = {}, plan, R, ui;
  const VIEWS = [['uebersicht', 'Übersicht', '◎'], ['module', 'Module', '☰'], ['plan', 'Plan', '▦'], ['woche', 'Woche', '◷'], ['pruefungen', 'Prüfungen', '✎'], ['noten', 'Noten', '★'], ['einstellungen', 'Einstellungen', '⚙']];

  /* ---------- Zustand ---------- */
  const emptyPlan = () => ({ v: 1, choice: {}, mods: {}, blocks: [], custom: {}, updatedAt: '' });
  function loadPlan() { try { const p = JSON.parse(localStorage.getItem(PLAN_KEY)); if (p && p.mods) return Object.assign(emptyPlan(), p); } catch (e) { } return emptyPlan(); }
  function save(quiet) {
    plan.updatedAt = new Date().toISOString();
    localStorage.setItem(PLAN_KEY, JSON.stringify(plan));
    window.SYNC.changed();
    if (!quiet) render();
  }
  function setMod(code, patch) {
    const m = plan.mods[code] || (plan.mods[code] = { sem: 0, status: 'planned' });
    Object.assign(m, patch);
    for (const k in m) if (m[k] === undefined || m[k] === '') delete m[k];
    save();
  }
  function removeMod(code) { delete plan.mods[code]; save(); }
  ui = (() => { try { return JSON.parse(localStorage.getItem(UI_KEY)) || {}; } catch (e) { return {}; } })();
  const saveUi = () => localStorage.setItem(UI_KEY, JSON.stringify(ui));

  function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 2600); }

  /* ---------- Hilfen ---------- */
  const curSemIndex = () => { const now = new Date().toISOString().slice(0, 10); let i = 1; CAT.P.forEach((p, k) => { if (S.lecturePeriod(p)[0] <= now || k === 0) i = k + 1; }); return Math.min(i, CAT.P.length); };
  const semShort = i => i ? `${i}. Sem · ${semLabel(CAT.P[i - 1])}` : 'Merkliste';
  function slotLabel(k) {
    if (!k) return '';
    if (k === 'extra') return 'Zusatzleistung';
    if (k === 'none') return 'kein Bereich';
    const [a, sub] = k.split('/');
    const ar = R.areas.find(x => x.key === a);
    const short = { mgmt: 'Management', tech: 'Technik', wtw: 'Wahlmodule', thesis: 'Thesis' }[a] || a;
    if (!sub || !ar) return short;
    const s = ar.subs.find(x => x.id === sub);
    return short + ' · ' + (s ? s.label.replace(/Advanced Seminar.*/, 'Adv. Seminar').replace(/^Wahlfächer.*/, 'Wahl') : '');
  }
  const offerBadge = (code, i) => { if (!i) return ''; const o = offer(C, code, CAT.P[i - 1]); const b = OFFER[o.st]; return `<span class="ob ob-${b[2]}" title="${esc(b[1] + (o.from && o.st === 'vj' ? ' (' + semLabel(o.from) + ')' : ''))}">${b[0]}</span>`; };
  /* Benotung: Anteil der Klausur an der Note (aus dem Prüfungstext erkannt) */
  const gk = m => (m.gr ? m.gr.k : null);
  function pfTags(m) {
    const g = m.gr, out = [];
    if (!g) return '';
    if (g.k === 0) out.push(`<span class="tag tag-pf" title="Note ohne Klausur">ohne Klausur</span>`);
    else if (g.k === 100) out.push(`<span class="tag tag-k" title="Note aus der Klausur">Klausur 100 %</span>`);
    else if (g.k > 0) out.push(`<span class="tag tag-mix" title="Anteil der Klausur an der Note">Klausur ${g.k} %</span>`);
    else out.push(`<span class="tag tag-k" title="Klausur plus weitere Teile, Gewichtung im Text nicht eindeutig">Klausur + Weiteres</span>`);
    if (g.b) out.push('<span class="tag tag-bo" title="Notenbonus durch Zusatzleistung möglich">Notenbonus</span>');
    if (g.m) out.push('<span class="tag tag-k">mündlich</span>');
    if (g.k === 0) for (const t of (m.pf || []).filter(t => ['Ausarbeitung', 'Präsentation', 'Projekt'].includes(t))) out.push(`<span class="tag">${esc(t)}</span>`);
    return out.join('');
  }
  /* Neu-Kennzeichnung: neu in TUMonline (seit höchstens 2 Semestern vor Studienbeginn) oder neu im Studienplan (laut Protokoll) */
  function newTag(c) {
    const h = moduleHistory(C, c, HIST); if (!h) return '';
    if (h.added) return `<span class="tag tag-new" title="Seit ${fmtD(h.added)} im MMT-Studienplan">neu im Studienplan</span>`;
    if (h.isNew) return `<span class="tag tag-new" title="Gibt es in TUMonline erst seit ${esc(semLabel(h.since))}">neu seit ${esc(semLabel(h.since))}</span>`;
    return '';
  }
  const GRADING = [['', 'Alle Benotungsformen'], ['k0', 'Ohne Klausur'], ['k50', 'Klausur höchstens 50 % (oder keine)'], ['bonus', 'Klausur mit Notenbonus'], ['mix', 'Klausur + Weiteres (Anteil unklar)'], ['k100', 'Nur Klausur'], ['oral', 'Mündliche Prüfung']];
  function gradingOk(m, f) {
    const k = gk(m), g = m.gr || {};
    switch (f) {
      case 'k0': return k === 0 && !g.m;
      case 'k50': return k !== null && k >= 0 && k <= 50 && !g.m;
      case 'bonus': return !!g.b;
      case 'mix': return k === -1;
      case 'k100': return k === 100;
      case 'oral': return !!g.m;
      default: return true;
    }
  }
  const tuTxt = t => ({ W: 'WiSe', S: 'SoSe', B: 'WiSe+SoSe', U: '?' }[t] || '?');
  function limited(code, i) {
    const m = C.mod(code), p = CAT.P[(i || curSemIndex()) - 1], q = CAT.need[p];
    if (!m || !m.L || !m.L[q]) return null;
    let mx = 0, cf = 0, any = false;
    for (const [cid] of m.L[q]) for (const g of CAT.courses[cid] || []) if (g.mx > 0) { any = true; mx += g.mx; cf += g.cf; }
    return any ? { mx, cf, full: cf >= mx } : null;
  }
  const semSched = {};
  const sched = i => semSched[i] || (semSched[i] = S.semester(CAT, plan, i));
  const exams = i => S.exams(CAT, plan, i);

  /* ---------- Rahmen ---------- */
  function route() {
    const [path, q] = location.hash.replace(/^#\/?/, '').split('?');
    const parts = path.split('/').filter(Boolean);
    const params = new URLSearchParams(q || '');
    return { view: VIEWS.some(v => v[0] === parts[0]) ? parts[0] : 'uebersicht', arg: parts[1], m: params.get('m') };
  }
  function go(view, arg, m) { location.hash = '#/' + view + (arg ? '/' + arg : '') + (m ? '?m=' + encodeURIComponent(m) : ''); }
  function openModule(code) { const r = route(); go(r.view, r.arg, code); }
  function closeSheet() { const r = route(); go(r.view, r.arg); }

  function render() {
    if (!CAT || !plan) return;   /* Daten laden noch */
    for (const k in semSched) delete semSched[k];
    /* selbst angelegte Module (außerhalb des Studienplans und ohne TUMonline-Daten) in den Katalog einblenden */
    for (const c in CAT.modules) if (CAT.modules[c].custom && !(plan.custom || {})[c]) delete CAT.modules[c];
    for (const [c, x] of Object.entries(plan.custom || {})) if (!CAT.modules[c] || CAT.modules[c].custom) CAT.modules[c] = { custom: 1, n: x.n || c, cr: +x.cr || 0, tu: x.tu || 'U', cnt: {}, L: {}, sp: x.sp || '' };
    R = evaluate(C, plan);
    const r = route();
    const tabs = VIEWS.map(([k, t, i]) => `<a href="#/${k}" class="${r.view === k ? 'on' : ''}" data-v="${k}"><span class="ic">${i}</span><span>${t}</span></a>`).join('');
    $('#tabs').innerHTML = tabs; $('#bottom').innerHTML = tabs;
    const sc = window.SYNC.status();
    const sb = $('#syncBtn');
    sb.textContent = sc.st === 'aus' ? '☁ Sync aus' : sc.st === 'fehler' ? '☁ Fehler' : sc.st === 'läuft' ? '☁ …' : '☁ Sync';
    sb.className = 'sync s-' + (sc.st === 'ok' ? 'ok' : sc.st === 'fehler' ? 'err' : 'off');
    sb.title = sc.msg || 'Gerätesync';
    const v = $('#view');
    const keepScroll = render.lastView === r.view + (r.arg || '') ? window.scrollY : 0;
    v.innerHTML = ({ uebersicht: vUebersicht, module: vModule, plan: vPlan, woche: vWoche, pruefungen: vPruefungen, noten: vNoten, einstellungen: vEinst })[r.view](r);
    if (r.view === 'module') bindModule();
    if (r.view === 'plan') bindPlan();
    if (render.lastView !== r.view + (r.arg || '')) window.scrollTo(0, 0); else window.scrollTo(0, keepScroll);
    render.lastView = r.view + (r.arg || '');
    renderSheet(r.m);
  }

  /* ---------- Übersicht ---------- */
  function choiceSelect(key, label) {
    const opts = C.options(key);
    return `<label class="fld"><span>${label}</span><select data-choice="${key}"><option value="">bitte wählen …</option>${opts.map(o => `<option value="${o.id}" ${String(plan.choice[key]) === o.id ? 'selected' : ''}>${esc(C.label(o))}</option>`).join('')}</select></label>`;
  }
  const bar = (v, min) => { const p = Math.min(100, Math.round(100 * v / (min || 1))); return `<div class="bar ${v >= min ? 'full' : ''}"><i style="width:${p}%"></i></div>`; };
  const short = (t, n) => t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
  function modChip(c) { const pm = plan.mods[c] || {}; return `<button class="chip" data-open="${esc(c)}" title="${esc(c + ' ' + C.mod(c).n)}">${esc(short(C.mod(c).n, 30))} <b>${C.cr(c)}</b>${pm.status === 'passed' ? ' ✓' : ''}${pm.grade ? ' · ' + esc(pm.grade) : ''}</button>`; }

  function vUebersicht() {
    const total = CFG.rules.total;
    let h = '<div class="grid">';
    if (!plan.choice.mgmt || !plan.choice.tech) {
      h += `<section class="card span2 hi"><h2>Schwerpunkte wählen</h2><p class="muted">Die Regelprüfung richtet sich nach deinem Management- und Technik-Schwerpunkt (FPSO § 43).</p><div class="row2">${choiceSelect('mgmt', 'Management-Schwerpunkt')}${choiceSelect('tech', 'Technik-Schwerpunkt')}</div></section>`;
    }
    const planned = R.total, passed = R.done;
    h += `<section class="card"><h2>Fortschritt</h2><div class="big"><b>${planned}</b><span>/ ${total} ECTS angerechnet (geplant)</span></div>${bar(planned, total)}
      <div class="kv"><span>davon bestanden</span><b>${passed} ECTS</b></div>
      ${(() => { const cs = Object.keys(R.assign).filter(c => R.assign[c] !== 'extra' && R.assign[c] !== 'none' && !(R.areas.find(a => a.key === 'thesis') || { mods: [] }).mods.includes(c));
        const tot = cs.reduce((t, c) => t + C.cr(c), 0); if (!tot) return '';
        const ex = cs.reduce((t, c) => { const k = gk(C.mod(c)); return t + (k > 0 ? C.cr(c) * k / 100 : k === -1 ? C.cr(c) * 0.5 : 0); }, 0);
        return `<div class="kv"><span title="Gewichtet nach Anteil der Klausur an der Modulnote; „Klausur + Weiteres“ zählt halb. Ohne Thesis.">Notenanteil aus Klausuren</span><b>${Math.round(100 * ex / tot)} %</b></div>`; })()}
      ${R.grade ? `<div class="kv"><span>Notenschnitt (${R.grade.ects} ECTS mit Note)</span><b>${R.grade.avg.toFixed(2).replace('.', ',')} → ${String(R.grade.final).replace('.', ',')}</b></div>` : '<div class="kv"><span>Notenschnitt</span><span class="muted">Noten im Modul eintragen</span></div>'}
      <p class="small"><a href="#/noten">Notenrechner: Hochrechnung, Zielnote, größte Hebel →</a></p>
      ${R.extra.length ? `<div class="kv"><span>Zusatzleistungen (zählen nicht)</span><b>${R.extra.reduce((s, c) => s + C.cr(c), 0)} ECTS</b></div>` : ''}
    </section>`;
    h += `<section class="card"><h2>Semester</h2><div class="sems">${R.sem.map(s => {
      const sc = sched(s.i), ex = exams(s.i), nCl = sc.pairs.length, nEx = ex.list.filter(x => x.clash).length;
      return `<a class="sem" href="#/plan"><b>${s.i}. ${esc(s.label)}</b><span>${s.ects} ECTS · ${s.mods.length} Module</span>${nCl ? `<span class="warn">${nCl} Überschneidung${nCl > 1 ? 'en' : ''}</span>` : ''}${nEx ? `<span class="warn">${nEx} Prüfungskonflikt${nEx > 1 ? 'e' : ''}</span>` : ''}</a>`;
    }).join('')}</div></section>`;
    for (const a of R.areas) {
      h += `<section class="card area"><h2>${esc(a.label)}${a.option && a.option !== a.label ? `<small>${esc(a.option)}</small>` : ''}</h2>
        <div class="big sm"><b>${a.counted}</b><span>/ ${a.min} ECTS</span>${a.ok ? '<span class="ok">✓ erfüllt</span>' : ''}</div>${bar(a.counted, a.min)}
        ${a.subs.map(s => `<div class="sub"><div class="kv"><span>${esc(s.label)}</span><b>${s.filled} / ${s.min}</b></div>${bar(s.filled, s.min)}<div class="chips">${s.mods.map(modChip).join('')}</div></div>`).join('')}
        ${a.subs.length ? '' : `<div class="chips">${a.mods.map(modChip).join('')}</div>`}
        ${a.unset ? `<p class="muted">Noch kein Schwerpunkt gewählt.</p>` : ''}
      </section>`;
    }
    const dl = S.deadlines(CAT, plan);
    h += `<section class="card"><h2>Anmeldungen</h2>${dl.length ? `<ul class="list">${dl.map(d => `<li class="${d.open ? 'open' : ''}"><button class="lnk" data-open="${esc(d.code)}">${esc(short(C.mod(d.code).n, 40))}</button> <span class="tag">${d.kind === 'LV' ? 'LV-Anmeldung' : 'Prüfungsanmeldung'}${d.typ ? ' ' + esc(d.typ) : ''}</span> ${d.open ? `<b>offen bis ${fmtDT(d.e)}</b>` : `ab ${fmtDT(d.b)}`}${d.lim ? ` <span class="tag ${d.full ? 'bad' : ''}">Plätze ${esc(d.lim)}</span>` : ''}${d.done ? ' <span class="ok">✓ erledigt</span>' : ''}<div class="muted small">${d.date ? `${esc(d.name)} am ${WD[S.isoDow(d.date)]} ${fmtD(d.date)} ${esc(d.from)}` : esc(d.name)}</div></li>`).join('')}</ul>` : '<p class="muted">In den nächsten 3 Wochen keine Anmeldefristen für geplante Module.</p>'}</section>`;
    const iss = R.issues.filter(x => x.lv !== 'info' || !(plan.choice.mgmt && plan.choice.tech));
    h += `<section class="card"><h2>Offene Punkte</h2>${iss.length ? `<ul class="issues">${iss.map(x => `<li class="lv-${x.lv}">${esc(x.t)}</li>`).join('')}</ul>` : '<p class="ok">Alles erfüllt.</p>'}</section>`;
    h += `</div><p class="stamp">TUMonline-Daten vom ${fmtDT(CAT.fetched.replace('+00:00', ''))} UTC · veröffentlicht: ${CAT.pub.map(semLabel).join(', ')}${Object.entries(CAT.need).filter(([p, q]) => p !== q).length ? ' · ' + Object.entries(CAT.need).filter(([p, q]) => p !== q).map(([p, q]) => `${semLabel(p)} mit Vorjahresdaten (${semLabel(q)})`).join(', ') : ''}. Ohne Gewähr: Regeln und Termine in TUMonline und der FPSO prüfen.</p>`;
    return h;
  }

  /* ---------- Module ---------- */
  function filterOptions() {
    const o = [['fit', 'Passend zu meinen Schwerpunkten'], ['all', 'Alle Module'], ['out', 'Außerhalb des Studienplans']];
    const A = areas(C, plan.choice);
    for (const a of A) { if (a.unset) continue; o.push(['a:' + a.key, a.label + (a.option ? ': ' + a.option : '')]); for (const s of a.subs) o.push(['s:' + a.key + '/' + s.id, '   · ' + s.label]); }
    return o;
  }
  function vModule() {
    const f = ui.mf || (ui.mf = { area: 'fit', season: '', form: '', lang: '', hide: false, q: '' });
    if (!GRADING.some(([v]) => v === f.form)) f.form = '';
    const sel = (k, opts) => `<select data-mf="${k}">${opts.map(([v, t]) => `<option value="${esc(v)}" ${f[k] === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    return `<div class="toolbar"><input type="search" id="mq" placeholder="Suche: Name, Code, Lehrende …" value="${esc(f.q)}" autocomplete="off">
      ${sel('area', filterOptions())}${sel('season', [['', 'WiSe + SoSe'], ['W', 'im WiSe'], ['S', 'im SoSe']])}
      ${sel('form', GRADING)}
      ${sel('lang', [['', 'Alle Sprachen'], ['Englisch', 'Englisch'], ['Deutsch', 'Deutsch']])}
      <label class="chk"><input type="checkbox" data-mf="hide" ${f.hide ? 'checked' : ''}> Geplante ausblenden</label>
      <label class="chk"><input type="checkbox" data-mf="neu" ${f.neu ? 'checked' : ''}> Nur neue Module</label></div>
      <details class="card addout" ${f.area === 'out' ? 'open' : ''}><summary>Modul außerhalb des Studienplans hinzufügen</summary>
        <p class="muted small">Für Module, die nicht im MMT-Studienbaum stehen (z. B. aus anderen Studiengängen oder aus dem Ausland). Sie zählen erst, wenn du im Modul eine Anrechnung wählst. Klär die Anerkennung vorher mit dem Prüfungsausschuss bzw. der Studienberatung.</p>
        <form id="outForm" class="row"><input name="code" placeholder="Modulcode, z. B. CS0338" required style="flex:1 1 150px"><input name="n" placeholder="Name" style="flex:2 1 220px"><input name="cr" type="number" min="1" max="30" placeholder="ECTS" style="width:90px"><select name="tu"><option value="U">Turnus ?</option><option value="W">WiSe</option><option value="S">SoSe</option><option value="B">WiSe+SoSe</option></select><button class="btn">Hinzufügen</button></form>
        <p class="muted small">Termine, Plätze und Prüfungen holt der nächtliche Abruf nur für Codes, die in <code>config.json</code> unter <code>"extra"</code> stehen (auf GitHub direkt bearbeitbar).</p></details>
      <div id="mlist"></div>`;
  }
  function moduleList() {
    const f = ui.mf, q = (f.q || '').toLowerCase().trim();
    const A = areas(C, plan.choice);
    let set;
    if (f.area === 'all') set = Object.keys(CAT.modules);
    else if (f.area === 'out') set = Object.keys(CAT.modules).filter(c => isOut(CAT.modules[c]));
    else if (f.area === 'fit') { const s = new Set(); for (const a of A) if (a.codes) for (const c of a.codes) s.add(c); set = s.size ? [...s] : Object.keys(CAT.modules); }
    else if (f.area.startsWith('a:')) { const a = A.find(x => x.key === f.area.slice(2)); set = a && a.codes ? [...a.codes] : []; }
    else { const [ak, sid] = f.area.slice(2).split('/'); const a = A.find(x => x.key === ak), s = a && a.subs.find(x => x.id === sid); set = s ? [...s.codes] : []; }
    const rows = set.filter(c => C.mod(c)).filter(c => {
      const m = C.mod(c);
      if (f.hide && plan.mods[c]) return false;
      if (f.season && !(m.tu === f.season || m.tu === 'B' || Object.keys(m.cnt || {}).some(s => s[4] === f.season && m.cnt[s] > 0))) return false;
      if (f.form && !gradingOk(m, f.form)) return false;
      if (f.neu) { const h = moduleHistory(C, c, HIST); if (!h || !(h.isNew || h.added)) return false; }
      if (f.lang && !(m.sp || '').includes(f.lang)) return false;
      if (q) { const hay = (c + ' ' + m.n + ' ' + (m.ne || '') + ' ' + (m.dept || '') + ' ' + Object.values(m.L || {}).flat().map(x => x[3]).join(' ')).toLowerCase(); if (!q.split(/\s+/).every(w => hay.includes(w))) return false; }
      return true;
    }).sort((a, b) => (plan.mods[b] ? 1 : 0) - (plan.mods[a] ? 1 : 0) || C.mod(a).n.localeCompare(C.mod(b).n, 'de'));
    const lim = ui.mlim || 120;
    const cur = curSemIndex();
    $('#mlist').innerHTML = `<p class="muted small">${rows.length} Module</p><ul class="mods">${rows.slice(0, lim).map(c => {
      const m = C.mod(c), pm = plan.mods[c], L = limited(c);
      const sl = isOut(m) ? [] : slotsFor(c, A, m).map(slotLabel);
      return `<li class="mrow ${pm ? 'in' : ''}" data-open="${esc(c)}"><div class="mt"><b>${esc(m.n)}</b><span class="code">${esc(c)}</span></div>
        <div class="mm"><span class="tag">${m.cr || '?'} ECTS</span><span class="tag">${tuTxt(m.tu)}</span>${m.sp ? `<span class="tag">${esc(m.sp)}</span>` : ''}${pfTags(m)}${L ? `<span class="tag ${L.full ? 'bad' : 'lim'}">begrenzt ${L.cf}/${L.mx}</span>` : ''}${newTag(c)}${isOut(m) ? '<span class="tag lim">außerhalb Studienplan</span>' : ''}${sl.length ? `<span class="tag fit">${esc(sl.join(' / '))}</span>` : ''}</div>
        <div class="ma">${pm ? `<span class="insem">${pm.sem ? pm.sem + '. Sem' : 'Merkliste'}</span>` : `<button class="add" data-add="${esc(c)}" title="Zum Plan hinzufügen">＋</button>`}</div></li>`;
    }).join('')}</ul>${rows.length > lim ? `<button class="btn ghost" id="mmore">Weitere ${rows.length - lim} anzeigen</button>` : ''}`;
    void cur;
  }
  function suggestSem(c) {
    const cur = curSemIndex();
    for (let i = cur; i <= CAT.P.length; i++) { const o = offer(C, c, CAT.P[i - 1]).st; if (o === 'ja' || o === 'vj' || o === 'turnus') return i; }
    return 0;
  }
  function bindModule() {
    moduleList();
    const inp = $('#mq');
    inp.addEventListener('input', () => { ui.mf.q = inp.value; ui.mlim = 120; saveUi(); moduleList(); });
    $$('[data-mf]').forEach(el => el.addEventListener('change', () => { ui.mf[el.dataset.mf] = el.type === 'checkbox' ? el.checked : el.value; ui.mlim = 120; saveUi(); moduleList(); }));
  }

  /* ---------- Plan ---------- */
  function vPlan() {
    const cols = [0, ...CAT.P.map((p, k) => k + 1)];
    return `<p class="muted small">Module per Auswahl oder Ziehen verschieben. Merkliste zählt nicht. ✓ angeboten · ≈ laut Vorjahr · T nur laut Turnus · ✕ nicht angeboten</p><div class="board">${cols.map(i => {
      const ms = Object.keys(plan.mods).filter(c => (plan.mods[c].sem || 0) === i && C.mod(c)).sort((a, b) => (R.assign[a] || 'z').localeCompare(R.assign[b] || 'z'));
      const ects = ms.reduce((s, c) => s + C.cr(c), 0);
      const sc = i ? sched(i) : null;
      return `<section class="col" data-sem="${i}"><header><b>${i ? i + '. Semester' : 'Merkliste'}</b><span>${i ? esc(semLabel(CAT.P[i - 1])) + ' · ' : ''}${ects} ECTS</span></header>
        ${ms.map(c => { const m = C.mod(c), pm = plan.mods[c], cl = sc && sc.clashes[c];
          return `<article class="pc ${pm.status || ''}" draggable="true" data-code="${esc(c)}"><div class="pt" data-open="${esc(c)}"><b>${esc(m.n)}</b><span class="code">${esc(c)} · ${m.cr} ECTS</span></div>
          <div class="pm">${offerBadge(c, i)}${pfTags(m)}<span class="tag slot">${esc(slotLabel(R.assign[c]) || (i ? '' : 'Merkliste'))}</span>${isOut(m) ? '<span class="tag lim">außerhalb</span>' : ''}${pm.status && pm.status !== 'planned' ? `<span class="tag st-${pm.status}">${STATUS[pm.status]}${pm.grade ? ' ' + esc(pm.grade) : ''}</span>` : ''}${cl ? '<span class="tag bad" title="Terminüberschneidung">⚠ Zeit</span>' : ''}</div>
          <select data-move="${esc(c)}" aria-label="Semester">${cols.map(j => `<option value="${j}" ${j === i ? 'selected' : ''}>${j ? j + '. Sem' : 'Merkliste'}</option>`).join('')}</select></article>`; }).join('') || '<p class="empty">leer</p>'}
      </section>`;
    }).join('')}</div>`;
  }
  function bindPlan() {
    $$('[data-move]').forEach(el => el.addEventListener('change', () => setMod(el.dataset.move, { sem: +el.value })));
    $$('.pc').forEach(el => el.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', el.dataset.code); el.classList.add('drag'); }));
    $$('.col').forEach(col => {
      col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('over'); });
      col.addEventListener('dragleave', () => col.classList.remove('over'));
      col.addEventListener('drop', e => { e.preventDefault(); const c = e.dataTransfer.getData('text/plain'); if (c && plan.mods[c]) setMod(c, { sem: +col.dataset.sem }); });
    });
  }

  /* ---------- Woche ---------- */
  const semTabs = (view, i) => `<div class="segs">${CAT.P.map((p, k) => `<a href="#/${view}/${k + 1}" class="${i === k + 1 ? 'on' : ''}">${k + 1}. ${esc(semLabel(p))}</a>`).join('')}</div>`;
  function lanes(evs) {   // nebeneinander liegende Termine je Tag
    evs.sort((a, b) => S.toMin(a.from) - S.toMin(b.from));
    const cols = [];
    for (const e of evs) { let k = cols.findIndex(end => end <= S.toMin(e.from)); if (k < 0) { k = cols.length; cols.push(0); } cols[k] = S.toMin(e.to); e.lane = k; }
    for (const e of evs) e.lanes = cols.length;
    return evs;
  }
  function vWoche(r) {
    const i = Math.min(Math.max(+r.arg || curSemIndex(), 1), CAT.P.length);
    const sc = sched(i);
    const H0 = 8 * 60, H1 = 20 * 60, ppm = 0.9;
    let h = semTabs('woche', i);
    if (Object.keys(sc.fromYear).length) h += `<p class="note">Termine für ${esc(semLabel(sc.p))} sind noch nicht veröffentlicht: angezeigt werden die Zeiten aus ${esc(semLabel(Object.values(sc.fromYear)[0]))} (gleicher Wochentag, Datum ein Jahr später).</p>`;
    const days = [1, 2, 3, 4, 5];
    const reg = sc.regular;
    const clashKeys = new Set(sc.pairs.flatMap(p => [p.a.code + '|' + p.a.typ, p.b.code + '|' + p.b.typ]));
    h += `<div class="week" style="--h:${(H1 - H0) * ppm}px"><div class="hours">${Array.from({ length: (H1 - H0) / 60 + 1 }, (_, k) => `<span style="top:${k * 60 * ppm}px">${8 + k}:00</span>`).join('')}</div>`;
    for (const d of days) {
      const evs = lanes(reg.filter(e => e.days.includes(d)).map(e => Object.assign({}, e)));
      h += `<div class="day"><div class="dh">${WD[d]}</div><div class="dc">${evs.map(e => {
        const top = (S.toMin(e.from) - H0) * ppm, ht = Math.max(18, (S.toMin(e.to) - S.toMin(e.from)) * ppm);
        const w = 100 / e.lanes;
        const cls = e.own ? 'own' : clashKeys.has(e.code + '|' + e.typ) ? 'clash' : '';
        return `<button class="ev ${cls} ${e.skip ? 'skip' : ''}" style="top:${top}px;height:${ht}px;left:${e.lane * w}%;width:calc(${w}% - 3px)" ${e.own ? `data-block="${esc(e.id)}"` : `data-open="${esc(e.code)}"`} title="${esc(`${e.title} (${e.typ}${e.group && e.group !== 'Standardgruppe' ? ', ' + e.group : ''})\n${e.from}–${e.to} ${e.room || ''}\n${e.b ? fmtD(e.b) + ' bis ' + fmtD(e.e) : ''}`)}"><b>${esc(e.own ? e.title : e.code)}</b><span>${esc(e.typ)} ${esc(e.from)}–${esc(e.to)}</span></button>`;
      }).join('')}</div></div>`;
    }
    h += '</div>';
    if (sc.openGroups.length) h += `<section class="card"><h3>Gruppe wählen</h3><p class="muted small">Für diese Lehrveranstaltungen gibt es mehrere Gruppen. Erst nach der Wahl (im Modul) zählen sie für Überschneidungen.</p><ul class="list">${sc.openGroups.map(g => `<li><button class="lnk" data-open="${esc(g.code)}">${esc(g.code)}</button> ${esc(g.typ)} · ${g.groups.length} Gruppen</li>`).join('')}</ul></section>`;
    if (sc.pairs.length) h += `<section class="card"><h3>Überschneidungen</h3><ul class="list">${sc.pairs.map(p => `<li class="bad"><button class="lnk" data-open="${esc(p.a.code)}">${esc(p.a.own ? p.a.title : p.a.code)}</button> ${esc(p.a.typ)} ↔ <button class="lnk" data-open="${esc(p.b.code)}">${esc(p.b.own ? p.b.title : p.b.code)}</button> ${esc(p.b.typ)} <span class="muted small">${p.dates.length}× (${p.dates.slice(0, 3).map(fmtD).join(', ')}${p.dates.length > 3 ? ' …' : ''})</span></li>`).join('')}</ul></section>`;
    const blocks = sc.dated.filter(e => !e.series).sort((a, b) => (a.date + a.from).localeCompare(b.date + b.from));
    if (blocks.length) h += `<section class="card"><h3>Block- und Einzeltermine</h3><ul class="list">${blocks.map(e => `<li><b>${WD[S.isoDow(e.date)]} ${fmtD(e.date)}</b> ${esc(e.from)}–${esc(e.to)} <button class="lnk" data-open="${esc(e.code)}">${esc(e.code)}</button> ${esc(e.typ)} <span class="muted small">${esc(e.room || '')}</span></li>`).join('')}</ul></section>`;
    h += `<section class="card"><h3>Eigene Termine (z. B. Werkstudentenjob)</h3><form id="blk" class="row"><select name="day">${[1, 2, 3, 4, 5, 6].map(d => `<option value="${d}">${WD[d]}</option>`).join('')}</select><input name="from" type="time" value="09:00" required><input name="to" type="time" value="13:00" required><input name="label" placeholder="Bezeichnung" value="Werkstudent"><select name="sem"><option value="${i}">nur dieses Semester</option><option value="all">alle Semester</option></select><button class="btn">Hinzufügen</button></form>
      <ul class="list">${(plan.blocks || []).filter(b => b.sem === 'all' || +b.sem === i).map(b => `<li>${WD[b.day]} ${esc(b.from)}–${esc(b.to)} ${esc(b.label)} <span class="muted small">${b.sem === 'all' ? 'alle Semester' : 'nur ' + b.sem + '. Semester'}</span> <button class="lnk" data-delblock="${esc(b.id)}">entfernen</button></li>`).join('')}</ul></section>`;
    return h;
  }

  /* ---------- Prüfungen ---------- */
  function vPruefungen(r) {
    const i = Math.min(Math.max(+r.arg || curSemIndex(), 1), CAT.P.length);
    const ex = exams(i), now = new Date().toISOString().slice(0, 16);
    let h = semTabs('pruefungen', i);
    if (!ex.list.length && !ex.missing.length) return h + '<p class="empty">Keine Module in diesem Semester geplant.</p>';
    if (ex.list.length) {
      let last = '';
      h += '<ul class="exams">';
      for (const x of ex.list) {
        const reg = x.re ? (x.rb > now ? `Anmeldung ${fmtDT(x.rb)} – ${fmtDT(x.re)}` : x.re >= now ? `<b>Anmeldung offen bis ${fmtDT(x.re)}</b>` : `Anmeldung beendet ${fmtDT(x.re)}`) : '';
        if (x.d !== last) { h += `<li class="exd">${WD[S.isoDow(x.d)]} ${fmtD(x.d)}</li>`; last = x.d; }
        h += `<li class="ex ${x.clash ? 'clash' : x.sameDay ? 'same' : ''} ${x.retake ? 'retake' : ''}"><span class="t">${esc(x.v)}–${esc(x.b)}</span><div><button class="lnk" data-open="${esc(x.code)}"><b>${esc(C.mod(x.code).n)}</b></button> <span class="code">${esc(x.code)}</span>
          <div class="small">${esc(x.t)}${x.retake ? ' · weiterer Termin' : ''}${x.o.length ? ' · ' + esc(x.o.slice(0, 2).join('; ')) + (x.o.length > 2 ? ' …' : '') : ''}</div>
          <div class="small muted">${reg}${x.de ? ` · Abmeldung bis ${fmtDT(x.de)}` : ''}</div>
          ${x.clash ? '<div class="small bad">⚠ Zeitliche Überschneidung mit einer anderen Prüfung</div>' : x.sameDay ? '<div class="small warn">Zwei Prüfungen am selben Tag</div>' : ''}</div></li>`;
      }
      h += '</ul>';
    }
    if (ex.missing.length) h += `<section class="card"><h3>Noch ohne Termin</h3><p class="muted small">Für diese Module ist für ${esc(semLabel(ex.p))} noch kein Prüfungstermin veröffentlicht (oder die Prüfung ist eine Ausarbeitung, Präsentation o. ä.).</p><div class="chips">${ex.missing.map(c => `<button class="chip" data-open="${esc(c)}">${esc(c)} ${pfTags(C.mod(c))}</button>`).join('')}</div></section>`;
    return h;
  }

  /* ---------- Notenrechner ---------- */
  const fmtG = (g, n) => g == null || isNaN(g) ? '–' : g.toFixed(n == null ? 2 : n).replace('.', ',');
  const gradeOpts = (sel, empty) => `<option value="">${empty}</option>` + GRADES.map(g => `<option value="${g}" ${sel != null && Math.abs(sel - g) < 1e-9 ? 'selected' : ''}>${fmtG(g, 1)}</option>`).join('');
  function vNoten() {
    const fill = ui.fill || 2.0, target = ui.target || 1.5;
    const G = gradeSim(C, plan, R, { fill });
    if (!G.W) return '<p class="empty">Noch keine Module im Plan. Unter „Module“ hinzufügen, dann rechnet der Notenrechner.</p>';
    const need = G.need(target);
    let h = '<div class="grid">';
    h += `<section class="card"><h2>Stand</h2>
      <div class="big"><b>${G.now ? fmtG(G.now.final, 1) : '–'}</b><span>${G.now ? `aktuell (Schnitt ${fmtG(G.now.avg)}, ${G.now.ects} ECTS benotet)` : 'noch keine Note eingetragen'}</span></div>
      <div class="kv"><span>offen im Plan (ohne Note)</span><b>${G.openEcts} ECTS</b></div>
      ${G.unplanned ? `<div class="kv"><span>noch nicht geplant</span><b>${G.unplanned} ECTS</b></div>` : ''}
      <p class="muted small">Noten trägst du im Modul ein (Status „bestanden“ + Note). Die Gesamtnote ist das nach ECTS gewichtete Mittel, nach der ersten Nachkommastelle abgeschnitten: 1,59 ergibt 1,5.</p></section>`;
    h += `<section class="card"><h2>Hochrechnung</h2>
      <label class="fld"><span>Annahme für offene Module ohne eigene Erwartung</span><select id="gFill">${gradeOpts(fill, '2,0').replace('<option value="">2,0</option>', '')}</select></label>
      <div class="big"><b>${fmtG(G.projected.final, 1)}</b><span>voraussichtliche Gesamtnote (Schnitt ${fmtG(G.projected.avg)})</span></div>
      <table class="tbl"><tr><th>In allen offenen Modulen …</th><th>Gesamtnote</th></tr>${G.scenarios.map(x => `<tr class="${Math.abs(x.f - fill) < 1e-9 ? 'hl' : ''}"><td>${fmtG(x.f, 1)}</td><td><b>${fmtG(x.final, 1)}</b> <span class="muted small">(${fmtG(x.avg)})</span></td></tr>`).join('')}</table>
      <p class="muted small">Module mit eigener Erwartung (unten) gehen mit dieser ein.</p></section>`;
    h += `<section class="card"><h2>Zielnote</h2>
      <label class="fld"><span>Ich möchte mindestens</span><select id="gTarget">${[1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2.0, 2.2, 2.5].map(t => `<option value="${t}" ${Math.abs(t - target) < 1e-9 ? 'selected' : ''}>${fmtG(t, 1)}</option>`).join('')}</select></label>
      ${!need ? '<p class="muted">Alle Module sind schon benotet.</p>' : !need.ok ? `<p class="bad">Nicht mehr erreichbar: Selbst mit 1,0 in allen offenen ${G.W - (G.now ? G.now.ects : 0)} ECTS reicht es nicht.</p>` : need.easy ? '<p class="ok">Sicher: Das klappt sogar mit 4,0 in allen offenen Modulen.</p>' : `<div class="big sm"><b>${fmtG(Math.floor(need.avg * 100) / 100)}</b><span>Schnitt, den du in den offenen ${G.W - (G.now ? G.now.ects : 0)} ECTS höchstens haben darfst</span></div><p class="muted small">Beispiel: Mit der Thesis (30 ECTS) auf 1,3 bleibt für den Rest ein Spielraum von ${(() => { const th = G.levers.find(x => x.slot === 'thesis'); if (!th) return '–'; const rest = G.W - (G.now ? G.now.ects : 0) - th.cr; if (!rest) return '–'; return fmtG(((need.avg * (rest + th.cr)) - 1.3 * th.cr) / rest); })()} im Schnitt.</p>`}
    </section>`;
    h += `</div><section class="card"><h2>Wo du am meisten bewegst</h2>
      <p class="muted small">Sortiert nach Gewicht. „Eine Stufe“ heißt z. B. 2,0 statt 2,3. Bei Modulen ohne Klausur kannst du deine Stärke in Ausarbeitungen und Präsentationen ausspielen. Mit „Erwartung“ rechnest du durch, was passiert.</p>
      <div class="tblwrap"><table class="tbl lev"><tr><th>Modul</th><th>ECTS</th><th>Anteil</th><th>eine Stufe</th><th>Benotung</th><th>Erwartung</th><th>Gesamt mit 1,3 / 2,3 / 3,3</th></tr>
      ${G.levers.map(x => { const m = C.mod(x.code), a = G.whatIf(x.code, 1.3), b = G.whatIf(x.code, 2.3), c = G.whatIf(x.code, 3.3);
        return `<tr><td><button class="lnk" data-open="${esc(x.code)}">${esc(short(m.n, 46))}</button><div class="muted small">${esc(slotLabel(x.slot))}</div></td><td data-l="ECTS">${x.cr}</td><td data-l="Anteil">${Math.round(100 * x.w)} %</td><td data-l="eine Stufe">−${fmtG(x.step, 3)}</td><td>${pfTags(m) || '<span class="muted small">–</span>'}</td>
          <td data-l="Erwartung"><select data-expect="${esc(x.code)}">${gradeOpts(x.exp, 'Annahme')}</select></td><td class="nowrap" data-l="Gesamt mit 1,3 / 2,3 / 3,3">${fmtG(a.final, 1)} / ${fmtG(b.final, 1)} / ${fmtG(c.final, 1)}</td></tr>`; }).join('')}
      ${G.unplanned ? `<tr class="muted"><td>noch nicht geplant</td><td data-l="ECTS">${G.unplanned}</td><td data-l="Anteil">${Math.round(100 * G.unplanned / G.W)} %</td><td data-l="eine Stufe">−${fmtG(0.3 * G.unplanned / G.W, 3)}</td><td></td><td data-l="Erwartung">Annahme</td><td></td></tr>` : ''}</table></div></section>`;
    h += `<section class="card"><h2>Zusatzleistungen statt Pflicht-ECTS</h2>${G.swaps.length ? `<p class="muted small">Du hast mehr als ${CFG.rules.total} ECTS angerechnet. Diese benoteten Module könntest du als Zusatzleistung führen, ohne dass ein Bereich unter sein Minimum fällt. Ob du das selbst wählen darfst, kläre vorher mit der Studienberatung bzw. dem Prüfungsausschuss.</p>
      <ul class="list">${G.swaps.map(x => `<li><button class="lnk" data-open="${esc(x.code)}">${esc(C.mod(x.code).n)}</button> (${fmtG(x.g, 1)}, ${x.cr} ECTS) → Gesamt <b>${fmtG(x.final, 1)}</b> <span class="muted small">(Schnitt ${fmtG(x.avg)}, −${fmtG(x.gain, 3)})</span></li>`).join('')}</ul>`
      : `<p class="muted small">Wenn du mehr als ${CFG.rules.total} ECTS belegst, zeigt dieser Abschnitt, welche schlechter benoteten Module du als Zusatzleistung führen könntest, ohne die Mindestanforderungen zu verletzen.</p>`}
      <p class="muted small">Bereits bestandene Prüfungen lassen sich in der Regel nicht zur Notenverbesserung wiederholen. Prüf das im Zweifel in der APSO/FPSO.</p></section>`;
    return h;
  }

  /* ---------- Einstellungen ---------- */
  function vEinst() {
    const sc = window.SYNC.status(), cfg = window.SYNC.config();
    return `<div class="grid">
      <section class="card"><h2>Schwerpunkte</h2>${choiceSelect('mgmt', 'Management-Schwerpunkt')}${choiceSelect('tech', 'Technik-Schwerpunkt')}
        <p class="muted small">Studienplan ${esc(CAT.program)}, Studienbeginn ${esc(semLabel(CAT.P[0]))}.</p></section>
      <section class="card"><h2>Gerätesync</h2>
        ${cfg ? `<p>Verbunden mit <b>${esc(cfg.repo)}</b> · Status: ${esc(sc.st)}${sc.msg ? ' (' + esc(sc.msg) + ')' : ''}</p>
          <div class="row"><button class="btn" id="syncNow">Jetzt abgleichen</button><button class="btn ghost" id="syncLink">Link für weiteres Gerät kopieren</button><button class="btn ghost" id="syncOff">Trennen</button></div>
          <p class="muted small">Der Link enthält dein Token: nur auf eigenen Geräten öffnen.</p>`
        : `<p class="muted small">Dein Plan liegt im Browser. Für mehrere Geräte: privates GitHub-Repo anlegen (z. B. <code>mmt-modulplaner-data</code>) und ein fine-grained Token erzeugen, nur für dieses Repo, Berechtigung <i>Contents: Read and write</i>. Gespeichert wird <code>plan.json</code>.</p>
          <form id="syncForm" class="col1"><label class="fld"><span>Repo (owner/name)</span><input name="repo" placeholder="DeinName/mmt-modulplaner-data" required></label><label class="fld"><span>Token</span><input name="token" type="password" placeholder="github_pat_…" required></label><button class="btn">Verbinden</button></form>`}
      </section>
      <section class="card"><h2>Sichern</h2><div class="row"><button class="btn ghost" id="exp">Plan exportieren (JSON)</button><label class="btn ghost">Plan importieren<input type="file" id="imp" accept=".json,application/json" hidden></label><button class="btn ghost danger" id="reset">Plan zurücksetzen</button></div></section>
      <section class="card"><h2>Daten</h2><p class="small">Stand: ${fmtDT(CAT.fetched.replace('+00:00', ''))} UTC · ${Object.keys(CAT.modules).length} Module · ${Object.keys(CAT.courses).length} Lehrveranstaltungen · Prüfungstermine für ${Object.values(CAT.modules).filter(m => m.ex).length} Module</p>
        <p class="small muted">Wird jede Nacht per GitHub Actions aus TUMonline aktualisiert (nur lesend, ohne Login). Semester: ${CAT.P.map(p => `${semLabel(p)} ← ${CAT.need[p] ? semLabel(CAT.need[p]) : '–'}`).join(' · ')}</p></section>
    </div>`;
  }

  /* ---------- Modul-Panel ---------- */
  async function loadDesc() { if (DESC) return DESC; try { DESC = await (await fetch('data/desc.json', { cache: 'no-cache' })).json(); } catch (e) { DESC = {}; } return DESC; }
  function renderSheet(code) {
    const root = $('#sheet');
    if (!code || !C.mod(code)) { root.hidden = true; root.innerHTML = ''; document.body.classList.remove('noscroll'); return; }
    const m = C.mod(code), pm = plan.mods[code], A = areas(C, plan.choice), elig = slotsFor(code, A, C.mod(code));
    const i = pm && pm.sem ? pm.sem : 0;
    const p = CAT.P[(i || suggestSem(code) || curSemIndex()) - 1], q = CAT.need[p];
    const semId = (CAT.semIds && CAT.semIds[CAT.pub[CAT.pub.length - 1]]) || 207;
    let h = `<div class="sheet" role="dialog" aria-label="${esc(m.n)}"><header><div><span class="code">${esc(code)}</span><h2>${esc(m.n)}</h2>${m.ne && m.ne !== m.n ? `<div class="muted small">${esc(m.ne)}</div>` : ''}</div><button class="x" id="sx" aria-label="Schließen">✕</button></header><div class="sb">`;
    if (isOut(m)) h += `<p class="note">Steht nicht im MMT-Studienplan${m.custom ? ' (selbst angelegt, ohne TUMonline-Daten)' : ''}. Zählt nur, wenn du unten eine Anrechnung wählst, und nur mit Genehmigung des Prüfungsausschusses.</p>`;
    h += `<div class="mm"><span class="tag">${m.cr} ECTS</span><span class="tag">${tuTxt(m.tu)}</span>${m.sp ? `<span class="tag">${esc(m.sp)}</span>` : ''}${pfTags(m)}</div>`;
    /* Planung */
    h += `<section><h3>Mein Plan</h3><div class="row2">
      <label class="fld"><span>Semester</span><select data-f="sem"><option value="">nicht im Plan</option><option value="0" ${pm && !pm.sem ? 'selected' : ''}>Merkliste</option>${CAT.P.map((pp, k) => `<option value="${k + 1}" ${pm && pm.sem === k + 1 ? 'selected' : ''}>${k + 1}. ${esc(semLabel(pp))} ${OFFER[offer(C, code, pp).st][0]}</option>`).join('')}</select></label>
      <label class="fld"><span>Status</span><select data-f="status" ${pm ? '' : 'disabled'}>${Object.entries(STATUS).map(([k, t]) => `<option value="${k}" ${pm && (pm.status || 'planned') === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="fld"><span>Anrechnung</span><select data-f="assign" ${pm ? '' : 'disabled'}><option value="">automatisch${pm && R.assign[code] && !pm.assign ? ' (' + esc(slotLabel(R.assign[code])) + ')' : ''}</option>${elig.map(k => `<option value="${esc(k)}" ${pm && pm.assign === k ? 'selected' : ''}>${esc(slotLabel(k))}</option>`).join('')}<option value="extra" ${pm && pm.assign === 'extra' ? 'selected' : ''}>Zusatzleistung (zählt nicht)</option></select></label>
      <label class="fld"><span>Note</span><input data-f="grade" inputmode="decimal" placeholder="z. B. 1,7" value="${esc(pm && pm.grade || '')}" ${pm ? '' : 'disabled'}></label>
      ${pm && !pm.grade ? `<label class="fld"><span>Erwartete Note (für den Notenrechner)</span><select data-f="expect">${gradeOpts(pm.expect != null ? +pm.expect : null, 'keine Annahme')}</select></label>` : ''}</div>
      ${(() => { if (!pm || pm.grade || !R.assign[code] || ['extra', 'none'].includes(R.assign[code])) return ''; const G = gradeSim(C, plan, R, { fill: ui.fill || 2.0 }); const L = [1.0, 1.7, 2.3, 3.0].map(g => [g, G.whatIf(code, g)]).filter(x => x[1]); return L.length ? `<p class="small muted">Gesamtnote mit … ${L.map(([g, w]) => `${fmtG(g, 1)} → <b>${fmtG(w.final, 1)}</b>`).join(' · ')} <a href="#/noten">Notenrechner</a></p>` : ''; })()}
      <div class="row">${pm ? `<label class="chk"><input type="checkbox" data-f="noLecture" ${pm.noLecture ? 'checked' : ''}> Vorlesung nicht besuchen (zählt nicht für Überschneidungen)</label><label class="chk"><input type="checkbox" data-f="examReg" ${pm.examReg ? 'checked' : ''}> zur Prüfung angemeldet</label>` : `<button class="btn" data-add="${esc(code)}">＋ Zum Plan (${suggestSem(code) ? suggestSem(code) + '. Semester' : 'Merkliste'})</button>`}</div>
      ${elig.length ? '' : '<p class="warn small">Passt in keinen Bereich deiner gewählten Schwerpunkte.</p>'}</section>`;
    /* Angebot */
    h += `<section><h3>Angebot</h3><div class="offers">${CAT.P.map((pp, k) => { const o = offer(C, code, pp); return `<span class="ob ob-${OFFER[o.st][2]}">${OFFER[o.st][0]}</span> ${k + 1}. ${esc(semLabel(pp))}: ${OFFER[o.st][1]}${o.from && o.st === 'vj' ? ' (' + esc(semLabel(o.from)) + ')' : ''}`; }).join('<br>')}</div></section>`;
    /* Historie */
    const hi = moduleHistory(C, code, HIST);
    if (hi && !m.custom) {
      const ST = { ja: ['✓', 'angeboten'], nein: ['–', 'nicht angeboten'], offen: ['·', 'noch nicht veröffentlicht'], nv: ['', 'Modul gab es noch nicht'] };
      h += `<section><h3>Historie</h3>
        <p class="small">${hi.since ? `In TUMonline seit <b>${esc(semLabel(hi.since))}</b>${hi.isNew ? ' <span class="tag tag-new">neu</span>' : ''}` : 'Seit wann es das Modul gibt, ist unbekannt.'}${hi.pastTotal ? ` · in ${hi.offeredPast} von ${hi.pastTotal} vergangenen Semestern angeboten` : ''}</p>
        <div class="hist">${hi.strip.map(x => `<span class="hs hs-${x.st}" title="${esc(semLabel(x.s))}: ${ST[x.st][1]}${x.n > 1 ? ' (' + x.n + ' LV-Gruppierungen)' : ''}"><i>${ST[x.st][0]}</i><small>${x.s[4] === 'W' ? 'WS' : 'SS'}${x.s.slice(2, 4)}</small></span>`).join('')}</div>
        ${hi.added ? `<p class="small">Neu im MMT-Studienplan seit ${fmtD(hi.added)}.</p>` : ''}
        ${hi.changes.length ? `<ul class="list small">${hi.changes.slice().reverse().map(([d, f, a, b]) => `<li>${fmtD(d)}: ${esc({ cr: 'ECTS', n: 'Name', tu: 'Turnus', k: 'Klausuranteil' }[f] || f)} ${f === 'k' ? `${a < 0 ? 'unklar' : a + ' %'} → ${b < 0 ? 'unklar' : b + ' %'}` : f === 'tu' ? `${esc(tuTxt(a))} → ${esc(tuTxt(b))}` : `${esc(a)} → ${esc(b)}`}</li>`).join('')}</ul>` : ''}
        ${HIST.since ? `<p class="muted small">Änderungen werden seit ${fmtD(HIST.since)} protokolliert.</p>` : ''}</section>`;
    }
    /* Lehrveranstaltungen */
    const L = (m.L && m.L[q]) || [];
    h += `<section><h3>Lehrveranstaltungen ${esc(semLabel(p))}${q && q !== p ? ` <small class="muted">(Daten aus ${esc(semLabel(q))})</small>` : ''}</h3>`;
    if (!L.length) h += '<p class="muted small">Keine Lehrveranstaltungen veröffentlicht.</p>';
    for (const [cid, typ, sws, doz, title] of L) {
      const gs = CAT.courses[cid] || [], ch = S.chosenGroups(CAT, cid, ((pm && pm.grp) || {})[cid]);
      h += `<div class="lv"><div><b>${esc(typ)}</b> ${esc(title)} <span class="muted small">${sws ? sws + ' SWS · ' : ''}${esc(doz)}</span> <a class="ext" href="https://campus.tum.de/tumonline/pages/slc.tm.cp/course/${cid}" target="_blank" rel="noopener">TUMonline ↗</a></div>`;
      if (ch.all.length > 1) h += `<label class="fld inline"><span>Gruppe</span><select data-grp="${cid}" ${pm ? '' : 'disabled'}><option value="">${ch.guessed ? 'automatisch (' + esc(ch.groups[0].n) + ')' : 'noch nicht gewählt'}</option>${ch.all.map(g => `<option ${((pm && pm.grp) || {})[cid] === g.n ? 'selected' : ''}>${esc(g.n)}</option>`).join('')}</select></label>`;
      for (const g of gs) {
        const ser = g.s.map(s => `${s[0].map(d => WD[d]).join('/')} ${s[1]}–${s[2]} (${fmtD(s[3])}–${fmtD(s[4])}, ${s[6].length}×)${s[5] ? ' · ' + s[5] : ''}`);
        const one = g.o.slice(0, 6).map(o => `${fmtD(o[0].slice(0, 10))} ${o[0].slice(11, 16)}–${o[1]}`);
        h += `<div class="grp small"><span class="gname">${esc(g.n)}</span>${g.mx > 0 ? ` <span class="tag ${g.cf >= g.mx ? 'bad' : 'lim'}">Plätze ${g.cf}/${g.mx}</span>` : ''}<div>${esc(ser.join(' | '))}${one.length ? (ser.length ? ' | ' : '') + 'Einzeltermine: ' + esc(one.join(', ')) + (g.o.length > 6 ? ' …' : '') : ''}${!ser.length && !one.length ? 'keine Termine' : ''}</div></div>`;
      }
      for (const pid of CAT.rp[cid] || []) {
        const r = CAT.procs[pid]; if (!r) continue;
        h += `<div class="proc small"><span class="tag">Anmeldung</span> ${esc(r.n)}: ${fmtDT(r.b)} – ${fmtDT(r.e)}${r.z ? ` · Vergabe ${fmtDT(r.z)}` : ''}${r.mx != null ? ` · ${r.mx} Plätze` : ''}${r.r ? `<div class="muted">Reihung: ${esc(r.r)}</div>` : ''}</div>`;
      }
      h += '</div>';
    }
    h += '</section>';
    /* Prüfungen */
    if (m.ex && m.ex.length) h += `<section><h3>Prüfungstermine</h3><ul class="list">${m.ex.map(x => `<li><b>${WD[S.isoDow(x.d)]} ${fmtD(x.d)} ${esc(x.v)}–${esc(x.b)}</b> <span class="muted small">${esc(semLabel(x.sem))} · ${esc(x.t)}</span><div class="small muted">Anmeldung ${fmtDT(x.rb)} – ${fmtDT(x.re)}${x.de ? ' · Abmeldung bis ' + fmtDT(x.de) : ''}${x.o.length ? ' · ' + esc(x.o.join('; ')) : ''}</div></li>`).join('')}</ul></section>`;
    /* Wo im Studienplan */
    if (!isOut(m)) h += `<section><h3>Im Studienplan</h3><ul class="paths small">${C.placesOf(code).map(pp => `<li>${esc(pp.join(' › '))}</li>`).join('')}</ul></section>`;
    h += `<section id="desc"><h3>Beschreibung</h3><p class="muted small">Lade …</p></section>`;
    if (m.mid) h += `<p><a class="ext" href="https://campus.tum.de/tumonline/ee/ui/ca2/app/desktop/#/slc.cm.reg/student/modules/detail/light/${m.mid}/${semId}" target="_blank" rel="noopener">Modul in TUMonline öffnen ↗</a></p>`;
    if (pm) h += `<p><button class="btn ghost danger" data-remove="${esc(code)}">${m.custom ? 'Eigenes Modul löschen' : 'Aus dem Plan entfernen'}</button></p>`;
    h += '</div></div>';
    root.innerHTML = '<div class="scrim" id="scrim"></div>' + h;
    root.hidden = false; document.body.classList.add('noscroll');
    $('#sx').onclick = closeSheet; $('#scrim').onclick = closeSheet;
    $$('[data-f]', root).forEach(el => el.addEventListener('change', () => {
      const f = el.dataset.f;
      if (f === 'sem') { if (el.value === '') return removeMod(code); return setMod(code, { sem: +el.value }); }
      if (el.type === 'checkbox') return setMod(code, { [f]: el.checked || undefined });
      setMod(code, { [f]: el.value || undefined });
    }));
    $$('[data-grp]', root).forEach(el => el.addEventListener('change', () => { const g = Object.assign({}, (plan.mods[code] || {}).grp); if (el.value) g[el.dataset.grp] = el.value; else delete g[el.dataset.grp]; setMod(code, { grp: g }); }));
    loadDesc().then(D => {
      const d = D[code] || {}, box = $('#desc'); if (!box || route().m !== code) return;
      const F = [['lern', 'Lernergebnisse'], ['inhalt', 'Inhalt'], ['pruef', 'Prüfung'], ['vora', 'Voraussetzungen'], ['lehr', 'Lehr- und Lernmethoden'], ['verantw', 'Verantwortlich'], ['lit', 'Literatur']];
      box.innerHTML = '<h3>Beschreibung</h3>' + (F.filter(([k]) => d[k]).map(([k, t]) => `<details ${k === 'pruef' || k === 'inhalt' ? 'open' : ''}><summary>${t}</summary><p class="small pre">${esc(d[k])}</p></details>`).join('') || '<p class="muted small">Keine Beschreibung in TUMonline.</p>');
    });
  }

  /* ---------- globale Klicks ---------- */
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-open],[data-add],[data-remove],[data-delblock],#mmore,#exp,#reset,#syncNow,#syncLink,#syncOff,#syncBtn,[data-block]');
    if (!t) return;
    if (t.dataset.add) { e.stopPropagation(); const s = suggestSem(t.dataset.add); setMod(t.dataset.add, { sem: s, status: 'planned' }); toast(`${t.dataset.add} → ${semShort(s)}`); return; }
    if (t.dataset.open) { openModule(t.dataset.open); return; }
    if (t.dataset.remove) { if (plan.custom) delete plan.custom[t.dataset.remove]; removeMod(t.dataset.remove); closeSheet(); return; }
    if (t.dataset.delblock) { plan.blocks = plan.blocks.filter(b => b.id !== t.dataset.delblock); save(); return; }
    if (t.dataset.block) { toast('Eigener Termin: unten in der Liste entfernen'); return; }
    switch (t.id) {
      case 'mmore': ui.mlim = (ui.mlim || 120) + 200; moduleList(); break;
      case 'exp': { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(plan, null, 1)], { type: 'application/json' })); a.download = `mmt-plan-${new Date().toISOString().slice(0, 10)}.json`; a.click(); break; }
      case 'reset': if (confirm('Plan wirklich zurücksetzen? (Vorher exportieren!)')) { plan = emptyPlan(); save(); } break;
      case 'syncNow': window.SYNC.syncNow('manuell'); break;
      case 'syncLink': navigator.clipboard.writeText(window.SYNC.link()).then(() => toast('Link kopiert'), () => prompt('Link kopieren:', window.SYNC.link())); break;
      case 'syncOff': if (confirm('Sync auf diesem Gerät trennen? Der Plan bleibt im Browser.')) { window.SYNC.disconnect(); render(); } break;
      case 'syncBtn': go('einstellungen'); break;
    }
  });
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.choice) { plan.choice[t.dataset.choice] = t.value || undefined; save(); }
    if (t.dataset.expect) { setMod(t.dataset.expect, { expect: t.value ? +t.value : undefined }); }
    if (t.id === 'gFill') { ui.fill = +t.value || 2.0; saveUi(); render(); }
    if (t.id === 'gTarget') { ui.target = +t.value; saveUi(); render(); }
    if (t.id === 'imp' && t.files[0]) t.files[0].text().then(s => { try { const p = JSON.parse(s); if (!p.mods) throw 0; plan = Object.assign(emptyPlan(), p); save(); toast('Plan importiert'); } catch (er) { alert('Keine gültige Plan-Datei.'); } });
  });
  document.addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target, d = Object.fromEntries(new FormData(f));
    if (f.id === 'blk') { if (d.from >= d.to) return alert('Ende muss nach dem Beginn liegen.'); plan.blocks = plan.blocks || []; plan.blocks.push({ id: Date.now().toString(36), day: +d.day, from: d.from, to: d.to, label: d.label || 'Eigener Termin', sem: d.sem === 'all' ? 'all' : +d.sem }); save(); }
    if (f.id === 'syncForm') { window.SYNC.configure(d.repo, d.token); render(); }
    if (f.id === 'outForm') {
      const code = d.code.trim().toUpperCase(); if (!code) return;
      const known = CAT.modules[code] && !CAT.modules[code].custom;
      if (!known) { if (!d.n || !d.cr) return alert('Für Module ohne TUMonline-Daten bitte Name und ECTS angeben.'); plan.custom = plan.custom || {}; plan.custom[code] = { n: d.n.trim(), cr: +d.cr, tu: d.tu }; }
      if (!plan.mods[code]) plan.mods[code] = { sem: 0, status: 'planned' };
      save(); toast(`${code} ${known ? 'ist schon im Katalog, ' : ''}auf die Merkliste gesetzt`); openModule(code);
    }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && route().m) closeSheet(); });
  window.addEventListener('hashchange', render);

  /* ---------- Start ---------- */
  (async function boot() {
    try {
      const [cfg, cat] = await Promise.all([fetch('config.json', { cache: 'no-cache' }).then(r => r.json()), fetch('data/catalog.json', { cache: 'no-cache' }).then(r => r.json())]);
      CFG = cfg; CAT = cat; C = Catalog(cat, cfg);
    } catch (e) { $('#view').innerHTML = `<p class="bad">Moduldaten konnten nicht geladen werden (${esc(e.message)}). Die Seite muss über einen Webserver laufen (GitHub Pages oder <code>python -m http.server</code>).</p>`; return; }
    try { HIST = await (await fetch('data/history.json', { cache: 'no-cache' })).json(); } catch (e) { HIST = {}; }
    plan = loadPlan();
    window.SYNC.init({ getPlan: () => plan, setPlan: p => { plan = Object.assign(emptyPlan(), p); localStorage.setItem(PLAN_KEY, JSON.stringify(plan)); render(); }, onStatus: () => { if (CAT) { const sb = $('#syncBtn'); const sc = window.SYNC.status(); sb.textContent = sc.st === 'aus' ? '☁ Sync aus' : sc.st === 'fehler' ? '☁ Fehler' : sc.st === 'läuft' ? '☁ …' : '☁ Sync'; sb.className = 'sync s-' + (sc.st === 'ok' ? 'ok' : sc.st === 'fehler' ? 'err' : 'off'); sb.title = sc.msg || ''; } } });
    window.PLANER = { get plan() { return plan; }, get R() { return R; }, C, CAT };   /* für Tests und die Konsole */
    render();
  })();
})();
