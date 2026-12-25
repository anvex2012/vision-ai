// Created by anvex2012
// Controlla sul disco le cartelle dove un agente è attivo: così emergono anche i file
// cancellati dall'interno di uno script, che dal testo del comando non si vedono.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { isAbs, norm, under } from './paths.js';

const SKIP = /(^|[\\/])(node_modules|\.git|\.next|\.venv|venv|__pycache__|\.cache|DerivedData|\.DS_Store)([\\/]|$)/;
const MAX_KNOWN = 60000; const ACTIVE = 15 * 60e3; const SETTLE = 1500;
const key = norm;

export function watchable(dir, home = os.homedir()) {
  if (!isAbs(dir) || under(home, dir)) return false; // la home, una sua cartella superiore o la radice
  const rel = under(dir, home) ? norm(dir).slice(norm(home).length + 1) : '';
  return !/^(library|appdata|snap|\.[^/]+)(\/|$)/i.test(rel) && norm(dir).split('/').length > 2;
}

export class DiskWatcher {
  constructor(collector, home = os.homedir()) { this.c = collector; this.home = home; this.roots = new Map(); this.log = path.join(home, '.vision-ai/disco.jsonl'); }

  // Nessun altro registra queste scoperte: vanno conservate tra un avvio e l'altro.
  restore() {
    let s; try { s = fs.readFileSync(this.log, 'utf8'); } catch { return; }
    const min = Date.now() - this.c.days * 864e5;
    for (const l of s.split('\n')) { try { const e = JSON.parse(l); if (e.ts > min) this.c.add(e); } catch { /* riga vuota o incompleta */ } }
  }
  save(e) {
    try { fs.mkdirSync(path.dirname(this.log), { recursive: true, mode: 0o700 }); fs.appendFileSync(this.log, `${JSON.stringify(e)}\n`, { mode: 0o600 }); } catch (x) { console.error('Salvataggio non riuscito:', x.message); }
  }

  async sync(extra = []) {
    const now = Date.now(); const want = new Map();
    const add = (d) => { if (!watchable(d, this.home)) return; try { const r = fs.realpathSync.native(d); want.set(key(r), r); } catch { /* cartella non più presente */ } };
    for (const e of this.c.events.values()) if (now - e.ts < ACTIVE) add(e.cwd);
    extra.forEach(add);
    for (const k of [...want.keys()]) for (const o of want.keys()) if (k !== o && k.startsWith(`${o}/`)) want.delete(k);
    for (const [k, r] of this.roots) if (!want.has(k)) { r.w.close(); this.roots.delete(k); }
    for (const [k, dir] of want) if (!this.roots.has(k)) this.open(k, dir);
  }

  open(k, dir) {
    const r = { dir, known: new Set(), pending: new Set(), timer: null, full: false };
    try { r.w = fs.watch(dir, { recursive: true }, (_t, f) => f && this.touch(r, f)); } catch (e) { console.error('Controllo disco non disponibile:', dir, e.message); return; }
    r.w.on('error', () => { r.w.close(); this.roots.delete(k); });
    this.roots.set(k, r); this.index(r, dir);
  }
  async index(r, dir) {
    const stack = [dir];
    while (stack.length && !r.full) {
      const d = stack.pop(); let list; try { list = await fs.promises.readdir(d, { withFileTypes: true }); } catch { continue; }
      for (const e of list) { const p = path.join(d, e.name); if (SKIP.test(path.relative(r.dir, p))) continue; if (e.isDirectory()) stack.push(p); else r.known.add(p); if (r.known.size >= MAX_KNOWN) { r.full = true; break; } }
    }
  }
  touch(r, f) {
    if (SKIP.test(f)) return;
    r.pending.add(path.join(r.dir, f));
    r.timer ??= setTimeout(() => { r.timer = null; const p = [...r.pending]; r.pending.clear(); this.settle(r, p); }, SETTLE);
  }
  settle(r, paths) {
    const gone = [];
    for (const p of paths) {
      let st = null; try { st = fs.lstatSync(p); } catch { /* non esiste più */ }
      if (st) { if (!st.isDirectory() && r.known.size < MAX_KNOWN) r.known.add(p); } else if (r.known.delete(p)) gone.push(p);
    }
    if (gone.length) this.report(r.dir, gone);
  }
  report(dir, gone) {
    const now = Date.now(); const near = [...this.c.events.values()].filter((e) => e.agent !== 'disk' && e.kind !== 'net' && now - (e.end ?? e.ts) < 60e3);
    const left = gone.filter((p) => {
      const hit = near.find((e) => e.status !== 'denied' && e.deletes.some((d) => d.type !== 'other' && isAbs(d.path) && under(p, d.path)));
      if (hit) { hit.confirmed = (hit.confirmed ?? 0) + 1; this.c.emit('event', hit); }
      return !hit;
    });
    if (!left.length) return;
    const suspects = [...new Set(near.filter((e) => e.cwd && under(e.cwd, dir)).map((e) => e.agent))];
    const ev = { id: `disk:${now}:${left[0]}`, ts: now, end: now, agent: 'disk', session: null, cwd: dir, project: path.basename(dir), kind: 'delete', tool: 'controllo disco', title: left.length === 1 ? left[0] : `${left.length} file spariti in ${dir}`, detail: left.slice(0, 500).join('\n'), reads: [], writes: [], scripts: [], deletes: left.slice(0, 100).map((p) => ({ path: p, how: 'sparito dal disco', type: 'delete' })), status: 'ok', output: '', suspects, confirmed: left.length };
    this.c.add(ev); this.save(ev);
  }
  close() { for (const r of this.roots.values()) { clearTimeout(r.timer); r.w.close(); } this.roots.clear(); }
}
