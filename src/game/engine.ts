import {
  DESK_BY_ROLE,
  getDeskIdForYear,
  getNextRoleInCycle,
  getTargetCubicleCode,
  MONTHS,
  RARAS_REVIEW_CUBICLE,
  ROLE_ORDER,
  ROLES,
  TURNO_ORDER,
  TURNOS,
  VALID_YEARS,
  YELLOW_BOX_KEYS
} from './constants';
import { generateScenario } from './dataset';
import type {
  ActionResult,
  ActivityEntry,
  DeskId,
  DeskState,
  GameAnimationEvent,
  GameState,
  ObjectiveGuide,
  ProgressStats,
  RoleId,
  SemaforoTarget,
  SheetRecord,
  SignboardState,
  TurnoId,
  ValidYear,
  YellowBoxKey
} from './types';

export interface ReducePromptInfo {
  deskId: DeskId;
  role: RoleId;
  year: ValidYear;
  microStep: DeskState['microStep'];
  /** En MICRO_1_TURNO: turno del lote en mano */
  turnoInHand?: TurnoId;
  /** En MICRO_2_MES o MICRO_3_SELLAR: turno activo */
  activeTurno?: TurnoId;
  sheets: SheetRecord[];
  /** En MICRO_3_SELLAR: par de hojas sospechosas de duplicado aún sin post-it */
  duplicatePair: SheetRecord[];
  /** En MICRO_3_SELLAR: cubículo Verde destino (E#-F#) */
  targetCubicleCode?: string;
  cardstockAdded: boolean;
}

export class ArchiveGameEngine {
  private state: GameState;

  constructor(seed = 202611) {
    this.state = this.createInitialState(seed);
  }

  private createInitialState(seed: number): GameState {
    const scenario = generateScenario(seed);
    const yellowBoxes = Object.fromEntries(
      YELLOW_BOX_KEYS.map((key) => [key, [] as string[]])
    ) as Record<YellowBoxKey, string[]>;

    const state: GameState = {
      seed,
      phase: 'PASO_0_SEMAFORO',
      activeRole: 'A',
      turnNumber: 1,
      manualActionsCount: 0,
      semaforoTagged: {
        ROJO: false,
        AMARILLO: false,
        VERDE: false
      },
      sheets: scenario.sheets,
      sheetOrder: scenario.sheetOrder,
      redSources: scenario.redSources,
      redSourceOrder: scenario.redSourceOrder,
      yellowBoxes,
      cubicles: scenario.cubicles,
      cubicleOrder: scenario.cubicleOrder,
      desks: scenario.desks,
      mapHand: { kind: 'NONE' },
      lastRoleSource: {},
      lastActionSummary: null,
      rarasReviewIds: [],
      log: [],
      stats: {
        turnsByRole: { A: 0, B: 0, C: 0 },
        mistakesCount: 0,
        semaforoViolationsBlocked: 0,
        timsortBlocksUsed: 0
      },
      nextEventId: 1,
      nextLogId: 1
    };

    this.pushLog(
      state,
      'A',
      `Inicio de jornada: ${scenario.sheetOrder.length} hojas sin auditar repartidas en cajas del suelo y estantes blancos. Arrancamos con el Paso 0 (Semáforo de Zonas).`,
      'info'
    );

    return state;
  }

  public reset(seed = this.state.seed): void {
    this.state = this.createInitialState(seed);
  }

  public getState(): Readonly<GameState> {
    return this.state;
  }

  private pushLog(
    state: GameState,
    role: RoleId,
    message: string,
    tone: ActivityEntry['tone']
  ): void {
    state.log.unshift({
      id: state.nextLogId++,
      turnNumber: state.turnNumber,
      role,
      phase: state.phase,
      message,
      tone
    });
    if (state.log.length > 60) {
      state.log.length = 60;
    }
  }

  private createEvent(
    kind: GameAnimationEvent['kind'],
    role: RoleId,
    fromId: string,
    toId: string,
    count: number,
    colorHex: string,
    label?: string
  ): GameAnimationEvent {
    return {
      id: this.state.nextEventId++,
      kind,
      role,
      fromId,
      toId,
      count,
      colorHex,
      label
    };
  }

  public getRemainingRedCount(): number {
    let total = 0;
    for (const id of this.state.redSourceOrder) {
      total += this.state.redSources[id].sheetIds.length;
    }
    return total;
  }

  public getNonEmptyRedSources(): string[] {
    return this.state.redSourceOrder.filter(
      (id) => this.state.redSources[id].sheetIds.length > 0
    );
  }

  /** Devuelve el rol de otro compañero que actualmente está vaciando esa fuente Roja (si aún tiene hojas) */
  public getRedSourceOccupant(sourceId: string, excludeRole?: RoleId): RoleId | null {
    const src = this.state.redSources[sourceId];
    if (!src || src.sheetIds.length === 0) return null;
    for (const r of ROLE_ORDER) {
      if (r === excludeRole) continue;
      if (this.state.lastRoleSource[r] === sourceId) return r;
    }
    return null;
  }

  private clearEmptyRoleSources(): void {
    for (const r of ROLE_ORDER) {
      const sid = this.state.lastRoleSource[r];
      if (sid && this.state.redSources[sid]?.sheetIds.length === 0) {
        delete this.state.lastRoleSource[r];
      }
    }
  }

  /**
   * Sugiere una fuente Roja distinta por rol (A, B, C) para simular trabajo en paralelo
   * sin que dos personas se estorben en la misma caja o cubículo.
   */
  public getRecommendedRedSourceId(role: RoleId): string | null {
    this.clearEmptyRoleSources();
    const nonEmpty = this.getNonEmptyRedSources();
    if (nonEmpty.length === 0) return null;

    // Si el rol ya estaba vaciando una fuente que aún tiene hojas, continuar con esa
    const prev = this.state.lastRoleSource[role];
    if (prev && this.state.redSources[prev].sheetIds.length > 0) {
      return prev;
    }

    // Evitar fuentes usadas activamente por los otros 2 compañeros si hay alternativas
    const othersUsed = new Set(
      ROLE_ORDER.filter((r) => r !== role)
        .map((r) => this.state.lastRoleSource[r])
        .filter((s): s is string => Boolean(s))
    );

    const distinct = nonEmpty.filter((id) => !othersUsed.has(id));
    if (distinct.length > 0) {
      const idx = ROLE_ORDER.indexOf(role) % distinct.length;
      return distinct[idx];
    }

    return nonEmpty[0];
  }

  public getActiveDesk(): DeskState {
    return this.state.desks[DESK_BY_ROLE[this.state.activeRole]];
  }

  public getActiveYearOnDesk(deskId: DeskId): ValidYear | null {
    const desk = this.state.desks[deskId];
    if (desk.microStep === 'DONE') return null;
    return desk.years[desk.activeYearIndex] ?? null;
  }

  public getDeskSheets(
    deskId: DeskId,
    year: ValidYear,
    kind?: 'DESK_QUEUE' | 'DESK_TURNO' | 'DESK_MONTH',
    turno?: TurnoId
  ): SheetRecord[] {
    const result: SheetRecord[] = [];
    for (const id of this.state.sheetOrder) {
      const s = this.state.sheets[id];
      const loc = s.location;
      if (
        (loc.kind === 'DESK_QUEUE' || loc.kind === 'DESK_TURNO' || loc.kind === 'DESK_MONTH') &&
        loc.deskId === deskId &&
        loc.year === year
      ) {
        if (kind && loc.kind !== kind) continue;
        if (turno !== undefined) {
          if (loc.kind === 'DESK_QUEUE') {
            if (s.turno !== turno) continue;
          } else if (loc.turno !== turno) {
            continue;
          }
        }
        result.push(s);
      }
    }
    return result;
  }

  private findNextPendingTurnoForMicro1(deskId: DeskId, year: ValidYear): TurnoId | null {
    const desk = this.state.desks[deskId];
    for (const t of TURNO_ORDER) {
      if (desk.sortedTurnosInMicro1.includes(t)) continue;
      const list = this.getDeskSheets(deskId, year, 'DESK_QUEUE', t);
      if (list.length > 0) return t;
    }
    return null;
  }

  private findNextPendingTurnoForMicro2(deskId: DeskId, year: ValidYear): TurnoId | null {
    const desk = this.state.desks[deskId];
    for (const t of TURNO_ORDER) {
      if (desk.sortedTurnosInMicro2.includes(t)) continue;
      const list = this.getDeskSheets(deskId, year, 'DESK_TURNO', t);
      if (list.length > 0) return t;
    }
    return null;
  }

  private findNextPendingTurnoForMicro3(deskId: DeskId, year: ValidYear): TurnoId | null {
    const desk = this.state.desks[deskId];
    for (const t of TURNO_ORDER) {
      if (desk.sealedTurnos.includes(t)) continue;
      const list = this.getDeskSheets(deskId, year, 'DESK_MONTH', t);
      if (list.length > 0) return t;
    }
    return null;
  }

  private findUnflaggedDuplicateGroup(sheets: SheetRecord[]): string | null {
    for (const s of sheets) {
      if (s.duplicateGroupId && !s.duplicateFlagged) {
        return s.duplicateGroupId;
      }
    }
    return null;
  }

  public getCurrentReducePrompt(deskId?: DeskId): ReducePromptInfo | null {
    if (this.state.phase !== 'PASO_1B_REDUCE') return null;
    const id = deskId ?? DESK_BY_ROLE[this.state.activeRole];
    const desk = this.state.desks[id];
    const year = this.getActiveYearOnDesk(id);
    if (!year || desk.microStep === 'DONE') return null;

    if (desk.microStep === 'MICRO_1_TURNO') {
      const nextTurno = this.findNextPendingTurnoForMicro1(id, year);
      if (!nextTurno) return null;
      const sheets = this.getDeskSheets(id, year, 'DESK_QUEUE', nextTurno);
      return {
        deskId: id,
        role: desk.ownerRole,
        year,
        microStep: 'MICRO_1_TURNO',
        turnoInHand: nextTurno,
        sheets,
        duplicatePair: [],
        cardstockAdded: false
      };
    }

    if (desk.microStep === 'MICRO_2_MES') {
      const turno = desk.activeTurnoForMes ?? this.findNextPendingTurnoForMicro2(id, year);
      if (!turno) return null;
      const sheets = this.getDeskSheets(id, year, 'DESK_TURNO', turno);
      return {
        deskId: id,
        role: desk.ownerRole,
        year,
        microStep: 'MICRO_2_MES',
        activeTurno: turno,
        sheets,
        duplicatePair: [],
        cardstockAdded: false
      };
    }

    if (desk.microStep === 'MICRO_3_SELLAR') {
      const turno = desk.activeTurnoForSeal ?? this.findNextPendingTurnoForMicro3(id, year);
      if (!turno) return null;
      const sheets = this.getDeskSheets(id, year, 'DESK_MONTH', turno).sort((a, b) => {
        const ma = a.month ?? 99;
        const mb = b.month ?? 99;
        return ma !== mb ? ma - mb : a.folioNumber - b.folioNumber;
      });
      const dupGroup = desk.pendingDuplicateGroupId;
      const duplicatePair = dupGroup
        ? sheets.filter((s) => s.duplicateGroupId === dupGroup)
        : [];
      return {
        deskId: id,
        role: desk.ownerRole,
        year,
        microStep: 'MICRO_3_SELLAR',
        activeTurno: turno,
        sheets,
        duplicatePair,
        targetCubicleCode: getTargetCubicleCode(year, turno),
        cardstockAdded: desk.pendingCardstockAdded
      };
    }

    return null;
  }

