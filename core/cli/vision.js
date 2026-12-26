// Created by anvex2012
// Il comando «vision». Mostra nel terminale gli stessi dati dell'app, a cui li chiede con il canale locale.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { openApp } from '../channel.js';
import { dayOf } from '../journal.js';
import { Screen } from './screen.js';
import { paint, safe, theme } from './text.js';
import { Tui } from './tui.js';
import { MAX, MODES, brief, clock, day, fresh, items, logRow, many, modeText, name, outcome, protectedBy, short, what } from './views.js';

const usage = (m) => Object.assign(new Error(m), { usage: true }); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const COMMANDS = ['apri', 'stato', 'log', 'processi', 'rete', 'modalita', 'protezione', 'scarica', 'versione', 'aiuto'];
const TYPE = { comandi: 'command', file: 'file', processi: 'process', rete: 'net', strumenti: 'tool', messaggi: 'message' }; const FROM = { claude: 'claude', codex: 'codex', copilot: 'copilot', cursor: 'cursor', terminale: 'terminal', disco: 'disk' };
const OPTIONS = { segui: { type: 'boolean', short: 'f' }, righe: { type: 'string', short: 'n' }, tipo: { type: 'string', short: 't' }, origine: { type: 'string', short: 'o' }, giorni: { type: 'string', short: 'g' }, tutto: { type: 'boolean' }, completo: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } };
const HELP = `Vision AI nel terminale

  vision                        apre la schermata interattiva
  vision stato                  protezione, attività di oggi e IA in esecuzione
  vision log [parole]           ultime voci del log, anche filtrate per parole
  vision processi               programmi avviati dalle IA
  vision rete                   server a cui si collegano
  vision modalita [nome]        mostra o cambia: manuale, automatica, completo
  vision protezione [ia] [accendi|spegni]
  vision scarica [file]         salva il log degli ultimi 7 giorni

Opzioni
  -f, --segui          log: resta aperto e mostra le novità
  -n, --righe N        log e rete: quante voci (40)
  -t, --tipo T         log: comandi, file, processi, rete, strumenti, messaggi
  -o, --origine O      log: claude, codex, copilot, cursor, terminale, disco
      --completo       log: comandi e risultati interi delle ultime 24 ore
  -g, --giorni N       scarica e log --completo: quanti giorni
      --tutto          scarica: tutto lo storico
      --json           dati per altri programmi

Per ridurre la protezione serve sempre la conferma nella finestra di Vision AI.
`;

export const modeName = (s) => { const t = s.toLowerCase().replace(/[\s-]+/g, ' ').trim(); return /^manual[ei]?$/.test(t) ? 'manual' : /^automatic[ao]$/.test(t) ? 'auto' : /^(accesso )?completo$/.test(t) ? 'full' : null; };
export function parse(argv) {
  let v; try { v = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true }); } catch (e) { throw usage(e.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ? `Opzione sconosciuta: ${/'([^']+)'/.exec(e.message)?.[1]}` : 'Opzione scritta male.'); }
  const o = { ...v.values }; let [first = 'apri', ...words] = v.positionals; const cmd = first.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, ''); if (o.help) return { name: 'aiuto', words: [], o: {} }; if (o.version) return { name: 'versione', words: [], o: {} };
  if (!COMMANDS.includes(cmd)) throw usage(`Comando sconosciuto: ${safe(first)}`);
  for (const k of ['righe', 'giorni']) if (o[k] !== undefined) { const n = Number(o[k]); if (!Number.isInteger(n) || n < 1) throw usage(`--${k} vuole un numero, per esempio 7.`); o[k] = n; }
  for (const [k, l] of [['tipo', TYPE], ['origine', FROM]]) if (o[k] !== undefined) { if (!Object.hasOwn(l, o[k].toLowerCase())) throw usage(`--${k} può essere: ${Object.keys(l).join(', ')}.`); o[k] = l[o[k].toLowerCase()]; }
  return { name: cmd, words, o };
}

