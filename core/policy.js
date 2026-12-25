// Created by anvex2012
// Decide quali azioni richiedono il consenso.
import os from 'node:os';
import { isAbs, under } from './paths.js';
import { codeHosts, commandHosts, serverKind } from './hosts.js';

// Dalla meno alla più severa.
export const MODES = { full: 0, auto: 1, manual: 2 };
export const isMode = (m) => Object.hasOwn(MODES, m);
// I livelli delle versioni precedenti non diventano mai meno severi.
export const modeOf = (c) => (isMode(c?.mode) ? c.mode : c?.mode === undefined && ['commands', 'all'].includes(c?.level) ? 'manual' : 'auto');
const SENSITIVE = /(^|[\s"'=:/\\~])(\.ssh|\.aws|\.gnupg|\.netrc|\.env(\.(?!example|sample|template)[\w-]+)?|\.zsh_history|\.bash_history|id_(rsa|ed25519|ecdsa)|auth\.json|Library\/(Keychains|Messages|Cookies|Mail)|Microsoft[\\/](Credentials|Protect|Vault)|\.local\/share\/keyrings)(?=$|[\s"';|&/\\)])/i;
const GUARD = /\.vision-ai\b|vision-hook|vision-core\b|\.claude[\\/]+settings|\.codex[\\/]+(hooks|config)|\.copilot[\\/]+hooks|\.cursor[\\/]+hooks/i;
const DANGER = {
  sudo: 'Chiede i permessi di amministratore', kill: 'Ferma altri processi', pkill: 'Ferma altri processi', killall: 'Ferma altri processi',
  dd: 'Scrive direttamente sul disco', diskutil: 'Modifica i dischi', launchctl: 'Modifica i servizi di avvio', crontab: 'Modifica le attività pianificate', osascript: 'Controlla altre app',
  security: 'Accede al Portachiavi', chown: 'Cambia il proprietario dei file', shutdown: 'Spegne il computer', reboot: 'Riavvia il computer', halt: 'Spegne il computer',
  ssh: 'Si collega a un altro computer', scp: 'Copia file su un altro computer', sftp: 'Copia file su un altro computer', nc: 'Apre una connessione di rete', tccutil: 'Modifica la privacy di macOS',
  systemctl: 'Modifica i servizi di sistema', useradd: 'Modifica gli utenti', userdel: 'Modifica gli utenti', mount: 'Modifica i dischi', umount: 'Modifica i dischi', iptables: 'Modifica il firewall', doas: 'Chiede i permessi di amministratore', pkexec: 'Chiede i permessi di amministratore', poweroff: 'Spegne il computer',
  'stop-process': 'Ferma altri processi', spps: 'Ferma altri processi', taskkill: 'Ferma altri processi', runas: 'Chiede i permessi di amministratore', schtasks: 'Modifica le attività pianificate', 'register-scheduledtask': 'Modifica le attività pianificate', reg: 'Modifica il registro di sistema', 'set-executionpolicy': 'Riduce la sicurezza di PowerShell', netsh: 'Modifica la rete', format: 'Formatta un disco', 'format-volume': 'Formatta un disco', 'clear-disk': 'Cancella un disco', diskpart: 'Modifica i dischi', bcdedit: 'Modifica l’avvio di Windows', vssadmin: 'Modifica i backup di Windows', 'stop-computer': 'Spegne il computer', 'restart-computer': 'Riavvia il computer', 'set-mppreference': 'Modifica l’antivirus', encoded: 'Esegue un comando codificato', 'pipe-shell': 'Esegue codice ricevuto da un altro comando',
};

export function isTemp(p, home = os.homedir()) {
  if (/[$%]/.test(p)) return false; const strictly = (d) => under(p, d) && !under(d, p);
  return strictly(`${home}/AppData/Local/Temp`) || (['/tmp', '/private/tmp', '/var/tmp', os.tmpdir(), `/private${os.tmpdir()}`].some(strictly) && !under(p, home));
}

export function assess(f, cwd, mode = 'auto', home = os.homedir(), servers = []) {
  f = { reads: [], writes: [], deletes: [], ...f };
  const reasons = new Set(); const command = f.commands !== undefined;
  const del = f.deletes.filter((d) => !isAbs(d.path) || !isTemp(d.path, home));
  if (del.some((d) => d.type === 'delete')) reasons.add('Cancella file');
  if (del.some((d) => d.type === 'discard')) reasons.add('Scarta modifiche non salvate in Git');
  if (del.some((d) => d.type === 'other')) reasons.add('Elimina dati o risorse');
  for (const { cmd, args } of f.commands ?? []) {
    if (DANGER[cmd] && !(cmd === 'kill' && args[0] === '-0')) reasons.add(DANGER[cmd]);
    if (cmd.startsWith('mkfs')) reasons.add('Formatta un disco');
    if (cmd === 'git' && args.includes('push')) reasons.add('Pubblica modifiche su un server Git');
    if (/^(npm|pnpm|yarn|cargo|twine)$/.test(cmd) && /^(publish|upload)$/.test(args[0])) reasons.add('Pubblica un pacchetto');
    if (cmd === 'chmod' && args.some((a) => /^-\w*R|^0?777$/.test(a))) reasons.add('Cambia i permessi dei file');
    if (cmd === 'defaults' && /^(write|delete)$/.test(args[0])) reasons.add('Modifica le impostazioni di macOS');
  }
  if (f.deletes.some((d) => d.type === 'script')) reasons.add('Uno script può cancellare file');
  for (const r of f.extraReasons ?? []) reasons.add(r);
  const text = `${f.raw}\n${f.scriptText ?? ''}`;
  const paths = [...f.reads, ...f.writes, ...f.deletes.map((d) => d.path)];
  if (paths.some((p) => SENSITIVE.test(p)) || (command && SENSITIVE.test(text))) reasons.add('Tocca dati sensibili');
  if (GUARD.test(command ? text : [...f.writes, ...f.deletes.map((d) => d.path)].join('\n'))) reasons.add('Può modificare la protezione di Vision AI');
  const own = [`${home}/.claude/projects`, `${home}/.claude/plans`];
  if (cwd && f.writes.some((p) => !under(p, cwd) && !isTemp(p, home) && !own.some((d) => under(p, d)))) reasons.add('Scrive fuori dalla cartella del progetto');
  for (const h of new Set([...(f.hosts ?? []), ...commandHosts(f.commands, f.raw), ...codeHosts(f.scriptText)])) if (serverKind(h, servers) === 'unknown') reasons.add(h === '?' ? 'Si collega a un server che non si può leggere dal comando' : `Si collega a un server sconosciuto: ${h}`);
  const ask = mode === 'manual' || (mode !== 'full' && reasons.size > 0);
  return { ask, reasons: [...reasons] };
}
