// Created by anvex2012
// Ricerca e aggregazione sugli eventi raccolti.
import { dirname, isAbs, isWinPath, under as inDir } from './paths.js';

const allPaths = (e) => [...e.reads, ...e.writes, ...e.deletes.map((d) => d.path)];

// Azione fatta con un comando di shell, anche quando cancella.
export const inTerminal = (e) => ['command', 'delete'].includes(e.kind) && e.agent !== 'disk' && (e.kind === 'command' || !!e.scripts?.length || /^(bash|shell|exec|exec_command|local_shell|powershell)$/i.test(e.tool));

export function filterEvents(events, q = {}) {
  const words = (q.q ?? '').toLowerCase().split(/\s+/).filter(Boolean); const kinds = q.kind ? q.kind.split(',') : null;
  return [...events].filter((e) => (!q.agent || e.agent === q.agent)
    && (!q.session || e.session === q.session)
    && (!kinds || kinds.includes(e.kind) || (kinds.includes('terminal') && inTerminal(e)))
    && (!q.status || e.status === q.status)
    && (!q.dir || (e.cwd && inDir(e.cwd, q.dir)) || allPaths(e).some((p) => inDir(p, q.dir)))
    && (!words.length || words.every((w) => `${e.title}\n${e.detail}\n${e.cwd}\n${e.deletes.map((d) => d.path).join('\n')}`.toLowerCase().includes(w))))
    .sort((a, b) => b.ts - a.ts);
}
export const slim = ({ detail, output, from, src, ...e }) => ({ ...e, reads: e.reads.slice(0, 5), writes: e.writes.slice(0, 5), deletes: e.deletes.slice(0, 4), deleteCount: e.deletes.length });

export function sessions(events) {
  const m = new Map();
  for (const e of events) {
    if (!e.session) continue;
    const k = `${e.agent}:${e.session}`; const s = m.get(k) ?? { agent: e.agent, session: e.session, first: e.ts, last: 0, cwd: null, project: null, count: 0, deletes: 0, running: 0 };
    if (e.kind !== 'message') s.count++; if (e.deletes.length) s.deletes++; if (e.status === 'running') s.running++;
    s.first = Math.min(s.first, e.ts); if (e.ts >= s.last) { s.last = e.ts; s.cwd = e.cwd; s.project = e.project; }
    m.set(k, s);
  }
  return [...m.values()].sort((a, b) => b.last - a.last);
}

export function folders(events) {
  const m = new Map();
  const hit = (dir, field, e) => {
    dir = dir.replace(isWinPath(dir) ? /[\\/][^\\/]*[*?[{][^]*$/ : /\/[^/]*[*?[{][^]*$/, '') || '/'; // con un carattere jolly conta la cartella che lo contiene
    if (!isAbs(dir) || (isWinPath(dir) ? /[|<>;\n…]/ : /[\\^$|<>;\n…]/).test(dir)) return;
    const d = m.get(dir) ?? { dir, read: 0, write: 0, delete: 0, agents: [], last: 0 };
    d[field]++; if (!d.agents.includes(e.agent)) d.agents.push(e.agent); d.last = Math.max(d.last, e.ts); m.set(dir, d);
  };
  for (const e of events) {
    if (e.status === 'denied') continue;
    const dirOf = (p) => (p === e.cwd || !/\.[^/]+$|\/\w*file$/i.test(p) ? p : dirname(p));
    for (const p of new Set(e.reads.map(dirOf))) hit(p, 'read', e);
    for (const p of new Set(e.writes.map((x) => dirname(x)))) hit(p, 'write', e);
    for (const p of new Set(e.deletes.filter((d) => d.type !== 'other').map((d) => dirname(d.path)))) hit(p, 'delete', e);
  }
  return [...m.values()].sort((a, b) => a.dir.localeCompare(b.dir));
}
