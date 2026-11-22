import { describe, expect, it } from 'vitest';
import { DESK_BY_ROLE, RARAS_REVIEW_CUBICLE, VALID_YEARS } from './constants';
import { generateScenario } from './dataset';
import { ArchiveGameEngine } from './engine';
import type { YellowBoxKey } from './types';

function assertConservation(engine: ArchiveGameEngine): void {
  const p = engine.getProgress();
  expect(p.total).toBe(100);
  expect(
    p.red + p.yellowCentral + p.yellowDesks + p.greenSealed + p.rarasPending + p.rarasSealed
  ).toBe(100);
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

describe('Dataset de 100 hojas (privacidad y fidelidad al cuarto real)', () => {
  it('genera exactamente 100 hojas con años 2020-2026 (2026 hasta Nov), 5 !RARAS, 3 duplicados y 3 bloques Timsort', () => {
    const scenario = generateScenario(202611);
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

    // 3 grupos de sospecha de duplicado (2 folios por grupo en mismo año/mes/turno)
    const dupGroups = new Map<string, typeof sheets>();
    for (const s of valid) {
      if (s.duplicateGroupId) {
        const arr = dupGroups.get(s.duplicateGroupId) ?? [];
        arr.push(s);
        dupGroups.set(s.duplicateGroupId, arr);
      }
    }
    expect(dupGroups.size).toBe(3);
    for (const [, pair] of dupGroups) {
      expect(pair).toHaveLength(2);
      expect(pair[0].year).toBe(pair[1].year);
      expect(pair[0].month).toBe(pair[1].month);
      expect(pair[0].turno).toBe(pair[1].turno);
      expect(pair[0].expCode).toBe(pair[1].expCode);
    }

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

describe('ArchiveGameEngine — Flujo completo paralelo A -> B -> C', () => {
  it('Paso 0: ejecuta Semáforo de Zonas (directo, sin wincha) rotando A -> B -> C y bloqueando fuera de orden', () => {
    const engine = new ArchiveGameEngine(202611);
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
    expect(engine.getSignboard().cycleRepeats).toBe(false); // Última acción de Paso 0

    // C -> VERDE -> Avanza a PASO 1A (Fase MAP) con Orlando (A)
    expect(engine.tagSemaforoZone('VERDE').ok).toBe(true);
    expect(engine.getState().phase).toBe('PASO_1A_MAP');
    expect(engine.getState().activeRole).toBe('A');
    expect(engine.getState().cubicles['E3-F1'].zone).toBe('GREEN');
    assertConservation(engine);
  });

  it('Paso 1A (MAP): aplica regla estricta Rojo -> Verde, rechaza caja errónea, ejecuta Atajo Timsort y rota A -> B -> C', () => {
    const engine = new ArchiveGameEngine(202611);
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
    assertConservation(engine);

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
    assertConservation(engine);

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
    // Sigue siendo turno de B hasta depositar el bloque entero
    expect(engine.getState().activeRole).toBe('B');

    // Depositar el bloque entero de 10 hojas en 1 paso
    expect(engine.depositMapToYellowBox('2021').ok).toBe(true);
    expect(engine.getState().activeRole).toBe('C');
    expect(engine.getProgress().timsortBlocksUsed).toBe(1);
    expect(engine.getState().redSources['RED_E1_F2'].sheetIds).toHaveLength(0);
    expect(engine.getState().cubicles['E1-F2'].zone).toBe('GREEN');
    assertConservation(engine);
  });

  it('Paso 1B (REDUCE) + Duplicados + Cartulinas + Cierre !RARAS: recorrido completo 100/100 manual y estricto', () => {
    const engine = new ArchiveGameEngine(202611);
    // Completar Paso 0 y Paso 1A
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
      assertConservation(engine);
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
          if (!testedDuplicateRefusal) {
            // Prohibido destruir o fusionar duplicados
            expect(engine.resolveDuplicateAction('DISCARD_ONE').ruleViolation).toBe('DUPLICATE_PROTOCOL');
            expect(engine.resolveDuplicateAction('MERGE').ruleViolation).toBe('DUPLICATE_PROTOCOL');
            // Prohibido saltar a cartulina o sellar sin post-it
            expect(engine.addTurnoCardstock().ok).toBe(false);
            expect(engine.sealBundleInGreenCubicle(prompt.targetCubicleCode!).ok).toBe(false);
            testedDuplicateRefusal = true;
          }
          expect(engine.resolveDuplicateAction('FLAG_POST_IT').ok).toBe(true);
        }

        if (!testedCardstockOrder) {
          // Prohibido sellar sin añadir cartulina primero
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

    // Prohibido guardar ! RARAS en cubículo de años válidos
    expect(engine.sealRarasForReview('E1-F1').ruleViolation).toBe('WRONG_CUBICLE');

    // Guardar ! RARAS en E8-F1 -> COMPLETADO
    expect(engine.sealRarasForReview(RARAS_REVIEW_CUBICLE).ok).toBe(true);
    expect(engine.getState().phase).toBe('COMPLETADO');
    assertConservation(engine);
    assertSignboardValid(engine);

    const finalProgress = engine.getProgress();
    expect(finalProgress.greenSealed).toBe(95);
    expect(finalProgress.rarasSealed).toBe(5);
    expect(finalProgress.red).toBe(0);
    expect(finalProgress.yellowCentral).toBe(0);
    expect(finalProgress.yellowDesks).toBe(0);
    expect(finalProgress.duplicatesFlagged).toBe(3);

    // Verificar que los 28 cubículos (7 años x 4 turnos) quedaron sellados y ordenados por Mes
    for (let yi = 0; yi < VALID_YEARS.length; yi++) {
      const estante = yi + 1;
      for (let fila = 1; fila <= 4; fila++) {
        const cub = engine.getState().cubicles[`E${estante}-F${fila}`];
        expect(cub.zone).toBe('GREEN');
        expect(cub.sealedSheetIds.length).toBeGreaterThanOrEqual(3);
        const months = cub.sealedSheetIds.map((id) => engine.getState().sheets[id].month!);
        const sorted = [...months].sort((a, b) => a - b);
        expect(months).toEqual(sorted);
        for (const id of cub.sealedSheetIds) {
          expect(engine.getState().sheets[id].hasCardstockDivider).toBe(true);
        }
      }
    }
  });

  it('Paso Rápido se detiene ante duplicado pendiente cuando stopOnDuplicate=true y permite completar con distintas semillas', () => {
    const engine = new ArchiveGameEngine(99991);
    engine.completeCurrentPhase(); // Paso 0
    engine.completeCurrentPhase(); // MAP
    expect(engine.getState().phase).toBe('PASO_1B_REDUCE');

    // Avanzar rondas rápidas hasta topar con un duplicado pendiente
    let pausedOnDuplicate = false;
    for (let i = 0; i < 60; i++) {
      const res = engine.fastForwardOneRound(true);
      if (res.tone === 'duplicate') {
        pausedOnDuplicate = true;
        // Verificar que realmente hay un duplicado pendiente en la mesa activa
        const desk = engine.getState().desks[DESK_BY_ROLE[engine.getState().activeRole]];
        expect(desk.pendingDuplicateGroupId).not.toBeNull();
        // Resolver manualmente el Post-it Rojo y seguir
        expect(engine.resolveDuplicateAction('FLAG_POST_IT').ok).toBe(true);
      }
      if (engine.getState().phase === 'PASO_FINAL_RARAS') break;
    }

    expect(pausedOnDuplicate).toBe(true);
    expect(engine.getState().phase).toBe('PASO_FINAL_RARAS');
    expect(engine.sealRarasForReview().ok).toBe(true);
    expect(engine.getState().phase).toBe('COMPLETADO');
    assertConservation(engine);
  });

  it('Reglas de paralelismo MAP, guardas Rojo->Verde, contadores !RARAS y carteles exactos en Timsort y cierre 2026', () => {
    const engine = new ArchiveGameEngine(202611);

    // 1. Contadores iniciales nunca muestran 0/0 en !RARAS ni 0/0 en validTotal
    const initProg = engine.getProgress();
    expect(initProg.validTotal).toBe(95);
    expect(initProg.rarasTotal).toBe(5);

    // 2. attemptDropRedIntoGreenCubicle no debe corromper contadores fuera de MAP o con mano vacía
    expect(engine.attemptDropRedIntoGreenCubicle('E3-F1').ok).toBe(false);
    expect(engine.getProgress().semaforoViolationsBlocked).toBe(0);
    expect(engine.getProgress().mistakesCount).toBe(0);

    engine.tagSemaforoZone('ROJO');
    engine.tagSemaforoZone('AMARILLO');
    engine.tagSemaforoZone('VERDE');

    // Mano vacía en MAP tampoco cuenta como violación Rojo->Verde
    expect(engine.attemptDropRedIntoGreenCubicle('E3-F1').ruleViolation).toBe('WRONG_STEP');
    expect(engine.getProgress().semaforoViolationsBlocked).toBe(0);

    // 3. Paralelismo: Rol A toma Caja #1, deposita -> Rol B intenta la misma Caja #1 habiendo 8 fuentes libres -> bloqueado
    expect(engine.pickFromRedSource('CAJA_PISO_1').ok).toBe(true);
    // Probar intento sobre cubículo ROJO (no Verde) tampoco cuenta como RED_TO_GREEN
    expect(engine.attemptDropRedIntoGreenCubicle('E1-F2').ruleViolation).toBe('WRONG_STEP');
    expect(engine.getProgress().semaforoViolationsBlocked).toBe(0);

    const hA = engine.getState().mapHand;
    if (hA.kind !== 'SINGLE_SHEET') throw new Error('Expected SINGLE_SHEET');
    const sA = engine.getState().sheets[hA.sheetId];
    const keyA: YellowBoxKey = sA.isRare ? 'RARAS' : (String(sA.year) as YellowBoxKey);
    expect(engine.depositMapToYellowBox(keyA).ok).toBe(true);
    expect(engine.getState().activeRole).toBe('B');

    // Rol B choca con fuente activa de A -> SOURCE_IN_USE
    const collision = engine.pickFromRedSource('CAJA_PISO_1');
    expect(collision.ok).toBe(false);
    expect(collision.ruleViolation).toBe('SOURCE_IN_USE');
    expect(engine.getState().activeRole).toBe('B');

    // Cancelar mano libera la fuente reclamada sin bloquear al compañero siguiente
    expect(engine.pickFromRedSource('CAJA_PISO_2').ok).toBe(true);
    expect(engine.cancelMapHand().ok).toBe(true);
    expect(engine.getRedSourceOccupant('CAJA_PISO_2')).toBeNull();

    // 4. Signboard durante Timsort colado 1/2 debe mantener el foco en el mismo rol (B), NO anunciar a C todavía
    expect(engine.pickFromRedSource('RED_E1_F2').ok).toBe(true);
    expect(engine.peekNextRole()).toBe('B');
    const timSign = engine.getSignboard();
    expect(timSign.nextStepLabel).toContain('Felix');
    expect(timSign.nextStepLabel).toContain('mismo turno Timsort');

    // 5. Avanzar a Fase REDUCE y comprobar que cuando solo queda José (2026) el cartel de ciclo NO dice "A → B → C"
    expect(engine.completeCurrentPhase().ok).toBe(true);
    expect(engine.getState().phase).toBe('PASO_1B_REDUCE');

    // Primer turno REDUCE (Orlando 2020 T1): nextStepLabel debe nombrar al siguiente compañero (Felix)
    const reduceStartSign = engine.getSignboard();
    expect(reduceStartSign.nextStepLabel).toContain('Felix');

    // Avanzar hasta que A y B estén DONE y solo quede José (C) en 2026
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

  it('Estabilidad multi-semilla: 10 semillas distintas completan 100/100 sin bloqueos ni pérdida de hojas', () => {
    const seeds = [1, 42, 1337, 2020, 202611, 55555, 77777, 99991, 123456, 987654];
    for (const seed of seeds) {
      const engine = new ArchiveGameEngine(seed);
      expect(engine.completeCurrentPhase().ok).toBe(true); // Paso 0
      expect(engine.completeCurrentPhase().ok).toBe(true); // MAP
      expect(engine.completeCurrentPhase().ok).toBe(true); // REDUCE
      expect(engine.completeCurrentPhase().ok).toBe(true); // ! RARAS
      expect(engine.getState().phase).toBe('COMPLETADO');
      const p = engine.getProgress();
      expect(p.greenSealed).toBe(95);
      expect(p.rarasSealed).toBe(5);
      expect(p.timsortBlocksUsed).toBe(3);
      expect(p.duplicatesFlagged).toBe(3);
      assertConservation(engine);
    }
  });

  it('getCurrentObjective guía paso a paso (doneShort=null al inicio, target3DId y hintButtonKey exactos en cada fase)', () => {
    const engine = new ArchiveGameEngine(202611);

    // Al iniciar: doneShort debe ser null (aún no se hizo nada)
    const obj0 = engine.getCurrentObjective();
    expect(obj0.doneShort).toBeNull();
    expect(obj0.target3DId).toBe('CAJA_PISO_1');
    expect(obj0.hintButtonKey).toBe('semaforo-ROJO');

    // Tras marcar ROJO: doneShort muestra lo que hizo Orlando y apunta a AMARILLO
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

    // Pasar a MAP
    expect(engine.tagSemaforoZone('VERDE').ok).toBe(true);
    const objMapPick = engine.getCurrentObjective();
    expect(objMapPick.doneShort).toContain('José');
    expect(objMapPick.target3DId).toBeTruthy();
    expect(objMapPick.hintButtonKey).toMatch(/^red-/);

    // Tomar hoja -> objetivo apunta a caja Amarilla exacta
    expect(engine.pickFromRedSource('CAJA_PISO_1').ok).toBe(true);
    const objMapDrop = engine.getCurrentObjective();
    expect(objMapDrop.target3DId).toMatch(/^(202[0-6]|RARAS)$/);
    expect(objMapDrop.hintButtonKey).toBe(`yellow-${objMapDrop.target3DId}`);

    // Completar MAP -> REDUCE Micro 1 (Turno) -> apunta al tapete T1 de Mesa A
    expect(engine.completeCurrentPhase().ok).toBe(true);
    const objRedM1 = engine.getCurrentObjective();
    expect(objRedM1.target3DId).toBe('MESA_A_T1');
    expect(objRedM1.hintButtonKey).toBe('turno-1');

    // Completar REDUCE -> Cierre ! RARAS -> apunta a E8-F1
    expect(engine.completeCurrentPhase().ok).toBe(true);
    const objRaras = engine.getCurrentObjective();
    expect(objRaras.target3DId).toBe(RARAS_REVIEW_CUBICLE);
    expect(objRaras.hintButtonKey).toBe('seal-raras');

    // Completar -> target3DId null y doneShort lleno
    expect(engine.sealRarasForReview().ok).toBe(true);
    const objDone = engine.getCurrentObjective();
    expect(objDone.target3DId).toBeNull();
    expect(objDone.hintButtonKey).toBeNull();
    expect(objDone.doneShort).toContain('José');
  });
});
