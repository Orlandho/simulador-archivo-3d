# Simulador 3D · Ordenamiento Físico Paralelo (`A → B → C`)

Aplicación de escritorio **Electron** (Windows 10/11 y macOS) y versión web offline de **1 jugador por turnos** diseñada para aprender jugando cómo ejecutar en equipo el ordenamiento físico paralelo de historias clínicas simuladas (**configurable entre 10 y 100 hojas, predeterminado: 10**) hasta su ubicación definitiva en los estantes blancos del cuarto de archivo:

- **Rol A — Orlando Dorival** (Mesa A · `2020–2021`)
- **Rol B — Felix Ugarte** (Mesa B · `2022–2023`)
- **Rol C — José Sócola · Líder de Proyecto** (Mesa C · `2024–2026`, 2026 hasta Nov + cierre `! RARAS`)

> **Privacidad:** Todas las carátulas (`FOLIO #001..#100`, `PAC-...`, `EXP-...`) son ficticias y genéricas. No contiene nombres reales de pacientes ni reproduce la plantilla real de historia clínica. Funciona 100 % offline (`connect-src 'none'`).

## Descargas directas en GitHub (Releases)

Los ejecutables de escritorio superan el límite estándar de `100 MiB` por archivo en commits Git (`106–118 MiB`), por lo que se distribuyen siguiendo el estándar oficial en **GitHub Releases** (hasta `2 GiB` por archivo):

- **[Descargar instaladores y ejecutables (Windows 10/11 + macOS Universal)](https://github.com/Orlandho/simulador-archivo-3d/releases/latest)**

## Cómo abrirlo como cualquier programa de escritorio

### Windows 10 y Windows 11 (`x64`)
Tras ejecutar `npm run dist:win` se generan dos ejecutables en `release/`:
- **Instalador clásico (`release/Simulador-Archivo-3D-Setup-Win-2.3.0.exe`):** instala el programa por usuario (sin pedir permisos de administrador) y crea accesos directos en el **Menú Inicio** y **Escritorio**.
- **Versión portable (`release/Simulador-Archivo-3D-Portable-Win-2.3.0.exe`):** doble clic directo sin instalar nada (ideal para compartir o llevar en USB).

### macOS / Apple OS (Apple Silicon `M1–M4` + Intel `x64` · Universal)
El workflow [`.github/workflows/build-desktop.yml`](.github/workflows/build-desktop.yml) compila y verifica automáticamente el paquete nativo en `macos-latest` y `windows-latest`:
1. Al publicar un tag `v*` (o ejecutar manualmente **Actions → Build & Verify Desktop App**), se publican los instaladores `.exe` (Windows) y `.dmg`/`.zip` (macOS Universal) en **GitHub Releases**.
2. *(Si la compilación no cuenta con firma Apple Developer ID de pago, la primera vez en macOS se abre con clic derecho → **Abrir**).*

### Ejecutar desde terminal (modo escritorio local)
```powershell
npm install
npm run electron:start
```

## Novedades v2.3 (Estantes definitivos, duplicados inter-turno y cantidad configurable de hojas)
- **Destino final definitivo en los estantes blancos (las cajas amarillas son solo tránsito):**
  - Las 8 cajas amarillas centrales (`2020–2026` + `! RARAS`) están rotuladas explícitamente como **cajas temporales de tránsito** de la Fase MAP.
  - Al terminar el orden fino en mesa (Fase REDUCE), cada lote con su cartulina de color se archiva definitivamente en los **estantes blancos**: **cada columna es un año** (`E1=2020` … `E7=2026`), **cada fila es un turno** (`F1–F4 = T1–T4`) y **los meses quedan ordenados de Enero a Diciembre de izquierda a derecha** (`Ene → Nov` en `2026`), más `E8-F1` para `! RARAS`.
- **Criterio clínico real de duplicados entre turnos distintos (Líder José Sócola):**
  - Si un mismo paciente (`PAC-###`) tuvo citas en **2 o más turnos diferentes** (médicos distintos), la clínica lo considera duplicado.
  - El simulador detecta esos casos (incluyendo pacientes presentes en 2 o 3 turnos distintos en partidas grandes), exige marcar todos sus folios con el **post-it rojo `"POSIBLE DUP."`** sin descartar ni fusionar hojas, y muestra el post-it rojo en todos los cubículos finales del estante donde reposan sus historias.
- **Cantidad de historias clínicas configurable (`10` a `100`, predeterminado: `10`):**
  - En **Ajustes** puedes elegir cualquier cantidad entre **10** (predeterminado para recorrer partidas completas hasta los estantes finales en pocos minutos) y **100** hojas mediante deslizador, número exacto o atajos rápidos (`10`, `25`, `50`, `100`), guardado automáticamente en el equipo.

## Características destacadas de versiones previas (v2.2)
- **Animaciones físicas sin teletransporte y manos visibles en 1ª, 3ª y 4ª persona:** caminata realista (`2.15 m/s`), agarre y colocación física de cada folio, brazos y 5 dedos visibles en `1ª POV` al leer, depositar y archivar en estante.
- **Cierre completo al pulsar `"X"`:** tanto en Windows 10/11 como en macOS, cerrar la ventana termina por completo el proceso sin quedarse abierto en segundo plano.
- **Gráficos escalables en Ajustes (sin exigir GPU dedicada):** **Estándar** (por defecto para GPU integrada), **Ahorro** y **Alta** con cambio en vivo.

## Pruebas automatizadas y verificación de compatibilidad
```powershell
npm test                       # Pruebas unitarias Vitest (motor 10..100, duplicados inter-turno y ruteo)
npm run check:compat           # Auditoría estática de compatibilidad Win 10/11 + macOS, iconos y seguridad Electron
npm run build                  # Compila TypeScript + Vite (dist/index.html)
npm run test:electron          # E2E real dentro de Electron (seguridad, Ajustes, 10..100 hojas y cierre por "X")
npm run dist:win               # Empaqueta instalador NSIS + ejecutable portable Windows 10/11
npm run test:electron:packaged # E2E real lanzando el .exe empaquetado de release/win-unpacked
```
