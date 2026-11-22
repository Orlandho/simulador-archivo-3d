import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DESK_BY_ROLE, RARAS_REVIEW_CUBICLE, ROLES, TURNO_ORDER, TURNOS, YELLOW_BOX_KEYS } from '../game/constants';
import type { ArchiveGameEngine } from '../game/engine';
import type { DeskId, GameAnimationEvent, PhaseId, RoleId } from '../game/types';
import { computeAvatarWaypoints } from './avatarPath';
import { buildFilingRoom, type InteractiveUserData, type RoomHandles } from './RoomBuilder';
import { drawLabelOnCanvas, drawWhiteboardCanvas } from './Textures';

export type CameraPreset = 'overview' | 'shelves' | 'central' | 'desks';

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
  private lastAutoFocusKey: string | null = null;
  private lastPhase: PhaseId | null = null;
  public autoFocusEnabled = true;

  private pulsingObjects: Array<{ mat: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial; baseHex: number }> = [];
  private activeRole: RoleId = 'A';
  private clock = new THREE.Clock();
  private rafId = 0;

  private onInteract: (data: InteractiveUserData) => void;
  private onHoverText: (text: string | null) => void;

  constructor(
    container: HTMLElement,
    onInteract: (data: InteractiveUserData) => void,
    onHoverText: (text: string | null) => void
  ) {
    this.container = container;
    this.onInteract = onInteract;
    this.onHoverText = onHoverText;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1b2230);
    this.scene.fog = new THREE.Fog(0x1b2230, 14, 26);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(46, w / h, 0.1, 45);
    this.camera.position.set(...CAMERA_PRESETS.overview.pos);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(...CAMERA_PRESETS.overview.target);
    this.controls.minDistance = 2.2;
    this.controls.maxDistance = 12.5;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.minPolarAngle = 0.2;

    // Si el jugador mueve manualmente la cámara, cancelamos el deslizamiento automático en curso
    this.controls.addEventListener('start', () => {
      this.cameraGoalPos = null;
      this.cameraGoalTarget = null;
    });

    this.room = buildFilingRoom(this.scene);

    this.bindEvents();
    this.animate();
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
      if (Math.hypot(dx, dy) > 7) return; // Fue arrastre de OrbitControls, no clic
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
    const hits = this.raycaster.intersectObjects(this.room.interactiveMeshes, false);
    if (hits.length === 0) return null;
    return hits[0].object.userData as InteractiveUserData;
  }

  private describeInteractive(data: InteractiveUserData): string {
    switch (data.interactiveType) {
      case 'RED_SOURCE':
        return `Caja del piso (${data.id.replace('CAJA_PISO_', '#')}) — Clic para interactuar`;
      case 'YELLOW_BOX':
        return `Caja Amarilla Central: ${data.id === 'RARAS' ? '! RARAS' : data.id}`;
      case 'CUBICLE':
        return `Cubículo de estante blanco: ${data.id}`;
      case 'DESK_TURNO_PAD':
        return `Pila ${TURNOS[data.turno!].shortLabel} en ${data.deskId} — Clic para separar por Turno`;
      case 'DESK_MONTH_RACK':
        return `Bandeja de Meses en ${data.deskId} — Clic: Meses, Post-it DUP o Cartulina`;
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

  /** Proyecta el centro 3D de un objeto interactivo a coordenadas de pantalla (solo lectura, útil para pruebas 3D) */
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
    const inView = ndc.z >= -1 && ndc.z <= 1 && ndc.x >= -0.98 && ndc.x <= 0.98 && ndc.y >= -0.98 && ndc.y <= 0.98;
    return { x, y, inView };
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

  public snapCameraToGoal(): void {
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

  public focusOnWorldPoint(target: THREE.Vector3, offset: THREE.Vector3): void {
    this.cameraGoalTarget = target.clone();
    this.cameraGoalPos = target.clone().add(offset);
  }

  public triggerEvents(events: GameAnimationEvent[]): void {
    // Al pegar un Post-it Rojo despejar de inmediato cualquier paquete en vuelo sobre las mesas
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
        // Evitar acumular paquetes en ráfaga sobre el mismo escritorio activo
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

  /** Sincroniza todos los elementos 3D (estantes, cajas, mesas, avatares, carteles) con el estado del motor */
  public syncFromEngine(engine: ArchiveGameEngine, allowAutoFocus = false, forceFocus = false): void {
    const state = engine.getState();
    const progress = engine.getProgress();
    const sign = engine.getSignboard();
    if (this.lastPhase !== null && this.lastPhase !== state.phase) {
      this.clearAnimations();
    }
    this.lastPhase = state.phase;
    this.activeRole = state.activeRole;
    this.pulsingObjects = [];
    this.onHoverText(null);

    // 1. Carteles 3D de zonas del Semáforo
    this.room.zoneBanners.red.visible = state.semaforoTagged.ROJO && progress.red > 0;
    this.room.zoneBanners.yellow.visible =
      state.semaforoTagged.AMARILLO &&
      (state.phase === 'PASO_0_SEMAFORO' || state.phase === 'PASO_1A_MAP');
    this.room.zoneBanners.green.visible = state.semaforoTagged.VERDE;

    // 2. Pizarra 3D en vivo sobre la pared
    const roleInfo = ROLES[state.activeRole];
    drawWhiteboardCanvas(
      this.room.whiteboard.canvas,
      sign.phaseCode,
      `Turno: ${roleInfo.name} (Rol ${state.activeRole})`,
      sign.cycleBadgeText,
      `Rojo: ${progress.red} | Amarillo: ${progress.yellowCentral + progress.yellowDesks} | Verde: ${progress.greenSealed} | !Raras: ${progress.rarasPending + progress.rarasSealed}`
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

      const shouldPulse =
        (state.phase === 'PASO_0_SEMAFORO' && !state.semaforoTagged.ROJO) ||
        (state.phase === 'PASO_1A_MAP' &&
          state.mapHand.kind === 'NONE' &&
          (sourceId === recSourceId || count > 0));

      if (shouldPulse && (sourceId === recSourceId || state.phase === 'PASO_0_SEMAFORO')) {
        this.pulsingObjects.push({ mat: visual.tapeMat, baseHex: 0xef4444 });
      }

      const shortName = sourceId.replace('CAJA_PISO_', 'Caja #');
      drawLabelOnCanvas(
        visual.badgeCanvas,
        count === 0 ? `${shortName} · VACÍA` : `${isTaggedRed ? '🔴 ' : ''}${shortName}`,
        count === 0 ? 'Sin hojas pendientes' : `${count} hojas sin auditar`,
        count === 0 ? 'rgba(51,65,85,0.82)' : isTaggedRed ? 'rgba(185,28,28,0.92)' : 'rgba(30,41,59,0.88)',
        sourceId === recSourceId ? '#fde047' : count === 0 ? '#94a3b8' : '#fca5a5',
        '#ffffff'
      );
      visual.badgeTex.needsUpdate = true;
    }

    // 4. 8 Cajas Amarillas Centrales
    const highlightYellow =
      (state.phase === 'PASO_0_SEMAFORO' &&
        state.semaforoTagged.ROJO &&
        !state.semaforoTagged.AMARILLO) ||
      (state.phase === 'PASO_1A_MAP' && state.mapHand.kind !== 'NONE');

    for (const key of YELLOW_BOX_KEYS) {
      const visual = this.room.yellowBoxes[key];
      const count = state.yellowBoxes[key].length;
      visual.paperMesh.visible = count > 0;
      if (count > 0) {
        const fill = Math.min(1.4, 0.25 + count / 14);
        visual.paperMesh.scale.set(1, fill, 1);
        visual.paperMesh.position.y = 0.36 + fill * 0.11;
      }

      visual.highlightMat.opacity = highlightYellow ? 0.72 : 0.16;
      if (highlightYellow) {
        this.pulsingObjects.push({
          mat: visual.highlightMat,
          baseHex: key === 'RARAS' ? 0xf97316 : 0xfacc15
        });
      }

      const title = key === 'RARAS' ? '! RARAS' : key;
      drawLabelOnCanvas(
        visual.badgeCanvas,
        title,
        `${count} hoja${count === 1 ? '' : 's'}`,
        key === 'RARAS' ? 'rgba(154, 52, 18, 0.94)' : 'rgba(133, 77, 14, 0.94)',
        highlightYellow ? '#fef08a' : '#eab308',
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

      // Color de marco según semáforo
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

      // Papel visible dentro del cubículo (ya sea Rojo inicial o Verde sellado o ! RARAS)
      const count = redCount > 0 ? redCount : sealedCount;
      visual.paperMesh.visible = count > 0;
      if (count > 0) {
        const widthFill = Math.min(1, 0.25 + (count / 12) * 0.75);
        visual.paperMesh.scale.set(widthFill, 1, 1);
      }

      // Separador de cartulina de color visible solo en cubículos Verdes sellados
      visual.dividerMesh.visible = sealedCount > 0 && cub.zone === 'GREEN';
      if (cub.cardstockColor) {
        visual.dividerMat.color.set(cub.cardstockColor);
      }

      // Post-it rojo visible en cubículos sellados con duplicado marcado
      visual.postItMesh.visible = cub.hasDuplicatePostIt;

      // Resaltado interactivo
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

      // Mostrar etiqueta flotante en cubículos relevantes (no saturar los 48 vacíos)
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
            isTim ? `⚡ ${code} TIMSORT` : `🔴 ${code}`,
            `${redCount} hojas${isTim ? ` (${redSrc?.timsortMajorityYear})` : ''}`,
            isTim ? 'rgba(8, 145, 178, 0.94)' : 'rgba(185, 28, 28, 0.92)',
            isTim ? '#67e8f9' : '#fca5a5',
            '#ffffff'
          );
        } else if (isTargetGreen) {
          drawLabelOnCanvas(
            visual.tagCanvas,
            `⬇ ${code}`,
            code === RARAS_REVIEW_CUBICLE ? 'Clic: Guardar ! RARAS' : 'Clic: Sellar aquí',
            'rgba(21, 128, 61, 0.96)',
            '#fef08a',
            '#ffffff'
          );
        } else if (sealedCount > 0 && cub.zone === 'GREEN') {
          drawLabelOnCanvas(
            visual.tagCanvas,
            `🟢 ${code}`,
            `${sealedCount}h · T${cub.assignedTurno ?? ''}${cub.hasDuplicatePostIt ? ' 📌DUP' : ''}`,
            'rgba(20, 83, 45, 0.92)',
            cub.cardstockColor ?? '#4ade80',
            '#ffffff'
          );
        } else if (code === RARAS_REVIEW_CUBICLE) {
          drawLabelOnCanvas(
            visual.tagCanvas,
            `${code} · ! RARAS`,
            sealedCount > 0 ? `${sealedCount} separadas` : 'Bandeja Revisión',
            'rgba(146, 64, 14, 0.92)',
            '#fbbf24',
            '#ffffff'
          );
        }
        visual.tagTex.needsUpdate = true;
      }
    }

    // 6. 3 Mesas de Trabajo Independientes (MESA_A, MESA_B, MESA_C)
    for (const deskId of ['MESA_A', 'MESA_B', 'MESA_C'] as DeskId[]) {
      const desk = state.desks[deskId];
      const visual = this.room.desks[deskId];
      const owner = ROLES[desk.ownerRole];
      const activeYear = engine.getActiveYearOnDesk(deskId);
      const isDeskActiveTurn =
        state.phase === 'PASO_1B_REDUCE' && state.activeRole === desk.ownerRole;

      // Reset emisivos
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

        // Mostrar Post-it rojo sobre la pila DESPUÉS de que el jugador lo pegó (no antes!)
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
        if (desk.microStep === 'DONE') {
          sub = '✅ AÑOS COMPLETADOS';
        } else {
          const stepNum =
            desk.microStep === 'MICRO_1_TURNO'
              ? '1/3 Turno'
              : desk.microStep === 'MICRO_2_MES'
                ? '2/3 Mes'
                : '3/3 Sellar';
          sub = `Año ${activeYear} · Micro ${stepNum}`;
        }
      } else if (state.phase === 'PASO_FINAL_RARAS' || state.phase === 'COMPLETADO') {
        sub = '✅ Trabajo de mesa terminado';
      }

      drawLabelOnCanvas(
        visual.badgeCanvas,
        `${owner.deskId.replace('_', ' ')} · ${owner.shortName}`,
        sub,
        isDeskActiveTurn ? owner.colorHex : 'rgba(15, 23, 42, 0.88)',
        isDeskActiveTurn ? '#fef08a' : owner.colorHex,
        '#ffffff'
      );
      visual.badgeTex.needsUpdate = true;
    }

    // 7. Posicionar los 3 Avatares según fase y turno
    this.updateAvatarTargets(engine);

    // 8. Auto-foco suave de cámara opcional (solo cuando cambia el contexto del paso, para no pelear con OrbitControls)
    if (allowAutoFocus && this.autoFocusEnabled) {
      this.applyAutoFocus(engine, targetSealCubicle, forceFocus);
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
      // Pasillos despejados sin atravesar ni pisar ninguna caja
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
          // Colocar al trabajador en su carril sur frente a las cajas amarillas sin estorbar al compañero
          this.setAvatarTarget(
            r,
            r === 'A' ? -2.98 : r === 'B' ? -0.45 : 2.25,
            0,
            r === 'A' ? 1.32 : 1.48
          );
        } else if (recId) {
          const anchor = this.room.getAnchorPosition(recId);
          // Mantener en pasillo limpio z = -1.55 (entre cajas del piso y cajas amarillas) con separación lateral por rol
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

    // COMPLETADO: despejar la vista panorámica frente a todos los estantes Verdes (E1..E8)
    this.setAvatarTarget('A', 1.45, 0, 1.65);
    this.setAvatarTarget('B', 2.25, 0, 1.65);
    this.setAvatarTarget('C', 3.05, 0, 1.65);
  }

  private applyAutoFocus(
    engine: ArchiveGameEngine,
    targetSealCubicle: string | null,
    forceFocus = false
  ): void {
    const state = engine.getState();
    let focusKey = state.phase as string;

    if (state.phase === 'PASO_1A_MAP') {
      focusKey = state.mapHand.kind !== 'NONE' ? 'MAP_DEPOSIT' : 'MAP_PICK';
    } else if (state.phase === 'PASO_1B_REDUCE') {
      focusKey = targetSealCubicle ? `SEAL_${targetSealCubicle}` : `REDUCE_${DESK_BY_ROLE[state.activeRole]}`;
    }

    if (!forceFocus && focusKey === this.lastAutoFocusKey) {
      return;
    }
    this.lastAutoFocusKey = focusKey;

    if (state.phase === 'PASO_0_SEMAFORO') {
      this.setCameraPreset('overview');
      return;
    }

    if (state.phase === 'PASO_1A_MAP') {
      if (state.mapHand.kind !== 'NONE') {
        this.setCameraPreset('central');
      } else {
        this.setCameraPreset('overview');
      }
      return;
    }

    if (state.phase === 'PASO_1B_REDUCE') {
      if (targetSealCubicle && this.room.cubicles[targetSealCubicle]) {
        const cubPos = this.room.cubicles[targetSealCubicle].worldCenter;
        const isLeft = state.cubicles[targetSealCubicle].wall === 'LEFT';
        const offset = isLeft ? new THREE.Vector3(3.6, 0.9, 1.45) : new THREE.Vector3(0.35, 0.75, 4.1);
        this.focusOnWorldPoint(cubPos, offset);
      } else {
        const desk = this.room.desks[DESK_BY_ROLE[state.activeRole]];
        const offset =
          desk.deskId === 'MESA_C'
            ? new THREE.Vector3(-2.55, 2.15, 0.55)
            : new THREE.Vector3(0.35, 2.2, 2.45);
        this.focusOnWorldPoint(desk.worldCenter, offset);
      }
      return;
    }

    if (state.phase === 'PASO_FINAL_RARAS') {
      const cubPos = this.room.cubicles[RARAS_REVIEW_CUBICLE].worldCenter;
      this.focusOnWorldPoint(cubPos, new THREE.Vector3(3.6, 0.9, 1.55));
      return;
    }

    this.setCameraPreset('overview');
  }

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.getElapsedTime();

    // 1. Suavizado de cámara hacia presets / auto-foco
    if (this.cameraGoalPos && this.cameraGoalTarget) {
      const alpha = 1 - Math.exp(-dt * 4.5);
      this.camera.position.lerp(this.cameraGoalPos, alpha);
      this.controls.target.lerp(this.cameraGoalTarget, alpha);
      if (
        this.camera.position.distanceTo(this.cameraGoalPos) < 0.04 &&
        this.controls.target.distanceTo(this.cameraGoalTarget) < 0.04
      ) {
        this.cameraGoalPos = null;
        this.cameraGoalTarget = null;
      }
    }

    // 2. Movimiento suave de avatares siguiendo waypoints de pasillo y pulso de anillo activo
    for (const r of ['A', 'B', 'C'] as RoleId[]) {
      const av = this.room.avatars[r];
      if (av.waypoints.length > 0) {
        const wp = av.waypoints[0];
        const dx = wp.x - av.group.position.x;
        const dz = wp.z - av.group.position.z;
        const dist = Math.hypot(dx, dz);
        const step = 5.4 * dt;
        if (dist <= step + 0.05) {
          av.group.position.x = wp.x;
          av.group.position.z = wp.z;
          av.waypoints.shift();
        } else {
          av.group.position.x += (dx / dist) * step;
          av.group.position.z += (dz / dist) * step;
        }
      } else {
        const alpha = 1 - Math.exp(-dt * 5.5);
        av.group.position.x = THREE.MathUtils.lerp(av.group.position.x, av.targetPos.x, alpha);
        av.group.position.z = THREE.MathUtils.lerp(av.group.position.z, av.targetPos.z, alpha);
      }
      const isAct = r === this.activeRole;
      const pulse = isAct ? 1 + Math.sin(elapsed * 5.5) * 0.14 : 0.82;
      av.haloMesh.scale.set(pulse, pulse, 1);
      av.haloMat.opacity = isAct ? 0.92 : 0.22;
      av.group.position.y = isAct ? Math.abs(Math.sin(elapsed * 4.2)) * 0.045 : 0;
    }

    // 3. Pulso de objetivos resaltados
    const glow = 0.45 + 0.45 * Math.sin(elapsed * 5.5);
    for (const item of this.pulsingObjects) {
      if (item.mat instanceof THREE.MeshStandardMaterial) {
        item.mat.emissive.setHex(item.baseHex);
        item.mat.emissiveIntensity = glow * 0.85;
      } else {
        item.mat.opacity = 0.35 + glow * 0.5;
      }
    }

    // 4. Animaciones de paquetes/hojas volando en arco parabólico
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
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
