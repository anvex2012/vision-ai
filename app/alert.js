// Created by anvex2012
// Finestra Nega / Acconsenti. Una richiesta alla volta; le altre aspettano con il loro tempo.
// Decide solo questo processo: la pagina può inviare unicamente la risposta alla propria richiesta.
import { app, BrowserWindow, ipcMain, screen, systemPreferences } from 'electron';
import path from 'node:path';
import { TIMEOUT } from '../core/channel.js';

const MAC = process.platform === 'darwin'; const WIDTH = 580; const READ_TIME = 600; // ms prima che «Acconsenti» valga: evita i clic accidentali
const clean = (s, n) => String(s ?? '').slice(0, n).replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '\ufffd'); // caratteri invisibili che possono falsare il testo
const list = (l, n) => (Array.isArray(l) ? l : []).slice(0, n).map((x) => clean(x, 500));
const queue = []; let current = null;

export function ask(request, signal) {
  return new Promise((resolve) => {
    const total = Math.min(Math.max(Number(request.timeout) || TIMEOUT, 1), TIMEOUT) * 1000;
    const item = { data: { agent: clean(request.agent, 60), title: clean(request.title, 300), action: clean(request.action, 6000), folder: clean(request.folder, 1000), reasons: list(request.reasons, 12), items: list(request.items, 12), total, until: Date.now() + total } };
    item.finish = (answer) => {
      if (item.done) return; item.done = true; clearTimeout(item.timer); resolve(answer);
      const i = queue.indexOf(item); if (i >= 0) queue.splice(i, 1); if (current === item) { current = null; close(item); next(); } else waiting();
    };
    item.timer = setTimeout(() => item.finish('timeout'), total); signal?.addEventListener('abort', () => item.finish('error'), { once: true });
    queue.push(item); if (current) waiting(); else next();
  });
}
const waiting = () => current?.win?.webContents.send('alert:waiting', queue.length);
function next() { current = queue.shift() ?? null; if (current) { try { show(current); } catch (e) { console.error(e); current.finish('error'); } } }
function close(item) { for (const w of [item.win, ...(item.dim ?? [])]) if (w && !w.isDestroyed()) w.destroy(); clearInterval(item.shake); if (item.bounce !== undefined) app.dock?.cancelBounce(item.bounce); }

function show(item) {
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const win = item.win = new BrowserWindow({
    width: WIDTH, height: 420, x: Math.round(area.x + (area.width - WIDTH) / 2), y: Math.round(area.y + area.height * 0.18), show: false, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: false, alwaysOnTop: true, acceptFirstMouse: false, title: 'Vision AI: serve il tuo consenso',
    webPreferences: { preload: path.join(import.meta.dirname, 'alert.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver'); if (process.platform !== 'win32') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  win.on('closed', () => item.finish('deny')); win.webContents.on('render-process-gone', () => item.finish('error')); win.webContents.on('did-fail-load', () => item.finish('error'));
  win.loadURL('app://vision/alert.html').catch(() => item.finish('error'));
}
function reveal(item, height) {
  const { win } = item; const area = screen.getDisplayMatching(win.getBounds()).workArea; const h = Math.min(Math.max(Math.ceil(Number(height)) || 0, 220), Math.round(area.height * 0.8));
  win.setContentSize(WIDTH, h); if (item.shown) return; item.shown = Date.now();
  const [x] = win.getPosition(); const y = Math.round(area.y + (area.height - h) * 0.3); win.setPosition(x, y);
  const calm = !item.data.reasons.length; // nessun rischio trovato: si chiede senza oscurare lo schermo
  if (process.platform !== 'linux' && !calm) item.dim = screen.getAllDisplays().map((d) => { // su Linux la trasparenza dipende dal desktop
    const w = new BrowserWindow({ ...d.bounds, show: false, frame: false, focusable: false, resizable: false, movable: false, hasShadow: false, skipTaskbar: true, enableLargerThanScreen: true, roundedCorners: false, backgroundColor: '#000000', opacity: 0.5 });
    w.setIgnoreMouseEvents(true); w.setAlwaysOnTop(true, 'pop-up-menu'); w.showInactive(); return w;
  });
  setTimeout(() => item.dim?.forEach((w) => { if (!w.isDestroyed()) w.destroy(); }), 5000);
  win.show(); win.moveTop(); win.focus(); if (MAC) { app.focus({ steal: true }); item.bounce = app.dock?.bounce('critical'); } else win.flashFrame(true);
  if (!calm && !systemPreferences.getAnimationSettings().prefersReducedMotion) { const steps = [14, -14, 12, -12, 9, -9, 6, -6, 3, -3, 0]; item.shake = setInterval(() => { const s = steps.shift(); if (s === undefined || win.isDestroyed()) clearInterval(item.shake); else win.setPosition(x + s, y); }, 34); }
}

const own = (e) => (current?.win && !current.win.isDestroyed() && e.sender === current.win.webContents && e.senderFrame === e.sender.mainFrame ? current : null);
export function setup() {
  ipcMain.handle('alert:data', (e) => { const i = own(e); if (!i) throw new Error('nessuna richiesta'); return { ...i.data, waiting: queue.length }; });
  ipcMain.on('alert:size', (e, h) => { const i = own(e); if (i) reveal(i, h); });
  ipcMain.on('alert:answer', (e, a) => { const i = own(e); if (i?.shown && (a === 'deny' || (a === 'allow' && Date.now() - i.shown >= READ_TIME))) i.finish(a); });
}
export const denyAll = () => { for (const i of [...queue]) i.finish('error'); current?.finish('error'); };
