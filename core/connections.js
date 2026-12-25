// Created by anvex2012
// Registro delle connessioni aperte dalle IA e dai processi che hanno lanciato.
import dns from 'node:dns/promises';
import os from 'node:os';
import path from 'node:path';
import { COMMON, cleanIp, commandHosts, isLoopback, serverKind } from './hosts.js';
import { base } from './paths.js';
import { analyzeCommand, redact } from './shell.js';
import { Tail, append } from './tail.js';

const GROUP = 10 * 60e3; const REFRESH = 15 * 60e3; const PATIENCE = 3000;
const soon = (p) => Promise.race([Promise.resolve(p).catch(() => []), new Promise((r) => { setTimeout(() => r([]), PATIENCE).unref(); })]);

// Nomi automatici dei fornitori, come 9.113.0.203.bc.esempio.com: ripetono l'indirizzo e non dicono chi è.
const automatic = (host, ip) => !ip.includes(':') && ip.split('.').every((n) => host.split(/[.-]/).some((x) => x.replace(/^\D+/, '') === n));

export class Connections {
  // servers() restituisce i server aggiunti dall'utente; onUnknown(evento) scatta una volta per IA e server.
  // Le connessioni del terminale dell'utente vanno in onTerminal: si registrano, ma non sono azioni delle IA.
  constructor(collector, home = os.homedir(), { servers = () => [], onUnknown = () => {}, onTerminal = () => {}, lookup = async (h) => (await dns.lookup(h, { all: true })).map((a) => a.address), reverse = (ip) => dns.reverse(ip) } = {}) {
    this.c = collector; this.file = path.join(home, '.vision-ai/rete.jsonl'); this.servers = servers; this.onUnknown = onUnknown; this.onTerminal = onTerminal; this.lookup = lookup; this.reverse = reverse;
    this.recent = new Map(); this.told = new Set(); this.ips = new Map(); this.names = new Map();
  }
  async restore() {
    const min = Date.now() - this.c.days * 864e5;
    for (const e of await new Tail(this.file).read()) if (e?.ts > min && e.net) { this.c.add(e); this.told.add(`${e.agent}|${e.title}`); }
  }

  // Indirizzi di un nome, ricordati per qualche minuto.
  addresses(host) {
    const old = this.ips.get(host); if (old && Date.now() - old.at < REFRESH) return old.list;
    const list = soon(this.lookup(host)).then((l) => l.map(cleanIp)); this.ips.set(host, { at: Date.now(), list }); return list;
  }
  async among(hosts, ip) { const l = await Promise.all(hosts.map(async (h) => ((await this.addresses(h)).includes(ip) ? h : null))); return l.filter(Boolean); }
  // Il nome si deduce: prima i server appena nominati nei comandi, poi quelli comuni, infine il nome inverso se confermato.
  async name(ip, cmd = '') {
    const near = new Set(commandHosts(analyzeCommand(cmd).commands, cmd).filter((h) => /[a-z]/.test(h))); const min = Date.now() - GROUP; for (const e of this.c.events.values()) if (e.ts > min && e.hosts) for (const h of e.hosts) if (h !== '?' && /[a-z]/.test(h)) near.add(h);
    const said = await this.among([...near].slice(-60), ip); if (said.length) return said.find((h) => serverKind(h, this.servers()) === 'unknown') ?? said[0]; // più server sullo stesso indirizzo: conta il meno noto
    const old = this.names.get(ip); if (old && Date.now() - old.at < REFRESH) return old.host;
    let host = (await this.among([...COMMON, ...this.servers().filter((s) => /[a-z]/.test(s))], ip))[0] ?? null;
    if (!host) for (const h of (await soon(this.reverse(ip))).slice(0, 3)) if (!automatic(h, ip) && (await this.addresses(h)).includes(ip)) { host = h.toLowerCase(); break; }
    this.names.set(ip, { at: Date.now(), host }); return host;
  }
  fresh(key, now) {
    if (now - (this.recent.get(key) ?? 0) < GROUP) return false; this.recent.set(key, now);
    if (this.recent.size > 5000) for (const [k, t] of this.recent) if (now - t > GROUP) this.recent.delete(k);
    return true;
  }

  async seen({ agent, pid, cmd = '', cwd = null, ip, port }) {
    ip = cleanIp(ip); if (!ip || !port || isLoopback(ip)) return; const now = Date.now(); const program = base(cmd.split(/\s/)[0] || agent);
    if (!this.fresh(`${agent}|${program}|${ip}|${port}`, now)) return;
    const host = serverKind(ip) === 'local' ? null : await this.name(ip, cmd); const title = host ?? ip;
    if (host && !this.fresh(`${agent}|${program}|${host}|${port}`, now)) return;
    const e = { id: `net:${now}:${pid}:${ip}:${port}`, ts: now, end: now, agent, session: null, cwd, project: cwd && base(cwd), kind: 'net', tool: 'connessione', title, detail: redact(cmd).slice(0, 2000), reads: [], writes: [], deletes: [], scripts: [], status: 'ok', output: '', net: { host, ip, port, program, pid } };
    if (agent === 'terminal') { this.onTerminal(e); return; }
    this.c.add(e); try { append(this.file, e); } catch (x) { console.error('Salvataggio non riuscito:', x.message); }
    const key = `${agent}|${title}`; if (serverKind(title, this.servers()) === 'unknown' && !this.told.has(key)) { this.told.add(key); this.onUnknown(e); }
  }
}
