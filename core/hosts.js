// Created by anvex2012
// Server nominati nei comandi e nelle connessioni: conosciuti, della rete locale o sconosciuti.
import { isIP } from 'node:net';

// Vale anche per i sottodomini.
export const KNOWN = ['anthropic.com', 'claude.ai', 'claude.com', 'openai.com', 'chatgpt.com', 'cursor.com', 'cursor.sh', 'githubcopilot.com', 'github.com', 'githubusercontent.com', 'githubassets.com', 'ghcr.io', 'gitlab.com', 'bitbucket.org', 'npmjs.org', 'npmjs.com', 'yarnpkg.com', 'nodejs.org', 'pypi.org', 'pythonhosted.org', 'python.org', 'crates.io', 'rust-lang.org', 'go.dev', 'golang.org', 'rubygems.org', 'docker.io', 'docker.com', 'brew.sh', 'debian.org', 'ubuntu.com', 'apple.com', 'microsoft.com', 'mozilla.org', 'w3.org'];
// Nomi da tradurre in indirizzi, per riconoscere le connessioni aperte.
export const COMMON = ['api.anthropic.com', 'claude.ai', 'platform.claude.com', 'mcp-proxy.anthropic.com', 'statsig.anthropic.com', 'api.openai.com', 'chatgpt.com', 'api2.cursor.sh', 'api.githubcopilot.com', 'github.com', 'api.github.com', 'codeload.github.com', 'raw.githubusercontent.com', 'registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org', 'static.crates.io', 'index.crates.io', 'proxy.golang.org', 'registry-1.docker.io'];

