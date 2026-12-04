/* MMT-Modulplaner: Gerätesync über eine Datei plan.json in einem privaten GitHub-Repo.
   Token (fine-grained, nur dieses Repo, Contents: Read and write) liegt nur im Browser (localStorage "mmt-sync"). */
(function (root) {
  'use strict';
  const KEY = 'mmt-sync', FILE = 'plan.json', API = 'https://api.github.com/repos/';
  let cfg = null, sha = null, timer = null, busy = false, status = { st: 'aus', msg: '' }, hooks = {};
  try { cfg = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { cfg = null; }

  const b64enc = s => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
  const b64dec = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));
  const set = (st, msg) => { status = { st, msg: msg || '', at: new Date().toISOString() }; hooks.onStatus && hooks.onStatus(status); };

  async function req(method, body) {
    const r = await fetch(API + cfg.repo + '/contents/' + FILE + (method === 'GET' ? '?t=' + Date.now() : ''), {
      method, headers: { Authorization: 'Bearer ' + cfg.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    if (r.status === 404 && method === 'GET') return null;
    if (!r.ok) { const t = await r.text(); const e = new Error('GitHub ' + r.status + ': ' + t.slice(0, 120)); e.status = r.status; throw e; }
    return r.json();
  }
  async function pull() {
    const j = await req('GET');
    if (!j) { sha = null; return null; }
    sha = j.sha;
    return JSON.parse(b64dec(j.content));
  }
  async function push(plan) {
    const j = await req('PUT', { message: 'Plan ' + new Date().toISOString().slice(0, 16), content: b64enc(JSON.stringify(plan, null, 1)), sha: sha || undefined });
    sha = j.content.sha;
  }

  /* Abgleich: der Stand mit dem neueren updatedAt gewinnt */
  async function syncNow(reason) {
    if (!cfg || busy) return;
    busy = true; set('läuft', reason);
    try {
      const local = hooks.getPlan(), remote = await pull();
      if (remote && (remote.updatedAt || '') > (local.updatedAt || '')) { hooks.setPlan(remote); set('ok', 'Neuerer Stand geladen'); }
      else if (!remote || (local.updatedAt || '') > (remote.updatedAt || '')) {
        try { await push(local); } catch (e) {
          if (e.status === 409 || e.status === 422) { const r2 = await pull(); if (r2 && (r2.updatedAt || '') > (local.updatedAt || '')) hooks.setPlan(r2); else await push(local); }
          else throw e;
        }
        set('ok', 'Gespeichert');
      } else set('ok', 'Aktuell');
    } catch (e) { set('fehler', e.message); }
    busy = false;
  }

  const SYNC = {
    init(h) {
      hooks = h;
      /* Verbindungslink: #/connect/<owner%2Frepo>/<token> */
      const m = location.hash.match(/^#\/connect\/([^/]+)\/([^/?#]+)/);
      if (m) { SYNC.configure(decodeURIComponent(m[1]), decodeURIComponent(m[2]), true); history.replaceState(null, '', location.pathname + '#/einstellungen'); }
      if (!cfg) return set('aus');
      syncNow('Start');
      setInterval(() => syncNow('Intervall'), 60000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow('Tab aktiv'); });
    },
    configure(repo, token, silent) {
      cfg = { repo: repo.trim(), token: token.trim() };
      localStorage.setItem(KEY, JSON.stringify(cfg)); sha = null;
      if (!silent) syncNow('Verbunden');
    },
    disconnect() { cfg = null; sha = null; localStorage.removeItem(KEY); set('aus'); },
    changed() { if (!cfg) return; clearTimeout(timer); timer = setTimeout(() => syncNow('Änderung'), 1500); },
    syncNow, status: () => status, config: () => cfg && { repo: cfg.repo },
    link: () => cfg && location.origin + location.pathname + '#/connect/' + encodeURIComponent(cfg.repo) + '/' + encodeURIComponent(cfg.token)
  };
  root.SYNC = SYNC;
})(window);
