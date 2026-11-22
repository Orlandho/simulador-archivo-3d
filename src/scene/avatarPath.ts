import type { RoleId } from '../game/types';

export interface Point2D {
  x: number;
  z: number;
}

export interface Box2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * Zona central ocupada por las 8 cajas Amarillas (x ∈ [-2.60, 1.70], z ∈ [-0.92, 0.84])
 * con margen de seguridad para el radio físico del avatar.
 */
export const YELLOW_ZONE_OBSTACLE: Box2D = {
  minX: -2.9,
  maxX: 2.0,
  minZ: -1.15,
  maxZ: 1.15
};

/** Mesa A (x ∈ [-3.31, -1.39], z ∈ [2.06, 2.98]) con margen de seguridad */
export const MESA_A_OBSTACLE: Box2D = {
  minX: -3.48,
  maxX: -1.22,
  minZ: 1.88,
  maxZ: 3.04
};

/** Mesa B (x ∈ [-0.41, 1.51], z ∈ [2.06, 2.98]) con margen de seguridad */
export const MESA_B_OBSTACLE: Box2D = {
  minX: -0.58,
  maxX: 1.68,
  minZ: 1.88,
  maxZ: 3.04
};

/** Escritorio oscuro Mesa C (x ∈ [3.92, 4.84], z ∈ [-0.74, 1.18]) con margen */
export const MESA_C_OBSTACLE: Box2D = {
  minX: 3.85,
  maxX: 4.95,
  minZ: -0.88,
  maxZ: 1.32
};

/** Silla ergonómica frente al escritorio oscuro (centro 3.38, 0.68) unida al frente de Mesa C */
export const CHAIR_OBSTACLE: Box2D = {
  minX: 2.95,
  maxX: 3.92,
  minZ: 0.25,
  maxZ: 1.32
};

export const ROOM_OBSTACLES: readonly Box2D[] = [
  YELLOW_ZONE_OBSTACLE,
  MESA_A_OBSTACLE,
  MESA_B_OBSTACLE,
  MESA_C_OBSTACLE,
  CHAIR_OBSTACLE
];

/** Pasillo libre izquierdo por defecto (entre estante E7/E8 en x=-4.57 y cajas Amarillas en x=-2.60) */
export const LEFT_AISLE_X = -3.2;
/** Pasillo libre derecho por defecto (entre cajas Amarillas en x=1.70 y silla en x=3.10) */
export const RIGHT_AISLE_X = 2.55;
/** Pasillo libre norte (entre cajas del suelo y cajas Amarillas) */
export const NORTH_AISLE_Z = -1.48;
/** Pasillo libre sur (entre cajas Amarillas y mesas A/B) */
export const SOUTH_AISLE_Z = 1.48;
/** Pasillo detrás de mesas A/B */
export const FAR_SOUTH_AISLE_Z = 3.22;

/** Carriles paralelos por rol para evitar que Orlando, Felix y José se crucen pegados */
export const LEFT_LANE_BY_ROLE: Record<RoleId, number> = {
  A: -3.1,
  B: -3.76,
  C: -3.44
};

export const RIGHT_LANE_BY_ROLE: Record<RoleId, number> = {
  A: 2.3,
  B: 2.55,
  C: 2.76
};

export const SOUTH_LANE_BY_ROLE: Record<RoleId, number> = {
  A: 1.32,
  B: 1.66,
  C: 1.48
};

