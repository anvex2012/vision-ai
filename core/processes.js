// Created by anvex2012
// Agenti IA in esecuzione e tutto ciò che hanno lanciato, su macOS, Linux e Windows.
// Usa il componente C++; se manca ripiega sui comandi del sistema.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { base } from './paths.js';
import { redact } from './shell.js';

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
const isLine = (p) => p.argv1 === p.cmd && /\s/.test(p.cmd ?? '');
const index = (rows) => { const by = new Map(rows.map((p) => [p.pid, p])); const kids = new Map(); for (const p of rows) { const parent = by.get(p.ppid); if (!parent || p.pid === p.ppid || (p.epoch && parent.epoch > p.epoch + 1)) continue; if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(p); } return { by, kids }; };
const elapsed = (epoch, now) => { const s = Math.max(0, Math.round(now / 1000 - epoch)); const h = Math.floor(s / 3600); const mm = String(Math.floor(s / 60) % 60).padStart(2, '0'); const ss = String(s % 60).padStart(2, '0'); return h >= 24 ? `${Math.floor(h / 24)} g ${h % 24} h` : h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`; };
const show = (p, depth, now, load) => ({ pid: p.pid, ppid: p.ppid, start: p.start, depth, elapsed: elapsed(p.epoch, now), cpu: load?.get(p.pid) ?? 0, mem: p.mem, cmd: redact(p.cmd || p.exe).slice(0, 2000), cwd: p.cwd || null, self: p.pid === process.pid });

export function buildTree(rows, now = Date.now(), load) {
  const { kids } = index(rows);
  return rows.filter(agentOf).map((a) => {
    const children = []; const walk = (pid, d) => { if (pid === process.pid) return; for (const c of kids.get(pid) ?? []) { if (agentOf(c) || children.length >= 500) continue; children.push(show(c, d, now, load)); walk(c.pid, d + 1); } }; walk(a.pid, 0);
    return { ...show(a, 0, now, load), agent: agentOf(a), children };
  });
}

export class ProcessTracker {
  constructor(bin) { this.bin = bin; this.seen = new Map(); this.ended = []; this.agents = []; this.orphans = []; this.live = new Map(); this.usage = new Map(); this.native = null; }
  update(rows, now = Date.now()) {
    const load = new Map(); const usage = new Map();
    for (const p of rows) { const k = `${p.pid}@${p.start}`; const old = this.usage.get(k); usage.set(k, { cpu: p.cpu, at: now }); if (old && now > old.at) load.set(p.pid, Math.max(0, Math.round(((p.cpu - old.cpu) / (now - old.at)) * 1000) / 10)); }
    this.usage = usage; const agents = buildTree(rows, now, load); const attached = new Set(); const by = new Map(rows.map((p) => [p.pid, p])); const orphans = [];
    for (const a of agents) for (const c of a.children) { const k = `${c.pid}@${c.start}`; attached.add(k); if (!this.seen.has(k)) this.seen.set(k, { pid: c.pid, start: c.start, cmd: c.cmd, agent: a.agent, first: now }); }
    for (const [k, s] of this.seen) {
      const p = by.get(s.pid);
      if (!p || p.start !== s.start) { this.seen.delete(k); this.live.delete(s.pid); this.finish({ pid: s.pid, cmd: s.cmd, agent: s.agent, first: s.first, end: now }); } else if (!attached.has(k)) orphans.push({ ...show(p, 0, now, load), agent: s.agent });
    }
    this.agents = agents; this.orphans = orphans; return agents;
  }
  async poll() { this.update(await snapshot(this.bin)); this.follow(); return this.agents; }
  find(pid, start) { return [...this.agents, ...this.agents.flatMap((a) => a.children), ...this.orphans].find((p) => p.pid === pid && (!start || p.start === start)) ?? null; }

  // Il componente C++ segnala avvii e uscite appena avvengono (macOS) o entro 80 ms (Linux e Windows).
  watch(onChange) {
    if (!fs.existsSync(this.bin ?? '')) return;
    const p = this.native = spawn(this.bin, ['watch', String(process.pid)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); this.followed = new Set(); let rest = '';
    const lost = () => { if (this.native === p) this.native = null; }; p.on('error', lost); p.on('close', lost); p.stdin.on('error', () => {});
    p.stdout.setEncoding('utf8'); p.stdout.on('data', (d) => {
      const lines = (rest + d).split('\n'); rest = lines.pop();
      for (const l of lines) { try { this.nativeEvent(JSON.parse(l)); } catch { /* riga non valida */ } }
      onChange();
    });
  }
  follow() {
    if (!this.native) return; const now = new Set(this.agents.map((a) => a.pid));
    for (const pid of now) if (!this.followed.has(pid)) this.native.stdin.write(`+${pid}\n`);
    for (const pid of this.followed) if (!now.has(pid)) this.native.stdin.write(`-${pid}\n`);
    this.followed = now;
  }
  nativeEvent(e, now = Date.now()) {
    if (e.t === 'exec') { const agent = this.agents.find((a) => a.pid === e.root)?.agent; if (agent) this.live.set(e.pid, { pid: e.pid, cmd: redact(e.cmd).slice(0, 2000), agent, first: now }); } else if (e.t === 'exit' && this.live.has(e.pid)) { const x = this.live.get(e.pid); this.live.delete(e.pid); this.finish({ ...x, end: now }); }
  }
  finish(x) { // la tabella dei processi e il C++ possono segnalare la stessa uscita
    if (this.ended.slice(0, 40).some((y) => y.pid === x.pid && Math.abs(y.end - x.end) < 5000)) return;
    this.ended.unshift(x); this.ended.length = Math.min(this.ended.length, 500);
  }
  close() { this.native?.kill(); this.native = null; }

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