  /**
   * Calcula las estadísticas exactas y verifica implícitamente la conservación de las 100 hojas.
   */
  public getProgress(): ProgressStats {
    let validTotal = 0;
    let rarasTotal = 0;
    let red = 0;
    let yellowCentral = 0;
    let yellowDesks = 0;
    let greenSealed = 0;
    let rarasPending = 0;
    let rarasSealed = 0;

    const dupGroups = new Set<string>();
    const dupFlaggedGroups = new Set<string>();

    for (const id of this.state.sheetOrder) {
      const s = this.state.sheets[id];
      if (s.isRare) rarasTotal++;
      else validTotal++;
      if (s.duplicateGroupId) {
        dupGroups.add(s.duplicateGroupId);
        if (s.duplicateFlagged) dupFlaggedGroups.add(s.duplicateGroupId);
      }
      switch (s.location.kind) {
        case 'RED_SOURCE':
          red++;
          break;
        case 'YELLOW_BOX':
          if (s.location.boxKey === 'RARAS') rarasPending++;
          else yellowCentral++;
          break;
        case 'DESK_QUEUE':
        case 'DESK_TURNO':
        case 'DESK_MONTH':
          yellowDesks++;
          break;
        case 'GREEN_CUBICLE':
          greenSealed++;
          break;
        case 'RARAS_REVIEW':
          rarasSealed++;
          break;
      }
    }

    const timsortBlocksTotal = this.state.redSourceOrder.filter(
      (id) => this.state.redSources[id].timsortMajorityYear !== undefined
    ).length;

    return {
      total: this.state.sheetOrder.length,
      validTotal,
      rarasTotal,
      red,
      yellowCentral,
      yellowDesks,
      greenSealed,
      rarasPending,
      rarasSealed,
      duplicatesTotal: dupGroups.size,
      duplicatesFlagged: dupFlaggedGroups.size,
      timsortBlocksUsed: this.state.stats.timsortBlocksUsed,
      timsortBlocksTotal,
      turnCount: this.state.turnNumber,
      turnsByRole: { ...this.state.stats.turnsByRole },
      mistakesCount: this.state.stats.mistakesCount,
      semaforoViolationsBlocked: this.state.stats.semaforoViolationsBlocked
    };
  }

  /**
   * Determina el siguiente rol activo teniendo en cuenta sub-pasos Timsort y si en Fase REDUCE algún compañero ya terminó.
   */
  public peekNextRole(): RoleId | null {
    if (this.state.phase === 'COMPLETADO') return null;
    if (this.state.phase === 'PASO_FINAL_RARAS') return null;

    if (this.state.phase === 'PASO_0_SEMAFORO') {
      if (!this.state.semaforoTagged.ROJO) return 'B';
      if (!this.state.semaforoTagged.AMARILLO) return 'C';
      return 'A'; // Al terminar Paso 0, arranca MAP con Orlando (A)
    }

    if (this.state.phase === 'PASO_1A_MAP') {
      const rem = this.getRemainingRedCount();
      if (this.state.mapHand.kind === 'SINGLE_SHEET' && rem <= 1) {
        return 'A'; // Al vaciar última hoja, arranca REDUCE con Orlando (A)
      }
      if (this.state.mapHand.kind === 'TIMSORT_BLOCK') {
        if (this.state.mapHand.extractedIntruderIds.length < this.state.mapHand.intruderIds.length) {
          return this.state.activeRole; // Aún faltan colados en este mismo turno Timsort
        }
        if (rem <= this.state.mapHand.bulkSheetIds.length) {
          return 'A'; // Al depositar este bloque entero, arranca REDUCE con Orlando (A)
        }
      }
      if (this.state.mapHand.kind === 'NONE' && rem <= 1) {
        return this.state.activeRole; // Primero toma la última hoja, luego deposita
      }
      return getNextRoleInCycle(this.state.activeRole);
    }

    if (this.state.phase === 'PASO_1B_REDUCE') {
      const prompt = this.getCurrentReducePrompt();
      const remainingToSeal = this.getProgress().yellowDesks;
      if (prompt && prompt.microStep === 'MICRO_3_SELLAR' && prompt.sheets.length >= remainingToSeal) {
        // Último bloque de toda la fase REDUCE: primero termina sub-pasos si faltan, luego José cierra ! RARAS
        if (prompt.duplicatePair.length > 0 || !prompt.cardstockAdded) {
          return this.state.activeRole;
        }
        return 'C';
      }
      let candidate = getNextRoleInCycle(this.state.activeRole);
      for (let i = 0; i < 3; i++) {
        if (this.state.desks[DESK_BY_ROLE[candidate]].microStep !== 'DONE') {
          return candidate;
        }
        candidate = getNextRoleInCycle(candidate);
      }
      return 'C';
    }

    return null;
  }

