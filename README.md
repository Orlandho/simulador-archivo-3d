# Simulador 3D · Ordenamiento Físico Paralelo (`A → B → C`)

Aplicación de escritorio **Electron** (Windows 10/11 y macOS) y versión web offline de **1 jugador por turnos** diseñada para aprender jugando cómo ejecutar en equipo el ordenamiento físico paralelo de ~100 hojas simuladas en el cuarto de archivo:

- **Rol A — Orlando Dorival** (Mesa A · `2020–2021`)
- **Rol B — Felix Ugarte** (Mesa B · `2022–2023`)
- **Rol C — José Sócola · Líder de Proyecto** (Mesa C · `2024–2026`, 2026 hasta Nov + cierre `! RARAS`)

> **Privacidad:** Todas las carátulas (`FOLIO #001..#100`, `EXP-...`) son ficticias y genéricas. No contiene nombres reales de pacientes ni reproduce la plantilla real de historia clínica. Funciona 100 % offline (`connect-src 'none'`).

## Descargas directas en GitHub (Releases)

Los ejecutables de escritorio superan el límite estándar de `100 MiB` por archivo en commits Git (`106–118 MiB`), por lo que se distribuyen siguiendo el estándar oficial en **GitHub Releases** (hasta `2 GiB` por archivo):

- **[Descargar instaladores y ejecutables (Windows 10/11 + macOS Universal)](https://github.com/Orlandho/simulador-archivo-3d/releases/latest)**

## Cómo abrirlo como cualquier programa de escritorio

### Windows 10 y Windows 11 (`x64`)
Tras ejecutar `npm run dist:win` se generan dos ejecutables en `release/`:
- **Instalador clásico (`release/Simulador-Archivo-3D-Setup-Win-2.1.0.exe`):** instala el programa por usuario (sin pedir permisos de administrador) y crea accesos directos en el **Menú Inicio** y **Escritorio**.
- **Versión portable (`release/Simulador-Archivo-3D-Portable-Win-2.1.0.exe`):** doble clic directo sin instalar nada (ideal para compartir o llevar en USB).

### macOS / Apple OS (Apple Silicon `M1–M4` + Intel `x64` · Universal)
El workflow [`.github/workflows/build-desktop.yml`](.github/workflows/build-desktop.yml) compila y verifica automáticamente el paquete nativo en `macos-latest` y `windows-latest`:
1. Al publicar un tag `v*` (o ejecutar manualmente **Actions → Build & Verify Desktop App**), se publican los instaladores `.exe` (Windows) y `.dmg`/`.zip` (macOS Universal) en **GitHub Releases**.
2. *(Si la compilación no cuenta con firma Apple Developer ID de pago, la primera vez en macOS se abre con clic derecho → **Abrir**).*

### Ejecutar desde terminal (modo escritorio local)
```powershell
npm install
npm run electron:start
```

## Novedades v2.1 (Realismo, interfaz limpia y cierre completo)
- **Cierre completo al pulsar `"X"`:** tanto en Windows 10/11 como en macOS, cerrar la ventana termina por completo el proceso sin quedarse abierto en segundo plano.
- **Personajes articulados y funcionales:** Orlando, Felix y José cuentan con rostro detallado (ojos, cejas, nariz, lentes en José), ropa diferenciada, brazos, antebrazos, manos con 5 dedos y postura natural sosteniendo folios y lotes en 3D.
- **Gráficos escalables en Ajustes (sin exigir GPU dedicada):**
  - **Estándar (predeterminado):** texturas PBR de porcelanato, estuco y madera oscura con sombras ligeras para GPU integrada.
  - **Ahorro:** desactiva sombras dinámicas y usa escala 1× para equipos básicos o batería.
  - **Alta:** activa reflejos ambientales PBR (`RoomEnvironment`), sombras en 2K, rebote solar cálido y rayos de ventana en tiempo real.
- **Interfaz editorial limpia:** tarjeta compacta (`Antes / Ahora / Después`), barra de cámara (`3ª POV`, `1ª POV`, `4ª Sala`), marcador 3D permanente, ayuda configurable (`3 s / 5 s / No`), botón **Guía** y modal **Ajustes** (`Esc` para cerrar).

## Pruebas automatizadas y verificación de compatibilidad
```powershell
npm test                       # Pruebas unitarias Vitest (motor + ruteo de pasillos)
npm run check:compat           # Auditoría estática de compatibilidad Win 10/11 + macOS, iconos y seguridad Electron
npm run build                  # Compila TypeScript + Vite (dist/index.html)
npm run test:electron          # E2E real dentro de Electron (seguridad, Ajustes gráficos y cierre total por "X")
npm run dist:win               # Empaqueta instalador NSIS + ejecutable portable Windows 10/11
npm run test:electron:packaged # E2E real lanzando el .exe empaquetado de release/win-unpacked
```
