import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DESK_BY_ROLE, RARAS_REVIEW_CUBICLE, ROLES, TURNO_ORDER, TURNOS, YELLOW_BOX_KEYS } from '../game/constants';
import type { ArchiveGameEngine } from '../game/engine';
import type { DeskId, PhaseId, RoleId, YellowBoxKey } from '../game/types';
import type { AvatarVisual, HeldVisualMode } from './AvatarBuilder';
import { computeAvatarWaypoints, pointInsideAnyObstacle } from './avatarPath';
import { FirstPersonRig, type FirstPersonGesture } from './FirstPersonRig';
import {
  buildFilingRoom,
  type BeaconOrientation,
  type InteractiveUserData,
  type RoomHandles
} from './RoomBuilder';
import { drawLabelOnCanvas, drawWhiteboardCanvas } from './Textures';

export type CameraPreset = 'overview' | 'shelves' | 'central' | 'desks';
export type CameraPovMode = '3rd' | '1st' | '4th';
export type GraphicsQuality = 'low' | 'standard' | 'high';

export type ChoreographyKind =
  | 'TAG_SEMAFORO'
  | 'PICK_MAP'
  | 'DEPOSIT_YELLOW'
  | 'REDUCE_TURNO'
  | 'REDUCE_MES'
  | 'APPLY_POST_IT'
  | 'INSERT_CARDSTOCK'
  | 'SEAL_CUBICLE'
  | 'SEAL_RARAS';

export interface ChoreographyRequest {
  kind: ChoreographyKind;
  actorRole: RoleId;
  targetId: string;
  heldMode: HeldVisualMode;
  accentHex?: string | null;
  sheetTitle?: string;
  sheetSubtitle?: string;
  /** Retener el incremento visual de un contenedor hasta el instante exacto en que las manos sueltan el papel */
  deferredTargetId?: string;
  deferredCount?: number;
}

export interface ChoreographySnapshot {
  active: boolean;
  kind: ChoreographyKind | null;
  stage: 'WALK' | 'ACT' | null;
  actorRole: RoleId | null;
  progress: number;
  firstPersonVisible: boolean;
  firstPersonHolding: HeldVisualMode;
}

export interface BeaconScreenInfo {
  visible: boolean;
  inView: boolean;
  x: number;
  y: number;
  angleRad: number;
  colorHex: string;
}

interface ActiveChoreography {
  req: ChoreographyRequest;
  stage: 'WALK' | 'ACT';
  standPoint: THREE.Vector3;
  targetWorld: THREE.Vector3;
  actElapsed: number;
  actDuration: number;
  midpointApplied: boolean;
  gesture: FirstPersonGesture;
  /** Altura relativa del gesto (bajo = caja piso, medio = mesa, alto = estante superior) */
  targetHeight: number;
}

interface SettlePulse {
  mesh: THREE.Object3D;
  baseScaleY: number;
  elapsed: number;
  duration: number;
}

const WALK_SPEED_MPS = 2.15;

const CAMERA_PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  overview: { pos: [0.15, 5.65, 7.85], target: [0.05, 1.05, -0.78] },
  shelves: { pos: [-1.25, 2.15, 3.85], target: [-1.85, 1.48, -3.75] },
  central: { pos: [0.25, 4.15, 4.15], target: [-0.45, 0.35, -0.35] },
  desks: { pos: [-0.35, 3.65, 6.15], target: [0.25, 0.85, 1.55] }
};

