// Created by anvex2012
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { address, connect, openApp, serve } from '../core/channel.js';
import { commandState, installCommand, removeCommand } from '../core/command.js';
import { deployRuntime, readConfig, writeConfig } from '../core/guard.js';
import { buildTree } from '../core/processes.js';
import { Service } from '../core/service.js';
import { fit, safe, spansWidth, theme, paint, width } from '../core/cli/text.js';
import { MAX, VIEWS, brief, frame, fresh, lead } from '../core/cli/views.js';
import { Screen } from '../core/cli/screen.js';
import { Tui } from '../core/cli/tui.js';
import { modeName, parse } from '../core/cli/vision.js';

const tmp = (t) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'term-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const put = (f, ...l) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, l.map((x) => `${JSON.stringify(x)}\n`).join('')); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const WIN = process.platform === 'win32';
const until = async (f, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(20)) { const v = await f(); if (v) return v; } throw new Error('tempo scaduto'); };
const iso = (ago = 0) => new Date(Date.now() - ago).toISOString();
const seed = (home) => put(path.join(home, '.claude/projects/p/s.jsonl'),
  { type: 'assistant', sessionId: 's', cwd: '/w', timestamp: iso(5000), message: { content: [{ type: 'tool_use', id: '1', name: 'Bash', input: { command: 'npm test\necho due' } }] } },
  { type: 'user', sessionId: 's', timestamp: iso(4000), message: { content: [{ type: 'tool_result', tool_use_id: '1', content: 'tutto bene\nriga 2' }] } });
const service = async (t, home, ask = async () => 'deny') => { const s = new Service({ home, nativeDir: '/nessuno', ask, app: {}, version: '9.9.9' }); await s.journal.load(); await s.collector.tick(); s.server = await serve(home, ask, s.terminal); t.after(() => s.close()); return s; };

// --- canale

test('canale: il terminale legge i dati e riceve le novità', async (t) => {
  const home = tmp(t); seed(home); const s = await service(t, home); const l = await connect(home); t.after(() => l.close()); const news = []; l.onNews = (n) => news.push(n);
  assert.equal(l.version, '9.9.9'); assert.equal((await l.call('log', { types: ['command'] })).entries[0].text, 'npm test\necho due'); assert.equal((await l.call('overview')).hours.length, 24);
  const [a, b] = await Promise.all([l.call('guard'), l.call('processes')]); assert.equal(a.mode, 'auto'); assert.deepEqual(b.agents, []);
  s.emit('change'); s.emit('log'); await until(() => news.includes('change') && news.includes('log'));
  for (const n of ['kill', 'setGuard', 'testAlert', 'constructor', 'check']) await assert.rejects(l.call(n, {}), /non disponibile/); // solo ciò che serve al terminale
  let closed = false; l.onClose = () => { closed = true; }; s.close(); await until(() => closed); await assert.rejects(l.call('guard'), /chius/); assert.equal(s.listenerCount('log'), 0);
});
test('canale: senza il segreto non si entra, e nessun avviso compare', async (t) => {
  const home = tmp(t); let asked = 0; await service(t, home, async () => { asked++; return 'allow'; }); const other = tmp(t); fs.mkdirSync(path.join(other, '.vision-ai')); fs.writeFileSync(path.join(other, '.vision-ai/segreto'), Buffer.alloc(32));
  const raw = net.connect(address(home)); raw.on('error', () => {}); let got = ''; raw.on('data', (d) => { got += d; }); raw.write(`${JSON.stringify({ nonce: 'a', body: '{}', mac: 'f'.repeat(64) })}\n`); await new Promise((r) => raw.on('close', r)); assert.equal(got, '');
  assert.equal(asked, 0); await assert.rejects(connect(other)); await assert.rejects(connect(tmp(t)), (e) => e.code !== 'OLD');
});
test('canale: un’app precedente viene riconosciuta', { skip: WIN }, async (t) => {
  const home = tmp(t); fs.mkdirSync(path.join(home, '.vision-ai')); fs.writeFileSync(path.join(home, '.vision-ai/segreto'), Buffer.alloc(32)); const s = net.createServer((c) => { c.on('error', () => {}); c.on('data', () => c.destroy()); }); await new Promise((r) => s.listen(address(home), r)); t.after(() => s.close());
  await assert.rejects(connect(home), { code: 'OLD' }); await assert.rejects(openApp(home, { start: () => assert.fail('non deve avviarla') }), { code: 'OLD' });
});
test('canale: se l’app è chiusa la avvia una volta sola', async (t) => {
  const home = tmp(t); let starts = 0; const l = await openApp(home, { start: () => { starts++; setTimeout(() => service(t, home), 300); }, patience: 5000 }); assert.equal(starts, 1); assert.equal(l.version, '9.9.9'); l.close();
  await assert.rejects(openApp(tmp(t), { start: () => { throw new Error('manca'); } })); await assert.rejects(openApp(tmp(t), { start: () => {}, patience: 300 }));
});

