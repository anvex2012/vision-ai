// Created by anvex2012
// Compila i componenti nativi in build/native/<sistema>-<architettura>.
//   node native/build.mjs          solo questo computer
//   node native/build.mjs --all    tutti i sistemi, con Zig (pip install ziglang)
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile); const DIR = import.meta.dirname; const OUT = path.join(DIR, '../build/native'); const HOST = `${process.platform}-${process.arch}`;
const TARGETS = { 'darwin-arm64': 'aarch64-macos.13.0', 'darwin-x64': 'x86_64-macos.13.0', 'linux-x64': 'x86_64-linux-musl', 'linux-arm64': 'aarch64-linux-musl', 'win32-x64': 'x86_64-windows-gnu', 'win32-arm64': 'aarch64-windows-gnu' };
const works = (c) => { try { execFileSync(c[0], [...c.slice(1), 'version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zig = [process.env.ZIG_PYTHON && [process.env.ZIG_PYTHON, '-m', 'ziglang'], ['zig'], ['python3', '-m', 'ziglang'], ['python', '-m', 'ziglang']].filter(Boolean).find(works);

async function build(key) {
  const [os] = key.split('-'); const out = path.join(OUT, key); const win = os === 'win32'; fs.mkdirSync(out, { recursive: true });
  // Su macOS si usa il compilatore di Apple, che firma i binari come richiede il sistema.
  const cc = os === 'darwin' && process.platform === 'darwin' ? ['xcrun', 'clang++', '-arch', key.endsWith('arm64') ? 'arm64' : 'x86_64', '-mmacosx-version-min=13.0'] : zig ? [...zig, 'c++', '-target', TARGETS[key], '-static', '-s'] : key === HOST && !win ? ['c++', '-static'] : null;
  if (!cc) throw new Error('serve Zig: pip install ziglang');
  const compile = (sources, name, extra = []) => {
    const file = path.join(out, name); const deps = [...sources, ...fs.readdirSync(DIR).filter((f) => f.endsWith('.hpp')), 'build.mjs'];
    try { const t = fs.statSync(file).mtimeMs; if (deps.every((d) => fs.statSync(path.join(DIR, d)).mtimeMs < t)) return null; } catch { /* da compilare */ }
    return run(cc[0], [...cc.slice(1), '-std=c++20', '-O2', '-Wall', '-Wextra', '-Werror', ...sources, '-o', file, ...extra], { cwd: DIR });
  };
  const platform = { darwin: 'platform_mac.cpp', linux: 'platform_linux.cpp', win32: 'platform_windows.cpp' }[os];
  await compile(['core.cpp', platform, ...(win ? [] : ['signal.S'])], win ? 'vision-core.exe' : 'vision-core', os === 'linux' ? ['-pthread'] : []);
  if (win) await compile(['launcher_windows.cpp'], 'vision-hook.exe', ['-municode']);
}
const keys = process.argv.includes('--all') ? Object.keys(TARGETS) : [HOST];
const results = await Promise.allSettled(keys.map(build));
results.forEach((r, i) => console.log(r.status === 'fulfilled' ? `✓ ${keys[i]}` : `✗ ${keys[i]}: ${String(r.reason.stderr || r.reason.message).slice(0, 1800)}`));
// Senza il componente nativo l'app funziona lo stesso su macOS e Linux, con meno precisione.
if (results.some((r) => r.status === 'rejected') && (process.argv.includes('--all') || process.platform === 'win32')) process.exitCode = 1;
