// Created by anvex2012
// La schermata interattiva del comando «vision»: tasti, dati dal vivo e disegno.
import { MODES, PERIODS, SOURCES, TYPES, VIEWS, frame, fresh, items, name, picked, protectedBy } from './views.js';
import { paint, safe } from './text.js';

const PAGE = 300; const LIMIT = 5000; const PAUSE = 250; const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const isList = (v) => v === 'log';

export class Tui {
  // save(scelta) scarica il log e dice dove; reopen() riavvia Vision AI e restituisce un nuovo collegamento.
  constructor({ link, screen, theme, retheme = () => theme, save, reopen }) { Object.assign(this, { screen, theme, retheme, save, reopen }); this.state = { ...fresh(), version: link.version }; this.use(link); this.done = new Promise((r) => { this.finish = r; }); }
  use(link) { this.link = link; link.onNews = (n) => this.news(n); link.onClose = () => { if (this.stopped) return; this.state.offline = true; this.draw(); }; }
  start() { const { screen } = this; screen.onKey = (k, c) => this.key(k, c); screen.onResize = () => this.draw(); screen.onEnd = () => this.stop(); screen.onBackground = (dark) => { this.theme = this.retheme(dark); this.draw(); }; screen.open(); this.clock = setInterval(() => this.refresh(), 5000); this.draw(); this.refresh(); }
  stop() { if (this.stopped) return; this.stopped = true; clearInterval(this.clock); this.screen.close(); this.link.close(); this.finish(); }
  draw() { if (!this.stopped) this.screen.draw(frame(this.state, this.screen.cols, this.screen.rows).map((r) => paint(r, this.screen.cols, this.theme))); }

  // --- dati
  news(kind) { if (kind !== 'log' || isList(this.state.view)) this.refresh(); }
  async refresh() {
    if (this.busy) { this.again = true; return; } this.busy = true;
    do { this.again = false; try { await this.load(); } catch (e) { if (!this.state.offline && !this.stopped) this.state.message = e.message; } this.draw(); await wait(PAUSE); } while (this.again && !this.stopped && !this.state.offline);
    this.busy = false;
  }
  query(v) { const f = this.state.filter; return { limit: this.state.limit[v] ?? PAGE, ...(f.type && { types: [f.type] }), ...(f.agent && { agent: f.agent }), ...(f.q && { q: f.q }), ...(this.state.until[v] && { until: this.state.until[v] }) }; }
  async load() {
    const s = this.state; const v = s.view; const jobs = [this.link.call('guard').then((g) => { s.data.guard = g; })];
    if (v === 'home') jobs.push(this.link.call('overview').then((o) => { s.data.overview = o; })); if (v === 'process') jobs.push(this.link.call('processes').then((p) => { s.data.processes = p; }));
    if (isList(v)) { // in pausa si contano soltanto le voci nuove: ciò che si legge non si sposta
      const q = this.query(v); const key = JSON.stringify(q); const same = q.until && this.loaded?.[v] === key;
      jobs.push(this.link.call('log', same ? { ...q, limit: 1 } : q).then((r) => { if (key !== JSON.stringify(this.query(v))) { this.again = true; return; } (this.loaded ??= {})[v] = key; s.data[v] = same ? { ...s.data[v], newer: r.newer } : r; }));
    }
    await Promise.all(jobs);
  }
  selected() { const l = items(this.state); return l[picked(this.state, l)]; }

  // --- movimento
  move(n) {
    const s = this.state; if (s.detail) { s.detail.top += n; return; } const l = items(s); if (!l.length) return; const at = picked(s, l); const step = n < 0 ? -1 : 1; let i = Math.max(0, Math.min(l.length - 1, at + n)); while (l[i]?.head) i += step; if (!l[i]) i = l.findIndex((x) => !x.head);
    if (isList(s.view)) { if (n > 0 && i === l.length - 1) { this.follow(); return; } if (!s.until[s.view]) s.until[s.view] = l.at(-1).ts; if (i < 40 && s.data[s.view].entries.length < s.data[s.view].total) { const old = s.limit[s.view] ?? PAGE; s.limit[s.view] = Math.min(LIMIT, old * 2); } this.refresh(); }
    s.pick[s.view] = l[i].id;
  }
  follow() { const s = this.state; delete s.until[s.view]; delete s.pick[s.view]; delete s.limit[s.view]; this.refresh(); }
  go(view) { const s = this.state; s.view = view; s.detail = null; this.refresh(); }
  filter(change) { const s = this.state; Object.assign(s.filter, change); delete s.until.log; delete s.pick.log; delete s.limit.log; s.top.log = 0; this.refresh(); }