function lerpAngle(current: number, target: number, alpha: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

export class SceneManager {
  private container: HTMLElement;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private controls: OrbitControls;
  private room: RoomHandles;
  private fpRig: FirstPersonRig;

  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private pointerDownPos = { x: 0, y: 0 };

  private cameraGoalPos: THREE.Vector3 | null = null;
  private cameraGoalTarget: THREE.Vector3 | null = null;
  private targetFov = 48;
  private povMode: CameraPovMode = '3rd';
  private lastFocusKey: string | null = null;
  private lastPhase: PhaseId | null = null;
  private lastEngine: ArchiveGameEngine | null = null;
  public autoFocusEnabled = true;

  private activeChoreography: ActiveChoreography | null = null;
  private deferredYellowDeltas = new Map<YellowBoxKey, number>();
  private deferredHiddenCubicles = new Set<string>();
  private deferredHiddenDeskPostIt = new Set<DeskId>();
  private deferredHiddenDeskCardstock = new Set<DeskId>();
  private seenNonEmptyFloorBoxes = new Set<string>();
  private settlePulses: SettlePulse[] = [];

  private pulsingObjects: Array<{ mat: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial; baseHex: number }> = [];
  private activeRole: RoleId = 'A';
  private activeSheetTitle = '';
  private activeSheetSubtitle = '';
  private activeAccentHex: string | null = null;
  private beaconFlareTimer = 0;
  private activeTargetWorld = new THREE.Vector3(0, 0.8, 0);
  private graphicsQuality: GraphicsQuality = 'standard';
  private pmremGenerator: THREE.PMREMGenerator | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private clock = new THREE.Clock();
  private rafId = 0;

  private onInteract: (data: InteractiveUserData) => void;
  private onHoverText: (text: string | null) => void;
  private onBeaconUpdate?: (info: BeaconScreenInfo) => void;

  constructor(
    container: HTMLElement,
    onInteract: (data: InteractiveUserData) => void,
    onHoverText: (text: string | null) => void,
    onBeaconUpdate?: (info: BeaconScreenInfo) => void
  ) {
    this.container = container;
    this.onInteract = onInteract;
    this.onHoverText = onHoverText;
    this.onBeaconUpdate = onBeaconUpdate;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1f2024);
    this.scene.fog = new THREE.Fog(0x1f2024, 16, 30);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(48, w / h, 0.06, 45);
    this.camera.position.set(...CAMERA_PRESETS.overview.pos);
    this.scene.add(this.camera);

    this.fpRig = new FirstPersonRig(this.camera);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(...CAMERA_PRESETS.overview.target);
    this.applyControlsConstraintsForMode('3rd');

    this.controls.addEventListener('start', () => {
      this.cameraGoalPos = null;
      this.cameraGoalTarget = null;
    });

    this.room = buildFilingRoom(this.scene);
    this.setGraphicsQuality('standard');

    this.bindEvents();
    this.animate();
  }

  private ensureRoomEnvironment(): THREE.Texture {
    if (!this.envRT) {
      this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
      const roomEnv = new RoomEnvironment();
      this.envRT = this.pmremGenerator.fromScene(roomEnv, 0.04);
      roomEnv.dispose();
    }
    return this.envRT.texture;
  }

  private resizeSunShadowMap(size: number): void {
    const sun = this.room.lighting.sunLight;
    if (sun.shadow.mapSize.x === size && sun.shadow.mapSize.y === size) return;
    sun.shadow.mapSize.set(size, size);
    if (sun.shadow.map) {
      sun.shadow.map.dispose();
      sun.shadow.map = null;
    }
    sun.shadow.needsUpdate = true;
  }

  public getGraphicsQuality(): GraphicsQuality {
    return this.graphicsQuality;
  }

  public setGraphicsQuality(quality: GraphicsQuality): void {
    this.graphicsQuality = quality;
    const dpr = window.devicePixelRatio || 1;
    const { sunLight, hemiLight, ceilingFill, highBounceLight, sunBeams, floorMat } = this.room.lighting;

    if (quality === 'low') {
      this.renderer.setPixelRatio(1);
      this.renderer.shadowMap.enabled = false;
      sunLight.castShadow = false;
      this.scene.environment = null;
      hemiLight.intensity = 1.15;
      sunLight.intensity = 1.05;
      ceilingFill.intensity = 0.55;
      highBounceLight.intensity = 0;
      sunBeams.visible = false;
      floorMat.roughness = 0.58;
      floorMat.metalness = 0.02;
      this.renderer.toneMappingExposure = 1.02;
    } else if (quality === 'standard') {
      this.renderer.setPixelRatio(Math.min(dpr, 1.5));
      this.renderer.shadowMap.enabled = true;
      sunLight.castShadow = true;
      this.resizeSunShadowMap(1024);
      this.scene.environment = this.ensureRoomEnvironment();
      this.scene.environmentIntensity = 0.28;
      hemiLight.intensity = 1.02;
      sunLight.intensity = 1.24;
      ceilingFill.intensity = 0.52;
      highBounceLight.intensity = 0;
      sunBeams.visible = false;
      floorMat.roughness = 0.42;
      floorMat.metalness = 0.06;
      this.renderer.toneMappingExposure = 1.05;
    } else {
      this.renderer.setPixelRatio(Math.min(dpr, 2));
      this.renderer.shadowMap.enabled = true;
      sunLight.castShadow = true;
      this.resizeSunShadowMap(2048);
      this.scene.environment = this.ensureRoomEnvironment();
      this.scene.environmentIntensity = 0.62;
      hemiLight.intensity = 0.92;
      sunLight.intensity = 1.38;
      ceilingFill.intensity = 0.46;
      highBounceLight.intensity = 1.45;
      sunBeams.visible = true;
      floorMat.roughness = 0.3;
      floorMat.metalness = 0.12;
      this.renderer.toneMappingExposure = 1.08;
    }

    floorMat.needsUpdate = true;
    this.renderer.shadowMap.needsUpdate = true;
  }

  public setDebugCameraView(pos: [number, number, number], target: [number, number, number]): void {
    this.cameraGoalPos = null;
    this.cameraGoalTarget = null;
    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.controls.target.set(target[0], target[1], target[2]);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  private applyControlsConstraintsForMode(mode: CameraPovMode): void {
    if (mode === '1st') {
      this.controls.minDistance = 0.05;
      this.controls.maxDistance = 0.9;
      this.controls.minPolarAngle = 0.22;
      this.controls.maxPolarAngle = Math.PI * 0.85;
      this.controls.enablePan = false;
      this.targetFov = 62;
    } else if (mode === '3rd') {
      this.controls.minDistance = 1.1;
      this.controls.maxDistance = 10.5;
      this.controls.minPolarAngle = 0.18;
      this.controls.maxPolarAngle = Math.PI * 0.48;
      this.controls.enablePan = true;
      this.targetFov = 48;
    } else {
      this.controls.minDistance = 2.0;
      this.controls.maxDistance = 13.0;
      this.controls.minPolarAngle = 0.18;
      this.controls.maxPolarAngle = Math.PI * 0.47;
      this.controls.enablePan = true;
      this.targetFov = 46;
    }
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;

    dom.addEventListener('pointerdown', (e) => {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
    });

    dom.addEventListener('pointermove', (e) => {
      this.updatePointer(e);
      const hit = this.pickInteractive();
      if (hit) {
        dom.style.cursor = 'pointer';
        this.onHoverText(this.describeInteractive(hit));
      } else {
        dom.style.cursor = 'grab';
        this.onHoverText(null);
      }
    });

    dom.addEventListener('pointerleave', () => {
      dom.style.cursor = 'grab';
      this.onHoverText(null);
    });

    dom.addEventListener('pointerup', (e) => {
      const dx = e.clientX - this.pointerDownPos.x;
      const dy = e.clientY - this.pointerDownPos.y;
      if (Math.hypot(dx, dy) > 7) return;
      this.updatePointer(e);
      const hit = this.pickInteractive();
      if (hit) {
        this.onInteract(hit);
      }
    });

    window.addEventListener('resize', this.handleResize);
  }

  private handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private updatePointer(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private pickInteractive(): InteractiveUserData | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const primaryHits = this.raycaster.intersectObjects(this.room.interactiveMeshes, false);
    if (primaryHits.length > 0) {
      return primaryHits[0].object.userData as InteractiveUserData;
    }
    const visibleFallbacks = this.room.fallbackHitMeshes.filter((obj) => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (!cur.visible) return false;
        cur = cur.parent;
      }
      return true;
    });
    const fallbackHits = this.raycaster.intersectObjects(visibleFallbacks, false);
    if (fallbackHits.length > 0) {
      return fallbackHits[0].object.userData as InteractiveUserData;
    }
    return null;
  }

  private describeInteractive(data: InteractiveUserData): string {
    switch (data.interactiveType) {
      case 'RED_SOURCE':
        return `${data.id.replace('CAJA_PISO_', 'Caja #')}`;
      case 'YELLOW_BOX':
        return `Caja ${data.id === 'RARAS' ? '! RARAS' : data.id}`;
      case 'CUBICLE':
        return `Cubículo ${data.id}`;
      case 'DESK_TURNO_PAD':
        return `${TURNOS[data.turno!].shortLabel} · ${data.deskId?.replace('_', ' ')}`;
      case 'DESK_MONTH_RACK':
        return `Bandeja de mesa · ${data.deskId?.replace('_', ' ')}`;
      case 'AVATAR':
        return data.roleId ? `${ROLES[data.roleId].name} (Rol ${data.roleId})` : 'Integrante';
      case 'DESK_SURFACE':
        return `${data.deskId?.replace('_', ' ')}`;
    }
  }

  public getPovMode(): CameraPovMode {
    return this.povMode;
  }

  public setPovMode(mode: CameraPovMode, engine: ArchiveGameEngine): void {
    this.povMode = mode;
    this.applyControlsConstraintsForMode(mode);
    this.updateAvatarVisibility();
    this.lastFocusKey = null;
    if (!this.activeChoreography) {
      this.applyPovFocus(engine, true);
    }
  }

  public recenterOnObjective(engine: ArchiveGameEngine): void {
    this.lastFocusKey = null;
    this.applyPovFocus(engine, true);
    this.triggerBeaconFlare();
  }

  public triggerBeaconFlare(): void {
    this.beaconFlareTimer = 1.6;
  }

  private getEffectiveCameraRole(): RoleId {
    return this.activeChoreography ? this.activeChoreography.req.actorRole : this.activeRole;
  }

  private updateAvatarVisibility(): void {
    const camRole = this.getEffectiveCameraRole();
    for (const r of ['A', 'B', 'C'] as RoleId[]) {
      const av = this.room.avatars[r];
      const hideInFirstPerson = this.povMode === '1st' && r === camRole;
      av.group.visible = !hideInFirstPerson;
    }
    this.fpRig.root.visible = this.povMode === '1st';
  }

  /** Resuelve un punto despejado de pie frente al objeto 3D para que el avatar llegue y alcance físicamente */
  private computeStandPointForTarget(targetId: string, role: RoleId): THREE.Vector3 {
    const anchor = this.room.getAnchorPosition(targetId);

    // 1. Cajas rojas del piso (CAJA_PISO_1..5): pararse justo enfrente en el pasillo norte
    if (this.room.redBoxes[targetId]) {
      return new THREE.Vector3(
        THREE.MathUtils.clamp(anchor.x, -3.75, 3.35),
        0,
        THREE.MathUtils.clamp(anchor.z + 0.68, -2.05, -1.42)
      );
    }

    // 2. 8 Cajas amarillas centrales (fila norte z=-0.64 -> pararse en z=-1.26; fila sur z=0.56 -> pararse en z=1.26)
    const cleanYellow = targetId.startsWith('YELLOW_') ? targetId.replace('YELLOW_', '') : targetId;
    if (this.room.yellowBoxes[cleanYellow as YellowBoxKey]) {
      const boxPos = this.room.yellowBoxes[cleanYellow as YellowBoxKey].worldCenter;
      const standZ = boxPos.z < 0 ? -1.26 : 1.26;
      return new THREE.Vector3(boxPos.x, 0, standZ);
    }

    // 3. Cubículos de estantes blancos (E1..E6 pared fondo, E7..E8 pared izquierda)
    const cleanCub = targetId.startsWith('RED_') ? targetId.replace('RED_', '').replace('_', '-') : targetId;
    if (this.room.cubicles[cleanCub]) {
      const cub = this.lastEngine?.getState().cubicles[cleanCub];
      if (cub?.wall === 'LEFT') {
        return new THREE.Vector3(-3.88, 0, THREE.MathUtils.clamp(anchor.z, -3.05, -1.25));
      }
      // Pared del fondo (z=-3.96): acercarse lo máximo despejando cajas del piso
      return new THREE.Vector3(THREE.MathUtils.clamp(anchor.x, -4.0, 2.2), 0, -3.22);
    }

    // 4. Mesas de trabajo independientes (MESA_A, MESA_B, MESA_C y sus tapetes/bandeja)
    const deskMatch = /^(MESA_[ABC])/.exec(targetId);
    if (deskMatch) {
      const deskId = deskMatch[1] as DeskId;
      if (deskId === 'MESA_A') {
        return new THREE.Vector3(THREE.MathUtils.clamp(anchor.x, -3.15, -1.55), 0, 3.16);
      }
      if (deskId === 'MESA_B') {
        return new THREE.Vector3(THREE.MathUtils.clamp(anchor.x, -0.25, 1.35), 0, 3.16);
      }
      // MESA_C: frente despejado justo antes de la silla ergonómica
      return new THREE.Vector3(3.56, 0, THREE.MathUtils.clamp(anchor.z, -0.56, 0.16));
    }

    // Respaldo seguro
    const desk = this.room.desks[DESK_BY_ROLE[role]];
    return desk.standPoint.clone();
  }

  private clearDeferredVisuals(): void {
    this.deferredYellowDeltas.clear();
    this.deferredHiddenCubicles.clear();
    this.deferredHiddenDeskPostIt.clear();
    this.deferredHiddenDeskCardstock.clear();
  }

  private triggerSettlePulse(mesh: THREE.Object3D): void {
    this.settlePulses = this.settlePulses.filter((s) => s.mesh !== mesh);
    this.settlePulses.push({
      mesh,
      baseScaleY: mesh.scale.y || 1,
      elapsed: 0,
      duration: 0.28
    });
  }

  private applyAvatarHeldVisuals(
    av: AvatarVisual,
    mode: HeldVisualMode,
    accentHex: string | null
  ): void {
    av.holdingMode = mode;
    av.heldAccentHex = accentHex;
    av.heldSingleSheet.visible = mode === 'sheet';
    av.heldStackMesh.visible = mode === 'stack';
    av.heldCardstockSheet.visible = mode === 'cardstock';
    av.heldPostItMesh.visible = mode === 'postit';
    av.heldTapeMesh.visible = mode === 'tape';

    if (mode === 'stack') {
      av.heldStackCardstock.visible = Boolean(accentHex);
      if (accentHex) av.heldStackCardstockMat.color.set(accentHex);
    } else if (mode === 'cardstock' && accentHex) {
      av.heldCardstockSheetMat.color.set(accentHex);
    } else if (mode === 'tape' && accentHex) {
      av.heldTapeMat.color.set(accentHex);
    }
  }

  /** Finaliza al instante cualquier coreografía pendiente para no bloquear nunca clics rápidos ni pruebas */
  public finishChoreographyNow(): void {
    if (!this.activeChoreography) return;
    const ch = this.activeChoreography;
    const av = this.room.avatars[ch.req.actorRole];
    av.group.position.x = ch.standPoint.x;
    av.group.position.z = ch.standPoint.z;
    av.targetPos.copy(ch.standPoint);
    av.waypoints = [];
    this.activeChoreography = null;
    this.clearDeferredVisuals();
    this.updateAvatarVisibility();
    if (this.lastEngine) {
      this.refreshVisualMeshes(this.lastEngine);
    }
  }

  public clearAnimations(): void {
    this.finishChoreographyNow();
    this.settlePulses = [];
  }

  public getFlyingPacketCount(): number {
    return 0;
  }

  public getLastSyncedPhase(): PhaseId | null {
    return this.lastPhase;
  }

  public getAvatarPositions(): Record<RoleId, { x: number; z: number }> {
    return {
      A: { x: this.room.avatars.A.group.position.x, z: this.room.avatars.A.group.position.z },
      B: { x: this.room.avatars.B.group.position.x, z: this.room.avatars.B.group.position.z },
      C: { x: this.room.avatars.C.group.position.x, z: this.room.avatars.C.group.position.z }
    };
  }

  public getChoreographyState(): ChoreographySnapshot {
    const ch = this.activeChoreography;
    const camRole = this.getEffectiveCameraRole();
    const av = this.room.avatars[camRole];
    return {
      active: Boolean(ch),
      kind: ch ? ch.req.kind : null,
      stage: ch ? ch.stage : null,
      actorRole: ch ? ch.req.actorRole : null,
      progress: ch ? THREE.MathUtils.clamp(ch.actElapsed / Math.max(ch.actDuration, 0.01), 0, 1) : 0,
      firstPersonVisible: this.fpRig.root.visible,
      firstPersonHolding: av.holdingMode
    };
  }

  public resetAvatarsToInitial(): void {
    this.finishChoreographyNow();
    this.seenNonEmptyFloorBoxes.clear();
    const initial: Record<RoleId, [number, number]> = {
      A: [-3.2, -1.55],
      B: [-0.45, 1.48],
      C: [2.25, -1.55]
    };
    for (const r of ['A', 'B', 'C'] as RoleId[]) {
      const av = this.room.avatars[r];
      const [ix, iz] = initial[r];
      av.group.position.set(ix, 0, iz);
      av.targetPos.set(ix, 0, iz);
      av.waypoints = [];
      this.applyAvatarHeldVisuals(av, 'none', null);
    }
  }

  public getProjectedScreenPoint(targetId: string): { x: number; y: number; inView: boolean } | null {
    const obj = this.room.interactiveMeshes.find((m) => (m.userData as InteractiveUserData)?.id === targetId);
    if (!obj) return null;
    this.camera.updateMatrixWorld(true);
    const worldPos = new THREE.Vector3();
    obj.getWorldPosition(worldPos);
    const ndc = worldPos.clone().project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = rect.left + ((ndc.x + 1) * 0.5) * rect.width;
    const y = rect.top + ((-ndc.y + 1) * 0.5) * rect.height;
    const inView = ndc.z >= -1 && ndc.z <= 1 && ndc.x >= -0.96 && ndc.x <= 0.96 && ndc.y >= -0.96 && ndc.y <= 0.96;
    return { x, y, inView };
  }

  public getBeaconScreenInfo(): BeaconScreenInfo {
    const beacon = this.room.beacon;
    if (!beacon.group.visible) {
      return { visible: false, inView: true, x: 0, y: 0, angleRad: 0, colorHex: beacon.colorHex };
    }
    this.camera.updateMatrixWorld(true);
    const pt = beacon.worldPos.clone();
    pt.y += beacon.orientation === 'TOP' ? 0.35 : 0;
    const ndc = pt.project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    const behind = ndc.z > 1;
    let nx = behind ? -ndc.x : ndc.x;
    let ny = behind ? -ndc.y : ndc.y;
    const inView = !behind && nx >= -0.92 && nx <= 0.92 && ny >= -0.88 && ny <= 0.88;
    const angleRad = Math.atan2(-ny, nx);
    if (!inView) {
      const mag = Math.max(Math.abs(nx), Math.abs(ny), 0.001);
      nx = (nx / mag) * 0.88;
      ny = (ny / mag) * 0.78;
    }
    const x = rect.left + ((nx + 1) * 0.5) * rect.width;
    const y = rect.top + ((-ny + 1) * 0.5) * rect.height;
    return { visible: true, inView, x, y, angleRad, colorHex: beacon.colorHex };
  }

  public peekInteractiveAtClientPoint(clientX: number, clientY: number): InteractiveUserData | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const savedX = this.pointer.x;
    const savedY = this.pointer.y;
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    const hit = this.pickInteractive();
    this.pointer.x = savedX;
    this.pointer.y = savedY;
    return hit;
  }

  public isDeskPostItVisible(deskId: DeskId): boolean {
    return this.room.desks[deskId].postItMesh.visible;
  }

  public isBeaconVisible(): boolean {
    return this.room.beacon.group.visible;
  }

  public snapCameraToGoal(): void {
    if (this.activeChoreography) {
      this.finishChoreographyNow();
      if (this.lastEngine) {
        this.applyPovFocus(this.lastEngine, true);
      }
    }
    if (Math.abs(this.camera.fov - this.targetFov) > 0.1) {
      this.camera.fov = this.targetFov;
      this.camera.updateProjectionMatrix();
    }
    if (this.cameraGoalPos && this.cameraGoalTarget) {
      this.camera.position.copy(this.cameraGoalPos);
      this.controls.target.copy(this.cameraGoalTarget);
      this.cameraGoalPos = null;
      this.cameraGoalTarget = null;
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    }
  }

  public setCameraPreset(preset: CameraPreset): void {
    const cfg = CAMERA_PRESETS[preset];
    this.cameraGoalPos = new THREE.Vector3(...cfg.pos);
    this.cameraGoalTarget = new THREE.Vector3(...cfg.target);
  }

  /** Inicia una coreografía física paso a paso: caminar a ritmo natural -> extender brazos/manos -> agarrar o depositar */
  public startChoreography(req: ChoreographyRequest, engine: ArchiveGameEngine): void {
    this.finishChoreographyNow();
    this.lastEngine = engine;

    const av = this.room.avatars[req.actorRole];
    const targetWorld = this.room.getAnchorPosition(req.targetId);
    const standPoint = this.computeStandPointForTarget(req.targetId, req.actorRole);

    // Retener el incremento visual del destino hasta el punto medio exacto donde las manos sueltan el objeto
    if (req.kind === 'DEPOSIT_YELLOW' && req.deferredTargetId) {
      const yKey = req.deferredTargetId.replace('YELLOW_', '') as YellowBoxKey;
      this.deferredYellowDeltas.set(yKey, req.deferredCount ?? 1);
    } else if (req.kind === 'SEAL_CUBICLE' || req.kind === 'SEAL_RARAS') {
      this.deferredHiddenCubicles.add(req.targetId);
    } else if (req.kind === 'APPLY_POST_IT') {
      this.deferredHiddenDeskPostIt.add(DESK_BY_ROLE[req.actorRole]);
    } else if (req.kind === 'INSERT_CARDSTOCK') {
      this.deferredHiddenDeskCardstock.add(DESK_BY_ROLE[req.actorRole]);
    }

    // Elegir gesto y duración realista
    let gesture: FirstPersonGesture = 'PLACE_LOW';
    let actDuration = 0.54;
    if (req.kind === 'PICK_MAP') {
      gesture = 'GRAB';
      actDuration = 0.5;
    } else if (req.kind === 'DEPOSIT_YELLOW') {
      gesture = 'PLACE_LOW';
      actDuration = 0.56;
    } else if (req.kind === 'SEAL_CUBICLE' || req.kind === 'SEAL_RARAS') {
      gesture = targetWorld.y > 1.25 ? 'PLACE_HIGH' : 'PLACE_LOW';
      actDuration = 0.58;
    } else if (req.kind === 'REDUCE_TURNO' || req.kind === 'REDUCE_MES') {
      gesture = 'DESK_SORT';
      actDuration = 0.54;
    } else if (req.kind === 'APPLY_POST_IT') {
      gesture = 'APPLY_POST_IT';
      actDuration = 0.5;
    } else if (req.kind === 'INSERT_CARDSTOCK') {
      gesture = 'INSERT_CARDSTOCK';
      actDuration = 0.5;
    } else if (req.kind === 'TAG_SEMAFORO') {
      gesture = 'TAG_TAPE';
      actDuration = 0.46;
    }

    // Al caminar para RECOGER (PICK_MAP), las manos van vacías hasta el punto medio de GRAB
    // Al caminar para DEPOSITAR / SELLAR / PEGAR, las manos llevan el objeto visiblemente!
    if (req.kind === 'PICK_MAP') {
      this.applyAvatarHeldVisuals(av, 'none', null);
    } else {
      this.applyAvatarHeldVisuals(av, req.heldMode, req.accentHex ?? null);
    }

    if (req.sheetTitle !== undefined) this.activeSheetTitle = req.sheetTitle;
    if (req.sheetSubtitle !== undefined) this.activeSheetSubtitle = req.sheetSubtitle;
    this.activeAccentHex = req.accentHex ?? null;

    const distToStand = Math.hypot(
      standPoint.x - av.group.position.x,
      standPoint.z - av.group.position.z
    );
    const needsWalk = distToStand > 0.16;

    this.activeChoreography = {
      req,
      stage: needsWalk ? 'WALK' : 'ACT',
      standPoint,
      targetWorld,
      actElapsed: 0,
      actDuration,
      midpointApplied: false,
      gesture,
      targetHeight: targetWorld.y
    };

    if (needsWalk) {
      this.setAvatarTarget(req.actorRole, standPoint.x, 0, standPoint.z);
    }

    this.updateAvatarVisibility();
    this.refreshVisualMeshes(engine);
  }

  /** Sincroniza escena 3D, marcador permanente, avatares y cámara POV */
  public syncFromEngine(
    engine: ArchiveGameEngine,
    allowAutoFocus = false,
    forceFocus = false,
    choreography?: ChoreographyRequest | null
  ): void {
    this.lastEngine = engine;
    const state = engine.getState();

    const phaseChanged = this.lastPhase !== null && this.lastPhase !== state.phase;
    if (phaseChanged && !choreography) {
      this.finishChoreographyNow();
    }
    this.lastPhase = state.phase;
    this.activeRole = state.activeRole;
    this.onHoverText(null);

    // Actualizar etiqueta legible de la hoja para 1ª persona
    this.syncActiveSheetMetadata(engine);

    if (choreography) {
      this.startChoreography(choreography, engine);
      // Posicionar solo a los otros compañeros no involucrados en la coreografía
      this.updateAvatarTargets(engine, choreography.actorRole);
      return;
    }

    // Sin coreografía (inicio, reinicio, avance rápido o cambio de fase inmediato)
    this.finishChoreographyNow();
    this.updateAvatarVisibility();
    this.refreshVisualMeshes(engine);
    this.syncDefaultAvatarHands(engine);
    this.updateAvatarTargets(engine);
    // Al entrar a REDUCE por avance rápido/cambio de fase, ubicar a los 3 integrantes directo frente a sus mesas
    if (phaseChanged && state.phase === 'PASO_1B_REDUCE') {
      for (const r of ['A', 'B', 'C'] as RoleId[]) {
        const av = this.room.avatars[r];
        av.group.position.x = av.targetPos.x;
        av.group.position.z = av.targetPos.z;
        av.waypoints = [];
      }
    }

    if (allowAutoFocus && this.autoFocusEnabled) {
      this.applyPovFocus(engine, forceFocus);
    }
  }

  private syncActiveSheetMetadata(engine: ArchiveGameEngine): void {
    const state = engine.getState();
    if (state.phase === 'PASO_1A_MAP') {
      if (state.mapHand.kind === 'SINGLE_SHEET') {
        const s = state.sheets[state.mapHand.sheetId];
        this.activeSheetTitle = s.yearDisplay;
        this.activeSheetSubtitle = `FOLIO #${String(s.folioNumber).padStart(3, '0')}`;
        this.activeAccentHex = s.isRare ? '#ea580c' : '#292524';
        return;
      }
      if (state.mapHand.kind === 'TIMSORT_BLOCK') {
        const idx = state.mapHand.extractedIntruderIds.length;
        if (idx < state.mapHand.intruderIds.length) {
          const intr = state.sheets[state.mapHand.intruderIds[idx]];
          this.activeSheetTitle = intr.yearDisplay;
          this.activeSheetSubtitle = `COLADO #${String(intr.folioNumber).padStart(3, '0')}`;
          this.activeAccentHex = '#0f766e';
        } else {
          this.activeSheetTitle = String(state.mapHand.majorityYear);
          this.activeSheetSubtitle = `TIMSORT ×${state.mapHand.bulkSheetIds.length}`;
          this.activeAccentHex = '#0f766e';
        }
        return;
      }
    }
    if (state.phase === 'PASO_1B_REDUCE') {
      const prompt = engine.getCurrentReducePrompt();
      if (prompt) {
        const t = prompt.turnoInHand ?? prompt.activeTurno;
        const tInfo = t ? TURNOS[t] : null;
        this.activeSheetTitle = String(prompt.year);
        this.activeSheetSubtitle = tInfo ? tInfo.shortLabel : 'REDUCE';
        this.activeAccentHex = tInfo ? tInfo.colorHex : null;
        return;
      }
    }
    if (state.phase === 'PASO_FINAL_RARAS') {
      this.activeSheetTitle = '! RARAS';
      this.activeSheetSubtitle = `${state.yellowBoxes.RARAS.length} FOLIOS`;
      this.activeAccentHex = '#d97706';
    }
  }

  private syncDefaultAvatarHands(engine: ArchiveGameEngine): void {
    const state = engine.getState();
    const activeReducePrompt = engine.getCurrentReducePrompt();

    for (const r of ['A', 'B', 'C'] as RoleId[]) {
      const av = this.room.avatars[r];
      let mode: HeldVisualMode = 'none';
      let accent: string | null = null;

      if (r === state.activeRole) {
        if (state.phase === 'PASO_1A_MAP') {
          if (state.mapHand.kind === 'SINGLE_SHEET') {
            mode = 'sheet';
          } else if (state.mapHand.kind === 'TIMSORT_BLOCK') {
            mode =
              state.mapHand.extractedIntruderIds.length < state.mapHand.intruderIds.length
                ? 'sheet'
                : 'stack';
          }
        } else if (state.phase === 'PASO_1B_REDUCE' && activeReducePrompt) {
          if (activeReducePrompt.microStep === 'MICRO_1_TURNO') {
            mode = 'sheet';
          } else if (activeReducePrompt.microStep === 'MICRO_2_MES') {
            mode = 'stack';
          } else if (activeReducePrompt.microStep === 'MICRO_3_SELLAR') {
            if (activeReducePrompt.duplicatePair.length > 0) {
              mode = 'postit';
              accent = '#dc2626';
            } else if (!activeReducePrompt.cardstockAdded) {
              mode = 'cardstock';
              accent = activeReducePrompt.activeTurno
                ? TURNOS[activeReducePrompt.activeTurno].colorHex
                : '#facc15';
            } else {
              mode = 'stack';
              accent = activeReducePrompt.activeTurno
                ? TURNOS[activeReducePrompt.activeTurno].colorHex
                : '#facc15';
            }
          }
        } else if (state.phase === 'PASO_FINAL_RARAS' && r === 'C') {
          mode = 'stack';
          accent = '#d97706';
        }
      }

      this.applyAvatarHeldVisuals(av, mode, accent);
    }
  }

  /** Actualiza mallas de cajas, estantes, mesas, pizarra y baliza respetando retenciones visuales de entregas en curso */
  private refreshVisualMeshes(engine: ArchiveGameEngine): void {
    const state = engine.getState();
    const progress = engine.getProgress();
    const sign = engine.getSignboard();
    const objective = engine.getCurrentObjective();

    this.pulsingObjects = [];
    this.room.zoneBanners.red.visible = false;
    this.room.zoneBanners.yellow.visible = false;
    this.room.zoneBanners.green.visible = false;

    // Pizarra diegética
    const roleInfo = ROLES[state.activeRole];
    drawWhiteboardCanvas(
      this.room.whiteboard.canvas,
      sign.phaseCode,
      `Turno: ${roleInfo.name} (${state.activeRole})`,
      objective.cycleShort,
      `R:${progress.red} | A:${progress.yellowCentral + progress.yellowDesks} | V:${progress.greenSealed} | !:${progress.rarasPending + progress.rarasSealed}`
    );
    this.room.whiteboard.texture.needsUpdate = true;

    // Cajas Rojas del piso (CAJA_PISO_1..5)
    const recSourceId =
      state.phase === 'PASO_1A_MAP' && state.mapHand.kind === 'NONE'
        ? engine.getRecommendedRedSourceId(state.activeRole)
        : null;

    for (const [sourceId, visual] of Object.entries(this.room.redBoxes)) {
      const src = state.redSources[sourceId];
      const count = src.sheetIds.length;
      if (count > 0) this.seenNonEmptyFloorBoxes.add(sourceId);
      visual.group.visible = count > 0 || this.seenNonEmptyFloorBoxes.has(sourceId);
      visual.paperMesh.visible = count > 0;
      if (count > 0) {
        const fill = Math.max(0.18, count / 12);
        visual.paperMesh.scale.set(1, fill, 1);
        visual.paperMesh.position.y = 0.04 + fill * 0.24;
      }

      const isTaggedRed = state.semaforoTagged.ROJO;
      visual.tapeMat.color.setHex(
        count === 0 ? 0x64748b : isTaggedRed ? 0xef4444 : 0x94a3b8
      );
      visual.tapeMat.emissive.setHex(0x000000);

      if (
        (state.phase === 'PASO_0_SEMAFORO' && !state.semaforoTagged.ROJO) ||
        (state.phase === 'PASO_1A_MAP' && state.mapHand.kind === 'NONE' && sourceId === recSourceId)
      ) {
        this.pulsingObjects.push({ mat: visual.tapeMat, baseHex: 0xef4444 });
      }

      visual.badgeSprite.visible = count > 0;
      if (count > 0) {
        const shortName = sourceId.replace('CAJA_PISO_', 'Caja #');
        drawLabelOnCanvas(
          visual.badgeCanvas,
          shortName,
          `${count}h`,
          isTaggedRed ? 'rgba(185,28,28,0.92)' : 'rgba(30,41,59,0.88)',
          sourceId === recSourceId ? '#fde047' : '#fca5a5',
          '#ffffff'
        );
        visual.badgeTex.needsUpdate = true;
      }
    }

    // 8 Cajas Amarillas Centrales (descontando hojas todavía en manos caminando hacia la caja!)
    const highlightYellowZone =
      state.phase === 'PASO_0_SEMAFORO' &&
      state.semaforoTagged.ROJO &&
      !state.semaforoTagged.AMARILLO;
    const isMapDropping = state.phase === 'PASO_1A_MAP' && state.mapHand.kind !== 'NONE';

    for (const key of YELLOW_BOX_KEYS) {
      const visual = this.room.yellowBoxes[key];
      const delta = this.deferredYellowDeltas.get(key) ?? 0;
      const count = Math.max(0, state.yellowBoxes[key].length - delta);
      visual.paperMesh.visible = count > 0;
      if (count > 0) {
        const fill = Math.min(1.4, 0.25 + count / 14);
        visual.paperMesh.scale.set(1, fill, 1);
        visual.paperMesh.position.y = 0.36 + fill * 0.11;
      }

      const isTargetYellow = isMapDropping && objective.target3DId === key;
      visual.highlightMat.opacity = highlightYellowZone || isTargetYellow ? 0.78 : 0.14;
      if (highlightYellowZone || isTargetYellow) {
        this.pulsingObjects.push({
          mat: visual.highlightMat,
          baseHex: key === 'RARAS' ? 0xf97316 : 0xfacc15
        });
      }

      const title = key === 'RARAS' ? '! RARAS' : key;
      drawLabelOnCanvas(
        visual.badgeCanvas,
        title,
        count > 0 ? `Tránsito · ${count}h` : 'Tránsito',
        key === 'RARAS' ? 'rgba(154, 52, 18, 0.94)' : 'rgba(133, 77, 14, 0.92)',
        isTargetYellow ? '#fef08a' : '#eab308',
        '#ffffff'
      );
      visual.badgeTex.needsUpdate = true;
    }

    // 48 Cubículos de Estantes Blancos
    const redSourceByCubicle = new Map<string, string>();
    for (const sid of state.redSourceOrder) {
      const src = state.redSources[sid];
      if (src.cubicleCode) redSourceByCubicle.set(src.cubicleCode, sid);
    }

    const activeReducePrompt = engine.getCurrentReducePrompt();
    const targetSealCubicle =
      state.phase === 'PASO_1B_REDUCE' &&
      activeReducePrompt?.microStep === 'MICRO_3_SELLAR' &&
      activeReducePrompt.duplicatePair.length === 0 &&
      activeReducePrompt.cardstockAdded
        ? activeReducePrompt.targetCubicleCode ?? null
        : state.phase === 'PASO_FINAL_RARAS'
          ? RARAS_REVIEW_CUBICLE
          : null;

    for (const code of state.cubicleOrder) {
      const cub = state.cubicles[code];
      const visual = this.room.cubicles[code];
      const redId = redSourceByCubicle.get(code);
      const redSrc = redId ? state.redSources[redId] : null;
      const redCount = redSrc?.sheetIds.length ?? 0;
      const isDeferredCub = this.deferredHiddenCubicles.has(code);
      const sealedCount = isDeferredCub ? 0 : cub.sealedSheetIds.length;

      visual.frameMat.emissive.setHex(0x000000);
      if (cub.zone === 'RED') {
        visual.frameMat.color.setHex(0xef4444);
      } else if (cub.zone === 'GREEN') {
        visual.frameMat.color.setHex(0x22c55e);
      } else if (cub.zone === 'RARAS_REVIEW') {
        visual.frameMat.color.setHex(0xf59e0b);
      } else {
        visual.frameMat.color.setHex(0xcbd5e1);
      }

      const count = redCount > 0 ? redCount : sealedCount;
      visual.paperMesh.visible = count > 0;
      if (count > 0) {
        const widthFill = Math.min(1, 0.28 + (count / 10) * 0.72);
        visual.paperMesh.scale.set(widthFill, 1, 1);
        // Al sellar en estante verde, alinear desde la izquierda (Ene) creciendo hacia la derecha (Dic)
        visual.paperMesh.position.x =
          sealedCount > 0 && cub.zone === 'GREEN'
            ? -0.29 + (widthFill * 0.62) / 2
            : 0;
      }

      visual.dividerMesh.visible = sealedCount > 0 && cub.zone === 'GREEN';
      if (cub.cardstockColor) {
        visual.dividerMat.color.set(cub.cardstockColor);
      }

      visual.postItMesh.visible = !isDeferredCub && cub.hasDuplicatePostIt;

      const isTimsortCandidate =
        state.phase === 'PASO_1A_MAP' &&
        redCount > 0 &&
        Boolean(redSrc?.timsortMajorityYear && !redSrc.timsortUsed);
      const isTargetGreen = targetSealCubicle === code;
      const isPaso0GreenPulse =
        state.phase === 'PASO_0_SEMAFORO' &&
        state.semaforoTagged.ROJO &&
        state.semaforoTagged.AMARILLO &&
        !state.semaforoTagged.VERDE &&
        cub.initialEmpty &&
        cub.fila <= 2 &&
        cub.estante === 3;

      if (isTargetGreen) {
        this.pulsingObjects.push({ mat: visual.frameMat, baseHex: 0x22c55e });
      } else if (isTimsortCandidate && state.mapHand.kind === 'NONE') {
        this.pulsingObjects.push({ mat: visual.frameMat, baseHex: 0x06b6d4 });
      } else if (isPaso0GreenPulse) {
        this.pulsingObjects.push({ mat: visual.frameMat, baseHex: 0x22c55e });
      } else if (
        state.phase === 'PASO_0_SEMAFORO' &&
        !state.semaforoTagged.ROJO &&
        redCount > 0
      ) {
        this.pulsingObjects.push({ mat: visual.frameMat, baseHex: 0xef4444 });
      }

      const showTag =
        redCount > 0 ||
        sealedCount > 0 ||
        isTargetGreen ||
        code === RARAS_REVIEW_CUBICLE;

      visual.tagSprite.visible = showTag;
      if (showTag) {
        if (redCount > 0) {
          const isTim = Boolean(redSrc?.timsortMajorityYear && !redSrc.timsortUsed);
          drawLabelOnCanvas(
            visual.tagCanvas,
            isTim ? `Timsort · ${code}` : code,
            `${redCount}h${isTim ? ` · ${redSrc?.timsortMajorityYear}` : ''}`,
            isTim ? 'rgba(15, 118, 110, 0.94)' : 'rgba(153, 27, 27, 0.92)',
            isTim ? '#5eead4' : '#fca5a5',
            '#fafaf9'
          );
        } else if (isTargetGreen) {
          drawLabelOnCanvas(
            visual.tagCanvas,
            code,
            code === RARAS_REVIEW_CUBICLE ? '! RARAS' : 'Sellar aquí',
            'rgba(21, 128, 61, 0.95)',
            '#fde68a',
            '#fafaf9'
          );
        } else if (sealedCount > 0 && cub.zone === 'GREEN') {
          const monthRange = cub.assignedYear === 2026 ? 'Ene→Nov' : 'Ene→Dic';
          drawLabelOnCanvas(
            visual.tagCanvas,
            code,
            `${sealedCount}h · ${monthRange}${cub.hasDuplicatePostIt ? ' · DUP' : ''}`,
            'rgba(22, 101, 52, 0.92)',
            cub.cardstockColor ?? '#4ade80',
            '#fafaf9'
          );
        } else if (code === RARAS_REVIEW_CUBICLE) {
          drawLabelOnCanvas(
            visual.tagCanvas,
            `${code} · ! RARAS`,
            sealedCount > 0 ? `${sealedCount}h` : 'Revisión',
            'rgba(146, 64, 14, 0.92)',
            '#fbbf24',
            '#fafaf9'
          );
        }
        visual.tagTex.needsUpdate = true;
      }
    }

    // 3 Mesas de Trabajo Independientes
    for (const deskId of ['MESA_A', 'MESA_B', 'MESA_C'] as DeskId[]) {
      const desk = state.desks[deskId];
      const visual = this.room.desks[deskId];
      const owner = ROLES[desk.ownerRole];
      const activeYear = engine.getActiveYearOnDesk(deskId);
      const isDeskActiveTurn =
        state.phase === 'PASO_1B_REDUCE' && state.activeRole === desk.ownerRole;

      visual.monthRackMat.emissive.setHex(0x000000);
      for (const t of TURNO_ORDER) {
        visual.turnoPads[t].padMat.emissive.setHex(0x000000);
      }

      if (state.phase === 'PASO_1B_REDUCE' && activeYear) {
        const qCount = engine.getDeskSheets(deskId, activeYear, 'DESK_QUEUE').length;
        visual.queueStackMesh.visible = qCount > 0;

        for (const t of TURNO_ORDER) {
          const tCount = engine.getDeskSheets(deskId, activeYear, 'DESK_TURNO', t).length;
          visual.turnoPads[t].stackMesh.visible = tCount > 0;
          if (
            isDeskActiveTurn &&
            desk.microStep === 'MICRO_1_TURNO' &&
            activeReducePrompt?.turnoInHand === t
          ) {
            this.pulsingObjects.push({
              mat: visual.turnoPads[t].padMat,
              baseHex: new THREE.Color(TURNOS[t].colorHex).getHex()
            });
          }
        }

        const mCount = engine.getDeskSheets(deskId, activeYear, 'DESK_MONTH').length;
        visual.monthStackMesh.visible = mCount > 0;
        if (isDeskActiveTurn && desk.microStep === 'MICRO_2_MES') {
          this.pulsingObjects.push({ mat: visual.monthRackMat, baseHex: 0x38bdf8 });
        } else if (isDeskActiveTurn && desk.microStep === 'MICRO_3_SELLAR') {
          if (desk.pendingDuplicateGroupId !== null) {
            this.pulsingObjects.push({ mat: visual.monthRackMat, baseHex: 0xef4444 });
          } else if (!desk.pendingCardstockAdded && desk.activeTurnoForSeal) {
            this.pulsingObjects.push({
              mat: visual.monthRackMat,
              baseHex: new THREE.Color(TURNOS[desk.activeTurnoForSeal].colorHex).getHex()
            });
          }
        }

        const activeSealSheets =
          desk.microStep === 'MICRO_3_SELLAR' && desk.activeTurnoForSeal
            ? engine.getDeskSheets(deskId, activeYear, 'DESK_MONTH', desk.activeTurnoForSeal)
            : [];
        const hasFlaggedDupOnDesk = activeSealSheets.some((s) => s.duplicateFlagged);
        visual.postItMesh.visible =
          desk.microStep === 'MICRO_3_SELLAR' &&
          hasFlaggedDupOnDesk &&
          !this.deferredHiddenDeskPostIt.has(deskId);
        visual.cardstockMesh.visible =
          desk.microStep === 'MICRO_3_SELLAR' &&
          desk.pendingCardstockAdded &&
          !this.deferredHiddenDeskCardstock.has(deskId);
        if (desk.activeTurnoForSeal) {
          visual.cardstockMat.color.set(TURNOS[desk.activeTurnoForSeal].colorHex);
        }
      } else {
        visual.queueStackMesh.visible = false;
        visual.monthStackMesh.visible = false;
        visual.postItMesh.visible = false;
        visual.cardstockMesh.visible = false;
        for (const t of TURNO_ORDER) {
          visual.turnoPads[t].stackMesh.visible = false;
        }
      }

      let sub =
        desk.years.length === 0
          ? 'Sin años'
          : desk.years.length === 1
            ? String(desk.years[0])
            : `${desk.years[0]}–${desk.years[desk.years.length - 1]}`;
      if (state.phase === 'PASO_1B_REDUCE') {
        sub = desk.microStep === 'DONE' ? 'Listo' : `${activeYear}`;
      } else if (state.phase === 'PASO_FINAL_RARAS' || state.phase === 'COMPLETADO') {
        sub = 'Listo';
      }

      drawLabelOnCanvas(
        visual.badgeCanvas,
        `${owner.deskId.replace('_', ' ')} · ${owner.shortName}`,
        sub,
        isDeskActiveTurn ? owner.colorHex : 'rgba(28, 25, 23, 0.88)',
        isDeskActiveTurn ? '#fde68a' : owner.colorHex,
        '#fafaf9'
      );
      visual.badgeTex.needsUpdate = true;
    }

    // Marcador permanente 3D en el objetivo exacto del turno
    this.updateObjectiveBeacon(engine);
  }

  private updateObjectiveBeacon(engine: ArchiveGameEngine): void {
    const objective = engine.getCurrentObjective();
    const state = engine.getState();
    const beacon = this.room.beacon;

    if (!objective.target3DId) {
      beacon.group.visible = false;
      return;
    }

    const pos = this.room.getAnchorPosition(objective.target3DId);
    let orientation: BeaconOrientation = 'TOP';
    const cub = state.cubicles[objective.target3DId];
    if (cub) {
      orientation = cub.wall === 'LEFT' ? 'LEFT_WALL' : 'BACK_WALL';
    }

    beacon.worldPos.copy(pos);
    beacon.orientation = orientation;
    beacon.colorHex = objective.beaconColorHex;
    this.activeTargetWorld.copy(pos);

    const color = new THREE.Color(objective.beaconColorHex);
    beacon.arrowMat.color.copy(color);
    beacon.arrowMat.emissive.copy(color);
    beacon.ringMat.color.copy(color);
    beacon.beamMat.color.copy(color);

    beacon.group.visible = true;
    beacon.group.position.copy(pos);

    if (orientation === 'TOP') {
      beacon.ringMesh.rotation.set(-Math.PI / 2, 0, 0);
      beacon.ringMesh.position.set(0, 0.04, 0);
      beacon.ringMesh.scale.setScalar(1);
      beacon.beamMesh.visible = true;
      beacon.arrowGroup.rotation.set(0, 0, 0);
      beacon.arrowGroup.position.set(0, 0.42, 0);
    } else if (orientation === 'BACK_WALL') {
      beacon.group.position.z += 0.14;
      beacon.ringMesh.rotation.set(0, 0, 0);
      beacon.ringMesh.position.set(0, 0, 0.02);
      beacon.ringMesh.scale.setScalar(0.72);
      beacon.beamMesh.visible = false;
      beacon.arrowGroup.rotation.set(-Math.PI / 2, 0, 0);
      beacon.arrowGroup.position.set(0, 0, 0.24);
    } else {
      beacon.group.position.x += 0.14;
      beacon.ringMesh.rotation.set(0, Math.PI / 2, 0);
      beacon.ringMesh.position.set(0.02, 0, 0);
      beacon.ringMesh.scale.setScalar(0.72);
      beacon.beamMesh.visible = false;
      beacon.arrowGroup.rotation.set(0, 0, -Math.PI / 2);
      beacon.arrowGroup.position.set(0.24, 0, 0);
    }
  }

  private setAvatarTarget(role: RoleId, x: number, y: number, z: number): void {
    const av = this.room.avatars[role];
    const safeGoal = { x, z };
    // Seguridad defensiva: nunca enviar a un avatar dentro de un obstáculo
    if (pointInsideAnyObstacle(safeGoal)) return;

    const dx = av.targetPos.x - x;
    const dz = av.targetPos.z - z;
    if (dx * dx + dz * dz < 0.0004) return;
    av.targetPos.set(x, y, z);
    const route = computeAvatarWaypoints(
      { x: av.group.position.x, z: av.group.position.z },
      safeGoal,
      role
    );
    av.waypoints = route.map((pt) => new THREE.Vector3(pt.x, 0, pt.z));
  }

  private updateAvatarTargets(engine: ArchiveGameEngine, skipRole?: RoleId): void {
    const state = engine.getState();

    const moveIfNotSkipped = (r: RoleId, x: number, y: number, z: number) => {
      if (r === skipRole) return;
      this.setAvatarTarget(r, x, y, z);
    };

    if (state.phase === 'PASO_0_SEMAFORO') {
      moveIfNotSkipped('A', -3.2, 0, -1.55);
      moveIfNotSkipped('B', -0.45, 0, 1.48);
      moveIfNotSkipped('C', 2.25, 0, -1.55);
      return;
    }

    if (state.phase === 'PASO_1A_MAP') {
      const lateralOffset: Record<RoleId, number> = { A: -0.34, B: 0, C: 0.34 };
      for (const r of ['A', 'B', 'C'] as RoleId[]) {
        if (r === skipRole) continue;
        const recId = engine.getRecommendedRedSourceId(r);
        if (r === state.activeRole && state.mapHand.kind !== 'NONE') {
          // Si ya sostiene una hoja (sin coreografía activa), queda cerca del pasillo frente a cajas amarillas
          moveIfNotSkipped(
            r,
            r === 'A' ? -2.98 : r === 'B' ? -0.45 : 2.25,
            0,
            r === 'A' ? 1.32 : 1.48
          );
        } else if (recId) {
          const anchor = this.room.getAnchorPosition(recId);
          moveIfNotSkipped(
            r,
            THREE.MathUtils.clamp(anchor.x + lateralOffset[r], -3.75, 3.25),
            0,
            -1.55
          );
        }
      }
      return;
    }

    if (state.phase === 'PASO_1B_REDUCE') {
      for (const r of ['A', 'B', 'C'] as RoleId[]) {
        if (r === skipRole) continue;
        const deskId = DESK_BY_ROLE[r];
        const sp = this.computeStandPointForTarget(deskId, r);
        moveIfNotSkipped(r, sp.x, sp.y, sp.z);
      }
      return;
    }

    if (state.phase === 'PASO_FINAL_RARAS') {
      moveIfNotSkipped('A', 1.55, 0, 1.65);
      moveIfNotSkipped('B', 2.45, 0, 1.65);
      moveIfNotSkipped('C', -3.55, 0, -1.55);
      return;
    }

    moveIfNotSkipped('A', 3.45, 0, 1.35);
    moveIfNotSkipped('B', 3.95, 0, 1.95);
    moveIfNotSkipped('C', 3.45, 0, 2.55);
  }

  private clampCameraInsideRoom(pos: THREE.Vector3): THREE.Vector3 {
    pos.x = THREE.MathUtils.clamp(pos.x, -4.45, 4.45);
    pos.z = THREE.MathUtils.clamp(pos.z, -3.25, 4.85);
    pos.y = THREE.MathUtils.clamp(pos.y, 1.15, 4.8);
    if (pos.x < 0.9 && pos.z < -3.35) pos.z = -3.35;
    if (pos.z < -0.7 && pos.x < -4.15) pos.x = -4.15;
    return pos;
  }

  private applyPovFocus(engine: ArchiveGameEngine, forceFocus = false): void {
    const state = engine.getState();
    const objective = engine.getCurrentObjective();
    const focusKey = `${this.povMode}_${objective.stepKey}`;

    if (!forceFocus && focusKey === this.lastFocusKey) {
      return;
    }
    this.lastFocusKey = focusKey;

    if (state.phase === 'COMPLETADO') {
      this.setCameraPreset(this.povMode === '4th' ? 'shelves' : 'overview');
      return;
    }

    if (this.povMode === '4th') {
      this.setCameraPreset('overview');
      return;
    }

    const activeAv = this.room.avatars[state.activeRole];
    const avPos = activeAv.targetPos.clone();
    const targetWorld = objective.target3DId
      ? this.room.getAnchorPosition(objective.target3DId)
      : new THREE.Vector3(0, 0.8, 0);

    const activePrompt = engine.getCurrentReducePrompt();
    const isWorkingAtDesk =
      state.phase === 'PASO_1B_REDUCE' &&
      !(
        activePrompt?.microStep === 'MICRO_3_SELLAR' &&
        activePrompt.duplicatePair.length === 0 &&
        activePrompt.cardstockAdded
      );

    if (this.povMode === '1st') {
      // 1ª PERSONA: vista ergonómica desde los ojos del integrante activo + brazos y manos visibles abajo
      const eye = new THREE.Vector3(avPos.x, 1.62, avPos.z);
      let lookTarget = targetWorld.clone();

      if (isWorkingAtDesk) {
        const deskId = DESK_BY_ROLE[state.activeRole];
        const desk = this.room.desks[deskId];
        lookTarget = desk.worldCenter.clone();
        lookTarget.y -= 0.06;
        if (deskId === 'MESA_C') {
          eye.set(desk.worldCenter.x - 0.96, 1.66, desk.worldCenter.z + 0.04);
        } else {
          eye.set(desk.worldCenter.x, 1.68, desk.worldCenter.z + 0.96);
        }
      } else if (state.phase === 'PASO_0_SEMAFORO' && !state.semaforoTagged.ROJO) {
        eye.set(-3.1, 1.6, -1.25);
        lookTarget.set(-2.4, 0.42, -2.55);
      } else if (state.phase === 'PASO_0_SEMAFORO' && !state.semaforoTagged.AMARILLO) {
        eye.set(-0.45, 1.88, 2.25);
        lookTarget.set(-0.45, 0.28, -0.1);
      } else if (state.phase === 'PASO_0_SEMAFORO') {
        eye.set(1.35, 1.62, -1.05);
        lookTarget.set(-1.82, 1.6, -3.8);
      } else if (state.phase === 'PASO_1A_MAP' && state.mapHand.kind !== 'NONE') {
        // Sosteniendo folio/bloque: encuadre amplio donde LAS 8 CAJAS AMARILLAS (2020..2026 + ! RARAS) son visibles y clicables
        eye.set(-0.45, 1.98, 2.58);
        lookTarget.set(-0.45, 0.24, -0.1);
      } else if (state.phase === 'PASO_1A_MAP') {
        // Mirando la fuente Roja recomendada a distancia cómoda para clicarla y luego ver la mano agarrarla
        const cub = objective.target3DId ? state.cubicles[objective.target3DId] : null;
        if (cub) {
          eye.set(THREE.MathUtils.clamp(targetWorld.x, -3.6, 2.4), 1.62, -1.35);
          lookTarget.copy(targetWorld);
        } else {
          eye.set(THREE.MathUtils.clamp(targetWorld.x, -3.5, 3.1), 1.62, targetWorld.z + 1.25);
          lookTarget.copy(targetWorld);
        }
      } else if (state.phase === 'PASO_1B_REDUCE' || state.phase === 'PASO_FINAL_RARAS') {
        const cub = objective.target3DId ? state.cubicles[objective.target3DId] : null;
        if (cub?.wall === 'LEFT') {
          eye.set(-2.55, 1.62, targetWorld.z + 0.35);
        } else {
          eye.set(THREE.MathUtils.clamp(targetWorld.x, -3.5, 2.5), 1.62, -1.35);
        }
      }

      const lookDir = lookTarget.clone().sub(eye);
      if (lookDir.lengthSq() < 0.01) lookDir.set(0, -0.2, -1);
      lookDir.normalize();
      this.cameraGoalPos = this.clampCameraInsideRoom(eye);
      this.cameraGoalTarget = this.cameraGoalPos.clone().addScaledVector(lookDir, 0.45);
      return;
    }

    // 3ª PERSONA (sobre el hombro del personaje activo mirando a su objetivo)
    if (isWorkingAtDesk) {
      const deskId = DESK_BY_ROLE[state.activeRole];
      const desk = this.room.desks[deskId];
      const offset =
        deskId === 'MESA_C'
          ? new THREE.Vector3(-2.45, 2.05, 0.55)
          : new THREE.Vector3(0.68, 2.05, 2.42);
      this.cameraGoalTarget = desk.worldCenter.clone();
      this.cameraGoalPos = this.clampCameraInsideRoom(desk.worldCenter.clone().add(offset));
      return;
    }

    if (
      (state.phase === 'PASO_1B_REDUCE' || state.phase === 'PASO_FINAL_RARAS') &&
      objective.target3DId &&
      state.cubicles[objective.target3DId]
    ) {
      const cub = state.cubicles[objective.target3DId];
      const offset =
        cub.wall === 'LEFT'
          ? new THREE.Vector3(3.45, 0.85, 1.45)
          : new THREE.Vector3(0.35, 0.72, 3.85);
      this.cameraGoalTarget = targetWorld.clone();
      this.cameraGoalPos = this.clampCameraInsideRoom(targetWorld.clone().add(offset));
      return;
    }

    if (state.phase === 'PASO_0_SEMAFORO') {
      if (!state.semaforoTagged.ROJO) {
        this.cameraGoalPos = new THREE.Vector3(-1.75, 2.55, 1.35);
        this.cameraGoalTarget = new THREE.Vector3(-2.6, 0.55, -2.55);
      } else if (!state.semaforoTagged.AMARILLO) {
        this.cameraGoalPos = new THREE.Vector3(0.15, 3.25, 3.85);
        this.cameraGoalTarget = new THREE.Vector3(-0.45, 0.35, -0.2);
      } else {
        this.cameraGoalPos = new THREE.Vector3(2.45, 2.75, 1.55);
        this.cameraGoalTarget = new THREE.Vector3(-1.82, 1.45, -3.75);
      }
      return;
    }

    if (state.mapHand.kind !== 'NONE') {
      const lateral = state.activeRole === 'A' ? -1.4 : state.activeRole === 'C' ? 1.55 : 0.15;
      this.cameraGoalPos = this.clampCameraInsideRoom(new THREE.Vector3(lateral, 3.45, 3.65));
      this.cameraGoalTarget = targetWorld.clone().lerp(new THREE.Vector3(-0.45, 0.35, -0.1), 0.45);
      return;
    }

    const flatDir = new THREE.Vector3(targetWorld.x - avPos.x, 0, targetWorld.z - avPos.z);
    if (flatDir.lengthSq() < 0.04) flatDir.set(0, 0, -1);
    flatDir.normalize();
    const right = new THREE.Vector3(-flatDir.z, 0, flatDir.x);

    const camPos = avPos
      .clone()
      .addScaledVector(flatDir, -2.35)
      .addScaledVector(right, 0.55);
    camPos.y = 2.55;

    const lookAt = targetWorld.clone().lerp(new THREE.Vector3(avPos.x, 1.0, avPos.z), 0.22);
    this.cameraGoalPos = this.clampCameraInsideRoom(camPos);
    this.cameraGoalTarget = lookAt;
  }

  /** Actualiza cámara en tiempo real durante caminar / agarrar / depositar para que nunca se pierda la acción */
  private updateChoreographyCamera(ch: ActiveChoreography, av: AvatarVisual, dt: number): void {
    if (this.povMode === '4th') return; // En 4ª Sala la vista panorámica queda quieta mostrando todo

    const avPos = av.group.position;
    const target = ch.targetWorld;

    if (this.povMode === '1st') {
      // Ojos del integrante caminando suavemente hacia la caja / estante / mesa
      const bob = ch.stage === 'WALK' ? Math.abs(Math.sin(av.walkPhase)) * 0.032 : 0;
      const eyeGoal = new THREE.Vector3(avPos.x, 1.58 + bob, avPos.z);
      let lookAt = target.clone();
      if (ch.stage === 'WALK' && av.waypoints.length > 0) {
        const nextWp = av.waypoints[0];
        lookAt = new THREE.Vector3(nextWp.x, 1.15, nextWp.z).lerp(target, 0.35);
      } else if (ch.stage === 'ACT') {
        // Mirar directo a la caja / tapete / cubículo donde tus manos están colocando el folio
        const dip = Math.sin(THREE.MathUtils.clamp(ch.actElapsed / ch.actDuration, 0, 1) * Math.PI);
        eyeGoal.y -= ch.targetHeight < 0.7 ? dip * 0.12 : 0;
      }
      const dir = lookAt.sub(eyeGoal);
      if (dir.lengthSq() < 0.01) dir.set(0, -0.2, -1);
      dir.normalize();
      const clampedEye = this.clampCameraInsideRoom(eyeGoal);
      const goalTarget = clampedEye.clone().addScaledVector(dir, 0.45);
      const alpha = 1 - Math.exp(-dt * 6.5);
      this.camera.position.lerp(clampedEye, alpha);
      this.controls.target.lerp(goalTarget, alpha);
      this.cameraGoalPos = null;
      this.cameraGoalTarget = null;
      return;
    }

    // 3ª PERSONA: encuadre tres cuartos lateral para ver claramente los brazos, manos y el papel entrando en la caja/estante
    const flatDir = new THREE.Vector3(target.x - avPos.x, 0, target.z - avPos.z);
    if (flatDir.lengthSq() < 0.04) flatDir.set(0, 0, -1);
    flatDir.normalize();
    const right = new THREE.Vector3(-flatDir.z, 0, flatDir.x);

    const camGoal = this.clampCameraInsideRoom(
      new THREE.Vector3(avPos.x, 2.25, avPos.z)
        .addScaledVector(flatDir, -1.65)
        .addScaledVector(right, 1.42)
    );
    const lookGoal = avPos
      .clone()
      .setY(0.95)
      .lerp(target, 0.58);

    const alpha = 1 - Math.exp(-dt * 4.2);
    this.camera.position.lerp(camGoal, alpha);
    this.controls.target.lerp(lookGoal, alpha);
    this.cameraGoalPos = null;
    this.cameraGoalTarget = null;
  }

  private handleChoreographyMidpoint(ch: ActiveChoreography, av: AvatarVisual): void {
    ch.midpointApplied = true;
    const req = ch.req;

    if (req.kind === 'PICK_MAP') {
      // El papel aparece en las manos justo cuando los dedos cierran dentro de la caja/estante
      this.applyAvatarHeldVisuals(av, req.heldMode, req.accentHex ?? null);
      return;
    }

    if (req.kind === 'DEPOSIT_YELLOW') {
      // Soltar papel en la caja amarilla exacta (ej. Caja 2026) y actualizar su pila + rebote sutil
      this.applyAvatarHeldVisuals(av, 'none', null);
      if (req.deferredTargetId) {
        const yKey = req.deferredTargetId.replace('YELLOW_', '') as YellowBoxKey;
        this.deferredYellowDeltas.delete(yKey);
        if (this.lastEngine) this.refreshVisualMeshes(this.lastEngine);
        const boxVis = this.room.yellowBoxes[yKey];
        if (boxVis?.paperMesh.visible) this.triggerSettlePulse(boxVis.paperMesh);
      }
      return;
    }

    if (req.kind === 'SEAL_CUBICLE' || req.kind === 'SEAL_RARAS') {
      this.applyAvatarHeldVisuals(av, 'none', null);
      this.deferredHiddenCubicles.delete(req.targetId);
      if (this.lastEngine) this.refreshVisualMeshes(this.lastEngine);
      const cubVis = this.room.cubicles[req.targetId];
      if (cubVis?.paperMesh.visible) this.triggerSettlePulse(cubVis.paperMesh);
      return;
    }

    if (req.kind === 'APPLY_POST_IT') {
      this.applyAvatarHeldVisuals(av, 'none', null);
      const deskId = DESK_BY_ROLE[req.actorRole];
      this.deferredHiddenDeskPostIt.delete(deskId);
      if (this.lastEngine) this.refreshVisualMeshes(this.lastEngine);
      this.triggerSettlePulse(this.room.desks[deskId].postItMesh);
      return;
    }

    if (req.kind === 'INSERT_CARDSTOCK') {
      const deskId = DESK_BY_ROLE[req.actorRole];
      this.deferredHiddenDeskCardstock.delete(deskId);
      if (this.lastEngine) this.refreshVisualMeshes(this.lastEngine);
      this.triggerSettlePulse(this.room.desks[deskId].cardstockMesh);
      // Tras colocar la cartulina, el personaje queda listo sosteniendo el lote con su cartulina para llevarlo al estante Verde
      this.applyAvatarHeldVisuals(av, 'stack', req.accentHex ?? '#facc15');
      return;
    }

    if (req.kind === 'REDUCE_TURNO' || req.kind === 'REDUCE_MES' || req.kind === 'TAG_SEMAFORO') {
      this.applyAvatarHeldVisuals(av, 'none', null);
    }
  }

  private completeChoreography(ch: ActiveChoreography): void {
    if (!ch.midpointApplied) {
      this.handleChoreographyMidpoint(ch, this.room.avatars[ch.req.actorRole]);
    }
    this.activeChoreography = null;
    this.updateAvatarVisibility();

    if (this.lastEngine) {
      this.syncDefaultAvatarHands(this.lastEngine);
      this.refreshVisualMeshes(this.lastEngine);
      this.updateAvatarTargets(this.lastEngine);
      if (this.autoFocusEnabled) {
        this.lastFocusKey = null;
        this.applyPovFocus(this.lastEngine, true);
      }
    }
  }

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.getElapsedTime();

    // 1. Suavizado de FOV y cámara libre/preset cuando no hay coreografía activa
    if (Math.abs(this.camera.fov - this.targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, this.targetFov, 1 - Math.exp(-dt * 6));
      this.camera.updateProjectionMatrix();
    }

    if (!this.activeChoreography && this.cameraGoalPos && this.cameraGoalTarget) {
      const alpha = 1 - Math.exp(-dt * 4.8);
      this.camera.position.lerp(this.cameraGoalPos, alpha);
      this.controls.target.lerp(this.cameraGoalTarget, alpha);
      if (
        this.camera.position.distanceTo(this.cameraGoalPos) < 0.035 &&
        this.controls.target.distanceTo(this.cameraGoalTarget) < 0.035
      ) {
        this.cameraGoalPos = null;
        this.cameraGoalTarget = null;
      }
    }

    // 2. Movimiento natural de avatares + estado de coreografía física (caminar -> agacharse/extender -> soltar)
    let activeActorWalking = false;

    for (const r of ['A', 'B', 'C'] as RoleId[]) {
      const av = this.room.avatars[r];
      const isChoreoActor = this.activeChoreography?.req.actorRole === r;
      let moveDx = 0;
      let moveDz = 0;

      const allowMove = !isChoreoActor || this.activeChoreography?.stage === 'WALK';

      if (allowMove) {
        if (av.waypoints.length > 0) {
          const wp = av.waypoints[0];
          const dx = wp.x - av.group.position.x;
          const dz = wp.z - av.group.position.z;
          const dist = Math.hypot(dx, dz);
          const step = WALK_SPEED_MPS * dt;
          if (dist <= step + 0.035) {
            moveDx = wp.x - av.group.position.x;
            moveDz = wp.z - av.group.position.z;
            av.group.position.x = wp.x;
            av.group.position.z = wp.z;
            av.waypoints.shift();
          } else {
            const nx = (dx / dist) * step;
            const nz = (dz / dist) * step;
            moveDx = nx;
            moveDz = nz;
            av.group.position.x += nx;
            av.group.position.z += nz;
          }
        } else {
          const dx = av.targetPos.x - av.group.position.x;
          const dz = av.targetPos.z - av.group.position.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 0.012) {
            const step = Math.min(dist, WALK_SPEED_MPS * dt);
            moveDx = (dx / dist) * step;
            moveDz = (dz / dist) * step;
            av.group.position.x += moveDx;
            av.group.position.z += moveDz;
          }
        }
      }

      // Avanzar máquina de estados de la coreografía del actor activo
      let actProgress = 0;
      let actBell = 0;
      let chRef: ActiveChoreography | null = null;
      if (isChoreoActor && this.activeChoreography) {
        chRef = this.activeChoreography;
        if (chRef.stage === 'WALK') {
          const remDist = Math.hypot(
            chRef.standPoint.x - av.group.position.x,
            chRef.standPoint.z - av.group.position.z
          );
          if (av.waypoints.length === 0 && remDist < 0.06) {
            av.group.position.x = chRef.standPoint.x;
            av.group.position.z = chRef.standPoint.z;
            chRef.stage = 'ACT';
            chRef.actElapsed = 0;
          }
        } else {
          chRef.actElapsed += dt;
          actProgress = THREE.MathUtils.clamp(chRef.actElapsed / chRef.actDuration, 0, 1);
          actBell = Math.sin(actProgress * Math.PI);
          if (!chRef.midpointApplied && actProgress >= 0.54) {
            this.handleChoreographyMidpoint(chRef, av);
          }
          if (actProgress >= 1) {
            this.completeChoreography(chRef);
            chRef = null;
          }
        }
      }

      // Orientación natural del avatar (hacia donde camina, hacia el blanco de coreografía o hacia su objetivo activo)
      const moveDist = Math.hypot(moveDx, moveDz);
      let desiredYaw = av.bodyGroup.rotation.y;
      if (chRef && chRef.stage === 'ACT') {
        const lookDx = chRef.targetWorld.x - av.group.position.x;
        const lookDz = chRef.targetWorld.z - av.group.position.z;
        if (Math.hypot(lookDx, lookDz) > 0.05) {
          desiredYaw = Math.atan2(lookDx, lookDz);
        }
      } else if (moveDist > 0.0025) {
        desiredYaw = Math.atan2(moveDx, moveDz);
      } else if (r === this.activeRole) {
        const lookDx = this.activeTargetWorld.x - av.group.position.x;
        const lookDz = this.activeTargetWorld.z - av.group.position.z;
        if (Math.hypot(lookDx, lookDz) > 0.1) {
          desiredYaw = Math.atan2(lookDx, lookDz);
        }
      }
      av.bodyGroup.rotation.y = lerpAngle(av.bodyGroup.rotation.y, desiredYaw, 1 - Math.exp(-dt * 9));

      // Animación anatómica realista (paso sincronizado a distancia recorrida, flexión de torso, brazos y manos)
      const speed = moveDist / Math.max(dt, 0.001);
      const isWalking = speed > 0.12;
      if (r === this.getEffectiveCameraRole()) {
        activeActorWalking = isWalking;
      }

      const limbLerp = 1 - Math.exp(-dt * 11);
      const rolePhase = r === 'A' ? 0 : r === 'B' ? 2.1 : 4.2;

      if (isWalking) {
        av.walkPhase += moveDist * 4.4;
      }

      const stride = isWalking ? Math.sin(av.walkPhase) : 0;
      av.leftLegPivot.rotation.x = THREE.MathUtils.lerp(av.leftLegPivot.rotation.x, stride * 0.4, limbLerp);
      av.rightLegPivot.rotation.x = THREE.MathUtils.lerp(av.rightLegPivot.rotation.x, -stride * 0.4, limbLerp);

      // Postura de torso, brazos, antebrazos y posición física del objeto sostenido entre ambas palmas
      let targetTorsoPitch = 0;
      let targetBodyDrop = isWalking ? Math.abs(Math.sin(av.walkPhase)) * 0.022 : 0;
      let targetLeftArmX = 0;
      let targetRightArmX = 0;
      let targetLeftArmZ = -0.055;
      let targetRightArmZ = 0.055;
      let targetLeftForeX = -0.14;
      let targetRightForeX = -0.14;
      let targetLeftForeY = 0;
      let targetRightForeY = 0;
      let targetHeldX = 0;
      let targetHeldY = 0.14;
      let targetHeldZ = 0.34;

      if (chRef && chRef.stage === 'ACT') {
        const isOneHandRight =
          chRef.req.kind === 'APPLY_POST_IT' || chRef.req.kind === 'TAG_SEMAFORO';
        const isDeskSweep = chRef.req.kind === 'REDUCE_TURNO' || chRef.req.kind === 'REDUCE_MES';
        const isLowTarget = chRef.targetHeight < 0.7;
        const isHighShelf = chRef.targetHeight > 1.35;

        if (isOneHandRight) {
          targetTorsoPitch = (isLowTarget ? 0.28 : 0.14) * actBell;
          targetBodyDrop = isLowTarget ? -0.05 * actBell : 0;
          targetLeftArmX = -0.18 * actBell;
          targetRightArmX = (isLowTarget ? -0.82 : isHighShelf ? -1.42 : -1.05) * actBell;
          targetRightArmZ = -0.12 * actBell;
          targetRightForeX = -0.35 * actBell;
          targetHeldX = 0.08;
          targetHeldY = 0.18 + (isHighShelf ? 0.34 : isLowTarget ? -0.16 : 0.05) * actBell;
          targetHeldZ = 0.34 + 0.24 * actBell;
        } else if (isDeskSweep) {
          const sweep = Math.sin(actProgress * Math.PI * 2) * 0.18;
          targetTorsoPitch = 0.2 * actBell;
          targetLeftArmX = -0.55 - 0.38 * actBell;
          targetRightArmX = -0.55 - 0.38 * actBell;
          targetLeftArmZ = 0.18 + sweep * 0.5;
          targetRightArmZ = -0.18 + sweep * 0.5;
          targetLeftForeX = -0.68 + 0.24 * actBell;
          targetRightForeX = -0.68 + 0.24 * actBell;
          targetLeftForeY = 0.24;
          targetRightForeY = -0.24;
          targetHeldX = sweep * 0.65;
          targetHeldY = 0.14 - 0.08 * actBell;
          targetHeldZ = 0.34 + 0.18 * actBell;
        } else if (isLowTarget) {
          // Agacharse suavemente y bajar ambas manos dentro de la caja (Caja #1..#5 o Caja Amarilla 2020..2026)
          targetTorsoPitch = 0.42 * actBell;
          targetBodyDrop = -0.075 * actBell;
          targetLeftArmX = -0.46 - 0.42 * actBell;
          targetRightArmX = -0.46 - 0.42 * actBell;
          targetLeftArmZ = 0.17;
          targetRightArmZ = -0.17;
          targetLeftForeX = -0.82 + 0.48 * actBell;
          targetRightForeX = -0.82 + 0.48 * actBell;
          targetLeftForeY = 0.22;
          targetRightForeY = -0.22;
          targetHeldY = 0.14 - 0.24 * actBell;
          targetHeldZ = 0.34 + 0.2 * actBell;
        } else if (isHighShelf) {
          // Alzar ambos brazos para deslizar el bloque ordenado dentro del cubículo superior (F1/F2/F3)
          const heightFactor = THREE.MathUtils.clamp((chRef.targetHeight - 1.2) / 0.95, 0.2, 1);
          targetTorsoPitch = -0.06 * actBell;
          targetLeftArmX = -0.48 - (0.72 + heightFactor * 0.45) * actBell;
          targetRightArmX = -0.48 - (0.72 + heightFactor * 0.45) * actBell;
          targetLeftArmZ = 0.16;
          targetRightArmZ = -0.16;
          targetLeftForeX = -0.82 + 0.54 * actBell;
          targetRightForeX = -0.82 + 0.54 * actBell;
          targetLeftForeY = 0.2;
          targetRightForeY = -0.2;
          targetHeldY = 0.14 + (0.28 + heightFactor * 0.24) * actBell;
          targetHeldZ = 0.34 + 0.22 * actBell;
        } else {
          // Altura media (mesa o estante medio)
          targetTorsoPitch = 0.18 * actBell;
          targetLeftArmX = -0.48 - 0.46 * actBell;
          targetRightArmX = -0.48 - 0.46 * actBell;
          targetLeftArmZ = 0.17;
          targetRightArmZ = -0.17;
          targetLeftForeX = -0.82 + 0.46 * actBell;
          targetRightForeX = -0.82 + 0.46 * actBell;
          targetLeftForeY = 0.22;
          targetRightForeY = -0.22;
          targetHeldY = 0.14 + 0.04 * actBell;
          targetHeldZ = 0.34 + 0.22 * actBell;
        }
      } else if (av.holdingMode !== 'none') {
        const holdSway = Math.sin(elapsed * 2.2 + rolePhase) * 0.022;
        targetLeftArmX = -0.46 + holdSway;
        targetRightArmX = -0.46 + holdSway;
        targetLeftArmZ = 0.18;
        targetRightArmZ = -0.18;
        targetLeftForeX = -0.82;
        targetRightForeX = -0.82;
        targetLeftForeY = 0.24;
        targetRightForeY = -0.24;
      } else {
        const armSwing = isWalking ? stride * 0.34 : 0;
        const breathe = Math.sin(elapsed * 2.0 + rolePhase) * 0.014;
        targetLeftArmX = -armSwing;
        targetRightArmX = armSwing;
        targetLeftArmZ = -0.055 - breathe;
        targetRightArmZ = 0.055 + breathe;
        targetLeftForeX = isWalking ? -0.24 : -0.14;
        targetRightForeX = isWalking ? -0.24 : -0.14;
      }

      av.torsoPivot.rotation.x = THREE.MathUtils.lerp(av.torsoPivot.rotation.x, targetTorsoPitch, limbLerp);
      av.bodyGroup.position.y = THREE.MathUtils.lerp(av.bodyGroup.position.y, targetBodyDrop, limbLerp);
      av.leftArmPivot.rotation.x = THREE.MathUtils.lerp(av.leftArmPivot.rotation.x, targetLeftArmX, limbLerp);
      av.rightArmPivot.rotation.x = THREE.MathUtils.lerp(av.rightArmPivot.rotation.x, targetRightArmX, limbLerp);
      av.leftArmPivot.rotation.z = THREE.MathUtils.lerp(av.leftArmPivot.rotation.z, targetLeftArmZ, limbLerp);
      av.rightArmPivot.rotation.z = THREE.MathUtils.lerp(av.rightArmPivot.rotation.z, targetRightArmZ, limbLerp);
      av.leftForearmPivot.rotation.x = THREE.MathUtils.lerp(av.leftForearmPivot.rotation.x, targetLeftForeX, limbLerp);
      av.rightForearmPivot.rotation.x = THREE.MathUtils.lerp(av.rightForearmPivot.rotation.x, targetRightForeX, limbLerp);
      av.leftForearmPivot.rotation.y = THREE.MathUtils.lerp(av.leftForearmPivot.rotation.y, targetLeftForeY, limbLerp);
      av.rightForearmPivot.rotation.y = THREE.MathUtils.lerp(av.rightForearmPivot.rotation.y, targetRightForeY, limbLerp);

      av.heldItemGroup.position.x = THREE.MathUtils.lerp(av.heldItemGroup.position.x, targetHeldX, limbLerp);
      av.heldItemGroup.position.y = THREE.MathUtils.lerp(av.heldItemGroup.position.y, targetHeldY, limbLerp);
      av.heldItemGroup.position.z = THREE.MathUtils.lerp(av.heldItemGroup.position.z, targetHeldZ, limbLerp);

      const headPitch =
        chRef && chRef.stage === 'ACT'
          ? chRef.targetHeight < 0.7
            ? 0.25
            : chRef.targetHeight > 1.4
              ? -0.22
              : 0.14
          : av.holdingMode !== 'none'
            ? 0.14
            : Math.sin(elapsed * 1.4 + rolePhase) * 0.03;
      const headYaw = isWalking || chRef ? 0 : Math.sin(elapsed * 0.9 + rolePhase) * 0.07;
      av.headGroup.rotation.x = THREE.MathUtils.lerp(av.headGroup.rotation.x, headPitch, limbLerp);
      av.headGroup.rotation.y = THREE.MathUtils.lerp(av.headGroup.rotation.y, headYaw, limbLerp);

      const isAct = r === this.getEffectiveCameraRole();
      const pulse = isAct ? 1 + Math.sin(elapsed * 4.2) * 0.1 : 0.84;
      av.haloMesh.scale.set(pulse, pulse, 1);
      av.haloMat.opacity = isAct ? 0.84 : 0.18;

      if (chRef) {
        this.updateChoreographyCamera(chRef, av, dt);
      }
    }

    // 3. Actualizar brazos, manos y 5 dedos en 1ª PERSONA acoplados a la cámara
    const camRole = this.getEffectiveCameraRole();
    const camAv = this.room.avatars[camRole];
    const ch = this.activeChoreography;
    const fpGesture: FirstPersonGesture = ch
      ? ch.stage === 'ACT'
        ? ch.gesture
        : 'WALK'
      : activeActorWalking
        ? 'WALK'
        : 'IDLE';
    const fpProgress =
      ch && ch.stage === 'ACT' ? THREE.MathUtils.clamp(ch.actElapsed / ch.actDuration, 0, 1) : 0;

    this.fpRig.update(
      {
        visible: this.povMode === '1st',
        role: camRole,
        holdingMode: camAv.holdingMode,
        sheetTitle: this.activeSheetTitle,
        sheetSubtitle: this.activeSheetSubtitle,
        accentHex: camAv.heldAccentHex ?? this.activeAccentHex,
        gesture: fpGesture,
        gestureProgress: fpProgress,
        walkPhase: camAv.walkPhase,
        isWalking: activeActorWalking
      },
      elapsed,
      dt
    );

    // 4. Micro-rebote táctil al depositar un folio / bloque / post-it / cartulina
    for (let i = this.settlePulses.length - 1; i >= 0; i--) {
      const s = this.settlePulses[i];
      s.elapsed += dt;
      const p = THREE.MathUtils.clamp(s.elapsed / s.duration, 0, 1);
      const bounce = 1 + Math.sin(p * Math.PI) * 0.16;
      s.mesh.scale.y = s.baseScaleY * bounce;
      if (p >= 1) {
        s.mesh.scale.y = s.baseScaleY;
        this.settlePulses.splice(i, 1);
      }
    }

    // 5. Animación del marcador permanente 3D de objetivo
    if (this.room.beacon.group.visible) {
      const b = this.room.beacon;
      if (this.beaconFlareTimer > 0) {
        this.beaconFlareTimer = Math.max(0, this.beaconFlareTimer - dt);
      }
      const flare = this.beaconFlareTimer > 0 ? 1 + Math.sin(elapsed * 16) * 0.25 : 1;
      const bob = Math.sin(elapsed * 4.5) * 0.085;
      const ringPulse = (1 + Math.sin(elapsed * 4.5) * 0.14) * flare;

      if (b.orientation === 'TOP') {
        b.arrowGroup.position.set(0, 0.44 + bob, 0);
        b.arrowGroup.rotation.y = elapsed * 2.2;
      } else if (b.orientation === 'BACK_WALL') {
        b.arrowGroup.position.set(0, 0, 0.25 + bob * 0.7);
      } else {
        b.arrowGroup.position.set(0.25 + bob * 0.7, 0, 0);
      }
      b.arrowGroup.scale.setScalar(flare);
      b.arrowMat.emissiveIntensity = 0.65 + 0.35 * Math.sin(elapsed * 5.5) + (this.beaconFlareTimer > 0 ? 0.5 : 0);
      const baseRingScale = b.orientation === 'TOP' ? 1 : 0.72;
      b.ringMesh.scale.setScalar(baseRingScale * ringPulse);
      b.ringMat.opacity = 0.6 + 0.35 * Math.sin(elapsed * 5.5);
      b.beamMat.opacity = 0.12 + 0.08 * Math.sin(elapsed * 4.5) + (this.beaconFlareTimer > 0 ? 0.1 : 0);
    }

    // 6. Pulso de objetivos resaltados
    const glow = 0.45 + 0.45 * Math.sin(elapsed * 5.5);
    for (const item of this.pulsingObjects) {
      if (item.mat instanceof THREE.MeshStandardMaterial) {
        item.mat.emissive.setHex(item.baseHex);
        item.mat.emissiveIntensity = glow * 0.82;
      } else {
        item.mat.opacity = 0.35 + glow * 0.5;
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    if (this.onBeaconUpdate) {
      this.onBeaconUpdate(this.getBeaconScreenInfo());
    }
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.fpRig.dispose();
    if (this.envRT) {
      this.envRT.dispose();
      this.envRT = null;
    }
    if (this.pmremGenerator) {
      this.pmremGenerator.dispose();
      this.pmremGenerator = null;
    }
    this.controls.dispose();
    this.renderer.dispose();
  }
}
