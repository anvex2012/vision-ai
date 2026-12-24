// Created by anvex2012
// Analisi dei comandi PowerShell e cmd, con lo stesso risultato di analyzeCommand.
import { resolvePath } from './paths.js';

const DELETE = new Set(['remove-item', 'ri', 'rm', 'del', 'erase', 'rd', 'rmdir']);
const WRITE = new Set(['set-content', 'sc', 'add-content', 'ac', 'out-file', 'new-item', 'ni', 'mkdir', 'md', 'tee-object']);
const READ = new Set(['get-content', 'gc', 'cat', 'type', 'get-childitem', 'gci', 'ls', 'dir', 'select-string', 'sls', 'import-csv']);
const MOVE = new Set(['copy-item', 'cp', 'copy', 'cpi', 'move-item', 'mv', 'move', 'mi', 'rename-item', 'ren', 'rni']);
const VALUED = /^-(include|exclude|filter|erroraction|ea|encoding|itemtype|value|pattern|stream|credential|depth|totalcount|tail)$/i;
const EXTERNAL = /^(git|node|npm|npx|pnpm|yarn|bun|bunx|python[\d.]*|py|deno|ruby|perl|bash|sh|docker|podman|uvx|make|cargo|go|rsync|psql|mysql|sqlite3|ssh|scp|curl)$/;

