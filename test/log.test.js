// Created by anvex2012
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Collector } from '../core/collector.js';
import { Journal, dayOf } from '../core/journal.js';
import { entry, exportLog, plain, select, tidy } from '../core/log.js';
import { ProcessTracker, isShell } from '../core/processes.js';
import { Service } from '../core/service.js';

const tmp = (t) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'log-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const put = (f, ...l) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, l.map((x) => `${JSON.stringify(x)}\n`).join('')); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const use = (id, command, at = new Date().toISOString()) => ({ type: 'assistant', sessionId: 's', cwd: '/w', timestamp: at, message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } });
const result = (id, content, extra = {}, at = new Date().toISOString()) => ({ type: 'user', sessionId: 's', timestamp: at, message: { content: [{ type: 'tool_result', tool_use_id: id, content }] }, ...extra });
const proc = (o) => ({ id: `proc:${o.pid}`, kind: 'process', ts: Date.now(), end: Date.now(), agent: 'claude', ppid: 1, cmd: 'x', cwd: '/w', code: 0, ...o });
const CORE = path.join(import.meta.dirname, `../build/native/${process.platform}-${process.arch}/vision-core`);

// --- processi

test('nativo: vede ogni processo avviato come fanno le IA, con cartella e codice di uscita', { skip: process.platform !== 'darwin' }, async (t) => {
  const dir = tmp(t); const k = new ProcessTracker(CORE); const done = []; k.onEnd = (r) => done.push(r); k.watch(() => {}); t.after(() => k.close());
  const code = "const{spawn}=require('child_process');setTimeout(async()=>{for(let i=0;i<20;i++)await new Promise(r=>spawn('/bin/sh',['-c','exit '+(i%2?3:0)]).on('close',r));const z=spawn('/bin/sleep',['9']);setTimeout(()=>z.kill(),80)},400)";
  const p = spawn(process.execPath, ['-e', code], { stdio: 'ignore', cwd: dir }); k.agents = [{ pid: p.pid, agent: 'claude', children: [] }]; k.follow();
  await new Promise((r) => p.on('close', r)); await wait(200);
  const sh = done.filter((r) => r.cmd.startsWith('/bin/sh -c exit')); assert.equal(sh.length, 20); assert.equal(sh.filter((r) => r.code === 3).length, 10); assert.equal(sh.filter((r) => r.code === 0).length, 10);
  assert.ok(sh.every((r) => r.cwd === dir && r.ppid === p.pid && r.agent === 'claude' && r.end >= r.ts)); assert.equal(done.find((r) => r.cmd.startsWith('/bin/sleep')).signal, 15);
});
test('nativo: un’IA aperta dal terminale resta distinta dai comandi dell’utente', { skip: process.platform !== 'darwin' }, async (t) => {
  const dir = tmp(t); const ai = path.join(dir, 'claude'); fs.writeFileSync(ai, '#!/bin/sh\n/bin/sleep 0.4\n( ( /bin/echo dalla-ia ) )\n/bin/sleep 0.1\n', { mode: 0o755 });
  const k = new ProcessTracker(CORE); const done = []; k.onEnd = (r) => done.push(r); k.watch(() => {}); t.after(() => k.close());
  const p = spawn('/bin/bash', ['-c', `sleep 0.4; /bin/echo da-me; (exec -a claude /bin/bash ${ai}); true`], { stdio: 'ignore' }); k.shells = [{ pid: p.pid, children: [] }]; k.follow();
  await new Promise((r) => p.on('close', r)); await wait(200); const who = (s) => done.find((r) => r.cmd === `/bin/echo ${s}`)?.agent;
  assert.equal(who('da-me'), 'terminal'); assert.equal(who('dalla-ia'), 'claude');
});
test('processi: proprietario, programma cambiato, controllo di Vision AI escluso', () => {
  const k = new ProcessTracker(); const done = []; k.onEnd = (r) => done.push(r); k.shells = [{ pid: 10, children: [] }]; k.agents = [{ pid: 20, agent: 'codex', children: [] }];
  const run = (pid, ppid, root, cmd, exe = cmd.split(' ')[0]) => k.nativeEvent({ t: 'exec', pid, ppid, root, cmd, exe, argv0: exe, argv1: '', cwd: '/w', start: String(pid) }); const end = (pid, root, o = { code: 0 }) => k.nativeEvent({ t: 'exit', pid, root, ...o });
  run(11, 10, 10, '/usr/bin/git status'); end(11, 10); assert.equal(done.at(-1).agent, 'terminal'); assert.equal(k.ended.length, 0); // «Terminati di recente» riguarda solo le IA
  run(12, 10, 10, '/x/claude'); run(13, 12, 10, '/bin/ls'); end(13, 10, { code: 2 }); assert.deepEqual([done.at(-1).agent, done.at(-1).code], ['claude', 2]);
  run(21, 20, 20, '/bin/sh -c node a.js'); run(21, 20, 20, '/usr/bin/node a.js'); assert.equal(done.at(-1).cmd, '/bin/sh -c node a.js'); assert.equal(done.at(-1).code, null); end(21, 20); assert.equal(done.at(-1).cmd, '/usr/bin/node a.js'); assert.equal(k.ended[0].agent, 'codex');
  const n = done.length; run(22, 20, 20, "/bin/sh -c '/Users/x/.vision-ai/runtime/bin/vision-hook' codex", '/bin/sh'); run(22, 20, 20, '/usr/bin/node /Users/x/.vision-ai/runtime/hook.js codex'); run(23, 22, 20, '/usr/bin/dirname a'); end(23, 20); end(22, 20); assert.equal(done.length, n);
  run(24, 20, 20, '/bin/cat /Users/x/.vision-ai/runtime/bin/vision-hook'); end(24, 20); assert.equal(done.length, n + 1); // nominarlo non basta per sparire dal registro
});
test('processi: la tabella completa ciò che il nativo non dice, senza doppioni', () => {
  const k = new ProcessTracker(); const done = []; k.onEnd = (r) => done.push(r); const row = (pid, ppid, cmd, o = {}) => ({ pid, ppid, start: `s${pid}`, epoch: 1e9, cpu: 0, mem: 0, exe: cmd.split(' ')[0].replace(/^-/, '/bin/'), argv0: cmd.split(' ')[0], argv1: '', cmd, cwd: '/w', ...o });
  const base = [row(1000001, 1, '-zsh', { tty: true }), row(1000002, 1000001, '/x/claude'), row(1000003, 1000002, 'node server.js')];
  k.update([...base, row(1000004, 1000001, 'vim a')], 5000, 5000); assert.deepEqual([...k.live.values()].map((r) => [r.pid, r.agent]).sort(), [[1000001, 'terminal'], [1000002, 'claude'], [1000003, 'claude'], [1000004, 'terminal']]); assert.equal(k.live.get(1000003).ts, 1e12);
  k.update([...base.slice(0, 2), row(1000003, 1000002, 'titolo cambiato')], 7000, 7000); assert.deepEqual(done.map((r) => [r.pid, r.end]), [[1000004, 7000]]); assert.equal(k.live.get(1000003).cmd, 'node server.js');
  k.nativeEvent({ t: 'exec', pid: 1000005, ppid: 1000002, root: 1000002, cmd: 'ls', exe: '/bin/ls', argv0: 'ls', argv1: '', start: 's5' }, 9000); k.update(base, 9100, 8900); assert.equal(done.length, 1); k.update(base, 9500, 9400); assert.equal(done.length, 2); // nato dopo la fotografia: non è finito
});
test('shell aperte dall’utente', () => {
  for (const c of ['-zsh', '-zsh -f', '/bin/zsh -il', 'bash', '/bin/bash --login', '/opt/homebrew/bin/fish -l', '"C:\\Windows\\System32\\powershell.exe"', 'bash --init-file /a/b.sh']) assert.ok(isShell({ cmd: c, tty: true }), c);
  for (const c of ['/bin/zsh -c ls', '/bin/zsh -lc ls', 'pwsh -Command ls', 'bash x.sh', 'node bash', '/bin/zsh /a/b', 'vim']) assert.ok(!isShell({ cmd: c, tty: true }), c);
  assert.ok(!isShell({ cmd: '/bin/bash', tty: false })); assert.ok(isShell({ cmd: '/bin/bash' })); assert.ok(!isShell({ cmd: '/bin/sh' }));
});