// --- protezione: dal terminale non si aggira la finestra

test('terminale: ridurre la protezione passa sempre dalla finestra dell’app', async (t) => {
  const home = tmp(t); const asked = []; let answer = 'deny'; const s = await service(t, home, async (r) => { asked.push(r); return answer; }); s.deploy = () => {}; const agents = { claude: true, codex: false, copilot: false, cursor: false }; writeConfig({ mode: 'auto', agents }, home);
  const l = await connect(home); t.after(() => l.close());
  assert.equal((await l.call('protect', { mode: 'full' })).changed, false); assert.equal(readConfig(home).mode, 'auto'); assert.equal(asked.length, 1); assert.match(asked[0].reasons.join(' '), /terminale/);
  assert.equal((await l.call('protect', { agents: { claude: false } })).changed, false); assert.equal(readConfig(home).agents.claude, true); assert.equal(asked.length, 2);
  await l.call('protect', { mode: 'manual', servers: ['strano.dev'] }); assert.equal(readConfig(home).mode, 'manual'); assert.deepEqual(readConfig(home).servers, []); assert.equal(asked.length, 2); // più severa: nessuna domanda; i server non si toccano da qui
  answer = 'allow'; assert.equal((await l.call('protect', { mode: 'full' })).changed, true); assert.equal(readConfig(home).mode, 'full');
});
test('terminale: il log scaricato è un file privato nella cartella di Vision AI', async (t) => {
  const home = tmp(t); seed(home); await service(t, home); const l = await connect(home); t.after(() => l.close());
  const r = await l.call('export', { file: '/etc/x', from: 0 }); assert.equal(path.dirname(r.file), path.join(home, '.vision-ai')); assert.equal(r.count, 1); assert.match(fs.readFileSync(r.file, 'utf8'), /Vision AI 9\.9\.9[^]*npm test[^]*tutto bene/); if (!WIN) assert.equal(fs.statSync(r.file).mode & 0o777, 0o600);
});

// --- testo

