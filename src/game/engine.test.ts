import { describe, expect, it } from 'vitest';
import {
  clampSheetCount,
  DEFAULT_SHEET_COUNT,
  DESK_BY_ROLE,
  getTargetCubicleCode,
  MAX_SHEET_COUNT,
  MIN_SHEET_COUNT,
  RARAS_REVIEW_CUBICLE,
  VALID_YEARS
} from './constants';
import { generateScenario } from './dataset';
import { ArchiveGameEngine } from './engine';
import type { TurnoId, ValidYear, YellowBoxKey } from './types';

function assertConservation(engine: ArchiveGameEngine, expectedTotal?: number): void {
  const p = engine.getProgress();
  const target = expectedTotal ?? engine.getConfiguredSheetCount();
  expect(p.total).toBe(target);
  expect(
    p.red + p.yellowCentral + p.yellowDesks + p.greenSealed + p.rarasPending + p.rarasSealed
  ).toBe(target);
}

function assertSignboardValid(engine: ArchiveGameEngine): void {
  const s = engine.getSignboard();
  expect(s.phaseCode.length).toBeGreaterThan(0);
  expect(s.phaseTitle.length).toBeGreaterThan(0);
  expect(s.currentStepLabel.length).toBeGreaterThan(0);
  expect(s.whatToDoNow.length).toBeGreaterThan(0);
  expect(s.nextStepLabel.length).toBeGreaterThan(0);
  expect(s.cycleBadgeText.length).toBeGreaterThan(0);
  expect(typeof s.cycleRepeats).toBe('boolean');
}

function assertFinalWhiteShelvesValid(engine: ArchiveGameEngine): void {
  const state = engine.getState();
  expect(state.phase).toBe('COMPLETADO');

  // Todas las hojas válidas deben terminar en el estante blanco definitivo (Columna = Año, Fila = Turno)
  // y ordenadas por Mes de izquierda a derecha (Ene -> Dic; 2026 hasta Nov).
  const expectedDupCubicles = new Set<string>();
  for (const id of state.sheetOrder) {
    const s = state.sheets[id];
    if (s.isRare) {
      expect(s.location).toEqual({ kind: 'RARAS_REVIEW', cubicleCode: RARAS_REVIEW_CUBICLE });
      continue;
    }
    const targetCode = getTargetCubicleCode(s.year as ValidYear, s.turno as TurnoId);
    expect(s.location).toEqual({ kind: 'GREEN_CUBICLE', cubicleCode: targetCode });
    expect(s.hasCardstockDivider).toBe(true);
    if (s.duplicateGroupId) {
      expect(s.duplicateFlagged).toBe(true);
      expectedDupCubicles.add(targetCode);
    }
  }

  for (let yi = 0; yi < VALID_YEARS.length; yi++) {
    const estante = yi + 1;
    for (let fila = 1; fila <= 4; fila++) {
      const code = `E${estante}-F${fila}`;
      const cub = state.cubicles[code];
      expect(cub.zone).toBe('GREEN');
      const months = cub.sealedSheetIds.map((id) => state.sheets[id].month!);
      const sorted = [...months].sort((a, b) => a - b);
      expect(months).toEqual(sorted);
      if (expectedDupCubicles.has(code)) {
        expect(cub.hasDuplicatePostIt).toBe(true);
      }
    }
  }
}