// --- registro su disco

test('registro: resta tra un avvio e l’altro, aggiorna le voci e scarta le righe rovinate', async (t) => {
  const home = tmp(t); const j = new Journal(home); await j.load(); j.add(proc({ pid: 1, end: null })); j.add(proc({ pid: 2 })); j.flush(); j.add(proc({ pid: 1, code: 4 })); j.close();
  const [f] = fs.readdirSync(path.join(home, '.vision-ai/log')); assert.equal(f, `${dayOf(Date.now())}.jsonl`); assert.equal(fs.statSync(path.join(home, '.vision-ai/log', f)).mode & 0o777, 0o600); fs.appendFileSync(path.join(home, '.vision-ai/log', f), '{"rotta"\n');
  const k = new Journal(home); await k.load(); assert.deepEqual(k.recent().map((e) => [e.pid, e.code]).sort(), [[1, 4], [2, 0]]);
});
test('registro: giorni vecchi e spazio limitati, senza toccare altri file', async (t) => {
  const home = tmp(t); const dir = path.join(home, '.vision-ai/log'); const day = (n) => Date.now() - n * 864e5; const file = (n) => path.join(dir, `${dayOf(day(n))}.jsonl`);
  put(file(40), proc({ pid: 40 })); put(file(3), proc({ pid: 3, ts: day(3), pad: 'x'.repeat(4000) })); put(file(2), proc({ pid: 2, ts: day(2), pad: 'x'.repeat(4000) })); put(file(1), proc({ pid: 1, ts: day(1) })); fs.writeFileSync(path.join(dir, 'mio.txt'), 'a');
  const j = new Journal(home, { maxBytes: 6000 }); await j.load(); assert.deepEqual(fs.readdirSync(dir).sort(), [path.basename(file(2)), path.basename(file(1)), 'mio.txt'].sort()); assert.deepEqual(j.recent().map((e) => e.pid).sort(), [1, 2]);
  const small = new Journal(tmp(t), { dayBytes: 500 }); await small.load(); for (let i = 0; i < 50; i++) { small.add(proc({ pid: i })); small.flush(); } assert.ok(small.full); assert.ok(small.recent().length < 50);
});
test('registro: in memoria solo le voci recenti, le altre restano sul disco', async (t) => {
  const j = new Journal(tmp(t), { keep: 10 }); await j.load(); for (let i = 0; i < 40; i++) j.add(proc({ pid: i, ts: Date.now() + i })); j.flush(); assert.ok(j.recent().length <= 12); assert.ok(j.recent().some((e) => e.pid === 39)); assert.equal((await j.day(dayOf(Date.now()))).length, 40);
});

