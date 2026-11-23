import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const projectDir = path.resolve(import.meta.dirname, '..');
const buildDir = path.join(projectDir, 'build');
fs.mkdirSync(buildDir, { recursive: true });

const chromeCandidates = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome'
];
const executablePath = chromeCandidates.find((p) => fs.existsSync(p));
if (!executablePath) {
  throw new Error('No se encontró navegador Chromium para generar los iconos.');
}

/** Empaqueta múltiples PNG en un archivo .ico estándar compatible con Windows 10 y Windows 11 */
function buildIcoFromPngBuffers(entries) {
  const count = entries.length;
  const headerSize = 6 + count * 16;
  let offset = headerSize;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: ICO
  header.writeUInt16LE(count, 4);

  entries.forEach((entry, i) => {
    const base = 6 + i * 16;
    const dim = entry.size >= 256 ? 0 : entry.size;
    header.writeUInt8(dim, base);
    header.writeUInt8(dim, base + 1);
    header.writeUInt8(0, base + 2); // palette
    header.writeUInt8(0, base + 3); // reserved
    header.writeUInt16LE(1, base + 4); // planes
    header.writeUInt16LE(32, base + 6); // bpp
    header.writeUInt32LE(entry.png.length, base + 8);
    header.writeUInt32LE(offset, base + 12);
    offset += entry.png.length;
  });

  return Buffer.concat([header, ...entries.map((e) => e.png)]);
}

const drawIconHtml = `<!doctype html>
<html>
<body style="margin:0;background:transparent;">
<canvas id="c" width="1024" height="1024"></canvas>
<script>
window.renderIcon = (size) => {
  const canvas = document.getElementById('c');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const s = size / 1024;
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.scale(s, s);

  // Fondo squircle azul marino elegante (estándar macOS y Windows 11)
  const pad = 44;
  const r = 210;
  const grad = ctx.createLinearGradient(0, 0, 1024, 1024);
  grad.addColorStop(0, '#1e3a8a');
  grad.addColorStop(0.55, '#0f172a');
  grad.addColorStop(1, '#020617');

  ctx.beginPath();
  ctx.roundRect(pad, pad, 1024 - pad * 2, 1024 - pad * 2, r);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = 22;
  ctx.strokeStyle = '#38bdf8';
  ctx.stroke();

  // Estante modular blanco 2x3 estilizado
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.roundRect(184, 178, 656, 512, 34);
  ctx.fill();

  // Cubículos interiores con colores de cartulinas de Turno y Semáforo
  const cubColors = [
    ['#facc15', '#38bdf8'],
    ['#4ade80', '#f472b6'],
    ['#ef4444', '#22c55e']
  ];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 2; col++) {
      const x = 224 + col * 296;
      const y = 216 + row * 150;
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.roundRect(x, y, 260, 120, 18);
      ctx.fill();

      // Separador vertical de color
      ctx.fillStyle = cubColors[row][col];
      ctx.beginPath();
      ctx.roundRect(x + 14, y + 14, 44, 92, 10);
      ctx.fill();

      // Hojas blancas al lado del separador
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(x + 70, y + 20, 172, 80, 10);
      ctx.fill();
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(x + 90, y + 40, 130, 10);
      ctx.fillRect(x + 90, y + 64, 96, 10);
    }
  }

  // Insignia inferior "3D · A·B·C"
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.roundRect(184, 724, 656, 152, 36);
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#facc15';
  ctx.stroke();

  // 3 puntos de roles A (Azul), B (Ámbar), C (Morado)
  const dots = ['#3b82f6', '#f59e0b', '#a855f7'];
  dots.forEach((col, i) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(280 + i * 74, 800, 24, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.fillStyle = '#f8fafc';
  ctx.font = '900 84px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText('3D', 784, 804);

  ctx.restore();
  return canvas.toDataURL('image/png');
};
</script>
</body>
</html>`;

const browser = await chromium.launch({ executablePath, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
  await page.setContent(drawIconHtml);

  const renderPng = async (size) => {
    const dataUrl = await page.evaluate((s) => window.renderIcon(s), size);
    const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    return Buffer.from(b64, 'base64');
  };

  // Master 1024x1024 PNG (usado por electron-builder para macOS .icns y ventana Linux/Windows)
  const png1024 = await renderPng(1024);
  fs.writeFileSync(path.join(buildDir, 'icon.png'), png1024);

  // Windows multi-resolución ICO (16, 32, 48, 64, 128, 256)
  const icoSizes = [16, 32, 48, 64, 128, 256];
  const entries = [];
  for (const sz of icoSizes) {
    entries.push({ size: sz, png: await renderPng(sz) });
  }
  const icoBuf = buildIcoFromPngBuffers(entries);
  fs.writeFileSync(path.join(buildDir, 'icon.ico'), icoBuf);

  console.log(`ICONS_OK: build/icon.png (${png1024.length} B) y build/icon.ico (${icoBuf.length} B) generados.`);
} finally {
  await browser.close();
}
