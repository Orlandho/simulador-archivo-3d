import {
  clampSheetCount,
  DEFAULT_SHEET_COUNT,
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

  constructor(seed = 202611, sheetCount = DEFAULT_SHEET_COUNT) {
    this.state = this.createInitialState(seed, sheetCount);
  }

  private createInitialState(seed: number, requestedSheetCount: number): GameState {
    const safeCount = clampSheetCount(requestedSheetCount);
    const scenario = generateScenario(seed, safeCount);
    const yellowBoxes = Object.fromEntries(
      YELLOW_BOX_KEYS.map((key) => [key, [] as string[]])
    ) as Record<YellowBoxKey, string[]>;

    const state: GameState = {
      seed,
      configuredSheetCount: scenario.configuredSheetCount,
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
      `Inicio de jornada: ${scenario.sheetOrder.length} historias clínicas simuladas por ordenar hasta los estantes definitivos (Columna = Año, Fila = Turno, Meses Ene → Dic).`,
      'info'
    );

    return state;
  }

  public reset(seed = this.state.seed, sheetCount = this.state.configuredSheetCount): void {
    this.state = this.createInitialState(seed, sheetCount);
  }

  public getConfiguredSheetCount(): number {
    return this.state.configuredSheetCount;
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

  public getDuplicateGroupSheets(groupId: string): SheetRecord[] {
    const list: SheetRecord[] = [];
    for (const sid of this.state.sheetOrder) {
      const s = this.state.sheets[sid];
      if (s.duplicateGroupId === groupId) {
        list.push(s);
      }
    }
    return list.sort((a, b) => {
      const ya = a.year ?? 0;
      const yb = b.year ?? 0;
      if (ya !== yb) return ya - yb;
      const ta = a.turno ?? 0;
      const tb = b.turno ?? 0;
      if (ta !== tb) return ta - tb;
      const ma = a.month ?? 99;
      const mb = b.month ?? 99;
      return ma !== mb ? ma - mb : a.folioNumber - b.folioNumber;
    });
  }

  private formatDuplicateTurnosSummary(sheets: SheetRecord[]): string {
    const distinctTurnos = Array.from(
      new Set(sheets.map((s) => s.turno).filter((t): t is TurnoId => t !== null))
    ).sort((a, b) => a - b);
    if (distinctTurnos.length === 0) return 'distintos turnos';
    const labels = distinctTurnos.map((t) => `T${t}`);
    if (labels.length === 1) return labels[0];
    return `${labels.slice(0, -1).join(', ')} y ${labels[labels.length - 1]}`;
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
      // Incluir todos los folios del mismo paciente a través de sus turnos distintos (2 o más médicos)
      const duplicatePair = dupGroup ? this.getDuplicateGroupSheets(dupGroup) : [];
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

    const timsortBlocksTotal = this.state.redSourceOrder.filter((id) => {
      const src = this.state.redSources[id];
      return src.timsortMajorityYear !== undefined && (src.sheetIds.length > 0 || src.timsortUsed);
    }).length;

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
          phaseCode: 'Paso 0',
          phaseTitle: 'Semáforo de zonas',
          currentStepLabel: 'Paso 0.1 · Etiquetar zona roja (sin auditar)',
          whatToDoNow: `Turno de ${roleInfo.name} (Rol A): selecciona las cajas del suelo o los estantes con papel para marcar la zona roja.`,
          nextStepLabel: 'Paso 0.2 · Felix (Rol B) marca la zona amarilla (8 cajas centrales y 3 mesas)',
          cycleRepeats: true,
          cycleBadgeText: 'Ciclo Paso 0 (A → B → C)',
          cycleDetail: 'Faltan 3 zonas del semáforo por marcar antes de mover folios.',
          activeRole: role,
          nextRole,
          microStepIndex: null,
          microStepTitle: null
        };
      }
      if (!AMARILLO) {
        return {
          phaseCode: 'Paso 0',
          phaseTitle: 'Semáforo de zonas',
          currentStepLabel: 'Paso 0.2 · Etiquetar zona amarilla (en tránsito)',
          whatToDoNow: `Turno de ${roleInfo.name} (Rol B): selecciona las 8 cajas centrales (2020–2026 y ! RARAS) para marcar la zona amarilla.`,
          nextStepLabel: 'Paso 0.3 · José (Rol C) marca los cubículos vacíos como zona verde',
          cycleRepeats: true,
          cycleBadgeText: 'Ciclo Paso 0 (A → B → C)',
          cycleDetail: 'Faltan 2 zonas por marcar (amarilla y verde).',
          activeRole: role,
          nextRole,
          microStepIndex: null,
          microStepTitle: null
        };
      }
      return {
        phaseCode: 'Paso 0',
        phaseTitle: 'Semáforo de zonas',
        currentStepLabel: 'Paso 0.3 · Sellar zona verde inicial',
        whatToDoNow: `Turno de ${roleInfo.name} (Rol C · Líder): selecciona los cubículos vacíos para declararlos zona verde limpia.`,
        nextStepLabel: 'Paso 1A · Fase MAP (separar solo por año en 8 cajas amarillas)',
        cycleRepeats: false,
        cycleBadgeText: 'Última acción de Paso 0 · Avanza a MAP',
        cycleDetail: 'Al marcar verde termina el Paso 0 y comienza el ciclo A → B → C de Fase MAP.',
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
      let cycleBadgeText = 'El ciclo se repite (A → B → C)';
      let cycleDetail = `Se rota A → B → C hasta vaciar los ${redRemaining} folios rojos restantes.`;

      if (hand.kind === 'NONE') {
        const recId = this.getRecommendedRedSourceId(role);
        const recSource = recId ? this.state.redSources[recId] : null;
        const timsortHint =
          recSource?.timsortMajorityYear && !recSource.timsortUsed
            ? ' (contiene bloque semiordenado para atajo Timsort)'
            : '';
        whatToDoNow = `Turno de ${roleInfo.name} (Rol ${role}): elige una fuente roja libre (sugerida: ${recSource?.label ?? 'cualquiera'})${timsortHint} y lee solo el año.`;
        if (redRemaining <= 1) {
          nextStepLabel = 'Depositar este último folio en su caja amarilla para avanzar a Paso 1B · REDUCE';
          cycleBadgeText = 'Último folio rojo · Toma y deposita';
          cycleDetail = 'Al clasificar este último folio se reparten los 7 años entre las 3 mesas.';
        } else {
          nextStepLabel = `Depositar por año y pasar el turno a ${ROLES[afterTurnRole].name} (Rol ${afterTurnRole})`;
        }
      } else if (hand.kind === 'SINGLE_SHEET') {
        const sheet = this.state.sheets[hand.sheetId];
        const targetLabel = sheet.isRare ? '! RARAS' : String(sheet.year);
        whatToDoNow = `Turno de ${roleInfo.name} (Rol ${role}): folio #${String(sheet.folioNumber).padStart(3, '0')} (${sheet.yearDisplay}). Déjalo en la caja amarilla "${targetLabel}".`;
        isLastAction = redRemaining <= 1;
        nextStepLabel = isLastAction
          ? 'Paso 1B · Fase REDUCE (repartir cajas a 3 mesas independientes: 2020–21 / 2022–23 / 2024–26)'
          : `Siguiente turno: ${ROLES[afterTurnRole].name} (Rol ${afterTurnRole}) continúa con otra fuente roja`;
        if (isLastAction) {
          cycleBadgeText = 'Última acción de MAP · Avanza a REDUCE';
          cycleDetail = 'Al vaciar este último folio rojo se distribuyen los 7 años a las 3 mesas.';
        }
      } else {
        const nextIdx = hand.extractedIntruderIds.length;
        const remIntrudersAfter = hand.intruderIds.length - (nextIdx + 1);
        const isFinalRedBlock = redRemaining <= hand.bulkSheetIds.length + (hand.intruderIds.length - nextIdx);
        if (nextIdx < hand.intruderIds.length) {
          const intruder = this.state.sheets[hand.intruderIds[nextIdx]];
          const targetLabel = intruder.isRare ? '! RARAS' : String(intruder.year);
          whatToDoNow = `Atajo Timsort (${roleInfo.shortName}): saca primero el colado folio #${String(intruder.folioNumber).padStart(3, '0')} (${intruder.yearDisplay}) hacia la caja "${targetLabel}" (${nextIdx + 1}/${hand.intruderIds.length}).`;
          nextStepLabel =
            remIntrudersAfter > 0
              ? `Sigue ${roleInfo.shortName} (mismo turno Timsort): sacar colado ${nextIdx + 2}/${hand.intruderIds.length} y luego mover el bloque de ${hand.bulkSheetIds.length} hojas (${hand.majorityYear})`
              : `Sigue ${roleInfo.shortName} (mismo turno Timsort): mover bloque entero de ${hand.bulkSheetIds.length} hojas (${hand.majorityYear}) en un solo paso`;
          cycleDetail = isFinalRedBlock
            ? `Termina este bloque Timsort con ${roleInfo.shortName} para vaciar la última fuente roja y pasar a REDUCE.`
            : `Completa el bloque Timsort en el turno de ${roleInfo.shortName}; luego rota a ${ROLES[afterTurnRole].name} (Rol ${afterTurnRole}).`;
        } else {
          whatToDoNow = `Atajo Timsort (${roleInfo.shortName}): sin colados pendientes. Deposita el bloque completo de ${hand.bulkSheetIds.length} hojas (${hand.majorityYear}) en la caja "${hand.majorityYear}".`;
          isLastAction = redRemaining <= hand.bulkSheetIds.length;
          nextStepLabel = isLastAction
            ? 'Paso 1B · Fase REDUCE (repartir cajas a 3 mesas independientes: 2020–21 / 2022–23 / 2024–26)'
            : `Siguiente turno: ${ROLES[afterTurnRole].name} (Rol ${afterTurnRole}) continúa con otra fuente roja`;
          if (isLastAction) {
            cycleBadgeText = 'Última acción de MAP · Avanza a REDUCE';
            cycleDetail = 'Al mover este último bloque rojo se distribuyen los 7 años a las 3 mesas.';
          }
        }
      }

      return {
        phaseCode: 'Paso 1A · MAP',
        phaseTitle: 'Clasificación por año en paralelo',
        currentStepLabel: `Paso 1A · Vaciar fuentes rojas hacia cajas amarillas (quedan ${redRemaining} hojas en ${sourcesLeft} fuentes)`,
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
      let microStepTitle = 'Micro-pasada 1/3 · Separar por turno';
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
          microStepTitle = 'Micro-pasada 1/3 · Separar por turno (4 colores)';
          const tInfo = TURNOS[prompt.turnoInHand!];
          const remainingMicro1 = TURNO_ORDER.filter(
            (t) =>
              !desk.sortedTurnosInMicro1.includes(t) &&
              this.getDeskSheets(prompt.deskId, prompt.year, 'DESK_QUEUE', t).length > 0
          ).length;
          currentStepLabel = `Paso 1B.1 · ${roleInfo.deskLabel} · Año ${prompt.year} · Separar por turno`;
          whatToDoNow = `Turno de ${roleInfo.name} (Rol ${role}): coloca el lote de ${prompt.sheets.length} hojas (${prompt.year} · ${tInfo.shortLabel}) en la pila ${tInfo.colorName.toLowerCase()} de tu mesa.`;
          nextStepLabel =
            remainingMicro1 <= 1
              ? `${nextTurnSummary} · Tu mesa pasa luego a Micro-pasada 2/3 (Meses)`
              : `${nextTurnSummary} · Quedan ${remainingMicro1 - 1} turno(s) de ${prompt.year} en tu mesa`;
        } else if (prompt.microStep === 'MICRO_2_MES') {
          microStepIndex = 2;
          microStepTitle = 'Micro-pasada 2/3 · Separar por mes';
          const tInfo = TURNOS[prompt.activeTurno!];
          const maxMonthNote = prompt.year === 2026 ? 'Ene–Nov' : 'Ene–Dic';
          const remainingMicro2 = TURNO_ORDER.filter(
            (t) =>
              !desk.sortedTurnosInMicro2.includes(t) &&
              this.getDeskSheets(prompt.deskId, prompt.year, 'DESK_TURNO', t).length > 0
          ).length;
          currentStepLabel = `Paso 1B.2 · ${roleInfo.deskLabel} · Año ${prompt.year} · ${tInfo.shortLabel} por meses (${maxMonthNote})`;
          whatToDoNow = `Turno de ${roleInfo.name} (Rol ${role}): divide la pila ${tInfo.shortLabel} (${prompt.sheets.length} hojas de ${prompt.year}) por mes (${maxMonthNote}).`;
          nextStepLabel =
            remainingMicro2 <= 1
              ? `${nextTurnSummary} · Tu mesa pasa luego a Micro-pasada 3/3 (Cartulina y sellado)`
              : `${nextTurnSummary} · Faltan ${remainingMicro2 - 1} pila(s) por dividir en meses`;
        } else if (prompt.microStep === 'MICRO_3_SELLAR') {
          microStepIndex = 3;
          microStepTitle = 'Micro-pasada 3/3 · Cartulina y cubículo verde';
          const tInfo = TURNOS[prompt.activeTurno!];
          currentStepLabel = `Paso 1B.3 · ${roleInfo.deskLabel} · Sellar ${prompt.year} ${tInfo.shortLabel} en ${prompt.targetCubicleCode}`;
          if (prompt.duplicatePair.length > 0) {
            const patientCode = prompt.duplicatePair[0].patientCode;
            const turnosSummary = this.formatDuplicateTurnosSummary(prompt.duplicatePair);
            whatToDoNow = `Duplicado entre turnos (${patientCode}): el mismo paciente aparece en distintos turnos/médicos (${turnosSummary}). Según la clínica, pega el post-it rojo "POSIBLE DUP." y conserva todos los folios.`;
            nextStepLabel = `Sigue ${roleInfo.shortName}: añadir cartulina ${tInfo.colorName.toLowerCase()} y archivar en estante ${prompt.targetCubicleCode}`;
          } else if (!prompt.cardstockAdded) {
            const monthSpan = prompt.year === 2026 ? 'Ene a Nov' : 'Ene a Dic';
            whatToDoNow = `Turno de ${roleInfo.name} (Rol ${role}): montón ordenado de ${monthSpan} listo. Coloca la cartulina ${tInfo.colorName.toLowerCase()} (${tInfo.shortLabel}) como separador.`;
            nextStepLabel = `Sigue ${roleInfo.shortName}: guardar definitivamente en estante verde ${prompt.targetCubicleCode}`;
          } else {
            const monthArrow = prompt.year === 2026 ? 'Ene → Nov' : 'Ene → Dic';
            whatToDoNow = `Turno de ${roleInfo.name} (Rol ${role}): cartulina lista. Guarda el lote en el estante definitivo ${prompt.targetCubicleCode} (Columna ${prompt.year}, Fila T${prompt.activeTurno}, ${monthArrow}).`;
            nextStepLabel = isLastSeal
              ? `Cierre · José (Líder) guarda los ${progress.rarasTotal} folios ! RARAS en la bandeja ${RARAS_REVIEW_CUBICLE}`
              : nextTurnSummary;
          }
        }
      }

      let cycleRepeats = true;
      let cycleBadgeText = 'El ciclo se repite (A → B → C)';
      let cycleDetail = `Faltan ${remainingToSeal} hojas en mesa por sellar en cubículos verdes.`;

      if (isLastSeal) {
        cycleRepeats = false;
        cycleBadgeText = 'Último sellado · Avanza a ! RARAS';
        cycleDetail = `Con este cubículo quedan selladas las ${progress.validTotal} hojas válidas (2020–2026).`;
      } else if (isFinalBundle) {
        cycleRepeats = false;
        cycleBadgeText = 'Último bloque de REDUCE';
        cycleDetail = `Queda este bloque final (${remainingToSeal} hojas) antes de cerrar ! RARAS.`;
      } else if (activeRemainingRoles.length === 1) {
        const onlyRole = activeRemainingRoles[0];
        const finishedNames = ROLE_ORDER.filter((r) => r !== onlyRole)
          .map((r) => ROLES[r].shortName)
          .join(' y ');
        cycleBadgeText = `Solo ${ROLES[onlyRole].shortName} (${prompt?.year ?? 'cierre'})`;
        cycleDetail = `${finishedNames} terminaron sus años; ${ROLES[onlyRole].shortName} cierra las últimas ${remainingToSeal} hojas.`;
      } else if (activeRemainingRoles.length === 2) {
        cycleBadgeText = `Ciclo ${activeRemainingRoles.join(' → ')}`;
        cycleDetail = `Quedan 2 mesas activas (${activeRemainingRoles.map((r) => ROLES[r].shortName).join(' y ')}) y ${remainingToSeal} hojas por sellar.`;
      }

      return {
        phaseCode: 'Paso 1B · REDUCE',
        phaseTitle: 'Orden fino en 3 mesas independientes',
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
        phaseCode: 'Cierre · ! RARAS',
        phaseTitle: 'Resguardo separado de excepciones',
        currentStepLabel: `Guardar ${this.state.yellowBoxes.RARAS.length} hojas ! RARAS en ${RARAS_REVIEW_CUBICLE}`,
        whatToDoNow: `Turno de José Sócola (Rol C · Líder): guarda las ${this.state.yellowBoxes.RARAS.length} hojas ! RARAS en la bandeja separada ${RARAS_REVIEW_CUBICLE} para revisión posterior.`,
        nextStepLabel: `Jornada completada (${progress.total}/${progress.total} hojas ordenadas y auditadas)`,
        cycleRepeats: false,
        cycleBadgeText: 'Acción final · Completar archivo',
        cycleDetail: 'El ciclo de mesas terminó; solo falta resguardar la caja ! RARAS aparte.',
        activeRole: 'C',
        nextRole: null,
        microStepIndex: null,
        microStepTitle: null
      };
    }

    const progress = this.getProgress();
    const processed = progress.greenSealed + progress.rarasSealed;
    return {
      phaseCode: 'Completado',
      phaseTitle: 'Cuarto de archivo auditado y sellado',
      currentStepLabel: `${processed} / ${progress.total} hojas procesadas (${progress.greenSealed} en zona verde y ${progress.rarasSealed} ! RARAS aparte)`,
      whatToDoNow: 'Completaron el flujo paralelo de 3 personas: semáforo, fase MAP con Timsort y fase REDUCE en 3 micro-pasadas.',
      nextStepLabel: 'Listos para aplicar este procedimiento en físico en el cuarto de archivo.',
      cycleRepeats: false,
      cycleBadgeText: 'Archivo completo (100 %)',
      cycleDetail: 'Puedes recorrer los estantes en 3D o iniciar una nueva distribución aleatoria.',
      activeRole: this.state.activeRole,
      nextRole: null,
      microStepIndex: null,
      microStepTitle: null
    };
  }

  /**
   * Guía minimalista paso a paso para el panel compacto (Antes / Ahora / Después),
   * el marcador permanente 3D y el resaltado de botones por inactividad.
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
          nowShort: 'Marca las cajas con papel (zona roja)',
          nextShort: 'Felix marca las 8 cajas centrales (amarilla)',
          cycleShort: 'Paso 0 · A → B → C',
          cycleRepeats: true,
          target3DId: 'CAJA_PISO_1',
          beaconColorHex: '#dc2626',
          hintButtonKey: 'semaforo-ROJO',
          stepKey: 'P0_ROJO'
        };
      }
      if (!this.state.semaforoTagged.AMARILLO) {
        return {
          doneShort,
          nowShort: 'Marca las 8 cajas temporales por año (tránsito)',
          nextShort: 'José marca los estantes blancos finales (verde)',
          cycleShort: 'Paso 0 · A → B → C',
          cycleRepeats: true,
          target3DId: '2021',
          beaconColorHex: '#d97706',
          hintButtonKey: 'semaforo-AMARILLO',
          stepKey: 'P0_AMARILLO'
        };
      }
      return {
        doneShort,
        nowShort: 'Marca los estantes blancos finales (zona verde)',
        nextShort: 'Inicia MAP: separar por año en cajas de tránsito',
        cycleShort: 'Avanza a Fase MAP',
        cycleRepeats: false,
        target3DId: 'E3-F2',
        beaconColorHex: '#16a34a',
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
          : 'una caja roja';
        return {
          doneShort,
          nowShort: isTim
            ? `Abre bloque Timsort en ${shortLbl}`
            : `Toma un folio de ${shortLbl}`,
          nextShort: 'Leer solo el año y dejarlo en caja amarilla',
          cycleShort: rem <= 1 ? 'Último folio rojo' : 'Ciclo A → B → C',
          cycleRepeats: rem > 1,
          target3DId: recSrc ? (recSrc.cubicleCode ?? recSrc.id) : null,
          beaconColorHex: isTim ? '#0f766e' : '#dc2626',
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
            ? `Lleva "${sheet.yearDisplay}" a caja temporal ! RARAS`
            : `Deja folio (${sheet.year}) en caja temporal ${boxName}`,
          nextShort: isLast
            ? 'Pasa a mesas y luego a los estantes finales'
            : `Turno de ${ROLES[afterRole].shortName} en otra fuente roja`,
          cycleShort: isLast ? 'Avanza a REDUCE' : 'Ciclo A → B → C',
          cycleRepeats: !isLast,
          target3DId: boxKey,
          beaconColorHex: sheet.isRare ? '#ea580c' : '#d97706',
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
          cycleShort: `Timsort · colado ${nextIdx + 1}/${hand.intruderIds.length}`,
          cycleRepeats: true,
          target3DId: intrKey,
          beaconColorHex: '#0f766e',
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
          : `Turno de ${ROLES[afterRole].shortName} en otra fuente roja`,
        cycleShort: isLast ? 'Avanza a REDUCE' : 'Ciclo A → B → C',
        cycleRepeats: !isLast,
        target3DId: majKey,
        beaconColorHex: '#0f766e',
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
        ? 'Avanza a ! RARAS'
        : isFinalBundle
          ? 'Último bloque'
          : activeRemaining.length === 1
            ? `Solo ${ROLES[activeRemaining[0]].shortName}`
            : activeRemaining.length === 2
              ? `Ciclo ${activeRemaining.join(' → ')}`
              : 'Ciclo A → B → C';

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
          const monthSpan = prompt.year === 2026 ? 'Ene a Nov' : 'Ene a Dic';
          return {
            doneShort,
            nowShort: `Ordena ${prompt.year} · ${tInfo.shortLabel} de ${monthSpan} (izq. → der.)`,
            nextShort: nextTurnShort,
            cycleShort,
            cycleRepeats: !isLastSeal,
            target3DId: `${prompt.deskId}_MES`,
            beaconColorHex: '#0284c7',
            hintButtonKey: 'reduce-month',
            stepKey: `RED_M2_${prompt.deskId}_${prompt.year}_T${t}`
          };
        }

        if (prompt.microStep === 'MICRO_3_SELLAR') {
          const t = prompt.activeTurno!;
          const tInfo = TURNOS[t];
          if (prompt.duplicatePair.length > 0) {
            const pCode = prompt.duplicatePair[0].patientCode;
            const tSummary = this.formatDuplicateTurnosSummary(prompt.duplicatePair);
            return {
              doneShort,
              nowShort: `Duplicado inter-turno (${pCode}: ${tSummary}) · Pega post-it rojo`,
              nextShort: `Luego cartulina ${tInfo.colorName.toLowerCase()} → estante ${prompt.targetCubicleCode}`,
              cycleShort,
              cycleRepeats: !isFinalBundle,
              target3DId: `${prompt.deskId}_MES`,
              beaconColorHex: '#dc2626',
              hintButtonKey: 'dup-flag',
              stepKey: `RED_DUP_${prompt.deskId}_${prompt.year}_T${t}`
            };
          }
          if (!prompt.cardstockAdded) {
            return {
              doneShort,
              nowShort: `Añade cartulina ${tInfo.colorName.toLowerCase()} (${tInfo.shortLabel})`,
              nextShort: `Archivar en estante definitivo ${prompt.targetCubicleCode}`,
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
            nowShort: `Archiva ${prompt.year} · ${tInfo.shortLabel} en estante ${prompt.targetCubicleCode}`,
            nextShort: isLastSeal
              ? `José resguarda ! RARAS en ${RARAS_REVIEW_CUBICLE}`
              : nextTurnShort,
            cycleShort,
            cycleRepeats: !isLastSeal,
            target3DId: prompt.targetCubicleCode ?? null,
            beaconColorHex: '#16a34a',
            hintButtonKey: `seal-${prompt.targetCubicleCode}`,
            stepKey: `RED_SEAL_${prompt.deskId}_${prompt.year}_T${t}`
          };
        }
      }
    }

    if (this.state.phase === 'PASO_FINAL_RARAS') {
      const count = this.state.yellowBoxes.RARAS.length;
      const hojaLbl = count === 1 ? 'hoja' : 'hojas';
      return {
        doneShort,
        nowShort: `Guarda ${count} ${hojaLbl} ! RARAS en ${RARAS_REVIEW_CUBICLE}`,
        nextShort: 'Completar el archivo al 100 %',
        cycleShort: 'Acción final',
        cycleRepeats: false,
        target3DId: RARAS_REVIEW_CUBICLE,
        beaconColorHex: '#d97706',
        hintButtonKey: 'seal-raras',
        stepKey: 'FINAL_RARAS'
      };
    }

    return {
      doneShort,
      nowShort: 'Archivo 100 % ordenado y auditado',
      nextShort: 'Recorre los estantes verdes o inicia otra partida',
      cycleShort: 'Completado',
      cycleRepeats: false,
      target3DId: null,
      beaconColorHex: '#16a34a',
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
      // Marcar solo los cubículos que realmente tienen papel sin auditar como ROJO
      for (const sourceId of this.state.redSourceOrder) {
        const src = this.state.redSources[sourceId];
        if (src.cubicleCode && src.sheetIds.length > 0) {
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
      this.state.lastActionSummary = `${ROLES[role].shortName} marcó zona roja`;
      this.state.activeRole = 'B';
      return {
        ok: true,
        feedback: 'Zona roja etiquetada. Turno de Felix Ugarte (Rol B).',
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
        `${ROLES[role].shortName} preparó la zona amarilla (8 cajas centrales y 3 mesas).`,
        'success'
      );
      this.state.lastActionSummary = `${ROLES[role].shortName} marcó zona amarilla`;
      this.state.activeRole = 'C';
      return {
        ok: true,
        feedback: 'Zona amarilla etiquetada. Turno de José Sócola (Rol C · Líder).',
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
      `${ROLES[role].shortName} selló los cubículos vacíos como zona verde inicial.`,
      'success'
    );
    this.state.lastActionSummary = `${ROLES[role].shortName} marcó zona verde`;
    this.state.phase = 'PASO_1A_MAP';
    this.state.activeRole = 'A';
    return {
      ok: true,
      feedback: 'Zona verde lista. Comienza Paso 1A (Fase MAP) con Orlando Dorival.',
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
        const msg = `Trabajo en paralelo: ${ROLES[occupant].shortName} ya está vaciando ${source.label}. Elige otra fuente libre (por ejemplo, ${recLabel}).`;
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
          `${ROLES[role].shortName} activó atajo Timsort en ${source.label}: ${bulkSheetIds.length} hojas de ${maj} y ${intruderIds.length} colado(s).`,
          'timsort'
        );

        this.state.lastActionSummary = `${ROLES[role].shortName} abrió Timsort (${source.cubicleCode ?? source.id})`;

        return {
          ok: true,
          feedback: `Atajo Timsort: ${source.label} tiene ${bulkSheetIds.length} hojas de ${maj} y ${intruderIds.length} colado(s). Saca los colados primero y mueve el bloque entero sin barajar.`,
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
    const msg = `Regla del semáforo: no puedes llevar papel rojo directo al cubículo verde ${cubicleCode}. Clasifícalo primero en las cajas amarillas y luego en mesa.`;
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
          ? `El folio #${String(sheet.folioNumber).padStart(3, '0')} figura como "${sheet.yearDisplay}" y corresponde a la caja "! RARAS", no a "${boxKey}".`
          : `El folio #${String(sheet.folioNumber).padStart(3, '0')} es del año ${sheet.year} y corresponde a la caja "${expectedKey}", no a "${boxKey}".`;
        this.pushLog(this.state, role, `Error MAP: ${reason}`, 'error');
        return {
          ok: false,
          feedback: reason,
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
          freedNote = ` Cubículo ${source.cubicleCode} vaciado y pasado a zona verde.`;
        }
      }

      this.state.stats.turnsByRole[role]++;
      if (!isAuto) this.state.manualActionsCount++;
      this.state.turnNumber++;

      const advanced = this.checkAndAdvanceFromMap(events);
      const boxLabel = boxKey === 'RARAS' ? '! RARAS' : boxKey;
      this.state.lastActionSummary = `${ROLES[role].shortName} dejó #${String(sheet.folioNumber).padStart(3, '0')} en ${boxLabel}`;
      const logMsg = `${ROLES[role].shortName} clasificó folio #${String(sheet.folioNumber).padStart(3, '0')} (${sheet.yearDisplay}) en caja ${boxLabel}.${freedNote}`;
      this.pushLog(this.state, role, logMsg, 'success');

      if (advanced) {
        return {
          ok: true,
          feedback: 'Fase MAP completada (0 hojas rojas). Las cajas se repartieron a las 3 mesas para iniciar Fase REDUCE con Orlando Dorival.',
          tone: 'success',
          events
        };
      }

      this.state.activeRole = getNextRoleInCycle(role);
      return {
        ok: true,
        feedback: `${ROLES[role].shortName} dejó el folio en ${boxLabel}.${freedNote} Turno de ${ROLES[this.state.activeRole].name}.`,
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
          feedback: `El colado #${String(intruder.folioNumber).padStart(3, '0')} es "${intruder.yearDisplay}". Sácalo primero a la caja "${expectedKey === 'RARAS' ? '! RARAS' : expectedKey}".`,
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
          ? `Colado (${intruder.yearDisplay}) retirado a ${boxKey === 'RARAS' ? '! RARAS' : boxKey}. Queda ${remIntruders} colado antes de mover el bloque de ${hand.majorityYear}.`
          : `Colados retirados. Deposita ahora las ${hand.bulkSheetIds.length} hojas de ${hand.majorityYear} juntas en su caja.`;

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
        feedback: `Este bloque entero pertenece al año ${hand.majorityYear}. Déjalo en la caja "${hand.majorityYear}".`,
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
        '#0f766e',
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
      `Atajo Timsort completado por ${ROLES[role].shortName}: ${movedCount} hojas de ${hand.majorityYear} movidas intactas y cubículo ${source.cubicleCode} liberado.`,
      'timsort'
    );

    if (advanced) {
      return {
        ok: true,
        feedback: `Bloque de ${movedCount} hojas (${hand.majorityYear}) movido y Fase MAP completada. Inicia Fase REDUCE.`,
        tone: 'timsort',
        events
      };
    }

    this.state.activeRole = getNextRoleInCycle(role);
    return {
      ok: true,
      feedback: `Timsort completado: ${movedCount} hojas (${hand.majorityYear}) movidas en bloque. Cubículo ${source.cubicleCode} queda verde. Turno de ${ROLES[this.state.activeRole].name}.`,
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

    // Repartir las 7 cajas temporales Amarillas a las 3 mesas (destino final: estantes blancos)
    const yearsReceivedByDesk: Record<DeskId, ValidYear[]> = {
      MESA_A: [],
      MESA_B: [],
      MESA_C: []
    };

    for (const year of VALID_YEARS) {
      const boxKey = String(year) as YellowBoxKey;
      const deskId = getDeskIdForYear(year);
      const ids = this.state.yellowBoxes[boxKey];
      for (const sid of ids) {
        this.state.sheets[sid].location = { kind: 'DESK_QUEUE', deskId, year };
      }
      if (ids.length > 0) {
        yearsReceivedByDesk[deskId].push(year);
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

    // Filtrar años activos de cada mesa para que partidas pequeñas (ej. 10 hojas) nunca queden en años vacíos
    for (const deskId of ['MESA_A', 'MESA_B', 'MESA_C'] as DeskId[]) {
      const desk = this.state.desks[deskId];
      desk.years = yearsReceivedByDesk[deskId];
      desk.activeYearIndex = 0;
      desk.sortedTurnosInMicro1 = [];
      desk.activeTurnoForMes = null;
      desk.sortedTurnosInMicro2 = [];
      desk.activeTurnoForSeal = null;
      desk.pendingDuplicateGroupId = null;
      desk.pendingCardstockAdded = false;
      desk.sealedTurnos = [];
      desk.microStep = desk.years.length > 0 ? 'MICRO_1_TURNO' : 'DONE';
    }

    const firstActiveRole = ROLE_ORDER.find(
      (r) => this.state.desks[DESK_BY_ROLE[r]].microStep !== 'DONE'
    );

    if (!firstActiveRole) {
      this.state.phase = this.state.yellowBoxes.RARAS.length > 0 ? 'PASO_FINAL_RARAS' : 'COMPLETADO';
      this.state.activeRole = 'C';
      return true;
    }

    this.state.phase = 'PASO_1B_REDUCE';
    this.state.activeRole = firstActiveRole;
    this.pushLog(
      this.state,
      'C',
      'Paso 1A (MAP) terminado: las cajas temporales por año pasaron a las mesas para ordenarse por turno y mes antes de archivarse definitivamente en los estantes blancos.',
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
      if (this.state.yellowBoxes.RARAS.length > 0) {
        this.state.phase = 'PASO_FINAL_RARAS';
        this.state.activeRole = 'C';
        this.pushLog(
          this.state,
          'C',
          `Las 3 mesas terminaron (${progress.greenSealed} historias archivadas en los estantes verdes). Solo falta que José Sócola resguarde las ${progress.rarasPending} hojas ! RARAS en ${RARAS_REVIEW_CUBICLE}.`,
          'success'
        );
      } else {
        this.state.phase = 'COMPLETADO';
        this.state.activeRole = 'C';
      }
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
        feedback: `Este lote es de ${expInfo.shortLabel}, no de ${chosenInfo.shortLabel}. Colócalo en la pila ${expInfo.colorName.toLowerCase()}.`,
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
      feedback: `${ROLES[role].shortName} separó ${sheets.length} hojas (${year} · ${tInfo.shortLabel}).${microAdvanceNote} Turno de ${ROLES[this.state.activeRole].name}.`,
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
      feedback: `${ROLES[role].shortName} separó ${year} ${tInfo.shortLabel} por meses (${Array.from(monthsPresent).join(', ')}).${microAdvanceNote} Turno de ${ROLES[this.state.activeRole].name}.`,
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
      const msg = 'Protocolo de duplicados (criterio clínica): un paciente atendido en 2 o más turnos distintos (médicos diferentes) se marca como duplicado, pero nunca se descartan historias físicas. Pega el post-it rojo "POSIBLE DUP.".';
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
      const msg = 'Protocolo de duplicados (criterio clínica): no fusiones ni engrapes historias de turnos distintos. Márcalas con post-it rojo "POSIBLE DUP." y consérvalas en sus turnos para revisión.';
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
        // Si otro turno de este mismo paciente ya estaba sellado en su cubículo, marcar también su post-it rojo
        if (s.location.kind === 'GREEN_CUBICLE') {
          this.state.cubicles[s.location.cubicleCode].hasDuplicatePostIt = true;
        }
      }
    }
    desk.pendingDuplicateGroupId = null;
    if (!isAuto) this.state.manualActionsCount++;

    const events: GameAnimationEvent[] = [
      this.createEvent('POST_IT', role, deskId, deskId, flagged.length, '#dc2626', 'POSIBLE DUP.')
    ];

    const patientCode = flagged[0]?.patientCode ?? groupId;
    const turnosSummary = this.formatDuplicateTurnosSummary(flagged);
    this.state.lastActionSummary = `${ROLES[role].shortName} marcó duplicado (${patientCode}: ${turnosSummary})`;
    this.pushLog(
      this.state,
      role,
      `${ROLES[role].shortName} pegó post-it rojo "POSIBLE DUP." en ${patientCode} (${flagged.length} folios en turnos ${turnosSummary}, médicos distintos; todos conservados).`,
      'duplicate'
    );

    return {
      ok: true,
      feedback: `Post-it rojo "POSIBLE DUP." aplicado a ${patientCode} (${turnosSummary}: mismo paciente en distintos turnos/médicos). Todos los folios se conservan; ahora añade la cartulina.`,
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
        feedback: 'Primero pega el post-it rojo "POSIBLE DUP." en los folios sospechosos de duplicado.',
        tone: 'warning',
        ruleViolation: 'DUPLICATE_PROTOCOL',
        events: []
      };
    }

    if (desk.pendingCardstockAdded) {
      const targetCode = getTargetCubicleCode(year, desk.activeTurnoForSeal);
      return {
        ok: true,
        feedback: `La cartulina ya está colocada. Selecciona el cubículo verde ${targetCode} para sellar el lote.`,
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
    this.state.lastActionSummary = `${ROLES[role].shortName} puso cartulina ${tInfo.colorName.toLowerCase()}`;
    return {
      ok: true,
      feedback: `Cartulina ${tInfo.colorName.toLowerCase()} añadida (${year} · ${tInfo.shortLabel}). Ahora guarda el lote en el cubículo verde ${targetCode}.`,
      tone: 'success',
      events: []
    };
  }

  /** Micro-pasada 3/3 (sellado final del turno): Guardar en el cubículo VERDE con código E#-F# */
  public sealBundleInGreenCubicle(cubicleCode: string, isAuto = false): ActionResult {
    if (this.state.phase !== 'PASO_1B_REDUCE') {
      return {
        ok: false,
        feedback: 'El sellado en cubículos verdes ocurre durante el Paso 1B (Fase REDUCE).',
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
        feedback: 'Completa primero las Micro-pasadas 1 y 2 antes de guardar en un cubículo verde.',
        tone: 'warning',
        ruleViolation: 'WRONG_STEP',
        events: []
      };
    }

    if (desk.pendingDuplicateGroupId) {
      return {
        ok: false,
        feedback: 'Antes de guardar en el estante verde, pega el post-it rojo "POSIBLE DUP." en la sospecha de duplicado.',
        tone: 'warning',
        ruleViolation: 'DUPLICATE_PROTOCOL',
        events: []
      };
    }

    if (!desk.pendingCardstockAdded) {
      return {
        ok: false,
        feedback: `Primero añade la cartulina ${TURNOS[desk.activeTurnoForSeal].colorName.toLowerCase()} del turno antes de guardar en el estante verde.`,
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
        feedback: `${year} · ${TURNOS[turno].shortLabel} corresponde al cubículo verde ${expectedCode}, no a ${cubicleCode}.`,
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
        deskNote = ` ${ROLES[role].shortName} completó todos sus años (${desk.years.join(', ')}).`;
      }
    }

    this.state.stats.turnsByRole[role]++;
    if (!isAuto) this.state.manualActionsCount++;
    this.state.turnNumber++;

    this.state.lastActionSummary = `${ROLES[role].shortName} selló ${year} T${turno} en ${expectedCode}`;
    this.pushLog(
      this.state,
      role,
      `${ROLES[role].shortName} [1B.3] selló ${sheets.length} hojas (${year} · ${TURNOS[turno].shortLabel}) en ${expectedCode}.${deskNote}`,
      'success'
    );

    const movedToFinal = this.advanceReduceTurn();
    if (movedToFinal) {
      const progress = this.getProgress();
      return {
        ok: true,
        feedback: `Cubículo ${expectedCode} sellado y las ${progress.greenSealed} hojas válidas (2020–2026) completas. Turno final de José Sócola para resguardar ! RARAS.`,
        tone: 'success',
        events
      };
    }

    return {
      ok: true,
      feedback: `${ROLES[role].shortName} selló ${expectedCode} (${sheets.length} hojas, cartulina ${TURNOS[turno].colorName.toLowerCase()}).${deskNote} Turno de ${ROLES[this.state.activeRole].name}.`,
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
        feedback: `Las hojas ! RARAS no se mezclan en cubículos de años válidos (${cubicleCode}). Guárdalas en la bandeja ${RARAS_REVIEW_CUBICLE}.`,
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
        '#d97706',
        `! RARAS (${raras.length})`
      )
    ];

    const progress = this.getProgress();
    const processed = progress.greenSealed + progress.rarasSealed;
    this.state.lastActionSummary = `José guardó ${progress.rarasSealed} ! RARAS en ${RARAS_REVIEW_CUBICLE}`;
    this.pushLog(
      this.state,
      'C',
      `José Sócola resguardó las ${progress.rarasSealed} hojas ! RARAS en ${RARAS_REVIEW_CUBICLE}. ${processed}/${progress.total} hojas organizadas y auditadas.`,
      'success'
    );

    const rarasPhrase =
      progress.rarasSealed === 1
        ? '1 hoja ! RARA separada'
        : `${progress.rarasSealed} hojas ! RARAS separadas`;
    return {
      ok: true,
      feedback: `Archivo completo: ${progress.greenSealed} hojas archivadas en estantes definitivos (E1-F1..E7-F4) y ${rarasPhrase} en ${RARAS_REVIEW_CUBICLE}.`,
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
                ? `Avance rápido pausado tras ${stepsDone} turno(s): posible duplicado (${prompt.duplicatePair[0].expCode}) pendiente de post-it rojo.`
                : `Pausado por posible duplicado (${prompt.duplicatePair[0].expCode}). Pega el post-it rojo "POSIBLE DUP." antes de seguir.`,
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
          ? `Avance rápido completó ${stepsDone} turno(s) y pasó a ${this.getSignboard().phaseCode}.`
          : `Avance rápido ejecutó ${stepsDone} turno(s) (A → B → C). Turno de ${ROLES[this.state.activeRole].name}.`,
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
      feedback: `Fase completada (${turnsRun} turnos en rotación A → B → C). Ahora en ${this.getSignboard().phaseCode}.`,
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