/** Prueba exacta de intersección segmento-AABB en 2D (algoritmo slab / Liang-Barsky). */
export function segmentIntersectsBox(a: Point2D, b: Point2D, box: Box2D): boolean {
  let tMin = 0;
  let tMax = 1;
  const dx = b.x - a.x;
  const dz = b.z - a.z;

  if (Math.abs(dx) < 1e-8) {
    if (a.x < box.minX || a.x > box.maxX) return false;
  } else {
    const invDx = 1 / dx;
    let t1 = (box.minX - a.x) * invDx;
    let t2 = (box.maxX - a.x) * invDx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  if (Math.abs(dz) < 1e-8) {
    if (a.z < box.minZ || a.z > box.maxZ) return false;
  } else {
    const invDz = 1 / dz;
    let t1 = (box.minZ - a.z) * invDz;
    let t2 = (box.maxZ - a.z) * invDz;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  return tMax >= tMin;
}

export function pointInsideBox(p: Point2D, box: Box2D): boolean {
  return p.x >= box.minX && p.x <= box.maxX && p.z >= box.minZ && p.z <= box.maxZ;
}

export function pointInsideAnyObstacle(
  p: Point2D,
  obstacles: readonly Box2D[] = ROOM_OBSTACLES
): boolean {
  for (const box of obstacles) {
    if (pointInsideBox(p, box)) return true;
  }
  return false;
}

export function segmentIntersectsAnyObstacle(
  a: Point2D,
  b: Point2D,
  obstacles: readonly Box2D[] = ROOM_OBSTACLES
): boolean {
  for (const box of obstacles) {
    if (segmentIntersectsBox(a, b, box)) return true;
  }
  return false;
}

function buildCorridorNodes(role?: RoleId): Point2D[] {
  const leftX = role ? LEFT_LANE_BY_ROLE[role] : LEFT_AISLE_X;
  const rightX = role ? RIGHT_LANE_BY_ROLE[role] : RIGHT_AISLE_X;
  const southZ = role ? SOUTH_LANE_BY_ROLE[role] : SOUTH_AISLE_Z;

  return [
    // Pasillo lateral izquierdo (carril del rol)
    { x: leftX, z: NORTH_AISLE_Z },
    { x: leftX, z: southZ },
    // Pasillo lateral derecho (carril del rol, entre cajas Amarillas y silla)
    { x: rightX, z: NORTH_AISLE_Z },
    { x: rightX, z: southZ },
    // Salidas despejadas alrededor de MESA_A y MESA_B
    { x: -3.76, z: southZ },
    { x: -3.76, z: FAR_SOUTH_AISLE_Z },
    { x: -0.9, z: southZ },
    { x: -0.9, z: FAR_SOUTH_AISLE_Z },
    { x: 2.1, z: southZ },
    { x: 2.1, z: FAR_SOUTH_AISLE_Z },
    // Conectores este cerca de MESA_C y debajo de la silla
    { x: 3.55, z: NORTH_AISLE_Z },
    { x: 3.05, z: southZ }
  ];
}

function simplifyWaypoints(from: Point2D, waypoints: Point2D[], to: Point2D): Point2D[] {
  const chain = [from, ...waypoints, to];
  const kept: Point2D[] = [from];
  let idx = 0;

  // Greedy line-of-sight pruning: salta nodos intermedios solo si el segmento directo despeja todos los obstáculos
  while (idx < chain.length - 1) {
    let bestNext = idx + 1;
    for (let j = chain.length - 1; j > idx + 1; j--) {
      if (!segmentIntersectsAnyObstacle(chain[idx], chain[j])) {
        bestNext = j;
        break;
      }
    }
    kept.push(chain[bestNext]);
    idx = bestNext;
  }

  // Filtrar duplicados muy cercanos solo si eliminarlos sigue dejando el segmento libre de obstáculos
  const result: Point2D[] = [];
  for (let i = 1; i < kept.length - 1; i++) {
    const prev = result.length > 0 ? result[result.length - 1] : from;
    const pt = kept[i];
    const next = kept[i + 1];
    const nearPrev = Math.hypot(pt.x - prev.x, pt.z - prev.z) < 0.06;
    const nearNext = Math.hypot(pt.x - next.x, pt.z - next.z) < 0.06;
    if ((nearPrev || nearNext) && !segmentIntersectsAnyObstacle(prev, next)) {
      continue;
    }
    result.push(pt);
  }
  return result;
}

/**
 * Calcula waypoints intermedios de pasillo mediante grafo de visibilidad + Dijkstra
 * para que ningún avatar atraviese las 8 cajas Amarillas, MESA_A, MESA_B, MESA_C ni la silla.
 * Cuando se indica `role`, asigna carriles paralelos para evitar choques entre avatares.
 */
export function computeAvatarWaypoints(
  from: Point2D,
  to: Point2D,
  role?: RoleId
): Point2D[] {
  if (!segmentIntersectsAnyObstacle(from, to)) {
    return [];
  }

  const corridor = buildCorridorNodes(role);
  const nodes: Point2D[] = [from, ...corridor, to];
  const n = nodes.length;
  const startIdx = 0;
  const goalIdx = n - 1;

  // Construir grafo solo con segmentos 100% libres de obstáculos
  const adj: Array<Array<{ to: number; cost: number }>> = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (!segmentIntersectsAnyObstacle(nodes[i], nodes[j])) {
        const cost = Math.hypot(nodes[j].x - nodes[i].x, nodes[j].z - nodes[i].z);
        adj[i].push({ to: j, cost });
        adj[j].push({ to: i, cost });
      }
    }
  }

  // Respaldo defensivo si un extremo cayó ligeramente dentro de un margen de obstáculo
  for (const endpoint of [startIdx, goalIdx]) {
    if (adj[endpoint].length === 0) {
      let bestNode = 1;
      let bestDist = Infinity;
      for (let k = 1; k < n - 1; k++) {
        const d = Math.hypot(nodes[k].x - nodes[endpoint].x, nodes[k].z - nodes[endpoint].z);
        if (d < bestDist) {
          bestDist = d;
          bestNode = k;
        }
      }
      adj[endpoint].push({ to: bestNode, cost: bestDist });
      adj[bestNode].push({ to: endpoint, cost: bestDist });
    }
  }

  // Dijkstra exacto (n <= 14)
  const dist = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const visited = new Array<boolean>(n).fill(false);
  dist[startIdx] = 0;

  for (let step = 0; step < n; step++) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      if (!visited[i] && dist[i] < best) {
        best = dist[i];
        u = i;
      }
    }
    if (u === -1 || u === goalIdx) break;
    visited[u] = true;

    for (const edge of adj[u]) {
      const nd = dist[u] + edge.cost;
      if (nd < dist[edge.to]) {
        dist[edge.to] = nd;
        prev[edge.to] = u;
      }
    }
  }

  if (prev[goalIdx] === -1) {
    return [];
  }

  const rawWaypoints: Point2D[] = [];
  let cur = prev[goalIdx];
  while (cur !== -1 && cur !== startIdx) {
    rawWaypoints.push(nodes[cur]);
    cur = prev[cur];
  }
  rawWaypoints.reverse();

  return simplifyWaypoints(from, rawWaypoints, to);
}
