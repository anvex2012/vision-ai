// Created by anvex2012
// Testo nel terminale: pulizia, larghezza sullo schermo e colori. Una riga è una lista di pezzi [testo, stile].
import { plain } from '../log.js';

// I testi arrivano dalle IA: qui perdono ogni codice che potrebbe comandare il terminale o invertire la lettura.
export const safe = (s) => plain(s).replace(/[\n\t]/g, ' ').replace(/[\u007f-\u009f\u00ad\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '');

const WIDE = /^(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\ufe0f|\p{Regional_Indicator}|[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\u{16fe0}-\u{18aff}\u{1b000}-\u{1b2ff}\u{20000}-\u{3fffd}])/u;
const ZERO = /^[\p{Mn}\p{Me}\p{Cf}]+$/u; const SIMPLE = /^[\u0020-\u007e\u00a1-\u02ff\u2010-\u2027\u2190-\u21ff\u2500-\u259f]*$/; const letters = new Intl.Segmenter('it', { granularity: 'grapheme' });
const size = (g) => (ZERO.test(g) ? 0 : WIDE.test(g) ? 2 : 1);
export function width(s) { if (SIMPLE.test(s)) return s.length; let n = 0; for (const { segment } of letters.segment(s)) n += size(segment); return n; }

// I primi n posti di un testo, senza spezzare le lettere.
export function take(s, n) {
  if (SIMPLE.test(s)) return s.slice(0, Math.max(0, n)); let out = ''; let w = 0;
  for (const { segment } of letters.segment(s)) { w += size(segment); if (w > n) break; out += segment; } return out;
}
const last = (s, n) => { if (SIMPLE.test(s)) return s.slice(s.length - n); const l = [...letters.segment(s)].map((x) => x.segment); let out = ''; let w = 0; for (const g of l.reverse()) { w += size(g); if (w > n) break; out = g + out; } return out; };
// Taglia con «…» senza riempire. Di un percorso conta la fine.
export function cut(s, n, end = false) { if (n <= 0) return ''; if (s.length > n * 12) s = end ? s.slice(-n * 12) : s.slice(0, n * 12); return width(s) <= n ? s : end ? `…${last(s, n - 1)}` : `${take(s, n - 1)}…`; }
export function fit(s, n, align = 'left') { const t = cut(s, n, align === 'path'); const pad = ' '.repeat(Math.max(0, n - width(t))); return align === 'right' ? pad + t : t + pad; }

export const spansWidth = (l) => l.reduce((n, [t]) => n + width(t), 0);
export function clip(l, n) { const out = []; for (const [t, style] of l) { if (n <= 0) break; const c = t.trim() ? cut(t, n) : t.slice(0, n); out.push([c, style]); n -= width(c); } return out; }
// Manda a capo un testo lungo.
export function wrap(s, n) { const out = []; do { const t = take(s, n) || [...s].slice(0, 1).join(''); out.push(t); s = s.slice(t.length); } while (s); return out; }

// Gli stessi colori dell'app, scelti per sfondo chiaro e scuro.
const COLORS = { mute: ['62686e', '9da4aa'], line: ['c4c8cc', '43484c'], green: ['0d7a4f', '45c98f'], red: ['c0281c', 'ff7b6f'], amber: ['8f5a00', 'ecb452'], blue: ['0a63d8', '5ea5ff'], sel: ['e6eefb', '2a3340'] };
const BASIC = { mute: '90', line: '90', green: '32', red: '31', amber: '33', blue: '34', sel: '7' };
const rgb = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
function near([r, g, b]) { // la tinta più vicina tra le 256 del terminale
  const steps = [0, 95, 135, 175, 215, 255]; const at = (v) => steps.reduce((a, x, i) => (Math.abs(x - v) < Math.abs(steps[a] - v) ? i : a), 0); const c = [r, g, b].map(at); const grey = Math.min(23, Math.max(0, Math.round(((r + g + b) / 3 - 8) / 10)));
  const far = (x) => (x[0] - r) ** 2 + (x[1] - g) ** 2 + (x[2] - b) ** 2; return far(c.map((i) => steps[i])) <= far(Array(3).fill(8 + grey * 10)) ? 16 + 36 * c[0] + 6 * c[1] + c[2] : 232 + grey;
}
// «on-» colora lo sfondo: riempie anche lo spazio tra le righe, che i caratteri a blocco lasciano vuoto.
// depth: 0 testo semplice, 1 solo grassetto, 4 colori del terminale, 8 e 24 colori dell'app. Se lo sfondo non è noto si usano quelli del terminale.
export function theme({ depth = 0, dark } = {}) {
  const code = (word) => {
    if (!depth) return null; if (word === 'bold') return '1'; const under = word === 'sel' || word.startsWith('on-'); word = word.replace('on-', ''); if (depth === 1) return word === 'sel' ? '7' : null; if (!COLORS[word]) return null; if (depth === 4 || dark === undefined) return under && word !== 'sel' ? String(Number(BASIC[word]) + 10) : BASIC[word];
    const c = rgb(COLORS[word][dark ? 1 : 0]); return `${under ? 48 : 38};${depth === 24 ? `2;${c.join(';')}` : `5;${near(c)}`}`;
  };
  const known = new Map(); return (style) => { if (!style) return ''; if (!known.has(style)) known.set(style, style.split(' ').map(code).filter(Boolean).join(';')); return known.get(style); };
}
// Riga pronta da scrivere, lunga esattamente n posti. Con n = 0 resta della sua lunghezza.
// pad e w: colonna centrata dentro la finestra. back: sfondo della riga scelta, tra from e to.
export function paint(l, n, look) {
  if (l.pad) return ' '.repeat(l.pad) + paint(Object.assign([...l], { back: l.back, from: l.from, to: l.to }), l.w, look) + ' '.repeat(Math.max(0, n - l.pad - l.w));
  const back = l.back ? look(l.back) : ''; const from = l.from ?? 0; const to = l.to ?? Infinity; const parts = n ? clip(l, n) : l; if (n) parts.push([' '.repeat(Math.max(0, n - spansWidth(parts)))]); let x = 0;
  return parts.map(([t, style]) => { const c = [x >= from && x < to ? back : '', look(style)].filter(Boolean).join(';'); x += back ? width(t) : 0; if (style?.includes('on-') && look(/on-\w+/.exec(style)[0])) t = t.replace(/[█┃]/g, ' '); return c && t ? `\u001b[${c}m${t}\u001b[0m` : t; }).join('');
}
