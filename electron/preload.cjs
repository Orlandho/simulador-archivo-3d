const { contextBridge } = require('electron');

// Puente de solo lectura mínimo (cero acceso a Node.js o sistema de archivos desde el renderer)
contextBridge.exposeInMainWorld('desktopRuntime', Object.freeze({
  isElectron: true,
  platform: process.platform,
  arch: process.arch,
  versions: Object.freeze({
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node
  })
}));
