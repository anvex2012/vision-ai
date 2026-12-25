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
function readLines(socket, fn, max = 200000) {
  let parts = []; let size = 0; socket.setEncoding('utf8');
  socket.on('data', (d) => { let i; while ((i = d.indexOf('\n')) >= 0) { const l = parts.join('') + d.slice(0, i); parts = []; size = 0; d = d.slice(i + 1); fn(l); if (socket.destroyed) return; } if (d) { parts.push(d); size += d.length; } if (size > max) socket.destroy(); });
}
const readLine = (socket, fn) => { let done = false; readLines(socket, (l) => { if (!done) { done = true; fn(l); } }); };

// ask(richiesta, AbortSignal) -> 'allow' | 'deny' | 'timeout'. Il segnale scatta se l'agente rinuncia.
// terminal(invia) -> { version, call(nome, dati), close() } apre una sessione del comando «vision».
export async function serve(home, ask, terminal) {
  const key = secret(home, true); const at = address(home);
  const server = net.createServer((socket) => {
    const gone = new AbortController(); socket.on('error', () => {}); socket.on('close', () => gone.abort());
    let on = null; let used = false;
    readLines(socket, async (line) => {
      if (on) { on(line); return; } if (used) return; used = true;
      let m; try { m = JSON.parse(line); } catch { socket.destroy(); return; }
      if (terminal && typeof m?.body === 'string' && same(m.mac, sign(key, 'terminale', m.nonce, m.body))) { on = session(socket, key, m.nonce, terminal); server.sessions.add(socket); socket.on('close', () => server.sessions.delete(socket)); return; }
      if (typeof m?.body !== 'string' || !same(m.mac, sign(key, 'richiesta', m.nonce, m.body))) { socket.destroy(); return; }
      let answer = 'error'; try { answer = await ask(JSON.parse(m.body), gone.signal); } catch (e) { console.error('Avviso non riuscito:', e.message); }
      if (!ANSWERS.includes(answer)) answer = 'error';
      if (!socket.destroyed) socket.end(`${JSON.stringify({ answer, mac: sign(key, 'risposta', m.nonce, answer) })}\n`);
    });
  });
  server.sessions = new Set(); const listen = () => new Promise((ok, no) => { server.once('error', no); server.listen(at, () => { server.off('error', no); ok(); }); });
  try { await listen(); } catch (e) {
    if (e.code !== 'EADDRINUSE' || process.platform === 'win32') throw e;
    const alive = await new Promise((r) => { const s = net.connect(at, () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });
    if (alive) throw e; fs.unlinkSync(at); await listen(); // resto di una chiusura improvvisa
  }
  if (process.platform !== 'win32') fs.chmodSync(at, 0o600);
  return server;
}

// Sessione del terminale. Ogni messaggio è firmato e numerato, nei due sensi. L'etichetta diversa da «richiesta»
// fa sì che un'app precedente chiuda la connessione invece di mostrare un avviso senza senso.
function session(socket, key, nonce, terminal) {
  const own = randomBytes(16).toString('hex'); let sent = 0; let got = 0;
  const push = (m) => { if (socket.destroyed || (m.news && socket.writableLength > 1e6)) return; const body = JSON.stringify(m); const n = sent++; socket.write(`${JSON.stringify({ own, n, body, mac: sign(key, 'app', nonce, own, n, body) })}\n`); };
  const side = terminal(push); socket.on('close', () => side.close()); push({ version: side.version });
  return async (line) => {
    let m; try { m = JSON.parse(line); } catch { socket.destroy(); return; }
    if (typeof m?.body !== 'string' || m.n !== got || !same(m.mac, sign(key, 'domanda', nonce, own, got, m.body))) { socket.destroy(); return; }
    got++; const q = JSON.parse(m.body); try { push({ id: q.id, result: (await side.call(q.name, q.args)) ?? null }); } catch (e) { push({ id: q.id, error: e.message }); }
  };
}
// Collegamento del terminale all'app aperta. onNews riceve «change» o «log»; onClose scatta se l'app si chiude.
export function connect(home = os.homedir()) {
  return new Promise((ok, no) => {
    const key = secret(home, false); const nonce = randomBytes(16).toString('hex'); const body = '{}'; const calls = new Map(); let own = null; let got = 0; let sent = 0; let connected = false;
    const link = { onNews: () => {}, onClose: () => {}, close: () => socket.destroy(), call: (name, args = {}) => new Promise((yes, fail) => { if (socket.destroyed) { fail(new Error('Vision AI è stata chiusa.')); return; } const n = sent++; const b = JSON.stringify({ id: n, name, args }); calls.set(n, [yes, fail]); socket.write(`${JSON.stringify({ n, body: b, mac: sign(key, 'domanda', nonce, own, n, b) })}\n`); }) };
    const socket = net.connect(address(home), () => { connected = true; socket.write(`${JSON.stringify({ nonce, body, mac: sign(key, 'terminale', nonce, body) })}\n`); });
    socket.on('error', (e) => { if (!connected) no(e); });
    socket.on('close', () => { if (!own) no(Object.assign(new Error('La versione di Vision AI aperta non conosce questo comando.'), { code: 'OLD' })); for (const [, fail] of calls.values()) fail(new Error('Vision AI è stata chiusa.')); calls.clear(); if (own) link.onClose(); });
    readLines(socket, (line) => {
      let m; try { m = JSON.parse(line); } catch { socket.destroy(); return; } if (typeof m?.body !== 'string' || m.n !== got || (own && m.own !== own) || !same(m.mac, sign(key, 'app', nonce, m.own, got, m.body))) { socket.destroy(); return; }
      const b = JSON.parse(m.body); if (!got++) { own = m.own; link.version = b.version; ok(link); return; }
      if (b.news) { link.onNews(b.news); return; } const c = calls.get(b.id); calls.delete(b.id); if (c) { if ('error' in b) c[1](new Error(b.error)); else c[0](b.result); }
    }, 256e6);
  });
}
// Come connect, ma se l'app è chiusa la avvia in sottofondo e aspetta.
export async function openApp(home = os.homedir(), { start = launch, patience = 20000, onStart = () => {} } = {}) {
  const until = Date.now() + patience; let started = false;
  for (;;) { try { return await connect(home); } catch (e) { if (e.code === 'OLD') throw e; if (!started) { started = true; onStart(); start(home); } if (Date.now() > until) throw e; await wait(150); } }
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
