// Created by anvex2012
// Avvio con il computer. Electron lo gestisce su macOS e Windows; su Linux si usa lo standard XDG.
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

export const HIDDEN = '--nascosto';
const file = path.join(process.env.XDG_CONFIG_HOME || path.join(app.getPath('home'), '.config'), 'autostart/vision-ai.desktop'); const LINUX = process.platform === 'linux'; const args = process.platform === 'win32' ? { args: [HIDDEN] } : {};
export const autostart = () => (LINUX ? fs.existsSync(file) : app.getLoginItemSettings(args).openAtLogin);
export function setAutostart(on) {
  if (!LINUX) { app.setLoginItemSettings({ openAtLogin: on, ...args }); return; }
  if (!on) { fs.rmSync(file, { force: true }); return; }
  const exe = (process.env.APPIMAGE ?? process.execPath).replace(/[\\"`$]/g, '\\$&').replaceAll('%', '%%'); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `[Desktop Entry]\nType=Application\nName=Vision AI\nExec="${exe}" ${HIDDEN}\n`);
}
export const startedHidden = () => process.argv.includes(HIDDEN) || (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin);
