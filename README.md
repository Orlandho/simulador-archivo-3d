# Simulador 3D · Ordenamiento Físico Paralelo (A → B → C)

Juego educativo 3D de **1 jugador por turnos** diseñado para practicar en equipo el flujo de ordenamiento físico de ~100 hojas simuladas en el cuarto de archivo, rotando los roles de las 3 personas en paralelo:

- **Rol A — Orlando Dorival** (Fase REDUCE: Mesa A · años `2020–2021`)
- **Rol B — Felix Ugarte** (Fase REDUCE: Mesa B · años `2022–2023`)
- **Rol C — José Sócola · Líder de Proyecto** (Fase REDUCE: Mesa C · años `2024–2026`, 2026 hasta Nov + cierre `! RARAS`)

> **Privacidad:** Todas las carátulas y códigos (`FOLIO #001..#100`, `EXP-...`) son ficticios y genéricos. No contiene nombres reales de pacientes ni el formato real de historia clínica.

## Cómo jugar (2 opciones)

### Opción 1 — Doble clic directo (sin servidor, 100 % offline)
Abre directamente el archivo autocontenido:
- `dist/index.html` (haz doble clic para abrirlo en Edge o Chrome).

### Opción 2 — Modo desarrollo con Vite
```powershell
npm install
npm run dev
```

## Flujo que practica el simulador
1. **Paso 0 · Semáforo de Zonas (directo, sin wincha):**
   - `🔴 Rojo` (Sin auditar: 5 cajas abiertas del piso + 4 cubículos con hojas),
   - `🟡 Amarillo` (En tránsito: 8 cajas centrales `2020–2026` + `! RARAS` y 3 mesas de trabajo),
   - `🟢 Verde` (Auditado y sellado: cubículos vacíos iniciales + regla estricta **prohibido meter papel Rojo directo a cubículo Verde**).
2. **Paso 1A · Fase MAP (Clasificación gruesa por Año):**
   - Los 3 integrantes vacían fuentes Rojas distintas rotando `A → B → C`, leyendo **solo el Año** y depositando en las 8 cajas Amarillas (`2020..2026` + `! RARAS` para sin fecha / ilegible / `<2020`).
   - Incluye **Atajo Timsort** en 3 cubículos semi-ordenados (`E1-F2`, `E2-F3`, `E4-F2`): sacar los 1–2 colados y mover el bloque entero sin barajar.
3. **Paso 1B · Fase REDUCE (Orden fino en 3 mesas independientes · 3 micro-pasadas):**
   - **Micro-pasada 1/3:** Separar **solo por Turno** (4 pilas de colores: `T1 Amarilla`, `T2 Azul`, `T3 Verde`, `T4 Rosada`).
   - **Micro-pasada 2/3:** Separar **solo por Mes** (`Ene–Dic`, `2026` hasta `Nov`).
   - **Micro-pasada 3/3:** Ordenar el mes, pegar **Post-it Rojo `"POSIBLE DUP."`** ante sospecha de duplicado (nunca destruir ni fusionar folios), añadir **cartulina del color del Turno** y sellar en cubículo Verde (`E#-F#`).
   - Incluye **Modo Paso Rápido** (`⚡ +1 Ronda A→B→C` y `⏩ Completar fase`) para acelerar las últimas hojas cuando ya dominaste la mecánica.

## Pruebas automatizadas
```powershell
npm test                   # Pruebas unitarias Vitest del motor y reglas (100 hojas)
npm run build              # Compila TypeScript y genera dist/index.html autocontenido
node tests/e2e-headless.mjs # Verificación E2E headless en Chrome/Edge (sin ventanas visibles)
```
