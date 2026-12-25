// Created by anvex2012
// Sezione Log: tutto ciò che succede nel terminale in ordine di tempo, e il suo download.
import fs from 'node:fs';
import os from 'node:os';
import { finished } from 'node:stream/promises';
import { serverKind } from './hosts.js';
import { dayOf } from './journal.js';
import { inTerminal } from './query.js';
import { tidy } from './shell.js';

export { tidy };
export const TYPES = ['command', 'file', 'process', 'net', 'tool', 'message'];
const TYPE = { command: 'command', read: 'file', search: 'file', write: 'file', web: 'net', net: 'net', process: 'process', message: 'message' };
export const NAMES = { claude: 'Claude Code', codex: 'Codex', copilot: 'Copilot', cursor: 'Cursor', disk: 'Controllo disco', terminal: 'Terminale' };
const VERB = { command: 'COMANDO', read: 'LEGGE', search: 'CERCA', write: 'MODIFICA', delete: 'CANCELLA', web: 'INTERNET', net: 'RETE', mcp: 'CONNETTORE', process: 'PROCESSO', message: 'MESSAGGIO' };
const STATUS = { running: 'in corso', ok: 'riuscita', error: 'errore', denied: 'bloccata', unknown: 'non noto' };
const GUARD = { auto: 'passata da sola', full: 'accesso completo', allow: 'acconsentita', deny: 'negata', timeout: 'negata, nessuna risposta', error: 'negata, avviso non riuscito' };
const SERVER = { known: 'conosciuto', local: 'rete locale', unknown: 'sconosciuto' };
export const typeOf = (e) => (e.kind === 'delete' ? (inTerminal(e) ? 'command' : 'file') : TYPE[e.kind] ?? 'tool');

