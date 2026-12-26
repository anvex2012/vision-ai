// Created by anvex2012
// Unico punto di accesso ai dati per l'interfaccia.
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Collector } from './collector.js';
import { DiskWatcher } from './watcher.js';
import { Access } from './access.js';
import { ProcessTracker } from './processes.js';
import { filterEvents, folders, sessions, slim } from './query.js';
import { serve } from './channel.js';
import { commandState, installCommand, openCommand, removeCommand } from './command.js';
import { changeGuard, dataDir, deployRuntime, guardStatus, readConfig } from './guard.js';
import { Connections } from './connections.js';
import { KNOWN, serverKind } from './hosts.js';
import { isTemp } from './policy.js';
import { rotate } from './tail.js';
import { Journal } from './journal.js';
import { TYPES, calendar, entry, exportLog, plain, select } from './log.js';

const str = (v, n = 2000) => (typeof v === 'string' ? v.slice(0, n) : '');

export class Service extends EventEmitter {
  // ask(richiesta, segnale) mostra l'avviso; app dice come riavviare Vision AI.
  constructor({ home, days = 30, nativeDir, ask, app, version = '' }) {
    super(); this.setMaxListeners(100); this.home = home; this.version = version; this.ask = ask; this.core = path.join(nativeDir, process.platform === 'win32' ? 'vision-core.exe' : 'vision-core'); this.deploy = () => deployRuntime(home, nativeDir, app);
    this.collector = new Collector({ home, days }); this.watcher = new DiskWatcher(this.collector, home); this.access = new Access(this.collector, home); this.tracker = new ProcessTracker(this.core);
    this.connections = new Connections(this.collector, home, { servers: () => readConfig(home).servers, onUnknown: (e) => this.emit('unknown', e), onTerminal: (e) => { this.journal.add(e); this.logged(); } }); this.tracker.onNet = (c) => this.connections.seen(c).catch((e) => console.error('Connessione non registrata:', e.message));
    this.journal = new Journal(home, { days }); this.tracker.resume = (pid, start) => this.journal.resume(pid, start); this.tracker.onEnd = (e) => { this.journal.add(e); this.logged(); };
    this.collector.on('event', (e) => { if (e?.agent === 'disk') this.emit('vanished', e); this.changed(); }); this.collector.on('ready', () => this.changed());
  }
  changed() { if (!this.closed) this.timer ??= setTimeout(() => { this.timer = null; this.emit('change'); }, 300); }
  // Novità che riguardano solo la sezione Log: il resto dell'interfaccia non si ricalcola.
  logged() { if (!this.closed) this.logTimer ??= setTimeout(() => { this.logTimer = null; this.emit('log'); }, 300); }

  async start() {
    try { this.server = await serve(this.home, this.ask, this.terminal); } catch (e) { this.runtimeError = `Gli avvisi non funzionano: ${e.message}`; }
    for (const n of await fs.promises.readdir(dataDir(this.home)).catch(() => [])) if (/^scarico-[\w-]+\.tmp/.test(n)) fs.rm(path.join(dataDir(this.home), n), { force: true }, () => {}); // download interrotti
    if (guardStatus(this.home).agents.some((a) => a.on) || commandState(this.home).installed) { try { this.deploy(); } catch (e) { this.runtimeError = e.message; } }
    this.watcher.restore(); await this.connections.restore(); await this.journal.load(); this.tracker.watch((ai) => (ai ? this.changed() : this.logged())); await this.collector.start();
    let turns = 0;
    const poll = async () => {
      if (this.closed) return;
      if (turns++ % 300 === 0) for (const f of ['decisioni.jsonl', 'rete.jsonl']) rotate(path.join(dataDir(this.home), f));
      try { await this.tracker.poll(); this.processError = null; } catch (e) { this.processError = e.message; }
      if (process.platform !== 'darwin' || !this.tracker.native) for (const c of await this.tracker.connections().catch(() => [])) this.tracker.onNet(c);
      await this.watcher.sync(this.tracker.agents.map((p) => p.cwd).filter(Boolean));
      const t = this.tracker; const sig = JSON.stringify([t.agents.map((p) => [p.pid, p.cwd, p.children.map((c) => c.pid)]), t.orphans.map((p) => p.pid), this.processError]);
      if (sig !== this.last) { this.last = sig; this.changed(); }
      this.poller = setTimeout(poll, 2000);
    };
    poll();
  }
  close() { if (this.closed) return; this.closed = true; this.server?.close(); for (const c of this.server?.sessions ?? []) c.destroy(); clearTimeout(this.poller); clearTimeout(this.timer); clearTimeout(this.logTimer); clearInterval(this.collector.timer); this.watcher.close(); this.tracker.close(); for (const e of this.tracker.running()) this.journal.add(e); this.journal.close(); }

