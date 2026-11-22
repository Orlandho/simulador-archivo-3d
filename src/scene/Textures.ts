import * as THREE from 'three';

/** Textura procedural de piso cerámico claro brillante con cuadrícula 60x60cm (fiel a fotos 1-5) */
export function createCeramicFloorTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Base cerámica crema / hueso claro
  ctx.fillStyle = '#e8e4da';
  ctx.fillRect(0, 0, size, size);

  // Variación muy sutil tipo porcelanato
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, 'rgba(255,255,255,0.22)');
  grad.addColorStop(0.5, 'rgba(220,214,200,0.08)');
  grad.addColorStop(1, 'rgba(255,255,255,0.18)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Juntas oscuras nítidas (2x2 baldosas por repetición)
  ctx.strokeStyle = '#9b968a';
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
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Textura procedural de cartón corrugado marrón realista */
export function createCardboardTexture(variant: 'brown' | 'white' | 'yellow'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  if (variant === 'brown') {
    ctx.fillStyle = '#a97d50';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = 'rgba(92, 62, 32, 0.14)';
    for (let y = 0; y < 256; y += 6) {
      ctx.fillRect(0, y, 256, 2);
    }
    // Cinta de embalaje central
    ctx.fillStyle = 'rgba(210, 175, 118, 0.45)';
    ctx.fillRect(108, 0, 40, 256);
    // Etiqueta blanca genérica lateral
    ctx.fillStyle = '#f4f2ec';
    ctx.fillRect(22, 148, 76, 54);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(30, 160, 56, 5);
    ctx.fillRect(30, 172, 42, 4);
    ctx.fillRect(30, 184, 50, 4);
  } else if (variant === 'white') {
    ctx.fillStyle = '#e2e5e9';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, 170, 256, 24);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(28, 120, 110, 8);
    ctx.fillRect(28, 136, 75, 6);
  } else {
    // Caja amarilla central en tránsito
    ctx.fillStyle = '#c99b52';
    ctx.fillRect(0, 0, 256, 256);
    // Franja gruesa de cinta amarilla semáforo
    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 0, 256, 38);
    ctx.fillRect(0, 218, 256, 38);
    ctx.strokeStyle = '#854d0e';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 248, 248);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Textura procedural de ventana con rejas verticales oscuras y persianas traslúcidas (fotos 1-3) */
export function createWindowBlindsTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;

  // Luz cálida diurna de fondo
  const grad = ctx.createLinearGradient(0, 0, 512, 320);
  grad.addColorStop(0, '#fff7dc');
  grad.addColorStop(0.5, '#f6dfb2');
  grad.addColorStop(1, '#e8d7b8');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 320);

  // Panel central de persiana vertical ocre traslúcida (fiel a fotos 1-3)
  ctx.fillStyle = 'rgba(180, 128, 66, 0.42)';
  ctx.fillRect(150, 0, 190, 320);

  // Barras verticales metálicas oscuras
  ctx.fillStyle = '#332e2a';
  for (let x = 22; x < 512; x += 42) {
    ctx.fillRect(x, 0, 8, 320);
  }
  // Marcos principales de aluminio oscuro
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

/** Textura procedural de lomos de hojas/cuadernillos blancos parados en bloque */
export function createPaperBlockTexture(dividerHex?: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#f3f5f8';
  ctx.fillRect(0, 0, 256, 128);

  // Líneas finas verticales simulando decenas de hojas / cuadernillos parados
  for (let x = 4; x < 256; x += 6) {
    ctx.fillStyle = x % 18 === 0 ? '#cbd5e1' : '#dde3eb';
    ctx.fillRect(x, 0, 2, 128);
  }

  // Pequeños encabezados azules genéricos simulando carátulas dobladas
  ctx.fillStyle = 'rgba(59, 130, 246, 0.25)';
  ctx.fillRect(0, 14, 256, 10);

  if (dividerHex) {
    ctx.fillStyle = dividerHex;
    ctx.fillRect(0, 0, 22, 128);
    ctx.fillRect(234, 0, 22, 128);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Textura canvas nítida de Post-it Rojo "POSIBLE DUP." para mesas y cubículos sellados */
export function createPostItTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Fondo rojo vibrante de nota adhesiva
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(0, 0, size, size);

  // Franja superior adhesiva más oscura
  ctx.fillStyle = '#b91c1c';
  ctx.fillRect(0, 0, size, 80);

  // Marco sutil interior de alto contraste
  ctx.strokeStyle = '#fecaca';
  ctx.lineWidth = 14;
  ctx.strokeRect(14, 14, size - 28, size - 28);

  // Esquina inferior derecha ligeramente doblada
  ctx.beginPath();
  ctx.moveTo(size - 84, size);
  ctx.lineTo(size, size - 84);
  ctx.lineTo(size, size);
  ctx.closePath();
  ctx.fillStyle = '#991b1b';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(size - 84, size);
  ctx.lineTo(size - 84, size - 84);
  ctx.lineTo(size, size - 84);
  ctx.closePath();
  ctx.fillStyle = '#fca5a5';
  ctx.fill();

  // Etiqueta superior amarilla de alerta
  ctx.fillStyle = '#fef08a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 44px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('⚠ ALERTA', size / 2, 46);

  // Texto principal nítido "POSIBLE DUP."
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 94px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('POSIBLE', size / 2, 228, size - 60);

  ctx.font = '900 116px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('DUP.', size / 2, 360, size - 60);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Genera un cartel/badge 3D nítido mediante CanvasTexture */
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

  // Fondo redondeado
  const r = 22;
  ctx.beginPath();
  ctx.roundRect(6, 6, w - 12, h - 12, r);
  ctx.fillStyle = bgHex;
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = borderHex;
  ctx.stroke();

  // Título principal
  ctx.fillStyle = textHex;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const titleFontSize = subtitle ? Math.round(h * 0.34) : Math.round(h * 0.42);
  ctx.font = `800 ${titleFontSize}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillText(title, w / 2, subtitle ? h * 0.38 : h * 0.5, w - 34);

  // Subtítulo
  if (subtitle) {
    ctx.fillStyle = textHex === '#ffffff' ? 'rgba(255,255,255,0.88)' : 'rgba(15,23,42,0.82)';
    ctx.font = `600 ${Math.round(h * 0.2)}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillText(subtitle, w / 2, h * 0.72, w - 34);
  }
}

/** Pizarra 3D en vivo colgada en la pared del cuarto de archivo */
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

  // Fondo pizarra blanca con marco aluminio
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, w - 14, h - 14);

  // Encabezado
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(14, 14, w - 28, 66);
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 30px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('PIZARRA DE CONTROL · EQUIPO A → B → C', 32, 48);

  // Fase actual
  ctx.fillStyle = '#1d4ed8';
  ctx.font = '800 36px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(phaseCode, 34, 126, w - 68);

  // Turno activo
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 28px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(activeRoleText, 34, 180, w - 68);

  // Ciclo
  ctx.fillStyle = '#b45309';
  ctx.font = '700 24px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(cycleText, 34, 232, w - 68);

  // Semáforo resumen
  ctx.fillStyle = '#334155';
  ctx.font = '700 23px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(countsLine, 34, 290, w - 68);
}
