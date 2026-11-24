import {
  clampSheetCount,
  DEFAULT_SHEET_COUNT,
  MONTHS,
  RARAS_REVIEW_CUBICLE,
  TURNOS,
  VALID_YEARS
} from './constants';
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

/**
 * Criterio clínico real (Líder José Sócola):
 * Un paciente se considera DUPLICADO si tuvo citas en 2 o más TURNOS distintos
 * (cada turno tiene un médico diferente).
 */
interface CrossTurnoDuplicateSpec {
  minTotalSheets: number;
  year: ValidYear;
  turnos: TurnoId[];
  groupId: string;
  patientCode: string;
}

const CROSS_TURNO_DUPLICATES: CrossTurnoDuplicateSpec[] = [
  {
    minTotalSheets: 10,
    year: 2021,
    turnos: [1, 3], // 2 turnos distintos (T1 + T3)
    groupId: 'DUP-PAC-001',
    patientCode: 'PAC-001'
  },
  {
    minTotalSheets: 28,
    year: 2022,
    turnos: [2, 4], // 2 turnos distintos (T2 + T4)
    groupId: 'DUP-PAC-002',
    patientCode: 'PAC-002'
  },
  {
    minTotalSheets: 55,
    year: 2025,
    turnos: [1, 2, 4], // 3 turnos distintos (T1 + T2 + T4: "dos turnos diferentes o más")
    groupId: 'DUP-PAC-003',
    patientCode: 'PAC-003'
  }
];

const RARE_SPECS: Array<{
  reason: RareReason;
  year: number | null;
  yearDisplay: string;
  month: MonthIndex | null;
  turno: TurnoId | null;
}> = [
  { reason: 'SIN_FECHA', year: null, yearDisplay: 'SIN FECHA', month: null, turno: 1 },
  { reason: 'ILEGIBLE', year: null, yearDisplay: 'ILEGIBLE', month: null, turno: null },
  { reason: 'ANIO_MENOR_2020', year: 2018, yearDisplay: '2018 (<2020)', month: 6, turno: 4 },
  { reason: 'SIN_FECHA', year: null, yearDisplay: 'SIN FECHA', month: null, turno: 3 },
  { reason: 'ILEGIBLE', year: null, yearDisplay: 'ILEGIBLE', month: null, turno: 2 }
];

function computeRareCount(total: number): number {
  if (total < 25) return 1;
  if (total < 50) return 2;
  if (total < 75) return 3;
  if (total < 95) return 4;
  return 5;
}

export interface GeneratedScenario {
  configuredSheetCount: number;
  sheets: Record<string, SheetRecord>;
  sheetOrder: string[];
  redSources: Record<string, RedSource>;
  redSourceOrder: string[];
  cubicles: Record<string, ShelfCubicleState>;
  cubicleOrder: string[];
  desks: Record<DeskId, DeskState>;
}

/**
 * Genera entre 10 y 100 hojas ficticias (predeterminado: 10, sin datos reales de pacientes),
 * manteniendo en cualquier tamaño:
 * - Criterio clínico de duplicados inter-turno (mismo paciente en 2 o más turnos distintos)
 * - Hojas ! RARAS para revisión separada en E8-F1
 * - Al menos 1 bloque semi-ordenado Timsort (hasta 3 en partidas grandes)
 * - Destino final en los estantes blancos (Columna = Año, Fila = Turno, Meses de izq. a der.)
 */
