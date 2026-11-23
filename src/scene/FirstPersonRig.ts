import * as THREE from 'three';
import type { RoleId } from '../game/types';
import {
  buildHandWithFingers,
  CHARACTER_APPEARANCE,
  type HeldVisualMode
} from './AvatarBuilder';
import { createPostItTexture } from './Textures';

export type FirstPersonGesture =
  | 'IDLE'
  | 'WALK'
  | 'GRAB'
  | 'PLACE_LOW'
  | 'PLACE_HIGH'
  | 'DESK_SORT'
  | 'APPLY_POST_IT'
  | 'INSERT_CARDSTOCK'
  | 'TAG_TAPE';

export interface FirstPersonState {
  visible: boolean;
  role: RoleId;
  holdingMode: HeldVisualMode;
  sheetTitle: string;
  sheetSubtitle: string;
  accentHex: string | null;
  gesture: FirstPersonGesture;
  /** Progreso normalizado [0..1] del gesto actual */
  gestureProgress: number;
  /** Fase de caminata para balanceo natural de brazos */
  walkPhase: number;
  isWalking: boolean;
}

/**
 * Rig articulado en 1ª Persona acoplado a la cámara:
 * muestra mangas del polo del integrante activo, antebrazos, palmas y 5 dedos por mano,
 * sosteniendo y manipulando folios legibles, bloques Timsort, post-its rojos y cartulinas.
 * Nunca bloquea clics del raycaster (no entra en interactiveMeshes).
 */
export class FirstPersonRig {
  public readonly root = new THREE.Group();
  private readonly leftRig = new THREE.Group();
  private readonly rightRig = new THREE.Group();
  private readonly heldAnchor = new THREE.Group();

  private readonly skinMat: THREE.MeshStandardMaterial;
  private readonly shirtMat: THREE.MeshStandardMaterial;

  private readonly sheetCanvas: HTMLCanvasElement;
  private readonly sheetTex: THREE.CanvasTexture;
  private readonly sheetMesh: THREE.Mesh;
  private readonly stackMesh: THREE.Mesh;
  private readonly stackCardstock: THREE.Mesh;
  private readonly stackCardstockMat: THREE.MeshStandardMaterial;
  private readonly cardstockMesh: THREE.Mesh;
  private readonly cardstockMat: THREE.MeshStandardMaterial;
  private readonly postItMesh: THREE.Mesh;
  private readonly tapeMesh: THREE.Mesh;
  private readonly tapeMat: THREE.MeshStandardMaterial;

  private currentRole: RoleId = 'A';
  private lastSheetKey = '';

  constructor(camera: THREE.Camera) {
    this.root.name = 'FirstPersonRig';
    this.root.visible = false;
    camera.add(this.root);

    const initApp = CHARACTER_APPEARANCE.A;
    this.skinMat = new THREE.MeshStandardMaterial({ color: initApp.skinHex, roughness: 0.62 });
    this.shirtMat = new THREE.MeshStandardMaterial({ color: initApp.shirtHex, roughness: 0.64 });

    // Construir brazo izquierdo y derecho en perspectiva de primera persona (apuntando hacia -Z frente a cámara)
    const buildFirstPersonArm = (side: -1 | 1): THREE.Group => {
      const armRoot = new THREE.Group();
      armRoot.position.set(side * 0.24, -0.26, -0.32);

      // Antebrazo orientado hacia adelante (-Z) con leve ángulo convergente hacia el centro
      const forearmGroup = new THREE.Group();
      forearmGroup.rotation.x = Math.PI * 0.44;
      forearmGroup.rotation.z = side * -0.18;
      armRoot.add(forearmGroup);

      // Borde de manga del polo visible en la esquina inferior
      const sleeve = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.052, 0.14, 6, 10),
        this.shirtMat
      );
      sleeve.position.set(0, 0.16, 0);
      forearmGroup.add(sleeve);

