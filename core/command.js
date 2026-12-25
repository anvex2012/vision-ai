// Created by anvex2012
// Installa il comando «vision»: un collegamento, in una cartella che il terminale già conosce, alla copia in ~/.vision-ai.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runtimeDir } from './guard.js';

const WIN = process.platform === 'win32'; const FALLBACK = '.local/bin';
const places = (home) => ['/opt/homebrew/bin', '/usr/local/bin', path.join(home, FALLBACK), path.join(home, 'bin')];
const target = (home) => path.join(runtimeDir(home), 'bin/vision');
const mine = (file, home) => { try { return fs.readlinkSync(file) === target(home); } catch { return false; } };
const exists = (file) => { try { fs.lstatSync(file); return true; } catch { return false; } };
const writable = (d) => { try { fs.accessSync(d, fs.constants.W_OK); return fs.statSync(d).isDirectory(); } catch { return false; } };

// Le cartelle dei comandi viste dal terminale dell'utente: un'app aperta dal Finder ne conosce molte meno.
const loginPath = () => new Promise((ok) => {
  const p = execFile(process.env.SHELL || '/bin/sh', ['-ilc', 'printf "\\n@@%s@@\\n" "$PATH"'], { timeout: 5000 }, (_e, out) => ok(/@@(.*)@@/.exec(String(out))?.[1] ?? process.env.PATH ?? '')); p.stdin?.end();
});

export function commandState(home = os.homedir(), { dirs = places(home) } = {}) {
  const file = WIN ? null : [...dirs, path.join(home, FALLBACK)].map((d) => path.join(d, 'vision')).find((f) => mine(f, home)); return { supported: !WIN, installed: !!file, file: file ?? null };
}
const install = (home, dirs, PATH, deploy) => {
  const known = PATH.split(':').filter(Boolean); const other = [...new Set([...known, path.join(home, FALLBACK)])].map((d) => path.join(d, 'vision')).find((f) => exists(f) && !mine(f, home));
  if (other) return { ok: false, message: `Esiste già un altro comando vision in ${path.dirname(other)}: non lo sostituisco.` };
  const dir = dirs.find((d) => known.includes(d) && writable(d)) ?? path.join(home, FALLBACK); const file = path.join(dir, 'vision');
  deploy(); fs.mkdirSync(dir, { recursive: true }); if (!mine(file, home)) fs.symlinkSync(target(home), file);
  return { ok: true, file, message: known.includes(dir) ? 'Fatto. Apri una nuova finestra del terminale e scrivi: vision' : `Fatto. Per usarlo aggiungi questa riga al file di avvio del terminale (~/.zshrc): export PATH="$HOME/${FALLBACK}:$PATH"` };
};
export function installCommand(home = os.homedir(), { dirs = places(home), PATH, deploy }) {
  if (WIN) return { ok: false, message: 'Il comando per ora esiste solo su macOS e Linux.' };
  const old = commandState(home, { dirs }); if (old.installed) { deploy(); return { ok: true, file: old.file, message: null }; }
  return PATH === undefined ? loginPath().then((p) => install(home, dirs, p, deploy)) : install(home, dirs, PATH, deploy);
}
// Toglie solo i collegamenti creati da Vision AI.
export function removeCommand(home = os.homedir(), { dirs = places(home) } = {}) {
  for (let s; (s = commandState(home, { dirs })).installed;) fs.unlinkSync(s.file); return { ok: true, message: null };
}