// Testo senza colori e codici del terminale; una riga riscritta più volte (avanzamenti) resta com'era alla fine.
export const plain = (s) => String(s ?? '').replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])/g, '').replace(/\r+\n/g, '\n').replace(/^.*\r(?=[^\n])/gm, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');

// Voci scelte, dalla più vecchia. I messaggi compaiono solo se richiesti.
export function select(list, { from = -Infinity, to = Infinity, agent, types, q } = {}) {
  const words = (q ?? '').toLowerCase().split(/\s+/).filter(Boolean); const want = new Set(types?.length ? types : TYPES.filter((t) => t !== 'message')); const out = [];
  for (const e of list) {
    if (e.ts > to || (e.kind === 'process' ? (e.end ?? Infinity) : e.ts) < from || (agent && e.agent !== agent) || !want.has(typeOf(e))) continue;
    if (words.length) { const s = (e.kind === 'process' ? `${e.cmd}\n${e.cwd}\n${e.pid}` : `${e.title}\n${e.detail}\n${e.cwd}\n${e.output}\n${e.net?.ip ?? ''}`).toLowerCase(); if (!words.every((w) => s.includes(w))) continue; }
    out.push(e);
  }
  return out.sort((a, b) => a.ts - b.ts);
}

// Giorni e ore di un elenco in ordine di tempo: dove cominciano e quante voci hanno. Le ore sono [ora, inizio, quante].
export function calendar(list) {
  const days = []; let day = null; let hour = null; let dayEnd = -Infinity; let hourEnd = -Infinity;
  list.forEach(({ ts }, i) => {
    if (ts >= dayEnd) { const d = new Date(ts); const start = d.setHours(0, 0, 0, 0); dayEnd = d.setDate(d.getDate() + 1); hourEnd = -Infinity; days.push(day = { ts: start, from: i, count: 0, hours: [] }); }
    if (ts >= hourEnd) { const d = new Date(ts); const h = d.getHours(); hourEnd = d.setMinutes(60, 0, 0); if (hourEnd <= ts) hourEnd = ts + 1; if (hour && day.hours.at(-1) === hour && hour[0] === h) { /* ora ripetuta al cambio d'orario */ } else day.hours.push(hour = [h, i, 0]); }
    day.count++; hour[2]++;
  });
  return days;
}

const cut = (s, n) => (s.length > n ? [s.slice(0, n), true] : [s, false]);
// Una voce per l'interfaccia: solo l'inizio dei testi lunghi, il resto si carica su richiesta.
export function entry(e, { servers = [], live } = {}) {
  const type = typeOf(e); const common = { id: e.id, ts: e.ts, end: e.end ?? null, agent: e.agent, type, kind: e.kind, cwd: e.cwd };
  if (type === 'process') { const [text, more] = cut(plain(e.cmd), 600); return { ...common, text, more, status: e.end ? 'ok' : live?.has(e.id) ? 'running' : 'unknown', code: e.code ?? null, signal: e.signal ?? null, pid: e.pid }; }
  if (e.net) return { ...common, text: e.title, more: false, status: 'ok', server: serverKind(e.net.host ?? e.net.ip, servers), port: e.net.port, program: e.net.program, pid: e.net.pid };
  const long = /\n… \(troncato, \d+ caratteri\)$/; const shown = type === 'command' || type === 'message'; const [text, more] = cut(plain(shown ? e.detail || e.title : e.deletes.length ? e.deletes.map((d) => d.path).join('\n') : e.title || e.tool), 1500); const [out, rest] = cut(plain(type === 'command' ? e.output.replace(long, '') : ''), 3000);
  return { ...common, text, out, more: more || rest || long.test(e.output) || long.test(e.detail) || (!shown && !!(e.detail || e.output)), status: e.status, guard: e.guard ?? null, why: e.why ?? [], deletes: type === 'command' ? e.deletes.slice(0, 4).map((d) => d.path) : [], deleteCount: e.deletes.length, note: e.note ?? '', sub: !!e.sub, approx: !!e.approx, hosts: e.hosts ?? [] };
}

const two = (n, l = 2) => String(n).padStart(l, '0');
const stamp = (t) => { const d = new Date(t); return `${dayOf(t)} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${two(d.getMilliseconds(), 3)}`; };
const took = (e) => (e.end - e.ts >= 50 ? `${((e.end - e.ts) / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 })} s` : null);
const indent = (s, first, next = first) => s.split('\n').map((l, i) => `${i ? next : first}${l}`).join('\n');
const home = (s) => String(s ?? '').replaceAll(os.homedir(), '~');

function asText(e, full, { servers, live }) {
  const head = `${stamp(e.ts)}  ${NAMES[e.agent] ?? e.agent}  ${VERB[e.kind] ?? 'STRUMENTO'}`;
  if (e.kind === 'process') return `${head}  ${home(plain(e.cmd)).replaceAll('\n', '\n    ')}  (${[`pid ${e.pid}`, took(e), e.signal ? `fermato dal segnale ${e.signal}` : e.code != null ? `uscita ${e.code}` : null, e.end ? null : live.has(e.id) ? 'in corso' : 'fine non registrata'].filter(Boolean).join(', ')})\n`;
  if (e.net) return `${head}  ${e.title}:${e.net.port} da ${e.net.program}, ${SERVER[serverKind(e.net.host ?? e.net.ip, servers)]}${e.net.host ? ` (${e.net.ip})` : ''}\n`;
  const terminal = typeOf(e) === 'command'; const facts = [e.kind === 'message' ? null : `Esito: ${STATUS[e.status] ?? e.status}${took(e) ? ` in ${took(e)}` : ''}`, e.guard && `Controllo: ${GUARD[e.guard] ?? e.guard}${e.why?.length ? ` (${e.why.join('. ')})` : ''}`].filter(Boolean).join('. ');
  const body = plain(full.detail || e.title); const out = plain(full.output).trimEnd();
  return `${head}  ${home(terminal ? e.cwd : e.kind === 'message' ? e.project : e.title)}\n${terminal ? `${indent(body, '  $ ', '    ')}\n` : body && body !== e.title ? `${indent(body, '    ')}\n` : ''}${facts ? `  ${facts}\n` : ''}${full.whole ? '' : '  Il registro dell’IA non c’è più: il testo può essere incompleto.\n'}${out ? `${indent(out, '  | ')}\n` : ''}\n`;
}
function asJson(e, full, { servers, live }) {
  const o = { time: new Date(e.ts).toISOString(), end: e.end ? new Date(e.end).toISOString() : null, agent: e.agent, type: typeOf(e), action: e.kind, cwd: e.cwd };
  if (e.kind === 'process') return { ...o, command: e.cmd, pid: e.pid, ppid: e.ppid, exitCode: e.code, signal: e.signal ?? null, running: live.has(e.id) };
  if (e.net) return { ...o, server: e.net.host, address: e.net.ip, port: e.net.port, program: e.net.program, pid: e.net.pid, known: serverKind(e.net.host ?? e.net.ip, servers) };
  return { ...o, session: e.session, tool: e.tool, title: e.title, text: full.detail, output: plain(full.output), complete: full.whole, status: e.status, guard: e.guard ?? null, reasons: e.why ?? [], reads: e.reads, writes: e.writes, deletes: e.deletes, hosts: e.hosts ?? [] };
}

// Scrive il log su file, un giorno alla volta per non occupare memoria. Il file compare solo quando è completo.
export async function exportLog(file, { collector, journal, running = [], from, to = Date.now(), types, agent, q, format = 'text', servers = [], version = '' }) {
  journal.flush(); const partial = `${file}.${process.pid}.parziale`; const out = fs.createWriteStream(partial, { mode: 0o600 }); const done = finished(out); done.catch(() => {}); const live = new Set(running.map((e) => e.id)); let count = 0;
  const write = async (s) => { if (!out.write(s)) await Promise.race([new Promise((r) => { out.once('drain', r); }), done]); };
  try {
    const rule = { from, to, types, agent, q }; const first = dayOf(Math.max(from, 0)); const last = dayOf(to); const bucket = (e) => { const d = dayOf(e.ts); return d < first ? first : d; };
    const days = new Map(); for (const e of [...select(collector.events.values(), rule), ...select(running, rule)]) { const d = bucket(e); if (!days.has(d)) days.set(d, []); days.get(d).push(e); }
    const stored = new Set(journal.names().map((n) => n.slice(0, 10)).filter((d) => d >= first)); const seen = new Set(live);
    if (format === 'text') await write(`Vision AI ${version}, log del terminale\nPeriodo: dal ${stamp(from > 0 ? from : select(collector.events.values(), rule)[0]?.ts ?? to)} al ${stamp(to)}\nComputer: ${os.type()} ${os.release()}\n${agent || types?.length || q ? `Filtri: ${[agent && (NAMES[agent] ?? agent), types?.join(', '), q && `«${q}»`].filter(Boolean).join('; ')}\n` : ''}I segreti riconosciuti sono sostituiti con [segreto].\n${'='.repeat(78)}\n\n`);
    for (const d of [...new Set([...days.keys(), ...stored])].sort()) {
      const list = days.get(d) ?? []; days.delete(d);
      if (stored.has(d)) for (const x of select(await journal.day(d), rule)) { if (seen.has(x.id)) continue; seen.add(x.id); list.push(x.kind === 'process' && !x.end ? journal.items.get(x.id) ?? x : x); }
      list.sort((a, b) => a.ts - b.ts);
      for (const e of list) { const full = e.from || e.src ? await collector.full(e) : { detail: e.detail ?? '', output: e.output ?? '', whole: true }; await write(format === 'json' ? `${JSON.stringify(asJson(e, full, { servers, live }))}\n` : asText(e, full, { servers, live })); count++; }
      if (d > last && !stored.has(d)) break;
    }
    if (format === 'text') await write(`${'='.repeat(78)}\nFine del log: ${count.toLocaleString('it-IT')} voci.\n`);
    out.end(); await done; const { size } = fs.statSync(partial); fs.renameSync(partial, file); return { count, bytes: size };
  } catch (e) { out.destroy(); await done.catch(() => {}); fs.rmSync(partial, { force: true }); throw e; }
}