const TTY = !!process.stdout.isTTY; const depth = () => (!TTY ? 0 : !process.env.NO_COLOR && /^(truecolor|24bit)$/i.test(process.env.COLORTERM ?? '') ? 24 : process.stdout.getColorDepth?.() ?? 1); const write = async (s) => { if (!process.stdout.write(s)) await new Promise((r) => { process.stdout.once('drain', r); }); };
const show = async (rows) => { const look = theme({ depth: depth() }); const w = TTY ? Math.min(MAX, process.stdout.columns || 80) : 0; for (const r of rows) await write(`${paint(r, w, look).trimEnd()}\n`); };
const pair = (k, v, style) => [[`  ${k.padEnd(20)}`, 'mute'], [safe(v), style]];

// Copia il log preparato dall'app dove vuole l'utente. Non sostituisce mai un file che esiste già.
async function download(link, { days = 7, json = false, file, ...rest }) {
  const now = new Date(); const ext = json ? 'jsonl' : 'txt'; const dir = path.join(os.homedir(), 'Downloads'); const base = path.join(fs.existsSync(dir) ? dir : process.cwd(), `Vision AI log ${dayOf(now)} ${clock(now).slice(0, 5).replace(':', '.')}`); if (file && fs.existsSync(file)) throw new Error(`${short(path.resolve(file))} esiste già: scegli un altro nome.`);
  const r = await link.call('export', { from: days ? now - days * 864e5 : 0, format: json ? 'json' : 'text', ...rest });
  try { for (let i = 1; ; i++) { const to = path.resolve(file ?? `${base}${i > 1 ? ` ${i}` : ''}.${ext}`); try { fs.copyFileSync(r.file, to, fs.constants.COPYFILE_EXCL); fs.chmodSync(to, 0o600); return { file: to, count: r.count, bytes: r.bytes }; } catch (e) { if (e.code !== 'EEXIST') throw new Error(`Non riesco a scrivere ${short(to)}: ${e.code}`); if (file) throw new Error(`${short(to)} esiste già: scegli un altro nome.`); } } } finally { fs.rmSync(r.file, { force: true }); }
}
const told = (r) => `Salvate ${many(r.count, 'voce', 'voci')} in ${short(r.file)} (${r.bytes > 1e6 ? `${(r.bytes / 1e6).toLocaleString('it-IT', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(r.bytes / 1e3))} KB`}).`;