// --- risultati interi

test('risultato intero riletto dal registro dell’IA, anche se salvato a parte', async (t) => {
  const home = tmp(t); const dir = path.join(home, '.claude/projects/p'); const long = Array.from({ length: 4000 }, (_, i) => `riga ${i} è`).join('\n'); const saved = path.join(dir, 's/tool-results/a.txt'); fs.mkdirSync(path.dirname(saved), { recursive: true }); fs.writeFileSync(saved, `${long}\nFINE API_KEY=abcdefghijk`); const out = path.join(home, 'segreto.txt'); fs.writeFileSync(out, 'NON LEGGERE');
  fs.symlinkSync(out, path.join(dir, 's/tool-results/link.txt'));
  put(path.join(dir, 's.jsonl'), use('1', `echo ${'y'.repeat(20000)}`), result('1', long), use('2', 'b'), result('2', '<persisted-output>', { toolUseResult: { stdout: '', persistedOutputPath: saved } }), use('3', 'c'), result('3', 'breve', { toolUseResult: { stdout: '', persistedOutputPath: out } }), use('4', 'd'), result('4', 'breve', { toolUseResult: { stdout: '', persistedOutputPath: path.join(dir, 's/tool-results/link.txt') } }));
  const c = new Collector({ home }); await c.tick(); const full = (id) => c.full(c.events.get(`claude:${id}`));
  assert.ok(c.events.get('claude:1').output.length < 4000); const one = await full('1'); assert.equal(one.output, long); assert.ok(one.detail.length > 20000); assert.ok(one.whole);
  const two = await full('2'); assert.match(two.output, /riga 3999 è\nFINE/); assert.ok(!two.output.includes('abcdefghijk')); assert.equal((await full('3')).output, 'breve'); assert.equal((await full('4')).output, 'breve'); // mai file fuori dalle cartelle dell'IA
  put(path.join(dir, 's.jsonl'), use('5', 'z'), result('5', long)); await c.tick(); assert.equal((await full('5')).output, long); fs.rmSync(path.join(dir, 's.jsonl')); const gone = await full('5'); assert.equal(gone.whole, false); assert.match(gone.output, /riga 0/);
});
test('risultato intero: Codex e Copilot', async (t) => {
  const home = tmp(t); const long = 'abc '.repeat(5000).trim(); const at = new Date().toISOString();
  put(path.join(home, '.codex/sessions/r.jsonl'), { type: 'event_msg', timestamp: at, payload: { type: 'item_completed', item: { type: 'CommandExecution', id: 'c', command: ['/bin/zsh', '-lc', 'ls'], cwd: '/w', status: 'completed', aggregated_output: long } } });
  put(path.join(home, '.copilot/session-state/k/events.jsonl'), { type: 'tool.execution_start', timestamp: at, data: { toolCallId: '1', toolName: 'bash', arguments: { command: 'ls' } } }, { type: 'tool.execution_complete', timestamp: at, data: { toolCallId: '1', success: true, result: { content: long } } });
  const c = new Collector({ home }); await c.tick(); for (const id of ['codex:c', 'copilot:1']) assert.equal((await c.full(c.events.get(id))).output, long, id);
});

