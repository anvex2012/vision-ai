// Created by anvex2012
// Registri JSON a righe scritti da Vision AI: lettura delle sole righe nuove e rotazione.
import fs from 'node:fs';
import path from 'node:path';

export function append(file, o) { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.appendFileSync(file, `${JSON.stringify(o)}\n`, { mode: 0o600 }); }
// Solo l'app può ruotare: due rotazioni insieme perderebbero il registro precedente.
export function rotate(file, max = 10e6) { try { if (fs.statSync(file).size <= max) return false; fs.renameSync(file, `${file}.1`); return true; } catch { return false; } }

export class Tail {
  constructor(file) { this.file = file; this.ino = null; this.offset = 0; }
  async read() {
    let st; try { st = await fs.promises.stat(this.file); } catch { st = null; }
    if (st && this.ino === st.ino && this.offset === st.size) return [];
    const out = [];
    if (this.ino === null || (st && st.ino !== this.ino)) { await this.part(`${this.file}.1`, out); this.offset = 0; } // prima volta, o appena ruotato
    if (!st) return out;
    if (st.size < this.offset) this.offset = 0;
    this.ino = st.ino; await this.part(this.file, out); return out;
  }
  async part(file, out) {
    let h; try { h = await fs.promises.open(file, 'r'); } catch { return; }
    try {
      const { size } = await h.stat(); if (size <= this.offset) return; const buf = Buffer.alloc(size - this.offset); const { bytesRead } = await h.read(buf, 0, buf.length, this.offset);
      const end = buf.subarray(0, bytesRead).lastIndexOf(10) + 1; this.offset += end; // una riga a metà si rilegge dopo
      for (const l of buf.toString('utf8', 0, end).split('\n')) { try { if (l) out.push(JSON.parse(l)); } catch { /* riga rovinata */ } }
    } finally { await h.close(); }
  }
}
