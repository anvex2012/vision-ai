// Created by anvex2012
// Analisi statica dei comandi di shell: cosa leggono, scrivono, eseguono e cancellano.
// È un'euristica: ciò che uno script fa al suo interno si vede solo dal controllo sul disco.
import os from 'node:os';
import { analyzePowerShell } from './powershell.js';
import { resolvePath } from './paths.js';

export { resolvePath };

const HOME = os.homedir();
const RUNNERS = /^(py|python[\d.]*|node|bun|deno|ruby|perl|php|bash|sh|zsh|osascript|swift|tsx|ts-node)$/;
const SHELLS = /^(bash|sh|zsh)$/;
const INLINE = { python: ['-c'], node: ['-e', '-p', '--eval', '--print'], default: ['-c', '-e'] };
const PREFIX = new Set(['sudo', 'command', 'time', 'nohup', 'env', 'exec', 'builtin', 'then', 'do', 'else', 'if', 'while', 'until', '!', '{', '(', 'timeout', 'nice']);
const READERS = new Set(['cat', 'head', 'tail', 'less', 'more', 'nl', 'wc', 'ls', 'find', 'sed', 'grep', 'egrep', 'rg', 'awk', 'jq', 'stat', 'file', 'du', 'tree', 'diff', 'open', 'source', '.', 'bat', 'strings', 'xxd', 'plutil', 'sqlite3', 'cp']);
const PATTERN_FIRST = new Set(['sed', 'grep', 'egrep', 'rg', 'awk', 'jq']);
const CODE_DELETE = /\b(os\.(remove|unlink|rmdir|removedirs)|shutil\.rmtree|\.unlink\(|unlinkSync|rmSync|rmdirSync|fs\.(promises\.)?(rm|unlink|rmdir)\b|rimraf|File\.delete|FileUtils\.rm|removeItem\(at)/;

const SECRETS = [
  [/\b(sk-[\w-]{16,}|gh[pousr]_\w{16,}|github_pat_\w+|xox[abprs]-[\w-]+|AKIA[A-Z0-9]{16}|AIza[\w-]{30,}|hf_\w{20,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)/g, '[segreto]'],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 [segreto]'],
  [/(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*?(-----END|$)/g, '$1 [segreto] $2'],
  [/\b([\w-]{0,100}(?:api[_-]?key|token|secret|passw(?:or)?d)["']?\s*[=:]\s*["']?)[^\s"'&,;]{6,}/gi, '$1[segreto]'],
];
export const redact = (s) => SECRETS.reduce((t, [re, to]) => t.replace(re, to), String(s ?? ''));

// Claude avvolge ogni comando in una lunga preparazione della shell: resta solo ciò che voleva eseguire.
export function tidy(cmd) {
  const m = /^(?:\S*\/)?(zsh|bash|sh) (?:-l )?-c (?:-l )?source \S*shell-snapshots[\s\S]*? && eval ([\s\S]*?)(?: < \/dev\/null)? && pwd -P >\| /.exec(cmd); if (!m) return cmd;
  const q = /^'([\s\S]*)'$/.exec(m[2]); return `${m[1]}: ${q ? q[1].replaceAll(`'"'"'`, "'").replaceAll("'\\''", "'") : m[2]}`;
}

const name = (w) => (w ?? '').split(/[\\/]/).at(-1).replace(/\.exe$/i, '');

// Divide in segmenti (comandi semplici) rispettando virgolette, heredoc e sostituzioni.
function parse(src) {
  const segs = []; const nested = []; const pendingDocs = [];
  let seg = { words: [], redirects: [], docs: [] }; let word = null; let redir = null;
  const add = (c) => { word = (word ?? '') + c; };
  const endWord = () => {
    if (word === null) return;
    if (redir) { seg.redirects.push({ op: redir, target: word }); redir = null; } else seg.words.push(word);
    word = null;
  };
  const endSeg = (sep) => { endWord(); redir = null; if (seg.words.length || seg.redirects.length) segs.push({ ...seg, sep }); seg = { words: [], redirects: [], docs: [] }; };
  const substitution = (i) => {
    let depth = 1; let j = i; let q = null;
    for (; j < src.length && depth; j++) {
      const c = src[j];
      if (c === '\\') { j++; continue; }
      if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") q = c;
      else if (c === '(') depth++; else if (c === ')') depth--;
    }
    nested.push(src.slice(i, j - 1)); add('$(…)');
    return j - 1;
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') { if (src[i + 1] !== '\n') add(src[i + 1] ?? ''); i++; continue; }
    if (c === "'") { const e = src.indexOf("'", i + 1); const end = e < 0 ? src.length : e; add(src.slice(i + 1, end)); i = end; continue; }
    if (c === '"') {
      add('');
      for (i++; i < src.length && src[i] !== '"'; i++) {
        if (src[i] === '\\' && '"\\$`\n'.includes(src[i + 1])) { i++; add(src[i]); }
        else if (src[i] === '$' && src[i + 1] === '(') i = substitution(i + 2);
        else add(src[i]);
      }
      continue;
    }
    if (c === '$' && src[i + 1] === '(') { i = substitution(i + 2); continue; }
    if (c === '`') { const e = src.indexOf('`', i + 1); const end = e < 0 ? src.length : e; nested.push(src.slice(i + 1, end)); add('$(…)'); i = end; continue; }
    if (c === '#' && word === null) { while (i + 1 < src.length && src[i + 1] !== '\n') i++; continue; }
    if (c === '<' && src[i + 1] === '<' && src[i + 2] !== '<') {
      endWord();
      const m = /^<<(-?)\s*(?:'([^']+)'|"([^"]+)"|\\?([^\s;|&<>()]+))/.exec(src.slice(i, i + 200));
      if (m) { const doc = { end: m[2] ?? m[3] ?? m[4], tabs: !!m[1], body: '' }; seg.docs.push(doc); pendingDocs.push(doc); i += m[0].length - 1; continue; }
    }
    if (c === '>' || c === '<') {
      if (word !== null && /^\d$/.test(word)) word = null; else endWord();
      let op = c;
      while ('<>&|'.includes(src[i + 1] ?? ' ')) op += src[++i];
      redir = op; continue;
    }
    if (c === '&' && src[i + 1] === '>') { endWord(); continue; }
    if (c === '\n') {
      endSeg('\n');
      while (pendingDocs.length) {
        const doc = pendingDocs.shift(); const body = [];
        while (i < src.length) {
          let e = src.indexOf('\n', i + 1); if (e < 0) e = src.length;
          let line = src.slice(i + 1, e); i = e;
          if (doc.tabs) line = line.replace(/^\t+/, '');
          if (line === doc.end) break;
          body.push(line);
        }
        doc.body = body.join('\n');
      }
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') { endWord(); continue; }
    if (';|&()'.includes(c)) { let sep = c; while (src[i + 1] === c && c !== '(' && c !== ')') sep += src[++i]; endSeg(sep); continue; }
    add(c);
  }
  endSeg('');
  return { segs, nested };
}

// Il comando di Windows si analizza con le sue regole.
export const analyzeWindows = (command, cwd, home = HOME) => analyzePowerShell(command, cwd, home, (c, d) => analyzeCommand(c, d, home, 1));

export function analyzeCommand(command, cwd = '/', home = HOME, depth = 0, vars = {}, created = new Map()) {
  const out = { deletes: [], scripts: [], reads: [], writes: [], commands: [] };
  if (!command || depth > 4) return out;
  const external = (c, d) => analyzeCommand(c, d, home, depth + 1);
  const { segs, nested } = parse(String(command).slice(0, 60000));
  let dir = cwd;
  const at = (p) => resolvePath(p, dir, home);
  const merge = (r) => { for (const k of Object.keys(out)) out[k].push(...r[k]); };
  const inner = (c) => merge(analyzeCommand(c, dir, home, depth + 1, vars, created));
  const expand = (t) => t.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, a, b) => (Object.hasOwn(vars, a ?? b) ? vars[a ?? b] : all));
  const del = (p, how, type = 'delete') => out.deletes.push({ path: p, how, type });

  let piped = false;
  for (const { words, redirects, docs, sep } of segs) {
    const fromPipe = piped; piped = sep === '|';
    let w = words.map(expand);
    if (w[0] === 'export') w.shift();
    for (;;) {
      if (/^\w+=/.test(w[0] ?? '')) { const [, k, v] = /^(\w+)=([^]*)$/.exec(w.shift()); vars[k] = v; }
      else if (PREFIX.has(w[0])) {
        const p = w.shift(); if (p === 'sudo') out.commands.push({ cmd: p, args: [...w] });
        while (['sudo', 'env', 'timeout', 'nice'].includes(p) && /^(-|\d)/.test(w[0] ?? '')) w.shift();
      } else break;
    }
    for (const r of redirects) if (r.op.startsWith('>') && !r.op.includes('&') && !r.target.startsWith('/dev/')) {
      const file = at(expand(r.target)); out.writes.push(file);
      if (docs.length && /^(cat|tee)$/.test(w[0] ?? '')) created.set(file, docs.at(-1).body); // script scritto e lanciato nello stesso comando
    }
    if (!w.length) continue;
    out.commands.push({ cmd: name(w[0]), args: w.slice(1) });
    if (name(w[0]) === 'eval') { inner(w.slice(1).join(' ')); continue; }
    if (name(w[0]) === 'xargs') {
      const k = w.findIndex((x, i) => i && /^(rm|rmdir|unlink|trash)$/.test(name(x)));
      if (k > 0) del(dir, `xargs ${w.slice(k).join(' ')} (elenco calcolato al volo)`);
      continue;
    }
    const cmd = name(w[0]); const args = w.slice(1);
    const dd = args.indexOf('--');
    const plain = args.filter((a, i) => (dd >= 0 && i > dd) || (!a.startsWith('-') && i !== dd));
    if (fromPipe && SHELLS.test(cmd) && !plain.length) out.commands.push({ cmd: 'pipe-shell', args: [] });
    const body = docs.map((d) => d.body).join('\n');

    if (cmd === 'cd' || cmd === 'pushd') { if (plain[0]) dir = at(plain[0]); continue; }
    if (['rm', 'rmdir', 'unlink', 'shred', 'trash', 'srm'].includes(cmd)) { for (const a of plain) del(at(a), cmd + (args.some((x) => /^-\w*[rR]/.test(x)) ? ' ricorsivo' : '')); continue; }
    if (cmd === 'mv' && plain.length > 1) {
      const dest = at(plain.at(-1));
      if (/\/\.Trash(\/|$)/.test(dest)) for (const a of plain.slice(0, -1)) del(at(a), 'spostato nel Cestino');
      else out.writes.push(dest);
      continue;
    }
    if (cmd === 'find') {
      if (args.includes('-delete') || args.some((a, i) => /^-(exec|execdir|ok)$/.test(a) && /^(rm|unlink|rmdir)$/.test(name(args[i + 1] ?? '')))) del(at(args[0] && !/^[-(!]/.test(args[0]) ? args[0] : '.'), 'find: tutti i file corrispondenti');
      else if (plain[0]) out.reads.push(at(plain[0]));
      continue;
    }
    if (cmd === 'powershell' || cmd === 'pwsh' || cmd === 'cmd') { merge(analyzePowerShell([cmd, ...args].map((x) => `'${x.replaceAll("'", "''")}'`).join(' '), dir, home, external, depth + 1)); continue; }
    if (cmd === 'git') { git(args); continue; }
    if (cmd === 'rsync' && args.some((a) => a.startsWith('--delete')) && plain.length) del(at(plain.at(-1)), 'rsync --delete');
    if (/^(docker|podman)$/.test(cmd) && (args.includes('prune') || args.includes('rm') || args.includes('rmi') || args.includes('down') && args.includes('-v'))) del(`${cmd} ${args.join(' ')}`, 'risorse container', 'other');
    if (/^(psql|mysql|sqlite3)$/.test(cmd) && /\b(drop\s+(table|database|schema)|delete\s+from|truncate\s+table)\b/i.test(`${args.join(' ')} ${body}`)) del(cmd === 'sqlite3' && plain[0] ? at(plain[0]) : cmd, 'cancellazione nel database', 'other');

    if (RUNNERS.test(cmd)) {
      const flags = INLINE[cmd.startsWith('py') ? 'python' : cmd === 'node' ? 'node' : 'default'];
      const k = args.findIndex((a) => flags.includes(a) || (SHELLS.test(cmd) && /^-[a-z]*c$/.test(a)));
      const code = k >= 0 ? args[k + 1] ?? '' : null;
      const file = plain.find((a) => a !== '-');
      if (code !== null || (body && !file)) {
        const text = code ?? body;
        out.scripts.push({ runner: cmd, target: 'codice inline', code: text, cwd: dir });
        if (SHELLS.test(cmd)) inner(text);
        else if (CODE_DELETE.test(text)) del(dir, `codice ${cmd} che cancella file`);
      } else if (args.includes('-m')) out.scripts.push({ runner: cmd, target: `modulo ${args[args.indexOf('-m') + 1]}` });
      else if (file) out.scripts.push({ runner: cmd, target: at(file), code: created.get(at(file)), cwd: dir });
      continue;
    }
    if (/^(npm|pnpm|yarn|bun|npx|bunx|uvx|make|just|cargo|go)$/.test(cmd) && args.length && !args[0].startsWith('-')) { out.scripts.push({ runner: cmd, target: [cmd, ...args].join(' ').slice(0, 160), cwd: dir }); continue; }
    if (/^(\.{0,2}\/|~\/)/.test(w[0]) && !/^\/(usr|bin|sbin|opt|System)\//.test(w[0])) { out.scripts.push({ runner: 'eseguibile', target: at(w[0]), code: created.get(at(w[0])), cwd: dir }); continue; }
    if (['tee', 'touch', 'mkdir', 'truncate'].includes(cmd)) { for (const a of plain) if (!a.startsWith('/dev/')) out.writes.push(at(a)); continue; }
    if (READERS.has(cmd)) {
      const inPlace = cmd === 'sed' && args.some((a) => a.startsWith('-i'));
      if (inPlace && plain[0] === '') plain.shift(); // sed di macOS: -i ''
      let files = PATTERN_FIRST.has(cmd) && !args.some((a) => a === '-e' || a === '-f') ? plain.slice(1) : plain.filter((a) => !['-e', '-f'].includes(args[args.indexOf(a) - 1]));
      if (cmd === 'cp' && files.length > 1) { out.writes.push(at(files.at(-1))); files = files.slice(0, -1); }
      if (inPlace) out.writes.push(...files.filter(Boolean).map(at));
      else for (const f of files) if (/[/.~]/.test(f) && !/[{}()|\\;:,]|^\d+$/.test(f) && !f.startsWith('/dev/')) out.reads.push(at(f));
    }
  }
  for (const n of nested) inner(n);
  return out;

  function git(args) {
    let a = [...args]; let root = dir;
    while (a[0]?.startsWith('-')) { if (a[0] === '-C') { root = at(a[1] ?? '.'); a = a.slice(2); } else a = a.slice(a[0] === '-c' ? 2 : 1); }
    const sub = a.shift(); const files = a.filter((x) => !x.startsWith('-')); const has = (...f) => a.some((x) => f.includes(x));
    const short = (l) => a.some((x) => /^-[a-zA-Z]+$/.test(x) && x.includes(l));
    if (sub === 'rm' && !has('--cached')) for (const f of files) del(resolvePath(f, root, home), 'git rm');
    else if (sub === 'clean' && (short('f') || has('--force')) && !short('n') && !has('--dry-run')) del(root, 'git clean: file non tracciati');
    else if (sub === 'reset' && has('--hard')) del(root, 'git reset --hard: modifiche scartate', 'discard');
    else if (sub === 'checkout' && has('--', '.')) del(root, 'git checkout: modifiche scartate', 'discard');
    else if (sub === 'restore' && !has('--staged')) for (const f of files) del(resolvePath(f, root, home), 'git restore: modifiche scartate', 'discard');
    else if (sub === 'branch' && (short('D') || short('d') || has('--delete'))) del(`ramo ${files.join(', ')}`, 'git branch', 'other');
    else if (sub === 'stash' && has('drop', 'clear')) del(root, 'git stash eliminato', 'discard');
    else if (sub === 'worktree' && files[0] === 'remove' && files[1]) del(resolvePath(files[1], root, home), 'git worktree remove');
  }
}