// --- vista e download

test('log: filtri, ordine e pausa', () => {
  const ev = (id, o) => ({ id, ts: 1, agent: 'claude', kind: 'command', tool: 'Bash', title: id, detail: id, cwd: '/w', reads: [], writes: [], deletes: [], scripts: [], status: 'ok', output: '', ...o });
  const l = [ev('npm test', { ts: 3, output: 'tutto VERDE' }), ev('a.js', { ts: 1, kind: 'read', tool: 'Read' }), ev('ciao', { ts: 2, kind: 'message' }), ev('rm a', { ts: 4, kind: 'delete' }), ev('via', { ts: 5, kind: 'delete', tool: 'Delete' }), proc({ pid: 9, ts: 6, agent: 'terminal', cmd: 'git log' })];
  const ids = (q) => select(l, q).map((e) => e.id); assert.deepEqual(ids({}), ['a.js', 'npm test', 'rm a', 'via', 'proc:9']); // i messaggi solo su richiesta
  assert.deepEqual(ids({ types: ['command'] }), ['npm test', 'rm a']); assert.deepEqual(ids({ types: ['file'] }), ['a.js', 'via']); assert.deepEqual(ids({ types: ['message'] }), ['ciao']); assert.deepEqual(ids({ agent: 'terminal' }), ['proc:9']); assert.deepEqual(ids({ q: 'verde' }), ['npm test']); assert.deepEqual(ids({ q: 'git' }), ['proc:9']); assert.deepEqual(ids({ from: 4, to: 5 }), ['rm a', 'via']);
});
test('log: testo leggibile', () => {
  assert.equal(plain('\u001b[32mok\u001b[0m\r\n10%\r50%\r100%\nfine\u0007'), 'ok\n100%\nfine');
  assert.equal(tidy("/bin/zsh -c source /Users/x/.claude/shell-snapshots/snapshot-zsh-1-a.sh 2>/dev/null || true && setopt NO_EXTENDED_GLOB 2>/dev/null || true && eval 'git log' < /dev/null && pwd -P >| /tmp/claude-1-cwd"), 'zsh: git log'); assert.equal(tidy('/bin/ls -la'), '/bin/ls -la');
});
const seed = (home) => {
  const now = Date.now(); const iso = (n) => new Date(now - n * 864e5).toISOString(); const long = Array.from({ length: 3000 }, (_, i) => `riga ${i}`).join('\n');
  put(path.join(home, '.claude/projects/p/s.jsonl'), use('v', 'vecchio', iso(9)), result('v', 'x', {}, iso(9)), use('1', 'npm test\nTOKEN=abcdefghijk ls', iso(2)), result('1', `\u001b[31m${long}\u001b[0m`, {}, iso(2)), use('2', 'ls', iso(0)), result('2', 'ok', {}, iso(0)));
  put(path.join(home, `.vision-ai/log/${dayOf(now - 2 * 864e5)}.jsonl`), proc({ pid: 70, ts: now - 2 * 864e5, end: now - 2 * 864e5 + 1500, cmd: '/bin/due-giorni-fa', code: 1 }), proc({ pid: 71, id: 'proc:lungo', ts: now - 2 * 864e5, end: null, cmd: '/bin/lungo' })); put(path.join(home, `.vision-ai/log/${dayOf(now)}.jsonl`), proc({ pid: 71, id: 'proc:lungo', ts: now - 2 * 864e5, end: now - 1000, cmd: '/bin/lungo', code: 0 }));
  return now;
};
test('download: testo completo, in ordine, senza segreti', async (t) => {
  const home = tmp(t); const now = seed(home); const c = new Collector({ home }); await c.tick(); const j = new Journal(home, { keep: 1 }); await j.load(); const file = path.join(home, 'log.txt'); fs.writeFileSync(file, 'prima');
  const r = await exportLog(file, { collector: c, journal: j, running: [proc({ pid: 99, ts: now, end: null, cmd: '/bin/in-corso' })], from: now - 7 * 864e5, version: '9' }); const s = fs.readFileSync(file, 'utf8');
  assert.equal(r.count, 5); assert.equal(r.bytes, Buffer.byteLength(s)); assert.match(s, /riga 0\n/); assert.match(s, /riga 2999\n/); assert.ok(!s.includes('\u001b')); assert.ok(!s.includes('abcdefghijk')); assert.ok(!s.includes('vecchio'));
  assert.match(s, /due-giorni-fa.*uscita 1/); assert.equal(s.match(/\/bin\/lungo/g).length, 1); assert.match(s, /lungo.*uscita 0/); assert.match(s, /in-corso.*in corso/); assert.ok(s.indexOf('npm test') < s.indexOf('$ ls\n')); assert.deepEqual(fs.readdirSync(home).filter((n) => n.startsWith('log')), ['log.txt']);
});
test('download: JSON a righe, filtri, e nessun file rovinato se fallisce', async (t) => {
  const home = tmp(t); const now = seed(home); const c = new Collector({ home }); await c.tick(); const j = new Journal(home); await j.load(); const file = path.join(home, 'log.jsonl');
  await exportLog(file, { collector: c, journal: j, from: now - 7 * 864e5, format: 'json', types: ['command'] }); const l = fs.readFileSync(file, 'utf8').trim().split('\n').map((x) => JSON.parse(x)); assert.equal(l.length, 2); assert.equal(l[0].output.split('\n').length, 3000); assert.equal(l[0].agent, 'claude'); assert.equal(l[0].type, 'command'); assert.ok(l[0].time.endsWith('Z'));
  fs.writeFileSync(file, 'prima'); await assert.rejects(exportLog(file, { collector: { events: new Map([['x', null]]), full: () => {} }, journal: j, from: 0 })); assert.equal(fs.readFileSync(file, 'utf8'), 'prima'); assert.deepEqual(fs.readdirSync(home).filter((n) => n.startsWith('log')), ['log.jsonl']);
});
test('servizio: log dal vivo, dettaglio e terminale dell’utente separato', async (t) => {
  const home = tmp(t); seed(home); const s = new Service({ home, nativeDir: '/nessuno', ask: async () => 'deny', app: {} }); t.after(() => s.close()); const alerts = []; s.on('unknown', (e) => alerts.push(e)); await s.journal.load(); await s.collector.tick();
  const r = s.call('log', { limit: 3 }); assert.equal(r.entries.length, 3); assert.equal(r.entries.at(-1).text, 'ls'); assert.ok(r.total >= 5); assert.ok(r.first <= Date.now() - 9 * 864e5 + 5000);
  const [e] = s.call('log', { q: 'npm' }).entries; assert.ok(e.more); assert.ok(e.out.length < 4000); assert.ok(!('from' in e)); assert.equal((await s.call('logFull', { id: e.id })).output.split('\n').length, 3000); assert.equal(await s.call('logFull', { id: 'boh' }), null);
  const until = r.entries.at(-1).ts; s.tracker.shells = [{ pid: 50, children: [] }]; s.tracker.nativeEvent({ t: 'exec', pid: 51, ppid: 50, root: 50, cmd: '/usr/bin/curl https://strano.dev', exe: '/usr/bin/curl', argv0: 'curl', argv1: '', cwd: '/w', start: '1' }, Date.now() + 5);
  assert.equal(s.call('log', { until }).newer, 1); const live = s.call('log', { agent: 'terminal' }).entries; assert.equal(live.length, 1); assert.equal(live[0].status, 'running');
  await s.connections.seen({ agent: 'terminal', pid: 51, cmd: '/usr/bin/curl https://strano.dev', ip: '203.0.113.7', port: 443 }); assert.equal(alerts.length, 0); assert.equal(s.call('overview').today.unknown, 0); assert.equal(s.call('events', { kind: 'net' }).total, 0); assert.equal(s.call('log', { agent: 'terminal', types: ['net'] }).entries.length, 1);
  assert.equal(s.call('processes').ended.length, 0); assert.deepEqual(s.call('log', { types: 'x', limit: 'y', q: 5 }).entries.length > 0, true); // campi non validi ignorati
});
test('servizio: un processo rimasto acceso continua la stessa voce dopo un riavvio', async (t) => {
  const home = tmp(t); const make = () => { const s = new Service({ home, nativeDir: '/nessuno', ask: async () => 'deny', app: {} }); t.after(() => s.close()); return s; };
  const rows = [{ pid: 1000001, ppid: 1, start: 'a', epoch: 1e9, cpu: 0, mem: 0, exe: '/x/claude', argv0: 'claude', argv1: '', cmd: 'claude', cwd: '/w' }];
  const s = make(); await s.journal.load(); s.tracker.update(rows); assert.equal(s.call('log', {}).entries[0].status, 'running'); s.close();
  const n = make(); await n.journal.load(); assert.equal(n.call('log', {}).entries[0].status, 'unknown'); n.tracker.update(rows); const l = n.call('log', {}).entries; assert.equal(l.length, 1); assert.equal(l[0].status, 'running'); n.tracker.update([]); assert.deepEqual(n.call('log', {}).entries.map((e) => e.status), ['ok']);
});
test('processi: una fotografia vecchia non riapre un processo già finito', () => {
  const k = new ProcessTracker(); const done = []; k.onEnd = (r) => done.push(r); const row = (pid, ppid, cmd, start) => ({ pid, ppid, start, epoch: 1e9, cpu: 0, mem: 0, exe: cmd, argv0: cmd, argv1: '', cmd, cwd: '/w' }); const ai = row(1000001, 1, '/x/claude', 'a'); k.update([ai], 1000, 1000);
  const e = { pid: 1000002, ppid: 1000001, root: 1000001 }; k.nativeEvent({ t: 'exec', ...e, cmd: '/bin/sleep', exe: '/bin/sleep', argv0: 'sleep', argv1: '', start: 'b' }, 2000); k.nativeEvent({ t: 'exit', ...e, code: 0 }, 2200);
  k.update([ai, row(1000002, 1000001, '/bin/sleep', 'b')], 2300, 2100); assert.equal(k.live.has(1000002), false); assert.equal(done.length, 1);
  k.update([ai, row(1000002, 1000001, '/bin/altro', 'c')], 4000, 4000); assert.equal(k.live.get(1000002).cmd, '/bin/altro'); // stesso numero, processo nuovo
});
test('log: le cancellazioni dicono cosa toccano', () => {
  const e = { id: 'x', ts: 1, agent: 'claude', kind: 'delete', tool: 'Bash', title: 'rm a', detail: 'rm a', cwd: '/w', reads: [], writes: [], scripts: [], status: 'ok', output: '', deletes: Array.from({ length: 6 }, (_, i) => ({ path: `/w/${i}`, how: 'rm' })) };
  assert.deepEqual(entry(e).deletes, ['/w/0', '/w/1', '/w/2', '/w/3']); assert.equal(entry(e).deleteCount, 6);
});
