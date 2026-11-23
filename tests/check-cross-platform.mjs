import fs from 'node:fs';
import path from 'node:path';

const projectDir = path.resolve(import.meta.dirname, '..');
const failures = [];
const checks = [];

function pass(msg) {
  checks.push(`OK: ${msg}`);
}
function fail(msg) {
  failures.push(`FAIL: ${msg}`);
}

// 1. Verificar package.json (Electron >= 23 para Windows 10/11 + macOS Universal)
const pkg = JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf-8'));
if (pkg.main === 'electron/main.cjs') pass('package.json main apunta a electron/main.cjs');
else fail(`package.json main inesperado: ${pkg.main}`);

const electronVer = pkg.devDependencies?.electron ?? '';
const electronMajor = Number(electronVer.replace(/^[^\d]*/, '').split('.')[0]);
if (electronMajor >= 23) {
  pass(`Electron ${electronVer} (compatible con Windows 10/11 x64 y macOS Intel + Apple Silicon)`);
} else {
  fail(`Versión de Electron inválida o desactualizada: "${electronVer}"`);
}

if (pkg.devDependencies?.['electron-builder']) {
  pass(`electron-builder ${pkg.devDependencies['electron-builder']} instalado`);
} else {
  fail('Falta electron-builder en devDependencies');
}

// 2. Verificar iconos (PNG 1024x1024 para macOS .icns y ICO multi-resolución para Windows 10/11)
const pngPath = path.join(projectDir, 'build', 'icon.png');
if (fs.existsSync(pngPath)) {
  const buf = fs.readFileSync(pngPath);
  const sig = buf.subarray(0, 8).toString('hex');
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  if (sig === '89504e470d0a1a0a' && w === 1024 && h === 1024) {
    pass(`build/icon.png válido (PNG 1024×1024 requerido por macOS .icns)`);
  } else {
    fail(`build/icon.png inválido: sig=${sig}, ${w}x${h}`);
  }
} else {
  fail('Falta build/icon.png');
}

const icoPath = path.join(projectDir, 'build', 'icon.ico');
if (fs.existsSync(icoPath)) {
  const buf = fs.readFileSync(icoPath);
  const type = buf.readUInt16LE(2);
  const count = buf.readUInt16LE(4);
  if (type === 1 && count >= 5) {
    pass(`build/icon.ico válido (ICO Windows con ${count} resoluciones hasta 256×256)`);
  } else {
    fail(`build/icon.ico inválido: type=${type}, count=${count}`);
  }
} else {
  fail('Falta build/icon.ico');
}

// 3. Verificar seguridad y ciclo de vida Windows + macOS en electron/main.cjs
const mainSrc = fs.readFileSync(path.join(projectDir, 'electron', 'main.cjs'), 'utf-8');
const requiredSnippets = [
  ['contextIsolation: true', 'Aislamiento de contexto habilitado'],
  ['nodeIntegration: false', 'Integración Node.js deshabilitada en renderer'],
  ['sandbox: true', 'Sandbox Chromium habilitado en renderer'],
  ['webSecurity: true', 'webSecurity habilitado'],
  ['setPermissionRequestHandler', 'Bloqueo de permisos del navegador'],
  ['setWindowOpenHandler', 'Bloqueo de ventanas emergentes externas'],
  ['will-navigate', 'Bloqueo de navegación externa'],
  ['Content-Security-Policy', 'CSP offline estricta inyectada'],
  ["process.platform === 'darwin'", 'Soporte nativo macOS (menú nativo)'],
  ["app.on('window-all-closed'", 'Cierre total del proceso al pulsar X (sin segundo plano)'],
  ['setAppUserModelId', 'Identificador de aplicación Windows 10/11']
];
for (const [needle, label] of requiredSnippets) {
  if (mainSrc.includes(needle)) pass(`electron/main.cjs: ${label}`);
  else fail(`electron/main.cjs no contiene "${needle}" (${label})`);
}

// 4. Verificar electron-builder.yml (Windows portable + NSIS y macOS universal dmg + zip)
const builderYml = fs.readFileSync(path.join(projectDir, 'electron-builder.yml'), 'utf-8');
for (const token of ['portable', 'nsis', 'perMachine: false', 'dmg', 'zip', 'universal', 'asar: true']) {
  if (builderYml.includes(token)) pass(`electron-builder.yml incluye "${token}"`);
  else fail(`electron-builder.yml no incluye "${token}"`);
}

// 5. Verificar workflow CI de Windows + macOS
const ciPath = path.join(projectDir, '.github', 'workflows', 'build-desktop.yml');
if (fs.existsSync(ciPath)) {
  const ciSrc = fs.readFileSync(ciPath, 'utf-8');
  if (ciSrc.includes('windows-latest') && ciSrc.includes('macos-latest')) {
    pass('CI GitHub Actions configurado para compilar y probar en windows-latest y macos-latest');
  } else {
    fail('CI GitHub Actions no incluye ambos runners windows-latest y macos-latest');
  }
} else {
  fail('Falta .github/workflows/build-desktop.yml');
}

// 6. Si ya existen ejecutables de Windows en release/, inspeccionar cabecera PE (x64 GUI Windows 10/11)
const releaseDir = path.join(projectDir, 'release');
if (fs.existsSync(releaseDir)) {
  const exes = fs
    .readdirSync(releaseDir)
    .filter((f) => f.toLowerCase().endsWith('.exe'))
    .map((f) => path.join(releaseDir, f));

  const unpackedExe = path.join(releaseDir, 'win-unpacked', 'Simulador Archivo 3D.exe');
  if (fs.existsSync(unpackedExe)) exes.push(unpackedExe);

  for (const exePath of exes) {
    const fd = fs.openSync(exePath, 'r');
    try {
      const header = Buffer.alloc(1024);
      fs.readSync(fd, header, 0, 1024, 0);
      const mz = header.subarray(0, 2).toString('ascii');
      const peOffset = header.readUInt32LE(0x3c);
      const peBuf = Buffer.alloc(256);
      fs.readSync(fd, peBuf, 0, 256, peOffset);
      const peSig = peBuf.subarray(0, 4).toString('ascii');
      const machine = peBuf.readUInt16LE(4);
      const optMagic = peBuf.readUInt16LE(24);
      const subsystem = peBuf.readUInt16LE(24 + 68);
      const sizeMB = (fs.statSync(exePath).size / (1024 * 1024)).toFixed(1);
      const relName = path.relative(projectDir, exePath);
      const isValidGuiExe = mz === 'MZ' && peSig === 'PE\0\0' && subsystem === 2 && (machine === 0x8664 || machine === 0x014c);
      if (isValidGuiExe) {
        const archLabel = machine === 0x8664 ? 'x64 (PE32+)' : 'x86 stub (NSIS/Portable wrapper para Win 10/11)';
        pass(`PE válido: ${relName} (${sizeMB} MB, ${archLabel}, magic=0x${optMagic.toString(16)}, GUI Windows)`);
      } else {
        fail(`Cabecera PE inesperada en ${relName}: mz=${mz}, machine=0x${machine.toString(16)}, subsystem=${subsystem}`);
      }
    } finally {
      fs.closeSync(fd);
    }
  }
}

for (const line of checks) console.log(line);
if (failures.length > 0) {
  for (const line of failures) console.error(line);
  process.exit(1);
}
console.log(`COMPAT_AUDIT_OK: ${checks.length} verificaciones multiplataforma (Win 10/11 + macOS) aprobadas.`);
