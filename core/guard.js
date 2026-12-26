// Created by anvex2012
// Configurazione della protezione, installazione degli hook e finestra di avviso.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TIMEOUT, dataDir } from './channel.js';
import { MODES, isMode, modeOf } from './policy.js';
import { serverName } from './hosts.js';

export { TIMEOUT, dataDir };

const MARK = 'vision-hook';
const HOOK_TIMEOUT = TIMEOUT + 40;
export const GUARDED = ['claude', 'codex', 'copilot', 'cursor'];
// Copia autonoma del controllo: continua a proteggere anche se l'app viene spostata o chiusa.
export const runtimeDir = (home) => path.join(dataDir(home), 'runtime');
const WIN = process.platform === 'win32'; const LAUNCHER = WIN ? 'vision-hook.exe' : 'vision-hook';
const FILES = ['hook.js', 'guard.js', 'channel.js', 'policy.js', 'hosts.js', 'tail.js', 'parsers.js', 'shell.js', 'powershell.js', 'paths.js', 'scripts.js', 'python/inspect_script.py', 'log.js', 'journal.js', 'query.js', 'cli/vision.js', 'cli/tui.js', 'cli/screen.js', 'cli/views.js', 'cli/text.js'];

// app: { command, args } per avviare Vision AI quando serve mostrare un avviso ed è chiusa.
export function deployRuntime(home, nativeDir, app) {
  const dir = runtimeDir(home);
  const put = (name, data, mode = 0o600) => {
    const f = path.join(dir, name); try { if (fs.readFileSync(f).equals(data)) return; } catch { /* file nuovo */ }
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); const t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, data, { mode });
    try { fs.renameSync(t, f); } catch (e) { if (!WIN) throw e; const old = `${f}.${Date.now()}.vecchio`; fs.renameSync(f, old); fs.renameSync(t, f); fs.rm(old, { force: true }, () => {}); } // su Windows un programma in uso si può solo rinominare
  };
  if (WIN) { const exe = path.join(nativeDir, LAUNCHER); if (!fs.existsSync(exe)) throw new Error('Manca vision-hook.exe. Esegui: npm run build:native'); put(`bin/${LAUNCHER}`, fs.readFileSync(exe)); } else put(`bin/${LAUNCHER}`, fs.readFileSync(path.join(import.meta.dirname, 'bin/vision-hook')), 0o700); if (!WIN) for (const n of ['bin/vision', 'bin/vision.command']) put(n, fs.readFileSync(path.join(import.meta.dirname, n)), 0o700);
  put('package.json', Buffer.from('{"type":"module"}')); put('electron', Buffer.from(process.env.APPIMAGE ?? process.execPath)); put('app.json', Buffer.from(JSON.stringify(app)));
  for (const f of FILES) put(f, fs.readFileSync(path.join(import.meta.dirname, f)));
}

