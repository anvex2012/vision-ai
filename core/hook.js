// Created by anvex2012
// Eseguito dagli agenti prima di ogni azione: legge la richiesta da stdin e risponde nel loro formato.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AGENTS, toolFields } from './parsers.js';
import { redact } from './shell.js';
import { inspectScripts } from './scripts.js';
import { assess } from './policy.js';
import { askApp, dataDir } from './channel.js';
import { readConfig } from './guard.js';
import { append } from './tail.js';

const WANTS = { command: 'eseguire un comando', write: 'modificare un file', read: 'leggere un file', search: 'cercare tra i file', web: 'accedere a internet', mcp: 'usare un connettore', other: 'usare uno strumento' };

export function normalize(agent, i) {
  const input = i.tool_input ?? i.toolArgs ?? {}; const tool = i.tool_name ?? i.toolName ?? '';
  const cwd = i.cwd || input.working_directory || i.workspace_roots?.[0] || process.cwd();
  return { tool, input, cwd, session: i.session_id ?? i.sessionId ?? i.conversation_id ?? null, call: i.tool_use_id ?? i.toolCallId ?? null };
}
export function reply(agent, allowed, reason) {
  const d = { permissionDecision: allowed ? 'allow' : 'deny', permissionDecisionReason: reason };
  if (agent === 'cursor') return { permission: allowed ? 'allow' : 'deny', user_message: reason, agent_message: reason };
  if (agent === 'copilot') return d;
  if (agent === 'codex' && allowed) return null;
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', ...d } };
}

// Tutto ciò che si può sapere dell'azione, compreso il contenuto degli script che avvia.
async function inspect(n) {
  const f = toolFields(n.tool, n.input, n.cwd); f.reads ??= []; f.writes ??= []; f.deletes ??= [];
  if (!f.sources?.length) return f;
  const s = await inspectScripts(f.sources, n.cwd); f.extraReasons = [...s.reasons]; f.scriptText = s.text; f.commands = [...f.commands, ...s.commands];
  const known = new Set(f.deletes.map((d) => d.path + d.how));
  f.deletes = [...f.deletes, ...s.deletes.filter((d) => !known.has(d.path + d.how)).map((d) => ({ ...d, path: redact(d.path), how: redact(d.how) }))];
  if (f.deletes.length) f.kind = 'delete';
  return f;
}

export async function handle(agent, raw, { home = os.homedir(), ask = askApp } = {}) {
  const config = readConfig(home); const pass = agent === 'cursor' ? {} : null;
  if (!config.agents[agent]) return pass;
  const n = normalize(agent, raw); if (!n.tool) { if (config.mode === 'full') return pass; throw new Error('richiesta senza strumento'); }
  const save = (o) => { try { append(path.join(dataDir(home), 'decisioni.jsonl'), { id: randomUUID(), ts: Date.now(), end: Date.now(), agent, session: n.session, call: n.call, cwd: n.cwd, tool: n.tool, ...o }); } catch { /* il registro non deve cambiare la decisione */ } };
  let f; let verdict;
  try { f = await inspect(n); verdict = assess(f, n.cwd, config.mode, home, config.servers); } catch (e) { if (config.mode !== 'full') throw e; save({ answer: 'full', title: n.tool, reasons: ['Azione non analizzata per un errore'] }); return pass; }
  const { ask: needed, reasons } = verdict;
  if (!needed) { save({ answer: config.mode, title: (f.title ?? '').slice(0, 400), kind: f.kind, reasons }); return pass; }
  const count = f.deletes.filter((d) => d.type === 'delete').length; const viaScript = f.deletes.some((d) => d.type === 'script');
  const folder = f.commands?.length && f.commands.every((c) => /^(mkdir|md)$/.test(c.cmd));
  const wants = folder ? 'creare una cartella' : f.kind === 'delete' ? (count > 1 ? `cancellare ${count} elementi` : count ? 'cancellare un elemento' : viaScript ? 'avviare uno script che cancella file' : 'eliminare o scartare dati') : WANTS[f.kind] ?? WANTS.other;
  const started = Date.now();
  const answer = await ask({ agent: AGENTS[agent], title: `${AGENTS[agent]} vuole ${wants}`, action: (f.detail || f.title || n.tool).slice(0, 6000), folder: n.cwd, reasons, items: f.deletes.slice(0, 12).map((d) => `${d.path} (${d.how})`) }, home);
  const allowed = answer === 'allow';
  const { commands, raw: _raw, sources, extraReasons, scriptText, ...fields } = f;
  save({ ts: started, answer, reasons, ...fields, detail: (f.detail ?? '').slice(0, 4000) });
  const why = { allow: 'Acconsentito dall’utente in Vision AI.', deny: 'L’utente ha negato questa azione in Vision AI. Non riprovare per altre vie: chiedi come procedere.', timeout: 'Nessuna risposta dall’utente in Vision AI: azione negata. Chiedi come procedere.', error: 'Vision AI non è riuscito a mostrare l’avviso: azione negata. Chiedi all’utente di aprire Vision AI.' }[answer] ?? 'Azione negata.';
  return reply(agent, allowed, why);
}

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
  try {
    let s = ''; for await (const c of process.stdin) s += c;
    const r = await handle(process.argv[2], JSON.parse(s)); if (r) process.stdout.write(JSON.stringify(r));
  } catch (e) { if (readConfig().mode !== 'full') { process.stderr.write(`Vision AI: errore nel controllo (${e.message}), azione negata.\n`); process.exitCode = 2; } }
}
