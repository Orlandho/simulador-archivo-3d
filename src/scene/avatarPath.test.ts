import { describe, expect, it } from 'vitest';
import { createRng } from '../game/dataset';
import type { RoleId } from '../game/types';
import {
  computeAvatarWaypoints,
  LEFT_AISLE_X,
  LEFT_LANE_BY_ROLE,
  pointInsideAnyObstacle,
  RIGHT_AISLE_X,
  RIGHT_LANE_BY_ROLE,
  ROOM_OBSTACLES,
  segmentIntersectsAnyObstacle,
  type Point2D
} from './avatarPath';

function assertPathClearsAllObstacles(from: Point2D, to: Point2D, role?: RoleId): Point2D[] {
  const waypoints = computeAvatarWaypoints(from, to, role);
  const fullPath = [from, ...waypoints, to];
  for (let i = 0; i < fullPath.length - 1; i++) {
    const intersects = segmentIntersectsAnyObstacle(fullPath[i], fullPath[i + 1], ROOM_OBSTACLES);
    expect(
      intersects,
      `Segment (${fullPath[i].x.toFixed(2)},${fullPath[i].z.toFixed(2)}) -> (${fullPath[i + 1].x.toFixed(2)},${fullPath[i + 1].z.toFixed(2)}) crossed an obstacle (role=${role ?? 'default'})`
    ).toBe(false);
  }
  return waypoints;
}

describe('computeAvatarWaypoints (evita cajas Amarillas, mesas A/B/C y silla)', () => {
  it('devuelve ruta directa vacía cuando el segmento ya está despejado', () => {
    expect(computeAvatarWaypoints({ x: -3.2, z: -1.55 }, { x: 2.25, z: -1.55 })).toEqual([]);
    expect(computeAvatarWaypoints({ x: -2.95, z: 1.48 }, { x: 2.25, z: 1.48 })).toEqual([]);
    expect(computeAvatarWaypoints({ x: -3.2, z: -1.55 }, { x: -3.2, z: 1.48 })).toEqual([]);
  });

  it('bordea por el pasillo lateral izquierdo o derecho al cruzar norte <-> sur en PASO_1A_MAP', () => {
    // Sin rol explícito usa pasillos por defecto
    const wpLeft = assertPathClearsAllObstacles({ x: -1.72, z: -1.55 }, { x: -0.45, z: 1.48 });
    expect(wpLeft.length).toBeGreaterThanOrEqual(2);
    expect(wpLeft[0].x).toBe(LEFT_AISLE_X);

    const wpRight = assertPathClearsAllObstacles({ x: 1.89, z: -1.55 }, { x: 2.25, z: 1.48 });
    expect(wpRight.length).toBeGreaterThanOrEqual(1);
    expect(wpRight[0].x).toBe(RIGHT_AISLE_X);

    // Con roles explícitos asigna carriles laterales separados (A vs B) para evitar choques
    const wpA = assertPathClearsAllObstacles({ x: -1.72, z: -1.55 }, { x: -0.45, z: 1.48 }, 'A');
    const wpB = assertPathClearsAllObstacles({ x: -1.72, z: -1.55 }, { x: -0.45, z: 1.48 }, 'B');
    expect(wpA[0].x).toBe(LEFT_LANE_BY_ROLE.A);
    expect(wpB[0].x).toBe(LEFT_LANE_BY_ROLE.B);
    expect(Math.abs(wpA[0].x - wpB[0].x)).toBeGreaterThanOrEqual(0.5);

    const wpCRight = assertPathClearsAllObstacles({ x: 1.89, z: -1.55 }, { x: 2.25, z: 1.48 }, 'C');
    expect(wpCRight[0].x).toBe(RIGHT_LANE_BY_ROLE.C);
  });

  it('evita MESA_A, MESA_B, MESA_C y la silla en todas las transiciones reales entre fases', () => {
    // Re-enrutamiento en medio del pasillo lateral
    assertPathClearsAllObstacles({ x: LEFT_AISLE_X, z: 0.0 }, { x: -1.0, z: -1.55 }, 'A');
    assertPathClearsAllObstacles({ x: RIGHT_AISLE_X, z: 0.1 }, { x: -0.45, z: 1.48 }, 'C');

    // MAP -> REDUCE (incluyendo esquina de MESA_A)
    assertPathClearsAllObstacles({ x: -2.98, z: 1.32 }, { x: -3.57, z: 3.08 }, 'A');
    assertPathClearsAllObstacles({ x: -1.72, z: -1.55 }, { x: -0.67, z: 3.08 }, 'B');
    assertPathClearsAllObstacles({ x: -0.45, z: 1.48 }, { x: 3.82, z: -1.0 }, 'C');

    // REDUCE -> PASO_FINAL_RARAS (antes A cruzaba MESA_A+MESA_B y B cruzaba MESA_B)
    const wpARaras = assertPathClearsAllObstacles({ x: -3.57, z: 3.08 }, { x: 1.55, z: 1.65 }, 'A');
    expect(wpARaras.length).toBeGreaterThanOrEqual(1);
    const wpBRaras = assertPathClearsAllObstacles({ x: -0.67, z: 3.08 }, { x: 2.45, z: 1.65 }, 'B');
    expect(wpBRaras.length).toBeGreaterThanOrEqual(1);
    assertPathClearsAllObstacles({ x: 3.82, z: -1.0 }, { x: -3.55, z: -1.55 }, 'C');

    // MESA_C -> COMPLETADO (antes cruzaba la silla en x=3.38, z=0.68)
    const wpCChair = assertPathClearsAllObstacles({ x: 3.82, z: -1.0 }, { x: 3.05, z: 1.65 }, 'C');
    expect(wpCChair.length).toBeGreaterThanOrEqual(1);

    // Cruce entre pasillos opuestos dentro de la banda Z
    assertPathClearsAllObstacles({ x: LEFT_AISLE_X, z: 0.2 }, { x: RIGHT_AISLE_X, z: -0.1 }, 'B');
  });

  it('fuzz determinístico de 1500 pares aleatorios en todo el cuarto despeja los 5 obstáculos', () => {
    const rng = createRng(20261122);
    const roles: Array<RoleId | undefined> = ['A', 'B', 'C', undefined];
    let tested = 0;

    for (let i = 0; i < 8000 && tested < 1500; i++) {
      const from: Point2D = { x: -4.2 + rng() * 8.1, z: -1.9 + rng() * 5.3 };
      const to: Point2D = { x: -4.2 + rng() * 8.1, z: -1.9 + rng() * 5.3 };
      if (pointInsideAnyObstacle(from) || pointInsideAnyObstacle(to)) continue;
      const role = roles[tested % roles.length];
      assertPathClearsAllObstacles(from, to, role);
      tested++;
    }
    expect(tested).toBe(1500);
  });
});
