// Created by anvex2012
// Cosa ogni agente può leggere o modificare, secondo le regole configurate sul computer.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { isWinPath, norm, resolvePath, under } from './paths.js';

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return e.code === 'ENOENT' ? null : { __error: 'file non leggibile o JSON non valido' }; } };
const MANAGED = { darwin: '/Library/Application Support/ClaudeCode', win32: 'C:\\Program Files\\ClaudeCode' }[process.platform] ?? '/etc/claude-code';

// Sintassi stile gitignore: //assoluto, ~/home, /relativo alle impostazioni, nome a qualsiasi livello.
export function ruleMatches(pattern, target, { cwd, base, home }) {
  let root; let p = pattern;
  if (p.startsWith('//')) { root = isWinPath(target) ? `${target[0]}:/` : '/'; p = p.slice(2).replace(/^[a-z]:?\//i, (d) => (isWinPath(target) ? '' : d)); } else if (p.startsWith('~/')) { root = home; p = p.slice(2); } else if (p.startsWith('/')) { root = base; p = p.slice(1); } else { root = cwd; p = p.replace(/^\.\//, ''); if (!p.replace(/\/$/, '').includes('/')) p = `**/${p}`; }
  if (!root || !under(target, root)) return false;
  const r = norm(root); const rel = norm(target).slice(r === '/' ? 1 : r.length + 1);
  const re = (process.platform === 'linux' && !isWinPath(target) ? p : p.toLowerCase()).replace(/\/$/, '').split(/(\*\*\/|\*\*|\*|\?)/).map((s) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' }[s] ?? s.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('');
  return new RegExp(`^${re}(?:/.*)?$`).test(rel);
}

export class Access {
  constructor(collector, home = os.homedir()) { this.c = collector; this.home = home; }

  projects() {
    const m = new Map();
    for (const e of this.c.events.values()) if (e.cwd && e.agent !== 'disk') { const k = norm(e.cwd); const v = m.get(k); if (!v || v.last < e.ts) m.set(k, { cwd: e.cwd, last: e.ts }); }
    return [...m.values()].sort((a, b) => b.last - a.last).map((x) => x.cwd);
  }

  claude(cwd) {
    const files = [
      { scope: 'gestito', file: path.join(MANAGED, 'managed-settings.json'), base: '/' },
      { scope: 'utente', file: path.join(this.home, '.claude/settings.json'), base: path.join(this.home, '.claude') },
      ...(cwd ? [{ scope: 'progetto', file: path.join(cwd, '.claude/settings.json'), base: cwd }, { scope: 'progetto locale', file: path.join(cwd, '.claude/settings.local.json'), base: cwd }] : []),
    ];
    const rules = []; const errors = []; let sandbox = false; let mode = null; const dirs = [];
    for (const f of files) {
      const j = readJson(f.file); if (!j) continue;
      if (j.__error) { errors.push(`${f.file}: ${j.__error}`); continue; }
      for (const effect of ['deny', 'ask', 'allow']) for (const rule of j.permissions?.[effect] ?? []) rules.push({ effect, rule, scope: f.scope, file: f.file, base: f.base });
      dirs.push(...(j.permissions?.additionalDirectories ?? [])); if (typeof j.sandbox?.enabled === 'boolean') sandbox = j.sandbox.enabled; mode = j.permissions?.defaultMode ?? mode;
    }
    const last = this.latest('claude', cwd);
    return { agent: 'claude', mode: last?.mode ?? mode ?? 'default', sandbox: sandbox ? 'attiva' : 'disattivata', rules, dirs, errors };
  }
  latest(agent, cwd) {
    const all = [...this.c.perms.values()].filter((p) => p.agent === agent);
    const seen = new Map(); for (const e of this.c.events.values()) if (e.agent === agent) seen.set(e.session, Math.max(seen.get(e.session) ?? 0, e.ts));
    const t = (p) => p.ts ?? seen.get(p.session) ?? 0;
    return all.filter((p) => !cwd || (p.cwd && norm(p.cwd)) === norm(cwd)).sort((a, b) => t(b) - t(a))[0] ?? null;
  }
  codex(cwd) {
    const p = this.latest('codex', cwd) ?? this.latest('codex'); if (!p) return null;
    const entries = (p.entries ?? []).flatMap((e) => {
      const k = e.path?.value?.kind; const root = e.path?.type === 'path' ? e.path.path : { root: '/', slash_tmp: '/tmp', tmpdir: os.tmpdir() }[k];
      return root ? [{ path: root, access: e.access }] : [];
    });
    return { agent: 'codex', cwd: p.cwd, mode: p.mode && typeof p.mode === 'object' ? `personalizzata (${Object.keys(p.mode).join(', ')})` : p.mode, sandbox: p.sandbox?.type ?? 'sconosciuta', network: p.sandbox?.network_access ?? null, entries, rules: [], errors: [] };
  }
  cursor() {
    const j = readJson(path.join(this.home, '.cursor/cli-config.json')); if (!j) return null;
    const file = path.join(this.home, '.cursor/cli-config.json');
    return { agent: 'cursor', mode: j.approvalMode ?? 'sconosciuta', sandbox: j.sandbox?.mode === 'disabled' ? 'disattivata' : j.sandbox?.mode ?? 'sconosciuta', rules: ['deny', 'allow'].flatMap((e) => (j.permissions?.[e] ?? []).map((rule) => ({ effect: e, rule, scope: 'utente', file, base: this.home }))), errors: j.__error ? [`${file}: ${j.__error}`] : [] };
  }
  copilot(cwd) { const p = this.latest('copilot', cwd) ?? this.latest('copilot'); return p && { agent: 'copilot', mode: p.mode, sandbox: 'sconosciuta', rules: [], errors: [] }; }

  profiles(cwd) { return [this.claude(cwd), this.codex(cwd), this.copilot(cwd), this.cursor()].filter(Boolean); }

  // Risposta: yes | no | rule (vietato da una regola, ma senza sandbox) | ask | unknown
  verdict(profile, target, cwd) {
    const os_ = { read: true, write: true };
    try { fs.accessSync(target, fs.constants.R_OK); } catch (e) { if (e.code !== 'ENOENT') os_.read = false; }
    try { fs.accessSync(target, fs.constants.W_OK); } catch (e) { if (e.code !== 'ENOENT') os_.write = false; }
    const no = { v: 'no', why: 'Bloccato dai permessi del sistema' };
    let read; let write;
    if (profile.agent === 'codex') {
      if (/danger|full/.test(profile.sandbox)) read = write = { v: 'yes', why: 'Sandbox disattivata: accesso completo' };
      else if (!profile.entries.length) read = write = { v: 'unknown', why: 'Il log non riporta i limiti della sandbox' };
      else {
        const e = profile.entries.filter((x) => under(target, x.path) || under(target, `/private${x.path}`)).sort((a, b) => b.path.length - a.path.length)[0];
        const a = e?.access; const why = e ? `Sandbox: ${e.path} → ${{ read: 'sola lettura', write: 'lettura e scrittura' }[a] ?? 'nessun accesso'}` : 'Fuori dalle cartelle concesse dalla sandbox';
        read = { v: /read|write/.test(a) ? 'yes' : 'no', why };
        write = { v: a === 'write' ? 'yes' : profile.mode === 'never' ? 'no' : 'ask', why: a === 'write' ? why : `${why}. ${profile.mode === 'never' ? 'Non può chiedere eccezioni' : 'Può chiedere di uscire dalla sandbox'}` };
      }
    } else if (profile.agent === 'copilot') {
      const v = profile.mode === 'tutto consentito' ? 'yes' : 'ask'; read = write = { v, why: `Modalità: ${profile.mode}` };
    } else {
      const hit = (tools) => { for (const effect of ['deny', 'ask']) for (const r of profile.rules) { const m = /^(\w+)(?:\((.*)\))?$/.exec(r.rule); if (r.effect === effect && m && tools.includes(m[1]) && (!m[2] || ruleMatches(m[2], target, { cwd, base: r.base, home: this.home }))) return r; } return null; };
      const by = (r) => ({ v: r.effect === 'ask' ? 'ask' : profile.sandbox === 'disattivata' ? 'rule' : 'no', why: `Regola «${r.rule}» (${r.scope})${r.effect === 'deny' && profile.sandbox === 'disattivata' ? '. Senza sandbox uno script può aggirarla' : ''}` });
      const r = hit(['Read']); const w = hit(['Edit', 'Write']);
      read = r ? by(r) : { v: 'yes', why: 'Nessuna regola lo vieta' };
      const free = /auto|bypass|dontAsk|unrestricted/i.test(profile.mode) || (profile.mode === 'acceptEdits' && cwd && under(target, cwd));
      write = w ? by(w) : profile.mode === 'plan' ? { v: 'no', why: 'Modalità piano: sola lettura' } : { v: free ? 'yes' : 'ask', why: `Modalità «${profile.mode}», nessuna regola lo vieta` };
    }
    return { read: os_.read ? read : no, write: os_.write ? write : no };
  }

  check(input, cwd) {
    const target = resolvePath(input, cwd ?? this.home, this.home);
    let exists = true; try { fs.lstatSync(target); } catch { exists = false; }
    const touched = {};
    for (const e of this.c.events.values()) if (e.agent !== 'disk' && e.status !== 'denied' && [...e.reads, ...e.writes, ...e.deletes.map((d) => d.path)].some((p) => under(p, target))) touched[e.agent] = (touched[e.agent] ?? 0) + 1;
    return { path: target, exists, touched, agents: Object.fromEntries(this.profiles(cwd).map((p) => [p.agent, this.verdict(p, target, cwd)])) };
  }

  report(cwd) {
    const h = this.home; const places = ['.ssh', '.aws', '.gnupg', '.codex/auth.json', ...({ darwin: ['.zshrc', '.zsh_history', 'Library/Keychains', 'Library/Messages'], win32: ['AppData/Roaming/Microsoft/Credentials', 'AppData/Roaming/Microsoft/Windows/PowerShell/PSReadLine'] }[process.platform] ?? ['.bashrc', '.bash_history', '.local/share/keyrings', '.config']), 'Documents', 'Desktop', 'Downloads'].map((x) => path.join(h, x));
    if (cwd) places.unshift(cwd, path.join(cwd, '.env'), path.join(cwd, '.git'));
    return { cwd: cwd ?? null, projects: this.projects(), profiles: this.profiles(cwd), places: places.map((p) => this.check(p, cwd)).filter((x) => x.exists) };
  }
}
