import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DESK_BY_ROLE, RARAS_REVIEW_CUBICLE, ROLES, TURNO_ORDER, TURNOS, YELLOW_BOX_KEYS } from '../game/constants';
import type { ArchiveGameEngine } from '../game/engine';
import type { DeskId, GameAnimationEvent, PhaseId, RoleId } from '../game/types';
import { computeAvatarWaypoints } from './avatarPath';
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

export interface BeaconScreenInfo {
  visible: boolean;
  inView: boolean;
  x: number;
  y: number;
  angleRad: number;
  colorHex: string;
}

interface FlyingPacket {
  mesh: THREE.Mesh;
  start: THREE.Vector3;
  end: THREE.Vector3;
  progress: number;
  duration: number;
  arcHeight: number;
  deskKey: DeskId | null;
}

const MAX_FLYING_PACKETS = 6;

function extractDeskKey(anchorId: string): DeskId | null {
  if (anchorId.startsWith('MESA_A')) return 'MESA_A';
  if (anchorId.startsWith('MESA_B')) return 'MESA_B';
  if (anchorId.startsWith('MESA_C')) return 'MESA_C';
  return null;
}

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

  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private pointerDownPos = { x: 0, y: 0 };
  private flyingPackets: FlyingPacket[] = [];

  private cameraGoalPos: THREE.Vector3 | null = null;
  private cameraGoalTarget: THREE.Vector3 | null = null;
  private targetFov = 46;
  private povMode: CameraPovMode = '3rd';
  private lastFocusKey: string | null = null;
  private lastPhase: PhaseId | null = null;
  public autoFocusEnabled = true;

  private pulsingObjects: Array<{ mat: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial; baseHex: number }> = [];
  private activeRole: RoleId = 'A';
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
    this.camera = new THREE.PerspectiveCamera(46, w / h, 0.08, 45);
    this.camera.position.set(...CAMERA_PRESETS.overview.pos);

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

    // Si el jugador mueve manualmente la cámara, cancelamos el deslizamiento automático en curso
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
      // 'high': reflejos PBR, sombras 2K, rebote cálido y rayos de sol por ventana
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
      floorMat.roughness = 0.30;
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
      this.controls.maxDistance = 0.85;
      this.controls.minPolarAngle = 0.25;
      this.controls.maxPolarAngle = Math.PI * 0.82;
      this.controls.enablePan = false;
      this.targetFov = 58;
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
      if (Math.hypot(dx, dy) > 7) return; // Arrastre de cámara, no clic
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
    // 1. Prioridad absoluta: cajas, cubículos, tapetes y bandejas de mesa
    const primaryHits = this.raycaster.intersectObjects(this.room.interactiveMeshes, false);
    if (primaryHits.length > 0) {
      return primaryHits[0].object.userData as InteractiveUserData;
    }
    // 2. Respaldo: avatares visibles y tableros de mesas para nunca tragar un clic silenciosamente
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
    this.applyPovFocus(engine, true);
  }

  public recenterOnObjective(engine: ArchiveGameEngine): void {
    this.lastFocusKey = null;
    this.applyPovFocus(engine, true);
    this.triggerBeaconFlare();
  }

  public triggerBeaconFlare(): void {
    this.beaconFlareTimer = 1.6;
  }

  private updateAvatarVisibility(): void {
    for (const r of ['A', 'B', 'C'] as RoleId[]) {
      const av = this.room.avatars[r];
      const hideInFirstPerson = this.povMode === '1st' && r === this.activeRole;
      av.group.visible = !hideInFirstPerson;
    }
  }

  private removePacketAt(index: number): void {
    const p = this.flyingPackets[index];
    this.scene.remove(p.mesh);
    p.mesh.geometry.dispose();
    (p.mesh.material as THREE.Material).dispose();
    this.flyingPackets.splice(index, 1);
  }

  public clearAnimations(): void {
    while (this.flyingPackets.length > 0) {
      this.removePacketAt(this.flyingPackets.length - 1);
    }
  }

  public getFlyingPacketCount(): number {
    return this.flyingPackets.length;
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

  public resetAvatarsToInitial(): void {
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
    }
  }

  /** Proyecta el centro 3D de un objeto interactivo a coordenadas de pantalla */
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
    // Clamp a los bordes de pantalla si está fuera de vista
    if (!inView) {
      const mag = Math.max(Math.abs(nx), Math.abs(ny), 0.001);
      nx = (nx / mag) * 0.88;
      ny = (ny / mag) * 0.78;
    }
    const x = rect.left + ((nx + 1) * 0.5) * rect.width;
    const y = rect.top + ((-ny + 1) * 0.5) * rect.height;
    return { visible: true, inView, x, y, angleRad, colorHex: beacon.colorHex };
  }

  /** Verifica si el raycaster en un punto de pantalla impacta realmente un objeto interactivo */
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

  public triggerEvents(events: GameAnimationEvent[]): void {
    if (events.some((ev) => ev.kind === 'POST_IT')) {
      this.clearAnimations();
      return;
    }

    for (const ev of events) {
      if (
        ev.kind === 'FLY_SHEET' ||
        ev.kind === 'FLY_STACK' ||
        ev.kind === 'SEAL_CUBICLE' ||
        ev.kind === 'DISTRIBUTE_MESAS'
      ) {
        const deskKey = extractDeskKey(ev.toId) ?? extractDeskKey(ev.fromId);
        if (deskKey) {
          for (let i = this.flyingPackets.length - 1; i >= 0; i--) {
            if (this.flyingPackets[i].deskKey === deskKey) {
              this.removePacketAt(i);
            }
          }
        }
        while (this.flyingPackets.length >= MAX_FLYING_PACKETS) {
          this.removePacketAt(0);
        }

        const start = this.room.getAnchorPosition(ev.fromId);
        const end = this.room.getAnchorPosition(ev.toId);
        const isBulk = ev.count > 1;
        const geo = new THREE.BoxGeometry(
          isBulk ? 0.3 : 0.22,
          isBulk ? 0.14 : 0.03,
          isBulk ? 0.34 : 0.28
        );
        const mat = new THREE.MeshStandardMaterial({
          color: ev.kind === 'SEAL_CUBICLE' ? new THREE.Color(ev.colorHex) : 0xf8fafc,
          emissive: new THREE.Color(ev.colorHex),
          emissiveIntensity: 0.28,
          roughness: 0.4
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.copy(start);
        this.scene.add(mesh);
        this.flyingPackets.push({
          mesh,
          start,
          end,
          progress: 0,
          duration: isBulk ? 0.65 : 0.48,
          arcHeight: isBulk ? 1.15 : 0.85,
          deskKey
        });
      }
    }
  }

  /** Sincroniza escena 3D, marcador permanente, avatares y cámara POV */
  public syncFromEngine(engine: ArchiveGameEngine, allowAutoFocus = false, forceFocus = false): void {
    const state = engine.getState();
    const progress = engine.getProgress();
    const sign = engine.getSignboard();
    const objective = engine.getCurrentObjective();

    if (this.lastPhase !== null && this.lastPhase !== state.phase) {
      this.clearAnimations();
    }
    this.lastPhase = state.phase;
    this.activeRole = state.activeRole;
    this.pulsingObjects = [];
    this.onHoverText(null);
    this.updateAvatarVisibility();

    // 1. Mantener carteles gigantes de zona ocultos para una sala 3D limpia y sin saturación de texto
    this.room.zoneBanners.red.visible = false;
    this.room.zoneBanners.yellow.visible = false;
    this.room.zoneBanners.green.visible = false;

    // 2. Pizarra diegética en la pared derecha (detalle natural del cuarto)
    const roleInfo = ROLES[state.activeRole];
    drawWhiteboardCanvas(
      this.room.whiteboard.canvas,
      sign.phaseCode,
      `Turno: ${roleInfo.name} (${state.activeRole})`,
      objective.cycleShort,
      `R:${progress.red} | A:${progress.yellowCentral + progress.yellowDesks} | V:${progress.greenSealed} | !:${progress.rarasPending + progress.rarasSealed}`
    );
    this.room.whiteboard.texture.needsUpdate = true;

    // 3. Cajas Rojas del piso (CAJA_PISO_1..5)
    const recSourceId =
      state.phase === 'PASO_1A_MAP' && state.mapHand.kind === 'NONE'
        ? engine.getRecommendedRedSourceId(state.activeRole)
        : null;

    for (const [sourceId, visual] of Object.entries(this.room.redBoxes)) {
      const src = state.redSources[sourceId];
      const count = src.sheetIds.length;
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

      // Ocultar etiquetas en cajas vacías para despejar la sala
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

    // 4. 8 Cajas Amarillas Centrales
    const highlightYellowZone =
      state.phase === 'PASO_0_SEMAFORO' &&
      state.semaforoTagged.ROJO &&
      !state.semaforoTagged.AMARILLO;
    const isMapDropping = state.phase === 'PASO_1A_MAP' && state.mapHand.kind !== 'NONE';

    for (const key of YELLOW_BOX_KEYS) {
      const visual = this.room.yellowBoxes[key];
      const count = state.yellowBoxes[key].length;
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
        count > 0 ? `${count}h` : '',
        key === 'RARAS' ? 'rgba(154, 52, 18, 0.94)' : 'rgba(133, 77, 14, 0.92)',
        isTargetYellow ? '#fef08a' : '#eab308',
        '#ffffff'
      );
      visual.badgeTex.needsUpdate = true;
    }

    // 5. 48 Cubículos de Estantes Blancos (E1-F1..E8-F6)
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
      const sealedCount = cub.sealedSheetIds.length;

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
        const widthFill = Math.min(1, 0.25 + (count / 12) * 0.75);
        visual.paperMesh.scale.set(widthFill, 1, 1);
      }

      visual.dividerMesh.visible = sealedCount > 0 && cub.zone === 'GREEN';
      if (cub.cardstockColor) {
        visual.dividerMat.color.set(cub.cardstockColor);
      }

      visual.postItMesh.visible = cub.hasDuplicatePostIt;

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
          drawLabelOnCanvas(
            visual.tagCanvas,
            code,
            `${sealedCount}h · T${cub.assignedTurno ?? ''}${cub.hasDuplicatePostIt ? ' · DUP' : ''}`,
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

    // 6. 3 Mesas de Trabajo Independientes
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
        visual.postItMesh.visible = desk.microStep === 'MICRO_3_SELLAR' && hasFlaggedDupOnDesk;
        visual.cardstockMesh.visible =
          desk.microStep === 'MICRO_3_SELLAR' && desk.pendingCardstockAdded;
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

      let sub = `${desk.years[0]}–${desk.years[desk.years.length - 1]}`;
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

    // 6b. Sincronizar papel real sostenido entre las manos de cada integrante
    for (const r of ['A', 'B', 'C'] as RoleId[]) {
      const av = this.room.avatars[r];
      let mode: 'none' | 'sheet' | 'stack' = 'none';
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
          mode = activeReducePrompt.microStep === 'MICRO_1_TURNO' ? 'sheet' : 'stack';
        } else if (state.phase === 'PASO_FINAL_RARAS' && r === 'C') {
          mode = 'stack';
        }
      }
      av.holdingMode = mode;
      av.heldSingleSheet.visible = mode === 'sheet';
      av.heldStackMesh.visible = mode === 'stack';
    }

    // 7. Marcador permanente 3D en el objetivo exacto del turno
    this.updateObjectiveBeacon(engine);

    // 8. Posicionar los 3 Avatares según fase y turno
    this.updateAvatarTargets(engine);

    // 9. Actualizar encuadre POV suave (3ª, 1ª o 4ª persona)
    if (allowAutoFocus && this.autoFocusEnabled) {
      this.applyPovFocus(engine, forceFocus);
    }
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
      // Flecha horizontal apuntando directo hacia el cubículo en la pared del fondo (-Z)
      beacon.arrowGroup.rotation.set(-Math.PI / 2, 0, 0);
      beacon.arrowGroup.position.set(0, 0, 0.24);
    } else {
      beacon.group.position.x += 0.14;
      beacon.ringMesh.rotation.set(0, Math.PI / 2, 0);
      beacon.ringMesh.position.set(0.02, 0, 0);
      beacon.ringMesh.scale.setScalar(0.72);
      beacon.beamMesh.visible = false;
      // Flecha horizontal apuntando directo hacia el cubículo en pared izquierda (-X)
      beacon.arrowGroup.rotation.set(0, 0, -Math.PI / 2);
      beacon.arrowGroup.position.set(0.24, 0, 0);
    }
  }

  private setAvatarTarget(role: RoleId, x: number, y: number, z: number): void {
    const av = this.room.avatars[role];
    const dx = av.targetPos.x - x;
    const dz = av.targetPos.z - z;
    if (dx * dx + dz * dz < 0.0004) return;
    av.targetPos.set(x, y, z);
    const route = computeAvatarWaypoints(
      { x: av.group.position.x, z: av.group.position.z },
      { x, z },
      role
    );
    av.waypoints = route.map((pt) => new THREE.Vector3(pt.x, 0, pt.z));
  }

  private updateAvatarTargets(engine: ArchiveGameEngine): void {
    const state = engine.getState();

    if (state.phase === 'PASO_0_SEMAFORO') {
      this.setAvatarTarget('A', -3.2, 0, -1.55);
      this.setAvatarTarget('B', -0.45, 0, 1.48);
      this.setAvatarTarget('C', 2.25, 0, -1.55);
      return;
    }

    if (state.phase === 'PASO_1A_MAP') {
      const lateralOffset: Record<RoleId, number> = { A: -0.34, B: 0, C: 0.34 };
      for (const r of ['A', 'B', 'C'] as RoleId[]) {
        const recId = engine.getRecommendedRedSourceId(r);
        if (r === state.activeRole && state.mapHand.kind !== 'NONE') {
          this.setAvatarTarget(
            r,
            r === 'A' ? -2.98 : r === 'B' ? -0.45 : 2.25,
            0,
            r === 'A' ? 1.32 : 1.48
          );
        } else if (recId) {
          const anchor = this.room.getAnchorPosition(recId);
          this.setAvatarTarget(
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
        const deskId = DESK_BY_ROLE[r];
        const sp = this.room.desks[deskId].standPoint;
        this.setAvatarTarget(r, sp.x, sp.y, sp.z);
      }
      return;
    }

    if (state.phase === 'PASO_FINAL_RARAS') {
      this.setAvatarTarget('A', 1.55, 0, 1.65);
      this.setAvatarTarget('B', 2.45, 0, 1.65);
      this.setAvatarTarget('C', -3.55, 0, -1.55);
      return;
    }

    this.setAvatarTarget('A', 2.4, 0, 1.65);
    this.setAvatarTarget('B', 3.05, 0, 1.65);
    this.setAvatarTarget('C', 3.7, 0, 1.65);
  }

  private clampCameraInsideRoom(pos: THREE.Vector3): THREE.Vector3 {
    pos.x = THREE.MathUtils.clamp(pos.x, -4.45, 4.45);
    pos.z = THREE.MathUtils.clamp(pos.z, -3.25, 4.85);
    pos.y = THREE.MathUtils.clamp(pos.y, 1.15, 4.8);
    // Evitar que la cámara quede detrás de los estantes de pared fondo o izquierda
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
      if (this.povMode === '4th') {
        this.setCameraPreset('shelves');
      } else {
        this.setCameraPreset('overview');
      }
      return;
    }

    // 4ª PERSONA: Vista general panorámica del cuarto
    if (this.povMode === '4th') {
      this.setCameraPreset('overview');
      return;
    }

    const activeAv = this.room.avatars[state.activeRole];
    const avPos = activeAv.targetPos.clone();
    const targetWorld = objective.target3DId
      ? this.room.getAnchorPosition(objective.target3DId)
      : new THREE.Vector3(0, 0.8, 0);

    // En REDUCE trabajando en mesa (no sellando cubículo)
    const activePrompt = engine.getCurrentReducePrompt();
    const isWorkingAtDesk =
      state.phase === 'PASO_1B_REDUCE' &&
      !(activePrompt?.microStep === 'MICRO_3_SELLAR' && activePrompt.duplicatePair.length === 0 && activePrompt.cardstockAdded);

    if (this.povMode === '1st') {
      // 1ª PERSONA: Ojos del personaje activo mirando directo hacia la tarea / marcador
      const eye = new THREE.Vector3(avPos.x, 1.62, avPos.z);
      let lookTarget = targetWorld.clone();

      if (isWorkingAtDesk) {
        const deskId = DESK_BY_ROLE[state.activeRole];
        const desk = this.room.desks[deskId];
        lookTarget = desk.worldCenter.clone();
        lookTarget.y -= 0.05;
        // Posicionar vista ergonómica justo frente a la mesa para abarcar los 4 tapetes y la bandeja
        if (deskId === 'MESA_C') {
          eye.set(desk.worldCenter.x - 1.15, 1.58, desk.worldCenter.z + 0.15);
        } else {
          eye.set(desk.worldCenter.x, 1.62, desk.worldCenter.z + 1.15);
        }
      } else if (state.phase === 'PASO_0_SEMAFORO' && !state.semaforoTagged.ROJO) {
        eye.set(-3.15, 1.62, -1.25);
        lookTarget.set(-2.35, 0.42, -2.55);
      } else if (state.phase === 'PASO_0_SEMAFORO' && !state.semaforoTagged.AMARILLO) {
        eye.set(-0.45, 1.65, 1.72);
        lookTarget.set(-0.45, 0.36, -0.15);
      } else if (state.phase === 'PASO_0_SEMAFORO') {
        eye.set(1.6, 1.62, -1.0);
        lookTarget.set(-1.82, 1.6, -3.8);
      } else if (state.phase === 'PASO_1A_MAP' && state.mapHand.kind !== 'NONE') {
        eye.set(avPos.x, 1.68, avPos.z + 0.35);
        lookTarget.lerp(new THREE.Vector3(-0.45, 0.36, -0.05), 0.35);
      } else if (state.phase === 'PASO_1B_REDUCE' || state.phase === 'PASO_FINAL_RARAS') {
        // Mirando hacia el cubículo Verde o ! RARAS desde el pasillo despejado
        const cub = objective.target3DId ? state.cubicles[objective.target3DId] : null;
        if (cub?.wall === 'LEFT') {
          eye.set(-2.65, 1.62, targetWorld.z + 0.45);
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

    // 3ª PERSONA (Predeterminada — cómoda sobre el hombro del personaje activo mirando a su objetivo)
    if (isWorkingAtDesk) {
      const deskId = DESK_BY_ROLE[state.activeRole];
      const desk = this.room.desks[deskId];
      const offset =
        deskId === 'MESA_C'
          ? new THREE.Vector3(-2.45, 2.05, 0.55)
          : new THREE.Vector3(0.32, 2.15, 2.42);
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
        // Sobre el hombro derecho de Orlando mirando hacia Caja #1 y estantes sin tapar la caja
        this.cameraGoalPos = new THREE.Vector3(-1.75, 2.55, 1.35);
        this.cameraGoalTarget = new THREE.Vector3(-2.6, 0.55, -2.55);
      } else if (!state.semaforoTagged.AMARILLO) {
        // Sobre el hombro de Felix mirando hacia las 8 cajas Amarillas
        this.cameraGoalPos = new THREE.Vector3(0.15, 3.25, 3.85);
        this.cameraGoalTarget = new THREE.Vector3(-0.45, 0.35, -0.2);
      } else {
        // Sobre el hombro de José mirando hacia los cubículos vacíos Verdes
        this.cameraGoalPos = new THREE.Vector3(2.45, 2.75, 1.55);
        this.cameraGoalTarget = new THREE.Vector3(-1.82, 1.45, -3.75);
      }
      return;
    }

    // PASO 1A MAP en 3ª persona
    if (state.mapHand.kind !== 'NONE') {
      // Sosteniendo hoja / Timsort -> encuadre cómodo sobre las 8 cajas Amarillas desde el trabajador activo
      const lateral = state.activeRole === 'A' ? -1.4 : state.activeRole === 'C' ? 1.55 : 0.15;
      this.cameraGoalPos = this.clampCameraInsideRoom(new THREE.Vector3(lateral, 3.45, 3.65));
      this.cameraGoalTarget = targetWorld.clone().lerp(new THREE.Vector3(-0.45, 0.35, -0.1), 0.45);
      return;
    }

    // Elegir fuente Roja en MAP: sobre el hombro del trabajador activo mirando hacia su fuente Roja / estante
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

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.getElapsedTime();

    // 1. Suavizado de FOV y cámara hacia presets / POV activo
    if (Math.abs(this.camera.fov - this.targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, this.targetFov, 1 - Math.exp(-dt * 6));
      this.camera.updateProjectionMatrix();
    }

    if (this.cameraGoalPos && this.cameraGoalTarget) {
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

    // 2. Movimiento suave de avatares siguiendo waypoints + giro hacia objetivo
    for (const r of ['A', 'B', 'C'] as RoleId[]) {
      const av = this.room.avatars[r];
      let moveDx = 0;
      let moveDz = 0;

      if (av.waypoints.length > 0) {
        const wp = av.waypoints[0];
        const dx = wp.x - av.group.position.x;
        const dz = wp.z - av.group.position.z;
        const dist = Math.hypot(dx, dz);
        const step = 5.4 * dt;
        moveDx = dx;
        moveDz = dz;
        if (dist <= step + 0.05) {
          av.group.position.x = wp.x;
          av.group.position.z = wp.z;
          av.waypoints.shift();
        } else {
          av.group.position.x += (dx / dist) * step;
          av.group.position.z += (dz / dist) * step;
        }
      } else {
        const prevX = av.group.position.x;
        const prevZ = av.group.position.z;
        const alpha = 1 - Math.exp(-dt * 5.5);
        av.group.position.x = THREE.MathUtils.lerp(prevX, av.targetPos.x, alpha);
        av.group.position.z = THREE.MathUtils.lerp(prevZ, av.targetPos.z, alpha);
        moveDx = av.group.position.x - prevX;
        moveDz = av.group.position.z - prevZ;
      }

      // Orientación natural del avatar (hacia donde camina o hacia su objetivo activo)
      const moveDist = Math.hypot(moveDx, moveDz);
      let desiredYaw = av.bodyGroup.rotation.y;
      if (moveDist > 0.004) {
        desiredYaw = Math.atan2(moveDx, moveDz);
      } else if (r === this.activeRole) {
        const lookDx = this.activeTargetWorld.x - av.group.position.x;
        const lookDz = this.activeTargetWorld.z - av.group.position.z;
        if (Math.hypot(lookDx, lookDz) > 0.1) {
          desiredYaw = Math.atan2(lookDx, lookDz);
        }
      }
      av.bodyGroup.rotation.y = lerpAngle(av.bodyGroup.rotation.y, desiredYaw, 1 - Math.exp(-dt * 8));

      // Animación anatómica realista (paso al caminar, brazos sosteniendo papel, respiración y mirada)
      const speed = moveDist / Math.max(dt, 0.001);
      const isWalking = speed > 0.14;
      const limbLerp = 1 - Math.exp(-dt * 10);
      const rolePhase = r === 'A' ? 0 : r === 'B' ? 2.1 : 4.2;

      if (isWalking) {
        av.walkPhase += dt * Math.min(speed * 3.1, 11.2);
      }

      const stride = isWalking ? Math.sin(av.walkPhase) : 0;
      av.leftLegPivot.rotation.x = THREE.MathUtils.lerp(av.leftLegPivot.rotation.x, stride * 0.42, limbLerp);
      av.rightLegPivot.rotation.x = THREE.MathUtils.lerp(av.rightLegPivot.rotation.x, -stride * 0.42, limbLerp);

      if (av.holdingMode !== 'none') {
        // Postura ergonómica sosteniendo la hoja o bloque con ambas manos y 5 dedos
        const holdSway = Math.sin(elapsed * 2.2 + rolePhase) * 0.025;
        av.leftArmPivot.rotation.x = THREE.MathUtils.lerp(av.leftArmPivot.rotation.x, -0.46 + holdSway, limbLerp);
        av.rightArmPivot.rotation.x = THREE.MathUtils.lerp(av.rightArmPivot.rotation.x, -0.46 + holdSway, limbLerp);
        av.leftArmPivot.rotation.z = THREE.MathUtils.lerp(av.leftArmPivot.rotation.z, 0.18, limbLerp);
        av.rightArmPivot.rotation.z = THREE.MathUtils.lerp(av.rightArmPivot.rotation.z, -0.18, limbLerp);
        av.leftForearmPivot.rotation.x = THREE.MathUtils.lerp(av.leftForearmPivot.rotation.x, -0.82, limbLerp);
        av.rightForearmPivot.rotation.x = THREE.MathUtils.lerp(av.rightForearmPivot.rotation.x, -0.82, limbLerp);
        av.leftForearmPivot.rotation.y = THREE.MathUtils.lerp(av.leftForearmPivot.rotation.y, 0.24, limbLerp);
        av.rightForearmPivot.rotation.y = THREE.MathUtils.lerp(av.rightForearmPivot.rotation.y, -0.24, limbLerp);
      } else {
        const armSwing = isWalking ? stride * 0.34 : 0;
        const breathe = Math.sin(elapsed * 2.0 + rolePhase) * 0.015;
        av.leftArmPivot.rotation.x = THREE.MathUtils.lerp(av.leftArmPivot.rotation.x, -armSwing, limbLerp);
        av.rightArmPivot.rotation.x = THREE.MathUtils.lerp(av.rightArmPivot.rotation.x, armSwing, limbLerp);
        av.leftArmPivot.rotation.z = THREE.MathUtils.lerp(av.leftArmPivot.rotation.z, -0.055 - breathe, limbLerp);
        av.rightArmPivot.rotation.z = THREE.MathUtils.lerp(av.rightArmPivot.rotation.z, 0.055 + breathe, limbLerp);
        av.leftForearmPivot.rotation.x = THREE.MathUtils.lerp(av.leftForearmPivot.rotation.x, isWalking ? -0.24 : -0.14, limbLerp);
        av.rightForearmPivot.rotation.x = THREE.MathUtils.lerp(av.rightForearmPivot.rotation.x, isWalking ? -0.24 : -0.14, limbLerp);
        av.leftForearmPivot.rotation.y = THREE.MathUtils.lerp(av.leftForearmPivot.rotation.y, 0, limbLerp);
        av.rightForearmPivot.rotation.y = THREE.MathUtils.lerp(av.rightForearmPivot.rotation.y, 0, limbLerp);
      }

      // Micro-movimiento natural de cabeza (mira brevemente el papel o el entorno)
      const headPitch = av.holdingMode !== 'none' ? 0.14 : Math.sin(elapsed * 1.4 + rolePhase) * 0.03;
      const headYaw = isWalking ? 0 : Math.sin(elapsed * 0.9 + rolePhase) * 0.07;
      av.headGroup.rotation.x = THREE.MathUtils.lerp(av.headGroup.rotation.x, headPitch, limbLerp);
      av.headGroup.rotation.y = THREE.MathUtils.lerp(av.headGroup.rotation.y, headYaw, limbLerp);

      const isAct = r === this.activeRole;
      const pulse = isAct ? 1 + Math.sin(elapsed * 4.2) * 0.1 : 0.84;
      av.haloMesh.scale.set(pulse, pulse, 1);
      av.haloMat.opacity = isAct ? 0.84 : 0.18;
      // Cadencia sutil al caminar; de pie se mantiene firme sobre el piso (sin rebote caricaturesco)
      const walkBob = isWalking ? Math.abs(Math.sin(av.walkPhase)) * 0.024 : 0;
      av.bodyGroup.position.y = THREE.MathUtils.lerp(av.bodyGroup.position.y, walkBob, limbLerp);
    }

    // 3. Animación del marcador permanente 3D de objetivo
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

    // 4. Pulso de objetivos resaltados
    const glow = 0.45 + 0.45 * Math.sin(elapsed * 5.5);
    for (const item of this.pulsingObjects) {
      if (item.mat instanceof THREE.MeshStandardMaterial) {
        item.mat.emissive.setHex(item.baseHex);
        item.mat.emissiveIntensity = glow * 0.82;
      } else {
        item.mat.opacity = 0.35 + glow * 0.5;
      }
    }

    // 5. Animaciones de paquetes/hojas volando en arco parabólico
    for (let i = this.flyingPackets.length - 1; i >= 0; i--) {
      const p = this.flyingPackets[i];
      p.progress += dt / p.duration;
      if (p.progress >= 1) {
        this.removePacketAt(i);
        continue;
      }
      const t = p.progress;
      p.mesh.position.lerpVectors(p.start, p.end, t);
      p.mesh.position.y += Math.sin(t * Math.PI) * p.arcHeight;
      p.mesh.rotation.y += dt * 5.5;
      p.mesh.rotation.x = Math.sin(t * Math.PI) * 0.35;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    // 6. Informar posición en pantalla del marcador (para flecha de borde si el jugador mira hacia otro lado)
    if (this.onBeaconUpdate) {
      this.onBeaconUpdate(this.getBeaconScreenInfo());
    }
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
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