test('testo: i dati delle IA non possono comandare il terminale', () => {
  for (const x of ['\u001b[2J', '\u001b]0;titolo\u0007', '\u009b31m', '\u001b]52;c;aGk=\u001b\\', '\u202e', '\u200b', '\u0007', '\r', '\u2028']) assert.doesNotMatch(safe(`a${x}b`), /[\u0000-\u001f\u007f-\u009f\u200b\u202e\u2028]/, JSON.stringify(x));
  assert.equal(safe('a\n\tb'), 'a  b'); assert.equal(safe(null), ''); assert.equal(safe('perché è così — 日本'), 'perché è così — 日本');
});
test('testo: larghezza sullo schermo e taglio', () => {
  for (const [s, n] of [['abc', 3], ['perché', 6], ['perche\u0301', 6], ['日本', 4], ['👍🏽', 2], ['👨‍👩‍👧', 2], ['❤️', 2], ['…', 1], ['▁█', 2], ['✓', 1], ['', 0]]) assert.equal(width(s), n, s);
  assert.equal(fit('abcdef', 4), 'abc…'); assert.equal(fit('日本語', 4), '日… '); assert.equal(fit('ab', 4), 'ab  '); assert.equal(fit('ab', 4, 'right'), '  ab'); assert.equal(fit('/a/b/file.js', 8, 'path'), '…file.js'); assert.equal(fit('abc', 0), '');
});
test('testo: colori secondo il terminale', () => {
  const line = [['a', 'blue bold'], ['b']]; const plain = (o) => paint(line, 4, theme(o));
  assert.equal(plain({ depth: 0 }), 'ab  '); assert.match(plain({ depth: 24, dark: true }), /38;2;94;165;255/); assert.match(plain({ depth: 24, dark: false }), /38;2;10;99;216/); assert.match(plain({ depth: 8, dark: true }), /38;5;\d+/); assert.match(plain({ depth: 4 }), /\[(1;)?34/); assert.match(plain({ depth: 24 }), /\[34/); // sfondo non noto: colori scelti dal terminale
});

// --- schermate

const nasty = '\u001b[2Jrm -rf / 日本語 👨‍👩‍👧 \u202e'.repeat(12);
const entry = (i, o = {}) => ({ id: `e${i}`, ts: Date.now() - (400 - i) * 1000, end: Date.now(), agent: ['claude', 'codex', 'terminal'][i % 3], type: 'command', kind: 'command', cwd: '/Users/x/Coding/app', text: i % 5 ? `npm run prova-${i}\nseconda` : nasty, out: 'ok', more: false, status: ['ok', 'error', 'denied', 'running', 'unknown'][i % 5], deletes: i % 7 ? [] : ['/w/a'], deleteCount: i % 7 ? 0 : 1, hosts: [], why: [], ...o });
const kid = (pid, depth) => ({ pid, ppid: 1, start: 'a', depth, elapsed: '01:02', cpu: 12.5, mem: 3e8, cmd: `node ${nasty}`, cwd: '/w' });
const DATA = {
  overview: { ready: true, live: true, total: 9, first: 1, hours: Array.from({ length: 24 }, (_, i) => (i % 6 ? i * 9 : 0)), processes: [{ pid: 1, agent: 'claude', cwd: '/Users/x/Coding/app', children: 12 }, { pid: 2, agent: 'codex', cwd: nasty, children: 0 }], running: [], alerts: [{ id: 'a', ts: Date.now(), agent: 'claude', kind: 'delete', status: 'ok', title: nasty, deletes: [{ path: nasty }], deleteCount: 3 }, { id: 'n', ts: Date.now(), agent: 'codex', kind: 'net', status: 'ok', title: 'strano.dev', deletes: [], deleteCount: 0 }], today: { actions: 12345, commands: 6789, deletes: 14, denied: 2, unknown: 3 }, guard: { mode: 'auto', agents: [] } },
  log: { entries: Array.from({ length: 300 }, (_, i) => entry(i)), total: 9446, newer: 0, first: Date.now() - 4e9, live: true, ready: true },
  net: { entries: [entry(1, { type: 'net', kind: 'net', text: nasty, port: 443, program: 'curl', server: 'unknown' }), entry(2, { type: 'net', kind: 'web', text: 'cerca' })], total: 2, newer: 0, first: 1, live: true, ready: true },
  processes: { agents: [{ ...kid(5, 0), agent: 'claude', cwd: '/w', children: Array.from({ length: 80 }, (_, i) => kid(i + 10, i % 4)) }], orphans: [{ ...kid(9, 0), agent: 'codex' }], ended: [{ pid: 3, agent: 'claude', cmd: 'ls', ts: Date.now() - 900, end: Date.now(), code: 1 }], error: null },
  guard: { mode: 'auto', servers: [], agents: ['claude', 'codex', 'copilot', 'cursor'].map((agent, i) => ({ agent, on: i > 0, installed: i > 0, current: true, present: i < 3, file: '/x' })), decisions: [{ id: 'd', ts: Date.now(), agent: 'codex', title: nasty, tool: 'Bash', reasons: [], answer: 'deny' }] },
};
const state = (view, o = {}) => ({ ...fresh(), view, version: '9.9.9', data: DATA, ...o });
const texts = (l) => l.map((r) => r.map((s) => s[0]).join(''));

test('schermate: ogni riga sta nella finestra, a qualsiasi misura e con dati ostili', () => {
  for (const [cols, rows] of [[64, 16], [80, 24], [120, 40], [241, 69]]) for (const [view] of VIEWS) for (const o of [{}, { help: true }, { saving: true }, { input: nasty }, { message: nasty }, { data: {} }, { offline: true }, { detail: { entry: entry(5), full: { detail: nasty, output: `${nasty}\n`.repeat(200), whole: false }, top: 0 } }]) {
    const f = frame(state(view, o), cols, rows); assert.equal(f.length, rows, `${view} ${cols}x${rows} ${Object.keys(o)}`);
    for (const r of f) { assert.ok(spansWidth(r) <= cols, `${view} ${cols}: ${spansWidth(r)} ${JSON.stringify(texts([r])[0])}`); assert.doesNotMatch(texts([r])[0], /[\u0000-\u001f\u007f-\u009f\u200b\u202a-\u202e]/); assert.equal(width(paint(r, cols, theme({ depth: 0 }))), cols); }
  }
  assert.match(texts(frame(state('home'), 40, 8)).join('\n'), /Allarga la finestra/); assert.equal(frame(state('home'), 40, 8).length, 8);
});
test('schermate: dicono le cose giuste', () => {
  const see = (v, o) => texts(frame(state(v, o), 110, 40)).join('\n');
  const home = see('home'); for (const x of [/12\.345/, /azioni oggi/, /Claude Code +app +In attesa/, /Server sconosciuto +strano\.dev/, /Automatica/, /picco 207 alle/, /Protette +Codex, Copilot/, /Non protette +Claude Code/]) assert.match(home, x);
  const log = see('log'); for (const x of [/npm run prova-299/, /Dal vivo/, /9\.446 voci/, /Terminale/, /In corso/, /Bloccata/]) assert.match(log, x); assert.doesNotMatch(log, /prova-12\b/); assert.match(log, /^ {2}(Oggi|Ieri) .*Dal vivo/m); // il giorno si legge anche scorrendo
  assert.match(texts(frame(state('home', { saving: true }), 80, 24)).join('\n'), /prima di condividerlo\./); assert.match(see('process', { data: { ...DATA, processes: { ...DATA.processes, agents: [{ ...DATA.processes.agents[0], children: [{ ...kid(7, 0), cmd: "/bin/zsh -c source /Users/x/.claude/shell-snapshots/snapshot-zsh-1-a.sh 2>/dev/null || true && setopt NO_EXTENDED_GLOB 2>/dev/null || true && eval 'git log' < /dev/null && pwd -P >| /tmp/claude-1-cwd" }] }] } } }), /zsh: git log/);
  const net = see('log', { data: { ...DATA, log: DATA.net }, filter: { type: 'net', agent: null, q: 'dev' } }); for (const x of [/:443 da curl/, /Sconosciuto/, /Rete/, /«dev»/]) assert.match(net, x); assert.match(see('process'), /12,5 %/); assert.match(see('process'), /300 MB/);
  const guard = see('guard'); for (const x of [/Manuale/, /Automatica/, /Accesso completo/, /Claude Code +Spenta/, /Codex +Attiva/, /Negata/]) assert.match(guard, x); assert.doesNotMatch(guard, /Libera/i);
  assert.match(see('guard', { data: { ...DATA, guard: { ...DATA.guard, agents: DATA.guard.agents.map((a) => ({ ...a, on: false, installed: false })) } } }), /Protezione spenta/);
});

test('schermate: semplici anche in una finestra enorme', () => {
  const rows = frame(state('log'), 241, 69); const l = rows.map((r) => paint(r, 241, theme({ depth: 0 }))); const side = Math.floor((241 - MAX) / 2);
  for (const x of l) { assert.equal(width(x), 241); assert.ok(x.startsWith(' '.repeat(side)) && x.endsWith(' '.repeat(241 - side - MAX)), x); } // colonna centrata
  const back = paint(rows.find((r) => r.back), 241, theme({ depth: 24, dark: true })); assert.ok(back.startsWith(' '.repeat(side)), 'la riga scelta non esce dalla colonna');
  assert.deepEqual(VIEWS.map(([, n]) => n), ['Panoramica', 'Log', 'Processi', 'Protezione']);
  const same = { ...DATA.log, entries: [1, 2, 3, 4].map((i) => entry(i, { agent: i < 4 ? 'claude' : 'terminal', text: `c${i}` })) }; const t = texts(frame(state('log', { data: { ...DATA, log: same } }), 100, 30)).join('\n'); assert.equal(t.match(/Claude Code/g).length, 1); assert.match(t, /Terminale +\$ c4/); // l'origine si scrive solo quando cambia
});
test('comandi: il riassunto comincia da ciò che conta', () => {
  for (const [s, r] of [['S=/tmp/a && python3 x.py', 'python3 x.py'], ['A=1; B="due tre"\nrm -rf x', 'rm -rf x'], ['S=$(rm -rf x) && ls', 'S=$(rm -rf x) && ls'], ['A=1 npm test', 'A=1 npm test'], ['S=/tmp/a', 'S=/tmp/a'], ['git status', 'git status'], ['A=`rm x`; ls', 'A=`rm x`; ls'], ['H=$S/home2 && B="$H/x y"; rm -f $H', 'rm -f $H'], ['A=${B:-$(rm x)}; ls', 'A=${B:-$(rm x)}; ls']]) assert.equal(lead(s), r, s); // un comando nascosto in un'assegnazione resta visibile
});
test('processi: il nome del programma si accorcia solo se è in una cartella nota', () => {
  for (const [s, r] of [['/bin/ls -la', 'ls -la'], ['/usr/bin/git status', 'git status'], ['/opt/homebrew/bin/git log', 'git log'], ['/opt/homebrew/Cellar/python@3.15/3.15.3/Frameworks/Python.framework/Versions/3.15/Resources/Python.app/Contents/MacOS/Python a.py', 'Python a.py'], ['/Users/x/.nvm/versions/node/v22.1.0/bin/node a.js', 'node a.js'], ['/tmp/strano/git status', '/tmp/strano/git status'], ['/Users/x/bin/node a', '~/bin/node a'], ['/bin/../tmp/git', '/bin/../tmp/git'], ['zsh: S=/tmp/a && npm test', 'zsh: npm test'], ['node a.js', 'node a.js']]) assert.equal(brief(s), r, s);
  const long = 'x'.repeat(4000); const [a] = buildTree([{ pid: 1, ppid: 0, exe: '/x/claude', argv0: 'claude', cmd: 'claude', start: 'a' }, { pid: 2, ppid: 1, start: 'b', exe: '/bin/zsh', cmd: `/bin/zsh -c source /Users/x/.claude/shell-snapshots/snapshot-zsh-1-a.sh 2>/dev/null || true && setopt NO_EXTENDED_GLOB 2>/dev/null || true && eval 'echo ${long}' < /dev/null && pwd -P >| /tmp/claude-1-cwd` }]); assert.match(a.children[0].cmd, /^zsh: echo x+/); // anche se il comando è lungo
});
test('panoramica: righe uguali una volta sola, cancellazioni multiple in breve', () => {
  const p = DATA.overview.processes[0]; const o = { ...DATA.overview, processes: [p, { ...p, pid: 8 }, { ...p, pid: 9, cwd: '/w/altro' }], alerts: [{ id: 'm', ts: Date.now(), agent: 'claude', kind: 'delete', status: 'ok', title: 'rm', deletes: [{ path: '/w/primo' }, { path: '/w/secondo' }], deleteCount: 13 }] };
  const t = texts(frame(state('home', { data: { ...DATA, overview: o } }), 110, 40)).join('\n'); assert.equal(t.match(/Claude Code +app/g).length, 1); assert.match(t, /\/w\/primo {2}e altri 12/); assert.doesNotMatch(t, /secondo/);
});
test('panoramica: i file temporanei cancellati non sono da controllare', async (t) => {
  const home = tmp(t); const del = (id, p) => ({ type: 'assistant', sessionId: 's', cwd: '/w', timestamp: iso(1000), message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: `rm ${p}` } }] } }); put(path.join(home, '.claude/projects/p/s.jsonl'), del('1', '/tmp/x/a'), del('2', '/w/importante.txt'), del('3', '/tmp/x/b /w/altro.txt'));
  const o = (await service(t, home)).call('overview'); assert.deepEqual(o.alerts.map((e) => e.id).sort(), ['claude:2', 'claude:3']); assert.equal(o.today.deletes, 3); // il conto resta completo
});