  all() { return this.collector.events.values(); }
  // Conosciuto o no dipende dai server scelti adesso, non da quando la connessione è stata vista.
  mark(l) { const { servers } = readConfig(this.home); return l.map((e) => (e.net ? { ...e, server: serverKind(e.net.host ?? e.net.ip, servers) } : e)); }
  filter(q) { return Object.fromEntries(['q', 'agent', 'kind', 'status', 'session', 'dir'].map((k) => [k, str(q?.[k])]).filter(([, v]) => v)); }

  // Un processo ripreso dopo un riavvio è ancora nel registro come voce aperta: conta quella attuale.
  *everything() { const live = this.tracker.running(); const ids = new Set(live.map((e) => e.id)); yield* this.all(); for (const e of this.journal.items.values()) if (!ids.has(e.id)) yield e; yield* live; }
  // Filtri del log, da un oggetto non fidato.
  rule(q) { const time = (v) => (Number.isFinite(v) ? v : undefined); return { agent: str(q.agent) || undefined, q: str(q.q) || undefined, types: Array.isArray(q.types) ? TYPES.filter((t) => q.types.includes(t)) : undefined, from: time(q.from), to: time(q.to) }; }
  exportLog(file, q, version) { const { from = 0, ...rule } = this.rule(q); return exportLog(file, { ...rule, from, format: q.format === 'json' ? 'json' : 'text', collector: this.collector, journal: this.journal, running: this.tracker.running(), servers: readConfig(this.home).servers, version }); }

  // Sessione del comando «vision». Può leggere; per ridurre la protezione risponde comunque la finestra dell'app,
  // perché anche un'IA può usare il terminale.
  terminal = (push) => {
    const change = () => push({ news: 'change' }); const log = () => push({ news: 'log' }); this.on('change', change); this.on('log', log);
    return { version: this.version, close: () => { this.off('change', change); this.off('log', log); }, call: async (name, args) => {
      const q = args && typeof args === 'object' ? args : {}; if (['overview', 'log', 'logFull', 'processes', 'guard'].includes(name)) return this.api[name](q);
      if (name === 'protect') return this.api.setGuard({ mode: q.mode, agents: q.agents }, 'Richiesta arrivata dal comando vision nel terminale.');
      if (name === 'export') { const file = path.join(dataDir(this.home), `scarico-${randomUUID()}.tmp`); const r = await this.exportLog(file, q, this.version); setTimeout(() => fs.rm(file, { force: true }, () => {}), 6e5).unref(); return { file, ...r }; }
      throw new Error('Richiesta non disponibile dal terminale.');
    } };
  };

