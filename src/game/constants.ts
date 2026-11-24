import type { DeskId, MonthIndex, RoleId, RoleInfo, TurnoId, TurnoInfo, ValidYear, YellowBoxKey } from './types';

export const MIN_SHEET_COUNT = 10;
export const MAX_SHEET_COUNT = 100;
export const DEFAULT_SHEET_COUNT = 10;

export function clampSheetCount(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SHEET_COUNT;
  return Math.max(MIN_SHEET_COUNT, Math.min(MAX_SHEET_COUNT, Math.round(value)));
}

export const ROLE_ORDER: RoleId[] = ['A', 'B', 'C'];

export const ROLES: Record<RoleId, RoleInfo> = {
  A: {
    id: 'A',
    name: 'Orlando Dorival',
    shortName: 'Orlando',
    badge: 'Rol A · 2020–2021',
    colorHex: '#2563eb',
    softBgHex: 'rgba(37, 99, 235, 0.18)',
    reduceYears: [2020, 2021],
    deskId: 'MESA_A',
    deskLabel: 'Mesa A (2020–2021)'
  },
  B: {
    id: 'B',
    name: 'Felix Ugarte',
    shortName: 'Felix',
    badge: 'Rol B · 2022–2023',
    colorHex: '#d97706',
    softBgHex: 'rgba(217, 119, 6, 0.18)',
    reduceYears: [2022, 2023],
    deskId: 'MESA_B',
    deskLabel: 'Mesa B (2022–2023)'
  },
  C: {
    id: 'C',
    name: 'José Sócola',
    shortName: 'José',
    badge: 'Rol C · Líder · 2024–2026',
    colorHex: '#7c3aed',
    softBgHex: 'rgba(124, 58, 237, 0.18)',
    reduceYears: [2024, 2025, 2026],
    deskId: 'MESA_C',
    deskLabel: 'Mesa C (2024–2026)'
  }
};

export const DESK_BY_ROLE: Record<RoleId, DeskId> = {
  A: 'MESA_A',
  B: 'MESA_B',
  C: 'MESA_C'
};

export const VALID_YEARS: ValidYear[] = [2020, 2021, 2022, 2023, 2024, 2025, 2026];

export const YELLOW_BOX_KEYS: YellowBoxKey[] = [
  '2020',
  '2021',
  '2022',
  '2023',
  '2024',
  '2025',
  '2026',
  'RARAS'
];

export const MONTHS: Record<MonthIndex, string> = {
  1: 'Ene',
  2: 'Feb',
  3: 'Mar',
  4: 'Abr',
  5: 'May',
  6: 'Jun',
  7: 'Jul',
  8: 'Ago',
  9: 'Sep',
  10: 'Oct',
  11: 'Nov',
  12: 'Dic'
};

export const TURNO_ORDER: TurnoId[] = [1, 2, 3, 4];

export const TURNOS: Record<TurnoId, TurnoInfo> = {
  1: {
    id: 1,
    label: 'Turno 1 · Cartulina Amarilla',
    shortLabel: 'T1 Amarilla',
    colorName: 'Amarilla',
    colorHex: '#facc15',
    textHex: '#1f2937',
    fila: 1
  },
  2: {
    id: 2,
    label: 'Turno 2 · Cartulina Azul',
    shortLabel: 'T2 Azul',
    colorName: 'Azul',
    colorHex: '#38bdf8',
    textHex: '#0f172a',
    fila: 2
  },
  3: {
    id: 3,
    label: 'Turno 3 · Cartulina Verde',
    shortLabel: 'T3 Verde',
    colorName: 'Verde',
    colorHex: '#4ade80',
    textHex: '#052e16',
    fila: 3
  },
  4: {
    id: 4,
    label: 'Turno 4 · Cartulina Rosada',
    shortLabel: 'T4 Rosada',
    colorName: 'Rosada',
    colorHex: '#f472b6',
    textHex: '#4a044e',
    fila: 4
  }
};

/**
 * Mapeo físico de estantes blancos modulares (2 columnas x 6 filas por mueble):
 * - Pared fondo (3 muebles = columnas E1..E6, filas F1..F6)
 * - Pared izquierda (1 mueble = columnas E7..E8, filas F1..F6)
 *
 * Asignación de cubículos Verdes por Año y Turno:
 * - E1 = 2020 (F1..F4 = Turnos 1..4)
 * - E2 = 2021 (F1..F4 = Turnos 1..4)
 * - E3 = 2022 (F1..F4 = Turnos 1..4)  [arranca vacía como zona limpia inicial, fiel a foto 2]
 * - E4 = 2023 (F1..F4 = Turnos 1..4)
 * - E5 = 2024 (F1..F4 = Turnos 1..4)
 * - E6 = 2025 (F1..F4 = Turnos 1..4)  [parte vacía inicial, fiel a foto 2]
 * - E7 = 2026 (F1..F4 = Turnos 1..4)  [vacía inicial]
 * - E8-F1 = Bandeja ! RARAS (Revisión con el Líder)
 */
export const YEAR_TO_ESTANTE: Record<ValidYear, number> = {
  2020: 1,
  2021: 2,
  2022: 3,
  2023: 4,
  2024: 5,
  2025: 6,
  2026: 7
};

export const RARAS_REVIEW_CUBICLE = 'E8-F1';

export function getTargetCubicleCode(year: ValidYear, turno: TurnoId): string {
  const estante = YEAR_TO_ESTANTE[year];
  const fila = TURNOS[turno].fila;
  return `E${estante}-F${fila}`;
}

export function getOwnerRoleForYear(year: ValidYear): RoleId {
  if (year === 2020 || year === 2021) return 'A';
  if (year === 2022 || year === 2023) return 'B';
  return 'C';
}

export function getDeskIdForYear(year: ValidYear): DeskId {
  return DESK_BY_ROLE[getOwnerRoleForYear(year)];
}

export function getNextRoleInCycle(role: RoleId): RoleId {
  const idx = ROLE_ORDER.indexOf(role);
  return ROLE_ORDER[(idx + 1) % ROLE_ORDER.length];
}