// --- schermo e tasti

const fakeTty = () => { const input = new PassThrough(); input.isTTY = true; input.setRawMode = (v) => { input.raw = v; }; const output = new PassThrough(); output.isTTY = true; output.columns = 100; output.rows = 30; output.text = ''; output.on('data', (d) => { output.text += d; }); return { input, output }; };
test('schermo: ridisegna solo ciò che cambia e lascia il terminale com’era', async () => {
  const { input, output } = fakeTty(); const s = new Screen({ input, output }); s.open(); assert.ok(input.raw); s.draw(['uno', 'due']); await wait(5); output.text = ''; s.draw(['uno', 'tre']); await wait(5); assert.match(output.text, /tre/); assert.doesNotMatch(output.text, /uno/);
  output.text = ''; s.draw(['uno', 'tre']); await wait(5); assert.equal(output.text, ''); s.close(); s.close(); await wait(5); assert.equal(input.raw, false); for (const x of ['\u001b[?1049l', '\u001b[?25h', '\u001b[?7h', '\u001b[0m']) assert.equal(output.text.split(x).length, 2, JSON.stringify(x));
});
const start = async (t, calls = []) => {
  const tty = fakeTty(); const full = { detail: 'npm run prova\nseconda', output: 'RISULTATO INTERO', whole: true };
  const link = { version: '9.9.9', close() {}, call: async (name, args) => { calls.push([name, args]); if (name === 'protect') return { changed: false, message: 'Protezione non modificata.' }; if (name === 'logFull') return full; if (name === 'log') { return { ...DATA.log, newer: args.until ? 7 : 0 }; } return DATA[name]; } };
  const ui = new Tui({ link, screen: new Screen(tty), theme: theme({ depth: 0 }), save: async (o) => { calls.push(['save', o]); return 'Salvato in ~/Downloads/x.txt'; } }); t.after(() => ui.stop()); ui.start(); await until(() => ui.state.data.overview);
  const key = async (...k) => { for (const x of k) { tty.input.write(x); await wait(15); } }; const see = () => texts(frame(ui.state, 100, 30)).join('\n'); return { ui, tty, key, see, calls };
};
const UP = '\u001b[A'; const DOWN = '\u001b[B'; const ESC = '\u001b';
test('tasti: sezioni, pausa, dettaglio, ricerca e uscita', async (t) => {
  const { ui, key, see, calls } = await start(t); assert.match(see(), /Panoramica/);
  await key('2'); await until(() => ui.state.data.log); assert.match(see(), /Dal vivo/); await key(UP, UP, UP); assert.match(see(), /In pausa/); await until(() => /7 nuove/.test(see())); const row = ui.selected().id; ui.news('log'); await wait(400); assert.equal(ui.selected().id, row); // chi legge resta dov'è
  await key('\r'); await until(() => /RISULTATO INTERO/.test(see())); await key(ESC); await until(() => !/RISULTATO INTERO/.test(see())); await key('G'); assert.match(see(), /Dal vivo/);
  await key('/', 'n', 'q', '3', '\r'); assert.equal(ui.state.filter.q, 'nq3'); assert.equal(ui.state.view, 'log'); await until(() => calls.some(([n, a]) => n === 'log' && a.q === 'nq3')); await key(ESC); await until(() => !ui.state.filter.q);
  await key('f'); await until(() => calls.some(([n, a]) => n === 'log' && a.types?.join() === 'command')); await key('\u001b[C'); assert.equal(ui.state.view, 'process'); await key('?'); assert.match(see(), /Tasti/); await key('q'); assert.ok(!ui.state.help); await key('q'); await ui.done;
});
test('tasti: scaricare il log e cambiare modalità', async (t) => {
  const { ui, key, see, calls } = await start(t); await key('2', 's'); assert.match(see(), /Ultimi 7 giorni/); await key('2'); await until(() => /Salvato in/.test(see())); assert.deepEqual(calls.find(([n]) => n === 'save')[1], { days: 7, json: false });
  await key('4'); await until(() => ui.state.data.guard); assert.equal(ui.selected().mode, 'auto'); await key(DOWN); assert.equal(ui.selected().mode, 'full'); await key('\r'); await until(() => /non modificata/.test(see())); assert.deepEqual(calls.find(([n]) => n === 'protect')[1], { mode: 'full' });
});

