import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const projectDir = path.resolve(import.meta.dirname, '..');
const shotsDir = path.join(projectDir, 'tests', 'screenshots');
fs.mkdirSync(shotsDir, { recursive: true });

// Perfil temporal aislado para no alterar ni depender de las preferencias guardadas por el usuario
const tempUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'simulador-archivo-3d-e2e-'));

const isPackagedMode = process.argv.includes('--packaged');

function resolvePackagedExecutable() {
  if (process.platform === 'win32') {
    return path.join(projectDir, 'release', 'win-unpacked', 'Simulador Archivo 3D.exe');
  }
  if (process.platform === 'darwin') {
    const releaseDir = path.join(projectDir, 'release');
    const candidates = [
      path.join(releaseDir, 'mac-universal', 'Simulador Archivo 3D.app', 'Contents', 'MacOS', 'Simulador Archivo 3D'),
      path.join(releaseDir, 'mac-arm64', 'Simulador Archivo 3D.app', 'Contents', 'MacOS', 'Simulador Archivo 3D'),
      path.join(releaseDir, 'mac', 'Simulador Archivo 3D.app', 'Contents', 'MacOS', 'Simulador Archivo 3D')
    ];
    const direct = candidates.find((p) => fs.existsSync(p));
    if (direct) return direct;
    if (fs.existsSync(releaseDir)) {
      for (const entry of fs.readdirSync(releaseDir)) {
        if (entry.includes('-temp')) continue;
        const probe = path.join(releaseDir, entry, 'Simulador Archivo 3D.app', 'Contents', 'MacOS', 'Simulador Archivo 3D');
        if (fs.existsSync(probe)) return probe;
      }
    }
    return candidates[0];
  }
  return path.join(projectDir, 'release', 'linux-unpacked', 'simulador-archivo-3d');
}

const launchOptions = {
  env: {
    ...process.env,
    ELECTRON_HEADLESS: '1',
    ELECTRON_SWIFTSHADER: '1'
  },
  timeout: 30000
};

if (isPackagedMode) {
  const exePath = resolvePackagedExecutable();
  if (!fs.existsSync(exePath)) {
    throw new Error(`No existe ejecutable empaquetado: ${exePath}. Ejecuta npm run dist:win o dist:mac primero.`);
  }
  launchOptions.executablePath = exePath;
  launchOptions.args = [`--user-data-dir=${tempUserDataDir}`];
} else {
  const distHtml = path.join(projectDir, 'dist', 'index.html');
  if (!fs.existsSync(distHtml)) {
    throw new Error(`No existe ${distHtml}. Ejecuta npm run build primero.`);
  }
  launchOptions.args = [projectDir, `--user-data-dir=${tempUserDataDir}`];
}

const consoleErrors = [];
const pageErrors = [];

