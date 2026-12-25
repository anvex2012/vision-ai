// Created by anvex2012
// Agenti IA in esecuzione e tutto ciò che hanno lanciato, su macOS, Linux e Windows.
// Usa il componente C++; se manca ripiega sui comandi del sistema.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { base } from './paths.js';
import { redact, tidy } from './shell.js';
import { cleanIp } from './hosts.js';

const run = promisify(execFile); const WIN = process.platform === 'win32'; const LINUX = process.platform === 'linux';
const OPT = { maxBuffer: 32e6, timeout: 15000, windowsHide: true, env: { ...process.env, LC_ALL: 'C' } };
const KNOWN = { claude: 'claude', codex: 'codex', gemini: 'gemini', opencode: 'opencode', aider: 'aider', 'cursor-agent': 'cursor', copilot: 'copilot', 'copilot-runtime': 'copilot', ollama: 'ollama', goose: 'goose' };
const PACKAGES = [[/[\\/]claude-code[\\/]/, 'claude'], [/[\\/]@openai[\\/]codex[\\/]/, 'codex'], [/[\\/]gemini-cli[\\/]/, 'gemini'], [/[\\/]@github[\\/]copilot[\\/]/, 'copilot']];

export function parsePs(s) {
  return s.split('\n').flatMap((l) => { const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/.exec(l); if (!m) return []; const w = m[5].split(/\s+/); return [{ pid: +m[1], ppid: +m[2], mem: +m[3] * 1024, start: m[4].replace(/\s+/g, ' '), epoch: Date.parse(m[4]) / 1000, cpu: 0, exe: w[0], argv0: w[0], argv1: w[1] ?? '', cmd: m[5].trim(), cwd: '' }]; });
}
export async function snapshot(bin) {
  if (bin && fs.existsSync(bin)) return JSON.parse((await run(bin, ['list'], OPT)).stdout);
  if (!WIN) return parsePs((await run('ps', ['-axwwo', 'pid=,ppid=,rss=,lstart=,args='], OPT)).stdout);
  const script = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{pid=$_.ProcessId;ppid=$_.ParentProcessId;mem=$_.WorkingSetSize;start=[string]$_.CreationDate.ToFileTimeUtc();epoch=[DateTimeOffset]::new($_.CreationDate).ToUnixTimeSeconds();cpu=0;exe=$(if($_.ExecutablePath){$_.ExecutablePath}else{$_.Name});argv0="";argv1=[string]$_.CommandLine;cmd=[string]$_.CommandLine;cwd=""} } | ConvertTo-Json -Compress';
  return JSON.parse((await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], OPT)).stdout);
}