// --- comando

test('comando: argomenti', () => {
  assert.deepEqual(parse([]), { name: 'apri', words: [], o: {} }); assert.equal(parse(['log', '-f', 'npm', 'test']).words.join(' '), 'npm test'); assert.equal(parse(['log', '-n', '5']).o.righe, 5); assert.equal(parse(['modalità']).name, 'modalita'); assert.equal(parse(['--help']).name, 'aiuto'); assert.equal(parse(['--version']).name, 'versione');
  for (const a of [['boh'], ['log', '--boh'], ['log', '-n', 'x'], ['log', '--tipo', 'boh'], ['scarica', '--giorni', '-1']]) assert.throws(() => parse(a), (e) => e.usage === true, a.join(' '));
  for (const [s, m] of [['manuale', 'manual'], ['Automatica', 'auto'], ['automatico', 'auto'], ['accesso completo', 'full'], ['completo', 'full'], ['accesso-completo', 'full'], ['boh', null]]) assert.equal(modeName(s), m, s);
});
const vision = (home, args, cwd = home) => new Promise((ok) => { const p = spawn(process.execPath, [path.join(import.meta.dirname, '../core/cli/vision.js'), ...args], { env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: '1' }, cwd }); let out = ''; let err = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.on('close', (code) => ok({ out, err, code })); });
test('comando: risponde nel terminale e negli script', async (t) => {
  const home = tmp(t); seed(home); let asked = 0; const s = await service(t, home, async () => { asked++; return 'deny'; }); s.deploy = () => {};
  const [stato, log, json, none, full, version, help, bad] = await Promise.all([['stato'], ['log'], ['log', '--json'], ['log', 'introvabile'], ['log', '--completo'], ['versione'], ['aiuto'], ['boh']].map((a) => vision(home, a)));
  assert.match(stato.out, /Protezione spenta/); assert.equal(stato.code, 0); assert.match(log.out, /Claude Code.*npm test/); assert.doesNotMatch(log.out, /\u001b/); assert.equal(JSON.parse(json.out.trim()).text, 'npm test\necho due'); assert.match(none.out + none.err, /Nessuna voce/); assert.match(full.out, /\| tutto bene\n {2}\| riga 2/);
  assert.match(version.out, /9\.9\.9/); assert.match(help.out, /vision scarica/); assert.equal(bad.code, 2); assert.match(bad.err, /vision aiuto/);
  const file = path.join(home, 'mio.txt'); const saved = await vision(home, ['scarica', 'mio.txt', '--tutto']); assert.equal(saved.code, 0, saved.err); assert.match(fs.readFileSync(file, 'utf8'), /npm test/); if (!WIN) assert.equal(fs.statSync(file).mode & 0o777, 0o600); assert.deepEqual(fs.readdirSync(path.join(home, '.vision-ai')).filter((n) => n.startsWith('scarico')), []);
  fs.writeFileSync(file, 'PREZIOSO'); const again = await vision(home, ['scarica', 'mio.txt']); assert.equal(again.code, 1); assert.match(again.err, /esiste già/); assert.equal(fs.readFileSync(file, 'utf8'), 'PREZIOSO');
  writeConfig({ mode: 'auto', agents: { claude: true } }, home); const low = await vision(home, ['modalita', 'accesso', 'completo']); assert.equal(low.code, 1); assert.match(low.err, /non modificata/); assert.equal(asked, 1); const up = await vision(home, ['modalita', 'manuale']); assert.equal(up.code, 0, up.err); assert.equal(readConfig(home).mode, 'manual'); assert.equal(asked, 1);
});
test('comando: segue il log dal vivo', async (t) => {
  const home = tmp(t); seed(home); const s = await service(t, home); const p = spawn(process.execPath, [path.join(import.meta.dirname, '../core/cli/vision.js'), 'log', '-f'], { env: { ...process.env, HOME: home, USERPROFILE: home } }); t.after(() => p.kill()); let out = ''; p.stdout.on('data', (d) => { out += d; }); await until(() => /npm test/.test(out));
  s.journal.add({ id: 'proc:1', kind: 'process', ts: Date.now(), end: Date.now() + 1, agent: 'terminal', pid: 7, ppid: 1, cmd: 'git status', cwd: '/w', code: 3 }); s.logged(); await until(() => /git status/.test(out)); await wait(400); assert.equal(out.match(/npm test/g).length, 1); assert.equal(out.match(/git status/g).length, 1); assert.match(out, /git status.*[Uu]scita 3/);
});
test('comando: installazione senza toccare i programmi degli altri', { skip: WIN }, async (t) => {
  const home = tmp(t); const bin = path.join(home, 'bin'); const locked = path.join(home, 'chiusa'); fs.mkdirSync(bin); fs.mkdirSync(locked); const deploy = () => deployRuntime(home, '/nessuno', { command: '/x', args: [] }); const o = { dirs: [locked, bin], PATH: `/usr/bin:${bin}`, deploy };
  assert.equal(commandState(home, o).installed, false); const r = installCommand(home, o); assert.equal(r.ok, true, r.message); assert.equal(commandState(home, o).file, path.join(bin, 'vision')); assert.deepEqual(fs.readdirSync(locked), []); assert.equal(installCommand(home, o).ok, true);
  const run = await new Promise((ok) => { const p = spawn(path.join(bin, 'vision'), ['aiuto'], { env: { ...process.env, HOME: home } }); let s = ''; p.stdout.on('data', (d) => { s += d; }); p.on('close', () => ok(s)); }); assert.match(run, /vision scarica/); // la copia installata funziona da sola
  const s = new Service({ home, nativeDir: '/nessuno', ask: async () => 'deny', app: {} }); t.after(() => s.close()); assert.equal(typeof s.call('command').installed, 'boolean'); // la pagina legge lo stato
  removeCommand(home, o); assert.deepEqual(fs.readdirSync(bin), []); fs.writeFileSync(path.join(bin, 'vision'), 'di un altro'); const no = installCommand(home, o); assert.equal(no.ok, false); assert.match(no.message, /esiste già/i); removeCommand(home, o); assert.equal(fs.readFileSync(path.join(bin, 'vision'), 'utf8'), 'di un altro');
  fs.rmSync(path.join(bin, 'vision')); const far = installCommand(home, { dirs: [locked], PATH: '/usr/bin', deploy }); assert.equal(far.ok, true); assert.equal(far.file, path.join(home, '.local/bin/vision')); assert.match(far.message, /export PATH/);
});