describe('Dataset configurable (10 a 100 hojas, predeterminado 10) y criterio clínico inter-turno', () => {
  it('predeterminado es 10 hojas (9 válidas + 1 !RARAS, 1 duplicado inter-turno y 1 bloque Timsort) con límites [10, 100]', () => {
    expect(MIN_SHEET_COUNT).toBe(10);
    expect(MAX_SHEET_COUNT).toBe(100);
    expect(DEFAULT_SHEET_COUNT).toBe(10);
    expect(clampSheetCount(1)).toBe(10);
    expect(clampSheetCount(9)).toBe(10);
    expect(clampSheetCount(10)).toBe(10);
    expect(clampSheetCount(42.6)).toBe(43);
    expect(clampSheetCount(100)).toBe(100);
    expect(clampSheetCount(999)).toBe(100);

    const scenario = generateScenario(202611);
    expect(scenario.configuredSheetCount).toBe(10);
    expect(scenario.sheetOrder).toHaveLength(10);

    const sheets = scenario.sheetOrder.map((id) => scenario.sheets[id]);
    const rares = sheets.filter((s) => s.isRare);
    const valid = sheets.filter((s) => !s.isRare);

    expect(rares).toHaveLength(1);
    expect(valid).toHaveLength(9);

    // Duplicado inter-turno (criterio clínica): mismo patientCode en 2 turnos distintos (T1 y T3)
    const dupGroups = new Map<string, typeof sheets>();
    for (const s of valid) {
      if (s.duplicateGroupId) {
        const arr = dupGroups.get(s.duplicateGroupId) ?? [];
        arr.push(s);
        dupGroups.set(s.duplicateGroupId, arr);
      }
    }
    expect(dupGroups.size).toBe(1);
    const pac001 = dupGroups.get('DUP-PAC-001')!;
    expect(pac001).toHaveLength(2);
    expect(pac001[0].patientCode).toBe('PAC-001');
    expect(pac001[1].patientCode).toBe('PAC-001');
    expect(new Set(pac001.map((s) => s.turno)).size).toBe(2);

    // 1 bloque Timsort activo (E1-F2: 4 de 2021 + 1 colado) y las 3 mesas tienen hojas asignadas
    const activeTimsort = scenario.redSourceOrder
      .map((id) => scenario.redSources[id])
      .filter((s) => s.timsortMajorityYear !== undefined && s.sheetIds.length > 0);
    expect(activeTimsort).toHaveLength(1);
    expect(scenario.desks.MESA_A.years.length).toBeGreaterThan(0);
    expect(scenario.desks.MESA_B.years.length).toBeGreaterThan(0);
    expect(scenario.desks.MESA_C.years.length).toBeGreaterThan(0);
  });

  it('con 100 hojas genera 95 válidas + 5 !RARAS, 3 duplicados inter-turno (uno con 3 turnos) y 3 bloques Timsort', () => {
    const scenario = generateScenario(202611, 100);
    expect(scenario.configuredSheetCount).toBe(100);
    expect(scenario.sheetOrder).toHaveLength(100);

    const sheets = scenario.sheetOrder.map((id) => scenario.sheets[id]);
    const rares = sheets.filter((s) => s.isRare);
    const valid = sheets.filter((s) => !s.isRare);

    expect(rares).toHaveLength(5);
    expect(valid).toHaveLength(95);

    // 2026 solo hasta Noviembre (mes <= 11)
    const sheets2026 = valid.filter((s) => s.year === 2026);
    expect(sheets2026.length).toBeGreaterThan(0);
    for (const s of sheets2026) {
      expect(s.month).not.toBeNull();
      expect(s.month!).toBeLessThanOrEqual(11);
      expect(s.monthDisplay).not.toBe('Dic');
    }

    // Cubrir los 3 tipos de ! RARAS
    const rareReasons = new Set(rares.map((r) => r.rareReason));
    expect(rareReasons.has('SIN_FECHA')).toBe(true);
    expect(rareReasons.has('ILEGIBLE')).toBe(true);
    expect(rareReasons.has('ANIO_MENOR_2020')).toBe(true);

    // 3 grupos de sospecha de duplicado inter-turno (criterio clínica: mismo paciente en 2 o más turnos distintos)
    const dupGroups = new Map<string, typeof sheets>();
    for (const s of valid) {
      if (s.duplicateGroupId) {
        const arr = dupGroups.get(s.duplicateGroupId) ?? [];
        arr.push(s);
        dupGroups.set(s.duplicateGroupId, arr);
      }
    }
    expect(dupGroups.size).toBe(3);
    let hasThreeTurnoGroup = false;
    for (const [, group] of dupGroups) {
      expect(group.length).toBeGreaterThanOrEqual(2);
      const patientCodes = new Set(group.map((s) => s.patientCode));
      expect(patientCodes.size).toBe(1);
      const distinctTurnos = new Set(group.map((s) => s.turno));
      expect(distinctTurnos.size).toBe(group.length);
      expect(distinctTurnos.size).toBeGreaterThanOrEqual(2);
      if (distinctTurnos.size >= 3) hasThreeTurnoGroup = true;
    }
    expect(hasThreeTurnoGroup).toBe(true);

    // 9 fuentes Rojas (5 cajas suelo + 4 estantes, 3 de ellos semi-ordenados Timsort)
    expect(scenario.redSourceOrder).toHaveLength(9);
    const timsortSources = scenario.redSourceOrder
      .map((id) => scenario.redSources[id])
      .filter((s) => s.timsortMajorityYear !== undefined);
    expect(timsortSources).toHaveLength(3);

    // 48 cubículos (8 columnas x 6 filas) con 44 vacíos iniciales
    expect(scenario.cubicleOrder).toHaveLength(48);
    const initiallyEmpty = scenario.cubicleOrder.filter((c) => scenario.cubicles[c].initialEmpty);
    expect(initiallyEmpty).toHaveLength(44);
  });
});

