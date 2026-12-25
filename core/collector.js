// Created by anvex2012
// Trova i file di log, li legge per intero una volta e poi segue solo le righe nuove.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import { NEEDLES, PARSERS, cleanOutput, parseWhole } from './parsers.js';
import { base, under } from './paths.js';
import { Tail } from './tail.js';

const CHUNK = 4 * 1024 * 1024;
const MAX_EVENTS = 30000;
const PASSED = ['auto', 'full']; // azioni passate senza chiedere
const CALLS = ['claude', 'copilot']; // il registro usa lo stesso identificativo della richiesta
const NEAR = 15e3;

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
    this.decisions = []; this.pending = []; this.log = new Tail(path.join(home ?? os.homedir(), '.vision-ai/decisioni.jsonl'));
    this.ready = false; this.busy = false; this.scans = 0; this.badLines = 0;
  }

  add(ev) {
    if (this.events.has(ev.id)) return; // le sessioni riprese copiano le righe vecchie
    this.events.set(ev.id, ev);
    const e = this.early.get(ev.id); if (e) { this.early.delete(ev.id); this.update(ev.id, e); }
    if (!CALLS.includes(ev.agent) && !ev.guard) { const i = this.pending.findIndex((d) => this.matches(ev, d)); if (i >= 0) { const [d] = this.pending.splice(i, 1); ev.guard = d.answer; ev.why = d.reasons; } }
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
        let start = 0; let nl; let at = f.offset - f.rest.reduce((n, b) => n + b.length, 0); f.offset += bytesRead; // at: dove comincia la riga nel file
        while ((nl = buf.subarray(0, bytesRead).indexOf(10, start)) >= 0) {
          const part = buf.subarray(start, nl);
          const raw = f.rest.length ? Buffer.concat([...f.rest, part]) : part; f.ctx.at = { file, at, size: raw.length, line: f.ctx.line + 1 }; at += raw.length + 1; this.line(f, raw);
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

  // Testo completo di un'azione. In memoria resta solo l'inizio: il resto si rilegge dal registro dell'IA.
  async full(ev) {
    const r = { detail: ev.detail ?? '', output: ev.output ?? '', whole: true }; let saved = [];
    for (const at of new Set([ev.from, ev.src])) {
      if (!at) continue; const f = this.files.get(at.file); let o; try { const h = await fs.promises.open(at.file, 'r'); try { const b = Buffer.alloc(at.size); await h.read(b, 0, at.size, at.at); o = JSON.parse(b.toString('utf8')); } finally { await h.close(); } } catch { r.whole = false; continue; }
      const agent = f?.agent ?? ev.agent; const take = (id, p) => { if (id !== ev.id) return; if (p.detail) r.detail = p.detail; if (p.output) r.output = p.output; if (p.saved) saved = p.saved; };
      try { parseWhole(agent, o, { ...f?.ctx, line: at.line, at }, { add: (e) => take(e.id, e), update: take, perm() {} }); } catch { r.whole = false; }
    }
    for (const p of saved) { const s = await this.saved(p); if (s !== null) r.output = s; }
    return r;
  }
  // Un risultato molto lungo può stare in un file a parte. Il percorso viene da un registro scritto da un'IA: vale solo nelle sue cartelle.
  async saved(p) {
    if (typeof p !== 'string' || !path.isAbsolute(p)) return null;
    try {
      const real = await fs.promises.realpath(p); const uid = process.getuid?.(); const roots = [this.sources[0].root, ...(uid === undefined ? [] : [`/private/tmp/claude-${uid}`, `/tmp/claude-${uid}`])]; if (!(await Promise.all(roots.map((x) => fs.promises.realpath(x).catch(() => null)))).some((x) => x && under(real, x))) return null;
      const h = await fs.promises.open(real, 'r'); try { const st = await h.stat(); if (!st.isFile()) return null; const b = Buffer.alloc(Math.min(st.size, 4e6)); await h.read(b, 0, b.length, 0); return cleanOutput(b.toString('utf8'), 1e6); } finally { await h.close(); }
    } catch { return null; }
  }

  // Codex e Cursor non riportano l'identificativo: stessa azione, nello stesso momento.
  matches(ev, d) { return ev.agent === d.agent && ev.title === d.title && !ev.guard && ev.kind !== 'message' && ev.ts >= d.ts - NEAR && ev.ts <= d.end + NEAR; }

  // Esito di ogni controllo. Un'azione negata può non comparire nel registro dell'agente.
  async readDecisions() {
    const min = Date.now() - this.days * 864e5; const list = (await this.log.read()).filter((d) => d?.ts > min); if (!list.length) return;
    let titles = null; const find = (d) => { if (!titles) { titles = new Map(); for (const e of this.events.values()) if (!CALLS.includes(e.agent)) { const k = `${e.agent}:${e.title}`; if (!titles.has(k)) titles.set(k, []); titles.get(k).push(e); } } return titles.get(`${d.agent}:${d.title}`)?.find((e) => this.matches(e, d)); };
    for (const d of list) {
      const denied = d.answer !== 'allow' && !PASSED.includes(d.answer); const patch = { guard: d.answer, why: d.reasons ?? [], ...(denied && { status: 'denied' }) };
      if (CALLS.includes(d.agent) && d.call) this.update(`${d.agent}:${d.call}`, patch);
      else if (denied) this.add({ sub: false, output: '', reads: [], writes: [], scripts: [], ...d, id: `guard:${d.id}`, project: d.cwd && base(d.cwd), ...patch });
      else { const e = find(d); if (e) this.update(e.id, patch); else this.pending.push(d); }
    }
    this.pending = this.pending.slice(-2000);
    this.decisions = [...list.filter((d) => !PASSED.includes(d.answer)).reverse(), ...this.decisions].slice(0, 200); if (this.ready) this.emit('event');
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
