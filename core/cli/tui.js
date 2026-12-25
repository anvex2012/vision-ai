// Created by anvex2012
// La schermata interattiva del comando «vision»: tasti, dati dal vivo e disegno.
import { MODES, PERIODS, SOURCES, TYPES, VIEWS, frame, fresh, items, name, picked, protectedBy, recent } from './views.js';
import { paint, safe } from './text.js';

const PAGE = 300; const WINDOW = 800; const EDGE = 200; const PAUSE = 250; const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const isList = (v) => v === 'log'; const between = (n, a, b) => Math.max(a, Math.min(b, n));
// Con il mouse attivo il testo si seleziona tenendo premuto un tasto, diverso da un terminale all'altro.
const COPY = { Apple_Terminal: 'fn', 'iTerm.app': 'alt' }[process.env.TERM_PROGRAM] ?? 'maiusc';

export class Tui {
  // save(scelta) scarica il log e dice dove; reopen() riavvia Vision AI e restituisce un nuovo collegamento.
  constructor({ link, screen, theme, retheme = () => theme, save, reopen }) { Object.assign(this, { screen, theme, retheme, save, reopen }); this.state = { ...fresh(), version: link.version, copy: COPY }; this.stale = true; this.use(link); this.done = new Promise((r) => { this.finish = r; }); }
  use(link) { this.link = link; link.onNews = (n) => this.news(n); link.onClose = () => { if (this.stopped) return; this.state.offline = true; this.draw(); }; }
  start() { const { screen } = this; screen.onKey = (k, c) => this.key(k, c); screen.onWheel = (n) => this.wheel(n); screen.onClick = (x, y) => this.click(x, y); screen.onResize = () => this.draw(); screen.onEnd = () => this.stop(); screen.onBackground = (dark) => { this.theme = this.retheme(dark); this.draw(); }; screen.open(); this.clock = setInterval(() => { this.stale = true; this.refresh(); }, 5000); this.draw(); this.refresh(); }
  stop() { if (this.stopped) return; this.stopped = true; clearInterval(this.clock); clearTimeout(this.later); this.screen.close(); this.link.close(); this.finish(); }
  draw() { if (this.stopped) return; this.shown = frame(this.state, this.screen.cols, this.screen.rows); this.screen.draw(this.shown.map((r) => paint(r, this.screen.cols, this.theme))); }

  // --- dati
  news(kind) { if (kind !== 'log') this.stale = true; if (kind !== 'log' || isList(this.state.view) || this.state.view === 'home') this.refresh(); }
  async refresh() {
    if (this.busy) { this.again = true; return; } this.busy = true;
    do { this.again = false; try { await this.load(); } catch (e) { if (!this.state.offline && !this.stopped) this.state.message = e.message; } this.draw(); await wait(PAUSE); } while (this.again && !this.stopped && !this.state.offline);
    this.busy = false;
  }
  query() { const f = this.state.filter; const until = this.state.until.log; return { limit: until ? WINDOW : PAGE, days: true, ...(f.type && { types: [f.type] }), ...(f.agent && { agent: f.agent }), ...(f.q && { q: f.q }), ...(until && { until, offset: this.from }) }; }
  async load() {
    const s = this.state; const v = s.view; const jobs = [this.link.call('guard').then((g) => { s.data.guard = g; })];
    if (v === 'home') {
      if (this.stale || !s.data.overview) { this.stale = false; jobs.push(this.link.call('overview', { alerts: 60 }).then((o) => { s.data.overview = o; })); }
      if (!s.data.recent || (!s.pick.home && !s.top.home)) jobs.push(this.link.call('log', { limit: 2 * PAGE, types: ['command', 'file', 'net', 'tool'] }).then((r) => { s.data.recent = { entries: recent(r.entries) }; })); // chi scorre resta dov'è
    }
    if (v === 'process') jobs.push(this.link.call('processes').then((p) => { s.data.processes = p; })); if (isList(v)) jobs.push(this.log());
    await Promise.all(jobs);
  }
  // Carica la parte di log da mostrare, una richiesta alla volta. In pausa si contano soltanto le voci nuove.
  log() { this.more = true; return this.getting ??= (async () => { try { while (this.more && !this.stopped && !this.state.offline) { this.more = false; await this.part(); } } finally { this.getting = null; } })(); }
  async part() {
    const s = this.state; const q = this.query(); const key = JSON.stringify(q); const same = q.until && this.loaded === key && this.goal === undefined; const r = await this.link.call('log', same ? { ...q, limit: 1 } : q);
    if (key !== JSON.stringify(this.query())) { this.more = true; return; } this.loaded = key; if (same) s.data.log = { ...s.data.log, newer: r.newer, days: r.days }; else this.place(r);
  }
  // La riga scelta resta allo stesso posto sullo schermo anche se intorno cambia la parte caricata.
  place(r) {
    const s = this.state; const old = items(s, 'log'); const row = picked(s, old, 'log') - (s.top.log ?? 0); s.data.log = r; const l = items(s, 'log'); const goal = this.goal; this.goal = undefined; if (!s.until.log || !r.entries.length) return;
    if (goal !== undefined) { const e = r.entries[between(goal - (r.offset ?? 0), 0, r.entries.length - 1)]; const i = l.indexOf(e); s.pick.log = e.id; s.top.log = i; return; }
    const i = l.findIndex((x) => x.id === s.pick.log); if (i >= 0) s.top.log = Math.max(0, i - row);
  }
  fetch() { this.log().then(() => this.draw(), (e) => { if (!this.state.offline && !this.stopped) { this.state.message = e.message; this.draw(); } }); }
  selected() { const l = items(this.state); return l[picked(this.state, l)]; }

