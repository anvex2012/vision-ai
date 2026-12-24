// Created by anvex2012
// Canale locale tra il controllo (lanciato dagli agenti) e l'app che mostra l'avviso.
// Socket Unix nella cartella privata, o named pipe su Windows. Entrambe le parti dimostrano di
// conoscere il segreto salvato nella cartella dell'utente, così nessuno può fingersi l'altro.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export const TIMEOUT = 120;
export const dataDir = (home = os.homedir()) => path.join(home, '.vision-ai');
const ANSWERS = ['allow', 'deny', 'timeout', 'error'];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function address(home = os.homedir()) {
  const id = createHash('sha256').update(home).digest('hex').slice(0, 20);
  if (process.platform === 'win32') return `\\\\.\\pipe\\vision-ai-${id}`;
  const file = path.join(dataDir(home), 'app.sock'); return Buffer.byteLength(file) < 100 ? file : path.join('/tmp', `vision-ai-${id}.sock`);
}
function secret(home, create) {
  const file = path.join(dataDir(home), 'segreto'); try { return fs.readFileSync(file); } catch (e) { if (!create || e.code !== 'ENOENT') throw e; }
  fs.mkdirSync(dataDir(home), { recursive: true, mode: 0o700 }); try { fs.writeFileSync(file, randomBytes(32), { mode: 0o600, flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  return fs.readFileSync(file);
}
const sign = (key, ...parts) => createHmac('sha256', key).update(JSON.stringify(parts)).digest('hex');
const same = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
function readLine(socket, fn) { let s = ''; let done = false; socket.setEncoding('utf8'); socket.on('data', (d) => { if (done) return; s += d; const i = s.indexOf('\n'); if (i >= 0) { done = true; fn(s.slice(0, i)); } else if (s.length > 200000) socket.destroy(); }); }

// ask(richiesta, AbortSignal) -> 'allow' | 'deny' | 'timeout'. Il segnale scatta se l'agente rinuncia.
export async function serve(home, ask) {
  const key = secret(home, true); const at = address(home);
  const server = net.createServer((socket) => {
    const gone = new AbortController(); socket.on('error', () => {}); socket.on('close', () => gone.abort());
    readLine(socket, async (line) => {
      let m; try { m = JSON.parse(line); } catch { socket.destroy(); return; }
      if (typeof m.body !== 'string' || !same(m.mac, sign(key, 'richiesta', m.nonce, m.body))) { socket.destroy(); return; }
      let answer = 'error'; try { answer = await ask(JSON.parse(m.body), gone.signal); } catch (e) { console.error('Avviso non riuscito:', e.message); }
      if (!ANSWERS.includes(answer)) answer = 'error';
      if (!socket.destroyed) socket.end(`${JSON.stringify({ answer, mac: sign(key, 'risposta', m.nonce, answer) })}\n`);
    });
  });
  const listen = () => new Promise((ok, no) => { server.once('error', no); server.listen(at, () => { server.off('error', no); ok(); }); });
  try { await listen(); } catch (e) {
    if (e.code !== 'EADDRINUSE' || process.platform === 'win32') throw e;
    const alive = await new Promise((r) => { const s = net.connect(at, () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });
    if (alive) throw e; fs.unlinkSync(at); await listen(); // resto di una chiusura improvvisa
  }
  if (process.platform !== 'win32') fs.chmodSync(at, 0o600);
  return server;
}

function once(request, home, limit) {
  return new Promise((ok, no) => {
    const key = secret(home, false); const nonce = randomBytes(16).toString('hex'); const body = JSON.stringify(request); let connected = false;
    const socket = net.connect(address(home), () => { connected = true; socket.write(`${JSON.stringify({ nonce, body, mac: sign(key, 'richiesta', nonce, body) })}\n`); });
    const timer = setTimeout(() => { socket.destroy(); ok('timeout'); }, limit * 1000); const finish = (a) => { clearTimeout(timer); socket.destroy(); ok(a); };
    readLine(socket, (line) => { try { const r = JSON.parse(line); finish(ANSWERS.includes(r.answer) && same(r.mac, sign(key, 'risposta', nonce, r.answer)) ? r.answer : 'error'); } catch { finish('error'); } });
    socket.on('error', (e) => { clearTimeout(timer); if (connected) ok('error'); else no(e); }); socket.on('close', () => finish('error'));
  });
}
function launch(home) {
  const { command, args } = JSON.parse(fs.readFileSync(path.join(dataDir(home), 'runtime/app.json'), 'utf8')); const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const p = spawn(command, args, { detached: true, stdio: 'ignore', env, cwd: home, windowsHide: true }); p.on('error', () => {}); p.unref();
}
// Chiede all'app; se è chiusa la avvia. Qualsiasi problema vale come rifiuto.
export async function askApp(request, home = os.homedir(), { start = launch, patience = 20000 } = {}) {
  const limit = (request.timeout ?? TIMEOUT) + 10; const until = Date.now() + patience; let started = false;
  for (;;) {
    try { return await once({ timeout: TIMEOUT, reasons: [], items: [], agent: 'Vision AI', ...request }, home, limit); } catch {
      if (!started) { started = true; try { start(home); } catch { return 'error'; } }
      if (Date.now() > until) return 'error'; await wait(200);
    }
  }
}