  // --- azioni
  async open() {
    const x = this.selected(); if (!x) return; if (this.state.view === 'guard') { await this.apply(x); return; }
    const entry = this.state.view === 'process' ? { ...x, type: 'process', kind: 'process', text: x.cmd, ts: x.ts ?? (Date.parse(x.start) || Date.now()), status: x.done ? 'ok' : 'running' } : x; const d = this.state.detail = { entry, full: this.state.view === 'process' ? null : undefined, top: 0 }; this.draw(); if (d.full === null) return;
    try { d.full = await this.link.call('logFull', { id: x.id }); } catch { d.full = null; } this.draw();
  }
  async apply(x) {
    const s = this.state; const g = s.data.guard; if (x.answered || this.applying) return; if (x.mode === g.mode) { s.message = 'È già la modalità scelta.'; return; } if (x.agent && !x.present && !x.on) { s.message = `${name(x.agent)} non è installato su questo computer.`; return; }
    this.applying = true; s.message = 'Se compare la finestra di conferma, rispondi lì.'; this.draw();
    try { const r = await this.link.call('protect', x.mode ? { mode: x.mode } : { agents: { [x.agent]: !x.on } }); s.message = r.message ?? (x.mode ? `Modalità: ${MODES[x.mode][0]}.${protectedBy(g).length ? '' : ' La protezione però è spenta: scegli un’IA qui sotto e premi invio.'}` : `${name(x.agent)}: protezione ${x.on ? 'spenta' : 'attiva'}.`); } catch (e) { s.message = e.message; }
    this.applying = false; this.refresh();
  }
  async download(days) { const s = this.state; s.saving = false; s.message = 'Salvo il log…'; this.draw(); try { s.message = await this.save({ days, json: s.json }); } catch (e) { s.message = e.message; } this.draw(); }
  async revive() { const s = this.state; if (this.reviving || !this.reopen) return; this.reviving = true; s.offline = false; s.message = 'Avvio Vision AI…'; this.draw(); try { this.use(await this.reopen()); s.message = null; this.loaded = {}; s.version = this.link.version; } catch (e) { s.offline = true; s.message = e.message; } this.reviving = false; this.refresh(); }

  key(k, c) {
    const s = this.state; if (k === 'quit') { this.stop(); return; } if (k === 'suspend') { this.screen.suspend(() => this.draw()); return; } if (k === 'redraw') { this.screen.shown = []; this.draw(); return; }
    if (s.input !== null) { if (k === 'enter') { const q = s.input.trim(); s.input = null; if (!isList(s.view)) s.view = 'log'; this.filter({ q }); } else if (k === 'esc') s.input = null; else if (k === 'delete') s.input = [...s.input].slice(0, -1).join(''); else if (c) s.input = (s.input + safe(c)).slice(0, 200); this.draw(); return; }
    if (s.offline) { if (k === 'q') this.stop(); else if (k === 'r') this.revive(); return; }
    if (!this.applying) s.message = null;
    if (s.help) { s.help = false; this.draw(); return; }
    if (s.saving) { if (k === 'j') s.json = !s.json; else if (PERIODS[k - 1]) { this.download(PERIODS[k - 1][1]); return; } else s.saving = false; this.draw(); return; }
    const page = Math.max(1, this.screen.rows - 10); const at = VIEWS.findIndex(([v]) => v === s.view); const turn = (n) => this.go(VIEWS[(at + n + VIEWS.length) % VIEWS.length][0]); const next = (l, now) => l[(l.indexOf(now) + 1) % l.length];
    if (VIEWS[k - 1]) this.go(VIEWS[k - 1][0]); else if (k === 'tab' || k === 'right') turn(1); else if (k === 'back' || k === 'left') turn(-1);
    else if (k === 'up' || k === 'k') this.move(-1); else if (k === 'down' || k === 'j') this.move(1); else if (k === 'pageup') this.move(-page); else if (k === 'pagedown' || k === ' ') this.move(page);
    else if (k === 'home' || k === 'g') this.move(-1e9); else if (k === 'end' || k === 'G') { if (s.detail || !isList(s.view)) this.move(1e9); else this.follow(); }
    else if (k === 'esc') { if (s.detail) s.detail = null; else if (isList(s.view) && (s.filter.q || s.filter.type || s.filter.agent)) this.filter({ q: '', type: null, agent: null }); else if (isList(s.view)) this.follow(); }
    else if (k === 'q') { if (s.detail) s.detail = null; else { this.stop(); return; } }
    else if (k === '?') s.help = true; else if (k === 's') s.saving = true; else if (k === '/') s.input = ''; else if (k === 'enter' && !s.detail) this.open();
    else if (k === 'f' && s.view === 'log' && !s.detail) this.filter({ type: next(TYPES.map(([t]) => t), s.filter.type) }); else if (k === 'o' && s.view === 'log' && !s.detail) this.filter({ agent: next(SOURCES, s.filter.agent) });
    this.draw();
  }
}
