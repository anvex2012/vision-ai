// Created by anvex2012
// Trova i file di log, li legge per intero una volta e poi segue solo le righe nuove.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import { NEEDLES, PARSERS } from './parsers.js';
import { base } from './paths.js';

const CHUNK = 4 * 1024 * 1024;
const MAX_EVENTS = 30000;

export function sources(home = os.homedir()) {
  return [
    { agent: 'claude', root: path.join(home, '.claude/projects'), match: /\.jsonl$/ },
    { agent: 'codex', root: path.join(home, '.codex/sessions'), match: /\.jsonl$/ },
    { agent: 'copilot', root: path.join(home, '.copilot/session-state'), match: /[\\/]events\.jsonl$/ },
    { agent: 'cursor', root: path.join(home, '.cursor/projects'), match: /[\\/]agent-transcripts[\\/].+\.jsonl$/ },
  ];
}

export class Collector extends EventEmitter {
  constructor({ home, days = 30 } = {}) {
    super();
    this.sources = sources(home); this.days = days;
    this.files = new Map(); this.events = new Map(); this.perms = new Map(); this.early = new Map();
    this.decisions = []; this.applied = new Set(); this.decisionsSize = -1; this.decisionsFile = path.join(home ?? os.homedir(), '.vision-ai/decisioni.jsonl');
    this.ready = false; this.busy = false; this.scans = 0; this.badLines = 0;
  }

  add(ev) {
    if (this.events.has(ev.id)) return; // le sessioni riprese copiano le righe vecchie
    this.events.set(ev.id, ev);
    const e = this.early.get(ev.id); if (e) { this.early.delete(ev.id); this.update(ev.id, e); }
    if (this.events.size > MAX_EVENTS * 1.1) this.trim();
    if (this.ready) this.emit('event', ev);
  }
  update(id, { addWrites, ...patch }) {
    const ev = this.events.get(id);
    if (!ev) { if (this.early.size < 5000) this.early.set(id, { addWrites, ...patch }); return; }
    if (ev.status === 'denied') delete patch.status;
    Object.assign(ev, patch); if (patch.status === 'denied') ev.end ??= Date.now();
    if (addWrites?.length) ev.writes = [...new Set([...ev.writes, ...addWrites])];
    if (this.ready) this.emit('event', ev);
  }
  perm(agent, session, data) {
    const k = `${agent}:${session}`;
    this.perms.set(k, { ...this.perms.get(k), agent, session, ...data });
  }
  trim() { // tiene sempre le cancellazioni
    const old = [...this.events.values()].sort((a, b) => a.ts - b.ts); let excess = old.length - MAX_EVENTS;
    for (const e of old) { if (excess <= 0) break; if (e.kind !== 'delete') { this.events.delete(e.id); excess--; } }
  }

  async discover() {
    const min = Date.now() - this.days * 864e5; const found = [];
    for (const s of this.sources) {
      let list; try { list = await fs.promises.readdir(s.root, { recursive: true }); } catch { continue; }
      for (const rel of list) {
        const file = path.join(s.root, rel);
        if (!s.match.test(file) || this.files.has(file)) continue;
        try { const st = await fs.promises.stat(file); if (st.isFile() && st.mtimeMs > min) found.push({ s, file, mtime: st.mtimeMs, rel }); } catch { /* sparito nel frattempo */ }
      }
    }
    for (const { s, file, mtime, rel } of found.sort((a, b) => b.mtime - a.mtime)) {
      const ctx = { session: s.agent === 'copilot' ? path.basename(path.dirname(file)) : path.basename(file, '.jsonl'), mtime, line: 0, live: this.ready };
      if (s.agent === 'cursor') ctx.project = rel.split(path.sep)[0].replace(/^(?:[a-z]-+)?(?:Users|home)-[^-]+-/i, '');
      this.files.set(file, { agent: s.agent, offset: 0, rest: [], ctx });
    }
  }

  async read(file, f) {
    let st; try { st = await fs.promises.stat(file); } catch { this.files.delete(file); return; }
    if (st.size < f.offset) { f.offset = 0; f.rest = []; }
    if (st.size === f.offset) return;
    f.ctx.mtime = st.mtimeMs;
    const h = await fs.promises.open(file, 'r');
    try {
      const buf = Buffer.allocUnsafe(Math.min(CHUNK, st.size - f.offset));
      while (f.offset < st.size) {
        const { bytesRead } = await h.read(buf, 0, Math.min(buf.length, st.size - f.offset), f.offset);
        if (!bytesRead) break;
        f.offset += bytesRead;
        let start = 0; let nl;
        while ((nl = buf.subarray(0, bytesRead).indexOf(10, start)) >= 0) {
          const part = buf.subarray(start, nl);
          this.line(f, f.rest.length ? Buffer.concat([...f.rest, part]) : part);
          f.rest = []; start = nl + 1;
        }
        if (start < bytesRead) f.rest.push(Buffer.from(buf.subarray(start, bytesRead)));
      }
    } finally { await h.close(); }
  }

  line(f, raw) {
    f.ctx.line++;
    if (!NEEDLES[f.agent].some((n) => raw.includes(n))) return;
    let o; try { o = JSON.parse(raw.toString('utf8')); } catch { this.badLines++; return; }
    try { PARSERS[f.agent](o, f.ctx, this); } catch (e) { this.badLines++; if (this.badLines < 5) console.error(`Riga non interpretata (${f.agent}):`, e.message); }
  }

  // Risposte date nella finestra di avviso. Un'azione negata può non comparire nel registro dell'agente.
  async readDecisions() {
    let s; try { const st = await fs.promises.stat(this.decisionsFile); if (st.size === this.decisionsSize) return; this.decisionsSize = st.size; s = await fs.promises.readFile(this.decisionsFile, 'utf8'); } catch { return; }
    const min = Date.now() - this.days * 864e5; const list = [];
    for (const l of s.split('\n')) { try { const d = JSON.parse(l); if (d.ts > min) list.push(d); } catch { /* riga vuota o incompleta */ } }
    for (const d of list) {
      if (this.applied.has(d.id)) continue; this.applied.add(d.id); const denied = d.answer !== 'allow'; const patch = { guard: d.answer, ...(denied && { status: 'denied' }) };
      if (['claude', 'copilot'].includes(d.agent) && d.call) this.update(`${d.agent}:${d.call}`, patch);
      else if (denied) this.add({ sub: false, output: '', reads: [], writes: [], scripts: [], ...d, id: `guard:${d.id}`, project: d.cwd && base(d.cwd), ...patch });
    }
    this.decisions = list.reverse().slice(0, 200); if (this.ready) this.emit('event');
  }

  async tick() {
    if (this.busy) return; this.busy = true;
    try {
      if (this.scans++ % 5 === 0) await this.discover();
      for (const [file, f] of [...this.files]) { try { await this.read(file, f); } catch (e) { console.error('Lettura fallita:', file, e.code ?? e.message); } }
      await this.readDecisions();
      if (!this.ready) { this.ready = true; for (const f of this.files.values()) f.ctx.live = true; this.emit('ready'); }
    } finally { this.busy = false; }
  }
  async start() { await this.tick(); this.timer = setInterval(() => this.tick(), 1000); }
}
