import { MONTHS, RARAS_REVIEW_CUBICLE, TURNOS, VALID_YEARS } from './constants';
import type {
  DeskId,
  DeskState,
  MonthIndex,
  RareReason,
  RedSource,
  ShelfCubicleState,
  SheetRecord,
  TurnoId,
  ValidYear
} from './types';

/** PRNG determinístico (Mulberry32) para partidas reproducibles y tests confiables */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithRng<T>(items: T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

interface YearSpec {
  year: ValidYear;
  countsByTurno: Record<TurnoId, number>;
  duplicateSpec?: {
    turno: TurnoId;
    month: MonthIndex;
    groupId: string;
    expCode: string;
  };
}

const YEAR_SPECS: YearSpec[] = [
  { year: 2020, countsByTurno: { 1: 4, 2: 4, 3: 3, 4: 3 } }, // 14
  {
    year: 2021,
    countsByTurno: { 1: 4, 2: 4, 3: 4, 4: 3 }, // 15
    duplicateSpec: {
      turno: 1,
      month: 5,
      groupId: 'DUP-2021-T1-M05',
      expCode: 'EXP-2021-M05-DUP'
    }
  },
  {
    year: 2022,
    countsByTurno: { 1: 4, 2: 4, 3: 3, 4: 3 }, // 14
    duplicateSpec: {
      turno: 2,
      month: 8,
      groupId: 'DUP-2022-T2-M08',
      expCode: 'EXP-2022-M08-DUP'
    }
  },
  { year: 2023, countsByTurno: { 1: 4, 2: 4, 3: 3, 4: 3 } }, // 14
  { year: 2024, countsByTurno: { 1: 4, 2: 3, 3: 3, 4: 3 } }, // 13
  {
    year: 2025,
    countsByTurno: { 1: 3, 2: 3, 3: 4, 4: 3 }, // 13
    duplicateSpec: {
      turno: 3,
      month: 3,
      groupId: 'DUP-2025-T3-M03',
      expCode: 'EXP-2025-M03-DUP'
    }
  },
  { year: 2026, countsByTurno: { 1: 3, 2: 3, 3: 3, 4: 3 } } // 12 (Ene-Nov)
];

const RARE_SPECS: Array<{
  reason: RareReason;
  year: number | null;
  yearDisplay: string;
  month: MonthIndex | null;
  turno: TurnoId | null;
}> = [
  { reason: 'SIN_FECHA', year: null, yearDisplay: 'SIN FECHA', month: null, turno: 1 },
  { reason: 'SIN_FECHA', year: null, yearDisplay: 'SIN FECHA', month: null, turno: 3 },
  { reason: 'ILEGIBLE', year: null, yearDisplay: 'ILEGIBLE', month: null, turno: null },
  { reason: 'ILEGIBLE', year: null, yearDisplay: 'ILEGIBLE', month: null, turno: 2 },
  { reason: 'ANIO_MENOR_2020', year: 2018, yearDisplay: '2018 (<2020)', month: 6, turno: 4 }
];

export interface GeneratedScenario {
  sheets: Record<string, SheetRecord>;
  sheetOrder: string[];
  redSources: Record<string, RedSource>;
  redSourceOrder: string[];
  cubicles: Record<string, ShelfCubicleState>;
  cubicleOrder: string[];
  desks: Record<DeskId, DeskState>;
}

/**
 * Genera exactamente 100 hojas ficticias (sin datos reales de pacientes) distribuidas en:
 * - 5 cajas de cartón abiertas en el suelo (Zona Roja)
 * - 4 cubículos de estantes blancos sin auditar (3 bloques semi-ordenados para Atajo Timsort + 1 mezclado)
 * - 48 cubículos totales en estantes blancos 2x6 (44 arrancan vacíos -> Zona Verde limpia inicial)
 */
export function generateScenario(seed = 202611): GeneratedScenario {
  const rng = createRng(seed);
  const rawSheets: SheetRecord[] = [];
  let folioCounter = 1;

  const makeId = (n: number) => `HC-${String(n).padStart(3, '0')}`;

  // 1. Crear 95 hojas válidas (2020..2026; 2026 solo hasta Nov)
  for (const spec of YEAR_SPECS) {
    const maxMonth = spec.year === 2026 ? 11 : 12;
    for (const turno of [1, 2, 3, 4] as TurnoId[]) {
      const count = spec.countsByTurno[turno];
      const dup = spec.duplicateSpec && spec.duplicateSpec.turno === turno ? spec.duplicateSpec : null;

      for (let i = 0; i < count; i++) {
        const folio = folioCounter++;
        const isDupPair = dup !== null && i < 2;
        const month: MonthIndex = isDupPair
          ? dup.month
          : (((Math.floor(rng() * maxMonth) + 1) as MonthIndex));
        const monthStr = String(month).padStart(2, '0');
        const expCode = isDupPair
          ? dup.expCode
          : `EXP-${spec.year}-M${monthStr}-${String(folio).padStart(3, '0')}`;

        rawSheets.push({
          id: makeId(folio),
          folioNumber: folio,
          expCode,
          year: spec.year,
          yearDisplay: String(spec.year),
          month,
          monthDisplay: MONTHS[month],
          turno,
          isRare: false,
          duplicateGroupId: isDupPair ? dup.groupId : undefined,
          duplicateFlagged: false,
          hasCardstockDivider: false,
          location: { kind: 'RED_SOURCE', sourceId: 'PENDING' }
        });
      }
    }
  }

  // 2. Crear 5 hojas ! RARAS (sin fecha / ilegible / <2020)
  for (const rare of RARE_SPECS) {
    const folio = folioCounter++;
    rawSheets.push({
      id: makeId(folio),
      folioNumber: folio,
      expCode: `EXP-RARA-${String(folio).padStart(3, '0')}`,
      year: rare.year,
      yearDisplay: rare.yearDisplay,
      month: rare.month,
      monthDisplay: rare.month ? MONTHS[rare.month] : '—',
      turno: rare.turno,
      isRare: true,
      rareReason: rare.reason,
      duplicateFlagged: false,
      hasCardstockDivider: false,
      location: { kind: 'RED_SOURCE', sourceId: 'PENDING' }
    });
  }

  // Separar pools para armar los 3 bloques semi-ordenados (Atajo Timsort) y el resto mezclado
  const unassigned = new Set(rawSheets.map((s) => s.id));
  const byId: Record<string, SheetRecord> = {};
  for (const s of rawSheets) {
    byId[s.id] = s;
  }

  const pickByYear = (year: ValidYear, count: number): string[] => {
    const candidates = shuffleWithRng(
      Array.from(unassigned).filter((id) => !byId[id].isRare && byId[id].year === year),
      rng
    );
    const chosen = candidates.slice(0, count);
    for (const id of chosen) unassigned.delete(id);
    return chosen;
  };

  const pickRares = (): string[] => {
    const rares = Array.from(unassigned).filter((id) => byId[id].isRare);
    for (const id of rares) unassigned.delete(id);
    return shuffleWithRng(rares, rng);
  };

  // Bloques Timsort (estantes blancos con 1-2 colados para practicar sacar colados y mover bloque entero)
  const blockE1F2 = shuffleWithRng(
    [...pickByYear(2021, 10), ...pickByYear(2024, 1), ...pickByYear(2023, 1)],
    rng
  ); // 12 hojas (10 de 2021 + 2 colados)

  const blockE2F3 = shuffleWithRng(
    [...pickByYear(2023, 9), ...pickByYear(2020, 1), ...pickByYear(2025, 1)],
    rng
  ); // 11 hojas (9 de 2023 + 2 colados)

  const blockE4F2 = shuffleWithRng(
    [...pickByYear(2025, 10), ...pickByYear(2022, 1)],
    rng
  ); // 11 hojas (10 de 2025 + 1 colado)

  const rareIds = pickRares(); // 5 hojas ! RARAS (1 en cada caja del suelo)
  const remainingNormal = shuffleWithRng(Array.from(unassigned), rng); // 61 hojas normales

  // Reparto exacto del resto: E5-F3 (10), Caja 1 (11+1 rara=12), Caja 2 (11+1=12), Caja 3 (10+1=11), Caja 4 (10+1=11), Caja 5 (9+1=10)
  // Suma: 10 + 11 + 11 + 10 + 10 + 9 = 61 hojas normales + 5 raras + 34 Timsort = 100 hojas exactas!
  let cursor = 0;
  const takeNormal = (n: number) => {
    const slice = remainingNormal.slice(cursor, cursor + n);
    cursor += n;
    return slice;
  };

  const sourceDefs: Array<{
    id: string;
    label: string;
    kind: 'FLOOR_BOX' | 'SHELF_CUBICLE';
    cubicleCode?: string;
    timsortMajorityYear?: ValidYear;
    sheetIds: string[];
  }> = [
    {
      id: 'CAJA_PISO_1',
      label: 'Caja Piso #1 (Frontal)',
      kind: 'FLOOR_BOX',
      sheetIds: shuffleWithRng([...takeNormal(11), rareIds[0]], rng)
    },
    {
      id: 'CAJA_PISO_2',
      label: 'Caja Piso #2 (Centro)',
      kind: 'FLOOR_BOX',
      sheetIds: shuffleWithRng([...takeNormal(11), rareIds[1]], rng)
    },
    {
      id: 'CAJA_PISO_3',
      label: 'Caja Piso #3 (Blanca)',
      kind: 'FLOOR_BOX',
      sheetIds: shuffleWithRng([...takeNormal(10), rareIds[2]], rng)
    },
    {
      id: 'CAJA_PISO_4',
      label: 'Caja Piso #4 (Ventana)',
      kind: 'FLOOR_BOX',
      sheetIds: shuffleWithRng([...takeNormal(10), rareIds[3]], rng)
    },
    {
      id: 'CAJA_PISO_5',
      label: 'Caja Piso #5 (Escritorio)',
      kind: 'FLOOR_BOX',
      sheetIds: shuffleWithRng([...takeNormal(9), rareIds[4]], rng)
    },
    {
      id: 'RED_E1_F2',
      label: 'Estante E1-F2 (Semi-ordenado 2021)',
      kind: 'SHELF_CUBICLE',
      cubicleCode: 'E1-F2',
      timsortMajorityYear: 2021,
      sheetIds: blockE1F2
    },
    {
      id: 'RED_E2_F3',
      label: 'Estante E2-F3 (Semi-ordenado 2023)',
      kind: 'SHELF_CUBICLE',
      cubicleCode: 'E2-F3',
      timsortMajorityYear: 2023,
      sheetIds: blockE2F3
    },
    {
      id: 'RED_E4_F2',
      label: 'Estante E4-F2 (Semi-ordenado 2025)',
      kind: 'SHELF_CUBICLE',
      cubicleCode: 'E4-F2',
      timsortMajorityYear: 2025,
      sheetIds: blockE4F2
    },
    {
      id: 'RED_E5_F3',
      label: 'Estante E5-F3 (Mezclado)',
      kind: 'SHELF_CUBICLE',
      cubicleCode: 'E5-F3',
      sheetIds: takeNormal(10)
    }
  ];

  const redSources: Record<string, RedSource> = {};
  const redSourceOrder: string[] = [];
  const redCubicleSet = new Set<string>();

  for (const def of sourceDefs) {
    redSources[def.id] = {
      id: def.id,
      label: def.label,
      kind: def.kind,
      cubicleCode: def.cubicleCode,
      timsortMajorityYear: def.timsortMajorityYear,
      sheetIds: def.sheetIds,
      timsortUsed: false
    };
    redSourceOrder.push(def.id);
    if (def.cubicleCode) {
      redCubicleSet.add(def.cubicleCode);
    }
    for (const sheetId of def.sheetIds) {
      byId[sheetId].location = { kind: 'RED_SOURCE', sourceId: def.id };
    }
  }

  // 3. Crear los 48 cubículos físicos (Estantes blancos 2x6: E1..E6 en pared fondo + E7..E8 en pared izquierda)
  const cubicles: Record<string, ShelfCubicleState> = {};
  const cubicleOrder: string[] = [];

  for (let estante = 1; estante <= 8; estante++) {
    const wall: 'BACK' | 'LEFT' = estante <= 6 ? 'BACK' : 'LEFT';
    const assignedYear: ValidYear | undefined =
      estante <= 7 ? VALID_YEARS[estante - 1] : undefined;

    for (let fila = 1; fila <= 6; fila++) {
      const code = `E${estante}-F${fila}`;
      const hasRedStart = redCubicleSet.has(code);
      const assignedTurno: TurnoId | undefined =
        assignedYear && fila <= 4 ? (fila as TurnoId) : undefined;

      cubicles[code] = {
        code,
        estante,
        fila,
        wall,
        zone: 'UNLABELED',
        initialEmpty: !hasRedStart,
        assignedYear,
        assignedTurno,
        sealedSheetIds: [],
        cardstockColor: assignedTurno ? TURNOS[assignedTurno].colorHex : undefined,
        hasDuplicatePostIt: false
      };
      cubicleOrder.push(code);
    }
  }

  // Aseguramos existencia explícita de la bandeja ! RARAS en E8-F1
  if (!cubicles[RARAS_REVIEW_CUBICLE]) {
    throw new Error(`Cubículo de revisión ${RARAS_REVIEW_CUBICLE} no inicializado`);
  }

  // 4. Crear estado inicial de las 3 mesas de trabajo independientes (Fase REDUCE)
  const desks: Record<DeskId, DeskState> = {
    MESA_A: {
      deskId: 'MESA_A',
      ownerRole: 'A',
      years: [2020, 2021],
      activeYearIndex: 0,
      microStep: 'MICRO_1_TURNO',
      sortedTurnosInMicro1: [],
      activeTurnoForMes: null,
      sortedTurnosInMicro2: [],
      activeTurnoForSeal: null,
      pendingDuplicateGroupId: null,
      pendingCardstockAdded: false,
      sealedTurnos: []
    },
    MESA_B: {
      deskId: 'MESA_B',
      ownerRole: 'B',
      years: [2022, 2023],
      activeYearIndex: 0,
      microStep: 'MICRO_1_TURNO',
      sortedTurnosInMicro1: [],
      activeTurnoForMes: null,
      sortedTurnosInMicro2: [],
      activeTurnoForSeal: null,
      pendingDuplicateGroupId: null,
      pendingCardstockAdded: false,
      sealedTurnos: []
    },
    MESA_C: {
      deskId: 'MESA_C',
      ownerRole: 'C',
      years: [2024, 2025, 2026],
      activeYearIndex: 0,
      microStep: 'MICRO_1_TURNO',
      sortedTurnosInMicro1: [],
      activeTurnoForMes: null,
      sortedTurnosInMicro2: [],
      activeTurnoForSeal: null,
      pendingDuplicateGroupId: null,
      pendingCardstockAdded: false,
      sealedTurnos: []
    }
  };

  return {
    sheets: byId,
    sheetOrder: rawSheets.map((s) => s.id),
    redSources,
    redSourceOrder,
    cubicles,
    cubicleOrder,
    desks
  };
}
