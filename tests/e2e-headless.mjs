import { chromium } from 'playwright-core';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';

const projectDir = path.resolve(import.meta.dirname, '..');
const distHtml = path.join(projectDir, 'dist', 'index.html');
const shotsDir = path.join(projectDir, 'tests', 'screenshots');
fs.mkdirSync(shotsDir, { recursive: true });

// Limpiar capturas .png previas al iniciar para evitar archivos obsoletos
for (const entry of fs.readdirSync(shotsDir)) {
  if (entry.toLowerCase().endsWith('.png')) {
    fs.unlinkSync(path.join(shotsDir, entry));
  }
}

if (!fs.existsSync(distHtml)) {
  throw new Error(`No existe ${distHtml}. Ejecuta npm run build primero.`);
}

const chromeCandidates = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
];
const executablePath = chromeCandidates.find((p) => fs.existsSync(p));
if (!executablePath) {
  throw new Error('No se encontró Chrome ni Edge para pruebas headless.');
}

const consoleErrors = [];
const pageErrors = [];

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1366,768'
  ]
});

try {
  const fileUrl = pathToFileURL(distHtml).href;

  // Helper para muestrear coordenadas reales de avatares cuadro a cuadro durante animación WebGL
  const sampleAvatarsClearOfObstacles = async (page, label, durationMs = 700) => {
    const violations = await page.evaluate((ms) => {
      const obstacles = [
        { name: 'YELLOW_BOXES', minX: -2.6, maxX: 1.7, minZ: -0.92, maxZ: 0.84 },
        { name: 'MESA_A', minX: -3.31, maxX: -1.39, minZ: 2.06, maxZ: 2.98 },
        { name: 'MESA_B', minX: -0.41, maxX: 1.51, minZ: 2.06, maxZ: 2.98 },
        { name: 'CHAIR', minX: 3.1, maxX: 3.66, minZ: 0.4, maxZ: 0.96 }
      ];
      const found = [];
      const start = performance.now();
      return new Promise((resolve) => {
        const tick = () => {
          const positions = window.__ARCHIVE_SIM__.getAvatarPositions();
          for (const [role, p] of Object.entries(positions)) {
            for (const o of obstacles) {
              if (p.x >= o.minX && p.x <= o.maxX && p.z >= o.minZ && p.z <= o.maxZ) {
                found.push({ role, obstacle: o.name, x: Number(p.x.toFixed(2)), z: Number(p.z.toFixed(2)) });
              }
            }
          }
          if (performance.now() - start >= ms) {
            resolve(found);
          } else {
            requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
      });
    }, durationMs);
    if (violations.length > 0) {
      throw new Error(`[${label}] Avatar invadió obstáculo físico en WebGL: ${JSON.stringify(violations.slice(0, 5))}`);
    }
  };

  // Helper reutilizable para comprobar que el HUD no se solapa y deja suficiente lienzo 3D libre
  const assertHudLayout = async (page, label, minFreeRatio = 0.42) => {
    const metrics = await page.evaluate(() => {
      const sb = document.getElementById('signboard-panel').getBoundingClientRect();
      const rr = document.getElementById('right-rail').getBoundingClientRect();
      const bd = document.getElementById('bottom-dock').getBoundingClientRect();
      const toastEl = document.getElementById('toast-banner');
      const toastVisible = toastEl && !toastEl.classList.contains('hidden');
      const tb = toastVisible ? toastEl.getBoundingClientRect() : null;
      const freeH = bd.top - sb.bottom;
      return {
        vpW: window.innerWidth,
        vpH: window.innerHeight,
        sbBottom: sb.bottom,
        rrTop: rr.top,
        rrBottom: rr.bottom,
        bdTop: bd.top,
        tbBottom: tb ? tb.bottom : null,
        freeH,
        freeRatio: freeH / window.innerHeight
      };
    });
    if (metrics.rrTop < metrics.sbBottom - 2) {
      throw new Error(`[${label}] right-rail (${metrics.rrTop}) se solapa con signboard (${metrics.sbBottom})`);
    }
    if (metrics.rrBottom > metrics.bdTop + 2) {
      throw new Error(`[${label}] right-rail (${metrics.rrBottom}) se solapa con bottom-dock (${metrics.bdTop})`);
    }
    if (metrics.tbBottom !== null && metrics.tbBottom > metrics.bdTop + 2) {
      throw new Error(`[${label}] toast (${metrics.tbBottom}) se solapa con bottom-dock (${metrics.bdTop})`);
    }
    if (metrics.freeRatio < minFreeRatio) {
      throw new Error(
        `[${label}] Altura 3D libre insuficiente: ${Math.round(metrics.freeH)}px (${(metrics.freeRatio * 100).toFixed(1)}% < ${(minFreeRatio * 100).toFixed(0)}%) en ${metrics.vpW}x${metrics.vpH}`
      );
    }
    return metrics;
  };

  // Helper de clic REAL 3D mediante proyección de cámara + raycaster Three.js
  const click3DTarget = async (page, targetId, label) => {
    await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
    await page.waitForTimeout(80);
    const info = await page.evaluate((id) => {
      const pt = window.__ARCHIVE_SIM__.projectTarget(id);
      if (!pt) return { ok: false, reason: 'target_not_found' };
      const hit = window.__ARCHIVE_SIM__.peekAt(pt.x, pt.y);
      const sb = document.getElementById('signboard-panel').getBoundingClientRect();
      const bd = document.getElementById('bottom-dock').getBoundingClientRect();
      const rr = document.getElementById('right-rail').getBoundingClientRect();
      const blockedByHud =
        pt.y <= sb.bottom ||
        pt.y >= bd.top ||
        (pt.x >= rr.left && pt.y >= rr.top && pt.y <= rr.bottom);
      return { ok: true, pt, hit, blockedByHud };
    }, targetId);

    if (!info.ok || !info.pt.inView) {
      throw new Error(`[${label}] Objetivo 3D "${targetId}" fuera de vista: ${JSON.stringify(info)}`);
    }
    if (info.blockedByHud) {
      throw new Error(`[${label}] Objetivo 3D "${targetId}" tapado por el HUD en (${Math.round(info.pt.x)}, ${Math.round(info.pt.y)})`);
    }
    if (!info.hit || info.hit.id !== targetId) {
      throw new Error(
        `[${label}] Raycaster en "${targetId}" (${Math.round(info.pt.x)}, ${Math.round(info.pt.y)}) impactó "${info.hit?.id ?? 'nada'}" en vez de "${targetId}"`
      );
    }
    await page.mouse.click(info.pt.x, info.pt.y);
    await page.waitForTimeout(260);
  };

  // =========================================================================
  // 1. RECORRIDO COMPLETO EN 1366x768 CON CLICS 3D REALES EN TODAS LAS FASES
  // =========================================================================
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto(fileUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#viewport-3d canvas', { timeout: 10000 });
  await page.waitForTimeout(600);

  const canvasBox = await page.locator('#viewport-3d canvas').boundingBox();
  if (!canvasBox || canvasBox.width < 800 || canvasBox.height < 500) {
    throw new Error(`Canvas 3D inválido: ${JSON.stringify(canvasBox)}`);
  }

  await assertHudLayout(page, 'Paso 0 inicial 1366x768', 0.55);

  // Verificar !RARAS nunca muestra 0/0 al inicio
  const initialChips = await page.locator('#progress-chips').textContent();
  if (!initialChips?.includes('!RARAS: 0/5') || !initialChips?.includes('Verde: 0/95')) {
    throw new Error(`Chips iniciales incorrectos: "${initialChips}"`);
  }

  // Verificar carteles iniciales Paso 0
  const initialStep = await page.locator('#sb-current-step').textContent();
  const initialCycle = await page.locator('#cycle-badge').textContent();
  if (!initialStep?.includes('Paso 0.1') || !initialCycle?.includes('SE REPITE')) {
    throw new Error(`Cartel inicial inesperado: step="${initialStep}", cycle="${initialCycle}"`);
  }

  // Verificar apertura de #guide-modal y cierre con tecla Escape
  await page.locator('#btn-guide').click();
  await page.waitForTimeout(120);
  if (await page.locator('#guide-modal').evaluate((el) => el.classList.contains('hidden'))) {
    throw new Error('#guide-modal no se abrió al hacer clic en #btn-guide');
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(120);
  if (!(await page.locator('#guide-modal').evaluate((el) => el.classList.contains('hidden')))) {
    throw new Error('#guide-modal no se cerró al presionar Escape');
  }

  await page.screenshot({ path: path.join(shotsDir, '01-paso0-semaforo.png') });

  // PASO 0.1 (A -> ROJO): clic directo 3D en Caja #4
  await click3DTarget(page, 'CAJA_PISO_4', 'Paso 0.1 ROJO');
  if (!(await page.locator('#sb-current-step').textContent())?.includes('Paso 0.2')) {
    throw new Error('Clic 3D en CAJA_PISO_4 no avanzó a Paso 0.2');
  }

  // Verificar que hover-hint se limpió al cambiar de paso (no se queda atascado en Caja #4)
  const hintAfterPaso01 = await page.locator('#hover-hint').textContent();
  if (hintAfterPaso01?.includes('Caja del piso (#4)')) {
    throw new Error(`hover-hint quedó atascado tras clic 3D: "${hintAfterPaso01}"`);
  }

  // PASO 0.2 (B -> AMARILLO): clic directo 3D en Caja Amarilla 2020
  await click3DTarget(page, '2020', 'Paso 0.2 AMARILLO');
  if (!(await page.locator('#cycle-badge').textContent())?.includes('AVANZA A FASE MAP')) {
    throw new Error('Paso 0.3 no mostró aviso de avance a Fase MAP');
  }

  // PASO 0.3 (C -> VERDE): clic directo 3D en cubículo vacío E3-F2
  await click3DTarget(page, 'E3-F2', 'Paso 0.3 VERDE');
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getPhase())) !== 'PASO_1A_MAP') {
    throw new Error('Clic 3D en E3-F2 no avanzó a PASO_1A_MAP');
  }

  // PASO 1A MAP (Rol A): clic directo 3D en Caja #1 + muestreo continuo cuadro a cuadro de avatares cruzando pasillos
  await click3DTarget(page, 'CAJA_PISO_1', 'MAP pick Caja #1');
  await sampleAvatarsClearOfObstacles(page, 'MAP cruce inicial A/B/C', 650);

  // Probar regla estricta Rojo -> Verde
  await page.locator('#action-dock button', { hasText: 'Probar meter a Verde' }).click();
  await page.waitForTimeout(250);
  if (!(await page.locator('#toast-banner').textContent())?.includes('REGLA DEL SEMÁFORO BLOQUEADA')) {
    throw new Error('No bloqueó regla estricta Rojo->Verde');
  }
  await assertHudLayout(page, 'Paso 1A con carátula y toast', 0.5);
  await page.screenshot({ path: path.join(shotsDir, '02-paso1a-map-caratula-y-bloqueo.png') });

  // Depositar hoja de Rol A mediante clic directo 3D en la Caja Amarilla correspondiente
  const yearVal = (await page.locator('.cover-focus-val').textContent()).trim();
  const yellowId = yearVal.includes('SIN') || yearVal.includes('ILEG') || yearVal.includes('<2020') ? 'RARAS' : yearVal;
  await click3DTarget(page, yellowId, `MAP deposit ${yellowId}`);

  // Ahora es turno de Rol B (Felix): intentar tomar la MISMA Caja #1 de Rol A debe bloquearse por paralelismo!
  await click3DTarget(page, 'CAJA_PISO_1', 'MAP colisión paralela Caja #1');
  if (!(await page.locator('#toast-banner').textContent())?.includes('Trabajo en paralelo')) {
    throw new Error('No bloqueó colisión de dos integrantes sobre la misma fuente Roja');
  }

  // Rol B toma bloque Timsort E1-F2 mediante clic directo 3D en el estante blanco y cruza hacia las cajas Amarillas
  await click3DTarget(page, 'E1-F2', 'MAP pick Timsort E1-F2');
  await sampleAvatarsClearOfObstacles(page, 'MAP Timsort cruce Rol B norte->sur', 700);
  const inspectorTim = await page.locator('#inspector-card').textContent();
  const nextStepTim = await page.locator('#sb-next-step').textContent();
  if (!inspectorTim?.includes('ATAJO TIMSORT') || !nextStepTim?.includes('Felix')) {
    throw new Error(`Timsort o cartel siguiente incorrecto: insp="${inspectorTim}", next="${nextStepTim}"`);
  }
  await page.screenshot({ path: path.join(shotsDir, '03-paso1a-timsort.png') });

  // Sacar colado 1/2 en 3D hacia su Caja Amarilla
  const coladoYear = (await page.locator('.cover-focus-val').textContent()).trim();
  await click3DTarget(page, coladoYear, `MAP Timsort colado ${coladoYear}`);

  // Completar resto de Fase MAP con paso rápido (sin paquetes volando residuales)
  await page.locator('#btn-fast-phase').click();
  await page.waitForTimeout(550);
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getPhase())) !== 'PASO_1B_REDUCE') {
    throw new Error('No avanzó a PASO_1B_REDUCE');
  }
  const flyingAfterMapPhase = await page.evaluate(() => window.__ARCHIVE_SIM__.getFlyingPacketCount());
  if (flyingAfterMapPhase !== 0) {
    throw new Error(`Quedaron ${flyingAfterMapPhase} paquetes volando tras Completar fase MAP!`);
  }
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(shotsDir, '04-paso1b-reduce-mesas.png') });

  // PASO 1B REDUCE: clic DIRECTO 3D en tapete Turno 1 de MESA_A (Orlando) -> MESA_B (Felix) -> MESA_C (José, escritorio oscuro pared derecha!)
  await click3DTarget(page, 'MESA_A_T1', 'REDUCE Mesa A T1');
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getActiveRole())) !== 'B') {
    throw new Error('Clic 3D en MESA_A_T1 no rotó turno a Rol B');
  }
  await click3DTarget(page, 'MESA_B_T1', 'REDUCE Mesa B T1');
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getActiveRole())) !== 'C') {
    throw new Error('Clic 3D en MESA_B_T1 no rotó turno a Rol C');
  }
  // Captura de MESA_C (escritorio oscuro de foto 4 orientado correctamente contra pared derecha)
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(220);
  await page.screenshot({ path: path.join(shotsDir, '05-paso1b-mesa-c-escritorio.png') });

  await click3DTarget(page, 'MESA_C_T1', 'REDUCE Mesa C T1');
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getActiveRole())) !== 'A') {
    throw new Error('Clic 3D en MESA_C_T1 no rotó turno de vuelta a Rol A');
  }

  // Avanzar 3 rondas rápidas para llegar a MICRO_2_MES en Mesa A y probar clic 3D en MESA_A_MES
  for (let i = 0; i < 3; i++) {
    await page.locator('#btn-fast-round').click();
    await page.waitForTimeout(120);
  }
  const micro2Step = await page.locator('#sb-current-step').textContent();
  if (!micro2Step?.includes('Paso 1B.2')) {
    throw new Error(`Esperaba Paso 1B.2 en Mesa A, obtuve: "${micro2Step}"`);
  }
  await click3DTarget(page, 'MESA_A_MES', 'REDUCE Micro 2 Meses en Mesa A');

  // Avanzar rondas rápidas hasta detenerse automáticamente en la primera sospecha de duplicado
  let hitDuplicate = false;
  for (let i = 0; i < 45; i++) {
    const dupBtn = page.locator('#action-dock button', { hasText: 'POSIBLE DUP.' });
    if ((await dupBtn.count()) > 0) {
      hitDuplicate = true;
      break;
    }
    await page.locator('#btn-fast-round').click();
    await page.waitForTimeout(120);
  }
  if (!hitDuplicate) {
    throw new Error('Paso rápido no se detuvo en la sospecha de duplicado.');
  }

  // Verificar BUG FIX del Post-it 3D: ANTES de pegarlo debe estar OCULTO (false)
  const activeDeskBeforeDup = await page.evaluate(() => {
    const r = window.__ARCHIVE_SIM__.getActiveRole();
    return r === 'A' ? 'MESA_A' : r === 'B' ? 'MESA_B' : 'MESA_C';
  });
  const postItBefore = await page.evaluate((d) => window.__ARCHIVE_SIM__.isDeskPostItVisible(d), activeDeskBeforeDup);
  if (postItBefore !== false) {
    throw new Error(`Post-it 3D en ${activeDeskBeforeDup} ya estaba visible ANTES de que el usuario lo pegara!`);
  }

  // Probar rechazar "Descartar una copia"
  await page.locator('#action-dock button', { hasText: 'Descartar una copia' }).click();
  await page.waitForTimeout(220);
  if (!(await page.locator('#toast-banner').textContent())?.includes('PROTOCOLO DE DUPLICADOS')) {
    throw new Error('No bloqueó descartar duplicado');
  }
  await assertHudLayout(page, 'Paso 1B duplicado y toast', 0.45);

  // Pegar Post-it Rojo haciendo clic DIRECTO 3D en la bandeja de la mesa (o botón) -> Post-it 3D debe hacerse VISIBLE (true)!
  await click3DTarget(page, `${activeDeskBeforeDup}_MES`, 'REDUCE 3D pegar Post-it DUP');
  const postItAfter = await page.evaluate((d) => window.__ARCHIVE_SIM__.isDeskPostItVisible(d), activeDeskBeforeDup);
  if (postItAfter !== true) {
    throw new Error(`Post-it 3D en ${activeDeskBeforeDup} NO apareció visible DESPUÉS de pegarlo!`);
  }
  const flyingAtPostIt = await page.evaluate(() => window.__ARCHIVE_SIM__.getFlyingPacketCount());
  if (flyingAtPostIt !== 0) {
    throw new Error(`Quedaron ${flyingAtPostIt} paquetes volando sobre ${activeDeskBeforeDup} tras pegar el Post-it 3D!`);
  }
  await page.screenshot({ path: path.join(shotsDir, '06-paso1b-duplicado-postit.png') });

  // Añadir Cartulina haciendo clic DIRECTO 3D en la bandeja de la mesa
  await click3DTarget(page, `${activeDeskBeforeDup}_MES`, 'REDUCE 3D añadir Cartulina');

  // Sellar bloque haciendo clic DIRECTO 3D en el cubículo Verde destino (pared fondo E1..E6)
  const targetCubicleBack = await page.evaluate(() => {
    const step = document.getElementById('sb-current-step').textContent;
    const m = /E\d-F\d/.exec(step);
    return m ? m[0] : null;
  });
  if (!targetCubicleBack) throw new Error('No se encontró código E#-F# destino en cartel');
  await click3DTarget(page, targetCubicleBack, `REDUCE 3D sellar cubículo pared fondo ${targetCubicleBack}`);

  // Avanzar hasta que solo quede José (C) en año 2026 (estante pared izquierda E7-F#) y probar clic 3D en E7!
  let reachedLeftWallSeal = false;
  for (let i = 0; i < 60; i++) {
    const stepText = await page.locator('#sb-current-step').textContent();
    if (stepText?.includes('Sellar 2026')) {
      const cycleSolo = await page.locator('#cycle-badge').textContent();
      if (cycleSolo?.includes('A → B → C')) {
        throw new Error(`Cartel de ciclo aún dice A → B → C cuando solo queda José en 2026: "${cycleSolo}"`);
      }
      // Si hay duplicado o falta cartulina, resolver
      const dupBtn = page.locator('#action-dock button', { hasText: 'POSIBLE DUP.' });
      if ((await dupBtn.count()) > 0) await dupBtn.click();
      const cardBtn = page.locator('#action-dock button', { hasText: 'Añadir Cartulina' });
      if ((await cardBtn.count()) > 0) await cardBtn.click();
      await page.waitForTimeout(200);
      const m = /E7-F\d/.exec(await page.locator('#sb-current-step').textContent());
      if (m) {
        await click3DTarget(page, m[0], `REDUCE 3D sellar pared izquierda ${m[0]}`);
        reachedLeftWallSeal = true;
        break;
      }
    }
    const dupBtn = page.locator('#action-dock button', { hasText: 'POSIBLE DUP.' });
    if ((await dupBtn.count()) > 0) {
      await dupBtn.click();
      await page.waitForTimeout(100);
    }
    await page.locator('#btn-fast-round').click();
    await page.waitForTimeout(100);
  }
  if (!reachedLeftWallSeal) {
    throw new Error('No se alcanzó el sellado 3D en el estante de pared izquierda E7 (2026).');
  }

  // Completar resto de Fase REDUCE y verificar que avatares salen de MESA_A/B/C sin atravesar mesas ni silla
  await page.locator('#btn-fast-phase').click();
  await sampleAvatarsClearOfObstacles(page, 'Transición REDUCE -> PASO_FINAL_RARAS', 750);

  // PASO FINAL ! RARAS: clic DIRECTO 3D en cubículo E8-F1 (pared izquierda!)
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getPhase())) !== 'PASO_FINAL_RARAS') {
    throw new Error('No avanzó a PASO_FINAL_RARAS');
  }
  await click3DTarget(page, 'E8-F1', 'CIERRE 3D sellar !RARAS en E8-F1');

  // Verificar Modal de Victoria visible y 95/95 + 5/5
  const victoryText = await page.locator('#victory-modal').textContent();
  if (!victoryText?.includes('95/95') || !victoryText?.includes('5/5')) {
    throw new Error(`Resumen final incompleto: "${victoryText}"`);
  }
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(shotsDir, '07-modal-victoria.png') });

  // Cerrar modal de victoria con Escape y capturar vista panorámica despejada de estantes Verdes (E1..E8)
  await page.keyboard.press('Escape');
  await page.waitForTimeout(140);
  if (!(await page.locator('#victory-modal').evaluate((el) => el.classList.contains('hidden')))) {
    throw new Error('#victory-modal no se cerró al presionar Escape');
  }
  await page.locator('.cam-btn[data-preset="shelves"]').click();
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(shotsDir, '08-estantes-verdes-final.png') });

  // Probar reabrir #victory-modal y cerrarlo con clic en backdrop + probar Reiniciar tras clics rápidos
  await page.locator('#action-dock button', { hasText: 'Ver resumen' }).click();
  await page.waitForTimeout(100);
  await page.locator('#victory-modal').click({ position: { x: 12, y: 12 } });
  await page.waitForTimeout(100);
  if (!(await page.locator('#victory-modal').evaluate((el) => el.classList.contains('hidden')))) {
    throw new Error('#victory-modal no se cerró al hacer clic en backdrop');
  }
  await page.locator('#btn-reset').click();
  await page.waitForTimeout(180);
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getPhase())) !== 'PASO_0_SEMAFORO') {
    throw new Error('Reiniciar no volvió a PASO_0_SEMAFORO');
  }
  // Ráfaga rápida de +1 Ronda seguida de Reiniciar y apertura/cierre de guía con Escape mientras hay toast
  for (let i = 0; i < 5; i++) {
    await page.locator('#btn-fast-round').click();
  }
  await page.locator('#btn-reset').click();
  await page.waitForTimeout(120);
  await page.locator('#btn-guide').click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  if (!(await page.locator('#guide-modal').evaluate((el) => el.classList.contains('hidden')))) {
    throw new Error('#guide-modal no cerró con Escape con toast activo');
  }
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getFlyingPacketCount())) !== 0) {
    throw new Error('Quedaron paquetes volando tras Reiniciar');
  }
  await context.close();

  // =========================================================================
  // 2. PRUEBAS MULTI-VIEWPORT (1024x640, 900x620, 1920x1080) SIN SOLAPAMIENTOS
  // =========================================================================
  for (const vp of [
    { width: 1024, height: 640, minFree: 0.48, shot: '09-viewport-1024x640.png' },
    { width: 900, height: 620, minFree: 0.42, shot: null },
    { width: 1920, height: 1080, minFree: 0.65, shot: null }
  ]) {
    const vpCtx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const vpPage = await vpCtx.newPage();
    vpPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    vpPage.on('pageerror', (e) => pageErrors.push(e.message));
    await vpPage.goto(fileUrl, { waitUntil: 'domcontentloaded' });
    await vpPage.waitForSelector('#viewport-3d canvas', { timeout: 10000 });
    await vpPage.waitForTimeout(450);

    await assertHudLayout(vpPage, `Paso 0 ${vp.width}x${vp.height}`, vp.minFree);

    // También comprobar con carátula abierta en MAP (el caso de mayor altura del right-rail)
    await vpPage.locator('#btn-fast-phase').click();
    await vpPage.waitForTimeout(250);
    await vpPage.locator('#action-dock button', { hasText: 'Caja #1' }).click();
    await vpPage.waitForTimeout(250);
    await assertHudLayout(vpPage, `MAP con carátula ${vp.width}x${vp.height}`, vp.minFree - 0.04);

    if (vp.shot) {
      await vpPage.screenshot({ path: path.join(shotsDir, vp.shot) });
    }
    await vpCtx.close();
  }

  if (consoleErrors.length > 0 || pageErrors.length > 0) {
    throw new Error(
      `Errores en consola/página:\nconsole=${JSON.stringify(consoleErrors)}\npage=${JSON.stringify(pageErrors)}`
    );
  }

  console.log(
    'E2E_HEADLESS_OK: Todas las fases, clics 3D reales (cajas, estantes fondo/izquierda E7-E8, 3 mesas A/B/C), Post-it 3D, paralelismo MAP y viewports (900x620..1920x1080) verificados sin errores.'
  );
} finally {
  await browser.close();
}