function parse(src) {
  const out = []; let words = []; let word = null; let sep = '';
  const endWord = () => { if (word !== null) { words.push(word); word = null; } };
  const end = (s) => { endWord(); if (words.length) out.push({ words, after: sep }); words = []; sep = s; };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const here = /^@(['"])\r?\n/.exec(src.slice(i, i + 4));
    if (here) { const e = src.indexOf(`\n${here[1]}@`, i); const stop = e < 0 ? src.length : e; word = (word ?? '') + src.slice(i + here[0].length, stop); i = stop + 2; continue; }
    if (c === '`') { word = (word ?? '') + (src[++i] ?? ''); continue; }
    if (c === "'" || c === '"') { let j = i + 1; let t = ''; for (; j < src.length; j++) { if (src[j] === c) { if (src[j + 1] === c) j++; else break; } else if (c === '"' && src[j] === '`') j++; t += src[j] ?? ''; } word = (word ?? '') + t; i = j; continue; }
    if (c === '#' && word === null) { while (i + 1 < src.length && src[i + 1] !== '\n') i++; continue; }
    if (/\s/.test(c)) { if (c === '\n') end(';'); else endWord(); continue; }
    if (c === ';' || c === '{' || c === '}' || c === '(' || c === ')') { end(';'); continue; }
    if (c === '|' || (c === '&' && src[i + 1] === '&')) { const two = src[i + 1] === c; end(c === '|' && !two ? '|' : ';'); if (two) i++; continue; }
    if (c === '&' && word === null && !words.length) continue; // operatore di chiamata
    if (c === '>') { if (/^\d$|^\*$/.test(word ?? '')) word = null; endWord(); while (src[i + 1] === '>') i++; if (src[i + 1] === '&') { i += 2; continue; } words.push('\0>'); continue; }
    word = (word ?? '') + c;
  }
  end(''); return out;
}
const quote = (w) => (w === '\0>' ? '>' : `'${w.replaceAll("'", "'\\''")}'`);

export function analyzePowerShell(command, cwd, home, external, depth = 0, vars = {}) {
  const out = { deletes: [], scripts: [], reads: [], writes: [], commands: [] }; if (!command || depth > 4) return out;
  let dir = cwd; const at = (p) => resolvePath(p, dir, home); const merge = (r) => { for (const k of Object.keys(out)) out[k].push(...r[k]); };
  const inner = (c) => merge(analyzePowerShell(c, dir, home, external, depth + 1, vars)); const del = (p, how, type = 'delete') => out.deletes.push({ path: p, how, type });
  const expand = (t) => t.replace(/\$\{?(\w+)\}?(?![:\w])/g, (all, n) => vars[n.toLowerCase()] ?? all);
  if (/\[(System\.)?IO\.(File|Directory)\]::Delete/i.test(command)) del(dir, 'codice .NET che cancella file');

  for (const { words, after } of parse(String(command).slice(0, 60000))) {
    let w = [...words];
    const set = /^\$(?:env:)?(\w+)$/i.exec(w[0]); if (set && w[1] === '=') { vars[set[1].toLowerCase()] = expand(w.slice(2).join(' ')); w = w.slice(2); if (!w.length || w.length === 1) continue; }
    w = w.map(expand); const cut = w.indexOf('\0>');
    if (cut >= 0 && w[cut + 1] && !/^(\$null|nul)$/i.test(w[cut + 1])) out.writes.push(at(w[cut + 1]));
    if (cut >= 0) w.splice(cut, 2);
    if (!w.length) continue;
    const raw = w[0]; const cmd = raw.split(/[\\/]/).at(-1).toLowerCase().replace(/\.(exe|cmd|bat)$/, ''); const args = w.slice(1); const cmdStyle = args.some((a) => /^\/[a-z]$/i.test(a));
    const named = {}; const plain = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i]; if (cmdStyle && /^\/[a-z]$/i.test(a)) continue;
      const m = /^-(path|literalpath|destination|filepath|name|command|verb|target)$/i.exec(a); if (m) { named[m[1].toLowerCase()] = args[++i]; continue; }
      if (VALUED.test(a)) { i++; continue; } if (/^-[a-z]/i.test(a)) continue; plain.push(a);
    }
    const files = (named.path ?? named.literalpath ?? named.filepath) !== undefined ? [named.path ?? named.literalpath ?? named.filepath] : plain; const split = (l) => l.flatMap((x) => String(x).split(',')).filter(Boolean);

    if (EXTERNAL.test(cmd)) { merge(external([cmd, ...args].map(quote).join(' '), dir)); continue; }
    out.commands.push({ cmd, args });
    if (cmd === 'cd' || cmd === 'set-location' || cmd === 'sl' || cmd === 'chdir' || cmd === 'pushd' || cmd === 'push-location') { if (files[0]) dir = at(files[0]); continue; }
    if (DELETE.has(cmd)) { const l = split(files); const how = args.some((a) => /^(-r(ec.*)?|\/s)$/i.test(a)) ? `${cmd} ricorsivo` : cmd; if (l.length) for (const f of l) del(at(f), how); else del(dir, `${cmd} (elenco calcolato al volo)`); continue; }
    if (cmd === 'clear-content' || cmd === 'clc') { for (const f of split(files)) del(at(f), 'contenuto svuotato', 'discard'); continue; }
    if (cmd === 'clear-recyclebin') { del('Cestino', cmd, 'other'); continue; }
    if (WRITE.has(cmd)) { for (const f of split(files.slice(0, 1))) out.writes.push(at(f)); continue; }
    if (MOVE.has(cmd)) { const to = named.destination ?? named.name ?? plain.at(-1); if (to) out.writes.push(at(to)); const from = named.path ?? named.literalpath ?? plain[0]; if (from && from !== to) out.reads.push(at(from)); continue; }
    if (READ.has(cmd)) { for (const f of split(files.slice(0, 1))) out.reads.push(at(f)); continue; }
    if (cmd === 'invoke-expression' || cmd === 'iex') { if (plain.length) inner(plain.join(' ')); if (after === '|' || !plain.length) out.commands.push({ cmd: 'pipe-shell', args: [] }); continue; }
    if (cmd === 'start-process' || cmd === 'saps' || cmd === 'start') { if (/^runas$/i.test(named.verb ?? '')) out.commands.push({ cmd: 'sudo', args }); if (files[0]) inner(files.join(' ')); continue; }
    if (cmd === 'cmd') { const k = args.findIndex((a) => /^\/[ck]$/i.test(a)); if (k >= 0) inner(args.slice(k + 1).join(' ')); continue; }
    if (cmd === 'powershell' || cmd === 'pwsh') {
      const enc = args.findIndex((a) => /^-e(nc|ncodedcommand)?$/i.test(a)); const file = args.findIndex((a) => /^-f(ile)?$/i.test(a));
      if (enc >= 0) { inner(Buffer.from(args[enc + 1] ?? '', 'base64').toString('utf16le')); out.commands.push({ cmd: 'encoded', args: [] }); } else if (file >= 0) out.scripts.push({ runner: 'powershell', target: at(args[file + 1] ?? ''), cwd: dir }); else inner(named.command !== undefined ? [named.command, ...plain].join(' ') : plain.join(' '));
      continue;
    }
    if (/\.(ps1|bat|cmd)$/i.test(raw)) out.scripts.push({ runner: 'powershell', target: at(raw), cwd: dir });
    else if (/^\.{0,2}[\\/]|\.exe$/i.test(raw) && !/^[a-z]:\\(windows|program files)/i.test(raw)) out.scripts.push({ runner: 'eseguibile', target: at(raw), cwd: dir });
  }
  return out;
}
