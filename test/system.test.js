// Created by anvex2012
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Collector } from '../core/collector.js';
import { Access, ruleMatches } from '../core/access.js';
import { DiskWatcher, watchable } from '../core/watcher.js';
import { buildTree } from '../core/processes.js';
import { commandTitle } from '../core/parsers.js';
import { folders } from '../core/query.js';
import { Service } from '../core/service.js';

const tmp = (t) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vision-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const put = (f, ...l) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, l.map((x) => `${JSON.stringify(x)}\n`).join('')); };
const at = '2026-12-24T10:00:00.000Z';
const use = (id, name, input, cwd = '/w') => ({ type: 'assistant', sessionId: 's', cwd, timestamp: at, message: { content: [{ type: 'tool_use', id, name, input }] } });

test('Claude: azione in corso, esito, rifiuto e righe scritte a metà', async (t) => {
  const home = tmp(t); const f = path.join(home, '.claude/projects/p/s.jsonl'); const c = new Collector({ home });
  put(f, use('1', 'Bash', { command: 'rm a' })); await c.tick();
  assert.equal(c.events.get('claude:1').status, 'running'); assert.equal(c.events.get('claude:1').kind, 'delete');
  const line = JSON.stringify({ type: 'user', sessionId: 's', timestamp: at, permissionDecision: { decision: 'reject' }, message: { content: [{ type: 'tool_result', tool_use_id: '1', content: 'no è', is_error: true }] } });
  fs.appendFileSync(f, line.slice(0, 40)); await c.tick(); fs.appendFileSync(f, `${line.slice(40)}\n`); await c.tick();
  assert.equal(c.events.get('claude:1').status, 'denied'); assert.equal(c.badLines, 0);
});
test('Codex: comandi, patch e limiti della sandbox', async (t) => {
  const home = tmp(t); const c = new Collector({ home });
  put(path.join(home, '.codex/sessions/2026/r.jsonl'),
    { type: 'session_meta', timestamp: at, payload: { id: 'x', cwd: '/w', history_mode: 'paginated' } },
    { type: 'turn_context', timestamp: at, payload: { cwd: '/w', approval_policy: 'never', sandbox_policy: { type: 'workspace-write' }, file_system_sandbox_policy: { entries: [{ path: { type: 'special', value: { kind: 'root' } }, access: 'read' }, { path: { type: 'path', path: '/w' }, access: 'write' }, { path: { type: 'path', path: '/w/segreti' }, access: 'none' }] } } },
    { type: 'event_msg', timestamp: at, payload: { type: 'item_completed', item: { type: 'CommandExecution', id: 'c', command: ['/bin/zsh', '-lc', 'rm "b c"'], cwd: 'file:///w/my%20dir', status: 'completed' } } },
    { type: 'event_msg', timestamp: at, payload: { type: 'item_completed', item: { type: 'FileChange', id: 'f', status: 'completed', changes: { '/w/z': { type: 'delete' }, '/w/y': { type: 'update' } } } } });
  await c.tick();
  assert.equal(c.events.get('codex:c').deletes[0].path, '/w/my dir/b c');
  assert.deepEqual(c.events.get('codex:f').writes, ['/w/y']); assert.equal(c.events.get('codex:f').deletes[0].path, '/w/z');
  const a = new Access(c, home); c.perms.get('codex:x').mode = { granular: {} }; assert.equal(typeof a.codex('/w').mode, 'string'); c.perms.get('codex:x').mode = 'never'; const p = a.codex('/w'); const v = (x) => { const r = a.verdict(p, x, '/w'); return `${r.read.v}/${r.write.v}`; };
  assert.equal(v('/w/a'), 'yes/yes'); assert.equal(v('/altro'), 'yes/no'); assert.equal(v('/w/segreti/k'), 'no/no');
});
test('Copilot e Cursor', async (t) => {
  const home = tmp(t); const c = new Collector({ home });
  put(path.join(home, '.copilot/session-state/k/events.jsonl'), { type: 'session.start', timestamp: at, data: { sessionId: 'k', context: { cwd: '/w' } } }, { type: 'tool.execution_start', timestamp: at, data: { toolCallId: '1', toolName: 'apply_patch', arguments: '*** Begin Patch\n*** Delete File: a.txt\n*** End Patch' } }, { type: 'permission.completed', timestamp: at, data: { toolCallId: '1', result: { kind: 'denied-by-user' } } }, { type: 'tool.execution_complete', timestamp: at, data: { toolCallId: '1', success: false } });
  put(path.join(home, '.cursor/projects/p/agent-transcripts/q/q.jsonl'), { role: 'assistant', message: { content: [{ type: 'tool_use', name: 'Shell', input: { command: 'ls /etc' } }] } });
  await c.tick(); const e = c.events.get('copilot:1');
  assert.equal(e.status, 'denied'); assert.equal(e.deletes[0].path, '/w/a.txt');
  assert.equal([...c.events.values()].filter((x) => x.agent === 'cursor').length, 1);
});
test('regole di Claude', (t) => {
  const home = tmp(t); const o = { cwd: '/w', base: '/w', home };
  assert.ok(ruleMatches('.env', '/w/a/.env', o)); assert.ok(ruleMatches('./secrets/**', '/w/secrets/k', o)); assert.ok(ruleMatches('~/.ssh', `${home}/.ssh/id`, o)); assert.ok(ruleMatches('//etc/*.conf', '/etc/a.conf', o));
  assert.ok(!ruleMatches('.env', '/w/.envrc', o)); assert.ok(!ruleMatches('//etc/*.conf', '/etc/b/a.conf', o));
  fs.mkdirSync(path.join(home, '.claude')); const s = (j) => fs.writeFileSync(path.join(home, '.claude/settings.json'), JSON.stringify(j));
  const a = new Access(new Collector({ home }), home); const read = () => a.check('~/.ssh', '/w').agents.claude.read.v;
  s({ permissions: { deny: ['Read(~/.ssh/**)', 'Read(~/.ssh)'] } }); assert.equal(read(), 'rule');
  s({ permissions: { deny: ['Read(~/.ssh)'] }, sandbox: { enabled: true } }); assert.equal(read(), 'no');
});
test('disco: scopre i file spariti e conferma quelli dichiarati', async (t) => {
  const home = tmp(t); const dir = path.join(home, 'Coding/app'); fs.mkdirSync(dir, { recursive: true }); for (const n of ['a', 'b', 'c']) fs.writeFileSync(path.join(dir, n), '');
  const c = new Collector({ home }); c.ready = true; const w = new DiskWatcher(c, home); t.after(() => w.close());
  await w.sync([dir]); await wait(1000);
  c.add({ id: 'claude:1', ts: Date.now(), agent: 'claude', cwd: dir, kind: 'delete', status: 'ok', reads: [], writes: [], scripts: [], deletes: [{ path: path.join(dir, 'a'), how: 'rm', type: 'delete' }] });
  fs.rmSync(path.join(dir, 'a')); fs.rmSync(path.join(dir, 'b')); await wait(3500);
  assert.ok(c.events.get('claude:1').confirmed); const d = [...c.events.values()].filter((e) => e.agent === 'disk');
  assert.deepEqual(d.flatMap((e) => e.deletes.map((x) => path.basename(x.path))), ['b']); assert.deepEqual(d[0].suspects, ['claude']);
  const c2 = new Collector({ home }); new DiskWatcher(c2, home).restore(); assert.equal(c2.events.size, 1);
  assert.ok(!watchable(home, home)); assert.ok(!watchable('/', home)); assert.ok(!watchable(path.join(home, 'Library/x'), home));
});
test('processi, titoli e cartelle', () => {
  const p = (pid, ppid, argv0, cmd = argv0) => ({ pid, ppid, start: '1', epoch: 1, exe: argv0, argv0, argv1: '', cmd });
  const [a] = buildTree([p(1000001, 0, 'claude'), p(1000002, 1000001, '/bin/zsh'), p(1000003, 1000002, 'node', 'node x.js TOKEN=abcdefghi')]);
  assert.equal(a.children.length, 2); assert.equal(a.children[1].depth, 1); assert.ok(!a.children[1].cmd.includes('abcdefghi'));
  assert.equal(commandTitle('cd "/a b" && S=/x; npm test\nls'), 'npm test'); assert.equal(commandTitle('cd /a'), 'cd /a');
  assert.deepEqual(folders([{ status: 'ok', agent: 'claude', ts: 1, cwd: '/w', reads: ['/w/*/x.js', '/w/a.js'], writes: [], deletes: [] }]).map((f) => f.dir), ['/w']);
});
test('servizio: solo richieste previste e campi controllati', async (t) => {
  const home = tmp(t); fs.mkdirSync(path.join(home, '.ssh'));
  const s = new Service({ home, nativeDir: '/nessuno', ask: async () => 'deny', app: {} }); t.after(() => s.close());
  assert.equal(s.call('overview').total, 0); assert.throws(() => s.call('constructor')); assert.throws(() => s.call('altro'));
  assert.deepEqual(s.call('events', { q: { a: 1 }, limit: 'x' }).events, []); assert.equal(s.call('event', { id: 5 }), null); assert.equal((await s.call('kill', { pid: 1, start: '' })).ok, false);
  s.collector.add({ id: 'claude:z', ts: Date.now(), agent: 'claude', cwd: '/w/Progetto', kind: 'read', status: 'ok', reads: ['/w/Progetto/a'], writes: [], scripts: [], deletes: [] });
  for (const q of [{}, { cwd: '/w/Progetto' }]) { const r = s.call('access', q); assert.ok(r.places.length); assert.ok(r.projects.includes('/w/Progetto')); } assert.ok(s.call('check', { path: '~/.ssh' }).agents); assert.equal(s.call('folders').length, 1); assert.ok(s.call('guard').agents.length); assert.ok(s.call('processes').agents);
});