const electronApp = await electron.launch(launchOptions);
let closedViaWindowX = false;
try {
  // 1. Verificar estado del proceso principal de Electron
  const mainMeta = await electronApp.evaluate(({ app }) => ({
    name: app.getName(),
    version: app.getVersion(),
    isPackaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome
  }));

  if (mainMeta.isPackaged !== isPackagedMode) {
    throw new Error(`app.isPackaged=${mainMeta.isPackaged}, esperaba ${isPackagedMode}`);
  }

  const page = await electronApp.firstWindow();
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.waitForSelector('#viewport-3d canvas', { timeout: 15000 });
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(350);

  // 2. Verificar endurecimiento de seguridad real en runtime Electron
  const securityCheck = await page.evaluate(() => ({
    hasDesktopRuntime: Boolean(window.desktopRuntime?.isElectron),
    platform: window.desktopRuntime?.platform,
    arch: window.desktopRuntime?.arch,
    hasRequire: typeof window.require !== 'undefined',
    hasProcess: typeof window.process !== 'undefined',
    canvasW: document.querySelector('#viewport-3d canvas')?.clientWidth ?? 0,
    canvasH: document.querySelector('#viewport-3d canvas')?.clientHeight ?? 0
  }));

  if (!securityCheck.hasDesktopRuntime || securityCheck.hasRequire || securityCheck.hasProcess) {
    throw new Error(`Fallo de seguridad/preload en Electron: ${JSON.stringify(securityCheck)}`);
  }
  if (securityCheck.canvasW < 800 || securityCheck.canvasH < 500) {
    throw new Error(`Canvas 3D inválido dentro de Electron: ${JSON.stringify(securityCheck)}`);
  }

  // 3. Verificar estado inicial (10 hojas predeterminado, 3ª POV, baliza visible, "Antes" oculto, ayuda 3 s)
  const initCheck = await page.evaluate(() => ({
    sheetCount: window.__ARCHIVE_SIM__.getSheetCount(),
    total: window.__ARCHIVE_SIM__.getProgress().total,
    pov: window.__ARCHIVE_SIM__.getPovMode(),
    beacon: window.__ARCHIVE_SIM__.isBeaconVisible(),
    doneHidden: document.getElementById('mission-done-row').classList.contains('hidden')
  }));
  if (
    initCheck.sheetCount !== 10 ||
    initCheck.total !== 10 ||
    initCheck.pov !== '3rd' ||
    !initCheck.beacon ||
    !initCheck.doneHidden
  ) {
    throw new Error(`Estado inicial en Electron inesperado: ${JSON.stringify(initCheck)}`);
  }

  await page.waitForTimeout(3200);
  const idleLit = await page.evaluate(() => ({
    active: window.__ARCHIVE_SIM__.isIdleHintActive(),
    key: window.__ARCHIVE_SIM__.getActiveHintButtonKey()
  }));
  if (!idleLit.active || idleLit.key !== 'semaforo-ROJO') {
    throw new Error(`Ayuda 3 s falló en Electron: ${JSON.stringify(idleLit)}`);
  }

  const tag = isPackagedMode ? 'packaged' : 'dev';
  await page.screenshot({ path: path.join(shotsDir, `electron-${tag}-01-3ra-pov.png`) });

  // 4. Recorrer flujo completo Paso 0 -> MAP -> REDUCE -> !RARAS -> 10/10 dentro de Electron (incluyendo brazos en 1ª POV)
  await page.locator('#action-dock button[data-hint-key="semaforo-ROJO"]').click();
  await page.keyboard.press('1'); // Probar 1ª POV y verificar brazos/manos visibles
  await page.waitForTimeout(220);
  const fpState = await page.evaluate(() => ({
    pov: window.__ARCHIVE_SIM__.getPovMode(),
    fpVisible: window.__ARCHIVE_SIM__.getChoreographyState().firstPersonVisible
  }));
  if (fpState.pov !== '1st' || !fpState.fpVisible) {
    throw new Error(`1ª POV o rig de brazos/manos no activo en Electron: ${JSON.stringify(fpState)}`);
  }
  await page.locator('#action-dock button[data-hint-key="semaforo-AMARILLO"]').click();
  await page.locator('#action-dock button[data-hint-key="semaforo-VERDE"]').click();
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getPhase())) !== 'PASO_1A_MAP') {
    throw new Error('No avanzó a PASO_1A_MAP en Electron');
  }

  // Completar MAP, REDUCE y !RARAS comprobando conservación 9/9 + 1/1 y 1 duplicado inter-turno
  await page.locator('#btn-fast-phase').click();
  await page.waitForTimeout(250);
  await page.locator('#btn-fast-phase').click();
  await page.waitForTimeout(250);
  await page.locator('#action-dock button[data-hint-key="seal-raras"]').click();
  await page.waitForTimeout(250);

  const finalState = await page.evaluate(() => ({
    phase: window.__ARCHIVE_SIM__.getPhase(),
    progress: window.__ARCHIVE_SIM__.getProgress()
  }));
  if (
    finalState.phase !== 'COMPLETADO' ||
    finalState.progress.greenSealed !== 9 ||
    finalState.progress.rarasSealed !== 1 ||
    finalState.progress.duplicatesFlagged !== 1
  ) {
    throw new Error(`Estado final incompleto en Electron: ${JSON.stringify(finalState)}`);
  }

  await page.locator('#btn-victory-explore').click();
  await page.evaluate(() => window.__ARCHIVE_SIM__.snapCamera());
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shotsDir, `electron-${tag}-02-estantes-verdes.png`) });

  // 5. Verificar Ajustes (calidad gráfica + cambio de cantidad de hojas 10 -> 50 -> 10)
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getGraphicsQuality())) !== 'standard') {
    throw new Error('Calidad gráfica inicial en Electron no es standard');
  }
  await page.locator('#btn-settings').click();
  await page.waitForTimeout(150);
  await page.locator('.quality-option[data-quality="high"]').click();
  await page.waitForTimeout(180);
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getGraphicsQuality())) !== 'high') {
    throw new Error('No aplicó calidad gráfica Alta en Electron');
  }
  await page.locator('.quality-option[data-quality="standard"]').click();

  await page.locator('.seg-btn[data-sheet-preset="50"]').click();
  await page.waitForTimeout(200);
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getSheetCount())) !== 50) {
    throw new Error('No aplicó 50 hojas en Ajustes de Electron');
  }
  await page.locator('.seg-btn[data-sheet-preset="10"]').click();
  await page.waitForTimeout(160);
  if ((await page.evaluate(() => window.__ARCHIVE_SIM__.getSheetCount())) !== 10) {
    throw new Error('No restauró 10 hojas en Ajustes de Electron');
  }
  await page.locator('#btn-close-settings').click();
  await page.waitForTimeout(150);

  // 6. Verificar redimensionado compacto dentro de la ventana nativa de Electron (1024x640)
  await electronApp.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setContentSize(1024, 640);
  });
  await page.waitForTimeout(220);
  const compactCheck = await page.evaluate(() => {
    const tl = document.getElementById('hud-top-left').getBoundingClientRect();
    const tr = document.getElementById('hud-top-right').getBoundingClientRect();
    const bd = document.getElementById('bottom-dock').getBoundingClientRect();
    return { ok: tl.right < tr.left && tr.bottom < bd.top };
  });
  if (!compactCheck.ok) {
    throw new Error('Solapamiento de HUD al redimensionar ventana Electron a 1024x640');
  }

  if (consoleErrors.length > 0 || pageErrors.length > 0) {
    throw new Error(
      `Errores en consola/página de Electron:\nconsole=${JSON.stringify(consoleErrors)}\npage=${JSON.stringify(pageErrors)}`
    );
  }

  // 7. Verificar que cerrar la ventana (equivalente al botón "X") termina por completo el proceso sin quedar en segundo plano
  const childProc = electronApp.process();
  const exitedCleanly = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('El proceso de Electron siguió abierto en segundo plano tras cerrar la ventana ("X").'));
    }, 6000);
    childProc.once('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });

  await electronApp.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) win.close();
  });

  const exitInfo = await exitedCleanly;
  closedViaWindowX = true;
  if (exitInfo.code !== 0) {
    throw new Error(`El proceso de Electron cerró con código inesperado al pulsar "X": ${JSON.stringify(exitInfo)}`);
  }

  console.log(
    `ELECTRON_E2E_OK (${tag}): Electron ${mainMeta.electron} / Chromium ${mainMeta.chrome} en ${mainMeta.platform}-${mainMeta.arch} (packaged=${mainMeta.isPackaged}), 10 hojas predeterminado + selector 10..100, Ajustes gráficos y cierre total por "X" (exitCode=0) verificados sin errores.`
  );
} finally {
  if (!closedViaWindowX) {
    await electronApp.close().catch(() => {});
  }
  fs.rmSync(tempUserDataDir, { recursive: true, force: true });
}
