# Simulador 3D · Ordenamiento Físico Paralelo (`A → B → C`)

Juego educativo 3D de **1 jugador por turnos** diseñado para aprender jugando cómo ejecutar en equipo el ordenamiento físico paralelo de ~100 hojas simuladas en el cuarto de archivo, rotando entre los 3 roles:

- **Rol A — Orlando Dorival** (Mesa A · `2020–2021`)
- **Rol B — Felix Ugarte** (Mesa B · `2022–2023`)
- **Rol C — José Sócola · Líder de Proyecto** (Mesa C · `2024–2026`, 2026 hasta Nov + cierre `! RARAS`)

> **Privacidad:** Todas las carátulas (`FOLIO #001..#100`, `EXP-...`) son ficticias y genéricas. No contiene nombres reales de pacientes ni reproduce la plantilla real de historia clínica.

## Cómo jugar

### Opción 1 — Doble clic (100 % offline, sin servidor)
Tras compilar (`npm run build`), abre directamente `dist/index.html` con doble clic en Chrome o Microsoft Edge.

### Opción 2 — Modo desarrollo
```powershell
npm install
npm run dev
```

## Experiencia paso a paso (v2 · Descubrimiento guiado)
- **3 modos de cámara POV** (cambiables en cualquier momento con los botones inferiores o teclas `3`, `1`, `4`):
  - **3ª POV (predeterminada):** vista cómoda sobre el hombro del personaje activo mirando a su objetivo.
  - **1ª POV:** vista desde los ojos de Orlando, Felix o José en su turno.
  - **4ª Sala:** vista general panorámica de todo el cuarto para ver el trabajo en paralelo.
- **Marcador 3D permanente:** una baliza brillante animada señala en todo momento el lugar exacto donde interactuar (caja, estante, tapete de mesa o cubículo Verde), con flecha de borde si giras la cámara hacia otro lado.
- **Ayuda inteligente a los 3 segundos:** si pasas 3 segundos sin completar la acción del turno, el botón correspondiente abajo se ilumina automáticamente (`👆 Aquí`) para que nunca te quedes atascado.
- **Panel compacto superior derecho (`Antes / Ahora / Después`):** muestra sin saturación de texto qué acabas de hacer (oculto al empezar), tu tarea concreta actual y qué sigue después; el botón **📖 Guía** abre la vista general completa cuando la necesites.

## Flujo físico que practicas
1. **Paso 0 · Semáforo de Zonas:** Rojo (sin auditar) → Amarillo (8 cajas centrales + 3 mesas) → Verde (cubículos vacíos; prohibido meter Rojo directo a Verde).
2. **Paso 1A · Fase MAP (Solo Año + Atajo Timsort):** vaciar fuentes Rojas distintas en paralelo (`A → B → C`), leyendo solo el Año (`2020–2026` + `! RARAS`) y aprovechando bloques semi-ordenados sin barajarlos.
3. **Paso 1B · Fase REDUCE (3 Mesas · 3 Micro-pasadas):** separar por Turno (4 colores) → separar por Mes → pegar Post-it Rojo `"POSIBLE DUP."` (nunca destruir ni fusionar) + cartulina del color del Turno + sellar en cubículo Verde (`E#-F#`).
4. **Cierre `! RARAS`:** resguardar las 5 excepciones aparte en `E8-F1`.

## Pruebas automatizadas
```powershell
npm test                    # Pruebas unitarias Vitest (motor + ruteo de pasillos)
npm run build               # Compila TypeScript y genera dist/index.html autocontenido
node tests/e2e-headless.mjs # Verificación E2E headless (3 POVs, baliza 3D, ayuda 3 s y viewports)
```
