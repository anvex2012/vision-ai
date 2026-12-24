// Created by anvex2012
// Legge gli script prima che partano, per scoprire ciò che il testo del comando non dice.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { base, isAbs, isWinPath } from './paths.js';
import { analyzeCommand, analyzeWindows } from './shell.js';

const INSPECTOR = path.join(import.meta.dirname, 'python/inspect_script.py');
const PYTHONS = process.platform === 'win32' ? ['py.exe', 'python.exe', 'python3.exe'].flatMap((n) => (process.env.PATH ?? '').split(';').filter((d) => d && !/WindowsApps/i.test(d)).map((d) => path.join(d, n))) : ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3'];
const JS_DELETE = /\b(unlinkSync|rmSync|rmdirSync|rimraf|(fs|fsp|promises)\s*\.\s*(rm|unlink|rmdir)|import\s*\{[^}]*\b(rm|unlink|rmdir|rmSync|unlinkSync)\b[^}]*\}\s*from\s*['"](node:)?fs)/;
const JS_HIDDEN = /\beval\s*\(|new Function\s*\(|require\(\s*['"](node:)?(fs|child_process)['"]\s*\)\s*\[|\b(fs|fsp|cp)\s*\[\s*[^\]]*\+/;
const OTHER_DELETE = /\b(File\.(delete|unlink)|FileUtils\.rm\w*|unlink\s*\(|rmtree|removeItem|do shell script)\b/;
const MAX = 1_000_000;

function python(request) {
  const bin = PYTHONS.find((p) => fs.existsSync(p)); if (!bin) return Promise.resolve(null);
  return new Promise((ok) => {
    let out = ''; const p = spawn(bin, ['-I', INSPECTOR], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 5000 });
    p.on('error', () => ok(null)); p.stdin.on('error', () => {}); p.stdout.on('data', (d) => { out += d; });
    p.on('close', () => { try { ok(JSON.parse(out)); } catch { ok(null); } }); p.stdin.end(JSON.stringify(request));
  });
}
function kindOf(runner, file, code) {
  let r = runner; if (r === 'eseguibile') r = /^#!.*?([\w.]+)\s*(?:-\S+\s*)*$/.exec((code ?? '').split('\n')[0])?.[1] ?? '';
  if (r === 'powershell' || /\.(ps1|bat|cmd)$/i.test(file ?? '')) return 'windows';
  if (/^py(thon.*)?$/.test(r) || /\.py$/.test(file ?? '')) return 'python';
  if (/^(ba|z|da)?sh$/.test(r) || /\.(sh|zsh|command)$/.test(file ?? '')) return 'shell';
  if (/^(node|bun|deno|tsx|ts-node)$/.test(r)) return 'js';
  return 'other';
}

// Restituisce { reasons, deletes, commands, text }: «text» serve solo a cercare percorsi sensibili.
export async function inspectScripts(sources, cwd, depth = 0) {
  const out = { reasons: new Set(), deletes: [], commands: [], text: '' };
  const shell = async (code, dir, win = false) => {
    const a = (win ? analyzeWindows : analyzeCommand)(code, dir); out.deletes.push(...a.deletes); out.commands.push(...a.commands);
    if (depth < 3 && a.scripts.length) { const r = await inspectScripts(a.scripts, dir, depth + 1); r.reasons.forEach((x) => out.reasons.add(x)); out.deletes.push(...r.deletes); out.commands.push(...r.commands); out.text += r.text; }
  };
  for (const s of sources.slice(0, 12)) {
    const dir = s.cwd ?? cwd;
    const npm = /^(npm|pnpm|yarn|bun)$/.test(s.runner) && /^\w+ (?:run(?:-script)? )?(\S+)/.exec(s.target);
    if (npm) { // gli script di package.json sono comandi di shell
      try { const j = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).scripts ?? {}; for (const k of [`pre${npm[1]}`, npm[1], `post${npm[1]}`]) if (typeof j[k] === 'string') await shell(j[k], dir, isWinPath(dir)); } catch { /* nessun package.json leggibile */ }
      continue;
    }
    const file = isAbs(s.target) ? s.target : null; let code = s.code ?? null;
    if (code === null) {
      if (!file) continue;
      try {
        const st = fs.statSync(file); if (!st.isFile()) continue;
        if (st.size > MAX) { if (kindOf(s.runner, file) !== 'other') out.reasons.add('Script troppo grande per essere controllato'); continue; }
        const b = fs.readFileSync(file); if (b.includes(0)) continue; code = b.toString('utf8');
      } catch (e) { if (e.code !== 'ENOENT') out.reasons.add('Script non leggibile'); continue; }
    }
    out.text += `${code.slice(0, 200000)}\n`; const label = file ? base(file) : 'codice inline';
    const found = (how) => out.deletes.push({ path: file ?? dir, how, type: 'script' });
    const kind = kindOf(s.runner, file, code);
    if (kind === 'shell') { if (file) await shell(code, dir); continue; } // quello inline è già analizzato
    if (kind === 'windows') { await shell(code, dir, true); continue; }
    if (kind === 'python') {
      const r = await python(file && s.code == null ? { path: file } : { code, cwd: dir });
      if (r && !r.errors.length) {
        for (const d of r.deletes) found(`${base(d.file)}, riga ${d.line}: cancella ${d.what}`);
        for (const c of r.commands) await shell(c.what, dir);
        if (r.hidden.length) out.reasons.add(`Contiene codice che non si può verificare (${r.hidden[0].what})`);
        if (r.kills.length) out.reasons.add('Ferma altri processi');
        out.text += r.strings.join('\n'); continue;
      }
      if (/\b(os\.(remove|unlink|rmdir)|rmtree)|\.unlink\(/.test(code)) found(`${label}: contiene cancellazioni`);
      else out.reasons.add('Script Python non verificabile');
      continue;
    }
    if (kind === 'js') { if (JS_DELETE.test(code)) found(`${label}: contiene cancellazioni`); if (JS_HIDDEN.test(code)) out.reasons.add('Contiene codice che non si può verificare'); continue; }
    if (OTHER_DELETE.test(code)) found(`${label}: contiene cancellazioni`);
  }
  return out;
}