  // --- movimento
  near(l, i, n) { const step = n < 0 ? -1 : 1; i = between(i, 0, l.length - 1); while (l[i]?.head) i += step; return l[i] ? i : l.findIndex((x) => !x.head); }
  move(n) { const s = this.state; if (s.detail) { s.detail.top += n; return; } const l = items(s); if (l.length) s.pick[s.view] = l[this.near(l, picked(s, l) + n, n)].id; }
  // Scorre l'elenco sotto la riga scelta, che resta ferma sullo schermo: ogni passo si vede. In cima al log si torna dal vivo.
  scroll(n, wheel) {
    const s = this.state; const v = s.view; if (s.detail) { s.detail.top += n; return; } const l = items(s); if (!l.length) return; const h = s.room[v] ?? 1; const max = Math.max(0, l.length - h); const top = between(s.top[v] ?? 0, 0, max); const to = between(top + n, 0, max); const at = picked(s, l); let i = at;
    if (to !== top) i = at < 0 ? at : this.near(l, at + to - top, n); else if (!wheel) i = this.near(l, at + n, n); if (to === top && i === at && (n > 0 || !s.until[v])) return;
    if (isList(v)) this.freeze(); s.top[v] = to; if (i >= 0) s.pick[v] = l[i].id; if (!isList(v)) return; const d = s.data.log; const end = (d.offset ?? 0) + d.entries.length;
    if (n < 0 && to === 0 && end >= d.total && (wheel || i === 0)) { this.follow(); return; }
    if ((max - to < EDGE && d.offset > 0) || (to < EDGE && end < d.total)) { const from = between(d.offset + d.entries.indexOf(l[i]) - WINDOW / 2, 0, Math.max(0, d.total - WINDOW)); if (from !== this.from) { this.from = from; this.fetch(); } }
  }
  wheel(n) { if (this.state.input !== null || this.state.help || this.state.saving || this.state.offline) return; this.scroll(n * 2, true); this.later ??= setTimeout(() => { this.later = null; this.draw(); }, 12); }
  freeze() { const s = this.state; const d = s.data.log; if (s.until.log || !d?.entries.length) return; s.until.log = d.entries.at(-1).ts; this.from = d.offset ?? 0; s.pick.log ??= d.entries.at(-1).id; this.refresh(); }
  follow() { const s = this.state; delete s.until.log; delete s.pick.log; this.goal = undefined; this.refresh(); this.fetch(); }
  // Va a una voce qualsiasi, contata dall'inizio del log.
  jump(index) { const s = this.state; if (!s.data.log?.entries.length) return; this.freeze(); this.goal = index; this.from = between(index - WINDOW / 2, 0, Math.max(0, s.data.log.total - WINDOW)); this.fetch(); }
  day(n) {
    const s = this.state; const d = s.data.log; if (!d?.days?.length) return; const l = items(s); const i = (d.offset ?? 0) + d.entries.indexOf(l[picked(s, l)]); const at = d.days.findIndex((x) => i >= x.from && i < x.from + x.count); const to = d.days[at + n];
    if (n > 0 && (!to || to === d.days.at(-1))) this.follow(); else this.jump(to ? to.from + to.count - 1 : 0);
  }
  click(x, y) {
    const s = this.state; if (s.input !== null || s.saving || s.offline) return; if (s.help) { s.help = false; this.draw(); return; } const r = this.shown?.[y - 1]; const at = x - 1 - (r?.pad ?? 0); const hit = r?.hits?.find(([a, b]) => at >= a && at < b)?.[2]; if (!hit) return; if (!this.applying) s.message = null;
    if (hit.view) this.go(hit.view); else if (hit.live) this.follow(); else if (hit.index !== undefined) this.jump(hit.index); else if (this.selected()?.id === hit.id) this.open(); else { if (isList(s.view)) this.freeze(); s.pick[s.view] = hit.id; } this.draw();
  }
  go(view) { const s = this.state; s.view = view; s.detail = null; this.stale = true; this.refresh(); if (isList(view)) this.fetch(); }
  filter(change) { const s = this.state; Object.assign(s.filter, change); delete s.until.log; delete s.pick.log; this.goal = undefined; s.top.log = 0; this.refresh(); }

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
  async revive() { const s = this.state; if (this.reviving || !this.reopen) return; this.reviving = true; s.offline = false; s.message = 'Avvio Vision AI…'; this.draw(); try { this.use(await this.reopen()); s.message = null; this.loaded = null; s.version = this.link.version; } catch (e) { s.offline = true; s.message = e.message; } this.reviving = false; this.refresh(); }

