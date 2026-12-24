// Created by anvex2012
import { app, BrowserWindow, Menu, Notification, Tray, dialog, ipcMain, nativeImage, nativeTheme, protocol } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { Service } from '../core/service.js';
import { ask, denyAll, setup } from './alert.js';
import { HIDDEN, autostart, setAutostart, startedHidden } from './autostart.js';

const ROOT = path.join(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');
const NATIVE = app.isPackaged ? path.join(process.resourcesPath, 'native') : path.join(ROOT, 'build/native', `${process.platform}-${process.arch}`);
const MAC = process.platform === 'darwin'; const BAR = 38;
const ORIGIN = 'app://vision';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

let win = null; let tray = null; let service = null; let quitting = false;

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv) => { if (!argv.includes(HIDDEN)) open(); });
  app.on('activate', () => open());
  app.on('window-all-closed', () => {}); // continua a osservare in sottofondo
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => { denyAll(); service?.close(); });
  app.on('web-contents-created', (_e, c) => { c.setWindowOpenHandler(() => ({ action: 'deny' })); c.on('will-navigate', (e) => e.preventDefault()); c.on('will-attach-webview', (e) => e.preventDefault()); });
  app.whenReady().then(start).catch((e) => { dialog.showErrorBox('Vision AI non può avviarsi', e.message); app.exit(1); });
}

function serve(request) {
  const url = new URL(request.url); const name = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).slice(1);
  const file = path.resolve(DIST, name); const type = TYPES[path.extname(file)];
  if (url.host !== 'vision' || !type || !file.startsWith(DIST + path.sep)) return new Response(null, { status: 404 });
  try { return new Response(fs.readFileSync(file), { headers: { 'content-type': type, 'content-security-policy': CSP, 'x-content-type-options': 'nosniff' } }); } catch { return new Response(null, { status: 404 }); }
}

const colors = () => (nativeTheme.shouldUseDarkColors ? { color: '#1d1f21', symbolColor: '#eceeef' } : { color: '#ffffff', symbolColor: '#1b1d1f' });
const frame = () => (MAC ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 }, vibrancy: 'sidebar', visualEffectState: 'followWindow', backgroundColor: '#00000000' } : { titleBarStyle: 'hidden', titleBarOverlay: { ...colors(), height: BAR }, backgroundColor: colors().color, icon: path.join(ROOT, 'assets/icon.png') });

function open(view) {
  if (!win) {
    win = new BrowserWindow({
      width: 1180, height: 780, minWidth: 820, minHeight: 540, show: false, title: 'Vision AI', ...frame(),
      webPreferences: { preload: path.join(import.meta.dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
    });
    win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
    win.on('closed', () => { win = null; });
    win.once('ready-to-show', () => win.show());
    win.loadURL(`${ORIGIN}/`);
  } else { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  if (view) win.webContents.send('vision:open', view);
}

async function call(event, name, args) {
  if (!event.senderFrame?.url.startsWith(`${ORIGIN}/`)) throw new Error('origine non consentita');
  if (name === 'kill') {
    const p = service.tracker.find(Number(args?.pid), args?.start); if (!p) return { ok: false, message: 'Questo processo non è più in esecuzione.' };
    const { response } = await dialog.showMessageBox(win, { type: 'warning', message: 'Fermare questo processo e tutti quelli che ha avviato?', detail: `${p.cmd.slice(0, 400)}\n\nIl lavoro non salvato può andare perso.`, buttons: ['Annulla', 'Ferma'], defaultId: 0, cancelId: 0 });
    if (response !== 1) return { ok: false, canceled: true };
  }
  return service.call(name, args);
}

function menu() {
  const g = service.call('guard'); const on = g.agents.filter((a) => a.on && a.installed).length;
  tray.setToolTip(on ? 'Vision AI: protezione attiva' : 'Vision AI: protezione spenta');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: on ? 'Protezione attiva' : 'Protezione spenta', enabled: false },
    { label: 'Apri Vision AI', click: () => open() }, { label: 'Cancellazioni', click: () => open('delete') }, { label: 'Processi', click: () => open('process') }, { label: 'Protezione…', click: () => open('guard') }, { type: 'separator' },
    { label: 'Apri all’accensione del computer', type: 'checkbox', checked: autostart(), enabled: app.isPackaged, click: (i) => setAutostart(i.checked) }, { type: 'separator' },
    { label: 'Esci da Vision AI', click: () => app.quit() },
  ]));
}

async function start() {
  protocol.handle('app', serve); setup(); if (process.platform === 'win32') app.setAppUserModelId('local.vision-ai');
  service = new Service({ nativeDir: NATIVE, ask, app: { command: process.env.APPIMAGE ?? process.execPath, args: app.isPackaged ? [HIDDEN] : [ROOT, HIDDEN] } }); ipcMain.handle('vision:call', call);
  const icon = nativeImage.createFromPath(path.join(ROOT, MAC ? 'assets/trayTemplate.png' : 'assets/tray.png')); if (MAC) icon.setTemplateImage(true); tray = new Tray(icon); if (!MAC) tray.on('click', () => open()); menu();
  if (!MAC) nativeTheme.on('updated', () => win?.setTitleBarOverlay({ ...colors(), height: BAR }));
  let shown = '';
  service.on('change', () => { win?.webContents.send('vision:change'); const s = JSON.stringify(service.call('guard').agents.map((a) => [a.on, a.installed])); if (s !== shown) { shown = s; menu(); } });
  service.on('vanished', (e) => { if (!service.collector.ready || !Notification.isSupported()) return; const n = new Notification({ title: e.deletes.length === 1 ? 'Un file è sparito dal disco' : `${e.deletes.length} file spariti dal disco`, body: `${e.cwd}\nNessun comando lo aveva dichiarato.` }); n.on('click', () => open('delete')); n.show(); });
  Menu.setApplicationMenu(Menu.buildFromTemplate([...(MAC ? [{ role: 'appMenu' }] : []), { role: 'editMenu' }, { label: 'Vista', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] }, { role: 'windowMenu' }]));
  if (!startedHidden()) open(); await service.start();
}