  /**
   * Genera el estado completo de los CARTELES visibles (HUD + 3D):
   * - Qué paso hacer ahora
   * - Cuál es el paso actual
   * - Cuál es el paso siguiente
   * - Si el ciclo se repite o ya avanza a la siguiente fase
   */
  public getSignboard(): SignboardState {
    const role = this.state.activeRole;
    const roleInfo = ROLES[role];
    const nextRole = this.peekNextRole();

    if (this.state.phase === 'PASO_0_SEMAFORO') {
      const { ROJO, AMARILLO } = this.state.semaforoTagged;
      if (!ROJO) {
        return {
          phaseCode: 'PASO 0',
          phaseTitle: 'Semáforo de Zonas (Sin wincha)',
          currentStepLabel: 'Paso 0.1 · Etiquetar ZONA ROJA (Sin auditar)',
          whatToDoNow: `Turno de ${roleInfo.name} (Rol A): Haz clic en las cajas del suelo o estantes con papel para pegar la cinta ROJA (Sin auditar).`,
          nextStepLabel: 'Paso 0.2 · Felix (Rol B) etiqueta la ZONA AMARILLA (8 cajas centrales + 3 mesas)',
          cycleRepeats: true,
          cycleBadgeText: '🔄 SE REPITE EN PASO 0 (A → B → C)',
          cycleDetail: 'Faltan 3 de 3 zonas del semáforo por etiquetar antes de mover hojas.',
          activeRole: role,
          nextRole,
          microStepIndex: null,
          microStepTitle: null
        };
      }
      if (!AMARILLO) {
        return {
          phaseCode: 'PASO 0',
          phaseTitle: 'Semáforo de Zonas (Sin wincha)',
          currentStepLabel: 'Paso 0.2 · Etiquetar ZONA AMARILLA (En tránsito)',
          whatToDoNow: `Turno de ${roleInfo.name} (Rol B): Haz clic en las 8 cajas centrales (2020–2026 + ! RARAS) para marcar la ZONA AMARILLA.`,
          nextStepLabel: 'Paso 0.3 · José (Rol C) marca los cubículos vacíos como ZONA VERDE limpia inicial',
          cycleRepeats: true,
          cycleBadgeText: '🔄 SE REPITE EN PASO 0 (A → B → C)',
          cycleDetail: 'Faltan 2 zonas por etiquetar (Amarillo y Verde).',
          activeRole: role,
          nextRole,
          microStepIndex: null,
          microStepTitle: null
        };
      }
      return {
        phaseCode: 'PASO 0',
        phaseTitle: 'Semáforo de Zonas (Sin wincha)',
        currentStepLabel: 'Paso 0.3 · Sellar ZONA VERDE inicial y activar regla estricta',
        whatToDoNow: `Turno de ${roleInfo.name} (Rol C · Líder): Haz clic en los cubículos blancos vacíos para declararlos ZONA VERDE (prohibido meter papel Rojo directo).`,
        nextStepLabel: 'PASO 1A · Fase MAP (Clasificación gruesa por Año en 8 cajas Amarillas)',
        cycleRepeats: false,
        cycleBadgeText: '⏭️ ÚLTIMA ACCIÓN DE PASO 0 — AVANZA A FASE MAP',
        cycleDetail: 'Al etiquetar Verde termina el Paso 0 y comienza el ciclo paralelo A → B → C de Fase MAP.',
        activeRole: role,
        nextRole,
        microStepIndex: null,
        microStepTitle: null
      };
    }

    if (this.state.phase === 'PASO_1A_MAP') {
      const redRemaining = this.getRemainingRedCount();
      const sourcesLeft = this.getNonEmptyRedSources().length;
      const hand = this.state.mapHand;
      const afterTurnRole = getNextRoleInCycle(role);

      let whatToDoNow = '';
      let nextStepLabel = '';
      let isLastAction = false;
      let cycleBadgeText = '🔄 EL CICLO SE REPITE (A → B → C → A...)';
      let cycleDetail = `Se repite el turno A → B → C hasta vaciar las ${redRemaining} hojas Rojas restantes.`;

      if (hand.kind === 'NONE') {
        const recId = this.getRecommendedRedSourceId(role);
        const recSource = recId ? this.state.redSources[recId] : null;
        const timsortHint =
          recSource?.timsortMajorityYear && !recSource.timsortUsed
            ? ' (¡Contiene bloque semi-ordenado para ATAJO TIMSORT!)'
            : '';
        whatToDoNow = `Turno de ${roleInfo.name} (Rol ${role}): Elige una fuente ROJA libre (sugerida: ${recSource?.label ?? 'cualquiera'})${timsortHint} para extraer y mirar SOLO EL AÑO.`;
        if (redRemaining <= 1) {
          nextStepLabel = 'Depositar esta última hoja en su caja AMARILLA para avanzar a PASO 1B · Fase REDUCE';
          cycleBadgeText = '🔄 ÚLTIMA HOJA ROJA — TOMA Y DEPOSITA PARA AVANZAR';
          cycleDetail = 'Al tomar y depositar esta última hoja Roja se reparten los 7 años a las 3 mesas.';
        } else {
          nextStepLabel = `Depositar por Año → Luego turno de ${ROLES[afterTurnRole].name} (Rol ${afterTurnRole}) en otra fuente ROJA`;
        }
      } else if (hand.kind === 'SINGLE_SHEET') {
        const sheet = this.state.sheets[hand.sheetId];
        const targetLabel = sheet.isRare ? '! RARAS' : String(sheet.year);
        whatToDoNow = `Turno de ${roleInfo.name} (Rol ${role}): Tienes Folio #${String(sheet.folioNumber).padStart(3, '0')} (${sheet.yearDisplay}). Lee SOLO EL AÑO y deposítalo en la caja AMARILLA "${targetLabel}". Prohibido llevar a Verde.`;
        isLastAction = redRemaining <= 1;
        nextStepLabel = isLastAction
          ? 'PASO 1B · Fase REDUCE (Repartir cajas a 3 mesas independientes: 2020–21 / 2022–23 / 2024–26)'
          : `Siguiente turno: ${ROLES[afterTurnRole].name} (Rol ${afterTurnRole}) continúa vaciando otra fuente ROJA`;
        if (isLastAction) {
          cycleBadgeText = '⏭️ ÚLTIMA ACCIÓN DE MAP — AVANZA A FASE REDUCE';
          cycleDetail = 'Al vaciar esta última hoja Roja se distribuyen los 7 años a las 3 mesas de trabajo.';
        }
      } else {
        const nextIdx = hand.extractedIntruderIds.length;
        const remIntrudersAfter = hand.intruderIds.length - (nextIdx + 1);
        const isFinalRedBlock = redRemaining <= hand.bulkSheetIds.length + (hand.intruderIds.length - nextIdx);
        if (nextIdx < hand.intruderIds.length) {
          const intruder = this.state.sheets[hand.intruderIds[nextIdx]];
          const targetLabel = intruder.isRare ? '! RARAS' : String(intruder.year);
          whatToDoNow = `⚡ ATAJO TIMSORT (${roleInfo.shortName}): Primero saca al colado Folio #${String(intruder.folioNumber).padStart(3, '0')} (${intruder.yearDisplay}) hacia la caja AMARILLA "${targetLabel}" (${nextIdx + 1}/${hand.intruderIds.length}).`;
          nextStepLabel =
            remIntrudersAfter > 0
              ? `Sigue ${roleInfo.shortName} (mismo turno Timsort): sacar colado ${nextIdx + 2}/${hand.intruderIds.length} y luego mover el bloque de ${hand.bulkSheetIds.length} hojas (${hand.majorityYear})`
              : `Sigue ${roleInfo.shortName} (mismo turno Timsort): mover bloque entero de ${hand.bulkSheetIds.length} hojas (${hand.majorityYear}) en 1 paso`;
          cycleDetail = isFinalRedBlock
            ? `Termina este bloque Timsort con ${roleInfo.shortName} para vaciar la última fuente Roja y avanzar a REDUCE.`
            : `Completa el bloque Timsort en el turno de ${roleInfo.shortName}; luego gira a ${ROLES[afterTurnRole].name} (Rol ${afterTurnRole}).`;
        } else {
          whatToDoNow = `⚡ ATAJO TIMSORT (${roleInfo.shortName}): ¡Colados fuera! Ahora deposita el bloque entero de ${hand.bulkSheetIds.length} hojas (${hand.majorityYear}) en la caja AMARILLA "${hand.majorityYear}" en un solo paso sin barajar.`;
          isLastAction = redRemaining <= hand.bulkSheetIds.length;
          nextStepLabel = isLastAction
            ? 'PASO 1B · Fase REDUCE (Repartir cajas a 3 mesas independientes: 2020–21 / 2022–23 / 2024–26)'
            : `Siguiente turno: ${ROLES[afterTurnRole].name} (Rol ${afterTurnRole}) continúa vaciando otra fuente ROJA`;
          if (isLastAction) {
            cycleBadgeText = '⏭️ ÚLTIMA ACCIÓN DE MAP — AVANZA A FASE REDUCE';
            cycleDetail = 'Al mover este último bloque Rojo se distribuyen los 7 años a las 3 mesas de trabajo.';
          }
        }
      }

      return {
        phaseCode: 'PASO 1A · FASE MAP',
        phaseTitle: 'Clasificación gruesa SOLO por Año (3 en paralelo)',
        currentStepLabel: `Paso 1A · Vaciar fuentes ROJAS → 8 cajas AMARILLAS (quedan ${redRemaining} hojas en ${sourcesLeft} fuentes)`,
        whatToDoNow,
        nextStepLabel,
        cycleRepeats: !isLastAction,
        cycleBadgeText,
        cycleDetail,
        activeRole: role,
        nextRole,
        microStepIndex: null,
        microStepTitle: null
      };
    }

    if (this.state.phase === 'PASO_1B_REDUCE') {
      const prompt = this.getCurrentReducePrompt();
      const progress = this.getProgress();
      const remainingToSeal = progress.yellowDesks;
      const activeRemainingRoles = ROLE_ORDER.filter(
        (r) => this.state.desks[DESK_BY_ROLE[r]].microStep !== 'DONE'
      );
      const isFinalBundle =
        prompt?.microStep === 'MICRO_3_SELLAR' && prompt.sheets.length >= remainingToSeal;
      const isLastSeal =
        Boolean(isFinalBundle) &&
        prompt!.duplicatePair.length === 0 &&
        prompt!.cardstockAdded;

      let microStepIndex: 1 | 2 | 3 = 1;
      let microStepTitle = 'Micro-pasada 1/3 · Separar SOLO por Turno';
      let currentStepLabel = '';
      let whatToDoNow = '';
      let nextStepLabel = '';

      const nextTurnSummary =
        nextRole && nextRole !== role
          ? `Siguiente turno: ${ROLES[nextRole].name} (Rol ${nextRole}) en ${ROLES[nextRole].deskLabel}`
          : `Continúa ${roleInfo.name} (Rol ${role}) cerrando ${prompt?.year ?? ''} en ${roleInfo.deskLabel}`;

      if (prompt) {
        const desk = this.state.desks[prompt.deskId];
        if (prompt.microStep === 'MICRO_1_TURNO') {
          microStepIndex = 1;
          microStepTitle = 'Micro-pasada 1/3 · Separar SOLO por Turno (4 colores)';
          const tInfo = TURNOS[prompt.turnoInHand!];
          const remainingMicro1 = TURNO_ORDER.filter(
            (t) =>
              !desk.sortedTurnosInMicro1.includes(t) &&
              this.getDeskSheets(prompt.deskId, prompt.year, 'DESK_QUEUE', t).length > 0
          ).length;
          currentStepLabel = `Paso 1B.1 · ${roleInfo.deskLabel} · Año ${prompt.year} · Separar por Turno`;
          whatToDoNow = `Turno de ${roleInfo.name} (Rol ${role}): Separa el lote de ${prompt.sheets.length} hojas (${prompt.year} · ${tInfo.shortLabel}) en la pila "${tInfo.colorName}" de tu mesa.`;
          nextStepLabel =
            remainingMicro1 <= 1
              ? `${nextTurnSummary} · Tu mesa avanza luego a Micro-pasada 2/3 (Meses)`
              : `${nextTurnSummary} · En tu mesa faltan ${remainingMicro1 - 1} turno(s) de ${prompt.year}`;
        } else if (prompt.microStep === 'MICRO_2_MES') {
          microStepIndex = 2;
          microStepTitle = 'Micro-pasada 2/3 · Separar SOLO por Mes (Ene–Dic)';
          const tInfo = TURNOS[prompt.activeTurno!];
          const maxMonthNote = prompt.year === 2026 ? 'Ene–Nov' : 'Ene–Dic';
          const remainingMicro2 = TURNO_ORDER.filter(
            (t) =>
              !desk.sortedTurnosInMicro2.includes(t) &&
              this.getDeskSheets(prompt.deskId, prompt.year, 'DESK_TURNO', t).length > 0
          ).length;
          currentStepLabel = `Paso 1B.2 · ${roleInfo.deskLabel} · Año ${prompt.year} · ${tInfo.shortLabel} → Meses (${maxMonthNote})`;
          whatToDoNow = `Turno de ${roleInfo.name} (Rol ${role}): Toma la pila "${tInfo.shortLabel}" (${prompt.sheets.length} hojas de ${prompt.year}) y sepárala SOLO por Mes (${maxMonthNote}) sobre tu mesa.`;
          nextStepLabel =
            remainingMicro2 <= 1
              ? `${nextTurnSummary} · Tu mesa avanza luego a Micro-pasada 3/3 (Cartulina + Verde)`
              : `${nextTurnSummary} · En tu mesa faltan ${remainingMicro2 - 1} pila(s) por separar en Meses`;
        } else if (prompt.microStep === 'MICRO_3_SELLAR') {
          microStepIndex = 3;
          microStepTitle = 'Micro-pasada 3/3 · Cartulina de Turno y Sellar en Cubículo Verde';
          const tInfo = TURNOS[prompt.activeTurno!];
          currentStepLabel = `Paso 1B.3 · ${roleInfo.deskLabel} · Sellar ${prompt.year} ${tInfo.shortLabel} → ${prompt.targetCubicleCode}`;
          if (prompt.duplicatePair.length > 0) {
            whatToDoNow = `⚠️ ¡POSIBLE DUPLICADO! (${roleInfo.name}): Detectaste 2 folios del mismo expediente (${prompt.duplicatePair[0].expCode}) en ${prompt.year} · ${prompt.duplicatePair[0].monthDisplay}. Pega el Post-it Rojo "POSIBLE DUP." sin destruir ni fusionar.`;
            nextStepLabel = `Sigue ${roleInfo.shortName}: añadir cartulina ${tInfo.colorName} y guardar en cubículo VERDE ${prompt.targetCubicleCode}`;
          } else if (!prompt.cardstockAdded) {
            whatToDoNow = `Turno de ${roleInfo.name} (Rol ${role}): Montón ordenado por mes listo. Añade la cartulina ${tInfo.colorName.toUpperCase()} (${tInfo.shortLabel}) como separador.`;
            nextStepLabel = `Sigue ${roleInfo.shortName}: guardar el bloque sellado en cubículo VERDE ${prompt.targetCubicleCode}`;
          } else {
            whatToDoNow = `Turno de ${roleInfo.name} (Rol ${role}): ¡Cartulina ${tInfo.colorName} lista! Haz clic en el cubículo VERDE ${prompt.targetCubicleCode} del estante blanco para guardarlo y sellarlo.`;
            nextStepLabel = isLastSeal
              ? `PASO FINAL · José (Líder) guarda las ${progress.rarasTotal} hojas ! RARAS separadas en bandeja de revisión ${RARAS_REVIEW_CUBICLE}`
              : nextTurnSummary;
          }
        }
      }

      let cycleRepeats = true;
      let cycleBadgeText = '🔄 EL CICLO SE REPITE (A → B → C → A...)';
      let cycleDetail = `Faltan ${remainingToSeal} hojas en las mesas por sellar en cubículos Verdes (E#-F#).`;

      if (isLastSeal) {
        cycleRepeats = false;
        cycleBadgeText = '⏭️ ÚLTIMO SELLADO — AVANZA A REVISIÓN ! RARAS';
        cycleDetail = `Con este cubículo quedan selladas las ${progress.validTotal} hojas válidas (2020–2026) en Zona Verde.`;
      } else if (isFinalBundle) {
        cycleRepeats = false;
        cycleBadgeText = '⏭️ ÚLTIMO BLOQUE DE REDUCE — COMPLETA Y SELLA';
        cycleDetail = `Solo queda este bloque final (${remainingToSeal} hojas); al sellarlo pasas al cierre de ! RARAS.`;
      } else if (activeRemainingRoles.length === 1) {
        const onlyRole = activeRemainingRoles[0];
        const finishedNames = ROLE_ORDER.filter((r) => r !== onlyRole)
          .map((r) => ROLES[r].shortName)
          .join(' y ');
        cycleBadgeText = `🔄 SE REPITE (Solo ${ROLES[onlyRole].shortName} · ${prompt?.year ?? 'cierre'})`;
        cycleDetail = `${finishedNames} ya terminaron sus años; ${ROLES[onlyRole].shortName} cierra las últimas ${remainingToSeal} hojas.`;
      } else if (activeRemainingRoles.length === 2) {
        cycleBadgeText = `🔄 SE REPITE (${activeRemainingRoles.join(' → ')} → ${activeRemainingRoles[0]}...)`;
        cycleDetail = `Quedan 2 mesas activas (${activeRemainingRoles.map((r) => ROLES[r].shortName).join(' y ')}) y ${remainingToSeal} hojas por sellar.`;
      }

      return {
        phaseCode: 'PASO 1B · FASE REDUCE',
        phaseTitle: 'Orden fino en 3 mesas independientes (3 micro-pasadas)',
        currentStepLabel,
        whatToDoNow,
        nextStepLabel,
        cycleRepeats,
        cycleBadgeText,
        cycleDetail,
        activeRole: role,
        nextRole,
        microStepIndex,
        microStepTitle
      };
    }

    if (this.state.phase === 'PASO_FINAL_RARAS') {
      const progress = this.getProgress();
      return {
        phaseCode: 'CIERRE · ! RARAS',
        phaseTitle: 'Resguardo separado de excepciones (! RARAS)',
        currentStepLabel: `Cierre · Guardar ${this.state.yellowBoxes.RARAS.length} hojas ! RARAS en bandeja de revisión ${RARAS_REVIEW_CUBICLE}`,
        whatToDoNow: `Turno de José Sócola (Rol C · Líder): Sella las ${this.state.yellowBoxes.RARAS.length} hojas ! RARAS (sin fecha / ilegible / <2020) en la bandeja separada ${RARAS_REVIEW_CUBICLE} para revisión posterior sin mezclarlas con los años Verdes.`,
        nextStepLabel: `¡JORNADA COMPLETADA! ${progress.total}/${progress.total} hojas ordenadas y auditadas`,
        cycleRepeats: false,
        cycleBadgeText: '⏭️ ACCIÓN FINAL — COMPLETAR ARCHIVO',
        cycleDetail: 'El ciclo de turnos terminó; solo falta resguardar la caja ! RARAS por separado.',
        activeRole: 'C',
        nextRole: null,
        microStepIndex: null,
        microStepTitle: null
      };
    }

    const progress = this.getProgress();
    const processed = progress.greenSealed + progress.rarasSealed;
    return {
      phaseCode: 'COMPLETADO',
      phaseTitle: 'Cuarto de Archivo Auditado y Sellado',
      currentStepLabel: `${processed} / ${progress.total} hojas procesadas (${progress.greenSealed} en cubículos Verdes + ${progress.rarasSealed} ! RARAS separadas)`,
      whatToDoNow: '¡Excelente! Completaron el flujo paralelo de 3 personas (Semáforo → MAP con Timsort → REDUCE en 3 micro-pasadas → Post-its de duplicados → Cubículos Verdes).',
      nextStepLabel: 'Listos para aplicar este mismo procedimiento en físico en el cuarto de archivo.',
      cycleRepeats: false,
      cycleBadgeText: '✅ CICLO FINALIZADO (100 % COMPLETADO)',
      cycleDetail: 'Puedes explorar la sala 3D libremente o reiniciar con otra distribución aleatoria.',
      activeRole: this.state.activeRole,
      nextRole: null,
      microStepIndex: null,
      microStepTitle: null
    };
  }

