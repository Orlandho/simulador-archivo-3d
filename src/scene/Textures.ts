import * as THREE from 'three';

/** Textura procedural de piso cerámico porcelanato claro (fiel a las fotos reales del cuarto) */
export function createCeramicFloorTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#e7e2d6';
  ctx.fillRect(0, 0, size, size);

  // Vetas muy tenues de porcelanato natural en cada baldosa (2x2 baldosas por cuadrante)
  const tileOffsets = [
    [0, 0],
    [256, 0],
    [0, 256],
    [256, 256]
  ];
  tileOffsets.forEach(([ox, oy], idx) => {
    const grad = ctx.createLinearGradient(ox, oy, ox + 256, oy + 256);
    grad.addColorStop(0, idx % 2 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(245,240,228,0.16)');
    grad.addColorStop(0.55, 'rgba(216,209,195,0.1)');
    grad.addColorStop(1, 'rgba(255,255,255,0.18)');
    ctx.fillStyle = grad;
    ctx.fillRect(ox + 2, oy + 2, 252, 252);

    // Micro-vetas minerales sutiles
    ctx.strokeStyle = 'rgba(180, 172, 158, 0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ox + 28 + idx * 12, oy + 42);
    ctx.bezierCurveTo(ox + 110, oy + 96, ox + 150, oy + 148, ox + 224, oy + 195);
    ctx.stroke();
  });

  // Juntas de fragua nítidas y sutil bisel
  ctx.strokeStyle = '#979184';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, size - 4, size - 4);
  ctx.beginPath();
  ctx.moveTo(size / 2, 0);
  ctx.lineTo(size / 2, size);
  ctx.moveTo(0, size / 2);
  ctx.lineTo(size, size / 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 8);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Mapa de rugosidad para piso cerámico: baldosas satinadas y juntas mates */
export function createCeramicRoughnessTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Baldosa satinada (valor bajo = más brillo)
  ctx.fillStyle = '#4c4c4c';
  ctx.fillRect(0, 0, size, size);

  // Variación sutil de pulido
  ctx.fillStyle = '#5c5c5c';
  ctx.fillRect(14, 14, 100, 100);
  ctx.fillRect(142, 142, 98, 98);

  // Juntas completamente mates
  ctx.strokeStyle = '#e5e5e5';
  ctx.lineWidth = 5;
  ctx.strokeRect(2, 2, size - 4, size - 4);
  ctx.beginPath();
  ctx.moveTo(size / 2, 0);
  ctx.lineTo(size / 2, size);
  ctx.moveTo(0, size / 2);
  ctx.lineTo(size, size / 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 8);
  return tex;
}

/** Textura sutil de estuco/pintura mate beige para paredes del cuarto */
export function createWallPlasterTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#e5dfd0';
  ctx.fillRect(0, 0, size, size);

  // Grano orgánico de pintura arquitectónica mate (PRNG determinista sin patrones diagonales)
  let seed = 133791;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 2400; i++) {
    const x = Math.floor(nextRand() * size);
    const y = Math.floor(nextRand() * size);
    const light = nextRand() > 0.5;
    ctx.fillStyle = light ? 'rgba(255,255,255,0.045)' : 'rgba(130,120,104,0.038)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Textura de madera oscura veteada (escritorio y mueble de impresora de foto 4) */
export function createDarkWoodTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#3b281f';
  ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 3) {
    const alpha = 0.06 + ((y * 19) % 10) * 0.012;
    ctx.fillStyle = y % 6 === 0 ? `rgba(22, 13, 9, ${alpha})` : `rgba(88, 60, 44, ${alpha * 0.8})`;
    ctx.fillRect(0, y, size, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Sombra suave de contacto bajo cajas, mesas y personajes (efectiva incluso sin sombras en tiempo real) */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(15, 23, 42, 0.34)');
  grad.addColorStop(0.6, 'rgba(15, 23, 42, 0.14)');
  grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

/** Textura procedural de cartón corrugado realista */
export function createCardboardTexture(variant: 'brown' | 'white' | 'yellow'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  if (variant === 'brown') {
    ctx.fillStyle = '#a87d52';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = 'rgba(84, 56, 28, 0.14)';
    for (let y = 0; y < 256; y += 5) {
      ctx.fillRect(0, y, 256, 2);
    }
    // Cinta de embalaje central
    ctx.fillStyle = 'rgba(216, 184, 130, 0.45)';
    ctx.fillRect(108, 0, 40, 256);
    // Etiqueta blanca de archivo genérica
    ctx.fillStyle = '#f5f3ee';
    ctx.fillRect(22, 148, 76, 54);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(30, 160, 56, 4);
    ctx.fillRect(30, 172, 42, 4);
    ctx.fillRect(30, 184, 50, 4);
  } else if (variant === 'white') {
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, 170, 256, 22);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(28, 120, 110, 7);
    ctx.fillRect(28, 136, 75, 5);
  } else {
    // Caja amarilla central en tránsito
    ctx.fillStyle = '#c59954';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = 'rgba(92, 62, 24, 0.1)';
    for (let y = 0; y < 256; y += 6) {
      ctx.fillRect(0, y, 256, 2);
    }
    ctx.fillStyle = '#eab308';
    ctx.fillRect(0, 0, 256, 34);
    ctx.fillRect(0, 222, 256, 34);
    ctx.strokeStyle = '#854d0e';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 248, 248);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Textura procedural de ventana con rejas verticales oscuras y persianas traslúcidas */
export function createWindowBlindsTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 512, 320);
  grad.addColorStop(0, '#fff9e6');
  grad.addColorStop(0.5, '#f5e1b8');
  grad.addColorStop(1, '#e6d6b8');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 320);

  ctx.fillStyle = 'rgba(176, 126, 68, 0.38)';
  ctx.fillRect(150, 0, 190, 320);

  ctx.fillStyle = '#332e2a';
  for (let x = 22; x < 512; x += 42) {
    ctx.fillRect(x, 0, 8, 320);
  }
  ctx.fillStyle = '#1f1c1a';
  ctx.fillRect(0, 0, 512, 14);
  ctx.fillRect(0, 306, 512, 14);
  ctx.fillRect(0, 0, 14, 320);
  ctx.fillRect(498, 0, 14, 320);
  ctx.fillRect(146, 0, 10, 320);
  ctx.fillRect(340, 0, 10, 320);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Textura procedural de lomos de hojas/expedientes parados en bloque */
