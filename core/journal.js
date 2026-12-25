// Created by anvex2012
// Registro dei processi e delle connessioni del terminale: un file al giorno in ~/.vision-ai/log.
// Le azioni delle IA non si copiano qui: sono già nei loro registri.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NAME = /^\d{4}-\d\d-\d\d\.jsonl$/;
export const dayOf = (t) => { const d = new Date(t); const two = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

export class Journal {
  // keep: voci in memoria; maxBytes: spazio totale; dayBytes: limite di un giorno, contro i programmi impazziti.
  constructor(home = os.homedir(), { days = 30, keep = 40000, maxBytes = 300e6, dayBytes = 60e6 } = {}) {
    this.dir = path.join(home, '.vision-ai/log'); this.limits = { days, keep, maxBytes, dayBytes }; this.items = new Map(); this.queue = []; this.today = null; this.size = 0; this.full = false;
  }
  names() { try { return fs.readdirSync(this.dir).filter((n) => NAME.test(n)).sort(); } catch { return []; } }
  file(day) { return path.join(this.dir, `${day}.jsonl`); }

  async load() {
    this.roll(); const lists = []; let n = 0;
    for (const name of this.names().reverse()) { const l = await this.day(name.slice(0, 10)); lists.unshift(l); n += l.length; if (n >= this.limits.keep) break; }
    for (const l of lists) for (const e of l) { this.items.delete(e.id); this.items.set(e.id, e); }
    this.trim(); this.left = new Map([...this.items.values()].filter((e) => e.kind === 'process' && !e.end && e.start).map((e) => [`${e.pid}@${e.start}`, e]));
  }
  // Voci scritte in un giorno. Se una compare più volte vale l'ultima.
  async day(day) {
    let s; try { s = await fs.promises.readFile(this.file(day), 'utf8'); } catch { return []; }
    const m = new Map(); for (const l of s.split('\n')) { if (!l) continue; try { const e = JSON.parse(l); if (e?.id && Number.isFinite(e.ts)) m.set(e.id, e); } catch { /* riga rovinata */ } }
    return [...m.values()];
  }
  // Processo rimasto aperto quando Vision AI è stata chiusa: continua la stessa voce.
  resume(pid, start) { const k = `${pid}@${start}`; const e = this.left?.get(k); if (e) this.left.delete(k); return e; }
  recent() { return [...this.items.values()]; }

  add(e) {
    if (dayOf(Date.now()) !== this.today) this.roll();
    if (this.full) return;
    this.items.delete(e.id); this.items.set(e.id, e); this.queue.push(e); if (this.items.size > this.limits.keep * 1.1) this.trim();
    this.timer ??= setTimeout(() => this.flush(), 500);
  }
  trim() { let n = this.items.size - this.limits.keep; for (const k of this.items.keys()) { if (n-- <= 0) break; this.items.delete(k); } }
  flush() {
    clearTimeout(this.timer); this.timer = null; if (!this.queue.length) return;
    const s = this.queue.map((e) => `${JSON.stringify(e)}\n`).join(''); this.queue = [];
    try { fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 }); fs.appendFileSync(this.file(this.today), s, { mode: 0o600 }); this.size += Buffer.byteLength(s); this.error = null; } catch (e) { this.error = e.message; console.error('Registro non salvato:', e.message); }
    this.full = this.size > this.limits.dayBytes;
  }
  // Inizio di un nuovo giorno: elimina i giorni scaduti e, se serve spazio, i più vecchi.
  roll() {
    this.flush(); this.today = dayOf(Date.now()); const min = dayOf(Date.now() - this.limits.days * 864e5); const size = (n) => { try { return fs.statSync(path.join(this.dir, n)).size; } catch { return 0; } };
    let l = this.names().map((n) => ({ n, size: size(n) })); let total = l.reduce((a, x) => a + x.size, 0);
    for (const x of l) if (x.n.slice(0, 10) < min || (total > this.limits.maxBytes && x.n.slice(0, 10) !== this.today)) { try { fs.rmSync(path.join(this.dir, x.n)); total -= x.size; } catch { /* si riprova domani */ } }
    this.size = size(`${this.today}.jsonl`); this.full = this.size > this.limits.dayBytes;
  }
  close() { this.flush(); }
}