      // Antebrazo de piel
      const forearm = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.036, 0.23, 6, 10),
        this.skinMat
      );
      forearm.position.set(0, -0.02, 0);
      forearmGroup.add(forearm);

      // Mano articulada con palma y 5 dedos (misma geometría que los avatares 3D)
      const hand = buildHandWithFingers(side, this.skinMat);
      hand.position.set(0, -0.15, 0);
      // Supinación anatómica: palmas enfrentadas hacia el centro/arriba y pulgares sobre el borde del papel
      hand.rotation.y = side * -Math.PI * 0.55;
      hand.rotation.x = -0.12;
      forearmGroup.add(hand);

      return armRoot;
    };

    this.leftRig = buildFirstPersonArm(-1);
    this.rightRig = buildFirstPersonArm(1);
    this.root.add(this.leftRig, this.rightRig);

    // Ancla central entre ambas manos para el folio / bloque / post-it / cartulina
    this.heldAnchor.position.set(0, -0.22, -0.52);
    this.root.add(this.heldAnchor);

    // 1. Folio individual legible con carátula ficticia (FOLIO #xxx + AÑO)
    this.sheetCanvas = document.createElement('canvas');
    this.sheetCanvas.width = 256;
    this.sheetCanvas.height = 320;
    this.sheetTex = new THREE.CanvasTexture(this.sheetCanvas);
    this.sheetTex.colorSpace = THREE.SRGBColorSpace;
    const sheetSideMat = new THREE.MeshStandardMaterial({ color: 0xf4f1e8, roughness: 0.8 });
    const sheetFaceMat = new THREE.MeshStandardMaterial({ map: this.sheetTex, roughness: 0.72 });
    this.sheetMesh = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.006, 0.31), [
      sheetSideMat,
      sheetSideMat,
      sheetFaceMat,
      sheetSideMat,
      sheetSideMat,
      sheetSideMat
    ]);
    this.sheetMesh.rotation.x = 0.56;
    this.sheetMesh.visible = false;
    this.heldAnchor.add(this.sheetMesh);

    // 2. Bloque de hojas (Timsort / Lote ordenado / ! RARAS) + cartulina opcional encima
    this.stackMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.26, 0.075, 0.31),
      new THREE.MeshStandardMaterial({ color: 0xf5f3ec, roughness: 0.78 })
    );
    this.stackMesh.rotation.x = 0.34;
    this.stackMesh.visible = false;
    this.heldAnchor.add(this.stackMesh);

    this.stackCardstockMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.48 });
    this.stackCardstock = new THREE.Mesh(
      new THREE.BoxGeometry(0.27, 0.01, 0.32),
      this.stackCardstockMat
    );
    this.stackCardstock.position.set(0, 0.043, 0);
    this.stackCardstock.visible = false;
    this.stackMesh.add(this.stackCardstock);

    // 3. Cartulina separadora de color del Turno
    this.cardstockMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.45 });
    this.cardstockMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.25, 0.008, 0.31),
      this.cardstockMat
    );
    this.cardstockMesh.rotation.x = 0.48;
    this.cardstockMesh.visible = false;
    this.heldAnchor.add(this.cardstockMesh);

    // 4. Post-it rojo "POSIBLE DUP." en la mano derecha
    const postItFaceMat = new THREE.MeshBasicMaterial({ map: createPostItTexture() });
    const postItSideMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.55 });
    this.postItMesh = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.008, 0.115), [
      postItSideMat,
      postItSideMat,
      postItFaceMat,
      postItSideMat,
      postItSideMat,
      postItSideMat
    ]);
    this.postItMesh.position.set(0.08, 0.02, 0.02);
    this.postItMesh.rotation.x = 0.62;
    this.postItMesh.visible = false;
    this.heldAnchor.add(this.postItMesh);

    // 5. Cinta de color del Semáforo en mano derecha (Paso 0)
    this.tapeMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45 });
    this.tapeMesh = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.014, 8, 18), this.tapeMat);
    this.tapeMesh.position.set(0.1, 0.0, 0.02);
    this.tapeMesh.rotation.x = 0.6;
    this.tapeMesh.visible = false;
    this.heldAnchor.add(this.tapeMesh);
  }

  private drawSheetLabel(title: string, subtitle: string, accentHex: string | null): void {
    const key = `${title}|${subtitle}|${accentHex ?? ''}`;
    if (key === this.lastSheetKey) return;
    this.lastSheetKey = key;

    const ctx = this.sheetCanvas.getContext('2d')!;
    const w = this.sheetCanvas.width;
    const h = this.sheetCanvas.height;

    ctx.fillStyle = '#fcfaf4';
    ctx.fillRect(0, 0, w, h);

    // Encabezado limpio estilo ficha de archivo (100 % ficticia)
    ctx.fillStyle = accentHex ?? '#292524';
    ctx.fillRect(0, 0, w, 26);

    ctx.strokeStyle = '#d6d1c4';
    ctx.lineWidth = 4;
    ctx.strokeRect(10, 36, w - 20, h - 48);

    ctx.fillStyle = '#78716c';
    ctx.font = '600 18px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(subtitle || 'FOLIO SIMULADO', w / 2, 74);

    ctx.fillStyle = '#1c1917';
    ctx.font = '700 62px "Segoe UI", sans-serif';
    ctx.fillText(title || '2024', w / 2, 162);

    // Líneas simuladas de documento genérico
    ctx.fillStyle = '#e7e2d7';
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(34, 200 + i * 24, w - 68 - (i === 3 ? 44 : 0), 10);
    }

    this.sheetTex.needsUpdate = true;
  }

  public update(state: FirstPersonState, elapsed: number, dt: number): void {
    this.root.visible = state.visible;
    if (!state.visible) return;

    // Sincronizar piel y color de polo del integrante activo
    if (this.currentRole !== state.role) {
      this.currentRole = state.role;
      const app = CHARACTER_APPEARANCE[state.role];
      this.skinMat.color.setHex(app.skinHex);
      this.shirtMat.color.setHex(app.shirtHex);
    }

    // Visibilidad del elemento físico sostenido
    this.sheetMesh.visible = state.holdingMode === 'sheet';
    this.stackMesh.visible = state.holdingMode === 'stack';
    this.cardstockMesh.visible = state.holdingMode === 'cardstock';
    this.postItMesh.visible = state.holdingMode === 'postit';
    this.tapeMesh.visible = state.holdingMode === 'tape';

    if (state.holdingMode === 'sheet') {
      this.drawSheetLabel(state.sheetTitle, state.sheetSubtitle, state.accentHex);
    } else if (state.holdingMode === 'stack') {
      this.stackCardstock.visible = Boolean(state.accentHex);
      if (state.accentHex) {
        this.stackCardstockMat.color.set(state.accentHex);
      }
    } else if (state.holdingMode === 'cardstock' && state.accentHex) {
      this.cardstockMat.color.set(state.accentHex);
    } else if (state.holdingMode === 'tape' && state.accentHex) {
      this.tapeMat.color.set(state.accentHex);
    }

    // Pose objetivo según gesto y si sostiene algo
    const holding = state.holdingMode !== 'none';
    const g = state.gesture;
    const p = THREE.MathUtils.clamp(state.gestureProgress, 0, 1);
    const bell = Math.sin(p * Math.PI); // 0 -> 1 -> 0 suave

    const breathe = Math.sin(elapsed * 2.1) * 0.006;
    const walkBobX = state.isWalking ? Math.cos(state.walkPhase) * 0.014 : 0;
    const walkBobY = state.isWalking ? Math.abs(Math.sin(state.walkPhase)) * 0.018 : 0;

    // Coordenadas base en espacio de cámara (visibles sobre la barra inferior sin tapar el centro)
    let leftX = holding ? -0.155 : -0.255;
    let rightX = holding ? 0.155 : 0.255;
    let armY = (holding ? -0.19 : -0.265) + breathe - walkBobY;
    let armZ = holding ? -0.35 : -0.29;
    let armPitch = holding ? 0.12 : 0.0;
    let leftSideOffsetY = 0;
    let rightSideOffsetY = 0;
    let leftSideOffsetZ = 0;
    let rightSideOffsetZ = 0;

    let heldX = 0;
    let heldY = -0.185 + breathe - walkBobY;
    let heldZ = -0.53;
    let heldRotX = 0;
    let heldRotY = 0;

    if (g === 'GRAB') {
      // Extender ambos brazos hacia adelante y bajar ligeramente para agarrar el folio/caja
      armZ -= bell * 0.26;
      armY -= bell * 0.03;
      armPitch -= bell * 0.24;
      leftX += bell * 0.035;
      rightX -= bell * 0.035;
      heldZ -= bell * 0.24;
      heldY -= bell * 0.04;
    } else if (g === 'PLACE_LOW') {
      // Extender hacia adelante dentro de la caja abierta (manteniendo manos y folio claros sobre la barra inferior)
      armZ -= bell * 0.3;
      armY -= bell * 0.045;
      armPitch -= bell * 0.28;
      heldZ -= bell * 0.32;
      heldY -= bell * 0.075;
      heldRotX -= bell * 0.34;
    } else if (g === 'PLACE_HIGH') {
      // Elevar ambos brazos hacia adelante para deslizar el lote dentro del cubículo verde
      armZ -= bell * 0.24;
      armY += bell * 0.11;
      armPitch += bell * 0.24;
      heldZ -= bell * 0.25;
      heldY += bell * 0.13;
    } else if (g === 'DESK_SORT') {
      // Movimiento lateral claro de ambas manos ordenando hojas sobre la mesa
      const sweep = Math.sin(p * Math.PI * 2) * 0.095;
      armZ -= bell * 0.18;
      armY -= bell * 0.05;
      leftX += sweep * 0.7;
      rightX += sweep * 0.7;
      leftSideOffsetZ = -Math.max(0, -sweep) * 0.6;
      rightSideOffsetZ = -Math.max(0, sweep) * 0.6;
      heldX = sweep;
      heldZ -= bell * 0.16;
      heldY -= bell * 0.05;
      heldRotY = sweep * 1.4;
    } else if (g === 'APPLY_POST_IT' || g === 'TAG_TAPE') {
      // Mano derecha se adelanta con el post-it rojo o cinta para pegarlo con firmeza
      rightSideOffsetZ = -bell * 0.25;
      rightSideOffsetY = -bell * 0.04;
      rightX -= bell * 0.09;
      heldX = 0.06 - bell * 0.05;
      heldZ -= bell * 0.24;
      heldY -= bell * 0.06;
    } else if (g === 'INSERT_CARDSTOCK') {
      // Ambas manos deslizan la cartulina de color sobre el lote ordenado en mesa
      armZ -= bell * 0.22;
      armY -= bell * 0.07;
      heldZ -= bell * 0.24;
      heldY -= bell * 0.09;
      heldRotX -= bell * 0.25;
    }

    const alpha = 1 - Math.exp(-dt * 14);
    this.leftRig.position.x = THREE.MathUtils.lerp(this.leftRig.position.x, leftX + walkBobX, alpha);
    this.leftRig.position.y = THREE.MathUtils.lerp(this.leftRig.position.y, armY + leftSideOffsetY, alpha);
    this.leftRig.position.z = THREE.MathUtils.lerp(this.leftRig.position.z, armZ + leftSideOffsetZ, alpha);
    this.leftRig.rotation.x = THREE.MathUtils.lerp(this.leftRig.rotation.x, armPitch, alpha);

    this.rightRig.position.x = THREE.MathUtils.lerp(this.rightRig.position.x, rightX + walkBobX, alpha);
    this.rightRig.position.y = THREE.MathUtils.lerp(this.rightRig.position.y, armY + rightSideOffsetY, alpha);
    this.rightRig.position.z = THREE.MathUtils.lerp(this.rightRig.position.z, armZ + rightSideOffsetZ, alpha);
    this.rightRig.rotation.x = THREE.MathUtils.lerp(this.rightRig.rotation.x, armPitch, alpha);

    this.heldAnchor.position.x = THREE.MathUtils.lerp(this.heldAnchor.position.x, heldX + walkBobX, alpha);
    this.heldAnchor.position.y = THREE.MathUtils.lerp(this.heldAnchor.position.y, heldY, alpha);
    this.heldAnchor.position.z = THREE.MathUtils.lerp(this.heldAnchor.position.z, heldZ, alpha);
    this.heldAnchor.rotation.x = THREE.MathUtils.lerp(this.heldAnchor.rotation.x, heldRotX, alpha);
    this.heldAnchor.rotation.y = THREE.MathUtils.lerp(this.heldAnchor.rotation.y, heldRotY, alpha);
  }

  public dispose(): void {
    this.sheetTex.dispose();
  }
}
