export type RoleId = 'A' | 'B' | 'C';
export type DeskId = 'MESA_A' | 'MESA_B' | 'MESA_C';
export type ValidYear = 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026;
export type YellowBoxKey = '2020' | '2021' | '2022' | '2023' | '2024' | '2025' | '2026' | 'RARAS';
export type MonthIndex = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
export type TurnoId = 1 | 2 | 3 | 4;
export type RareReason = 'SIN_FECHA' | 'ILEGIBLE' | 'ANIO_MENOR_2020';

export type PhaseId =
  | 'PASO_0_SEMAFORO'
  | 'PASO_1A_MAP'
  | 'PASO_1B_REDUCE'
  | 'PASO_FINAL_RARAS'
  | 'COMPLETADO';

export type DeskMicroStep =
  | 'MICRO_1_TURNO'
  | 'MICRO_2_MES'
  | 'MICRO_3_SELLAR'
  | 'DONE';

export type SemaforoTarget = 'ROJO' | 'AMARILLO' | 'VERDE';

export interface RoleInfo {
  id: RoleId;
  name: string;
  shortName: string;
  badge: string;
  colorHex: string;
  softBgHex: string;
  reduceYears: ValidYear[];
  deskId: DeskId;
  deskLabel: string;
}

export interface TurnoInfo {
  id: TurnoId;
  label: string;
  shortLabel: string;
  colorName: string;
  colorHex: string;
  textHex: string;
  fila: number;
}

export type SheetLocation =
  | { kind: 'RED_SOURCE'; sourceId: string }
  | { kind: 'YELLOW_BOX'; boxKey: YellowBoxKey }
  | { kind: 'DESK_QUEUE'; deskId: DeskId; year: ValidYear }
  | { kind: 'DESK_TURNO'; deskId: DeskId; year: ValidYear; turno: TurnoId }
  | { kind: 'DESK_MONTH'; deskId: DeskId; year: ValidYear; turno: TurnoId; month: MonthIndex }
  | { kind: 'GREEN_CUBICLE'; cubicleCode: string }
  | { kind: 'RARAS_REVIEW'; cubicleCode: string };

export interface SheetRecord {
  id: string;
  folioNumber: number;
  /** Código anónimo ficticio de paciente (ej. PAC-004) para detectar citas en 2+ turnos distintos */
  patientCode: string;
  expCode: string;
  year: number | null;
  yearDisplay: string;
  month: MonthIndex | null;
  monthDisplay: string;
  turno: TurnoId | null;
  isRare: boolean;
  rareReason?: RareReason;
  duplicateGroupId?: string;
  duplicateFlagged: boolean;
  hasCardstockDivider: boolean;
  location: SheetLocation;
}

export interface RedSource {
  id: string;
  label: string;
  kind: 'FLOOR_BOX' | 'SHELF_CUBICLE';
  cubicleCode?: string;
  timsortMajorityYear?: ValidYear;
  sheetIds: string[];
  timsortUsed: boolean;
}

export type CubicleZone = 'UNLABELED' | 'RED' | 'GREEN' | 'RARAS_REVIEW';

export interface ShelfCubicleState {
  code: string;
  estante: number; // 1..8
  fila: number; // 1..6 (1 = superior, 6 = inferior)
  wall: 'BACK' | 'LEFT';
  zone: CubicleZone;
  initialEmpty: boolean;
  assignedYear?: ValidYear;
  assignedTurno?: TurnoId;
  sealedSheetIds: string[];
  cardstockColor?: string;
  hasDuplicatePostIt: boolean;
}

export interface DeskState {
  deskId: DeskId;
  ownerRole: RoleId;
  years: ValidYear[];
  activeYearIndex: number;
  microStep: DeskMicroStep;
  /** En Micro-pasada 1, turnos ya separados para el año activo */
  sortedTurnosInMicro1: TurnoId[];
  /** En Micro-pasada 2, turno actualmente en mano para dividir por Mes */
  activeTurnoForMes: TurnoId | null;
  /** En Micro-pasada 2, turnos ya separados por Mes (Ene-Dic) */
  sortedTurnosInMicro2: TurnoId[];
  /** En Micro-pasada 3, turno actualmente listo para sellar en cubículo Verde */
  activeTurnoForSeal: TurnoId | null;
  /** Si el turno actual en Micro-pasada 3 tiene un grupo duplicado pendiente de post-it rojo */
  pendingDuplicateGroupId: string | null;
  /** Si ya se añadió la cartulina de color del turno antes de guardar en el estante Verde */
  pendingCardstockAdded: boolean;
  /** Turnos ya sellados en cubículo Verde para el año activo */
  sealedTurnos: TurnoId[];
}