const RUN = {
  async stato(link, _w, o) {
    const [v, g] = await Promise.all([link.call('overview'), link.call('guard')]); if (o.json) { await write(`${JSON.stringify({ version: link.version, mode: g.mode, protected: protectedBy(g).map((a) => a.agent), today: v.today, hours: v.hours, running: v.processes })}\n`); return; }
    const [mode, style] = modeText(g); const on = protectedBy(g).map((a) => name(a.agent)); const off = g.agents.filter((a) => a.present && !(a.on && a.installed)).map((a) => name(a.agent)); const t = v.today; const l = new Intl.ListFormat('it');
    await show([[['Vision AI', 'bold'], [`  ${safe(link.version)}`, 'mute']], [], pair('Protezione', mode, style), ...(on.length ? [pair('IA protette', l.format(on))] : []), ...(off.length ? [pair('Non protette', l.format(off), 'amber')] : []), pair('Oggi', `${many(t.actions, 'azione', 'azioni')}, ${many(t.commands, 'comando', 'comandi')}`), pair('Cancellazioni', String(t.deletes), t.deletes ? 'red' : ''), pair('Bloccate', String(t.denied), t.denied ? 'amber' : ''), pair('Server sconosciuti', String(t.unknown), t.unknown ? 'amber' : ''), [], [['In esecuzione ora', 'bold']], ...(v.processes.length ? v.processes.map((p) => pair(name(p.agent), `${short(p.cwd ?? '')}${p.children ? `, ${many(p.children, 'processo', 'processi')}` : ''}`)) : [[['  Nessuna IA in esecuzione.', 'mute']]])]);
  },
  async log(link, words, o) {
    const q = { types: o.tipo ? [o.tipo] : undefined, agent: o.origine, q: words.join(' ') || undefined };
    if (o.completo) { const r = await link.call('export', { ...q, from: Date.now() - (o.giorni ?? 1) * 864e5, format: o.json ? 'json' : 'text' }); try { for await (const l of createInterface({ input: fs.createReadStream(r.file), crlfDelay: Infinity })) await write(`${o.json ? l : safe(l)}\n`); } finally { fs.rmSync(r.file, { force: true }); } return; }
    let last = null; let who = null; const seen = new Map();
    const print = async (l) => {
      if (o.json) { for (const e of l) await write(`${JSON.stringify(e)}\n`); return; }
      if (!TTY) { for (const e of l) { const [s] = outcome(e); await write(`${dayOf(e.ts)} ${clock(e.ts)}  ${name(e.agent)}  ${what(e, 1e6).map(([t]) => t).join('')}${s ? `  ${s}` : ''}\n`); } return; }
      const w = Math.min(MAX, process.stdout.columns || 80); for (const e of l) { const d = day(e.ts); if (d !== last) { await show([...(last ? [[]] : []), [['  '], [d, 'bold']]]); who = null; } last = d; await show([logRow(e, w, false, e.agent !== who)]); who = e.agent; }
    };
    const { entries } = await link.call('log', { ...q, limit: o.righe ?? 40 }); for (const e of entries) seen.set(e.id, e.status); await print(entries); if (!entries.length && !o.segui) process.stderr.write('Nessuna voce trovata.\n'); if (!o.segui) return;
    // Una voce già mostrata ricompare solo quando finisce.
    let since = entries.at(-1)?.ts ?? Date.now(); const open = new Map(entries.filter((e) => e.status === 'running').map((e) => [e.id, e.ts])); let busy = false; let again = false;
    await new Promise((ok, no) => {
      const more = async () => { if (busy) { again = true; return; } busy = true; try { do { again = false; const r = await link.call('log', { ...q, limit: 1000, from: Math.min(since, ...open.values()) - 5000 }); const l = r.entries.filter((e) => (seen.has(e.id) ? open.has(e.id) && e.status !== 'running' : e.ts >= since - 5000)); for (const e of l) { seen.set(e.id, e.status); if (e.status === 'running') open.set(e.id, e.ts); else open.delete(e.id); since = Math.max(since, e.ts); } await print(l); await wait(150); } while (again); } catch (e) { no(e); } busy = false; };
      link.onNews = more; link.onClose = () => no(new Error('Vision AI è stata chiusa.')); void ok;
    });
  },
  rete: (link, words, o) => RUN.log(link, words, { ...o, tipo: 'net' }),
  async processi(link, _w, o) {
    const p = await link.call('processes'); if (o.json) { await write(`${JSON.stringify(p)}\n`); return; } const s = { ...fresh(), view: 'process', data: { processes: { ...p, ended: [] } } }; const l = items(s); if (!l.length) { await show([[['Nessuna IA in esecuzione.', 'mute']]]); return; }
    await show(l.map((x) => (x.head ? [[x.head, 'bold']] : x.group ? [[name(x.agent), 'bold'], [`  ${safe(short(x.cwd ?? ''))}  pid ${x.pid}`, 'mute']] : [['  '.repeat(Math.min(x.depth ?? 0, 6) + 1)], [safe(brief(x.cmd).split('\n')[0])], [`  pid ${x.pid}, da ${x.elapsed}`, 'mute']])));
  },
  async modalita(link, words) {
    const g = await link.call('guard'); const off = protectedBy(g).length ? '' : ' La protezione però è spenta: accendila con «vision protezione claude accendi».'; if (!words.length) { process.stdout.write(`${MODES[g.mode][0]}. ${MODES[g.mode][1]}.${off}\n`); return; }
    const mode = modeName(words.join(' ')); if (!mode) throw usage('Le modalità sono: manuale, automatica, completo.'); await protect(link, { mode }, `Modalità: ${MODES[mode][0]}.${off}`);
  },
  async protezione(link, [who, verb]) {
    const g = await link.call('guard'); if (!who) { await show([pair('Modalità', ...modeText(g)), ...g.agents.map((a) => pair(name(a.agent), !a.present ? 'Non installato' : a.on && a.installed ? 'Attiva' : 'Spenta', !a.present ? 'mute' : a.on ? 'green' : 'red'))]); return; }
    const a = g.agents.find((x) => x.agent === who.toLowerCase()); const on = { accendi: true, attiva: true, spegni: false }[verb?.toLowerCase()]; if (!a || on === undefined) throw usage(`Scrivi per esempio: vision protezione claude accendi. Le IA sono: ${g.agents.map((x) => x.agent).join(', ')}.`); if (on && !a.present) throw new Error(`${name(a.agent)} non è installato su questo computer.`);
    await protect(link, { agents: { [a.agent]: on } }, `${name(a.agent)}: protezione ${on ? 'attiva' : 'spenta'}.`);
  },
  async scarica(link, [file, ...more], o) { if (more.length) throw usage('Se il nome del file ha spazi, scrivilo tra virgolette.'); process.stdout.write(`${told(await download(link, { file, json: o.json, days: o.tutto ? 0 : o.giorni ?? 7, types: o.tipo ? [o.tipo] : undefined, agent: o.origine }))}\n`); },
  async versione(link) { process.stdout.write(`Vision AI ${safe(link.version)}\n`); },
};
async function protect(link, change, done) { process.stderr.write('Se compare la finestra di conferma, rispondi lì.\n'); const r = await link.call('protect', change); if (!r.changed || r.message) throw new Error(r.message ?? 'Protezione non modificata.'); process.stdout.write(`${done}\n`); }

