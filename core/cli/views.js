// Created by anvex2012
// Le schermate del comando «vision»: dallo stato alle righe, senza toccare il terminale.
// Regole: la finestra si usa tutta senza affollarla, colore solo per ciò che chiede attenzione, niente ripetizioni.
import { NAMES, tidy } from '../log.js';
import { clip, cut, fit, safe, spansWidth, width, wrap } from './text.js';

export const MAX = 260; const WIDE = 150; const SIDE = 28; export const SMALL = [60, 16];
export const VIEWS = [['home', 'Panoramica'], ['log', 'Log'], ['process', 'Processi'], ['guard', 'Protezione']];
export const TYPES = [[null, 'Tutto'], ['command', 'Comandi'], ['file', 'File'], ['process', 'Processi'], ['net', 'Rete'], ['tool', 'Strumenti'], ['message', 'Messaggi']];
export const SOURCES = [null, 'claude', 'codex', 'copilot', 'cursor', 'terminal', 'disk'];
export const MODES = { manual: ['Manuale', 'Ogni azione aspetta il tuo sì'], auto: ['Automatica', 'Chiede solo per azioni rischiose e server sconosciuti'], full: ['Accesso completo', 'Non chiede mai, registra tutto'] };
export const PERIODS = [['Ultime 24 ore', 1], ['Ultimi 7 giorni', 7], ['Tutto', 0]];
const VERB = { read: 'Legge', search: 'Cerca', write: 'Modifica', delete: 'Cancella', web: 'Internet' }; const SERVER = { known: ['Conosciuto', 'mute'], local: ['Rete locale', 'mute'], unknown: ['Sconosciuto', 'amber'] };
const ANSWER = { auto: 'Passata da sola', full: 'Accesso completo', manual: 'Passata da sola', allow: 'Acconsentita', deny: 'Negata', timeout: 'Negata: nessuna risposta', error: 'Negata: avviso non riuscito' };
const KIND = { command: 'Comando', file: 'File', process: 'Processo', net: 'Connessione', tool: 'Strumento', message: 'Messaggio' };

export const fresh = () => ({ view: 'home', data: {}, pick: {}, top: {}, room: {}, until: {}, filter: { type: null, agent: null, q: '' }, input: null, message: null, detail: null, help: false, saving: false, json: false, offline: false });