  key(k, c) {
    const s = this.state; if (k === 'quit') { this.stop(); return; } if (k === 'suspend') { this.screen.suspend(() => this.draw()); return; } if (k === 'redraw') { this.screen.shown = []; this.draw(); return; }
    if (s.input !== null) { if (k === 'enter') { const q = s.input.trim(); s.input = null; if (!isList(s.view)) s.view = 'log'; this.filter({ q }); } else if (k === 'esc') s.input = null; else if (k === 'delete') s.input = [...s.input].slice(0, -1).join(''); else if (c) s.input = (s.input + safe(c)).slice(0, 200); this.draw(); return; }
    if (s.offline) { if (k === 'q') this.stop(); else if (k === 'r') this.revive(); return; }
    if (!this.applying) s.message = null;
    if (s.help) { s.help = false; this.draw(); return; }
    if (s.saving) { if (k === 'j') s.json = !s.json; else if (PERIODS[k - 1]) { this.download(PERIODS[k - 1][1]); return; } else s.saving = false; this.draw(); return; }
    const page = Math.max(1, (s.detail?.h ?? s.room[s.view] ?? this.screen.rows - 10) - 2); const go = (n) => (isList(s.view) ? this.scroll(n) : this.move(n)); const at = VIEWS.findIndex(([v]) => v === s.view); const turn = (n) => this.go(VIEWS[(at + n + VIEWS.length) % VIEWS.length][0]); const next = (l, now) => l[(l.indexOf(now) + 1) % l.length];
    if (VIEWS[k - 1]) this.go(VIEWS[k - 1][0]); else if (k === 'tab' || k === 'right') turn(1); else if (k === 'back' || k === 'left') turn(-1);
    else if (k === 'up' || k === 'k') go(-1); else if (k === 'down' || k === 'j') go(1); else if (k === 'pageup') go(-page); else if (k === 'pagedown' || k === ' ') go(page);
    else if (k === 'home' || k === 'g') { if (s.detail || !isList(s.view)) this.move(-1e9); else this.follow(); } else if ((k === '-' || k === '+' || k === '=') && isList(s.view) && !s.detail) this.day(k === '-' ? -1 : 1); else if (k === 'end' || k === 'G') { if (s.detail || !isList(s.view)) this.move(1e9); else this.jump(0); }
    else if (k === 'esc') { if (s.detail) s.detail = null; else if (s.view === 'home') { delete s.pick.home; s.top.home = 0; this.refresh(); } else if (isList(s.view) && !s.until.log && (s.filter.q || s.filter.type || s.filter.agent)) this.filter({ q: '', type: null, agent: null }); else if (isList(s.view)) this.follow(); }
    else if (k === 'q') { if (s.detail) s.detail = null; else { this.stop(); return; } }
    else if (k === '?') s.help = true; else if (k === 's') s.saving = true; else if (k === '/') s.input = ''; else if (k === 'enter' && !s.detail) this.open();
    else if (k === 'f' && s.view === 'log' && !s.detail) this.filter({ type: next(TYPES.map(([t]) => t), s.filter.type) }); else if (k === 'o' && s.view === 'log' && !s.detail) this.filter({ agent: next(SOURCES, s.filter.agent) });
    this.draw();
  }
}