async function reach() {
  let started = false; let link; try { link = await openApp(os.homedir(), { onStart: () => { started = true; if (process.stderr.isTTY) process.stderr.write('Avvio Vision AI…\n'); } }); } catch (e) { throw new Error(e.code === 'OLD' ? 'È aperta una versione precedente di Vision AI. Esci dal suo menu e apri quella nuova.' : 'Non riesco ad aprire Vision AI. Aprila a mano e riprova.'); }
  for (let i = 0; started && i < 100 && !(await link.call('overview')).ready; i++) await wait(200); return link;
}
async function interactive() {
  const link = await reach(); const deep = depth(); const fg = /(\d+)$/.exec(process.env.COLORFGBG ?? '')?.[1]; const look = (dark) => theme({ depth: deep, dark }); let ui;
  ui = new Tui({ link, screen: new Screen({ grow: process.env.VISION_WINDOW === '1' }), theme: look(fg === undefined ? undefined : +fg < 7 || +fg === 8), retheme: look, save: async (o) => told(await download(ui.link, o)), reopen: reach });
  for (const s of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(s, () => ui.stop()); process.on('exit', () => ui.stop()); ui.start(); await ui.done;
}
export async function main(argv) {
  const { name: cmd, words, o } = parse(argv); if (cmd === 'aiuto') { await write(HELP); return; }
  if (cmd === 'apri' && TTY && process.stdin.isTTY) { await interactive(); return; }
  const link = await reach(); try { await RUN[cmd === 'apri' ? 'stato' : cmd](link, words, o); } finally { link.close(); }
}
if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
  process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); throw e; });
  try { await main(process.argv.slice(2)); } catch (e) { process.stderr.write(`${safe(e.message)}${e.usage ? '\nPer l’elenco dei comandi: vision aiuto' : ''}\n`); process.exitCode = e.usage ? 2 : 1; }
  if (process.exitCode === undefined) process.exitCode = 0;
}
