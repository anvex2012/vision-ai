// Created by anvex2012
// Percorsi di macOS, Linux e Windows. Il formato si riconosce dal percorso stesso.
import path from 'node:path';

const WIN = /^(?:[A-Za-z]:(?:[\\/]|$)|\\\\)/;
export const isWinPath = (p) => WIN.test(p ?? '');
export const lib = (...p) => (p.some(isWinPath) ? path.win32 : path.posix);
export const isAbs = (p) => isWinPath(p) || !!p?.startsWith('/');
export const base = (p) => lib(p).basename(p);
export const dirname = (p) => lib(p).dirname(p);
// Forma confrontabile: solo Linux distingue maiuscole e minuscole.
export function norm(p) {
  let s = isWinPath(p) ? p.replaceAll('\\', '/').toLowerCase() : process.platform === 'linux' ? p : p.toLowerCase();
  if (s.length > 1) s = s.replace(/\/+$/, '');
  return s || '/';
}
export const under = (p, dir) => { const a = norm(p); const b = norm(dir); return a === b || a.startsWith(b === '/' ? b : `${b}/`); };

export function resolvePath(p, cwd, home) {
  if (!p) return p;
  if (p.startsWith('file://')) { p = p.slice(7); try { p = decodeURIComponent(p); } catch { /* resta com'è */ } p = p.replace(/^\/(?=[A-Za-z]:)/, ''); }
  p = p.replace(/^(~|\$HOME|\$\{HOME\}|\$env:USERPROFILE|%USERPROFILE%)(?=[\\/]|$)/i, () => home);
  if (/^[$%]/.test(p)) return p; // variabile ignota: meglio mostrarla che inventare un percorso
  if (isWinPath(cwd) || isWinPath(p) || (isWinPath(home) && !cwd)) {
    p = p.replace(/^\/([a-z])(?=\/|$)/i, (_, d) => `${d.toUpperCase()}:/`); // /c/Users di Git Bash
    return path.win32.resolve(isWinPath(cwd) ? cwd : 'C:\\', p);
  }
  return /^[$%]/.test(cwd ?? '') && !p.startsWith('/') ? path.posix.join(cwd, p) : path.posix.resolve(cwd || '/', p);
}