export type MapHandState =
  | { kind: 'NONE' }
  | { kind: 'SINGLE_SHEET'; sourceId: string; sheetId: string; prevRoleSourceId?: string }
  | {
      kind: 'TIMSORT_BLOCK';
      sourceId: string;
      majorityYear: ValidYear;
      intruderIds: string[];
      extractedIntruderIds: string[];
      bulkSheetIds: string[];
      prevRoleSourceId?: string;
    };

export interface ActivityEntry {
  id: number;
  turnNumber: number;
  role: RoleId;
  phase: PhaseId;
  message: string;
  tone: 'info' | 'success' | 'warning' | 'error' | 'timsort' | 'duplicate';
}

export interface GameAnimationEvent {
  id: number;
  kind: 'FLY_SHEET' | 'FLY_STACK' | 'SEAL_CUBICLE' | 'TAG_ZONE' | 'POST_IT' | 'DISTRIBUTE_MESAS';
  role: RoleId;
  fromId: string;
  toId: string;
  count: number;
  colorHex: string;
  label?: string;
}

export interface ActionResult {
  ok: boolean;
  feedback: string;
  tone: 'success' | 'warning' | 'error' | 'timsort' | 'duplicate' | 'info';
  ruleViolation?:
    | 'RED_TO_GREEN'
    | 'WRONG_YEAR'
    | 'WRONG_TURNO'
    | 'WRONG_CUBICLE'
    | 'DUPLICATE_PROTOCOL'
    | 'SOURCE_IN_USE'
    | 'WRONG_STEP';
  events: GameAnimationEvent[];
}

export interface SignboardState {
  phaseCode: string;
  phaseTitle: string;
  currentStepLabel: string;
  whatToDoNow: string;
  nextStepLabel: string;
  cycleRepeats: boolean;
  cycleBadgeText: string;
  cycleDetail: string;
  activeRole: RoleId;
  nextRole: RoleId | null;
  microStepIndex: 1 | 2 | 3 | null;
  microStepTitle: string | null;
}

export interface ObjectiveGuide {
  /** Última acción realizada (null al inicio de la partida para no mostrarla) */
  doneShort: string | null;
  /** Tarea concreta actual en 1 línea corta */
  nowShort: string;
  /** Siguiente tarea breve */
  nextShort: string;
  /** Etiqueta compacta de ciclo (repite / avanza / completado) */
  cycleShort: string;
  cycleRepeats: boolean;
  /** ID del objeto 3D interactivo donde colocar el marcador permanente */
  target3DId: string | null;
  /** Color principal del marcador 3D */
  beaconColorHex: string;
  /** Clave data-hint-key del botón que se ilumina tras 3 s de inactividad */
  hintButtonKey: string | null;
  /** Identificador único del paso/sub-paso actual (reinicia el reloj de 3 s al cambiar) */
  stepKey: string;
}

export interface ProgressStats {
  total: number;
  validTotal: number;
  rarasTotal: number;
  red: number;
  yellowCentral: number;
  yellowDesks: number;
  greenSealed: number;
  rarasPending: number;
  rarasSealed: number;
  duplicatesTotal: number;
  duplicatesFlagged: number;
  timsortBlocksUsed: number;
  timsortBlocksTotal: number;
  turnCount: number;
  turnsByRole: Record<RoleId, number>;
  mistakesCount: number;
  semaforoViolationsBlocked: number;
}

export interface GameState {
  seed: number;
  configuredSheetCount: number;
  phase: PhaseId;
  activeRole: RoleId;
  turnNumber: number;
  manualActionsCount: number;
  semaforoTagged: Record<SemaforoTarget, boolean>;
  sheets: Record<string, SheetRecord>;
  sheetOrder: string[];
  redSources: Record<string, RedSource>;
  redSourceOrder: string[];
  yellowBoxes: Record<YellowBoxKey, string[]>;
  cubicles: Record<string, ShelfCubicleState>;
  cubicleOrder: string[];
  desks: Record<DeskId, DeskState>;
  mapHand: MapHandState;
  lastRoleSource: Partial<Record<RoleId, string>>;
  lastActionSummary: string | null;
  rarasReviewIds: string[];
  log: ActivityEntry[];
  stats: {
    turnsByRole: Record<RoleId, number>;
    mistakesCount: number;
    semaforoViolationsBlocked: number;
    timsortBlocksUsed: number;
  };
  nextEventId: number;
  nextLogId: number;
}