  /**
   * Guía minimalista paso a paso para el panel compacto (Antes / Ahora / Después),
   * el marcador permanente 3D y el resaltado de botones tras 3 s de inactividad.
   */
  public getCurrentObjective(): ObjectiveGuide {
    const role = this.state.activeRole;
    const roleInfo = ROLES[role];
    const doneShort = this.state.lastActionSummary;
    const nextRole = this.peekNextRole();

    if (this.state.phase === 'PASO_0_SEMAFORO') {
      if (!this.state.semaforoTagged.ROJO) {
        return {
          doneShort,
          nowShort: 'Marca las cajas con papel (Zona Roja)',
          nextShort: 'Felix marca las 8 cajas centrales (Amarillo)',
          cycleShort: '🔄 Paso 0 · A → B → C',
          cycleRepeats: true,
          target3DId: 'CAJA_PISO_1',
          beaconColorHex: '#ef4444',
          hintButtonKey: 'semaforo-ROJO',
          stepKey: 'P0_ROJO'
        };
      }
      if (!this.state.semaforoTagged.AMARILLO) {
        return {
          doneShort,
          nowShort: 'Marca las 8 cajas centrales (Amarillo)',
          nextShort: 'José marca cubículos vacíos (Verde)',
          cycleShort: '🔄 Paso 0 · A → B → C',
          cycleRepeats: true,
          target3DId: '2021',
          beaconColorHex: '#facc15',
          hintButtonKey: 'semaforo-AMARILLO',
          stepKey: 'P0_AMARILLO'
        };
      }
      return {
        doneShort,
        nowShort: 'Marca un cubículo vacío (Zona Verde)',
        nextShort: 'Inicia Fase MAP: separar solo por Año',
        cycleShort: '⏭ Avanza a Fase MAP',
        cycleRepeats: false,
        target3DId: 'E3-F2',
        beaconColorHex: '#22c55e',
        hintButtonKey: 'semaforo-VERDE',
        stepKey: 'P0_VERDE'
      };
    }

    if (this.state.phase === 'PASO_1A_MAP') {
      const rem = this.getRemainingRedCount();
      const hand = this.state.mapHand;
      const afterRole = getNextRoleInCycle(role);

      if (hand.kind === 'NONE') {
        const recId = this.getRecommendedRedSourceId(role);
        const recSrc = recId ? this.state.redSources[recId] : null;
        const isTim = Boolean(recSrc?.timsortMajorityYear && !recSrc.timsortUsed);
        const shortLbl = recSrc
          ? recSrc.cubicleCode
            ? `estante ${recSrc.cubicleCode}`
            : recSrc.id.replace('CAJA_PISO_', 'Caja #')
          : 'una caja Roja';
        return {
          doneShort,
          nowShort: isTim
            ? `Abre bloque Timsort en ${shortLbl}`
            : `Toma una hoja de ${shortLbl}`,
          nextShort: 'Mirar solo el Año → dejar en Caja Amarilla',
          cycleShort: rem <= 1 ? '⏭ Última hoja Roja' : '🔄 Ciclo A → B → C',
          cycleRepeats: rem > 1,
          target3DId: recSrc ? (recSrc.cubicleCode ?? recSrc.id) : null,
          beaconColorHex: isTim ? '#06b6d4' : '#ef4444',
          hintButtonKey: recId ? `red-${recId}` : null,
          stepKey: `MAP_PICK_${role}_${recId ?? 'NONE'}_${rem}`
        };
      }

      if (hand.kind === 'SINGLE_SHEET') {
        const sheet = this.state.sheets[hand.sheetId];
        const boxKey: YellowBoxKey = sheet.isRare ? 'RARAS' : (String(sheet.year) as YellowBoxKey);
        const boxName = boxKey === 'RARAS' ? '! RARAS' : boxKey;
        const isLast = rem <= 1;
        return {
          doneShort,
          nowShort: sheet.isRare
            ? `Lleva "${sheet.yearDisplay}" a caja ! RARAS`
            : `Deja hoja (${sheet.year}) en caja ${boxName}`,
          nextShort: isLast
            ? 'Pasa a Fase REDUCE (3 mesas)'
            : `Turno de ${ROLES[afterRole].shortName} en otra fuente Roja`,
          cycleShort: isLast ? '⏭ Avanza a REDUCE' : '🔄 Ciclo A → B → C',
          cycleRepeats: !isLast,
          target3DId: boxKey,
          beaconColorHex: sheet.isRare ? '#f97316' : '#facc15',
          hintButtonKey: `yellow-${boxKey}`,
          stepKey: `MAP_DROP_${role}_${sheet.id}`
        };
      }

      // TIMSORT_BLOCK
      const nextIdx = hand.extractedIntruderIds.length;
      if (nextIdx < hand.intruderIds.length) {
        const intr = this.state.sheets[hand.intruderIds[nextIdx]];
        const intrKey: YellowBoxKey = intr.isRare ? 'RARAS' : (String(intr.year) as YellowBoxKey);
        const intrName = intrKey === 'RARAS' ? '! RARAS' : intrKey;
        return {
          doneShort,
          nowShort: `Timsort: saca colado (${intr.yearDisplay}) a ${intrName}`,
          nextShort: `Luego mueve ${hand.bulkSheetIds.length} hojas (${hand.majorityYear}) juntas`,
          cycleShort: `⚡ Timsort (${nextIdx + 1}/${hand.intruderIds.length})`,
          cycleRepeats: true,
          target3DId: intrKey,
          beaconColorHex: '#06b6d4',
          hintButtonKey: `yellow-${intrKey}`,
          stepKey: `MAP_TIM_INTR_${role}_${hand.sourceId}_${nextIdx}`
        };
      }

      const majKey = String(hand.majorityYear) as YellowBoxKey;
      const isLast = rem <= hand.bulkSheetIds.length;
      return {
        doneShort,
        nowShort: `Timsort: mueve ${hand.bulkSheetIds.length} hojas juntas a ${majKey}`,
        nextShort: isLast
          ? 'Pasa a Fase REDUCE (3 mesas)'
          : `Turno de ${ROLES[afterRole].shortName} en otra fuente Roja`,
        cycleShort: isLast ? '⏭ Avanza a REDUCE' : '🔄 Ciclo A → B → C',
        cycleRepeats: !isLast,
        target3DId: majKey,
        beaconColorHex: '#06b6d4',
        hintButtonKey: `yellow-${majKey}`,
        stepKey: `MAP_TIM_BULK_${role}_${hand.sourceId}`
      };
    }

    if (this.state.phase === 'PASO_1B_REDUCE') {
      const prompt = this.getCurrentReducePrompt();
      const progress = this.getProgress();
      const activeRemaining = ROLE_ORDER.filter(
        (r) => this.state.desks[DESK_BY_ROLE[r]].microStep !== 'DONE'
      );
      const isFinalBundle =
        prompt?.microStep === 'MICRO_3_SELLAR' && prompt.sheets.length >= progress.yellowDesks;
      const isLastSeal =
        Boolean(isFinalBundle) &&
        prompt!.duplicatePair.length === 0 &&
        prompt!.cardstockAdded;

      const cycleShort = isLastSeal
        ? '⏭ Avanza a ! RARAS'
        : isFinalBundle
          ? '⏭ Último bloque'
          : activeRemaining.length === 1
            ? `🔄 Solo ${ROLES[activeRemaining[0]].shortName}`
            : activeRemaining.length === 2
              ? `🔄 Ciclo ${activeRemaining.join(' → ')}`
              : '🔄 Ciclo A → B → C';

      const nextTurnShort =
        nextRole && nextRole !== role
          ? `Turno de ${ROLES[nextRole].shortName} (${ROLES[nextRole].deskLabel.split(' (')[0]})`
          : `Sigue ${roleInfo.shortName} en su mesa`;

      if (prompt) {
        if (prompt.microStep === 'MICRO_1_TURNO') {
          const t = prompt.turnoInHand!;
          const tInfo = TURNOS[t];
          return {
            doneShort,
            nowShort: `Separa ${prompt.year} en pila ${tInfo.shortLabel}`,
            nextShort: nextTurnShort,
            cycleShort,
            cycleRepeats: !isLastSeal,
            target3DId: `${prompt.deskId}_T${t}`,
            beaconColorHex: tInfo.colorHex,
            hintButtonKey: `turno-${t}`,
            stepKey: `RED_M1_${prompt.deskId}_${prompt.year}_T${t}`
          };
        }

        if (prompt.microStep === 'MICRO_2_MES') {
          const t = prompt.activeTurno!;
          const tInfo = TURNOS[t];
          return {
            doneShort,
            nowShort: `Divide ${prompt.year} · ${tInfo.shortLabel} por Meses`,
            nextShort: nextTurnShort,
            cycleShort,
            cycleRepeats: !isLastSeal,
            target3DId: `${prompt.deskId}_MES`,
            beaconColorHex: '#38bdf8',
            hintButtonKey: 'reduce-month',
            stepKey: `RED_M2_${prompt.deskId}_${prompt.year}_T${t}`
          };
        }

        if (prompt.microStep === 'MICRO_3_SELLAR') {
          const t = prompt.activeTurno!;
          const tInfo = TURNOS[t];
          if (prompt.duplicatePair.length > 0) {
            return {
              doneShort,
              nowShort: 'Pega Post-it Rojo "POSIBLE DUP." (no botar)',
              nextShort: `Luego cartulina ${tInfo.colorName} → ${prompt.targetCubicleCode}`,
              cycleShort,
              cycleRepeats: !isFinalBundle,
              target3DId: `${prompt.deskId}_MES`,
              beaconColorHex: '#ef4444',
              hintButtonKey: 'dup-flag',
              stepKey: `RED_DUP_${prompt.deskId}_${prompt.year}_T${t}`
            };
          }
          if (!prompt.cardstockAdded) {
            return {
              doneShort,
              nowShort: `Añade cartulina ${tInfo.colorName} (${tInfo.shortLabel})`,
              nextShort: `Guardar en cubículo Verde ${prompt.targetCubicleCode}`,
              cycleShort,
              cycleRepeats: !isFinalBundle,
              target3DId: `${prompt.deskId}_MES`,
              beaconColorHex: tInfo.colorHex,
              hintButtonKey: 'cardstock',
              stepKey: `RED_CARD_${prompt.deskId}_${prompt.year}_T${t}`
            };
          }
          return {
            doneShort,
            nowShort: `Sella ${prompt.year} · ${tInfo.shortLabel} en ${prompt.targetCubicleCode}`,
            nextShort: isLastSeal
              ? `José resguarda ! RARAS en ${RARAS_REVIEW_CUBICLE}`
              : nextTurnShort,
            cycleShort,
            cycleRepeats: !isLastSeal,
            target3DId: prompt.targetCubicleCode ?? null,
            beaconColorHex: '#22c55e',
            hintButtonKey: `seal-${prompt.targetCubicleCode}`,
            stepKey: `RED_SEAL_${prompt.deskId}_${prompt.year}_T${t}`
          };
        }
      }
    }

    if (this.state.phase === 'PASO_FINAL_RARAS') {
      const count = this.state.yellowBoxes.RARAS.length;
      return {
        doneShort,
        nowShort: `Guarda ${count} hojas ! RARAS en ${RARAS_REVIEW_CUBICLE}`,
        nextShort: 'Completar el archivo al 100 %',
        cycleShort: '⏭ Acción final',
        cycleRepeats: false,
        target3DId: RARAS_REVIEW_CUBICLE,
        beaconColorHex: '#f59e0b',
        hintButtonKey: 'seal-raras',
        stepKey: 'FINAL_RARAS'
      };
    }

    return {
      doneShort,
      nowShort: '¡Archivo 100 % ordenado y auditado!',
      nextShort: 'Explora los estantes Verdes o reinicia',
      cycleShort: '✅ Completado',
      cycleRepeats: false,
      target3DId: null,
      beaconColorHex: '#22c55e',
      hintButtonKey: null,
      stepKey: 'COMPLETADO'
    };
  }

  // =========================================================================
  // PASO 0 — SEMÁFORO DE ZONAS
  // =========================================================================

