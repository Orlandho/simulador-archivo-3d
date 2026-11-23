# Simulador 3D · Ordenamiento Físico Paralelo (`A → B → C`)

Aplicación de escritorio **Electron** (Windows 10/11 y macOS) y versión web offline de **1 jugador por turnos** diseñada para aprender jugando cómo ejecutar en equipo el ordenamiento físico paralelo de ~100 hojas simuladas en el cuarto de archivo:

- **Rol A — Orlando Dorival** (Mesa A · `2020–2021`)
- **Rol B — Felix Ugarte** (Mesa B · `2022–2023`)
- **Rol C — José Sócola · Líder de Proyecto** (Mesa C · `2024–2026`, 2026 hasta Nov + cierre `! RARAS`)

> **Privacidad:** Todas las carátulas (`FOLIO #001..#100`, `EXP-...`) son ficticias y genéricas. No contiene nombres reales de pacientes ni reproduce la plantilla real de historia clínica. 100 % offline (`connect-src 'none'`).

## Descargas directas en GitHub (Releases)

Los ejecutables de escritorio superan el límite estándar de `100 MiB` de Git (`106–118 MiB`), por lo que se distribuyen siguiendo el estándar oficial en **GitHub Releases** (hasta `2 GiB` por archivo, sin inflar el historial Git):

- 👉 **[Descargar instaladores y ejecutables (Windows 10/11 + macOS Universal)](https://github.com/Orlandho/simulador-archivo-3d/releases/latest)**

## Cómo abrirlo como cualquier programa de escritorio

### Windows 10 y Windows 11 (`x64`)
Tras ejecutar `npm run dist:win` se generan dos ejecutables en `release/`:
- **Instalador clásico (`release/Simulador-Archivo-3D-Setup-Win-2.0.0.exe`):** instala el programa por usuario (sin pedir permisos de administrador) y crea accesos directos en el **Menú Inicio** y **Escritorio**.
- **Versión portable (`release/Simulador-Archivo-3D-Portable-Win-2.0.0.exe`):** haz doble clic directo sin instalar nada (ideal para copiar por USB o compartir con el equipo).

### macOS / Apple OS (Apple Silicon `M1–M4` + Intel `x64` · Universal)
Como `electron-builder` requiere un host macOS para generar `.dmg` y binarios universales, el proyecto incluye el workflow automático [`.github/workflows/build-desktop.yml`](.github/workflows/build-desktop.yml) que compila y prueba el ejecutable nativo en un runner real de `macos-latest` (y `windows-latest`):
1. En GitHub → pestaña **Actions** → **Build & Verify Desktop App (Windows + macOS)** → **Run workflow** (o publica un tag `v2.0.0`).
2. Descarga el artefacto `Simulador-Archivo-3D-macOS-Universal` (`.dmg` y `.zip`).
3. *(Si la build no tiene firma Apple Developer ID de pago, la primera vez en macOS abre la app con clic derecho → **Abrir**).*

### Ejecutar directo desde terminal (modo escritorio local)
```powershell
npm install
npm run electron:start
```

## Experiencia paso a paso (v2 · Descubrimiento guiado)
- **3 modos de cámara POV** (botones inferiores o teclas `3`, `1`, `4`):
  - **3ª POV (predeterminada):** vista cómoda sobre el hombro del personaje de turno mirando a su objetivo.
  - **1ª POV:** vista desde los ojos de Orlando, Felix o José en su turno.
  - **4ª Sala:** vista general panorámica de todo el cuarto.
- **Marcador 3D permanente:** baliza brillante sobre la caja, estante, tapete o cubículo Verde exacto donde interactuar, más flecha de borde si giras la cámara hacia otro lado.
- **Ayuda automática tras 3 segundos:** si pasas 3 s sin actuar, el botón exacto del turno se ilumina (`👆 Aquí`).
- **Panel compacto (`Antes / Ahora / Después`):** en la esquina superior derecha sin saturar la pantalla, con botón opcional **📖 Guía** (`Esc` para cerrar).

## Pruebas automatizadas y verificación de compatibilidad
```powershell
npm test                      # Pruebas unitarias Vitest (motor + ruteo de pasillos)
npm run check:compat          # Auditoría estática de compatibilidad Win 10/11 + macOS, iconos y seguridad Electron
npm run build                 # Compila TypeScript + Vite (dist/index.html)
npm run test:electron         # E2E real dentro de Electron (seguridad preload, WebGL, 3 POVs, 3s, 100/100)
npm run dist:win              # Empaqueta instalador NSIS + ejecutable portable Windows 10/11
npm run test:electron:packaged # E2E real lanzando el .exe empaquetado de release/win-unpacked
```
