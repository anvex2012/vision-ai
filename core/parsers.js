// Created by anvex2012
// Traduce le righe di log di ogni agente in eventi con un unico formato.
import os from 'node:os';
import { base as last, resolvePath as resolve } from './paths.js';
import { analyzeCommand, analyzeWindows, redact } from './shell.js';
import { commandHosts, hostOf } from './hosts.js';

const resolvePath = (p, cwd) => resolve(p, cwd, os.homedir());
const analyze = (c, cwd, win) => (win ? analyzeWindows(c, cwd ?? os.homedir()) : analyzeCommand(c, cwd ?? '/'));

export const AGENTS = { claude: 'Claude Code', codex: 'Codex', copilot: 'Copilot', cursor: 'Cursor' };

const DENIED = /(user (doesn't want|rejected|declined)|permission (to use .+ )?(has been )?denied|operation not permitted|blocked by|rejected by user)/i;
const text = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : x?.text ?? '')).join('\n') : v == null ? '' : JSON.stringify(v));
let whole = false; // vero solo mentre si rilegge una riga per intero
const clip = (s, n) => (s.length > (whole ? 1e6 : n) ? `${s.slice(0, n)}\n… (troncato, ${s.length} caratteri)` : s);
export const cleanOutput = (v, max = 3000) => redact(clip(text(v), max));
const uniq = (a) => [...new Set(a.filter(Boolean))];

export function patchFiles(patch) {
  const r = { writes: [], deletes: [] };
  for (const m of String(patch).matchAll(/^\*\*\* (Add|Update|Delete) File: (.+)$/gm)) (m[1] === 'Delete' ? r.deletes : r.writes).push(m[2].trim());
  return r;
}

function base(agent, id, ts, ctx, { commands, raw, sources, ...extra }) {
  return { from: ctx.at, id: `${agent}:${id}`, ts, agent, session: ctx.session, cwd: ctx.cwd ?? null, project: ctx.project ?? (ctx.cwd ? last(ctx.cwd) : null), sub: !!ctx.sub, note: '', kind: 'other', tool: '', title: '', detail: '', reads: [], writes: [], deletes: [], scripts: [], status: 'running', output: '', ...extra };
}