  public tagSemaforoZone(target: SemaforoTarget, isAuto = false): ActionResult {
    if (this.state.phase !== 'PASO_0_SEMAFORO') {
      return {
        ok: false,
        feedback: 'El Paso 0 (Semáforo de Zonas) ya fue completado.',
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    const expected: SemaforoTarget = !this.state.semaforoTagged.ROJO
      ? 'ROJO'
      : !this.state.semaforoTagged.AMARILLO
        ? 'AMARILLO'
        : 'VERDE';

    if (target !== expected) {
      this.state.stats.mistakesCount++;
      return {
        ok: false,
        feedback: `Sigue el orden del semáforo: ahora toca etiquetar la zona ${expected}.`,
        tone: 'error',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    const role = this.state.activeRole;
    this.state.semaforoTagged[target] = true;
    this.state.stats.turnsByRole[role]++;
    if (!isAuto) this.state.manualActionsCount++;
    this.state.turnNumber++;

    const events: GameAnimationEvent[] = [];

    if (target === 'ROJO') {
      // Marcar los 4 cubículos con papel sin auditar como ROJO
      for (const sourceId of this.state.redSourceOrder) {
        const src = this.state.redSources[sourceId];
        if (src.cubicleCode) {
          this.state.cubicles[src.cubicleCode].zone = 'RED';
        }
      }
      events.push(this.createEvent('TAG_ZONE', role, 'ROLE_A', 'ZONE_ROJO', 1, '#ef4444', 'ZONA ROJA'));
      this.pushLog(
        this.state,
        role,
        `${ROLES[role].shortName} etiquetó la ZONA ROJA (5 cajas del suelo + 4 cubículos sin auditar).`,
        'success'
      );
      this.state.lastActionSummary = `${ROLES[role].shortName} marcó Zona Roja`;
      this.state.activeRole = 'B';
      return {
        ok: true,
        feedback: '🔴 ZONA ROJA etiquetada (cajas del piso y estantes sin auditar). Turno de Felix Ugarte (Rol B).',
        tone: 'success',
        events
      };
    }

    if (target === 'AMARILLO') {
      events.push(
        this.createEvent('TAG_ZONE', role, 'ROLE_B', 'ZONE_AMARILLO', 1, '#eab308', 'ZONA AMARILLA')
      );
      this.pushLog(
        this.state,
        role,
        `${ROLES[role].shortName} preparó la ZONA AMARILLA (8 cajas centrales 2020–2026 + ! RARAS y 3 mesas de trabajo).`,
        'success'
      );
      this.state.lastActionSummary = `${ROLES[role].shortName} marcó Zona Amarilla`;
      this.state.activeRole = 'C';
      return {
        ok: true,
        feedback: '🟡 ZONA AMARILLA etiquetada (8 cajas centrales + 3 mesas). Turno de José Sócola (Rol C · Líder).',
        tone: 'success',
        events
      };
    }

    // VERDE -> declarar todos los cubículos vacíos iniciales como zona limpia Verde y pasar a FASE MAP
    for (const code of this.state.cubicleOrder) {
      const cub = this.state.cubicles[code];
      if (cub.initialEmpty) {
        cub.zone = 'GREEN';
      }
    }
    events.push(this.createEvent('TAG_ZONE', role, 'ROLE_C', 'ZONE_VERDE', 1, '#22c55e', 'ZONA VERDE'));
    this.pushLog(
      this.state,
      role,
      `${ROLES[role].shortName} selló los cubículos vacíos como ZONA VERDE inicial y activó la regla: prohibido meter papel Rojo directo a Verde.`,
      'success'
    );
    this.state.lastActionSummary = `${ROLES[role].shortName} marcó Zona Verde`;
    this.state.phase = 'PASO_1A_MAP';
    this.state.activeRole = 'A';
    return {
      ok: true,
      feedback: '🟢 ZONA VERDE lista. Paso 0 completo → ¡Inicia PASO 1A (Fase MAP) con Orlando Dorival (Rol A)!',
      tone: 'success',
      events
    };
  }

  // =========================================================================
  // PASO 1A — FASE MAP (CLASIFICACIÓN GRUESA POR AÑO + ATAJO TIMSORT)
  // =========================================================================

  public pickFromRedSource(sourceId: string): ActionResult {
    if (this.state.phase !== 'PASO_1A_MAP') {
      return {
        ok: false,
        feedback: 'Solo puedes tomar hojas de fuentes Rojas durante el Paso 1A (Fase MAP).',
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    if (this.state.mapHand.kind !== 'NONE') {
      return {
        ok: false,
        feedback: 'Primero deposita lo que ya tienes en la mano en su caja AMARILLA correspondiente.',
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    const source = this.state.redSources[sourceId];
    if (!source || source.sheetIds.length === 0) {
      return {
        ok: false,
        feedback: 'Esa fuente Roja ya está vacía. Elige otra caja o cubículo Rojo.',
        tone: 'warning',
        events: []
      };
    }

    this.clearEmptyRoleSources();
    const role = this.state.activeRole;

    // Regla de paralelismo físico: cada integrante vacía una fuente Roja distinta mientras haya fuentes libres
    const occupant = this.getRedSourceOccupant(sourceId, role);
    if (occupant) {
      const othersOccupied = new Set(
        ROLE_ORDER.filter((r) => r !== role)
          .map((r) => this.state.lastRoleSource[r])
          .filter((s): s is string => Boolean(s))
      );
      const freeSources = this.getNonEmptyRedSources().filter((id) => !othersOccupied.has(id));
      if (freeSources.length > 0) {
        const recId = this.getRecommendedRedSourceId(role);
        const recLabel = recId ? this.state.redSources[recId].label : 'otra fuente libre';
        const msg = `⚠️ Trabajo en paralelo: ${ROLES[occupant].shortName} (Rol ${occupant}) ya está vaciando ${source.label}. Elige otra fuente ROJA libre (ej. ${recLabel}) para no estorbarse.`;
        this.pushLog(this.state, role, msg, 'warning');
        return {
          ok: false,
          feedback: msg,
          tone: 'warning',
          ruleViolation: 'SOURCE_IN_USE',
          events: []
        };
      }
    }

    const prevRoleSourceId = this.state.lastRoleSource[role];
    this.state.lastRoleSource[role] = sourceId;

    // Detectar bloque semi-ordenado -> ATAJO TIMSORT
    if (source.timsortMajorityYear && !source.timsortUsed && source.sheetIds.length >= 4) {
      const maj = source.timsortMajorityYear;
      const intruderIds: string[] = [];
      const bulkSheetIds: string[] = [];
      for (const sid of source.sheetIds) {
        const sheet = this.state.sheets[sid];
        if (!sheet.isRare && sheet.year === maj) {
          bulkSheetIds.push(sid);
        } else {
          intruderIds.push(sid);
        }
      }

      if (bulkSheetIds.length >= 4) {
        this.state.mapHand = {
          kind: 'TIMSORT_BLOCK',
          sourceId,
          majorityYear: maj,
          intruderIds,
          extractedIntruderIds: [],
          bulkSheetIds,
          prevRoleSourceId
        };

        this.pushLog(
          this.state,
          role,
          `⚡ ${ROLES[role].shortName} detectó bloque semi-ordenado en ${source.label}: ${bulkSheetIds.length} hojas de ${maj} y ${intruderIds.length} colado(s). Atajo Timsort activado.`,
          'timsort'
        );

        this.state.lastActionSummary = `${ROLES[role].shortName} abrió Timsort (${source.cubicleCode ?? source.id})`;

        return {
          ok: true,
          feedback: `⚡ ¡ATAJO TIMSORT! En ${source.label} hay ${bulkSheetIds.length} hojas de ${maj} y solo ${intruderIds.length} colado(s). Saca los colados a sus cajas y mueve el bloque entero sin barajar.`,
          tone: 'timsort',
          events: []
        };
      }
    }

    // Hoja individual normal
    const sheetId = source.sheetIds[0];
    const sheet = this.state.sheets[sheetId];
    this.state.mapHand = {
      kind: 'SINGLE_SHEET',
      sourceId,
      sheetId,
      prevRoleSourceId
    };
    this.state.lastActionSummary = `${ROLES[role].shortName} tomó Folio #${String(sheet.folioNumber).padStart(3, '0')} (${sheet.yearDisplay})`;

    return {
      ok: true,
      feedback: `${ROLES[role].shortName} tomó Folio #${String(sheet.folioNumber).padStart(3, '0')} (${sheet.yearDisplay}) de ${source.label}. Lee SOLO EL AÑO y deposítalo en su caja AMARILLA.`,
      tone: 'info',
      events: []
    };
  }

  public cancelMapHand(): ActionResult {
    if (this.state.phase !== 'PASO_1A_MAP' || this.state.mapHand.kind === 'NONE') {
      return { ok: false, feedback: 'No hay ninguna hoja en mano.', tone: 'info', events: [] };
    }
    if (
      this.state.mapHand.kind === 'TIMSORT_BLOCK' &&
      this.state.mapHand.extractedIntruderIds.length > 0
    ) {
      return {
        ok: false,
        feedback: 'Ya comenzaste a sacar colados de este bloque Timsort; termina de mover el bloque entero.',
        tone: 'warning',
        events: []
      };
    }
    const role = this.state.activeRole;
    const prev = this.state.mapHand.prevRoleSourceId;
    if (prev && this.state.redSources[prev]?.sheetIds.length > 0) {
      this.state.lastRoleSource[role] = prev;
    } else {
      delete this.state.lastRoleSource[role];
    }
    this.state.mapHand = { kind: 'NONE' };
    return { ok: true, feedback: 'Devolviste la hoja a la fuente Roja. Puedes elegir otra fuente libre.', tone: 'info', events: [] };
  }

  /**
   * Regla estricta del semáforo: PROHIBIDO meter papel Rojo directo a un cubículo Verde.
   */
  public attemptDropRedIntoGreenCubicle(cubicleCode: string): ActionResult {
    if (this.state.phase !== 'PASO_1A_MAP' || this.state.mapHand.kind === 'NONE') {
      return {
        ok: false,
        feedback: 'Primero toma una hoja o bloque de una fuente ROJA durante la Fase MAP.',
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }
    const cub = this.state.cubicles[cubicleCode];
    if (!cub || cub.zone !== 'GREEN') {
      return {
        ok: false,
        feedback: `El cubículo ${cubicleCode} no está marcado como Zona Verde.`,
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }
    this.state.stats.mistakesCount++;
    this.state.stats.semaforoViolationsBlocked++;
    const role = this.state.activeRole;
    const msg = `🚫 REGLA DEL SEMÁFORO BLOQUEADA: Prohibido meter papel ROJO directo al cubículo VERDE ${cubicleCode}. Primero pasa por las 8 Cajas AMARILLAS (Fase MAP) y luego ordénalo en mesa (Fase REDUCE).`;
    this.pushLog(this.state, role, msg, 'error');
    return {
      ok: false,
      feedback: msg,
      tone: 'error',
      ruleViolation: 'RED_TO_GREEN',
      events: []
    };
  }

  public depositMapToYellowBox(boxKey: YellowBoxKey, isAuto = false): ActionResult {
    if (this.state.phase !== 'PASO_1A_MAP') {
      return {
        ok: false,
        feedback: 'Las cajas Amarillas centrales se llenan durante el Paso 1A (Fase MAP).',
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    const hand = this.state.mapHand;
    if (hand.kind === 'NONE') {
      return {
        ok: false,
        feedback: 'Primero haz clic en una caja Roja o estante Rojo para tomar una hoja o bloque.',
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    const role = this.state.activeRole;
    const roleColor = ROLES[role].colorHex;
    const source = this.state.redSources[hand.sourceId];

    // CASO 1: Hoja individual
    if (hand.kind === 'SINGLE_SHEET') {
      const sheet = this.state.sheets[hand.sheetId];
      const expectedKey: YellowBoxKey = sheet.isRare
        ? 'RARAS'
        : (String(sheet.year) as YellowBoxKey);

      if (boxKey !== expectedKey) {
        this.state.stats.mistakesCount++;
        const reason = sheet.isRare
          ? `Folio #${String(sheet.folioNumber).padStart(3, '0')} es "${sheet.yearDisplay}" → debe ir a la caja AMARILLA "! RARAS", no a "${boxKey}".`
          : `Folio #${String(sheet.folioNumber).padStart(3, '0')} es del año ${sheet.year} → debe ir a la caja AMARILLA "${expectedKey}", no a "${boxKey}".`;
        this.pushLog(this.state, role, `Error MAP: ${reason}`, 'error');
        return {
          ok: false,
          feedback: `❌ ${reason}`,
          tone: 'error',
          ruleViolation: 'WRONG_YEAR',
          events: []
        };
      }

      // Mover hoja a caja amarilla
      source.sheetIds = source.sheetIds.filter((id) => id !== sheet.id);
      this.state.yellowBoxes[boxKey].push(sheet.id);
      sheet.location = { kind: 'YELLOW_BOX', boxKey };
      this.state.mapHand = { kind: 'NONE' };

      const events: GameAnimationEvent[] = [
        this.createEvent(
          'FLY_SHEET',
          role,
          source.id,
          `YELLOW_${boxKey}`,
          1,
          roleColor,
          sheet.yearDisplay
        )
      ];

      let freedNote = '';
      if (source.sheetIds.length === 0) {
        this.clearEmptyRoleSources();
        if (source.cubicleCode) {
          this.state.cubicles[source.cubicleCode].zone = 'GREEN';
          freedNote = ` 🟢 Cubículo ${source.cubicleCode} vaciado y convertido a Zona Verde.`;
        }
      }

      this.state.stats.turnsByRole[role]++;
      if (!isAuto) this.state.manualActionsCount++;
      this.state.turnNumber++;

      const advanced = this.checkAndAdvanceFromMap(events);
      const boxLabel = boxKey === 'RARAS' ? '! RARAS' : boxKey;
      this.state.lastActionSummary = `${ROLES[role].shortName} dejó #${String(sheet.folioNumber).padStart(3, '0')} en ${boxLabel}`;
      const logMsg = `${ROLES[role].shortName} clasificó Folio #${String(sheet.folioNumber).padStart(3, '0')} (${sheet.yearDisplay}) → Caja AMARILLA ${boxLabel}.${freedNote}`;
      this.pushLog(this.state, role, logMsg, 'success');

      if (advanced) {
        return {
          ok: true,
          feedback: `✅ ¡Fase MAP completada (0 hojas Rojas)! Las cajas de años se repartieron a las 3 mesas independientes. Inicia PASO 1B (Fase REDUCE) con Orlando Dorival (Rol A).`,
          tone: 'success',
          events
        };
      }

      this.state.activeRole = getNextRoleInCycle(role);
      return {
        ok: true,
        feedback: `✅ ${ROLES[role].shortName} → Caja ${boxLabel}.${freedNote} Turno siguiente: ${ROLES[this.state.activeRole].name} (Rol ${this.state.activeRole}).`,
        tone: 'success',
        events
      };
    }

    // CASO 2: BLOQUE TIMSORT
    const nextIntruderIdx = hand.extractedIntruderIds.length;
    if (nextIntruderIdx < hand.intruderIds.length) {
      const intruderId = hand.intruderIds[nextIntruderIdx];
      const intruder = this.state.sheets[intruderId];
      const expectedKey: YellowBoxKey = intruder.isRare
        ? 'RARAS'
        : (String(intruder.year) as YellowBoxKey);

      if (boxKey !== expectedKey) {
        this.state.stats.mistakesCount++;
        return {
          ok: false,
          feedback: `❌ El colado Folio #${String(intruder.folioNumber).padStart(3, '0')} es de "${intruder.yearDisplay}". Sácalo primero a la caja AMARILLA "${expectedKey}".`,
          tone: 'error',
          ruleViolation: 'WRONG_YEAR',
          events: []
        };
      }

      // Sacar el colado sin terminar todavía el turno del bloque Timsort
      source.sheetIds = source.sheetIds.filter((id) => id !== intruderId);
      this.state.yellowBoxes[boxKey].push(intruderId);
      intruder.location = { kind: 'YELLOW_BOX', boxKey };
      hand.extractedIntruderIds.push(intruderId);

      const events: GameAnimationEvent[] = [
        this.createEvent(
          'FLY_SHEET',
          role,
          source.id,
          `YELLOW_${boxKey}`,
          1,
          '#f97316',
          `Colado ${intruder.yearDisplay}`
        )
      ];

      const remIntruders = hand.intruderIds.length - hand.extractedIntruderIds.length;
      const msg =
        remIntruders > 0
          ? `⚡ Colado (${intruder.yearDisplay}) sacado a caja ${boxKey}. Queda ${remIntruders} colado más antes de mover el bloque entero de ${hand.majorityYear}.`
          : `⚡ ¡Todos los colados fuera! Ahora haz clic en la caja AMARILLA "${hand.majorityYear}" para mover las ${hand.bulkSheetIds.length} hojas juntas sin barajar.`;

      this.state.lastActionSummary = `${ROLES[role].shortName} sacó colado (${intruder.yearDisplay}) a ${boxKey === 'RARAS' ? '! RARAS' : boxKey}`;
      this.pushLog(this.state, role, `${ROLES[role].shortName} sacó colado (${intruder.yearDisplay}) de ${source.label}.`, 'timsort');
      return {
        ok: true,
        feedback: msg,
        tone: 'timsort',
        events
      };
    }

    // Paso final del Atajo Timsort: mover todo el bloque homogéneo intacto
    const expectedMajorityKey = String(hand.majorityYear) as YellowBoxKey;
    if (boxKey !== expectedMajorityKey) {
      this.state.stats.mistakesCount++;
      return {
        ok: false,
        feedback: `❌ El bloque entero pertenece al año ${hand.majorityYear}. Deposítalo en la caja AMARILLA "${hand.majorityYear}".`,
        tone: 'error',
        ruleViolation: 'WRONG_YEAR',
        events: []
      };
    }

    const movedCount = hand.bulkSheetIds.length;
    const bulkSet = new Set(hand.bulkSheetIds);
    source.sheetIds = source.sheetIds.filter((id) => !bulkSet.has(id));
    for (const sid of hand.bulkSheetIds) {
      this.state.yellowBoxes[expectedMajorityKey].push(sid);
      this.state.sheets[sid].location = { kind: 'YELLOW_BOX', boxKey: expectedMajorityKey };
    }
    source.timsortUsed = true;
    this.state.stats.timsortBlocksUsed++;
    this.state.mapHand = { kind: 'NONE' };

    if (source.sheetIds.length === 0) {
      this.clearEmptyRoleSources();
      if (source.cubicleCode) {
        this.state.cubicles[source.cubicleCode].zone = 'GREEN';
      }
    }

    const events: GameAnimationEvent[] = [
      this.createEvent(
        'FLY_STACK',
        role,
        source.id,
        `YELLOW_${expectedMajorityKey}`,
        movedCount,
        '#06b6d4',
        `Timsort ×${movedCount}`
      )
    ];

    this.state.stats.turnsByRole[role]++;
    if (!isAuto) this.state.manualActionsCount++;
    this.state.turnNumber++;

    const advanced = this.checkAndAdvanceFromMap(events);
    this.state.lastActionSummary = `${ROLES[role].shortName} movió bloque ×${movedCount} (${hand.majorityYear})`;
    this.pushLog(
      this.state,
      role,
      `⚡ Atajo Timsort completado por ${ROLES[role].shortName}: movió ${movedCount} hojas de ${hand.majorityYear} intactas en 1 turno y liberó ${source.cubicleCode} a Zona Verde.`,
      'timsort'
    );

    if (advanced) {
      return {
        ok: true,
        feedback: `⚡ ¡Bloque de ${movedCount} hojas (${hand.majorityYear}) movido y Fase MAP completada! Avanzamos a PASO 1B (Fase REDUCE).`,
        tone: 'timsort',
        events
      };
    }

    this.state.activeRole = getNextRoleInCycle(role);
    return {
      ok: true,
      feedback: `⚡ ¡Atajo Timsort! ${movedCount} hojas (${hand.majorityYear}) movidas en bloque sin barajar. Cubículo ${source.cubicleCode} ahora es 🟢 Verde. Turno de ${ROLES[this.state.activeRole].name}.`,
      tone: 'timsort',
      events
    };
  }

  private checkAndAdvanceFromMap(events: GameAnimationEvent[]): boolean {
    if (this.getRemainingRedCount() > 0) return false;

    // Asegurar que todos los cubículos de años (E1..E7) queden en Zona Verde limpia
    for (const code of this.state.cubicleOrder) {
      const cub = this.state.cubicles[code];
      if (cub.zone === 'RED' || cub.zone === 'UNLABELED') {
        cub.zone = 'GREEN';
      }
    }

    // Repartir las 7 cajas Amarillas de años a las 3 mesas independientes (Orlando 2020-21, Felix 2022-23, José 2024-26)
    // La caja ! RARAS permanece aparte en revisión
    for (const year of VALID_YEARS) {
      const boxKey = String(year) as YellowBoxKey;
      const deskId = getDeskIdForYear(year);
      const ids = this.state.yellowBoxes[boxKey];
      for (const sid of ids) {
        this.state.sheets[sid].location = { kind: 'DESK_QUEUE', deskId, year };
      }
      if (ids.length > 0) {
        events.push(
          this.createEvent(
            'DISTRIBUTE_MESAS',
            this.state.activeRole,
            `YELLOW_${boxKey}`,
            deskId,
            ids.length,
            '#eab308',
            `${year} → ${deskId}`
          )
        );
      }
      this.state.yellowBoxes[boxKey] = [];
    }

    this.state.phase = 'PASO_1B_REDUCE';
    this.state.activeRole = 'A';
    this.pushLog(
      this.state,
      'C',
      '✅ PASO 1A (Fase MAP) TERMINADO: Las cajas de 2020–2026 pasaron a las 3 mesas (Orlando 2020–21, Felix 2022–23, José 2024–26). ! RARAS queda separada.',
      'success'
    );
    return true;
  }

  // =========================================================================
  // PASO 1B — FASE REDUCE (3 MESAS INDEPENDIENTES · 3 MICRO-PASADAS)
  // =========================================================================

  private advanceReduceTurn(): boolean {
    const allDone = ROLE_ORDER.every(
      (r) => this.state.desks[DESK_BY_ROLE[r]].microStep === 'DONE'
    );
    if (allDone) {
      const progress = this.getProgress();
      this.state.phase = 'PASO_FINAL_RARAS';
      this.state.activeRole = 'C';
      this.pushLog(
        this.state,
        'C',
        `🎉 ¡Las 3 mesas terminaron sus años (${progress.greenSealed} hojas selladas en cubículos Verdes)! Solo falta que José Sócola (Líder) resguarde las ${progress.rarasPending} hojas ! RARAS.`,
        'success'
      );
      return true;
    }

    let next = getNextRoleInCycle(this.state.activeRole);
    for (let i = 0; i < 3; i++) {
      if (this.state.desks[DESK_BY_ROLE[next]].microStep !== 'DONE') {
        this.state.activeRole = next;
        return false;
      }
      next = getNextRoleInCycle(next);
    }
    return false;
  }

  /** Micro-pasada 1/3: Separar SOLO por Turno en las 4 pilas de colores de la mesa activa */
  public reduceSortByTurno(chosenTurno: TurnoId, isAuto = false): ActionResult {
    if (this.state.phase !== 'PASO_1B_REDUCE') {
      return {
        ok: false,
        feedback: 'Esta acción pertenece al Paso 1B (Fase REDUCE).',
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    const role = this.state.activeRole;
    const deskId = DESK_BY_ROLE[role];
    const desk = this.state.desks[deskId];
    const year = this.getActiveYearOnDesk(deskId);

    if (!year || desk.microStep !== 'MICRO_1_TURNO') {
      return {
        ok: false,
        feedback: 'Tu mesa ya no está en Micro-pasada 1 (Separar por Turno). Sigue el cartel actual.',
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    const expectedTurno = this.findNextPendingTurnoForMicro1(deskId, year);
    if (!expectedTurno) {
      return { ok: false, feedback: 'No quedan hojas por separar en Turnos para este año.', tone: 'warning', events: [] };
    }

    if (chosenTurno !== expectedTurno) {
      this.state.stats.mistakesCount++;
      const expInfo = TURNOS[expectedTurno];
      const chosenInfo = TURNOS[chosenTurno];
      return {
        ok: false,
        feedback: `❌ El lote en mano es de ${expInfo.shortLabel}, no de ${chosenInfo.shortLabel}. Colócalo en la pila ${expInfo.colorName}.`,
        tone: 'error',
        ruleViolation: 'WRONG_TURNO',
        events: []
      };
    }

    const sheets = this.getDeskSheets(deskId, year, 'DESK_QUEUE', expectedTurno);
    for (const s of sheets) {
      s.location = { kind: 'DESK_TURNO', deskId, year, turno: expectedTurno };
    }
    desk.sortedTurnosInMicro1.push(expectedTurno);

    const tInfo = TURNOS[expectedTurno];
    const events: GameAnimationEvent[] = [
      this.createEvent(
        'FLY_STACK',
        role,
        deskId,
        `${deskId}_T${expectedTurno}`,
        sheets.length,
        tInfo.colorHex,
        `${year} ${tInfo.shortLabel}`
      )
    ];

    // Si ya se separaron los 4 Turnos de este año -> pasar a Micro-pasada 2 (Meses)
    let microAdvanceNote = '';
    if (this.findNextPendingTurnoForMicro1(deskId, year) === null) {
      desk.microStep = 'MICRO_2_MES';
      desk.activeTurnoForMes = this.findNextPendingTurnoForMicro2(deskId, year);
      microAdvanceNote = ` Año ${year} listo por Turnos → pasa a Micro-pasada 2/3 (Meses).`;
    }

    this.state.stats.turnsByRole[role]++;
    if (!isAuto) this.state.manualActionsCount++;
    this.state.turnNumber++;

    this.state.lastActionSummary = `${ROLES[role].shortName} separó ${year} · ${tInfo.shortLabel}`;
    this.pushLog(
      this.state,
      role,
      `${ROLES[role].shortName} [1B.1] separó ${sheets.length} hojas de ${year} en pila ${tInfo.shortLabel}.${microAdvanceNote}`,
      'success'
    );

    this.advanceReduceTurn();
    return {
      ok: true,
      feedback: `✅ ${ROLES[role].shortName} separó ${sheets.length} hojas (${year} · ${tInfo.shortLabel}).${microAdvanceNote} Turno de ${ROLES[this.state.activeRole].name}.`,
      tone: 'success',
      events
    };
  }

  /** Micro-pasada 2/3: Separar una pila de Turno SOLO por Mes (Ene–Dic / Ene–Nov en 2026) */
  public reduceSplitByMonth(isAuto = false): ActionResult {
    if (this.state.phase !== 'PASO_1B_REDUCE') {
      return {
        ok: false,
        feedback: 'Esta acción pertenece al Paso 1B (Fase REDUCE).',
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    const role = this.state.activeRole;
    const deskId = DESK_BY_ROLE[role];
    const desk = this.state.desks[deskId];
    const year = this.getActiveYearOnDesk(deskId);

    if (!year || desk.microStep !== 'MICRO_2_MES') {
      return {
        ok: false,
        feedback: 'Tu mesa no está en Micro-pasada 2 (Separar por Mes). Revisa el cartel de paso actual.',
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    const turno = desk.activeTurnoForMes ?? this.findNextPendingTurnoForMicro2(deskId, year);
    if (!turno) {
      return { ok: false, feedback: 'Todos los Turnos de este año ya fueron separados por Mes.', tone: 'warning', events: [] };
    }

    const sheets = this.getDeskSheets(deskId, year, 'DESK_TURNO', turno);
    const monthsPresent = new Set<string>();
    for (const s of sheets) {
      const m = s.month ?? 1;
      s.location = { kind: 'DESK_MONTH', deskId, year, turno, month: m };
      monthsPresent.add(MONTHS[m]);
    }
    desk.sortedTurnosInMicro2.push(turno);

    const tInfo = TURNOS[turno];
    const events: GameAnimationEvent[] = [
      this.createEvent(
        'FLY_STACK',
        role,
        `${deskId}_T${turno}`,
        `${deskId}_MES`,
        sheets.length,
        tInfo.colorHex,
        `Meses ${year} T${turno}`
      )
    ];

    const nextTurnoForMes = this.findNextPendingTurnoForMicro2(deskId, year);
    let microAdvanceNote = '';
    if (nextTurnoForMes) {
      desk.activeTurnoForMes = nextTurnoForMes;
    } else {
      desk.activeTurnoForMes = null;
      desk.microStep = 'MICRO_3_SELLAR';
      const firstSealTurno = this.findNextPendingTurnoForMicro3(deskId, year);
      desk.activeTurnoForSeal = firstSealTurno;
      desk.pendingCardstockAdded = false;
      desk.pendingDuplicateGroupId = firstSealTurno
        ? this.findUnflaggedDuplicateGroup(
            this.getDeskSheets(deskId, year, 'DESK_MONTH', firstSealTurno)
          )
        : null;
      microAdvanceNote = ` ¡Todos los Turnos de ${year} separados por Mes! Pasa a Micro-pasada 3/3 (Cartulina y Sellar en Verde).`;
    }

    this.state.stats.turnsByRole[role]++;
    if (!isAuto) this.state.manualActionsCount++;
    this.state.turnNumber++;

    this.state.lastActionSummary = `${ROLES[role].shortName} dividió ${year} · ${tInfo.shortLabel} por Mes`;
    this.pushLog(
      this.state,
      role,
      `${ROLES[role].shortName} [1B.2] separó ${year} ${tInfo.shortLabel} (${sheets.length} hojas) por Mes: ${Array.from(monthsPresent).join(', ')}.${microAdvanceNote}`,
      'success'
    );

    this.advanceReduceTurn();
    return {
      ok: true,
      feedback: `✅ ${ROLES[role].shortName} separó ${year} ${tInfo.shortLabel} en meses (${Array.from(monthsPresent).join(', ')}).${microAdvanceNote} Turno de ${ROLES[this.state.activeRole].name}.`,
      tone: 'success',
      events
    };
  }

  /** Micro-pasada 3/3 (sub-paso duplicado): Marcar sospecha con Post-it Rojo "POSIBLE DUP." sin destruir ni fusionar */
  public resolveDuplicateAction(
    action: 'FLAG_POST_IT' | 'DISCARD_ONE' | 'MERGE',
    isAuto = false
  ): ActionResult {
    if (this.state.phase !== 'PASO_1B_REDUCE') {
      return {
        ok: false,
        feedback: 'No hay ningún duplicado pendiente en esta fase.',
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    const role = this.state.activeRole;
    const deskId = DESK_BY_ROLE[role];
    const desk = this.state.desks[deskId];

    if (desk.microStep !== 'MICRO_3_SELLAR' || !desk.pendingDuplicateGroupId) {
      return {
        ok: false,
        feedback: 'No hay sospecha de duplicado pendiente en el lote actual.',
        tone: 'info',
        events: []
      };
    }

    if (action === 'DISCARD_ONE') {
      this.state.stats.mistakesCount++;
      const msg = '🚫 PROTOCOLO DE DUPLICADOS: Prohibido destruir o botar hojas clínicas físicas. Conserva ambos folios y pega un Post-it Rojo "POSIBLE DUP.".';
      this.pushLog(this.state, role, msg, 'error');
      return {
        ok: false,
        feedback: msg,
        tone: 'error',
        ruleViolation: 'DUPLICATE_PROTOCOL',
        events: []
      };
    }

    if (action === 'MERGE') {
      this.state.stats.mistakesCount++;
      const msg = '🚫 PROTOCOLO DE DUPLICADOS: Prohibido fusionar o engrapar dos expedientes en mesa. Solo marca con Post-it Rojo "POSIBLE DUP." para revisión posterior.';
      this.pushLog(this.state, role, msg, 'error');
      return {
        ok: false,
        feedback: msg,
        tone: 'error',
        ruleViolation: 'DUPLICATE_PROTOCOL',
        events: []
      };
    }

    const groupId = desk.pendingDuplicateGroupId;
    const flagged: SheetRecord[] = [];
    for (const sid of this.state.sheetOrder) {
      const s = this.state.sheets[sid];
      if (s.duplicateGroupId === groupId) {
        s.duplicateFlagged = true;
        flagged.push(s);
      }
    }
    desk.pendingDuplicateGroupId = null;
    if (!isAuto) this.state.manualActionsCount++;

    const events: GameAnimationEvent[] = [
      this.createEvent('POST_IT', role, deskId, deskId, flagged.length, '#ef4444', 'POSIBLE DUP.')
    ];

    const expCode = flagged[0]?.expCode ?? groupId;
    this.state.lastActionSummary = `${ROLES[role].shortName} pegó Post-it "POSIBLE DUP."`;
    this.pushLog(
      this.state,
      role,
      `📌 ${ROLES[role].shortName} pegó Post-it Rojo "POSIBLE DUP." en los ${flagged.length} folios de ${expCode} (ambos conservados intactos).`,
      'duplicate'
    );

    return {
      ok: true,
      feedback: `📌 ¡Correcto! Post-it Rojo "POSIBLE DUP." pegado en ${expCode} sin destruir ni fusionar folios. Ahora añade la cartulina del Turno.`,
      tone: 'duplicate',
      events
    };
  }

  /** Micro-pasada 3/3 (sub-paso cartulina): Añadir separador de cartulina del color del turno */
  public addTurnoCardstock(isAuto = false): ActionResult {
    if (this.state.phase !== 'PASO_1B_REDUCE') {
      return { ok: false, feedback: 'Solo se añade cartulina durante la Fase REDUCE.', tone: 'warning', events: [] };
    }

    const role = this.state.activeRole;
    const deskId = DESK_BY_ROLE[role];
    const desk = this.state.desks[deskId];
    const year = this.getActiveYearOnDesk(deskId);

    if (!year || desk.microStep !== 'MICRO_3_SELLAR' || !desk.activeTurnoForSeal) {
      return { ok: false, feedback: 'Tu mesa aún no está lista para colocar cartulina.', tone: 'warning', events: [] };
    }

    if (desk.pendingDuplicateGroupId) {
      return {
        ok: false,
        feedback: '⚠️ Primero pega el Post-it Rojo "POSIBLE DUP." en los folios sospechosos de duplicado.',
        tone: 'warning',
        ruleViolation: 'DUPLICATE_PROTOCOL',
        events: []
      };
    }

    if (desk.pendingCardstockAdded) {
      const targetCode = getTargetCubicleCode(year, desk.activeTurnoForSeal);
      return {
        ok: true,
        feedback: `La cartulina ya está colocada. Haz clic en el cubículo Verde ${targetCode} para sellar el bloque.`,
        tone: 'info',
        events: []
      };
    }

    const turno = desk.activeTurnoForSeal;
    const sheets = this.getDeskSheets(deskId, year, 'DESK_MONTH', turno);
    for (const s of sheets) {
      s.hasCardstockDivider = true;
    }
    desk.pendingCardstockAdded = true;
    if (!isAuto) this.state.manualActionsCount++;

    const tInfo = TURNOS[turno];
    const targetCode = getTargetCubicleCode(year, turno);
    this.state.lastActionSummary = `${ROLES[role].shortName} puso cartulina ${tInfo.colorName}`;
    return {
      ok: true,
      feedback: `🗂️ Cartulina ${tInfo.colorName.toUpperCase()} añadida al montón ordenado (${year} · ${tInfo.shortLabel}). Ahora guárdalo en el cubículo VERDE ${targetCode}.`,
      tone: 'success',
      events: []
    };
  }

  /** Micro-pasada 3/3 (sellado final del turno): Guardar en el cubículo VERDE con código E#-F# */
  public sealBundleInGreenCubicle(cubicleCode: string, isAuto = false): ActionResult {
    if (this.state.phase !== 'PASO_1B_REDUCE') {
      return {
        ok: false,
        feedback: 'El sellado en cubículos Verdes ocurre durante el Paso 1B (Fase REDUCE).',
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    const role = this.state.activeRole;
    const deskId = DESK_BY_ROLE[role];
    const desk = this.state.desks[deskId];
    const year = this.getActiveYearOnDesk(deskId);

    if (!year || desk.microStep !== 'MICRO_3_SELLAR' || !desk.activeTurnoForSeal) {
      return {
        ok: false,
        feedback: 'Completa primero las Micro-pasadas 1 y 2 antes de guardar en un cubículo Verde.',
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    if (desk.pendingDuplicateGroupId) {
      return {
        ok: false,
        feedback: '⚠️ Antes de guardar en el estante Verde, pega el Post-it Rojo "POSIBLE DUP." en la sospecha de duplicado.',
        tone: 'warning',
        ruleViolation: 'DUPLICATE_PROTOCOL',
        events: []
      };
    }

    if (!desk.pendingCardstockAdded) {
      return {
        ok: false,
        feedback: `⚠️ Primero añade la cartulina ${TURNOS[desk.activeTurnoForSeal].colorName} del Turno antes de guardar en el estante Verde.`,
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    const turno = desk.activeTurnoForSeal;
    const expectedCode = getTargetCubicleCode(year, turno);
    if (cubicleCode !== expectedCode) {
      this.state.stats.mistakesCount++;
      return {
        ok: false,
        feedback: `❌ Año ${year} · ${TURNOS[turno].shortLabel} corresponde al cubículo VERDE ${expectedCode} (no a ${cubicleCode}).`,
        tone: 'error',
        ruleViolation: 'WRONG_CUBICLE',
        events: []
      };
    }

    const sheets = this.getDeskSheets(deskId, year, 'DESK_MONTH', turno).sort((a, b) => {
      const ma = a.month ?? 99;
      const mb = b.month ?? 99;
      return ma !== mb ? ma - mb : a.folioNumber - b.folioNumber;
    });

    const cubicle = this.state.cubicles[expectedCode];
    cubicle.zone = 'GREEN';
    cubicle.cardstockColor = TURNOS[turno].colorHex;
    for (const s of sheets) {
      s.location = { kind: 'GREEN_CUBICLE', cubicleCode: expectedCode };
      cubicle.sealedSheetIds.push(s.id);
      if (s.duplicateFlagged) {
        cubicle.hasDuplicatePostIt = true;
      }
    }

    desk.sealedTurnos.push(turno);
    desk.pendingCardstockAdded = false;

    const events: GameAnimationEvent[] = [
      this.createEvent(
        'SEAL_CUBICLE',
        role,
        deskId,
        expectedCode,
        sheets.length,
        TURNOS[turno].colorHex,
        `${expectedCode} · ${year} T${turno}`
      )
    ];

    // Siguiente Turno / siguiente Año / o DONE en esta mesa
    const nextSealTurno = this.findNextPendingTurnoForMicro3(deskId, year);
    let deskNote = '';
    if (nextSealTurno) {
      desk.activeTurnoForSeal = nextSealTurno;
      desk.pendingDuplicateGroupId = this.findUnflaggedDuplicateGroup(
        this.getDeskSheets(deskId, year, 'DESK_MONTH', nextSealTurno)
      );
    } else {
      desk.activeTurnoForSeal = null;
      desk.pendingDuplicateGroupId = null;
      if (desk.activeYearIndex + 1 < desk.years.length) {
        desk.activeYearIndex++;
        desk.microStep = 'MICRO_1_TURNO';
        desk.sortedTurnosInMicro1 = [];
        desk.sortedTurnosInMicro2 = [];
        desk.sealedTurnos = [];
        deskNote = ` ¡Año ${year} sellado completo! Siguiente en mesa: ${desk.years[desk.activeYearIndex]}.`;
      } else {
        desk.microStep = 'DONE';
        deskNote = ` 🏆 ¡${ROLES[role].shortName} terminó todos sus años (${desk.years.join(', ')})!`;
      }
    }

    this.state.stats.turnsByRole[role]++;
    if (!isAuto) this.state.manualActionsCount++;
    this.state.turnNumber++;

    this.state.lastActionSummary = `${ROLES[role].shortName} selló ${year} T${turno} en ${expectedCode}`;
    this.pushLog(
      this.state,
      role,
      `🟢 ${ROLES[role].shortName} [1B.3] selló ${sheets.length} hojas (${year} · ${TURNOS[turno].shortLabel}) en cubículo VERDE ${expectedCode}.${deskNote}`,
      'success'
    );

    const movedToFinal = this.advanceReduceTurn();
    if (movedToFinal) {
      const progress = this.getProgress();
      return {
        ok: true,
        feedback: `🟢 ¡Cubículo ${expectedCode} sellado y las ${progress.greenSealed} hojas válidas (2020–2026) completas! Turno final de José Sócola (Líder) para resguardar las ${progress.rarasPending} hojas ! RARAS.`,
        tone: 'success',
        events
      };
    }

    return {
      ok: true,
      feedback: `🟢 ${ROLES[role].shortName} selló ${expectedCode} (${sheets.length} hojas con cartulina ${TURNOS[turno].colorName}).${deskNote} Turno de ${ROLES[this.state.activeRole].name}.`,
      tone: 'success',
      events
    };
  }

  // =========================================================================
  // CIERRE — RESGUARDAR ! RARAS SEPARADAS PARA REVISIÓN
  // =========================================================================

  public sealRarasForReview(cubicleCode = RARAS_REVIEW_CUBICLE, isAuto = false): ActionResult {
    if (this.state.phase !== 'PASO_FINAL_RARAS') {
      return {
        ok: false,
        feedback: 'Las hojas ! RARAS se resguardan al cerrar la Fase REDUCE.',
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    if (cubicleCode !== RARAS_REVIEW_CUBICLE) {
      this.state.stats.mistakesCount++;
      return {
        ok: false,
        feedback: `❌ Las hojas ! RARAS NO se mezclan en cubículos de años válidos (${cubicleCode}). Guárdalas en la bandeja separada ${RARAS_REVIEW_CUBICLE}.`,
        tone: 'error',
        ruleViolation: 'WRONG_CUBICLE',
        events: []
      };
    }

    const raras = [...this.state.yellowBoxes.RARAS];
    const cub = this.state.cubicles[RARAS_REVIEW_CUBICLE];
    cub.zone = 'RARAS_REVIEW';
    for (const sid of raras) {
      this.state.sheets[sid].location = { kind: 'RARAS_REVIEW', cubicleCode: RARAS_REVIEW_CUBICLE };
      cub.sealedSheetIds.push(sid);
      this.state.rarasReviewIds.push(sid);
    }
    this.state.yellowBoxes.RARAS = [];

    this.state.stats.turnsByRole.C++;
    if (!isAuto) this.state.manualActionsCount++;
    this.state.turnNumber++;
    this.state.phase = 'COMPLETADO';

    const events: GameAnimationEvent[] = [
      this.createEvent(
        'SEAL_CUBICLE',
        'C',
        'YELLOW_RARAS',
        RARAS_REVIEW_CUBICLE,
        raras.length,
        '#f59e0b',
        `! RARAS (${raras.length})`
      )
    ];

    const progress = this.getProgress();
    const processed = progress.greenSealed + progress.rarasSealed;
    this.state.lastActionSummary = `José guardó ${progress.rarasSealed} ! RARAS en ${RARAS_REVIEW_CUBICLE}`;
    this.pushLog(
      this.state,
      'C',
      `🏁 José Sócola (Líder) resguardó las ${progress.rarasSealed} hojas ! RARAS en ${RARAS_REVIEW_CUBICLE}. ¡${processed}/${progress.total} hojas organizadas y auditadas!`,
      'success'
    );

    return {
      ok: true,
      feedback: `🏁 ¡Misión cumplida! ${progress.greenSealed} hojas selladas en cubículos Verdes (E1-F1..E7-F4) y ${progress.rarasSealed} hojas ! RARAS separadas en ${RARAS_REVIEW_CUBICLE} para revisión.`,
      tone: 'success',
      events
    };
  }

  // =========================================================================
  // MODO OPCIONAL DE PASO RÁPIDO (EVITA TEDIO EN LAS ÚLTIMAS HOJAS DE LAS 100)
  // =========================================================================

  /**
   * Ejecuta 1 ronda rápida (hasta 3 turnos: A → B → C) usando exactamente las mismas reglas.
   * Si aparece una sospecha de duplicado sin resolver (y stopOnDuplicate=true), se detiene
   * para que el jugador pegue el Post-it Rojo "POSIBLE DUP." manualmente.
   */
  public fastForwardOneRound(stopOnDuplicate = true): ActionResult {
    if (this.state.phase === 'COMPLETADO') {
      return { ok: false, feedback: 'La simulación ya está completada al 100 %.', tone: 'info', events: [] };
    }

    if (this.state.phase === 'PASO_0_SEMAFORO') {
      const next: SemaforoTarget = !this.state.semaforoTagged.ROJO
        ? 'ROJO'
        : !this.state.semaforoTagged.AMARILLO
          ? 'AMARILLO'
          : 'VERDE';
      return this.tagSemaforoZone(next, true);
    }

    if (this.state.phase === 'PASO_FINAL_RARAS') {
      return this.sealRarasForReview(RARAS_REVIEW_CUBICLE, true);
    }

    const allEvents: GameAnimationEvent[] = [];
    const startPhase = this.state.phase;
    let stepsDone = 0;

    for (let i = 0; i < 3; i++) {
      if (this.state.phase !== startPhase) break;

      if (this.state.phase === 'PASO_1A_MAP') {
        const res = this.executeSingleAutoMapTurn();
        if (!res.ok) break;
        allEvents.push(...res.events);
        stepsDone++;
      } else if (this.state.phase === 'PASO_1B_REDUCE') {
        const prompt = this.getCurrentReducePrompt();
        if (!prompt) break;
        if (stopOnDuplicate && prompt.microStep === 'MICRO_3_SELLAR' && prompt.duplicatePair.length > 0) {
          return {
            ok: stepsDone > 0,
            feedback:
              stepsDone > 0
                ? `⚡ Paso rápido avanzó ${stepsDone} turno(s) y se detuvo: ¡hay una sospecha de duplicado (${prompt.duplicatePair[0].expCode}) que requiere tu Post-it Rojo!`
                : `⚠️ Detenido por sospecha de duplicado (${prompt.duplicatePair[0].expCode}). Pega el Post-it Rojo "POSIBLE DUP." antes de continuar.`,
            tone: 'duplicate',
            events: allEvents
          };
        }
        const res = this.executeSingleAutoReduceTurn();
        if (!res.ok) break;
        allEvents.push(...res.events);
        stepsDone++;
      }
    }

    return {
      ok: stepsDone > 0,
      feedback:
        this.state.phase !== startPhase
          ? `⚡ Paso rápido completó ${stepsDone} turno(s) y avanzó a la siguiente fase (${this.getSignboard().phaseCode}).`
          : `⚡ Paso rápido ejecutó ${stepsDone} turno(s) rotando A → B → C. Ahora le toca a ${ROLES[this.state.activeRole].name}.`,
      tone: 'info',
      events: allEvents
    };
  }

  /** Completa el resto de la fase actual (MAP o REDUCE) aplicando rigurosamente todas las reglas */
  public completeCurrentPhase(): ActionResult {
    const startPhase = this.state.phase;
    if (startPhase === 'COMPLETADO') {
      return { ok: false, feedback: 'La simulación ya terminó.', tone: 'info', events: [] };
    }

    const collectedEvents: GameAnimationEvent[] = [];
    let guard = 0;
    let turnsRun = 0;

    while (this.state.phase === startPhase && guard < 250) {
      guard++;
      let res: ActionResult;
      if (startPhase === 'PASO_0_SEMAFORO') {
        res = this.fastForwardOneRound(false);
      } else if (startPhase === 'PASO_1A_MAP') {
        res = this.executeSingleAutoMapTurn();
      } else if (startPhase === 'PASO_1B_REDUCE') {
        res = this.executeSingleAutoReduceTurn();
      } else {
        res = this.sealRarasForReview(RARAS_REVIEW_CUBICLE, true);
      }
      if (!res.ok) break;
      turnsRun++;
      // Limitar eventos simultáneos para no saturar animaciones 3D
      if (collectedEvents.length < 18) {
        collectedEvents.push(...res.events);
      }
    }

    return {
      ok: turnsRun > 0,
      feedback: `⏩ Fase acelerada (${turnsRun} turnos ejecutados siguiendo A → B → C). Ahora en: ${this.getSignboard().phaseCode}.`,
      tone: 'success',
      events: collectedEvents
    };
  }

  private executeSingleAutoMapTurn(): ActionResult {
    const events: GameAnimationEvent[] = [];

    if (this.state.mapHand.kind === 'NONE') {
      const nonEmpty = this.getNonEmptyRedSources();
      if (nonEmpty.length === 0) {
        return { ok: false, feedback: 'No quedan fuentes Rojas.', tone: 'info', events };
      }
      // Preferir fuentes normales primero si hay, o la recomendada del rol
      const rec = this.getRecommendedRedSourceId(this.state.activeRole) ?? nonEmpty[0];
      const pickRes = this.pickFromRedSource(rec);
      if (!pickRes.ok) return pickRes;
    }

    const hand = this.state.mapHand;
    if (hand.kind === 'SINGLE_SHEET') {
      const sheet = this.state.sheets[hand.sheetId];
      const key: YellowBoxKey = sheet.isRare ? 'RARAS' : (String(sheet.year) as YellowBoxKey);
      return this.depositMapToYellowBox(key, true);
    }

    if (hand.kind === 'TIMSORT_BLOCK') {
      // Extraer todos los colados y mover bloque entero en el mismo turno
      while (this.state.mapHand.kind === 'TIMSORT_BLOCK') {
        const cur = this.state.mapHand;
        if (cur.extractedIntruderIds.length < cur.intruderIds.length) {
          const intr = this.state.sheets[cur.intruderIds[cur.extractedIntruderIds.length]];
          const key: YellowBoxKey = intr.isRare ? 'RARAS' : (String(intr.year) as YellowBoxKey);
          const r = this.depositMapToYellowBox(key, true);
          events.push(...r.events);
          if (!r.ok) return r;
        } else {
          const r = this.depositMapToYellowBox(String(cur.majorityYear) as YellowBoxKey, true);
          events.push(...r.events);
          return { ...r, events };
        }
      }
    }

    return { ok: true, feedback: 'Turno MAP automático ejecutado.', tone: 'info', events };
  }

  private executeSingleAutoReduceTurn(): ActionResult {
    const prompt = this.getCurrentReducePrompt();
    if (!prompt) {
      return { ok: false, feedback: 'No hay acciones pendientes en Fase REDUCE.', tone: 'info', events: [] };
    }

    if (prompt.microStep === 'MICRO_1_TURNO') {
      return this.reduceSortByTurno(prompt.turnoInHand!, true);
    }

    if (prompt.microStep === 'MICRO_2_MES') {
      return this.reduceSplitByMonth(true);
    }

    if (prompt.microStep === 'MICRO_3_SELLAR') {
      const events: GameAnimationEvent[] = [];
      if (prompt.duplicatePair.length > 0) {
        const dupRes = this.resolveDuplicateAction('FLAG_POST_IT', true);
        events.push(...dupRes.events);
        if (!dupRes.ok) return dupRes;
      }
      if (!this.getActiveDesk().pendingCardstockAdded) {
        const cardRes = this.addTurnoCardstock(true);
        events.push(...cardRes.events);
        if (!cardRes.ok) return cardRes;
      }
      const sealRes = this.sealBundleInGreenCubicle(prompt.targetCubicleCode!, true);
      return { ...sealRes, events: [...events, ...sealRes.events] };
    }

    return { ok: false, feedback: 'Mesa ya terminada.', tone: 'info', events: [] };
  }
}