export function createPaperBlockTexture(dividerHex?: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#f5f4ef';
  ctx.fillRect(0, 0, 256, 128);

  for (let x = 4; x < 256; x += 6) {
    ctx.fillStyle = x % 18 === 0 ? '#cbd5e1' : '#e2e5ec';
    ctx.fillRect(x, 0, 2, 128);
  }

  ctx.fillStyle = 'rgba(37, 99, 235, 0.2)';
  ctx.fillRect(0, 14, 256, 9);

  if (dividerHex) {
    ctx.fillStyle = dividerHex;
    ctx.fillRect(0, 0, 22, 128);
    ctx.fillRect(234, 0, 22, 128);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Textura realista de nota adhesiva roja "POSIBLE DUP." (sin adornos excesivos) */
export function createPostItTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#dc2626';
  ctx.fillRect(0, 0, size, size);

  // Franja adhesiva superior sutil
  ctx.fillStyle = '#b91c1c';
  ctx.fillRect(0, 0, size, 64);

  // Doblez realista en esquina inferior derecha
  ctx.beginPath();
  ctx.moveTo(size - 78, size);
  ctx.lineTo(size, size - 78);
  ctx.lineTo(size, size);
  ctx.closePath();
  ctx.fillStyle = '#7f1d1d';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(size - 78, size);
  ctx.lineTo(size - 78, size - 78);
  ctx.lineTo(size, size - 78);
  ctx.closePath();
  ctx.fillStyle = '#fca5a5';
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 84px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  ctx.fillText('POSIBLE', size / 2, 210, size - 64);
  ctx.font = '900 108px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  ctx.fillText('DUP.', size / 2, 336, size - 64);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Genera una etiqueta 3D editorial limpia (sin exceso visual) */
export function createLabelTexture(
  title: string,
  subtitle: string,
  bgHex: string,
  borderHex: string,
  textHex = '#ffffff',
  width = 512,
  height = 176
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  drawLabelOnCanvas(canvas, title, subtitle, bgHex, borderHex, textHex);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function drawLabelOnCanvas(
  canvas: HTMLCanvasElement,
  title: string,
  subtitle: string,
  bgHex: string,
  borderHex: string,
  textHex = '#ffffff'
): void {
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const r = 18;
  ctx.beginPath();
  ctx.roundRect(6, 6, w - 12, h - 12, r);
  ctx.fillStyle = bgHex;
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = borderHex;
  ctx.stroke();

  ctx.fillStyle = textHex;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const titleFontSize = subtitle ? Math.round(h * 0.34) : Math.round(h * 0.43);
  ctx.font = `700 ${titleFontSize}px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif`;
  ctx.fillText(title, w / 2, subtitle ? h * 0.38 : h * 0.52, w - 32);

  if (subtitle) {
    ctx.fillStyle = textHex === '#ffffff' ? 'rgba(255,255,255,0.85)' : 'rgba(28,25,23,0.75)';
    ctx.font = `600 ${Math.round(h * 0.21)}px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif`;
    ctx.fillText(subtitle, w / 2, h * 0.72, w - 32);
  }
}

/** Pizarra blanca realista en la pared derecha del cuarto */
export function drawWhiteboardCanvas(
  canvas: HTMLCanvasElement,
  phaseCode: string,
  activeRoleText: string,
  cycleText: string,
  countsLine: string
): void {
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;

  ctx.fillStyle = '#fafaf8';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#78716c';
  ctx.lineWidth = 12;
  ctx.strokeRect(6, 6, w - 12, h - 12);

  // Línea superior de marcador azul
  ctx.fillStyle = '#1c1917';
  ctx.fillRect(18, 18, w - 36, 54);
  ctx.fillStyle = '#fafaf9';
  ctx.font = '700 26px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('CONTROL DE ARCHIVO · EQUIPO A / B / C', 32, 46);

  ctx.fillStyle = '#1d4ed8';
  ctx.font = '700 34px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  ctx.fillText(phaseCode, 34, 122, w - 68);

  ctx.fillStyle = '#1c1917';
  ctx.font = '600 27px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  ctx.fillText(activeRoleText, 34, 176, w - 68);

  ctx.fillStyle = '#92400e';
  ctx.font = '600 23px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  ctx.fillText(cycleText, 34, 228, w - 68);

  ctx.strokeStyle = '#e7e5e4';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(34, 260);
  ctx.lineTo(w - 34, 260);
  ctx.stroke();

  ctx.fillStyle = '#44403c';
  ctx.font = '600 22px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
  ctx.fillText(countsLine, 34, 298, w - 68);
}
