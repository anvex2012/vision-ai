// Created by anvex2012
// Lo schermo del terminale: lo occupa, ridisegna solo le righe cambiate e alla fine lo restituisce com'era.
const KEYS = { '\u001b[A': 'up', '\u001bOA': 'up', '\u001b[B': 'down', '\u001bOB': 'down', '\u001b[C': 'right', '\u001bOC': 'right', '\u001b[D': 'left', '\u001bOD': 'left', '\u001b[5~': 'pageup', '\u001b[6~': 'pagedown', '\u001b[H': 'home', '\u001bOH': 'home', '\u001b[1~': 'home', '\u001b[F': 'end', '\u001bOF': 'end', '\u001b[4~': 'end', '\u001b[Z': 'back', '\t': 'tab', '\r': 'enter', '\n': 'enter', '\u007f': 'delete', '\b': 'delete', '\u001b': 'esc', '\u0003': 'quit', '\u0004': 'quit', '\u001a': 'suspend', '\u000c': 'redraw' };
// Il mouse arriva come ESC[<tasto;x;yM; i terminali più vecchi usano ESC[M e tre caratteri.
const TOKEN = /\u001b\[<[\d;]*[Mm]|\u001b\[M[^]{3}|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b(?:\[[0-9;?]*[A-Za-z~]|O[A-Za-z])|[^]/gu;
const PART = /\u001b(?:\[(?:[<?\d][\d;]*|M[^]{0,2})?|O|\][^\u0007\u001b]*)?$/; // codice arrivato a metà

const ROOM = [46, 164]; // righe e colonne che bastano per le due colonne della panoramica

export class Screen {
  // grow: la finestra l'ha aperta l'app, quindi può allargarla.
  constructor({ input = process.stdin, output = process.stdout, grow = false } = {}) { this.input = input; this.output = output; this.grow = grow; this.shown = []; this.onKey = () => {}; this.onWheel = () => {}; this.onClick = () => {}; this.onResize = () => {}; this.onBackground = () => {}; this.onEnd = () => {}; }
  get cols() { return this.output.columns || 80; }
  get rows() { return this.output.rows || 24; }

  open() {
    if (this.on) return; this.on = true; this.shown = []; const { input, output } = this; input.setRawMode?.(true); input.setEncoding('utf8');
    this.read ??= (d) => this.keys(d); this.resize ??= () => { this.shown = []; this.output.write('\u001b[2J'); this.onResize(); }; this.end ??= () => this.onEnd();
    input.on('data', this.read); input.on('end', this.end); input.resume(); output.on('resize', this.resize);
    output.write('\u001b[?1049h\u001b[?25l\u001b[?7l\u001b[2J\u001b[?1000h\u001b[?1006h\u001b]11;?\u0007'); // l'ultimo codice chiede il colore dello sfondo
    const [r, c] = ROOM; if (this.grow && (this.rows < r || this.cols < c)) output.write(`\u001b[8;${Math.max(r, this.rows)};${Math.max(c, this.cols)}t`); this.grow = false;
  }
  close() {
    if (!this.on) return; this.on = false; const { input, output } = this; input.off('data', this.read); input.off('end', this.end); output.off('resize', this.resize); clearTimeout(this.escape);
    try { input.setRawMode?.(false); } catch { /* terminale già chiuso */ } input.pause(); output.write('\u001b[?1006l\u001b[?1000l\u001b[0m\u001b[?7h\u001b[?25h\u001b[?1049l');
  }
  keys(d) {
    clearTimeout(this.escape); d = (this.rest ?? '') + d; this.rest = '';
    const part = PART.exec(d)?.[0]; if (part) { d = d.slice(0, -part.length); this.rest = part; this.escape = setTimeout(() => { this.rest = ''; if (part === '\u001b') this.onKey('esc', ''); }, part === '\u001b' ? 40 : 500); }
    let wheel = 0; const flush = () => { if (wheel) this.onWheel(wheel); wheel = 0; }; // molti passi insieme si disegnano una volta sola
    for (const [t] of d.matchAll(TOKEN)) {
      const m = /^\u001b\[<(\d+);(\d+);(\d+)([Mm])$/.exec(t); const old = t.length === 6 && t.startsWith('\u001b[M') ? [...t.slice(3)].map((c) => c.charCodeAt(0) - 32) : null;
      if (m || old) { const [b, x, y] = old ?? m.slice(1, 4).map(Number); if ((b & 67) === 64) wheel--; else if ((b & 67) === 65) wheel++; else if ((b & 99) === 0 && m?.[4] !== 'm') { flush(); this.onClick(x, y); } continue; }
      flush();
      const back = /^\u001b\]11;rgb:([\da-f]{2})[\da-f]*\/([\da-f]{2})[\da-f]*\/([\da-f]{2})/i.exec(t); if (back) { const [r, g, b] = back.slice(1).map((x) => parseInt(x, 16)); this.onBackground(0.299 * r + 0.587 * g + 0.114 * b < 128); continue; }
      if (KEYS[t]) this.onKey(KEYS[t], ''); else if (!/^[\u0000-\u001f\u007f-\u009f]/.test(t)) this.onKey(t, t);
    }
    flush();
  }
  draw(lines) {
    if (!this.on) return; let s = ''; lines.forEach((l, i) => { if (l !== this.shown[i]) s += `\u001b[${i + 1};1H\u001b[2K${l}`; }); this.shown = lines;
    if (s) this.output.write(`\u001b[?2026h${s}\u001b[?2026l`); // tutto insieme, senza sfarfallio
  }
  // Ctrl-Z: il terminale torna libero; con «fg» la schermata riparte.
  suspend(redraw) { this.close(); process.once('SIGCONT', () => { this.open(); redraw(); }); process.kill(process.pid, 'SIGTSTP'); }
}