export function generateScenario(
  seed = 202611,
  requestedSheetCount = DEFAULT_SHEET_COUNT
): GeneratedScenario {
  const totalSheets = clampSheetCount(requestedSheetCount);
  const rng = createRng(seed ^ (totalSheets * 2654435761));
  const rawSheets: SheetRecord[] = [];
  let folioCounter = 1;
  let uniquePatientSeq = 10;

  const makeId = (n: number) => `HC-${String(n).padStart(3, '0')}`;
  const randomMonth = (year: ValidYear): MonthIndex => {
    const maxMonth = year === 2026 ? 11 : 12;
    return (Math.floor(rng() * maxMonth) + 1) as MonthIndex;
  };

  const addValidSheet = (
    year: ValidYear,
    turno: TurnoId,
    dup?: { groupId: string; patientCode: string; month?: MonthIndex }
  ) => {
    const folio = folioCounter++;
    const month = dup?.month ?? randomMonth(year);
    const monthStr = String(month).padStart(2, '0');
    const patientCode = dup
      ? dup.patientCode
      : `PAC-${String(uniquePatientSeq++).padStart(3, '0')}`;
    const expCode = dup
      ? `EXP-${dup.patientCode}`
      : `EXP-${year}-M${monthStr}-${String(folio).padStart(3, '0')}`;

    rawSheets.push({
      id: makeId(folio),
      folioNumber: folio,
      patientCode,
      expCode,
      year,
      yearDisplay: String(year),
      month,
      monthDisplay: MONTHS[month],
      turno,
      isRare: false,
      duplicateGroupId: dup?.groupId,
      duplicateFlagged: false,
      hasCardstockDivider: false,
      location: { kind: 'RED_SOURCE', sourceId: 'PENDING' }
    });
  };

  const rareCount = computeRareCount(totalSheets);
  const validTarget = totalSheets - rareCount;

  // 1. Sembrar duplicados inter-turno (mismo paciente en 2+ turnos/médicos distintos)
  const activeDups = CROSS_TURNO_DUPLICATES.filter((d) => totalSheets >= d.minTotalSheets);
  for (const dup of activeDups) {
    // Meses distintos o cercanos dentro del mismo año (2026 nunca es duplicado para respetar <= Nov sin complicaciones)
    dup.turnos.forEach((turno, idx) => {
      const m = ((((idx * 3 + 2) % 11) + 1) as MonthIndex);
      addValidSheet(dup.year, turno, {
        groupId: dup.groupId,
        patientCode: dup.patientCode,
        month: m
      });
    });
  }

  // 2. Sembrar base mínima garantizada para que incluso con 10 hojas participen las 3 mesas,
  //    haya 1 bloque Timsort (2021 ×4 + colado) y aparezca 2026 (Ene–Nov)
  const basePairs: Array<[ValidYear, TurnoId]> = [
    [2021, 2],
    [2021, 4], // con los 2 duplicados de 2021 (T1, T3) suma 4 hojas de 2021 para Timsort + 4 turnos
    [2022, 1],
    [2022, 2],
    [2024, 3],
    [2026, 1],
    [2026, 4]
  ];
  for (const [y, t] of basePairs) {
    if (rawSheets.length < validTarget) {
      addValidSheet(y, t);
    }
  }

  // 3. Llenar el resto de hojas válidas de forma balanceada en los 7 años (2020..2026) y 4 turnos (1..4)
  //    Priorizamos llenar 2023 y 2025 suficientes si el tamaño alcanza para bloques Timsort adicionales,
  //    y cuando totalSheets = 100 garantizamos >= 3 hojas por cada uno de los 28 cubículos (E1-F1..E7-F4).
  const countMap = new Map<string, number>();
  for (const s of rawSheets) {
    if (!s.isRare && s.year && s.turno) {
      const k = `${s.year}-${s.turno}`;
      countMap.set(k, (countMap.get(k) ?? 0) + 1);
    }
  }

  // Rondas de nivelación: primero asegurar al menos 1 hoja por cubículo, luego 2, luego 3, luego extra en 2021/2023/2025
  const yearPriority: ValidYear[] = [2020, 2023, 2025, 2021, 2022, 2024, 2026];
  const turnoCycle: TurnoId[] = [1, 2, 3, 4];

  for (let minPerCell = 1; minPerCell <= 5 && rawSheets.length < validTarget; minPerCell++) {
    for (const y of yearPriority) {
      for (const t of turnoCycle) {
        if (rawSheets.length >= validTarget) break;
        const k = `${y}-${t}`;
        const cur = countMap.get(k) ?? 0;
        if (cur < minPerCell) {
          addValidSheet(y, t);
          countMap.set(k, cur + 1);
        }
      }
    }
  }

  // 4. Crear hojas ! RARAS (1 en partidas de 10..24 hasta 5 en partidas de 95..100)
  for (let i = 0; i < rareCount; i++) {
    const rare = RARE_SPECS[i % RARE_SPECS.length];
    const folio = folioCounter++;
    const patientCode = `PAC-R${String(i + 1).padStart(2, '0')}`;
    rawSheets.push({
      id: makeId(folio),
      folioNumber: folio,
      patientCode,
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

  // 5. Repartir en fuentes Rojas (bloques semi-ordenados Timsort + cajas del suelo + estante mezclado)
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

  const pickNonYear = (excludedYear: ValidYear, count: number): string[] => {
    const candidates = shuffleWithRng(
      Array.from(unassigned).filter((id) => !byId[id].isRare && byId[id].year !== excludedYear),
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

  const buildTimsortBlock = (
    majorityYear: ValidYear,
    desiredBulk: number,
    desiredIntruders: number
  ): string[] => {
    const availMaj = Array.from(unassigned).filter(
      (id) => !byId[id].isRare && byId[id].year === majorityYear
    ).length;
    if (availMaj < 4) return [];
    const bulkCount = Math.min(availMaj, desiredBulk);
    const bulk = pickByYear(majorityYear, bulkCount);
    const intruders = pickNonYear(majorityYear, desiredIntruders);
    return shuffleWithRng([...bulk, ...intruders], rng);
  };

  // Siempre al menos 1 bloque Timsort (incluso con 10 hojas: 4 de 2021 + 1 colado = 5 en E1-F2)
  const desiredBulk1 = Math.max(4, Math.min(10, Math.round(totalSheets * 0.1)));
  const blockE1F2 = buildTimsortBlock(2021, desiredBulk1, totalSheets >= 40 ? 2 : 1);

  const blockE2F3 =
    totalSheets >= 35
      ? buildTimsortBlock(
          2023,
          Math.max(5, Math.min(9, Math.round(totalSheets * 0.09))),
          totalSheets >= 65 ? 2 : 1
        )
      : [];

  const blockE4F2 =
    totalSheets >= 65
      ? buildTimsortBlock(
          2025,
          Math.max(6, Math.min(10, Math.round(totalSheets * 0.1))),
          1
        )
      : [];

  const rareIds = pickRares();
  const remainingNormal = shuffleWithRng(Array.from(unassigned), rng);

  // Estante mezclado E5-F3 solo cuando hay suficientes hojas (>= 30)
  const mixedShelfCount =
    totalSheets >= 30 ? Math.min(10, Math.floor(remainingNormal.length * 0.16)) : 0;
  const mixedShelfIds = remainingNormal.slice(0, mixedShelfCount);
  const floorNormalIds = remainingNormal.slice(mixedShelfCount);

  // Repartir entre cajas del suelo activas (3 cajas en 10..18 hojas, 4 en 19..28, 5 en 29..100)
  const activeFloorBoxCount = totalSheets <= 18 ? 3 : totalSheets <= 28 ? 4 : 5;
  const floorBuckets: string[][] = [[], [], [], [], []];

  // 1 hoja ! RARA por caja activa (round-robin)
  rareIds.forEach((rid, idx) => {
    floorBuckets[idx % activeFloorBoxCount].push(rid);
  });
  floorNormalIds.forEach((nid, idx) => {
    floorBuckets[idx % activeFloorBoxCount].push(nid);
  });
  for (let i = 0; i < 5; i++) {
    floorBuckets[i] = shuffleWithRng(floorBuckets[i], rng);
  }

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
      sheetIds: floorBuckets[0]
    },
    {
      id: 'CAJA_PISO_2',
      label: 'Caja Piso #2 (Centro)',
      kind: 'FLOOR_BOX',
      sheetIds: floorBuckets[1]
    },
    {
      id: 'CAJA_PISO_3',
      label: 'Caja Piso #3 (Blanca)',
      kind: 'FLOOR_BOX',
      sheetIds: floorBuckets[2]
    },
    {
      id: 'CAJA_PISO_4',
      label: 'Caja Piso #4 (Ventana)',
      kind: 'FLOOR_BOX',
      sheetIds: floorBuckets[3]
    },
    {
      id: 'CAJA_PISO_5',
      label: 'Caja Piso #5 (Escritorio)',
      kind: 'FLOOR_BOX',
      sheetIds: floorBuckets[4]
    },
    {
      id: 'RED_E1_F2',
      label: 'Estante E1-F2 (Semi-ordenado 2021)',
      kind: 'SHELF_CUBICLE',
      cubicleCode: 'E1-F2',
      timsortMajorityYear: blockE1F2.length >= 4 ? 2021 : undefined,
      sheetIds: blockE1F2
    },
    {
      id: 'RED_E2_F3',
      label: 'Estante E2-F3 (Semi-ordenado 2023)',
      kind: 'SHELF_CUBICLE',
      cubicleCode: 'E2-F3',
      timsortMajorityYear: blockE2F3.length >= 4 ? 2023 : undefined,
      sheetIds: blockE2F3
    },
    {
      id: 'RED_E4_F2',
      label: 'Estante E4-F2 (Semi-ordenado 2025)',
      kind: 'SHELF_CUBICLE',
      cubicleCode: 'E4-F2',
      timsortMajorityYear: blockE4F2.length >= 4 ? 2025 : undefined,
      sheetIds: blockE4F2
    },
    {
      id: 'RED_E5_F3',
      label: 'Estante E5-F3 (Mezclado)',
      kind: 'SHELF_CUBICLE',
      cubicleCode: 'E5-F3',
      sheetIds: mixedShelfIds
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
    if (def.cubicleCode && def.sheetIds.length > 0) {
      redCubicleSet.add(def.cubicleCode);
    }
    for (const sheetId of def.sheetIds) {
      byId[sheetId].location = { kind: 'RED_SOURCE', sourceId: def.id };
    }
  }

  // 6. Crear los 48 cubículos físicos definitivos (Columna E1..E7 = Año, Fila F1..F4 = Turno, E8-F1 = ! RARAS)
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

  if (!cubicles[RARAS_REVIEW_CUBICLE]) {
    throw new Error(`Cubículo de revisión ${RARAS_REVIEW_CUBICLE} no inicializado`);
  }

  // 7. Mesas de trabajo independientes (filtrando a los años que realmente tienen hojas en esta partida)
  const presentYears = new Set<ValidYear>();
  for (const s of rawSheets) {
    if (!s.isRare && s.year) presentYears.add(s.year as ValidYear);
  }
  const makeDesk = (deskId: DeskId, ownerRole: 'A' | 'B' | 'C', nominalYears: ValidYear[]): DeskState => {
    const activeYears = nominalYears.filter((y) => presentYears.has(y));
    return {
      deskId,
      ownerRole,
      years: activeYears,
      activeYearIndex: 0,
      microStep: activeYears.length > 0 ? 'MICRO_1_TURNO' : 'DONE',
      sortedTurnosInMicro1: [],
      activeTurnoForMes: null,
      sortedTurnosInMicro2: [],
      activeTurnoForSeal: null,
      pendingDuplicateGroupId: null,
      pendingCardstockAdded: false,
      sealedTurnos: []
    };
  };

  const desks: Record<DeskId, DeskState> = {
    MESA_A: makeDesk('MESA_A', 'A', [2020, 2021]),
    MESA_B: makeDesk('MESA_B', 'B', [2022, 2023]),
    MESA_C: makeDesk('MESA_C', 'C', [2024, 2025, 2026])
  };

  return {
    configuredSheetCount: totalSheets,
    sheets: byId,
    sheetOrder: rawSheets.map((s) => s.id),
    redSources,
    redSourceOrder,
    cubicles,
    cubicleOrder,
    desks
  };
}