export function readConfig(home) {
  let j = null; try { j = JSON.parse(fs.readFileSync(path.join(dataDir(home), 'protezione.json'), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') return { mode: 'auto', servers: [], agents: Object.fromEntries(GUARDED.map((a) => [a, true])), broken: true }; }
  return { mode: modeOf(j), servers: (Array.isArray(j?.servers) ? j.servers : []).filter((s) => typeof s === 'string' && serverName(s) === s), agents: Object.fromEntries(GUARDED.map((a) => [a, j?.agents?.[a] === true])) };
}
function writeAtomic(file, text, mode = 0o600) {
  let target = file; try { target = fs.realpathSync(file); mode = fs.statSync(target).mode & 0o777; } catch { fs.mkdirSync(path.dirname(file), { recursive: true }); }
  const tmp = `${target}.${process.pid}.tmp`; fs.writeFileSync(tmp, text, { mode }); fs.renameSync(tmp, target);
}
export function writeConfig(c, home) { fs.mkdirSync(dataDir(home), { recursive: true, mode: 0o700 }); writeAtomic(path.join(dataDir(home), 'protezione.json'), JSON.stringify({ mode: c.mode, agents: c.agents, servers: c.servers ?? [] }, null, 2)); }

const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
export function target(agent, home = os.homedir(), win = WIN) {
  const P = win ? path.win32 : path.posix; const bin = P.join(home, '.vision-ai', 'runtime', 'bin', win ? 'vision-hook.exe' : 'vision-hook');
  // Senza spazi il percorso nudo vale sia in cmd sia in PowerShell; con spazi servono regole diverse.
  const line = win ? `${/[\s&()^']/.test(bin) ? `"${bin}"` : bin} ${agent}` : `${quote(bin)} ${agent}`; const file = (...p) => P.join(home, ...p); const timeout = HOOK_TIMEOUT;
  return {
    claude: { file: file('.claude', 'settings.json'), event: 'PreToolUse', entry: { matcher: '*', hooks: [win ? { type: 'command', command: bin, args: [agent], timeout } : { type: 'command', command: line, timeout }] } },
    codex: { file: file('.codex', 'hooks.json'), event: 'PreToolUse', entry: { matcher: '*', hooks: [{ type: 'command', command: line, ...(win && { commandWindows: line }), timeout }] } },
    copilot: { file: file('.copilot', 'hooks', 'vision-ai.json'), event: 'preToolUse', version: 1, entry: { type: 'command', ...(win ? { powershell: `& "${bin}" ${agent}` } : { bash: line }), timeoutSec: timeout } },
    cursor: { file: file('.cursor', 'hooks.json'), event: 'preToolUse', version: 1, entry: { command: line, timeout } },
  }[agent];
}
function load(file) {
  let s; try { s = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  let j; try { j = JSON.parse(s); } catch { throw new Error(`${file} non è un JSON valido: non lo modifico.`); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error(`${file} ha un formato inatteso: non lo modifico.`);
  return j;
}
const mine = (e) => JSON.stringify(e).includes(MARK);

export function installHook(agent, on, home) {
  const t = target(agent, home); const old = load(t.file); if (!old && !on) return;
  const j = old ?? {}; const list = j.hooks?.[t.event] ?? [];
  if (!Array.isArray(list)) throw new Error(`${t.file}: sezione hooks in un formato inatteso.`);
  const next = list.filter((e) => !mine(e)); if (on) next.push(t.entry);
  if (JSON.stringify(next) === JSON.stringify(list)) return;
  j.hooks = { ...j.hooks, [t.event]: next };
  if (!next.length) delete j.hooks[t.event]; if (!Object.keys(j.hooks).length) delete j.hooks;
  if (t.version) j.version ??= t.version;
  if (old) { const b = `${t.file}.prima-di-vision-ai`; if (!fs.existsSync(b)) fs.copyFileSync(t.file, b); }
  writeAtomic(t.file, `${JSON.stringify(j, null, 2)}\n`);
}
export function hookState(agent, home) {
  const t = target(agent, home);
  try { const e = (load(t.file)?.hooks?.[t.event] ?? []).find(mine); return { file: t.file, installed: !!e, current: !!e && JSON.stringify(e) === JSON.stringify(t.entry), present: fs.existsSync(path.join(home ?? os.homedir(), `.${agent}`)) }; } catch (e) { return { file: t.file, installed: false, current: false, present: true, error: e.message }; }
}

export function guardStatus(home) {
  const c = readConfig(home); return { mode: c.mode, servers: c.servers, broken: !!c.broken, agents: GUARDED.map((a) => ({ agent: a, on: c.agents[a], ...hookState(a, home) })) };
}
const LOWER = { auto: 'Passa ad Automatica: le azioni sicure non chiederanno più il consenso', full: 'Passa ad Accesso completo: le IA potranno fare tutto senza chiederti nulla' };
export async function changeGuard(change, home, { ask, deploy = () => {} }) {
  const old = readConfig(home); const next = { mode: isMode(change.mode) ? change.mode : old.mode, agents: { ...old.agents }, servers: old.servers };
  if (Array.isArray(change.servers)) { const l = change.servers.slice(0, 300).map(serverName); if (l.includes(null)) return { changed: false, message: 'Scrivi un server completo, per esempio api.esempio.it.' }; next.servers = [...new Set(l)]; }
  for (const a of GUARDED) if (typeof change.agents?.[a] === 'boolean') next.agents[a] = change.agents[a];
  const off = GUARDED.filter((a) => old.agents[a] && !next.agents[a]); const any = GUARDED.some((a) => old.agents[a]); const lower = any && MODES[next.mode] < MODES[old.mode]; const added = any ? next.servers.filter((s) => !old.servers.includes(s)) : [];
  if (off.length || lower || added.length) {
    const r = await ask({ title: 'Vuoi ridurre la protezione?', action: [off.length && `Spegni la protezione per: ${off.join(', ')}`, lower && LOWER[next.mode], added.length && `Considera conosciuti: ${added.join(', ')}`].filter(Boolean).join('\n'), reasons: ['Acconsenti solo se lo hai chiesto tu.'] });
    if (r !== 'allow') return { changed: false, message: 'Protezione non modificata.' };
  }
  if (GUARDED.some((a) => next.agents[a])) deploy();
  writeConfig(next, home); const errors = [];
  for (const a of GUARDED) { try { installHook(a, next.agents[a], home); } catch (e) { errors.push(e.message); if (next.agents[a]) next.agents[a] = false; } }
  if (errors.length) writeConfig(next, home);
  return { changed: true, message: errors.join(' ') || null };
}