// --- parole e numeri
const T = (t, style) => [safe(t), style]; const gap = (n) => [' '.repeat(Math.max(0, n))];
export const num = (n) => Number(n ?? 0).toLocaleString('it-IT', { useGrouping: 'always' }); export const many = (n, one, more) => `${num(n)} ${n === 1 ? one : more}`;
export const name = (a) => NAMES[a] ?? a ?? ''; const names = (l) => new Intl.ListFormat('it').format(l.map((a) => name(a.agent)));
export const short = (p) => String(p ?? '').replace(/(\/Users|\/home|[A-Za-z]:[\\/]Users)[\\/][^\\/\s]+(?=[\\/]|\s|$)/g, '~').replaceAll('/private/tmp/', '/tmp/');
const project = (p) => { const s = short(p ?? ''); return s === '/' || s === '~' ? '' : s.split(/[\\/]/).filter(Boolean).at(-1) ?? ''; };
const two = (n) => String(n).padStart(2, '0'); export const clock = (t) => { const d = new Date(t); return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };
export const day = (t) => { const d = new Date(t).toDateString(); const now = new Date(); if (d === now.toDateString()) return 'Oggi'; now.setDate(now.getDate() - 1); if (d === now.toDateString()) return 'Ieri'; const s = new Date(t).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }); return s[0].toUpperCase() + s.slice(1); };
const long = (t) => new Date(t).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }); const dec = (n) => n.toLocaleString('it-IT', { maximumFractionDigits: 1 });
const memory = (n) => (n > 1e9 ? `${dec(n / 1e9)} GB` : `${Math.round(n / 1e6)} MB`);
const took = (e) => { const ms = e.end - e.ts; return ms < 50 || !e.end ? '' : ms < 6e4 ? `${dec(ms / 1000)} s` : ms < 36e5 ? `${Math.floor(ms / 6e4)} min ${Math.round((ms % 6e4) / 1000)} s` : `${dec(ms / 36e5)} ore`; };
export const protectedBy = (g) => (g?.agents ?? []).filter((a) => a.on && a.installed);
export const modeText = (g) => { const on = protectedBy(g); return !on.length ? ['Protezione spenta', 'red'] : [MODES[g.mode][0], g.mode === 'full' ? 'amber' : 'green']; };
// Salta le semplici assegnazioni iniziali. Se contengono un altro comando restano visibili.
export const lead = (s) => String(s ?? '').replace(/^\s*(?:[A-Za-z_]\w*=(?:"(?:[^"$`\\\n]|\$\w+)*"|'[^'\n]*'|(?:[^\s;&|$`()<>"'\\]|\$\w+)*)[ \t]*(?:;|&&|\n)\s*)+(?=\S)/, '');

// Riga di un processo in breve. Si toglie il percorso solo ai programmi in cartelle note: altrove dice da dove viene.
const PLACES = /^(?:(?:\/usr(?:\/local)?)?\/s?bin\/|\/opt\/homebrew\/(?:s?bin|opt\/[\w@.+-]+\/bin)\/|\/opt\/homebrew\/Cellar\/(?:(?!\.\.\/)[\w@.+-]+\/)+|~\/\.nvm\/versions\/node\/v[\d.]+\/bin\/)(?=[\w@+-][\w@.+-]*(?:\s|$))/;
export const brief = (cmd) => { const [, shell, rest] = /^((?:ba|z|da)?sh: )?([^]*)$/.exec(tidy(String(cmd ?? ''))); return `${shell ?? ''}${short(lead(rest)).replace(PLACES, '')}`; };

// --- righe
const between = (left, right, w) => { const r = spansWidth(right); const out = []; let free = w - r - (r ? 1 : 0); for (const [t, s] of left) { if (free <= 0) break; const c = cut(t, free); out.push([c, s]); free -= width(c); } return [...out, gap(free + (r ? 1 : 0)), ...right]; };
// Prima, testo che si accorcia, dopo: ciò che segue il testo resta sempre visibile.
const flex = (before, [text, style], after, w, end) => { const free = w - spansWidth(before) - spansWidth(after); return [...before, [cut(text, free, end), style], ...after]; };
const fillTo = (l, h) => (l.length > h ? l.slice(0, h) : [...l, ...Array.from({ length: h - l.length }, () => [])]);
const title = (t, note) => [gap(2), [t, 'bold'], ...(note ? [[`   ${note}`, 'mute']] : [])];
// La linea segna la larghezza della sezione. Niente riquadri: con lo spazio tra le righe si spezzano.
const section = (t, w, note, right = []) => { const l = [gap(2), [t, 'bold'], ...(note ? [[`   ${note}`, 'mute']] : []), gap(1)]; const n = w - 2 - spansWidth(l) - spansWidth(right) - (right.length ? 1 : 0); return [...l, ['─'.repeat(Math.max(0, n)), 'line'], ...(right.length ? [gap(1), ...right] : []), gap(2)]; };
const first = (s) => { const l = String(s ?? '').split('\n').filter((x) => x.trim()); return [l[0]?.trim() ?? '', Math.max(0, l.length - 1)]; };

export function outcome(e) {
  if (e.type === 'net' && e.server) return SERVER[e.server]; if (e.status === 'running') return ['In corso', 'green']; if (e.status === 'denied') return ['Bloccata', 'amber']; if (e.signal) return ['Fermato', 'amber'];
  if (e.type === 'process') return e.code ? [`Uscita ${e.code}`, 'red'] : e.status === 'unknown' ? ['Fine ignota', 'mute'] : [took(e), 'mute'];
  return e.status === 'error' ? ['Errore', 'red'] : [e.type === 'message' ? '' : took(e), 'mute'];
}
export function what(e, w) {
  const [text, more] = first(e.type === 'process' ? brief(e.text) : e.type === 'command' ? lead(e.text) : e.text); const rest = more ? [[`  +${many(more, 'riga', 'righe')}`, 'mute']] : [];
  if (e.type === 'command') return flex([e.deleteCount ? ['✕ ', 'red'] : ['$ ', 'mute']], T(short(text)), rest, w); if (e.type === 'process') return flex([gap(2)], T(text, 'mute'), rest, w);
  if (e.type === 'net' && e.server) return flex([['→ ', 'mute']], T(text.includes(':') ? `[${text}]` : text), [T(`:${e.port} da ${cut(safe(e.program), 20)}`, 'mute')], w);
  if (VERB[e.kind]) return flex([[`${VERB[e.kind]} `, e.kind === 'delete' ? 'red' : 'mute']], T(short(text)), rest, w, e.kind !== 'web'); return flex([], T(text, e.type === 'message' ? 'mute' : ''), rest, w);
}
// Dalla più nuova, senza ciò che è normale: dei server restano quelli sconosciuti, una volta ciascuno. Il log ha tutto.
export const recent = (l) => { const seen = new Set(); return [...l].reverse().filter((e) => e.type !== 'net' || !e.server || (e.server === 'unknown' && !seen.has(e.text) && seen.add(e.text))); };
// who: l'origine si scrive solo quando è diversa da quella della riga sopra.
export function logRow(e, w, picked, who = true) {
  const [state, style] = outcome(e); const free = w - 42; const text = what(e, free);
  return [picked ? ['▌ ', 'blue'] : gap(2), [clock(e.ts), 'mute'], gap(3), [fit(who ? (e.agent === 'disk' ? 'Disco' : name(e.agent)) : '', 11), e.agent === 'terminal' ? '' : 'mute'], gap(2), [fit(state, 11, 'right'), style], gap(3), ...text, gap(free - spansWidth(text)), gap(2)];
}

// --- elenchi: una voce scelta, titoli non selezionabili
const SPACE = { head: ' ' }; const known = new WeakMap();
function byDay(entries) {
  if (known.has(entries)) return known.get(entries); const out = []; let from = Infinity; let to = -Infinity;
  for (const e of entries) { if (e.ts < from || e.ts >= to) { const d = new Date(e.ts); from = d.setHours(0, 0, 0, 0); to = d.setDate(d.getDate() + 1); if (out.length) out.push({ head: day(e.ts) }); } out.push(e); }
  known.set(entries, out); return out;
}
// Il servizio dà le voci dalla più vecchia; sullo schermo le più recenti stanno in alto.
const flipped = new WeakMap(); const newest = (l) => { if (!flipped.has(l)) flipped.set(l, [...l].reverse()); return flipped.get(l); };
export function items(s, view = s.view) {
  const d = s.data; if (view === 'log') return byDay(newest(d.log?.entries ?? [])); if (view === 'home') return s.room.home ? byDay(d.recent?.entries ?? []) : [];
  if (view === 'process') { const p = d.processes; if (!p) return []; const out = []; for (const a of p.agents) out.push(...(out.length ? [SPACE] : []), { ...a, id: `p${a.pid}`, group: true }, ...(a.children ?? []).map((c) => ({ ...c, agent: a.agent, id: `p${c.pid}` }))); if (p.orphans.length) out.push(SPACE, { head: 'Rimasti attivi senza la loro IA' }, ...p.orphans.map((o) => ({ ...o, id: `p${o.pid}`, depth: 0 }))); if (p.ended.length) out.push(SPACE, { head: 'Terminati di recente' }, ...p.ended.slice(0, 40).map((e, i) => ({ ...e, id: `f${i}`, done: true }))); return out; }
  if (view === 'guard') { const g = d.guard; if (!g) return []; return [{ head: 'Modalità' }, ...Object.keys(MODES).map((mode) => ({ id: mode, mode })), SPACE, { head: 'IA protette' }, ...g.agents.map((a) => ({ ...a, id: a.agent })), ...(g.decisions.length ? [SPACE, { head: 'Ultime risposte' }, ...g.decisions.map((x) => ({ ...x, answered: true }))] : [])]; }
  return [];
}
export function picked(s, l = items(s), view = s.view) {
  const id = s.pick[view]; const i = id === undefined ? -1 : l.findIndex((x) => x.id === id && !x.head); if (i >= 0) return i;
  if (view === 'guard') return l.findIndex((x) => x.mode === s.data.guard?.mode); return view === 'log' ? Math.min(0, l.length - 1) : view === 'home' ? -1 : l.findIndex((x) => !x.head);
}
function list(s, h, w, draw) {
  s.room[s.view] = h; const l = items(s); const at = picked(s, l); let top = s.top[s.view] ?? 0; const above = l[at - 1]?.head && s.view !== 'log' ? at - 1 : at; if (at >= 0 && above < top) top = above; if (at >= top + h) top = at - h + 1; top = s.top[s.view] = Math.max(0, Math.min(top, l.length - h));
  return l.slice(top, top + h).map((x, i) => { const on = top + i === at; const row = x.head ? (x === SPACE ? [] : section(x.head, w)) : draw(x, on, i ? l[top + i - 1] : null); if (on) row.back = 'sel'; if (!x.head) row.hits = [[0, MAX, { id: x.id }]]; return row; });
}

// --- sezioni
const loading = (s) => [[], [gap(2), [s.offline ? 'Vision AI è chiusa.' : 'Carico i dati…', 'mute']]];

// Un'ora per colonna; il tratto grigio è un'ora senza azioni. Sopra la prima riga si riempiono solo righe intere: i blocchi parziali lascerebbero una fessura.
function bars(hours, h, w) {
  const max = Math.max(...hours); const now = new Date().getHours(); const at = (i) => (now + 1 + i) % 24; const step = Math.max(3, Math.min(6, Math.floor((w - 4) / 24))); const size = step - (step > 4 ? 2 : 1);
  const cell = (n, y) => { const v = max ? (n / max) * h : 0; if (v >= 1 && y < Math.round(v)) return ['█', 'blue on-blue']; return y ? [' '] : n ? ['▁▂▃▄▅▆▇'[Math.max(0, Math.min(6, Math.round(v * 8) - 1))], 'blue'] : ['▁', 'line']; };
  const rows = Array.from({ length: h }, (_, y) => [gap(2), ...hours.flatMap((n) => { const [c, style] = cell(n, h - 1 - y); return [[c.repeat(size), style], gap(step - size)]; })]);
  const axis = Array.from({ length: 24 }, (_, i) => fit(i % 6 === 0 || i === 23 ? two(at(i)) : '', step)).join(''); return [section('Ultime 24 ore', w, max ? `picco ${num(max)} alle ${two(at(hours.indexOf(max)))}` : 'nessuna azione'), ...(h > 3 ? [[]] : []), ...rows, [gap(2), [axis, 'mute']]];
}
// Due colonne: a larga w posti, b con le sue righe da scegliere.
const panes = (a, b, w) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => { const l = a[i] ?? []; const r = b[i] ?? []; return Object.assign([...clip(l, w), gap(w - spansWidth(l)), ...r], { back: r.back, from: w, to: w + (r.to ?? MAX), hits: [...(l.hits ?? []), ...(r.hits ?? []).map(([x, y, z]) => [x + w, y + w, z])] }); });

function running(s, agents, w, n) {
  const out = [section('In esecuzione', w, agents.length > n ? (agents.length - n === 1 ? 'e un’altra' : `e altre ${agents.length - n}`) : '')]; if (!agents.length) out.push([gap(2), ['Nessuna IA in esecuzione.', 'mute']]);
  for (const p of agents.slice(0, n)) { const doing = s.data.overview.running.find((e) => e.agent === p.agent && e.cwd?.toLowerCase() === p.cwd?.toLowerCase()); out.push(flex([gap(2), doing ? ['● ', 'green'] : ['○ ', 'mute'], [fit(name(p.agent), 13)], [fit(safe(project(p.cwd)), 20), 'mute']], doing ? T(first(lead(doing.title))[0]) : ['In attesa', 'mute'], [], w - 2)); }
  return out;
}
function alerts(list, w, n) {
  const out = [section('Da controllare', w)]; if (!list.length) out.push([gap(2), ['Niente da segnalare.', 'mute']]);
  for (const { e, text, n: times } of list.slice(0, n)) { const [label, style] = e.status === 'denied' ? ['Bloccata', 'amber'] : e.kind === 'net' ? ['Server sconosciuto', 'amber'] : ['Cancellazione', 'red']; out.push(flex([gap(2), [clock(e.ts).slice(0, 5), 'mute'], gap(3), [fit(label, 21), style]], T(text), [...(e.deleteCount > 1 ? [[`  e altri ${num(e.deleteCount - 1)}`, 'mute']] : []), ...(times > 1 ? [[`  ${times} volte`, 'mute']] : [])], w - 2, e.deletes.length > 0)); }
  return out;
}
function home(s, cols, h) {
  const o = s.data.overview; s.room.home = 0; if (!o) return loading(s); const g = s.data.guard ?? o.guard; const t = o.today; const on = protectedBy(g); const off = (g?.agents ?? []).filter((a) => a.present && !(a.on && a.installed));
  const two = cols >= WIDE; const w = two ? (cols >= 200 ? 100 : 76) : cols; // a sinistra lo stato, a destra ciò che succede
  const tiles = [['azioni', 'azione', t.actions], ['cancellazioni', 'cancellazione', t.deletes], ['bloccate', 'bloccata', t.denied], ['server sconosciuti', 'server sconosciuto', t.unknown, 'amber']]; const each = Math.min(Math.floor((w - 4) / 4), Math.floor((w - 4 - 18) / 3)); const tall = h >= 50 ? (two ? 8 : 6) : h >= 34 ? 4 : h >= 26 ? 3 : 2;
  const cell = (x, i) => fit(x, i === 3 ? 18 : each);
  const out = [section('Protezione', w), ...(on.length ? [flex([gap(2), [fit('Protette', 15), 'mute']], T(names(on)), [], w - 2)] : []), ...(off.length ? [flex([gap(2), [fit('Non protette', 15), 'mute']], T(names(off), 'amber'), [], w - 2)] : []), [],
    section('Oggi', w), [gap(2), ...tiles.map(([, , n, style], i) => [cell(num(n), i), n && style ? `${style} bold` : 'bold'])], [gap(2), ...tiles.map(([more, one, n], i) => [cell(n === 1 ? one : more, i), 'mute'])], [], ...bars(o.hours, tall, w), []];
  const agents = o.processes.filter((p, i, l) => (p.children || p.cwd !== '/') && l.findIndex((x) => x.agent === p.agent && x.cwd === p.cwd) === i); const seen = new Map();
  for (const e of o.alerts) { const text = e.deletes.length ? short(e.deletes[0].path) : short(first(lead(e.title))[0]); const k = `${e.kind}|${e.status}|${text}|${e.deleteCount}`; const old = seen.get(k); if (old) old.n++; else seen.set(k, { e, text, n: 1 }); }
  const check = [...seen.values()]; const space = h - 1 - out.length; const some = Math.max(1, Math.min(agents.length, two ? 8 : check.length ? Math.floor((space - 3) / 2) : space - 3)); out.push(...running(s, agents, w, some), []); out.push(...alerts(check, w, Math.max(1, Math.min(two ? 60 : 6, h - out.length - 2))));
  const act = (width, room) => { s.room.home = room; return [section('Ultime azioni', width, 'il resto è nel Log'), ...list(s, room, width, (e, x, prev) => logRow(e, width, x, !prev || !!prev.head || prev.agent !== e.agent))]; }; const any = s.data.recent?.entries.length;
  if (two) return [[], ...panes(out, any ? act(cols - w, h - 2) : [section('Ultime azioni', cols - w), [gap(2), ['Ancora nessuna azione.', 'mute']]], w)]; const rest = h - out.length - 3; return [[], ...out, ...(rest >= 4 && any ? [[], ...act(w, rest)] : [])];
}

// Giorni e ore accanto al log: dove si sta leggendo e dove si può saltare.
const label = (t) => (['Oggi', 'Ieri'].includes(day(t)) ? day(t) : new Date(t).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' }));
function history(d, i, h) {
  const out = []; let here = 0; const inside = (from, n) => i >= from && i < from + n;
  for (const x of [...d.days].reverse()) {
    const now = inside(x.from, x.count); if (now) here = out.length; out.push(Object.assign([gap(2), [fit(label(x.ts), 14), now ? 'bold' : ''], [fit(num(x.count), 8, 'right'), 'mute'], gap(4)], { hits: [[0, SIDE - 2, { index: x.from + x.count - 1 }]] })); if (!now) continue; const max = Math.max(...x.hours.map((v) => v[2]));
    for (const [hour, from, n] of [...x.hours].reverse()) { const at = inside(from, n); if (at) here = out.length; out.push(Object.assign([gap(2), at ? ['▌ ', 'blue'] : gap(2), [two(hour), at ? 'bold' : 'mute'], gap(2), [fit('━'.repeat(Math.max(1, Math.round((n / max) * 8))), 8), at ? 'blue' : 'line'], [fit(num(n), 8, 'right'), 'mute'], gap(4)], { hits: [[0, SIDE - 2, { index: from + n - 1 }]] })); }
  }
  const top = Math.max(0, Math.min(here - Math.floor(h / 2), out.length - h)); return out.slice(top, top + h);
}
function log(s, w, h) {
  const d = s.data.log; if (!d) return loading(s); const f = s.filter; const paused = !!s.until.log; const side = w >= WIDE && d.days?.length ? SIDE : 0; const m = w - side; const room = h - 2; const long = d.total > room;
  const rows = d.entries.length ? list(s, room, long ? m - 2 : m, (e, on, prev) => logRow(e, long ? m - 2 : m, on, !prev || !!prev.head || prev.agent !== e.agent)) : [[gap(2), [f.q || f.type || f.agent ? 'Nessuna voce con questi filtri. Esc li toglie.' : 'Ancora nessuna voce.', 'mute']]];
  const l = items(s); const top = l[s.top.log ?? 0]; const at = top?.head ? l[s.top.log + 1] : top; const start = at ? d.total - 1 - (d.offset ?? d.total - d.entries.length) - d.entries.indexOf(at) : 0; const reading = l[picked(s, l)];
  if (top?.head) rows[0] = []; // il giorno è già scritto sopra
  // A destra, dove si è in tutto il log e non solo nella parte caricata.
  if (d.entries.length && long) { const size = Math.max(1, Math.round((room * room) / d.total)); const from = Math.round(((room - size) * Math.min(start, d.total - room)) / (d.total - room)); const x = m - 3; rows.forEach((r, i) => { const on = i >= from && i < from + size; const l = clip(r, x); rows[i] = Object.assign([...l, gap(x - spansWidth(l)), on ? ['┃', 'mute on-mute'] : gap(1), gap(2)], { back: r.back, to: x, hits: [[x - 1, x + 2, { index: d.total - 1 - Math.floor((i / room) * d.total) }], ...(r.hits ?? [])] }); }); }
  const filters = [f.type && TYPES.find(([t]) => t === f.type)[1], f.agent && name(f.agent), f.q && `«${cut(safe(f.q), 24)}»`].filter(Boolean).flatMap((x) => [[x, 'blue'], gap(3)]);
  const status = paused ? `○ In pausa${d.newer ? `, ${many(d.newer, 'nuova', 'nuove')}` : ''}` : d.live === false ? '● Dal vivo, senza processi rapidi' : '● Dal vivo'; const count = `   ${num(d.total)} ${d.total === 1 ? 'voce' : 'voci'}`; const end = m - 2 - width(count);
  const main = [Object.assign(section(at ? day(at.ts) : 'Log', m, '', [...filters, [status, paused ? 'amber' : 'green'], [count, 'mute']]), { hits: [[end - width(status), end, { live: true }]] }), ...rows]; if (!side) return [[], ...main];
  return [[], ...panes([section('Cronologia', side), ...history(d, d.offset + d.entries.indexOf(reading), room)], main, side)];
}
function processes(s, w, h) {
  const p = s.data.processes; if (!p) return loading(s); if (p.error) return [[], [gap(2), T(p.error, 'red')]]; if (!items(s).length) return [[], [gap(2), ['Nessuna IA in esecuzione.', 'mute']]];
  const use = (x) => [[fit(x.cpu ? `${dec(x.cpu)} %` : '', 7, 'right'), x.cpu >= 50 ? 'amber' : ''], [fit(memory(x.mem), 11, 'right'), 'mute'], [fit(x.elapsed, 13, 'right'), 'mute'], gap(3)];
  return [[], [gap(2), [`${fit('CPU', 7, 'right')}${fit('Memoria', 11, 'right')}${fit('Attivo da', 13, 'right')}   Programma`, 'mute']], ...list(s, h - 2, w, (x, on) => {
    const mark = on ? ['▌ ', 'blue'] : gap(2); const put = (left, text) => flex([mark, ...left], text, [], w - 2);
    if (x.done) { const [t, style] = outcome({ ...x, type: 'process' }); return put([[clock(x.end), 'mute'], [fit(t, 23, 'right'), style], gap(3)], T(first(brief(x.cmd))[0], 'mute')); }
    if (x.group) return put([...use(x), [name(x.agent), 'bold'], gap(3)], T(project(x.cwd), 'mute')); return put([...use(x), [`  ${x.depth ? `${'  '.repeat(Math.min(x.depth, 6) - 1)}└ ` : ''}`, 'line']], T(first(brief(x.cmd))[0]));
  })];
}
function guard(s, w, h) {
  const g = s.data.guard; if (!g) return loading(s); const off = !protectedBy(g).length;
  const state = (a) => (a.error ? [a.error, 'red'] : !a.present ? ['Non installato', 'mute'] : a.on && !a.current ? ['Il controllo manca o è vecchio: spegni e riaccendi', 'amber'] : a.on ? [a.agent === 'codex' ? 'Attiva. In Codex approva il controllo con /hooks' : 'Attiva', 'mute'] : ['Spenta', 'amber']);
  return [[], ...list(s, h - 1, w, (x, on) => {
    const mark = on ? ['▌ ', 'blue'] : gap(2); const dot = (v, style = 'green') => (v ? ['● ', style] : ['○ ', 'mute']);
    if (x.mode) { const now = x.mode === g.mode; return flex([mark, dot(now, off ? 'mute' : x.mode === 'full' ? 'amber' : 'green'), [fit(MODES[x.mode][0], 20), now ? 'bold' : '']], [MODES[x.mode][1], 'mute'], [], w - 2); }
    if (x.answered) { const a = ANSWER[x.answer] ?? ''; const t = new Date(x.ts); return flex([mark, [`${two(t.getDate())}/${two(t.getMonth() + 1)} ${two(t.getHours())}:${two(t.getMinutes())}`, 'mute'], gap(3), [fit(a, 28), /^Negata/.test(a) ? 'amber' : '']], T(short(first(lead(x.title))[0]) || x.tool, 'mute'), [], w - 2); }
    return flex([mark, dot(x.on), [fit(name(x.agent), 20)]], T(...state(x)), [], w - 2);
  })];
}
const BODY = { home, log, process: processes, guard };

function detail(s, w, h) {
  const { entry: e, full } = s.detail; const free = w - 4;
  if (s.detail.w !== w || s.detail.seen !== full) {
    const put = (t, style) => String(t).replace(/\t/g, '  ').split('\n').flatMap((l) => wrap(safe(l), free).map((x) => [gap(2), [x, style]])); const facts = [e.type === 'command' || e.type === 'process' ? short(e.cwd ?? '') : '', e.pid ? `pid ${e.pid}` : '', e.guard ? ANSWER[e.guard] : ''].filter(Boolean).join('   ');
    s.detail.w = w; s.detail.seen = full;
    s.detail.lines = [[], between([...title(KIND[e.type] ?? 'Azione', `${name(e.agent)}   ${day(e.ts)} ${clock(e.ts)}`)], [outcome(e), gap(2)], w), ...(facts ? put(facts, 'mute') : []), ...(e.why?.length ? put(e.why.join('. '), 'amber') : []), ...(e.deletes?.length ? put(`Cancella ${e.deletes.map(short).join(', ')}${e.deleteCount > e.deletes.length ? ` e altri ${e.deleteCount - e.deletes.length}` : ''}`, 'red') : []), [],
      ...put((full?.detail || e.text || '').trimEnd()), ...(full === undefined ? [[], [gap(2), ['Carico il testo intero…', 'mute']]] : []), ...(full && !full.whole ? [[], ...put('Il registro dell’IA non c’è più: il testo può essere incompleto.', 'amber')] : []), ...(full?.output?.trim() ? [[], title('Risultato'), ...put(full.output.trimEnd())] : [])];
  }
  const { lines } = s.detail; s.detail.h = h; s.detail.top = Math.max(0, Math.min(s.detail.top, lines.length - h)); return lines.slice(s.detail.top, s.detail.top + h);
}
const HELP = [['← →', 'cambia sezione, anche con 1-4 o con un clic'], ['↑ ↓', 'scorri, anche con trackpad, rotellina, pag su e pag giù'], ['-  +', 'giorno precedente, giorno successivo'], ['g  G', 'torna dal vivo, vai alla voce più vecchia'], ['invio', 'apri la voce o applica la scelta, anche con un secondo clic'], ['/', 'cerca nel log'], ['f  o', 'filtra il log per tipo e per origine'], ['s', 'scarica il log'], ['esc', 'torna indietro, togli i filtri'], ['q', 'esci']];
const help = (s) => [title('Tasti', s.version ? `Vision AI ${safe(s.version)}` : ''), [], ...[...HELP, ...(s.copy ? [[s.copy, 'tienilo premuto e trascina per copiare il testo']] : [])].map(([k, t]) => [gap(2), [fit(k, 10), 'bold'], [t, 'mute']])];
const saving = (s) => { const from = s.data.log?.first; return [title('Scarica log'), [], ...PERIODS.map(([t, d], i) => [gap(2), [`${i + 1}  `, 'bold'], [t], [!d && from ? `   dal ${long(from)}` : '', 'mute']]), [], [gap(2), ['j  ', 'bold'], ['Formato: '], [s.json ? 'JSON' : 'testo', 'bold']], [], [gap(2), ['I segreti riconosciuti sono nascosti.', 'mute']], [gap(2), ['Controlla comunque il file prima di condividerlo.', 'mute']]]; };

// --- cornice
function hints(s) {
  if (s.detail) return [['↑↓', 'scorri'], ['esc', 'indietro']]; if (s.help) return [['esc', 'chiudi']]; if (s.saving) return [['1-3', 'scegli'], ['esc', 'annulla']];
  return [['←→', 'sezioni'], ...{ home: s.room.home ? [['↑↓', 'scorri'], ['invio', 'apri']] : [], log: [...(s.until.log ? [['esc', 'dal vivo']] : []), ['↑↓', 'scorri'], ['- +', 'giorno'], ['invio', 'apri'], ['/', 'cerca'], ['f', 'filtra'], ['s', 'scarica']], process: [['invio', 'apri']], guard: [['invio', 'applica']] }[s.view], ['?', 'tasti'], ['q', 'esci']];
}
function header(s, w, roomy) {
  const g = s.data.guard ?? s.data.overview?.guard; const [mode, style] = g ? modeText(g) : ['', '']; const logo = [gap(2), ['Vision AI', 'bold']]; const right = g ? [[style === 'red' ? '○ ' : '● ', style], [mode], gap(2)] : []; const one = w >= 90; let x = one ? 16 : 2;
  const tabs = []; const hits = []; const rule = [gap(2), ['─'.repeat(x - 2), 'line']]; VIEWS.forEach(([id, label]) => { const on = id === s.view; const n = width(label); tabs.push([label, on ? 'bold' : 'mute'], gap(4)); rule.push([(on ? '━' : '─').repeat(n), on ? 'blue' : 'line'], ['────', 'line']); hits.push([x - 1, x + n + 1, { view: id }]); x += n + 4; }); rule.push(['─'.repeat(Math.max(0, w - x - 2)), 'line']);
  return [...(roomy ? [[]] : []), ...(one ? [Object.assign(between([...logo, gap(5), ...tabs], right, w), { hits })] : [between(logo, right, w), Object.assign([gap(2), ...tabs], { hits })]), rule];
}
function footer(s, w) {
  if (s.input !== null) return [[], [gap(2), ['Cerca  ', 'mute'], [cut(safe(s.input), w - 12, true)], ['▏', 'blue']]];
  if (s.offline) return [[], [gap(2), ['Vision AI è stata chiusa.   ', 'amber'], ['r', 'bold'], [' riapri   ', 'mute'], ['q', 'bold'], [' esci', 'mute']]]; if (s.message) return [[], [gap(2), [cut(safe(short(s.message)), w - 4)]]];
  const right = s.detail && s.detail.lines?.length > s.detail.h ? `${num(Math.min(s.detail.top + s.detail.h, s.detail.lines.length))} di ${num(s.detail.lines.length)} righe` : ''; const l = hints(s); const size = () => l.reduce((n, [k, t]) => n + width(k) + width(t) + 4, 4 + width(right)); while (size() > w && l.length > 2) l.splice(l.length - 3, 1);
  return [[], between([gap(2), ...l.flatMap(([k, t]) => [[k, 'bold'], [` ${t}   `, 'mute']])], [[right, 'mute'], gap(2)], w)];
}
export function frame(s, cols, rows) {
  if (cols < SMALL[0] || rows < SMALL[1]) return fillTo([[], [[cut(' Allarga la finestra per vedere Vision AI.', cols)]], [[cut(` Servono ${SMALL[0]} colonne e ${SMALL[1]} righe.`, cols), 'mute']]], rows);
  const w = Math.min(cols, MAX); const pad = Math.floor((cols - w) / 2); const top = header(s, w, rows >= 30); const h = rows - top.length - 2; const page = s.help ? help(s) : s.saving ? saving(s) : null; const body = page ? (page.length < h ? [[], ...page] : page) : s.detail ? detail(s, w, h) : BODY[s.view](s, w, h);
  return [...top, ...fillTo(body, h), ...footer(s, w)].map((r) => Object.assign(spansWidth(r) > w ? clip(r, w) : [...r], { back: r.back, from: r.from, to: r.to, hits: r.hits, pad, w }));
}