// Salta «cd …» e le assegnazioni iniziali: il titolo deve dire cosa fa il comando.
export function commandTitle(cmd) {
  let s = cmd.trim(); let prev;
  do { prev = s; s = s.replace(/^(?:#[^\n]*\n|(?:cd\s+|(?:export\s+)?\w+=)(?:"[^"]*"|'[^']*'|\$\([^)]*\)|[^\s;&|"'])*\s*(?:&&|;|\n))\s*/, ''); } while (s !== prev && s);
  return (s || cmd.trim()).split('\n')[0];
}

// Testi scambiati con l'agente: richieste, risposte e ragionamenti quando il registro li contiene.
const message = (agent, id, ts, ctx, who, t) => base(agent, id, ts, ctx, { kind: 'message', tool: who, title: redact(t.trim().split('\n')[0]).slice(0, 400), detail: redact(clip(t.trim(), 12000)), status: 'ok' });

export function commandFields(cmd, cwd, win = false) {
  const a = analyze(cmd, cwd, win);
  const seen = new Set();
  const deletes = a.deletes.map((d) => ({ ...d, path: redact(d.path) })).filter((d) => { const k = d.path + d.how; return !seen.has(k) && seen.add(k); });
  return {
    kind: deletes.length ? 'delete' : 'command', title: redact(commandTitle(cmd)).slice(0, 400), detail: redact(clip(cmd, 12000)),
    reads: uniq(a.reads).slice(0, 60), writes: uniq(a.writes).slice(0, 60), deletes: deletes.slice(0, 100),
    scripts: a.scripts.slice(0, 20).map((s) => ({ runner: s.runner, target: redact(s.target) })), hosts: commandHosts(a.commands, cmd).slice(0, 20),
  };
}

// Dati completi per la decisione: restano in memoria e non finiscono mai nei registri.
const rawFields = (c, cwd, win) => { const a = analyze(c, cwd, win); return { commands: a.commands, sources: a.scripts, raw: c }; };

// Strumenti con nomi diversi ma stesso significato tra gli agenti.
export function toolFields(name, input, cwd) {
  const f = fields(name, input, cwd); if (f.hosts || !(f.kind === 'web' || /navigate|fetch|browse|open_?url/i.test(name))) return f;
  let i = input; if (typeof i === 'string') { try { i = JSON.parse(i); } catch { i = {}; } }
  const h = typeof i?.url === 'string' ? hostOf(i.url) : ''; return h ? { ...f, hosts: [h] } : f;
}
function fields(name, input, cwd) {
  if (typeof input === 'string' && name !== 'apply_patch') { try { input = JSON.parse(input); } catch { input = { value: input }; } }
  const i = input ?? {};
  const p = i.file_path ?? i.path ?? i.notebook_path ?? i.target_file ?? i.target_directory ?? i.paths?.[0];
  const abs = typeof p === 'string' ? resolvePath(p, cwd ?? '/') : null;
  const json = () => redact(clip(JSON.stringify(i, null, 2), 6000));
  switch (name) {
    case 'Bash': case 'Shell': case 'bash': case 'shell': case 'exec_command': case 'local_shell': case 'PowerShell': case 'powershell': {
      let c = i.command ?? i.cmd ?? ''; let win = /^powershell$/i.test(name); const dir = i.workdir ? resolvePath(i.workdir, cwd) : cwd;
      if (Array.isArray(c)) { const exe = last(c[0] ?? '').toLowerCase().replace(/\.exe$/, ''); win = /^(powershell|pwsh|cmd)$/.test(exe); c = /^(ba|z|da)?sh$/.test(exe) || win ? c.at(-1) : c.join(' '); }
      return { ...commandFields(String(c), dir, win), ...rawFields(String(c), dir, win), note: redact(i.description ?? i.justification ?? '') };
    }
    case 'Read': case 'ReadFile': case 'view': case 'NotebookRead': return { kind: 'read', title: abs ?? '', reads: uniq([abs]), detail: json() };
    case 'Glob': case 'Grep': case 'glob': case 'rg': case 'grep': case 'LS': case 'SemanticSearch': return { kind: 'search', title: redact(i.pattern ?? i.glob_pattern ?? i.query ?? ''), reads: uniq([abs ?? cwd]), detail: json() };
    case 'Write': case 'Edit': case 'MultiEdit': case 'NotebookEdit': case 'StrReplace': case 'create': case 'edit': case 'str_replace': return { kind: 'write', title: abs ?? '', writes: uniq([abs]), detail: json() };
    case 'Delete': case 'delete_file': return { kind: 'delete', title: abs ?? '', deletes: abs ? [{ path: abs, how: 'strumento Delete', type: 'delete' }] : [], detail: json() };
    case 'apply_patch': {
      const src = typeof input === 'string' ? input : i.input ?? i.patch ?? i.command ?? i.value ?? '';
      const f = patchFiles(src); const r = (x) => resolvePath(x, cwd ?? '/');
      return { kind: f.deletes.length ? 'delete' : 'write', title: [...f.deletes, ...f.writes].map(r).join(', '), writes: f.writes.map(r), deletes: f.deletes.map((x) => ({ path: r(x), how: 'patch', type: 'delete' })), detail: redact(clip(src, 12000)) };
    }
    case 'WebSearch': case 'WebFetch': case 'web_search': case 'web_fetch': return { kind: 'web', title: redact(i.query ?? i.url ?? ''), detail: json() };
    case 'Agent': case 'Task': case 'Workflow': return { title: `Sotto-agente: ${redact(i.description ?? i.subagent_type ?? name)}`, detail: json() };
    case 'Skill': case 'skill': return { title: `Skill: ${i.skill ?? ''}`, detail: json() };
    case 'CallMcpTool': case 'CallDynamicTool': return { kind: 'mcp', title: `${i.server ?? i.namespace ?? ''} › ${i.toolName ?? ''}`, detail: json() };
    default:
      if (name.startsWith('mcp__')) { const [, server, ...t] = name.split('__'); return { kind: 'mcp', title: `${server} › ${t.join('__')}`, detail: json() }; }
      return { title: name, detail: json() };
  }
}

// Filtro veloce sui byte: evita di decodificare le righe che non servono.
export const NEEDLES = {
  claude: ['"type":"assistant"', '"type":"user"', '"permission-mode"'],
  codex: ['"session_meta"', '"turn_context"', '"item_completed"', '"function_call', '"custom_tool_call'],
  copilot: ['"session.start"', '"tool.execution_', '"user.message"', '"assistant.message"', '"permission.completed"', '"session.permissions_changed"'],
  cursor: ['"tool_use"', '"text"'],
};

// Ogni parser riceve (riga JSON, ctx del file, sink). sink.add(evento) / sink.update(id, modifiche) / sink.perm(agent, session, dati)
export const PARSERS = {
  claude(o, ctx, sink) {
    if (o.type === 'permission-mode') { ctx.mode = o.permissionMode; sink.perm('claude', ctx.session, { mode: o.permissionMode, cwd: ctx.cwd }); return; }
    if (o.type !== 'assistant' && o.type !== 'user') return;
    ctx.session = o.sessionId ?? ctx.session; if (o.cwd) ctx.cwd = o.cwd;
    if (ctx.mode && ctx.modeCwd !== ctx.cwd) { ctx.modeCwd = ctx.cwd; sink.perm('claude', ctx.session, { mode: ctx.mode, cwd: ctx.cwd }); }
    const content = Array.isArray(o.message?.content) ? o.message.content : [];
    const ts = Date.parse(o.timestamp) || Date.now();
    if (!o.isMeta) {
      const texts = typeof o.message?.content === 'string' ? [{ type: 'text', text: o.message.content }] : content;
      texts.forEach((b, n) => { const t = b.type === 'thinking' ? b.thinking : b.type === 'text' ? b.text : ''; if (t?.trim() && !(o.type === 'user' && t.trimStart().startsWith('<'))) sink.add(message('claude', `${o.uuid}:${n}`, ts, { ...ctx, sub: o.isSidechain }, o.type === 'user' ? 'richiesta' : b.type === 'thinking' ? 'ragionamento' : 'risposta', t)); });
    }
    for (const b of content) {
      if (b.type === 'tool_use') sink.add(base('claude', b.id, ts, { ...ctx, sub: o.isSidechain }, { tool: b.name, ...toolFields(b.name, b.input, ctx.cwd) }));
      else if (b.type === 'tool_result') {
        const out = text(b.content);
        const denied = o.permissionDecision?.decision === 'reject' || (b.is_error && DENIED.test(out.slice(0, 300)));
        const changed = (o.toolUseResult?.bashEditDiff?.files ?? []).map((f) => f.filePath);
        sink.update(`claude:${b.tool_use_id}`, { src: ctx.at, ...(whole && { saved: [o.toolUseResult?.persistedOutputPath, o.toolUseResult?.backgroundOutputPath] }), status: denied ? 'denied' : b.is_error ? 'error' : 'ok', output: cleanOutput(b.content), end: ts, addWrites: changed });
      }
    }
  },

  codex(o, ctx, sink) {
    const p = o.payload ?? {}; const ts = Date.parse(o.timestamp) || Date.now();
    if (o.type === 'session_meta') { ctx.session = p.id ?? ctx.session; ctx.cwd = p.cwd; ctx.items = p.history_mode === 'paginated'; return; }
    if (o.type === 'turn_context') { ctx.cwd = p.cwd ?? ctx.cwd; sink.perm('codex', ctx.session, { cwd: ctx.cwd, ts, mode: p.approval_policy, sandbox: p.sandbox_policy, entries: p.file_system_sandbox_policy?.entries ?? null }); return; }
    if (p.type === 'item_completed') {
      ctx.items = true; const it = p.item ?? {}; const start = p.started_at_ms ?? ts;
      const status = /declin|denied|reject/.test(it.status) ? 'denied' : /fail/.test(it.status) || it.exit_code > 0 ? 'error' : 'ok';
      const add = (f) => sink.add(base('codex', it.id, start, ctx, { status, end: p.completed_at_ms ?? ts, ...f }));
      if (it.type === 'CommandExecution') {
        const cwd = it.cwd ? resolvePath(it.cwd, '/') : ctx.cwd;
        add({ tool: 'exec', ...toolFields('shell', { command: it.command }, cwd), cwd, project: cwd && last(cwd), output: cleanOutput(it.aggregated_output) });
      } else if (it.type === 'FileChange') {
        const e = Object.entries(it.changes ?? {}); const kill = e.filter(([, c]) => c.type === 'delete').map(([f]) => f);
        add({ tool: 'apply_patch', kind: kill.length ? 'delete' : 'write', title: e.map(([f]) => f).join(', '), writes: e.filter(([, c]) => c.type !== 'delete').map(([f]) => f), deletes: kill.map((f) => ({ path: f, how: 'patch', type: 'delete' })), detail: redact(clip(e.map(([f, c]) => `${c.type} ${f}\n${c.unified_diff ?? ''}`).join('\n'), 12000)) });
      } else if (it.type === 'McpToolCall') add({ kind: 'mcp', tool: it.tool, title: `${it.server} › ${it.arguments?.title ?? it.tool}`, detail: redact(clip(JSON.stringify(it.arguments, null, 2) ?? '', 6000)), output: cleanOutput(it.result?.content) });
      else if (it.type === 'UserMessage' || it.type === 'AgentMessage') { const t = text(it.content); if (t.trim()) sink.add(message('codex', it.id, start, ctx, it.type === 'UserMessage' ? 'richiesta' : 'risposta', t)); }
      else if (it.type === 'WebSearch') add({ kind: 'web', tool: 'web_search', title: redact(it.query ?? '') });
      return;
    }
    if (ctx.items) return; // le stesse azioni arrivano già come item_completed
    if (p.type === 'function_call' || p.type === 'custom_tool_call') sink.add(base('codex', p.call_id, ts, ctx, { tool: p.name, ...toolFields(p.name, p.arguments ?? p.input, ctx.cwd) }));
    else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') sink.update(`codex:${p.call_id}`, { src: ctx.at, status: 'ok', output: cleanOutput(p.output), end: ts });
  },

  copilot(o, ctx, sink) {
    const d = o.data ?? {}; const ts = Date.parse(o.timestamp) || Date.now();
    if (o.type === 'session.start') { ctx.session = d.sessionId ?? ctx.session; ctx.cwd = d.context?.cwd ?? ctx.cwd; sink.perm('copilot', ctx.session, { cwd: ctx.cwd, mode: 'chiede conferma', ts }); } else if (o.type === 'session.permissions_changed') sink.perm('copilot', ctx.session, { cwd: ctx.cwd, ts, mode: d.allowAllPermissions ? 'tutto consentito' : 'chiede conferma' });
    else if ((o.type === 'user.message' || o.type === 'assistant.message') && typeof d.content === 'string' && d.content.trim()) sink.add(message('copilot', o.id, ts, ctx, o.type === 'user.message' ? 'richiesta' : 'risposta', d.content));
    else if (o.type === 'tool.execution_start') sink.add(base('copilot', d.toolCallId, ts, ctx, { tool: d.toolName, ...toolFields(d.toolName, d.arguments, ctx.cwd) }));
    else if (o.type === 'tool.execution_complete') sink.update(`copilot:${d.toolCallId}`, { src: ctx.at, status: d.success ? 'ok' : 'error', output: cleanOutput(d.result?.content ?? d.error?.message), end: ts });
    else if (o.type === 'permission.completed' && !/^approved/.test(d.result?.kind ?? 'approved')) sink.update(`copilot:${d.toolCallId}`, { status: 'denied' });
  },

  cursor(o, ctx, sink) {
    (Array.isArray(o.message?.content) ? o.message.content : []).forEach((b, n) => {
      if (b.type === 'text' && b.text?.trim()) sink.add({ ...message('cursor', `${ctx.session}:${ctx.line}:${n}`, ctx.live ? Date.now() : ctx.mtime, ctx, o.role === 'user' ? 'richiesta' : 'risposta', b.text), approx: !ctx.live });
      if (b.type !== 'tool_use') return;
      // Cursor non registra orario né esito.
      sink.add(base('cursor', `${ctx.session}:${ctx.line}:${n}`, ctx.live ? Date.now() : ctx.mtime, ctx, { tool: b.name, status: 'unknown', approx: !ctx.live, ...toolFields(b.name, b.input, ctx.cwd) }));
    });
  },
};

// Rilegge una riga senza tagliare i testi.
export function parseWhole(agent, o, ctx, sink) { whole = true; try { PARSERS[agent](o, ctx, sink); } finally { whole = false; } }
