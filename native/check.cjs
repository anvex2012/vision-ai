// Created by anvex2012
// Eseguito da electron-builder dopo ogni pacchetto: i componenti nativi devono essere del sistema giusto.
const fs = require('node:fs'); const path = require('node:path');
const ARCH = { 1: 'x64', 3: 'arm64' };
const KIND = { darwin: (b, a) => b.readUInt32LE(0) === 0xfeedfacf && b.readUInt32LE(4) === { x64: 0x01000007, arm64: 0x0100000c }[a], linux: (b, a) => b.readUInt32BE(0) === 0x7f454c46 && b.readUInt16LE(18) === { x64: 62, arm64: 183 }[a], win32: (b, a) => { const pe = b.readUInt32LE(0x3c); return b.toString('latin1', 0, 2) === 'MZ' && b.readUInt16LE(pe + 4) === { x64: 0x8664, arm64: 0xaa64 }[a]; } };
exports.default = async ({ appOutDir, electronPlatformName: os, arch, packager }) => {
  const dir = path.join(appOutDir, os === 'darwin' ? `${packager.appInfo.productFilename}.app/Contents/Resources` : 'resources', 'native');
  for (const f of os === 'win32' ? ['vision-core.exe', 'vision-hook.exe'] : ['vision-core']) if (!KIND[os](fs.readFileSync(path.join(dir, f)), ARCH[arch])) throw new Error(`${f} non è per ${os} ${ARCH[arch]}`);
};