describe('ArchiveGameEngine — Flujo completo paralelo A -> B -> C (10 predeterminado y 100 máximo)', () => {
  it('Partida predeterminada de 10 hojas: recorrido manual completo hasta estantes blancos finales con duplicado inter-turno', () => {
    const engine = new ArchiveGameEngine(202611);
    expect(engine.getConfiguredSheetCount()).toBe(10);
    expect(engine.getProgress().total).toBe(10);
    expect(engine.getProgress().validTotal).toBe(9);
    expect(engine.getProgress().rarasTotal).toBe(1);
    expect(engine.getProgress().duplicatesTotal).toBe(1);
    expect(engine.getProgress().timsortBlocksTotal).toBe(1);

    // Paso 0
    expect(engine.tagSemaforoZone('ROJO').ok).toBe(true);
    expect(engine.tagSemaforoZone('AMARILLO').ok).toBe(true);
    expect(engine.tagSemaforoZone('VERDE').ok).toBe(true);
    expect(engine.getState().phase).toBe('PASO_1A_MAP');

    // Completar Paso 1A MAP (incluyendo Timsort)
    expect(engine.completeCurrentPhase().ok).toBe(true);
    expect(engine.getState().phase).toBe('PASO_1B_REDUCE');
    expect(engine.getProgress().yellowDesks).toBe(9);
    expect(engine.getProgress().rarasPending).toBe(1);
    expect(engine.getProgress().timsortBlocksUsed).toBe(1);

    // Recorrido manual completo de REDUCE
    let sawInterTurnoDup = false;
    let guard = 0;
    while (engine.getState().phase === 'PASO_1B_REDUCE' && guard < 120) {
      guard++;
      assertConservation(engine, 10);
      const prompt = engine.getCurrentReducePrompt();
      expect(prompt).not.toBeNull();
      if (!prompt) break;

      if (prompt.microStep === 'MICRO_1_TURNO') {
        expect(engine.reduceSortByTurno(prompt.turnoInHand!).ok).toBe(true);
      } else if (prompt.microStep === 'MICRO_2_MES') {
        expect(engine.reduceSplitByMonth().ok).toBe(true);
      } else if (prompt.microStep === 'MICRO_3_SELLAR') {
        if (prompt.duplicatePair.length > 0) {
          // Verificar que el prompt expone TODOS los turnos distintos de ese mismo paciente
          expect(prompt.duplicatePair).toHaveLength(2);
          expect(new Set(prompt.duplicatePair.map((s) => s.turno)).size).toBe(2);
          expect(new Set(prompt.duplicatePair.map((s) => s.patientCode)).size).toBe(1);
          sawInterTurnoDup = true;
          expect(engine.resolveDuplicateAction('DISCARD_ONE').ruleViolation).toBe('DUPLICATE_PROTOCOL');
          expect(engine.resolveDuplicateAction('MERGE').ruleViolation).toBe('DUPLICATE_PROTOCOL');
          expect(engine.resolveDuplicateAction('FLAG_POST_IT').ok).toBe(true);
        }
        expect(engine.addTurnoCardstock().ok).toBe(true);
        expect(engine.sealBundleInGreenCubicle(prompt.targetCubicleCode!).ok).toBe(true);
      }
    }

    expect(sawInterTurnoDup).toBe(true);
    expect(engine.getState().phase).toBe('PASO_FINAL_RARAS');
    expect(engine.sealRarasForReview(RARAS_REVIEW_CUBICLE).ok).toBe(true);
    assertConservation(engine, 10);
    assertFinalWhiteShelvesValid(engine);

    // Ambos cubículos de PAC-001 (2021 T1 -> E2-F1 y 2021 T3 -> E2-F3) deben mostrar post-it rojo
    expect(engine.getState().cubicles['E2-F1'].hasDuplicatePostIt).toBe(true);
    expect(engine.getState().cubicles['E2-F3'].hasDuplicatePostIt).toBe(true);
    expect(engine.getProgress().greenSealed).toBe(9);
    expect(engine.getProgress().rarasSealed).toBe(1);
    expect(engine.getProgress().duplicatesFlagged).toBe(1);
  });

  it('Paso 0: ejecuta Semáforo de Zonas (directo, sin wincha) rotando A -> B -> C y bloqueando fuera de orden', () => {
    const engine = new ArchiveGameEngine(202611, 100);
    expect(engine.getState().phase).toBe('PASO_0_SEMAFORO');
    expect(engine.getState().activeRole).toBe('A');
    assertSignboardValid(engine);
    expect(engine.getSignboard().cycleRepeats).toBe(true);

    // Fuera de orden debe fallar
    const bad = engine.tagSemaforoZone('VERDE');
    expect(bad.ok).toBe(false);
    expect(engine.getState().activeRole).toBe('A');

    // A -> ROJO
    expect(engine.tagSemaforoZone('ROJO').ok).toBe(true);
    expect(engine.getState().activeRole).toBe('B');
    expect(engine.getState().cubicles['E1-F2'].zone).toBe('RED');
    expect(engine.getSignboard().cycleRepeats).toBe(true);

    // B -> AMARILLO
    expect(engine.tagSemaforoZone('AMARILLO').ok).toBe(true);
    expect(engine.getState().activeRole).toBe('C');
    expect(engine.getSignboard().cycleRepeats).toBe(false);

    // C -> VERDE -> Avanza a PASO 1A (Fase MAP) con Orlando (A)
    expect(engine.tagSemaforoZone('VERDE').ok).toBe(true);
    expect(engine.getState().phase).toBe('PASO_1A_MAP');
    expect(engine.getState().activeRole).toBe('A');
    expect(engine.getState().cubicles['E3-F1'].zone).toBe('GREEN');
    assertConservation(engine, 100);
  });

  it('Paso 1A (MAP): aplica regla estricta Rojo -> Verde, rechaza caja errónea, ejecuta Atajo Timsort y rota A -> B -> C', () => {
    const engine = new ArchiveGameEngine(202611, 100);
    engine.tagSemaforoZone('ROJO');
    engine.tagSemaforoZone('AMARILLO');
    engine.tagSemaforoZone('VERDE');

    // Tomar hoja normal de Caja Piso #1 (Turno A)
    expect(engine.pickFromRedSource('CAJA_PISO_1').ok).toBe(true);
    const hand1 = engine.getState().mapHand;
    expect(hand1.kind).toBe('SINGLE_SHEET');
    if (hand1.kind !== 'SINGLE_SHEET') throw new Error('Expected SINGLE_SHEET');

    // Regla estricta: prohibido meter papel Rojo directo a cubículo Verde
    const forbidden = engine.attemptDropRedIntoGreenCubicle('E3-F1');
    expect(forbidden.ok).toBe(false);
    expect(forbidden.ruleViolation).toBe('RED_TO_GREEN');
    expect(engine.getProgress().semaforoViolationsBlocked).toBe(1);
    assertConservation(engine, 100);

    // Depositar en caja errónea debe rechazarse sin perder turno
    const sheet1 = engine.getState().sheets[hand1.sheetId];
    const correctKey: YellowBoxKey = sheet1.isRare ? 'RARAS' : (String(sheet1.year) as YellowBoxKey);
    const wrongKey: YellowBoxKey = correctKey === '2020' ? '2021' : '2020';
    const wrongRes = engine.depositMapToYellowBox(wrongKey);
    expect(wrongRes.ok).toBe(false);
    expect(wrongRes.ruleViolation).toBe('WRONG_YEAR');
    expect(engine.getState().activeRole).toBe('A');

    // Depositar en caja correcta -> rota a B
    expect(engine.depositMapToYellowBox(correctKey).ok).toBe(true);
    expect(engine.getState().activeRole).toBe('B');
    assertConservation(engine, 100);

    // Turno B: probar Atajo Timsort en E1-F2 (10 hojas de 2021 + 2 colados)
    expect(engine.pickFromRedSource('RED_E1_F2').ok).toBe(true);
    const timHand = engine.getState().mapHand;
    expect(timHand.kind).toBe('TIMSORT_BLOCK');
    if (timHand.kind !== 'TIMSORT_BLOCK') throw new Error('Expected TIMSORT_BLOCK');
    expect(timHand.majorityYear).toBe(2021);
    expect(timHand.intruderIds).toHaveLength(2);
    expect(timHand.bulkSheetIds).toHaveLength(10);

    // Intentar mover bloque 2021 antes de sacar los colados -> debe rechazar
    const prematureBulk = engine.depositMapToYellowBox('2021');
    expect(prematureBulk.ok).toBe(false);

    // Sacar ambos colados
    for (const intruderId of timHand.intruderIds) {
      const intr = engine.getState().sheets[intruderId];
      const key: YellowBoxKey = intr.isRare ? 'RARAS' : (String(intr.year) as YellowBoxKey);
      expect(engine.depositMapToYellowBox(key).ok).toBe(true);
    }
    expect(engine.getState().activeRole).toBe('B');

    // Depositar el bloque entero de 10 hojas en 1 paso
    expect(engine.depositMapToYellowBox('2021').ok).toBe(true);
    expect(engine.getState().activeRole).toBe('C');
    expect(engine.getProgress().timsortBlocksUsed).toBe(1);
    expect(engine.getState().redSources['RED_E1_F2'].sheetIds).toHaveLength(0);
    expect(engine.getState().cubicles['E1-F2'].zone).toBe('GREEN');
    assertConservation(engine, 100);
  });

  it('Paso 1B (REDUCE) + Duplicados inter-turno + Cartulinas + Cierre !RARAS: recorrido completo 100/100 manual y estricto', () => {
    const engine = new ArchiveGameEngine(202611, 100);
    engine.tagSemaforoZone('ROJO');
    engine.tagSemaforoZone('AMARILLO');
    engine.tagSemaforoZone('VERDE');
    const mapDone = engine.completeCurrentPhase();
    expect(mapDone.ok).toBe(true);
    expect(engine.getState().phase).toBe('PASO_1B_REDUCE');
    expect(engine.getState().activeRole).toBe('A');
    expect(engine.getProgress().red).toBe(0);
    expect(engine.getProgress().rarasPending).toBe(5);
    expect(engine.getProgress().yellowDesks).toBe(95);
    expect(engine.getProgress().timsortBlocksUsed).toBe(3);

    // Verificar reparto exacto a 3 mesas (Orlando 2020-21, Felix 2022-23, José 2024-26)
    expect(engine.getState().desks.MESA_A.years).toEqual([2020, 2021]);
    expect(engine.getState().desks.MESA_B.years).toEqual([2022, 2023]);
    expect(engine.getState().desks.MESA_C.years).toEqual([2024, 2025, 2026]);

    let testedDuplicateRefusal = false;
    let testedWrongCubicle = false;
    let testedCardstockOrder = false;
    let guard = 0;

    while (engine.getState().phase === 'PASO_1B_REDUCE' && guard < 300) {
      guard++;
      assertConservation(engine, 100);
      assertSignboardValid(engine);

      const prompt = engine.getCurrentReducePrompt();
      expect(prompt).not.toBeNull();
      if (!prompt) break;

      if (prompt.microStep === 'MICRO_1_TURNO') {
        expect(engine.reduceSortByTurno(prompt.turnoInHand!).ok).toBe(true);
      } else if (prompt.microStep === 'MICRO_2_MES') {
        expect(engine.reduceSplitByMonth().ok).toBe(true);
      } else if (prompt.microStep === 'MICRO_3_SELLAR') {
        if (prompt.duplicatePair.length > 0) {
          // Cada grupo de duplicado debe abarcar >= 2 turnos distintos
          expect(new Set(prompt.duplicatePair.map((s) => s.turno)).size).toBeGreaterThanOrEqual(2);
          if (!testedDuplicateRefusal) {
            expect(engine.resolveDuplicateAction('DISCARD_ONE').ruleViolation).toBe('DUPLICATE_PROTOCOL');
            expect(engine.resolveDuplicateAction('MERGE').ruleViolation).toBe('DUPLICATE_PROTOCOL');
            expect(engine.addTurnoCardstock().ok).toBe(false);
            expect(engine.sealBundleInGreenCubicle(prompt.targetCubicleCode!).ok).toBe(false);
            testedDuplicateRefusal = true;
          }
          expect(engine.resolveDuplicateAction('FLAG_POST_IT').ok).toBe(true);
        }

        if (!testedCardstockOrder) {
          expect(engine.sealBundleInGreenCubicle(prompt.targetCubicleCode!).ok).toBe(false);
          testedCardstockOrder = true;
        }

        expect(engine.addTurnoCardstock().ok).toBe(true);

        if (!testedWrongCubicle) {
          const wrongCode = prompt.targetCubicleCode === 'E1-F1' ? 'E2-F1' : 'E1-F1';
          expect(engine.sealBundleInGreenCubicle(wrongCode).ruleViolation).toBe('WRONG_CUBICLE');
          testedWrongCubicle = true;
        }

        expect(engine.sealBundleInGreenCubicle(prompt.targetCubicleCode!).ok).toBe(true);
      }
    }

    expect(testedDuplicateRefusal).toBe(true);
    expect(testedCardstockOrder).toBe(true);
    expect(testedWrongCubicle).toBe(true);
    expect(engine.getState().phase).toBe('PASO_FINAL_RARAS');
    expect(engine.getState().activeRole).toBe('C');
    expect(engine.getProgress().greenSealed).toBe(95);
    expect(engine.getProgress().duplicatesFlagged).toBe(3);

    expect(engine.sealRarasForReview('E1-F1').ruleViolation).toBe('WRONG_CUBICLE');
    expect(engine.sealRarasForReview(RARAS_REVIEW_CUBICLE).ok).toBe(true);
    assertConservation(engine, 100);
    assertSignboardValid(engine);
    assertFinalWhiteShelvesValid(engine);

    const finalProgress = engine.getProgress();
    expect(finalProgress.greenSealed).toBe(95);
    expect(finalProgress.rarasSealed).toBe(5);
    expect(finalProgress.red).toBe(0);
    expect(finalProgress.yellowCentral).toBe(0);
    expect(finalProgress.yellowDesks).toBe(0);
    expect(finalProgress.duplicatesFlagged).toBe(3);

    // Con 100 hojas, todos los 28 cubículos (Columna Año x Fila Turno) deben tener >= 3 hojas
    for (let yi = 0; yi < VALID_YEARS.length; yi++) {
      for (let fila = 1; fila <= 4; fila++) {
        expect(engine.getState().cubicles[`E${yi + 1}-F${fila}`].sealedSheetIds.length).toBeGreaterThanOrEqual(3);
      }
    }

    // Todos los cubículos que recibieron hojas de PAC-003 (2025: T1, T2, T4 -> E6-F1, E6-F2, E6-F4) llevan Post-it
    expect(engine.getState().cubicles['E6-F1'].hasDuplicatePostIt).toBe(true);
    expect(engine.getState().cubicles['E6-F2'].hasDuplicatePostIt).toBe(true);
    expect(engine.getState().cubicles['E6-F4'].hasDuplicatePostIt).toBe(true);
  });

  it('Paso Rápido se detiene ante duplicado pendiente cuando stopOnDuplicate=true y permite completar con distintas semillas', () => {
    const engine = new ArchiveGameEngine(99991, 100);
    engine.completeCurrentPhase(); // Paso 0
    engine.completeCurrentPhase(); // MAP
    expect(engine.getState().phase).toBe('PASO_1B_REDUCE');

    let pausedOnDuplicate = false;
    for (let i = 0; i < 60; i++) {
      const res = engine.fastForwardOneRound(true);
      if (res.tone === 'duplicate') {
        pausedOnDuplicate = true;
        const desk = engine.getState().desks[DESK_BY_ROLE[engine.getState().activeRole]];
        expect(desk.pendingDuplicateGroupId).not.toBeNull();
        expect(engine.resolveDuplicateAction('FLAG_POST_IT').ok).toBe(true);
      }
      if (engine.getState().phase === 'PASO_FINAL_RARAS') break;
    }

    expect(pausedOnDuplicate).toBe(true);
    expect(engine.getState().phase).toBe('PASO_FINAL_RARAS');
    expect(engine.sealRarasForReview().ok).toBe(true);
    expect(engine.getState().phase).toBe('COMPLETADO');
    assertConservation(engine, 100);
  });

  it('Reglas de paralelismo MAP, guardas Rojo->Verde, contadores !RARAS y carteles exactos en Timsort y cierre 2026', () => {
    const engine = new ArchiveGameEngine(202611, 100);

    const initProg = engine.getProgress();
    expect(initProg.validTotal).toBe(95);
    expect(initProg.rarasTotal).toBe(5);

    expect(engine.attemptDropRedIntoGreenCubicle('E3-F1').ok).toBe(false);
    expect(engine.getProgress().semaforoViolationsBlocked).toBe(0);
    expect(engine.getProgress().mistakesCount).toBe(0);

    engine.tagSemaforoZone('ROJO');
    engine.tagSemaforoZone('AMARILLO');
    engine.tagSemaforoZone('VERDE');

    expect(engine.attemptDropRedIntoGreenCubicle('E3-F1').ruleViolation).toBe('WRONG_STEP');
    expect(engine.getProgress().semaforoViolationsBlocked).toBe(0);

    expect(engine.pickFromRedSource('CAJA_PISO_1').ok).toBe(true);
    expect(engine.attemptDropRedIntoGreenCubicle('E1-F2').ruleViolation).toBe('WRONG_STEP');
    expect(engine.getProgress().semaforoViolationsBlocked).toBe(0);

    const hA = engine.getState().mapHand;
    if (hA.kind !== 'SINGLE_SHEET') throw new Error('Expected SINGLE_SHEET');
    const sA = engine.getState().sheets[hA.sheetId];
    const keyA: YellowBoxKey = sA.isRare ? 'RARAS' : (String(sA.year) as YellowBoxKey);
    expect(engine.depositMapToYellowBox(keyA).ok).toBe(true);
    expect(engine.getState().activeRole).toBe('B');

    const collision = engine.pickFromRedSource('CAJA_PISO_1');
    expect(collision.ok).toBe(false);
    expect(collision.ruleViolation).toBe('SOURCE_IN_USE');
    expect(engine.getState().activeRole).toBe('B');

    expect(engine.pickFromRedSource('CAJA_PISO_2').ok).toBe(true);
    expect(engine.cancelMapHand().ok).toBe(true);
    expect(engine.getRedSourceOccupant('CAJA_PISO_2')).toBeNull();

    expect(engine.pickFromRedSource('RED_E1_F2').ok).toBe(true);
    expect(engine.peekNextRole()).toBe('B');
    const timSign = engine.getSignboard();
    expect(timSign.nextStepLabel).toContain('Felix');
    expect(timSign.nextStepLabel).toContain('mismo turno Timsort');

    expect(engine.completeCurrentPhase().ok).toBe(true);
    expect(engine.getState().phase).toBe('PASO_1B_REDUCE');

    const reduceStartSign = engine.getSignboard();
    expect(reduceStartSign.nextStepLabel).toContain('Felix');

    let guard = 0;
    while (
      engine.getState().phase === 'PASO_1B_REDUCE' &&
      (engine.getState().desks.MESA_A.microStep !== 'DONE' ||
        engine.getState().desks.MESA_B.microStep !== 'DONE') &&
      guard < 120
    ) {
      guard++;
      const prompt = engine.getCurrentReducePrompt();
      if (prompt?.microStep === 'MICRO_3_SELLAR' && prompt.duplicatePair.length > 0) {
        engine.resolveDuplicateAction('FLAG_POST_IT');
      }
      engine.fastForwardOneRound(false);
    }

    expect(engine.getState().desks.MESA_A.microStep).toBe('DONE');
    expect(engine.getState().desks.MESA_B.microStep).toBe('DONE');
    expect(engine.getState().activeRole).toBe('C');
    const soloCSign = engine.getSignboard();
    expect(soloCSign.cycleBadgeText).toContain('Solo José');
    expect(soloCSign.cycleBadgeText).not.toContain('A → B → C');
  });

  it('Estabilidad en todo el rango configurable [10..100] y multi-semilla: 100 % conservación y estantes blancos ordenados', () => {
    const counts = [10, 11, 15, 20, 25, 28, 33, 50, 55, 75, 100];
    for (const count of counts) {
      const engine = new ArchiveGameEngine(202611 + count, count);
      expect(engine.getConfiguredSheetCount()).toBe(count);
      expect(engine.completeCurrentPhase().ok).toBe(true); // Paso 0
      expect(engine.completeCurrentPhase().ok).toBe(true); // MAP
      expect(engine.completeCurrentPhase().ok).toBe(true); // REDUCE
      expect(engine.completeCurrentPhase().ok).toBe(true); // ! RARAS
      assertConservation(engine, count);
      assertFinalWhiteShelvesValid(engine);
      expect(engine.getProgress().duplicatesFlagged).toBe(engine.getProgress().duplicatesTotal);
      expect(engine.getProgress().duplicatesTotal).toBeGreaterThanOrEqual(1);
    }

    const seeds = [1, 42, 1337, 2020, 202611, 55555, 77777, 99991, 123456, 987654];
    for (const seed of seeds) {
      const engine = new ArchiveGameEngine(seed, 10);
      expect(engine.completeCurrentPhase().ok).toBe(true);
      expect(engine.completeCurrentPhase().ok).toBe(true);
      expect(engine.completeCurrentPhase().ok).toBe(true);
      expect(engine.completeCurrentPhase().ok).toBe(true);
      assertConservation(engine, 10);
      assertFinalWhiteShelvesValid(engine);
    }
  });

  it('getCurrentObjective guía paso a paso (doneShort=null al inicio, target3DId y hintButtonKey exactos en cada fase)', () => {
    const engine = new ArchiveGameEngine(202611);

    const obj0 = engine.getCurrentObjective();
    expect(obj0.doneShort).toBeNull();
    expect(obj0.target3DId).toBe('CAJA_PISO_1');
    expect(obj0.hintButtonKey).toBe('semaforo-ROJO');

    expect(engine.tagSemaforoZone('ROJO').ok).toBe(true);
    const obj1 = engine.getCurrentObjective();
    expect(obj1.doneShort).toContain('Orlando');
    expect(obj1.target3DId).toBe('2021');
    expect(obj1.hintButtonKey).toBe('semaforo-AMARILLO');

    expect(engine.tagSemaforoZone('AMARILLO').ok).toBe(true);
    const obj2 = engine.getCurrentObjective();
    expect(obj2.doneShort).toContain('Felix');
    expect(obj2.target3DId).toBe('E3-F2');
    expect(obj2.hintButtonKey).toBe('semaforo-VERDE');

    expect(engine.tagSemaforoZone('VERDE').ok).toBe(true);
    const objMapPick = engine.getCurrentObjective();
    expect(objMapPick.doneShort).toContain('José');
    expect(objMapPick.target3DId).toBeTruthy();
    expect(objMapPick.hintButtonKey).toMatch(/^red-/);

    expect(engine.pickFromRedSource('CAJA_PISO_1').ok).toBe(true);
    const objMapDrop = engine.getCurrentObjective();
    expect(objMapDrop.target3DId).toMatch(/^(202[0-6]|RARAS)$/);
    expect(objMapDrop.hintButtonKey).toBe(`yellow-${objMapDrop.target3DId}`);

    expect(engine.completeCurrentPhase().ok).toBe(true);
    const objRedM1 = engine.getCurrentObjective();
    expect(objRedM1.target3DId).toBe('MESA_A_T1');
    expect(objRedM1.hintButtonKey).toBe('turno-1');

    expect(engine.completeCurrentPhase().ok).toBe(true);
    const objRaras = engine.getCurrentObjective();
    expect(objRaras.target3DId).toBe(RARAS_REVIEW_CUBICLE);
    expect(objRaras.hintButtonKey).toBe('seal-raras');

    expect(engine.sealRarasForReview().ok).toBe(true);
    const objDone = engine.getCurrentObjective();
    expect(objDone.target3DId).toBeNull();
    expect(objDone.hintButtonKey).toBeNull();
    expect(objDone.doneShort).toContain('José');
  });
});
