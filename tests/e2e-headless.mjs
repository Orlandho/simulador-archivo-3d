import { chromium } from 'playwright-core';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';

const projectDir = path.resolve(import.meta.dirname, '..');
const distHtml = path.join(projectDir, 'dist', 'index.html');
const shotsDir = path.join(projectDir, 'tests', 'screenshots');
fs.mkdirSync(shotsDir, { recursive: true });

// Limpiar capturas .png previas al iniciar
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

  // Comprobar que el HUD minimalista no se solapa y deja >= 68 % del lienzo 3D despejado
  const assertMinimalHudLayout = async (page, label) => {
    const m = await page.evaluate(() => {
      const tl = document.getElementById('hud-top-left').getBoundingClientRect();
      const tr = document.getElementById('hud-top-right').getBoundingClientRect();
      const bd = document.getElementById('bottom-dock').getBoundingClientRect();
      const toastEl = document.getElementById('toast-banner');
      const toastVis = toastEl && !toastEl.classList.contains('hidden');
      const tb = toastVis ? toastEl.getBoundingClientRect() : null;
      return {
        vpW: window.innerWidth,
        vpH: window.innerHeight,
        tlRight: tl.right,
        tlBottom: tl.bottom,
        trLeft: tr.left,
        trBottom: tr.bottom,
        bdTop: bd.top,
        tbBottom: tb ? tb.bottom : null
      };
    });
    if (m.tlRight > m.trLeft - 6) {
      throw new Error(`[${label}] hud-top-left (${m.tlRight}) invade hud-top-right (${m.trLeft})`);
    }
    if (m.trBottom > m.bdTop - 4) {
      throw new Error(`[${label}] hud-top-right (${m.trBottom}) se solapa con bottom-dock (${m.bdTop})`);
    }
    if (m.tbBottom !== null && m.tbBottom > m.bdTop + 2) {
      throw new Error(`[${label}] toast (${m.tbBottom}) se solapa con bottom-dock (${m.bdTop})`);
    }
    const centerFreeH = m.bdTop - m.tlBottom;
    if (centerFreeH / m.vpH < 0.68) {
      throw new Error(`[${label}] Espacio vertical libre insuficiente: ${((centerFreeH / m.vpH) * 100).toFixed(1)}%`);
    }
  };

  // Clic REAL 3D proyectado con raycaster Three.js
  const click3DTarget = async (page, targetId, label) => {
    await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
    await page.waitForTimeout(90);
    const info = await page.evaluate((id) => {
      const pt = window.__ARCHIVE_SIM__.projectTarget(id);
      if (!pt) return { ok: false, reason: 'target_not_found' };
      const hit = window.__ARCHIVE_SIM__.peekAt(pt.x, pt.y);
      const tl = document.getElementById('hud-top-left').getBoundingClientRect();
      const tr = document.getElementById('hud-top-right').getBoundingClientRect();
      const bd = document.getElementById('bottom-dock').getBoundingClientRect();
      const inRect = (r) => pt.x >= r.left && pt.x <= r.right && pt.y >= r.top && pt.y <= r.bottom;
      const blockedByHud = inRect(tl) || inRect(tr) || inRect(bd);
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
        `[${label}] Raycaster en "${targetId}" (${Math.round(info.pt.x)}, ${Math.round(info.pt.y)}) impactó "${info.hit?.id ?? 'nada'}"`
      );
    }
    await page.mouse.click(info.pt.x, info.pt.y);
    await page.waitForTimeout(260);
  };

  // =========================================================================
  // 1. RECORRIDO COMPLETO EN 1366x768 (PREDETERMINADO 10 HOJAS, 3ª/1ª/4ª POV)
  // =========================================================================
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(fileUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#viewport-3d canvas', { timeout: 10000 });
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(300);

  // Al iniciar: predeterminado = 10 hojas, 3ª POV, baliza visible, "Antes" oculto, ayuda 3s inactiva
  const initState = await page.evaluate(() => ({
    sheetCount: window.__ARCHIVE_SIM__.getSheetCount(),
    total: window.__ARCHIVE_SIM__.getProgress().total,
    countText: document.getElementById('tl-count-text').textContent?.trim(),
    pov: window.__ARCHIVE_SIM__.getPovMode(),
    beacon: window.__ARCHIVE_SIM__.isBeaconVisible(),
    idleActive: window.__ARCHIVE_SIM__.isIdleHintActive(),
    doneHidden: document.getElementById('mission-done-row').classList.contains('hidden')
  }));
  if (
    initState.sheetCount !== 10 ||
    initState.total !== 10 ||
    !initState.countText?.includes('0 / 10') ||
    initState.pov !== '3rd' ||
    !initState.beacon ||
    !initState.doneHidden ||
    initState.idleActive
  ) {
    throw new Error(`Estado inicial inesperado: ${JSON.stringify(initState)}`);
  }
  await assertMinimalHudLayout(page, 'Paso 0 inicial 3ra POV');

  // Esperar >3 s sin actuar -> verificar que se ilumina automáticamente el botón del turno actual
  await page.waitForTimeout(3200);
  const idleCheck = await page.evaluate(() => ({
    idleActive: window.__ARCHIVE_SIM__.isIdleHintActive(),
    hintKey: window.__ARCHIVE_SIM__.getActiveHintButtonKey(),
    litCount: document.querySelectorAll('#action-dock .idle-hint-active').length
  }));
  if (!idleCheck.idleActive || idleCheck.hintKey !== 'semaforo-ROJO' || idleCheck.litCount !== 1) {
    throw new Error(`La ayuda de 3 segundos no iluminó el botón correcto: ${JSON.stringify(idleCheck)}`);
  }
  await page.screenshot({ path: path.join(shotsDir, '01-3ra-pov-idle-3s-orlando.png') });

  // PASO 0.1 (Orlando -> ROJO): clic 3D real en CAJA_PISO_1
  await click3DTarget(page, 'CAJA_PISO_1', 'Paso 0.1 ROJO 3ra POV');

  const afterP01 = await page.evaluate(() => ({
    role: window.__ARCHIVE_SIM__.getActiveRole(),
    doneHidden: document.getElementById('mission-done-row').classList.contains('hidden'),
    doneText: document.getElementById('mission-done-text').textContent,
    idleActive: window.__ARCHIVE_SIM__.isIdleHintActive()
  }));
  if (afterP01.role !== 'B' || afterP01.doneHidden || !afterP01.doneText?.includes('Orlando') || afterP01.idleActive) {
    throw new Error(`Estado tras Paso 0.1 inesperado: ${JSON.stringify(afterP01)}`);
  }

  // Cambiar a 1ª POV (tecla 1) en el turno de Felix (Amarillo - cajas temporales de tránsito)
  await page.keyboard.press('1');
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(260);
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getPovMode())) !== '1st') {
    throw new Error('La tecla 1 no cambió a 1ª POV');
  }
  await page.screenshot({ path: path.join(shotsDir, '02-1ra-pov-felix-amarillo.png') });

  // PASO 0.2 (Felix -> AMARILLO) en 1ª POV: clic 3D en caja temporal 2021
  await click3DTarget(page, '2021', 'Paso 0.2 AMARILLO 1ra POV');

  // Turno de José (Paso 0.3 VERDE - estantes blancos finales) en 1ª POV
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(260);
  await page.screenshot({ path: path.join(shotsDir, '03-1ra-pov-jose-verde.png') });
  await click3DTarget(page, 'E3-F2', 'Paso 0.3 VERDE 1ra POV');
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getPhase())) !== 'PASO_1A_MAP') {
    throw new Error('No avanzó a PASO_1A_MAP');
  }

  // Volver a 3ª POV (botón UI) para Fase MAP
  await page.locator('.pov-btn[data-pov="3rd"]').click();
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(220);

  // PASO 1A MAP (Orlando): clic 3D en Caja #1 -> verificar coreografía física PICK_MAP
  await click3DTarget(page, 'CAJA_PISO_1', 'MAP pick Caja #1');
  const pickChoreo = await page.evaluate(() => window.__ARCHIVE_SIM__.getChoreographyState());
  if (!pickChoreo.active || pickChoreo.kind !== 'PICK_MAP') {
    throw new Error(`No inició coreografía física PICK_MAP al clicar Caja #1: ${JSON.stringify(pickChoreo)}`);
  }
  await page.waitForFunction(() => !window.__ARCHIVE_SIM__.getChoreographyState().active, { timeout: 6000 });
  await page.waitForTimeout(200);

  await page.locator('#action-dock button[data-hint-key="try-green"]').click();
  await page.waitForTimeout(220);
  if (!(await page.locator('#toast-banner').textContent())?.includes('Regla del semáforo')) {
    throw new Error('No mostró bloqueo Rojo->Verde');
  }
  await assertMinimalHudLayout(page, 'MAP con ficha mínima y regla');
  await page.screenshot({ path: path.join(shotsDir, '04-map-caratula-minima-y-regla.png') });

  // Captura de detalle cercano frontal del avatar sosteniendo la hoja
  const avPos = await page.evaluate(() => window.__ARCHIVE_SIM__.getAvatarPositions());
  await page.evaluate(
    ([ax, az]) => {
      const dx = -0.45 - ax;
      const dz = -0.15 - az;
      const len = Math.hypot(dx, dz) || 1;
      const fx = dx / len;
      const fz = dz / len;
      const rx = -fz;
      const rz = fx;
      window.__ARCHIVE_SIM__.setDebugCameraView(
        [ax + fx * 0.92 + rx * 0.36, 1.38, az + fz * 0.92 + rz * 0.36],
        [ax, 1.24, az]
      );
    },
    [avPos.A.x, avPos.A.z]
  );
  await page.waitForTimeout(260);
  await page.screenshot({ path: path.join(shotsDir, '04b-avatar-manos-ojos-hoja.png') });
  await page.evaluate(() => window.__ARCHIVE_SIM__.setPovMode('3rd'));
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(160);

  // Depositar hoja de Orlando en 3D en su caja temporal Amarilla -> verificar caminata + colocación física
  const targetYellow = await page.evaluate(() => window.__ARCHIVE_SIM__.getObjective().target3DId);
  await click3DTarget(page, targetYellow, `MAP drop ${targetYellow}`);
  const dropStart = await page.evaluate(() => window.__ARCHIVE_SIM__.getChoreographyState());
  if (!dropStart.active || dropStart.kind !== 'DEPOSIT_YELLOW' || dropStart.actorRole !== 'A') {
    throw new Error(`No inició entrega física DEPOSIT_YELLOW hacia ${targetYellow}: ${JSON.stringify(dropStart)}`);
  }
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(shotsDir, '04c-3ra-pov-llevando-a-caja.png') });

  await page.waitForFunction(
    () => {
      const s = window.__ARCHIVE_SIM__.getChoreographyState();
      return !s.active || s.stage === 'ACT';
    },
    { timeout: 8000 }
  );
  await page.waitForTimeout(160);
  await page.screenshot({ path: path.join(shotsDir, '04d-3ra-pov-colocando-en-caja.png') });

  await page.waitForFunction(() => !window.__ARCHIVE_SIM__.getChoreographyState().active, { timeout: 6000 });
  const orlandoAfterDrop = await page.evaluate(() => window.__ARCHIVE_SIM__.getAvatarPositions().A);
  if (Math.abs(Math.abs(orlandoAfterDrop.z) - 1.26) > 0.35) {
    throw new Error(`Orlando no caminó hasta la caja ${targetYellow}: pos=${JSON.stringify(orlandoAfterDrop)}`);
  }

  // PRUEBA DE JUGABILIDAD EN 1ª PERSONA (MAP): brazos, manos, 5 dedos y folio legible visibles + cajas clicables
  await page.keyboard.press('1');
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(220);
  const fpVisibleCheck = await page.evaluate(() => window.__ARCHIVE_SIM__.getChoreographyState().firstPersonVisible);
  if (!fpVisibleCheck) {
    throw new Error('En 1ª POV los brazos y manos (FirstPersonRig) no están visibles');
  }

  // Turno Felix en 1ª POV: clic 3D real en la fuente recomendada (Caja #3 o #2)
  const felixTarget1 = await page.evaluate(() => window.__ARCHIVE_SIM__.getObjective().target3DId);
  await click3DTarget(page, felixTarget1, `1ª POV MAP pick ${felixTarget1}`);
  await page.waitForFunction(() => !window.__ARCHIVE_SIM__.getChoreographyState().active, { timeout: 6000 });
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(250);

  const fpBoxesCheck = await page.evaluate(() => {
    const keys = ['2020', '2021', '2022', '2023', '2024', '2025', '2026', 'RARAS'];
    return {
      holding: window.__ARCHIVE_SIM__.getChoreographyState().firstPersonHolding,
      inViewCount: keys.filter((k) => window.__ARCHIVE_SIM__.projectTarget(k)?.inView).length
    };
  });
  if (fpBoxesCheck.holding === 'none' || fpBoxesCheck.inViewCount < 7) {
    throw new Error(`Encuadre 1ª POV sosteniendo hoja deficiente: ${JSON.stringify(fpBoxesCheck)}`);
  }
  await page.screenshot({ path: path.join(shotsDir, '10-1ra-pov-manos-leyendo-hoja.png') });

  // Depositar en 1ª POV haciendo clic 3D real en la caja temporal destino
  const felixYellow = await page.evaluate(() => window.__ARCHIVE_SIM__.getObjective().target3DId);
  await click3DTarget(page, felixYellow, `1ª POV MAP drop ${felixYellow}`);
  await page.waitForFunction(
    () => {
      const s = window.__ARCHIVE_SIM__.getChoreographyState();
      return !s.active || s.stage === 'ACT';
    },
    { timeout: 8000 }
  );
  await page.waitForTimeout(160);
  await page.screenshot({ path: path.join(shotsDir, '11-1ra-pov-colocando-en-caja.png') });
  await page.waitForFunction(() => !window.__ARCHIVE_SIM__.getChoreographyState().active, { timeout: 6000 });

  // Volver a 3ª POV y probar colisión paralela + Timsort (Turno José)
  await page.keyboard.press('3');
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(200);
  await page.locator('#action-dock button[data-hint-key="red-CAJA_PISO_1"]').click();
  await page.waitForTimeout(200);
  if (!(await page.locator('#toast-banner').textContent())?.includes('Trabajo en paralelo')) {
    throw new Error('No bloqueó colisión paralela en CAJA_PISO_1');
  }
  await page.locator('#action-dock button[data-hint-key="red-RED_E1_F2"]').click();
  await page.waitForFunction(() => !window.__ARCHIVE_SIM__.getChoreographyState().active, { timeout: 8000 });
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(240);
  await page.screenshot({ path: path.join(shotsDir, '05-timsort-3ra-pov.png') });

  // Extraer colado del bloque Timsort en 3D hacia su caja temporal Amarilla
  const timTarget = await page.evaluate(() => window.__ARCHIVE_SIM__.getObjective().target3DId);
  await click3DTarget(page, timTarget, `Timsort colado ${timTarget}`);
  await page.waitForFunction(() => !window.__ARCHIVE_SIM__.getChoreographyState().active, { timeout: 8000 });

  // Completar resto de Fase MAP -> verificar 0 paquetes volando y avance a REDUCE
  await page.locator('#btn-fast-phase').click();
  await page.waitForTimeout(350);
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getPhase())) !== 'PASO_1B_REDUCE') {
    throw new Error('No avanzó a PASO_1B_REDUCE');
  }
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getFlyingPacketCount())) !== 0) {
    throw new Error('Quedaron paquetes volando tras Completar fase MAP');
  }

  // PASO 1B REDUCE: probar 1ª POV ordenando en Mesa A, 4ª Sala en Mesa B, y 3ª POV en Mesa C
  await page.keyboard.press('1');
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(220);
  const mesaATarget = await page.evaluate(() => window.__ARCHIVE_SIM__.getObjective().target3DId);
  await click3DTarget(page, mesaATarget, `1ª POV REDUCE ${mesaATarget}`);
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(shotsDir, '12-1ra-pov-ordenando-mesa.png') });
  await page.waitForFunction(() => !window.__ARCHIVE_SIM__.getChoreographyState().active, { timeout: 6000 });

  // Probar 4ª Sala en Mesa B
  await page.keyboard.press('4');
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(220);
  const mesaBTarget = await page.evaluate(() => window.__ARCHIVE_SIM__.getObjective().target3DId);
  await click3DTarget(page, mesaBTarget, `4ª Sala REDUCE ${mesaBTarget}`);
  await page.waitForFunction(() => !window.__ARCHIVE_SIM__.getChoreographyState().active, { timeout: 6000 });

  // Volver a 3ª POV para Mesa C (José en escritorio oscuro)
  await page.keyboard.press('3');
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(240);
  await page.screenshot({ path: path.join(shotsDir, '06-mesa-c-jose-3ra-pov.png') });
  const mesaCTarget = await page.evaluate(() => window.__ARCHIVE_SIM__.getObjective().target3DId);
  await click3DTarget(page, mesaCTarget, `REDUCE ${mesaCTarget}`);
  await page.waitForFunction(() => !window.__ARCHIVE_SIM__.getChoreographyState().active, { timeout: 6000 });

  // Avanzar rondas hasta detenerse automáticamente en la sospecha de duplicado inter-turno (PAC-001)
  let hitDup = false;
  for (let i = 0; i < 45; i++) {
    if ((await page.locator('#action-dock button[data-hint-key="dup-flag"]').count()) > 0) {
      hitDup = true;
      break;
    }
    await page.locator('#btn-fast-round').click();
    await page.waitForTimeout(100);
  }
  if (!hitDup) throw new Error('No se detuvo en la sospecha de duplicado inter-turno');

  // Verificar que la tarjeta contextual explica el criterio clínico inter-turno (PAC-001 en T1 y T3)
  const dupSlipText = await page.locator('#context-slip').textContent();
  if (!dupSlipText?.includes('PAC-001') || !dupSlipText?.includes('T1') || !dupSlipText?.includes('T3')) {
    throw new Error(`Tarjeta de duplicado inter-turno incompleta: "${dupSlipText}"`);
  }

  const activeDesk = await page.evaluate(() => {
    const r = window.__ARCHIVE_SIM__.getActiveRole();
    return r === 'A' ? 'MESA_A' : r === 'B' ? 'MESA_B' : 'MESA_C';
  });
  if ((await page.evaluate((d) => window.__ARCHIVE_SIM__.isDeskPostItVisible(d), activeDesk)) !== false) {
    throw new Error('Post-it 3D ya estaba visible antes de pegarlo');
  }

  // Probar rechazo "Descartar", luego pegar Post-it con clic 3D en mesa
  await page.locator('#action-dock button[data-hint-key="dup-discard"]').click();
  await page.waitForTimeout(180);
  if (!(await page.locator('#toast-banner').textContent())?.includes('Protocolo de duplicados')) {
    throw new Error('No bloqueó descartar duplicado');
  }
  await click3DTarget(page, `${activeDesk}_MES`, 'REDUCE 3D pegar Post-it');
  await page.waitForFunction(() => !window.__ARCHIVE_SIM__.getChoreographyState().active, { timeout: 6000 });
  const dupOk = await page.evaluate((d) => ({
    postIt: window.__ARCHIVE_SIM__.isDeskPostItVisible(d),
    packets: window.__ARCHIVE_SIM__.getFlyingPacketCount()
  }), activeDesk);
  if (!dupOk.postIt || dupOk.packets !== 0) {
    throw new Error(`Estado tras Post-it incorrecto: ${JSON.stringify(dupOk)}`);
  }
  await page.screenshot({ path: path.join(shotsDir, '07-reduce-duplicado-postit.png') });

  // Añadir cartulina y archivar en estante blanco definitivo en 3D en 1ª POV
  await click3DTarget(page, `${activeDesk}_MES`, 'REDUCE 3D Cartulina');
  await page.waitForFunction(() => !window.__ARCHIVE_SIM__.getChoreographyState().active, { timeout: 6000 });
  await page.keyboard.press('1');
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(220);
  const sealCub = await page.evaluate(() => window.__ARCHIVE_SIM__.getObjective().target3DId);
  await click3DTarget(page, sealCub, `1ª POV REDUCE Sellar ${sealCub}`);
  await page.waitForFunction(
    () => {
      const s = window.__ARCHIVE_SIM__.getChoreographyState();
      return !s.active || s.stage === 'ACT';
    },
    { timeout: 8000 }
  );
  await page.waitForTimeout(160);
  await page.screenshot({ path: path.join(shotsDir, '13-1ra-pov-sellando-estante.png') });
  await page.waitForFunction(() => !window.__ARCHIVE_SIM__.getChoreographyState().active, { timeout: 6000 });
  await page.keyboard.press('3');

  // Completar resto de REDUCE y cerrar ! RARAS en 3D (E8-F1)
  await page.locator('#btn-fast-phase').click();
  await page.waitForTimeout(300);
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getPhase())) !== 'PASO_FINAL_RARAS') {
    throw new Error('No avanzó a PASO_FINAL_RARAS');
  }
  await click3DTarget(page, 'E8-F1', 'Cierre 3D E8-F1');

  const victoryText = await page.locator('#victory-modal').textContent();
  if (!victoryText?.includes('9/9') || !victoryText?.includes('1/1')) {
    throw new Error(`Modal de victoria incompleto (esperaba 9/9 y 1/1): "${victoryText}"`);
  }

  // Abrir vista 4ª de estantes blancos definitivos desde botón del modal de victoria
  await page.locator('#btn-victory-explore').click();
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(400);
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getPovMode())) !== '4th') {
    throw new Error('Explorar estantes Verdes no cambió a 4ª Sala');
  }
  await page.screenshot({ path: path.join(shotsDir, '08-estantes-verdes-4ta.png') });

  // Abrir modal Guía y comprobar que explica estantes definitivos + criterio de duplicado entre turnos
  await page.locator('#btn-guide').click();
  await page.waitForTimeout(160);
  if (await page.locator('#guide-modal').evaluate((el) => el.classList.contains('hidden'))) {
    throw new Error('Modal Guía no se abrió');
  }
  const guideText = (await page.locator('#guide-modal').textContent())?.toLowerCase() ?? '';
  if (!guideText.includes('estantes blancos') || !guideText.includes('turnos distintos')) {
    throw new Error('La Guía no documenta los estantes finales o el criterio de duplicados inter-turno');
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(160);
  if (!(await page.locator('#guide-modal').evaluate((el) => el.classList.contains('hidden')))) {
    throw new Error('Modal Guía no cerró con Escape');
  }

  // Verificar modal Ajustes: Calidad Gráfica + Cantidad de Historias Clínicas (10..100)
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getGraphicsQuality())) !== 'standard') {
    throw new Error('La calidad gráfica predeterminada no es standard');
  }
  await page.locator('#btn-settings').click();
  await page.waitForTimeout(180);
  if (await page.locator('#settings-modal').evaluate((el) => el.classList.contains('hidden'))) {
    throw new Error('Modal Ajustes no se abrió');
  }
  await page.screenshot({ path: path.join(shotsDir, '08b-modal-ajustes.png') });

  // Probar Calidad Gráfica (Alta -> Ahorro -> Estándar)
  await page.locator('.quality-option[data-quality="high"]').click();
  await page.waitForTimeout(220);
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getGraphicsQuality())) !== 'high') {
    throw new Error('No aplicó calidad gráfica Alta');
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(260);
  await page.screenshot({ path: path.join(shotsDir, '08c-calidad-alta-4ta.png') });

  await page.locator('#btn-settings').click();
  await page.waitForTimeout(140);
  await page.locator('.quality-option[data-quality="low"]').click();
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getGraphicsQuality())) !== 'low') {
    throw new Error('No aplicó calidad gráfica Ahorro');
  }
  await page.locator('.quality-option[data-quality="standard"]').click();
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getGraphicsQuality())) !== 'standard') {
    throw new Error('No volvió a calidad gráfica Estándar');
  }

  // Probar configuración de cantidad de historias (clamping <10, preset 100, entrada manual 25 + persistencia)
  await page.locator('#settings-sheet-input').fill('3');
  await page.locator('#btn-apply-sheets').click();
  await page.waitForTimeout(160);
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getSheetCount())) !== 10) {
    throw new Error('No limitó correctamente valores menores a 10');
  }

  await page.locator('.seg-btn[data-sheet-preset="100"]').click();
  await page.waitForTimeout(220);
  const state100 = await page.evaluate(() => ({
    sheetCount: window.__ARCHIVE_SIM__.getSheetCount(),
    progress: window.__ARCHIVE_SIM__.getProgress()
  }));
  if (
    state100.sheetCount !== 100 ||
    state100.progress.total !== 100 ||
    state100.progress.validTotal !== 95 ||
    state100.progress.rarasTotal !== 5 ||
    state100.progress.duplicatesTotal !== 3
  ) {
    throw new Error(`Preset 100 hojas no aplicó correctamente: ${JSON.stringify(state100)}`);
  }

  await page.locator('#settings-sheet-input').fill('25');
  await page.locator('#btn-apply-sheets').click();
  await page.waitForTimeout(180);
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getSheetCount())) !== 25) {
    throw new Error('No aplicó 25 hojas desde el campo numérico');
  }

  // Recargar página y comprobar persistencia de 25 hojas en localStorage
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#viewport-3d canvas', { timeout: 10000 });
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getSheetCount())) !== 25) {
    throw new Error('No persistió la cantidad de hojas (25) tras recargar');
  }

  // Volver a preset 10
  await page.locator('#btn-settings').click();
  await page.waitForTimeout(140);
  await page.locator('.seg-btn[data-sheet-preset="10"]').click();
  await page.locator('#btn-close-settings').click();
  await page.waitForTimeout(140);
  await context.close();

  // =========================================================================
  // 2. MULTI-VIEWPORT (1024x640, 900x620, 1920x1080) + 4ª SALA
  // =========================================================================
  for (const vp of [
    { width: 1024, height: 640, shot: '09-4ta-sala-1024x640.png' },
    { width: 900, height: 620, shot: null },
    { width: 1920, height: 1080, shot: null }
  ]) {
    const vpCtx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const vpPage = await vpCtx.newPage();
    vpPage.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    vpPage.on('pageerror', (e) => pageErrors.push(e.message));
    await vpPage.goto(fileUrl, { waitUntil: 'domcontentloaded' });
    await vpPage.waitForSelector('#viewport-3d canvas', { timeout: 10000 });
    await vpPage.keyboard.press('4');
    await vpPage.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
    await vpPage.waitForTimeout(300);
    await assertMinimalHudLayout(vpPage, `4ta Sala ${vp.width}x${vp.height}`);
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
    'E2E_V2_HEADLESS_OK: 10 hojas predeterminado + selector 10..100, duplicado inter-turno (PAC-001), estantes blancos definitivos (Ene→Dic), 3ª/1ª/4ª POV, coreografías y clics 3D reales verificados sin errores.'
  );
} finally {
  await browser.close();
}