export function agentOf(p) {
  const clean = (x) => base(x ?? '').toLowerCase().replace(/\.(exe|js|mjs|cjs|py|cmd)$/, '');
  for (const x of [p.exe, p.argv0]) if (KNOWN[clean(x)]) return KNOWN[clean(x)];
  if (!/^(node|bun|deno|python[\d.]*)$/.test(clean(p.exe)) && !/^(node|bun|deno|python[\d.]*)$/.test(clean(p.argv0))) return null;
  // Su Windows argv1 è la riga intera: il primo argomento dopo l'eseguibile è lo script.
  const script = isLine(p) ? /^(?:"[^"]*"|\S+)\s+(?:"([^"]*)"|(\S+))/.exec(p.argv1)?.slice(1).find(Boolean) ?? '' : p.argv1 ?? '';
  return KNOWN[clean(script)] ?? PACKAGES.find(([re]) => re.test(script))?.[1] ?? null;
}
const FLAGS = '(?: (?:-(?![a-z]*c)[a-z]+|--login|--init-file \\S+))*$'; const START = '^(?:"[^"]*[\\\\/]|-|[^\\s"]*[\\\\/])?';
const SHELL = new RegExp(`${START}(?:zsh|bash|fish|ksh|tcsh|nu|pwsh|powershell|cmd)(?:\\.exe)?"?${FLAGS}`, 'i'); const SH = new RegExp(`${START}sh${FLAGS}`, 'i');
// Una finestra di terminale aperta dall'utente: una shell senza comandi da eseguire.
export const isShell = (p) => p.tty !== false && (SHELL.test(p.cmd ?? '') || (p.tty === true && SH.test(p.cmd ?? '')));
// Il controllo di Vision AI, lanciato prima di ogni azione, non è un'azione. Vale solo la riga esatta: nominarlo non nasconde nulla.
const OWN = /^(?:\S*\/(?:ba|z|da)?sh (?:-\w+ )*)?'?[^']*[\\/]\.vision-ai[\\/]runtime[\\/]bin[\\/]vision-hook(?:\.exe)?'? (?:claude|codex|copilot|cursor)$/; const HIDDEN = 'vision';
const isLine = (p) => p.argv1 === p.cmd && /\s/.test(p.cmd ?? '');
const index = (rows) => { const by = new Map(rows.map((p) => [p.pid, p])); const kids = new Map(); for (const p of rows) { const parent = by.get(p.ppid); if (!parent || p.pid === p.ppid || (p.epoch && parent.epoch > p.epoch + 1)) continue; if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(p); } return { by, kids }; };
const elapsed = (epoch, now) => { const s = Math.max(0, Math.round(now / 1000 - epoch)); const h = Math.floor(s / 3600); const mm = String(Math.floor(s / 60) % 60).padStart(2, '0'); const ss = String(s % 60).padStart(2, '0'); return h >= 24 ? `${Math.floor(h / 24)} g ${h % 24} h` : h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`; };
const show = (p, depth, now, load) => ({ pid: p.pid, ppid: p.ppid, start: p.start, depth, elapsed: elapsed(p.epoch, now), cpu: load?.get(p.pid) ?? 0, mem: p.mem, cmd: redact(tidy(String(p.cmd || p.exe || ''))).slice(0, 2000), cwd: p.cwd || null, self: p.pid === process.pid });

export function buildTree(rows, now = Date.now(), load, root = agentOf) {
  const { kids } = index(rows);
  return rows.filter(root).map((a) => {
    const children = []; const walk = (pid, d) => { if (pid === process.pid) return; for (const c of kids.get(pid) ?? []) { if (agentOf(c) || children.length >= 500) continue; children.push(show(c, d, now, load)); walk(c.pid, d + 1); } }; walk(a.pid, 0);
    return { ...show(a, 0, now, load), agent: agentOf(a) ?? 'terminal', children };
  });
}

export class ProcessTracker {
  // onEnd(voce) riceve ogni processo terminato; resume(pid, avvio) ritrova una voce rimasta aperta da prima.
  constructor(bin) { this.bin = bin; this.ended = []; this.agents = []; this.shells = []; this.orphans = []; this.live = new Map(); this.owners = new Map(); this.usage = new Map(); this.native = null; this.turn = 0; this.gone = new Map(); }

  own(pid, agent, now) { this.owners.set(pid, { agent, at: now }); return agent; }
  // Apre la voce di un processo. Se lo stesso processo cambia programma, chiude quella precedente.
  open(p, agent, now, ts = now) {
    if (agent === HIDDEN || p.pid === process.pid) return;
    const cmd = redact(tidy(String(p.cmd || p.exe || '')).slice(0, 20000)).slice(0, 6000); const old = this.live.get(p.pid); const same = old && (!p.start || !old.start || old.start === p.start);
    if (same && old.cmd === cmd) return;
    if (old) this.finish(old, { end: now }, !same);
    this.live.set(p.pid, { ...(this.resume?.(p.pid, p.start) ?? { id: `proc:${ts}:${p.pid}:${this.turn++ % 1000}`, kind: 'process', ts, agent, pid: p.pid, ppid: p.ppid ?? null, start: p.start ?? null, cmd, cwd: p.cwd || null }), end: null, code: null, opened: now });
  }
  finish({ opened, ...rec }, how, gone = true) {
    if (gone) { this.live.delete(rec.pid); this.gone.set(`${rec.pid}@${rec.start}`, how.end); } const done = { ...rec, ...how }; this.onEnd?.(done);
    if (gone && rec.agent !== 'terminal') { this.ended.unshift(done); this.ended.length = Math.min(this.ended.length, 500); }
  }

  // at: quando è stata scattata la fotografia dei processi. Ciò che è nato dopo non vi compare ma non è finito.
  update(rows, now = Date.now(), at = now) {
    const load = new Map(); const usage = new Map();
    for (const p of rows) { const k = `${p.pid}@${p.start}`; const old = this.usage.get(k); usage.set(k, { cpu: p.cpu, at: now }); if (old && now > old.at) load.set(p.pid, Math.max(0, Math.round(((p.cpu - old.cpu) / (now - old.at)) * 1000) / 10)); }
    this.usage = usage; const by = new Map(rows.map((p) => [p.pid, p])); const agents = buildTree(rows, now, load); const attached = new Set(agents.flatMap((a) => [a.pid, ...a.children.map((c) => c.pid)]));
    let shells = buildTree(rows, now, load, (p) => !attached.has(p.pid) && isShell(p)); const inner = new Set(shells.flatMap((s) => s.children.map((c) => c.pid))); shells = shells.filter((s) => !inner.has(s.pid));
    for (const [pid, r] of [...this.live]) { const p = by.get(pid); if (p ? r.start && p.start !== r.start : r.opened <= at) this.finish(r, { end: now }); }
    for (const [k, t] of this.gone) if (now - t > 30e3) this.gone.delete(k); // una fotografia lenta può contenere processi già finiti
    for (const [pid, o] of this.owners) if (!by.has(pid) && o.at <= at) this.owners.delete(pid);
    for (const a of [...agents, ...shells]) for (const c of [a, ...a.children]) {
      const p = by.get(c.pid); const agent = this.own(c.pid, c === a ? a.agent : OWN.test(p.cmd) || this.owners.get(p.ppid)?.agent === HIDDEN ? HIDDEN : this.owners.get(c.pid)?.agent ?? a.agent, now);
      if (!this.live.has(c.pid) && !this.gone.has(`${c.pid}@${c.start}`)) this.open(p, agent, now, p.epoch ? Math.round(p.epoch * 1000) : now); // i programmi possono cambiare titolo: conta quello dell'avvio
    }
    this.orphans = [...this.live.values()].filter((r) => r.agent !== 'terminal' && by.has(r.pid) && !attached.has(r.pid)).map((r) => ({ ...show(by.get(r.pid), 0, now, load), agent: r.agent }));
    this.agents = agents; this.shells = shells; return agents;
  }
  async poll() { const at = Date.now(); this.update(await snapshot(this.bin), undefined, at); this.follow(); return this.agents; }
  running() { return [...this.live.values()].map(({ opened, ...r }) => r); }
  find(pid, start) { return [...this.agents, ...this.agents.flatMap((a) => a.children ?? []), ...this.orphans].find((p) => p.pid === pid && (!start || p.start === start)) ?? null; }

  // onChange(vero) se è cambiato qualcosa di un'IA, onChange(falso) se riguarda solo il terminale dell'utente.
  // Il componente C++ segnala avvii e uscite appena avvengono (macOS) o entro 80 ms (Linux e Windows).
  watch(onChange) {
    if (!fs.existsSync(this.bin ?? '')) return;
    const p = this.native = spawn(this.bin, ['watch', String(process.pid)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); this.followed = new Set(); let rest = '';
    const lost = () => { if (this.native === p) this.native = null; }; p.on('error', lost); p.on('close', lost); p.stdin.on('error', () => {});
    p.stdout.setEncoding('utf8'); p.stdout.on('data', (d) => {
      const lines = (rest + d).split('\n'); rest = lines.pop(); let ai = false;
      for (const l of lines) { try { const who = this.nativeEvent(JSON.parse(l)); if (who && who !== 'terminal' && who !== HIDDEN) ai = true; } catch { /* riga non valida */ } }
      onChange(ai);
    });
  }
  follow() {
    if (!this.native) return; const now = new Set([...this.shells, ...this.agents].map((a) => a.pid));
    for (const pid of now) if (!this.followed.has(pid)) this.native.stdin.write(`+${pid}\n`);
    for (const pid of this.followed) if (!now.has(pid)) this.native.stdin.write(`-${pid}\n`);
    this.followed = now;
  }
  nativeEvent(e, now = Date.now()) {
    const root = () => this.agents.find((a) => a.pid === e.root)?.agent ?? (this.shells.some((a) => a.pid === e.root) ? 'terminal' : null); const owner = (pid) => this.owners.get(pid)?.agent;
    if (e.t === 'net') { const agent = owner(e.pid) ?? root(); const p = this.live.get(e.pid) ?? this.find(e.pid); if (agent && agent !== HIDDEN) this.onNet?.({ agent, pid: e.pid, cmd: p?.cmd ?? '', cwd: p?.cwd ?? this.find(e.root)?.cwd ?? null, ip: cleanIp(e.ip), port: e.port }); return agent; }
    if (e.t === 'exit') { const agent = owner(e.pid) ?? root(); const r = this.live.get(e.pid); this.owners.delete(e.pid); if (r) this.finish(r, { end: now, code: e.code ?? null, ...(e.signal && { signal: e.signal }) }); return agent; }
    if (e.t !== 'exec' && (e.t !== 'here' || this.live.has(e.pid))) return null;
    const ai = agentOf(e); const agent = OWN.test(e.cmd) ? HIDDEN : ai ?? owner(e.pid) ?? owner(e.ppid) ?? root(); if (!agent) return null;
    if (ai && e.root !== e.pid) this.native?.stdin.write(`+${e.pid}\n`); // da qui in poi i suoi figli sono suoi
    this.own(e.pid, agent, now); this.open(e, agent, now); return agent;
  }
  close() { this.native?.kill(); this.native = null; }

  // Connessioni aperte adesso. Su macOS le segnala già il componente C++, con più precisione.
  async connections() {
    const all = new Map(); for (const a of this.agents) for (const p of [a, ...a.children]) all.set(p.pid, { agent: a.agent, pid: p.pid, cmd: p.cmd, cwd: a.cwd }); for (const p of this.live.values()) all.set(p.pid, { agent: p.agent, pid: p.pid, cmd: p.cmd, cwd: p.cwd });
    if (!all.size) return []; const out = [];
    const add = (pid, remote) => { const m = /^(.+):(\d+)$/.exec(remote ?? ''); if (m && +m[2] && all.has(pid)) out.push({ ...all.get(pid), ip: cleanIp(m[1]), port: +m[2] }); };
    if (WIN) { const { stdout } = await run('netstat.exe', ['-ano'], OPT).catch(() => ({ stdout: '' })); for (const l of stdout.split('\n')) { const w = l.trim().split(/\s+/); if (w[0] === 'TCP') add(+w.at(-1), w[2]); } } else if (LINUX) for (const pid of all.keys()) for (const n of (await this.details(pid))?.net ?? []) add(pid, n.split(' → ')[1]);
    else { const { stdout } = await run('lsof', ['-nP', '-a', '-i', '-p', [...all.keys()].join(','), '-Fpn'], OPT).catch((e) => ({ stdout: e.stdout ?? '' })); let pid = 0; for (const l of stdout.split('\n')) { if (l[0] === 'p') pid = +l.slice(1); else if (l[0] === 'n') add(pid, l.split('->')[1]); } }
    return out;
  }

  async details(pid) {
    if (!this.find(pid)) return null; const files = new Set(); const net = new Set();
    if (WIN) { // Windows non permette di elencare i file aperti senza strumenti aggiuntivi
      const { stdout } = await run('netstat.exe', ['-ano'], OPT).catch(() => ({ stdout: '' })); for (const l of stdout.split('\n')) { const w = l.trim().split(/\s+/); if (+w.at(-1) === pid && /^(TCP|UDP)$/.test(w[0])) net.add(`${w[1]} → ${w[2]}`); }
      return { files: null, net: [...net].slice(0, 100) };
    }
    if (LINUX) {
      const sockets = new Set(); for (const fd of await fs.promises.readdir(`/proc/${pid}/fd`).catch(() => [])) { const t = await fs.promises.readlink(`/proc/${pid}/fd/${fd}`).catch(() => ''); const s = /^socket:\[(\d+)\]$/.exec(t); if (s) sockets.add(s[1]); else if (t.startsWith('/') && !t.startsWith('/dev/')) files.add(t); }
      for (const f of ['tcp', 'tcp6', 'udp', 'udp6']) for (const c of parseNet(await fs.promises.readFile(`/proc/${pid}/net/${f}`, 'utf8').catch(() => ''))) if (sockets.has(c.inode)) net.add(`${c.local} → ${c.remote}`);
      return { files: [...files].slice(0, 200), net: [...net].slice(0, 100) };
    }
    const { stdout } = await run('lsof', ['-nP', '-p', String(pid), '-Fftn'], OPT).catch((e) => ({ stdout: e.stdout ?? '' })); let type = ''; let fd = '';
    for (const l of stdout.split('\n')) { if (l[0] === 'f') fd = l.slice(1); else if (l[0] === 't') type = l.slice(1); else if (l[0] === 'n') { if (/^IPv/.test(type)) net.add(l.slice(1).replace('->', ' → ')); else if (type === 'REG' && /^\d/.test(fd)) files.add(l.slice(1)); } }
    return { files: [...files].slice(0, 200), net: [...net].slice(0, 100) };
  }

  // Congela l'albero, lo chiude e dopo 3 secondi forza ciò che resta.
  async stop(pid, start, wait = 3000) {
    const gone = { ok: false, message: 'Questo processo non è più in esecuzione.' };
    if (pid === process.pid) return { ok: false, message: 'Questo è Vision AI: chiudilo dal menu.' };
    if (!start || !this.find(pid, start)) return gone;
    if (fs.existsSync(this.bin ?? '')) { const r = JSON.parse((await run(this.bin, ['stop', String(pid), start, String(wait), String(process.pid)], OPT)).stdout); return r.gone ? gone : this.outcome(r.stopped, r.left); }
    const rows = await snapshot(); const { by, kids } = index(rows); if (by.get(pid)?.start !== start) return gone;
    const all = []; const walk = (p) => { if (p.pid === process.pid) return; all.push(p); (kids.get(p.pid) ?? []).forEach(walk); }; walk(by.get(pid));
    const left = async () => { const now = index(await snapshot()).by; return all.filter((p) => now.get(p.pid)?.start === p.start); }; const send = (l, s) => { for (const p of l) { try { process.kill(p.pid, s); } catch { /* già terminato o non permesso */ } } };
    send([...all].reverse(), 'SIGTERM'); let rest = await left(); for (const end = Date.now() + wait; rest.length && Date.now() < end;) { await new Promise((r) => setTimeout(r, 200)); rest = await left(); }
    if (rest.length) { send(rest, 'SIGKILL'); await new Promise((r) => setTimeout(r, 300)); rest = await left(); }
    return this.outcome(all.length - rest.length, rest.map((p) => p.pid));
  }
  outcome(stopped, left) { return { ok: !left.length, stopped, message: left.length ? `Non sono riuscito a fermare: ${left.join(', ')}. Forse appartengono al sistema o a un altro utente.` : null }; }
}

export function parseNet(text) {
  const addr = (s) => { const [ip, port] = s.split(':'); const b = Buffer.from(ip, 'hex'); for (let i = 0; i < b.length; i += 4) b.subarray(i, i + 4).reverse(); return `${b.length === 4 ? [...b].join('.') : `[${b.toString('hex').match(/.{4}/g).join(':')}]`}:${parseInt(port, 16)}`; };
  return text.split('\n').slice(1).flatMap((l) => { const w = l.trim().split(/\s+/); return w.length > 9 ? [{ local: addr(w[1]), remote: addr(w[2]), inode: w[9] }] : []; });
}