  // Ogni metodo riceve un oggetto non fidato e ne controlla i campi.
  api = {
    overview: (q = {}) => {
      const c = this.collector; const day = new Date().setHours(0, 0, 0, 0); const all = [...this.all()].filter((e) => e.ts >= day && e.kind !== 'message'); const today = all.filter((e) => e.kind !== 'net'); const t = this.tracker; const hour = new Date().setMinutes(0, 0, 0); const hours = Array(24).fill(0); for (const e of this.all()) { const i = 23 + Math.floor((e.ts - hour) / 36e5); if (i >= 0 && i < 24 && e.kind !== 'message' && e.kind !== 'net') hours[i]++; }
      const unknown = new Map(); for (const e of this.mark(all.filter((x) => x.kind === 'net'))) if (e.server === 'unknown') unknown.set(`${e.agent}|${e.title}`, e); // una voce per server
      return {
        hours, ready: c.ready, days: c.days, total: c.events.size, watching: [...this.watcher.roots.values()].map((r) => ({ dir: r.dir, partial: r.full })), processError: this.processError ?? null, live: !!t.native,
        processes: t.agents.map((a) => ({ pid: a.pid, agent: a.agent, cwd: a.cwd, children: a.children.length })), orphans: t.orphans.length, guard: guardStatus(this.home), sessions: sessions(this.all()).slice(0, 80),
        running: filterEvents(this.all(), { status: 'running' }).filter((e) => Date.now() - e.ts < 36e5).slice(0, 6).map(slim), alerts: filterEvents([...today.filter((e) => e.status === 'denied' || (e.kind === 'delete' && !(e.deletes.length && e.deletes.every((d) => isTemp(d.path, this.home))))), ...unknown.values()], {}).slice(0, Math.min(60, Math.max(8, Number(q.alerts) || 0))).map(slim),
        today: { actions: today.length, commands: today.filter((e) => e.kind === 'command').length, deletes: today.filter((e) => e.kind === 'delete' && e.status !== 'denied').length, denied: today.filter((e) => e.status === 'denied').length, unknown: unknown.size },
      };
    },
    events: (q) => { const r = filterEvents(this.all(), this.filter(q)); const n = Math.min(Math.max(Number(q.limit) || 150, 1), 1000); return { total: r.length, events: this.mark(r.slice(0, n)).map(slim) }; },
    event: (q) => { const e = this.collector.events.get(str(q.id)); if (!e) return null; const { from, src, ...rest } = this.mark([e])[0]; return rest; },
    // Voci in ordine di tempo: le ultime, oppure da offset in poi. until ferma la vista mentre si legge: le più nuove si contano soltanto.
    log: (q) => {
      const all = select(this.everything(), this.rule(q)); const until = Number.isFinite(q.until) ? q.until : Infinity; let end = all.length; while (end && all[end - 1].ts > until) end--;
      const n = Math.min(Math.max(Number(q.limit) || 300, 1), 5000); const opt = { servers: readConfig(this.home).servers, live: new Set(this.tracker.running().map((e) => e.id)) }; let first = Infinity; for (const e of this.everything()) if (e.ts < first) first = e.ts;
      const from = Math.max(0, Math.min(end - n, Number.isFinite(q.offset) ? Math.trunc(q.offset) : Infinity));
      return { entries: all.slice(from, Math.min(end, from + n)).map((e) => entry(e, opt)), offset: from, ...(q.days === true && { days: calendar(all) }), total: end, newer: all.length - end, first: Number.isFinite(first) ? first : null, ready: this.collector.ready, live: !!this.tracker.native, full: this.journal.full, error: this.journal.error ?? null };
    },
    logFull: async (q) => { const id = str(q.id); const e = this.collector.events.get(id); if (e) { const r = await this.collector.full(e); return { ...r, output: plain(r.output), detail: plain(r.detail) }; } const p = this.journal.items.get(id) ?? this.tracker.running().find((x) => x.id === id); return p ? { detail: plain(p.cmd ?? p.detail), output: '', whole: true } : null; },
    folders: (q) => folders(filterEvents(this.all(), this.filter(q))),
    processes: () => { const t = this.tracker; return { agents: t.agents, orphans: t.orphans, ended: t.ended.slice(0, 120), error: this.processError ?? null }; },
    process: (q) => this.tracker.details(Number(q.pid)),
    kill: async (q) => { const r = await this.tracker.stop(Number(q.pid), str(q.start)); await this.tracker.poll().catch(() => {}); this.changed(); return r; },
    guard: () => ({ ...guardStatus(this.home), known: KNOWN, runtimeError: this.runtimeError ?? null, decisions: this.collector.decisions.slice(0, 60).map(({ id, ts, agent, title, tool, reasons, answer }) => ({ id, ts, agent, title, tool, reasons, answer })) }),
    setGuard: async (q, note) => {
      if (this.changing) return { changed: false, message: 'C’è già una modifica in attesa della tua risposta.' };
      this.changing = true;
      try { return await changeGuard({ mode: str(q.mode), servers: q.servers, agents: q.agents && typeof q.agents === 'object' ? q.agents : {} }, this.home, { ask: (r) => this.ask({ agent: 'Vision AI', items: [], ...r, reasons: [...(typeof note === 'string' ? [note] : []), ...r.reasons] }), deploy: this.deploy }); } catch (e) { return { changed: false, message: e.message }; } finally { this.changing = false; this.changed(); }
    },
    command: () => commandState(this.home),
    openCommand: () => openCommand(this.home, { deploy: this.deploy }),
    setCommand: async (q) => { const r = q.on === true ? await installCommand(this.home, { deploy: this.deploy }) : removeCommand(this.home); this.changed(); return r; },
    testAlert: async () => ({ answer: await this.ask({ agent: 'Vision AI', title: 'Prova: Claude Code vuole cancellare un elemento', action: 'rm -rf ~/Documents/esempio', items: ['~/Documents/esempio (rm ricorsivo)'], folder: '~/Documents', reasons: ['È solo una prova: non succede nulla.'] }) }),
    access: (q) => this.access.report(str(q.cwd) || null),
    check: (q) => (str(q.path) ? this.access.check(str(q.path), str(q.cwd) || null) : null),
  };
  call(name, args) { if (!Object.hasOwn(this.api, name)) throw new Error('richiesta sconosciuta'); return this.api[name](args && typeof args === 'object' ? args : {}); }
}
