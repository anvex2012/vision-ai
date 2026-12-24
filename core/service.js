// Created by anvex2012
// Unico punto di accesso ai dati per l'interfaccia.
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { Collector } from './collector.js';
import { DiskWatcher } from './watcher.js';
import { Access } from './access.js';
import { ProcessTracker } from './processes.js';
import { filterEvents, folders, sessions, slim } from './query.js';
import { serve } from './channel.js';
import { changeGuard, deployRuntime, guardStatus } from './guard.js';

const str = (v, n = 2000) => (typeof v === 'string' ? v.slice(0, n) : '');

export class Service extends EventEmitter {
  // ask(richiesta, segnale) mostra l'avviso; app dice come riavviare Vision AI.
  constructor({ home, days = 30, nativeDir, ask, app }) {
    super(); this.home = home; this.ask = ask; this.core = path.join(nativeDir, process.platform === 'win32' ? 'vision-core.exe' : 'vision-core'); this.deploy = () => deployRuntime(home, nativeDir, app);
    this.collector = new Collector({ home, days }); this.watcher = new DiskWatcher(this.collector, home); this.access = new Access(this.collector, home); this.tracker = new ProcessTracker(this.core);
    this.collector.on('event', (e) => { if (e?.agent === 'disk') this.emit('vanished', e); this.changed(); }); this.collector.on('ready', () => this.changed());
  }
  changed() { if (!this.closed) this.timer ??= setTimeout(() => { this.timer = null; this.emit('change'); }, 300); }

  async start() {
    try { this.server = await serve(this.home, this.ask); } catch (e) { this.runtimeError = `Gli avvisi non funzionano: ${e.message}`; }
    if (guardStatus(this.home).agents.some((a) => a.on)) { try { this.deploy(); } catch (e) { this.runtimeError = e.message; } }
    this.watcher.restore(); this.tracker.watch(() => this.changed()); await this.collector.start();
    const poll = async () => {
      if (this.closed) return;
      try { await this.tracker.poll(); this.processError = null; } catch (e) { this.processError = e.message; }
      await this.watcher.sync(this.tracker.agents.map((p) => p.cwd).filter(Boolean));
      const t = this.tracker; const sig = JSON.stringify([t.agents.map((p) => [p.pid, p.cwd, p.children.map((c) => c.pid)]), t.orphans.map((p) => p.pid), this.processError]);
      if (sig !== this.last) { this.last = sig; this.changed(); }
      this.poller = setTimeout(poll, 2000);
    };
    poll();
  }
  close() { this.closed = true; this.server?.close(); clearTimeout(this.poller); clearTimeout(this.timer); clearInterval(this.collector.timer); this.watcher.close(); this.tracker.close(); }

  all() { return this.collector.events.values(); }
  filter(q) { return Object.fromEntries(['q', 'agent', 'kind', 'status', 'session', 'dir'].map((k) => [k, str(q?.[k])]).filter(([, v]) => v)); }

  // Ogni metodo riceve un oggetto non fidato e ne controlla i campi.
  api = {
    overview: () => {
      const c = this.collector; const day = new Date().setHours(0, 0, 0, 0); const today = [...this.all()].filter((e) => e.ts >= day && e.kind !== 'message'); const t = this.tracker;
      return {
        ready: c.ready, days: c.days, total: c.events.size, watching: [...this.watcher.roots.values()].map((r) => ({ dir: r.dir, partial: r.full })), processError: this.processError ?? null, live: !!t.native,
        processes: t.agents.map((a) => ({ pid: a.pid, agent: a.agent, cwd: a.cwd, children: a.children.length })), orphans: t.orphans.length, guard: guardStatus(this.home), sessions: sessions(this.all()).slice(0, 80),
        running: filterEvents(this.all(), { status: 'running' }).filter((e) => Date.now() - e.ts < 36e5).slice(0, 6).map(slim), alerts: filterEvents(today, {}).filter((e) => e.kind === 'delete' || e.status === 'denied').slice(0, 6).map(slim),
        today: { actions: today.length, commands: today.filter((e) => e.kind === 'command').length, deletes: today.filter((e) => e.kind === 'delete' && e.status !== 'denied').length, denied: today.filter((e) => e.status === 'denied').length },
      };
    },
    events: (q) => { const r = filterEvents(this.all(), this.filter(q)); const n = Math.min(Math.max(Number(q.limit) || 150, 1), 1000); return { total: r.length, events: r.slice(0, n).map(slim) }; },
    event: (q) => this.collector.events.get(str(q.id)) ?? null,
    folders: (q) => folders(filterEvents(this.all(), this.filter(q))),
    processes: () => { const t = this.tracker; return { agents: t.agents, orphans: t.orphans, ended: t.ended.slice(0, 120), error: this.processError ?? null }; },
    process: (q) => this.tracker.details(Number(q.pid)),
    kill: async (q) => { const r = await this.tracker.stop(Number(q.pid), str(q.start)); await this.tracker.poll().catch(() => {}); this.changed(); return r; },
    guard: () => ({ ...guardStatus(this.home), runtimeError: this.runtimeError ?? null, decisions: this.collector.decisions.slice(0, 60).map(({ id, ts, agent, title, tool, reasons, answer }) => ({ id, ts, agent, title, tool, reasons, answer })) }),
    setGuard: async (q) => {
      if (this.changing) return { changed: false, message: 'C’è già una modifica in attesa della tua risposta.' };
      this.changing = true;
      try { return await changeGuard({ level: str(q.level), agents: q.agents && typeof q.agents === 'object' ? q.agents : {} }, this.home, { ask: (r) => this.ask({ agent: 'Vision AI', items: [], ...r }), deploy: this.deploy }); } catch (e) { return { changed: false, message: e.message }; } finally { this.changing = false; this.changed(); }
    },
    testAlert: async () => ({ answer: await this.ask({ agent: 'Vision AI', title: 'Prova: Claude Code vuole cancellare un elemento', action: 'rm -rf ~/Documents/esempio', items: ['~/Documents/esempio (rm ricorsivo)'], folder: '~/Documents', reasons: ['È solo una prova: non succede nulla.'] }) }),
    access: (q) => this.access.report(str(q.cwd) || null),
    check: (q) => (str(q.path) ? this.access.check(str(q.path), str(q.cwd) || null) : null),
  };
  call(name, args) { if (!Object.hasOwn(this.api, name)) throw new Error('richiesta sconosciuta'); return this.api[name](args && typeof args === 'object' ? args : {}); }
}
