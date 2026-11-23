const { app, BrowserWindow, Menu, dialog, session } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const IS_MAC = process.platform === 'darwin';
const IS_HEADLESS = process.env.ELECTRON_HEADLESS === '1';
const USE_SWIFTSHADER = process.env.ELECTRON_SWIFTSHADER === '1';

// En pruebas automatizadas sin GPU física, habilitar SwiftShader para WebGL determinista
if (USE_SWIFTSHADER) {
  app.commandLine.appendSwitch('use-gl', 'angle');
  app.commandLine.appendSwitch('use-angle', 'swiftshader');
  app.commandLine.appendSwitch('enable-unsafe-swiftshader');
}

// Bloqueo de instancia única en uso normal (evita ventanas duplicadas al hacer doble clic repetido)
if (!IS_HEADLESS) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  }
}

const DIST_INDEX_PATH = path.join(__dirname, '..', 'dist', 'index.html');
const DIST_INDEX_URL = pathToFileURL(DIST_INDEX_PATH).href;
const ICON_PATH = path.join(__dirname, '..', 'build', 'icon.png');

let mainWindow = null;

function isAllowedLocalNavigation(targetUrl) {
  try {
    const parsed = new URL(targetUrl);
    return parsed.protocol === 'file:' && targetUrl.split('#')[0] === DIST_INDEX_URL;
  } catch {
    return false;
  }
}

function buildAppMenu() {
  const template = [
    ...(IS_MAC
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about', label: 'Acerca de Simulador Archivo 3D' },
              { type: 'separator' },
              { role: 'hide', label: 'Ocultar' },
              { role: 'hideOthers', label: 'Ocultar otros' },
              { role: 'unhide', label: 'Mostrar todo' },
              { type: 'separator' },
              { role: 'quit', label: 'Salir' }
            ]
          }
        ]
      : []),
    {
      label: 'Archivo',
      submenu: [
        {
          label: 'Reiniciar vista',
          accelerator: 'CmdOrCtrl+R',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.loadFile(DIST_INDEX_PATH);
            }
          }
        },
        { type: 'separator' },
        IS_MAC ? { role: 'close', label: 'Cerrar ventana' } : { role: 'quit', label: 'Salir' }
      ]
    },
    {
      label: 'Ver',
      submenu: [
        { role: 'togglefullscreen', label: 'Pantalla completa' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Tamaño real' },
        { role: 'zoomIn', label: 'Acercar' },
        { role: 'zoomOut', label: 'Alejar' }
      ]
    },
    {
      label: 'Ayuda',
      submenu: [
        {
          label: 'Acerca de Simulador Archivo 3D',
          click: () => {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'Simulador Archivo 3D',
              message: 'Simulador 3D · Ordenamiento Físico Paralelo (A → B → C)',
              detail:
                `Versión ${app.getVersion()}\n` +
                `Equipo: Orlando Dorival (A) · Felix Ugarte (B) · José Sócola (C)\n\n` +
                `Motor: Electron ${process.versions.electron} · Chromium ${process.versions.chrome}\n` +
                `Plataforma: ${process.platform} (${process.arch})\n` +
                `100 % offline · Sin datos reales de pacientes.`
            });
          }
        }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function configureSessionSecurity() {
  const ses = session.defaultSession;

  // Denegar todos los permisos del navegador (app 100 % offline, no usa cámara/mic/red)
  ses.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });

  // CSP estricta sin conexiones externas (compatible con dist/index.html autocontenido y Three.js)
  ses.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
        ]
      }
    });
  });
}

function createMainWindow() {
  const win = new BrowserWindow({
    title: 'Simulador Archivo 3D · Ordenamiento Paralelo (A → B → C)',
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: '#141a26',
    show: false,
    autoHideMenuBar: !IS_MAC,
    icon: IS_MAC ? undefined : ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false
    }
  });

  // Bloquear ventanas emergentes externas
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // Bloquear navegación fuera del dist/index.html empaquetado
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedLocalNavigation(url)) {
      event.preventDefault();
    }
  });

  win.once('ready-to-show', () => {
    if (!IS_HEADLESS) {
      win.show();
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  win.loadFile(DIST_INDEX_PATH);
  mainWindow = win;
  return win;
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!IS_HEADLESS) mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(() => {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.orlandho.simuladorarchivo3d');
  }
  configureSessionSecurity();
  buildAppMenu();
  createMainWindow();

  // Convención estándar de macOS: recrear ventana al hacer clic en el ícono del Dock
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (!IS_MAC) {
    app.quit();
  }
});