const SCHEME = /^[a-z][\w+.-]*:\/\//i;
const clean = (h) => h.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
// Nome del server in un indirizzo; '?' se non si può leggere, '' se non è un indirizzo.
export function hostOf(text) {
  const s = String(text ?? '').trim(); const rest = s.replace(SCHEME, ''); if (!rest) return '';
  if (/[$`{}\\…*]/.test(rest.split(/[/?#]/)[0])) return '?';
  try { return clean(new URL(`http://${rest}`).hostname); } catch { return ''; }
}
export function cleanIp(ip) {
  let s = clean(String(ip)).replace(/%.*$/, ''); if (s.includes(':')) { try { s = clean(new URL(`http://[${s}]`).hostname); } catch { return s; } }
  const m = /^::ffff:([\da-f]{1,4}):([\da-f]{1,4})$/.exec(s); if (!m) return s;
  const n = [m[1], m[2]].map((x) => parseInt(x, 16)); return n.flatMap((x) => [x >> 8, x & 255]).join('.');
}
export const isLoopback = (ip) => /^127\.|^::1$|^0\.0\.0\.0$|^::$/.test(ip);
function isLocal(h) {
  const v = isIP(h); if (!v) return !h.includes('.') || /\.(localhost|local)$/.test(h);
  return isLoopback(h) || (v === 4 ? h !== '169.254.169.254' && /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) : /^(f[cd]|fe[89ab])/.test(h));
}
export function serverKind(host, servers = []) {
  if (!host || host === '?') return 'unknown';
  if ([...KNOWN, ...servers].some((k) => host === k || (!isIP(host) && host.endsWith(`.${k}`)))) return 'known';
  return isLocal(host) ? 'local' : 'unknown';
}
// Server aggiunto dall'utente: un nome completo o un indirizzo IP, mai un suffisso come «com».
export function serverName(text) { const h = hostOf(String(text ?? '').trim().replace(/^\*\./, '')); return h && h !== '?' && (isIP(h) || /^[a-z\d-]+(\.[a-z\d-]+)+$/.test(h)) ? h : null; }

const NET = /^(curl|wget|https?|xh|aria2c|iwr|irm|invoke-webrequest|invoke-restmethod|nc|ncat|telnet|ftp|websocat)$/i;
const QUIET = /^(echo|printf|e?grep|fgrep|rg|sed|awk|jq|test|\[|true|cat|gh|export|write-host|write-output|select-string)$/i; // citano indirizzi senza collegarsi
const GIT = /^(clone|fetch|pull|push|ls-remote|remote|submodule)$/;
const SHORT = { curl: 'AbCcdDeEFhHKmoPQrtTuUwXyYz', wget: 'ABDeIlOoPQRtTUwX' };
const LONG = { curl: /^--(data|data-raw|data-binary|data-urlencode|json|header|output|output-dir|request|user|user-agent|referer|form|form-string|upload-file|cookie|cookie-jar|max-time|connect-timeout|write-out|retry|retry-delay|retry-max-time|cacert|cert|key|range|limit-rate)$/, wget: /^--(header|output-document|output-file|directory-prefix|post-data|post-file|method|body-data|user-agent|timeout|tries|user|password)$/ };
const HIDDEN = { curl: /^(--config|--resolve|--connect-to|-[a-zA-Z]*K)(=|$)/, wget: /^(--input-file|--execute|-[a-zA-Z]*[ie]$)/ }; // l'indirizzo vero è altrove
// Vero se l'opzione usa l'argomento seguente come valore.
function takesNext(cmd, a) {
  if (a.startsWith('--')) return !!LONG[cmd]?.test(a);
  if (!SHORT[cmd] || !/^-[a-zA-Z]/.test(a)) return false;
  for (let i = 1; i < a.length; i++) if (SHORT[cmd].includes(a[i])) return i === a.length - 1;
  return false;
}
function direct(cmd, args) {
  if (args.length && args.length < 3 && /^(-V|--version|-h|--help|--manual)$/.test(args[0])) return [];
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]; if (HIDDEN[cmd]?.test(a)) out.push('?');
    if (takesNext(cmd, a)) { i++; continue; }
    const long = /^--?(?:url|proxy|uri)=(.+)$/i.exec(a); if (long) out.push(hostOf(long[1]));
    else if (SCHEME.test(a)) out.push(hostOf(a));
    else if (a.startsWith('-')) continue;
    else if (/^\$/.test(a)) out.push('?');
    else if (/^(localhost|[\w-]+(\.[\w-]+)+|\[[\da-f:]+\])(:\d+)?([/?#]|$)/i.test(a)) out.push(hostOf(a));
  }
  return out.length ? out : ['?'];
}
function git(args) {
  let i = 0; while (args[i]?.startsWith('-')) i += /^-[cC]$/.test(args[i]) ? 2 : 1;
  if (!GIT.test(args[i] ?? '')) return [];
  return args.slice(i + 1).flatMap((a) => (SCHEME.test(a) ? [hostOf(a)] : /^(?:[\w.-]+@)?([\w-]+(?:\.[\w-]+)+):/.exec(a)?.[1]?.toLowerCase() ?? []));
}
export function commandHosts(commands, raw = '') {
  const out = [];
  for (const { cmd, args } of commands ?? []) {
    const c = cmd.toLowerCase();
    if (NET.test(c)) out.push(...direct(c, args));
    else if (c === 'git') out.push(...git(args));
    else if (c === 'xargs') { if (args.some((a) => NET.test(a.split('/').at(-1)))) out.push('?'); } else if (!QUIET.test(c)) for (const a of args) { const m = /^(?:--?[\w-]+=)?(?:git\+)?([a-z][\w+.-]*:\/\/.*)$/is.exec(a); if (m && !/^(file|data|app):/i.test(m[1])) out.push(hostOf(m[1])); }
  }
  for (const m of String(raw).matchAll(/\/dev\/(?:tcp|udp)\/([^/\s"']+)/g)) out.push(hostOf(m[1]));
  return [...new Set(out.filter(Boolean))];
}
// Indirizzi scritti nel codice, solo se il codice usa la rete. I commenti non contano.
const NETCODE = /\b(requests|httpx|aiohttp|urllib|urlopen|http\.client|HTTPSConnection|socket|websockets?|axios|fetch|got|undici|https?\.(get|request)|WebSocket|XMLHttpRequest|net\.connect|Net::HTTP|LWP|curl_init|file_get_contents)\b/;
export function codeHosts(text) {
  const s = String(text ?? '').replace(/^\s*(#|\/\/|\*).*$/gm, ''); if (!NETCODE.test(s)) return [];
  return [...new Set([...s.matchAll(/\b(?:https?|wss?|ftp):\/\/[^\s'"`<>)\],;]+/gi)].map((m) => hostOf(m[0])).filter((h) => h && h !== '?'))];
}
