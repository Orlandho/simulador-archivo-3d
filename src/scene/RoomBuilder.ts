import * as THREE from 'three';
import { ROLES, TURNO_ORDER, TURNOS, VALID_YEARS, YELLOW_BOX_KEYS } from '../game/constants';
import type { DeskId, RoleId, TurnoId, YellowBoxKey } from '../game/types';
import {
  createCardboardTexture,
  createCeramicFloorTexture,
  createLabelTexture,
  createPaperBlockTexture,
  createPostItTexture,
  createWindowBlindsTexture,
  drawWhiteboardCanvas
} from './Textures';

export interface CubicleVisual {
  code: string;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  frameMesh: THREE.Mesh;
  frameMat: THREE.MeshStandardMaterial;
  paperMesh: THREE.Mesh;
  paperMat: THREE.MeshStandardMaterial;
  dividerMesh: THREE.Mesh;
  dividerMat: THREE.MeshStandardMaterial;
  postItMesh: THREE.Mesh;
  tagSprite: THREE.Object3D;
  tagCanvas: HTMLCanvasElement;
  tagTex: THREE.CanvasTexture;
  worldCenter: THREE.Vector3;
}

export interface RedBoxVisual {
  sourceId: string;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  paperMesh: THREE.Mesh;
  tapeMesh: THREE.Mesh;
  tapeMat: THREE.MeshStandardMaterial;
  badgeSprite: THREE.Sprite;
  badgeCanvas: HTMLCanvasElement;
  badgeTex: THREE.CanvasTexture;
  worldCenter: THREE.Vector3;
}

export interface YellowBoxVisual {
  boxKey: YellowBoxKey;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  paperMesh: THREE.Mesh;
  highlightRing: THREE.Mesh;
  highlightMat: THREE.MeshBasicMaterial;
  badgeSprite: THREE.Sprite;
  badgeCanvas: HTMLCanvasElement;
  badgeTex: THREE.CanvasTexture;
  worldCenter: THREE.Vector3;
}

export interface DeskVisual {
  deskId: DeskId;
  group: THREE.Group;
  queueStackMesh: THREE.Mesh;
  turnoPads: Record<
    TurnoId,
    {
      padMesh: THREE.Mesh;
      padMat: THREE.MeshStandardMaterial;
      stackMesh: THREE.Mesh;
      worldPos: THREE.Vector3;
    }
  >;
  monthRackMesh: THREE.Mesh;
  monthRackMat: THREE.MeshStandardMaterial;
  monthStackMesh: THREE.Mesh;
  postItMesh: THREE.Mesh;
  cardstockMesh: THREE.Mesh;
  cardstockMat: THREE.MeshStandardMaterial;
  badgeSprite: THREE.Sprite;
  badgeCanvas: HTMLCanvasElement;
  badgeTex: THREE.CanvasTexture;
  worldCenter: THREE.Vector3;
  standPoint: THREE.Vector3;
}

export interface AvatarVisual {
  role: RoleId;
  group: THREE.Group;
  bodyGroup: THREE.Group;
  nameSprite: THREE.Sprite;
  haloMesh: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  targetPos: THREE.Vector3;
  waypoints: THREE.Vector3[];
}

export type BeaconOrientation = 'TOP' | 'BACK_WALL' | 'LEFT_WALL';

export interface ObjectiveBeaconVisual {
  group: THREE.Group;
  arrowGroup: THREE.Group;
  arrowMat: THREE.MeshStandardMaterial;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  beamMesh: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  worldPos: THREE.Vector3;
  orientation: BeaconOrientation;
  colorHex: string;
}

export interface RoomHandles {
  cubicles: Record<string, CubicleVisual>;
  redBoxes: Record<string, RedBoxVisual>;
  yellowBoxes: Record<YellowBoxKey, YellowBoxVisual>;
  desks: Record<DeskId, DeskVisual>;
  avatars: Record<RoleId, AvatarVisual>;
  beacon: ObjectiveBeaconVisual;
  interactiveMeshes: THREE.Object3D[];
  /** Objetos de respaldo (avatares y tableros de mesas) para no tragar clics silenciosamente */
  fallbackHitMeshes: THREE.Object3D[];
  zoneBanners: {
    red: THREE.Object3D;
    yellow: THREE.Object3D;
    green: THREE.Object3D;
  };
  whiteboard: {
    canvas: HTMLCanvasElement;
    texture: THREE.CanvasTexture;
  };
  getAnchorPosition: (id: string) => THREE.Vector3;
}

export interface InteractiveUserData {
  interactiveType:
    | 'RED_SOURCE'
    | 'YELLOW_BOX'
    | 'CUBICLE'
    | 'DESK_TURNO_PAD'
    | 'DESK_MONTH_RACK'
    | 'AVATAR'
    | 'DESK_SURFACE';
  id: string;
  deskId?: DeskId;
  turno?: TurnoId;
  roleId?: RoleId;
}

export function buildFilingRoom(scene: THREE.Scene): RoomHandles {
  const interactiveMeshes: THREE.Object3D[] = [];
  const fallbackHitMeshes: THREE.Object3D[] = [];
  const cubicles: Record<string, CubicleVisual> = {};
  const redBoxes: Record<string, RedBoxVisual> = {};
  const yellowBoxes = {} as Record<YellowBoxKey, YellowBoxVisual>;
  const desks = {} as Record<DeskId, DeskVisual>;
  const avatars = {} as Record<RoleId, AvatarVisual>;

  // -------------------------------------------------------------------------
  // 1. ILUMINACIÓN CÁLIDA Y REALISTA (Fiel al cuarto con ventana lateral)
  // -------------------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0xfffdf6, 0xd4cfc2, 1.05);
  hemi.position.set(0, 6, 0);
  scene.add(hemi);

  // Luz principal diurna entrando por la ventana del fondo derecha
  const sunLight = new THREE.DirectionalLight(0xfff1d6, 1.25);
  sunLight.position.set(4.5, 5.8, -5.5);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 20;
  sunLight.shadow.camera.left = -7;
  sunLight.shadow.camera.right = 7;
  sunLight.shadow.camera.top = 7;
  sunLight.shadow.camera.bottom = -7;
  sunLight.shadow.bias = -0.001;
  scene.add(sunLight);

  // Luz fluorescente superior de techo (suave y uniforme para leer cubículos)
  const ceilingFill = new THREE.DirectionalLight(0xf0f6ff, 0.55);
  ceilingFill.position.set(-2.5, 6.2, 4.5);
  scene.add(ceilingFill);

  // -------------------------------------------------------------------------
  // 2. ARQUITECTURA DEL CUARTO (Piso cerámico, paredes beige, ventana, puerta)
  // -------------------------------------------------------------------------
  const floorTex = createCeramicFloorTexture();
  const floorMat = new THREE.MeshStandardMaterial({
    map: floorTex,
    roughness: 0.28,
    metalness: 0.05
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(10.8, 9.2), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const wallMat = new THREE.MeshStandardMaterial({
    color: 0xe6e0cf,
    roughness: 0.9
  });
  const beamMat = new THREE.MeshStandardMaterial({
    color: 0xf4f2ec,
    roughness: 0.85
  });

  // Pared del fondo (Z = -4.3)
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(10.8, 3.3, 0.16), wallMat);
  backWall.position.set(0, 1.65, -4.3);
  backWall.receiveShadow = true;
  scene.add(backWall);

  // Viga superior blanca (como en fotos 2 y 5)
  const topBeam = new THREE.Mesh(new THREE.BoxGeometry(10.8, 0.34, 0.42), beamMat);
  topBeam.position.set(0, 3.16, -4.1);
  scene.add(topBeam);

  // Pared izquierda (X = -5.1) con abertura para puerta/escalera al frente (foto 5)
  const leftWallBack = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.3, 5.2), wallMat);
  leftWallBack.position.set(-5.1, 1.65, -1.7);
  leftWallBack.receiveShadow = true;
  scene.add(leftWallBack);

  // Marco de puerta y silueta de escalera en pared izquierda frontal (foto 5)
  const doorFrameMat = new THREE.MeshStandardMaterial({ color: 0x5c3c28, roughness: 0.7 });
  const doorPost1 = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.5, 0.1), doorFrameMat);
  doorPost1.position.set(-5.08, 1.25, 0.95);
  scene.add(doorPost1);
  const doorPost2 = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.5, 0.1), doorFrameMat);
  doorPost2.position.set(-5.08, 1.25, 2.65);
  scene.add(doorPost2);
  const doorTop = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 1.8), doorFrameMat);
  doorTop.position.set(-5.08, 2.52, 1.8);
  scene.add(doorTop);

  // Peldaños suaves visibles al fondo de la puerta (detalle de foto 5)
  const stairMat = new THREE.MeshStandardMaterial({ color: 0x33353a, roughness: 0.6 });
  for (let s = 0; s < 5; s++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.18, 1.4), stairMat);
    step.position.set(-5.55 - s * 0.25, 0.1 + s * 0.22, 1.8);
    scene.add(step);
  }

  // Pared derecha (X = +5.1)
  const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.3, 9.2), wallMat);
  rightWall.position.set(5.1, 1.65, 0.2);
  rightWall.receiveShadow = true;
  scene.add(rightWall);

  // Ventana amplia con rejas y persianas verticales en pared del fondo derecha (fotos 1-3)
  const windowTex = createWindowBlindsTexture();
  const windowMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(3.65, 1.88),
    new THREE.MeshBasicMaterial({ map: windowTex })
  );
  windowMesh.position.set(2.95, 2.02, -4.19);
  scene.add(windowMesh);

  // Reflejo solar cálido sobre las losetas bajo la ventana
  const sunPatch = new THREE.Mesh(
    new THREE.PlaneGeometry(2.8, 2.2),
    new THREE.MeshBasicMaterial({
      color: 0xfff3cc,
      transparent: true,
      opacity: 0.16,
      depthWrite: false
    })
  );
  sunPatch.rotation.x = -Math.PI / 2;
  sunPatch.position.set(2.3, 0.004, -2.0);
  scene.add(sunPatch);

  // Tableros eléctricos en pared derecha (foto 4)
  const panelMat = new THREE.MeshStandardMaterial({ color: 0xd9dde3, roughness: 0.6 });
  for (const zPos of [-1.45, -0.55]) {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.62, 0.46), panelMat);
    panel.position.set(5.0, 2.25, zPos);
    scene.add(panel);
  }

  // Pizarra de control en vivo sobre la pared derecha (cartel 3D en el mundo)
  const wbCanvas = document.createElement('canvas');
  wbCanvas.width = 768;
  wbCanvas.height = 360;
  drawWhiteboardCanvas(wbCanvas, 'PASO 0', 'Turno: Orlando Dorival (A)', 'Ciclo: A → B → C', '100 hojas');
  const wbTex = new THREE.CanvasTexture(wbCanvas);
  wbTex.colorSpace = THREE.SRGBColorSpace;
  const wbMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.15, 1.02),
    new THREE.MeshBasicMaterial({ map: wbTex })
  );
  wbMesh.position.set(4.99, 2.05, 1.35);
  wbMesh.rotation.y = -Math.PI / 2;
  scene.add(wbMesh);

  // -------------------------------------------------------------------------
  // 3. MUEBLE IMPRESORA + TACHO AZUL + SILLA DE OFICINA (Foto 4)
  // -------------------------------------------------------------------------
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x3a2820, roughness: 0.55 });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x22262b, roughness: 0.4, metalness: 0.4 });
  const silverMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.25, metalness: 0.75 });

  // Mueble alto de impresora en esquina fondo-derecha (foto 4)
  const hutch = new THREE.Group();
  hutch.position.set(4.52, 0, -3.28);
  const hutchBack = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.05, 1.05), darkWoodMat);
  hutchBack.position.set(0.32, 1.025, 0);
  hutch.add(hutchBack);
  for (const yShelf of [0.76, 1.35, 1.98]) {
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.04, 1.05), darkWoodMat);
    shelf.position.set(0, yShelf, 0);
    shelf.castShadow = true;
    hutch.add(shelf);
  }
  for (const zSide of [-0.5, 0.5]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.66, 2.05, 0.05), darkWoodMat);
    side.position.set(0, 1.025, zSide);
    side.castShadow = true;
    hutch.add(side);
  }
  // Impresora negra sobre el mueble
  const printer = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.54), darkMetalMat);
  printer.position.set(-0.02, 0.9, -0.05);
  printer.castShadow = true;
  hutch.add(printer);
  // Router pequeño blanco encima
  const router = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.1, 0.22),
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4 })
  );
  router.position.set(0, 1.07, 0.02);
  hutch.add(router);
  scene.add(hutch);

  // Tacho de basura azul eléctrico (detalle icónico de foto 4, junto a la cajonera del escritorio)
  const blueBin = new THREE.Mesh(
    new THREE.CylinderGeometry(0.19, 0.14, 0.42, 18),
    new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.45 })
  );
  blueBin.position.set(4.38, 0.21, 1.56);
  blueBin.castShadow = true;
  scene.add(blueBin);

  // Silla ergonómica gris oscuro frente al escritorio oscuro (foto 4, desplazada para no chocar con José)
  const chair = new THREE.Group();
  chair.position.set(3.38, 0, 0.68);
  chair.rotation.y = Math.PI - 0.28;
  const chairFabric = new THREE.MeshStandardMaterial({ color: 0x3b424d, roughness: 0.85 });
  const chairSeat = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.08, 0.48), chairFabric);
  chairSeat.position.set(0, 0.48, 0);
  chair.add(chairSeat);
  const chairBack = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.54, 0.46), chairFabric);
  chairBack.position.set(0.22, 0.8, 0);
  chair.add(chairBack);
  const chairStem = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.44, 10), darkMetalMat);
  chairStem.position.set(0, 0.24, 0);
  chair.add(chairStem);
  const chairBase = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.05, 5), darkMetalMat);
  chairBase.position.set(0, 0.04, 0);
  chair.add(chairBase);
  scene.add(chair);

  // -------------------------------------------------------------------------
  // 4. ESTANTES BLANCOS MODULARES (2 COLUMNAS x 6 FILAS x 4 MUEBLES = 48 CUBÍCULOS)
  //    3 muebles en pared fondo (E1..E6) + 1 mueble en pared izquierda (E7..E8)
  // -------------------------------------------------------------------------
  const whiteMelamine = new THREE.MeshStandardMaterial({
    color: 0xf7f8fa,
    roughness: 0.48
  });
  const postItTex = createPostItTexture();
  const postItFaceMat = new THREE.MeshBasicMaterial({ map: postItTex });
  const postItSideMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.55 });
  const cubiclePostItMaterials = [
    postItSideMat,
    postItSideMat,
    postItSideMat,
    postItSideMat,
    postItFaceMat,
    postItSideMat
  ];
  const deskPostItMaterials = [
    postItSideMat,
    postItSideMat,
    postItFaceMat,
    postItSideMat,
    postItSideMat,
    postItSideMat
  ];

  const buildModularCabinet = (
    estanteLeft: number,
    estanteRight: number,
    wall: 'BACK' | 'LEFT',
    pos: THREE.Vector3,
    rotY: number
  ) => {
    const cabW = 1.66;
    const cabH = 2.46;
    const cabD = 0.42;
    const thick = 0.032;
    const baseKick = 0.09;
    const colW = (cabW - thick * 3) / 2;
    const rowH = (cabH - baseKick - thick * 7) / 6;

    const cabGroup = new THREE.Group();
    cabGroup.position.copy(pos);
    cabGroup.rotation.y = rotY;
    scene.add(cabGroup);

    // Panel trasero blanco
    const backPanel = new THREE.Mesh(new THREE.BoxGeometry(cabW, cabH, 0.02), whiteMelamine);
    backPanel.position.set(0, cabH / 2, -cabD / 2 + 0.01);
    backPanel.castShadow = true;
    backPanel.receiveShadow = true;
    cabGroup.add(backPanel);

    // 3 paredes verticales (izq, centro, der)
    for (const x of [-cabW / 2 + thick / 2, 0, cabW / 2 - thick / 2]) {
      const vBoard = new THREE.Mesh(new THREE.BoxGeometry(thick, cabH, cabD), whiteMelamine);
      vBoard.position.set(x, cabH / 2, 0);
      vBoard.castShadow = true;
      vBoard.receiveShadow = true;
      cabGroup.add(vBoard);
    }

    // Zócalo inferior
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(cabW, baseKick, cabD - 0.04), whiteMelamine);
    plinth.position.set(0, baseKick / 2, -0.02);
    cabGroup.add(plinth);

    // 7 tableros horizontales (6 filas)
    for (let r = 0; r <= 6; r++) {
      const y = baseKick + thick / 2 + r * (rowH + thick);
      const hBoard = new THREE.Mesh(new THREE.BoxGeometry(cabW, thick, cabD), whiteMelamine);
      hBoard.position.set(0, y, 0);
      hBoard.castShadow = true;
      hBoard.receiveShadow = true;
      cabGroup.add(hBoard);
    }

    // Cartel superior de columnas (Año asignado: E1 2020, E2 2021, ...)
    const cols = [estanteLeft, estanteRight];
    cols.forEach((estanteNum, colIdx) => {
      const localX = colIdx === 0 ? -colW / 2 - thick / 2 : colW / 2 + thick / 2;
      const headerLabel =
        estanteNum <= 7 ? `E${estanteNum} · ${VALID_YEARS[estanteNum - 1]}` : `E${estanteNum} · ! RARAS`;
      const headerTex = createLabelTexture(
        headerLabel,
        estanteNum <= 7 ? 'F1–F4: Turnos 1–4' : 'F1: Revisión Líder',
        estanteNum <= 7 ? '#1e293b' : '#78350f',
        estanteNum <= 7 ? '#94a3b8' : '#f59e0b',
        '#ffffff',
        360,
        118
      );
      const headerPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(0.76, 0.25),
        new THREE.MeshBasicMaterial({ map: headerTex })
      );
      headerPlane.position.set(localX, cabH + 0.16, cabD / 2 - 0.02);
      cabGroup.add(headerPlane);

      // 6 cubículos (F1 arriba -> F6 abajo)
      for (let fila = 1; fila <= 6; fila++) {
        const code = `E${estanteNum}-F${fila}`;
        const rowFromBottom = 6 - fila; // F1 = 5 (arriba), F6 = 0 (abajo)
        const localY = baseKick + thick + rowFromBottom * (rowH + thick) + rowH / 2;

        const cubGroup = new THREE.Group();
        cubGroup.position.set(localX, localY, 0);
        cabGroup.add(cubGroup);

        // Marco indicador semáforo en el borde frontal del cubículo
        const frameMat = new THREE.MeshStandardMaterial({
          color: 0xcbd5e1,
          emissive: 0x000000,
          roughness: 0.45
        });
        const frameMesh = new THREE.Mesh(
          new THREE.BoxGeometry(colW - 0.02, 0.024, 0.03),
          frameMat
        );
        frameMesh.position.set(0, -rowH / 2 + 0.012, cabD / 2 + 0.008);
        cubGroup.add(frameMesh);

        // Bloque de hojas paradas dentro del cubículo (escala dinámica según cantidad)
        const paperMat = new THREE.MeshStandardMaterial({
          map: createPaperBlockTexture(),
          roughness: 0.72
        });
        const paperMesh = new THREE.Mesh(
          new THREE.BoxGeometry(colW - 0.1, rowH - 0.06, cabD - 0.1),
          paperMat
        );
        paperMesh.position.set(0, -0.01, -0.01);
        paperMesh.visible = false;
        paperMesh.castShadow = true;
        cubGroup.add(paperMesh);

        // Separador de cartulina de color del turno (sobresale ligeramente al frente!)
        const dividerMat = new THREE.MeshStandardMaterial({
          color: 0xfacc15,
          roughness: 0.5
        });
        const dividerMesh = new THREE.Mesh(
          new THREE.BoxGeometry(0.032, rowH - 0.04, cabD - 0.02),
          dividerMat
        );
        dividerMesh.position.set(-colW / 2 + 0.06, -0.005, 0.03);
        dividerMesh.visible = false;
        cubGroup.add(dividerMesh);

        // Post-it rojo "POSIBLE DUP." visible en cubículos con duplicado marcado
        const postItMesh = new THREE.Mesh(
          new THREE.BoxGeometry(0.09, 0.09, 0.012),
          cubiclePostItMaterials
        );
        postItMesh.position.set(colW / 2 - 0.11, rowH / 2 - 0.08, cabD / 2 - 0.02);
        postItMesh.visible = false;
        cubGroup.add(postItMesh);

        // Etiqueta del cubículo (código E#-F# + estado)
        const tagCanvas = document.createElement('canvas');
        tagCanvas.width = 320;
        tagCanvas.height = 112;
        const tagTex = new THREE.CanvasTexture(tagCanvas);
        tagTex.colorSpace = THREE.SRGBColorSpace;
        tagTex.anisotropy = 4;
        let tagSprite: THREE.Object3D;
        if (wall === 'LEFT') {
          // En pared izquierda usar plano frontal al ras del cubículo (como el cartel superior E7/E8):
          // queda 100% dentro de su columna sin solaparse ni flotar fuera del mueble desde ningún ángulo
          const tagPlane = new THREE.Mesh(
            new THREE.PlaneGeometry(0.64, 0.215),
            new THREE.MeshBasicMaterial({ map: tagTex, transparent: true })
          );
          tagPlane.position.set(0, 0.02, cabD / 2 + 0.024);
          tagSprite = tagPlane;
        } else {
          const sprite = new THREE.Sprite(
            new THREE.SpriteMaterial({ map: tagTex, transparent: true, depthTest: true })
          );
          sprite.position.set(0, 0.02, cabD / 2 + 0.09);
          sprite.scale.set(0.46, 0.17, 1);
          tagSprite = sprite;
        }
        tagSprite.visible = false;
        cubGroup.add(tagSprite);

        // Caja invisible de raycasting para hacer clic fácilmente en el cubículo
        const hitMesh = new THREE.Mesh(
          new THREE.BoxGeometry(colW - 0.02, rowH - 0.01, cabD + 0.06),
          new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
        );
        const userData: InteractiveUserData = {
          interactiveType: 'CUBICLE',
          id: code
        };
        hitMesh.userData = userData;
        cubGroup.add(hitMesh);
        interactiveMeshes.push(hitMesh);

        cabGroup.updateMatrixWorld(true);
        const worldCenter = new THREE.Vector3();
        cubGroup.getWorldPosition(worldCenter);

        // Ajuste ligero hacia afuera del estante para punto de llegada de animaciones
        if (wall === 'BACK') worldCenter.z += 0.15;
        else worldCenter.x += 0.15;

        cubicles[code] = {
          code,
          group: cubGroup,
          hitMesh,
          frameMesh,
          frameMat,
          paperMesh,
          paperMat,
          dividerMesh,
          dividerMat,
          postItMesh,
          tagSprite,
          tagCanvas,
          tagTex,
          worldCenter
        };
      }
    });
  };

  // 3 estantes blancos en pared fondo (E1..E6)
  buildModularCabinet(1, 2, 'BACK', new THREE.Vector3(-3.55, 0, -3.96), 0);
  buildModularCabinet(3, 4, 'BACK', new THREE.Vector3(-1.82, 0, -3.96), 0);
  buildModularCabinet(5, 6, 'BACK', new THREE.Vector3(-0.09, 0, -3.96), 0);

  // 1 estante blanco en pared izquierda formando la L de la foto 5 (E7..E8)
  buildModularCabinet(7, 8, 'LEFT', new THREE.Vector3(-4.78, 0, -2.18), Math.PI / 2);

  // -------------------------------------------------------------------------
  // 5. 5 CAJAS DE CARTÓN ABIERTAS EN EL SUELO (ZONA ROJA — Fotos 1, 2, 3, 5)
  // -------------------------------------------------------------------------
  const brownCardboardMat = new THREE.MeshStandardMaterial({
    map: createCardboardTexture('brown'),
    roughness: 0.85
  });
  const whiteBoxMat = new THREE.MeshStandardMaterial({
    map: createCardboardTexture('white'),
    roughness: 0.72
  });
  const openBoxPaperMat = new THREE.MeshStandardMaterial({
    map: createPaperBlockTexture(),
    roughness: 0.7
  });

  const floorBoxDefs: Array<{
    id: string;
    pos: [number, number, number];
    rotY: number;
    size: [number, number, number];
    white?: boolean;
  }> = [
    { id: 'CAJA_PISO_1', pos: [-3.2, 0, -2.55], rotY: 0.14, size: [0.68, 0.44, 0.52] },
    { id: 'CAJA_PISO_2', pos: [-1.72, 0, -2.62], rotY: -0.1, size: [0.72, 0.46, 0.54] },
    { id: 'CAJA_PISO_3', pos: [-0.28, 0, -2.45], rotY: 0.08, size: [0.62, 0.38, 0.48], white: true },
    { id: 'CAJA_PISO_4', pos: [1.55, 0, -2.85], rotY: -0.06, size: [0.84, 0.44, 0.52] },
    { id: 'CAJA_PISO_5', pos: [2.88, 0, -2.42], rotY: -0.22, size: [0.72, 0.44, 0.52] }
  ];

  for (const def of floorBoxDefs) {
    const [w, h, d] = def.size;
    const mat = def.white ? whiteBoxMat : brownCardboardMat;
    const g = new THREE.Group();
    g.position.set(def.pos[0], 0, def.pos[2]);
    g.rotation.y = def.rotY;
    scene.add(g);

    // 4 paredes + fondo de caja abierta
    const wallT = 0.025;
    const bottom = new THREE.Mesh(new THREE.BoxGeometry(w, wallT, d), mat);
    bottom.position.set(0, wallT / 2, 0);
    g.add(bottom);

    const frontW = new THREE.Mesh(new THREE.BoxGeometry(w, h, wallT), mat);
    frontW.position.set(0, h / 2, d / 2 - wallT / 2);
    frontW.castShadow = true;
    g.add(frontW);

    const backW = new THREE.Mesh(new THREE.BoxGeometry(w, h, wallT), mat);
    backW.position.set(0, h / 2, -d / 2 + wallT / 2);
    backW.castShadow = true;
    g.add(backW);

    const leftW = new THREE.Mesh(new THREE.BoxGeometry(wallT, h, d), mat);
    leftW.position.set(-w / 2 + wallT / 2, h / 2, 0);
    leftW.castShadow = true;
    g.add(leftW);

    const rightW = new THREE.Mesh(new THREE.BoxGeometry(wallT, h, d), mat);
    rightW.position.set(w / 2 - wallT / 2, h / 2, 0);
    rightW.castShadow = true;
    g.add(rightW);

    // Solapas abiertas realistas inclinadas hacia afuera
    const flapGeo = new THREE.BoxGeometry(w, 0.018, 0.22);
    const flapFront = new THREE.Mesh(flapGeo, mat);
    flapFront.position.set(0, h + 0.05, d / 2 + 0.08);
    flapFront.rotation.x = 0.55;
    g.add(flapFront);
    const flapBack = new THREE.Mesh(flapGeo, mat);
    flapBack.position.set(0, h + 0.07, -d / 2 - 0.06);
    flapBack.rotation.x = -0.7;
    g.add(flapBack);

    // Franja roja del semáforo alrededor de la caja
    const tapeMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      emissive: 0x000000,
      roughness: 0.4
    });
    const tapeMesh = new THREE.Mesh(new THREE.BoxGeometry(w + 0.02, 0.06, d + 0.02), tapeMat);
    tapeMesh.position.set(0, h * 0.55, 0);
    g.add(tapeMesh);

    // Bloque interior de hojas paradas sobresaliendo un poco (como en fotos 1 y 5)
    const paperMesh = new THREE.Mesh(
      new THREE.BoxGeometry(w - 0.09, h + 0.06, d - 0.09),
      openBoxPaperMat
    );
    paperMesh.position.set(0, h / 2 + 0.02, 0);
    paperMesh.castShadow = true;
    g.add(paperMesh);

    // Etiqueta flotante
    const badgeCanvas = document.createElement('canvas');
    badgeCanvas.width = 320;
    badgeCanvas.height = 112;
    const badgeTex = new THREE.CanvasTexture(badgeCanvas);
    badgeTex.colorSpace = THREE.SRGBColorSpace;
    const badgeSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: badgeTex, transparent: true })
    );
    badgeSprite.position.set(0, h + 0.4, 0);
    badgeSprite.scale.set(0.64, 0.22, 1);
    g.add(badgeSprite);

    const hitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.14, h + 0.3, d + 0.14),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    hitMesh.position.set(0, h / 2 + 0.1, 0);
    const userData: InteractiveUserData = {
      interactiveType: 'RED_SOURCE',
      id: def.id
    };
    hitMesh.userData = userData;
    g.add(hitMesh);
    interactiveMeshes.push(hitMesh);

    redBoxes[def.id] = {
      sourceId: def.id,
      group: g,
      hitMesh,
      paperMesh,
      tapeMesh,
      tapeMat,
      badgeSprite,
      badgeCanvas,
      badgeTex,
      worldCenter: new THREE.Vector3(def.pos[0], h + 0.1, def.pos[2])
    };
  }

  // -------------------------------------------------------------------------
  // 6. 8 CAJAS AMARILLAS CENTRALES (2020..2026 + ! RARAS — ZONA AMARILLA)
  // -------------------------------------------------------------------------
  const yellowCardMat = new THREE.MeshStandardMaterial({
    map: createCardboardTexture('yellow'),
    roughness: 0.72
  });

  // Tapete visual amarillo tenue en el suelo delimitando la zona central de clasificación
  const yellowZoneMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.12,
    depthWrite: false
  });
  const yellowZoneFloor = new THREE.Mesh(new THREE.PlaneGeometry(4.95, 2.25), yellowZoneMat);
  yellowZoneFloor.rotation.x = -Math.PI / 2;
  yellowZoneFloor.position.set(-0.45, 0.006, -0.05);
  scene.add(yellowZoneFloor);

  YELLOW_BOX_KEYS.forEach((key, idx) => {
    const row = idx < 4 ? 0 : 1;
    const col = idx % 4;
    const x = -2.22 + col * 1.18;
    const z = row === 0 ? -0.64 : 0.56;
    const w = 0.76;
    const h = 0.36;
    const d = 0.56;

    const g = new THREE.Group();
    g.position.set(x, 0, z);
    scene.add(g);

    const boxMat =
      key === 'RARAS'
        ? new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.65 })
        : yellowCardMat;

    const shell = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), boxMat);
    shell.position.set(0, h / 2, 0);
    shell.castShadow = true;
    shell.receiveShadow = true;
    g.add(shell);

    // Interior oscuro arriba para simular caja abierta
    const innerTop = new THREE.Mesh(
      new THREE.PlaneGeometry(w - 0.06, d - 0.06),
      new THREE.MeshStandardMaterial({ color: 0x5c4727, roughness: 0.9 })
    );
    innerTop.rotation.x = -Math.PI / 2;
    innerTop.position.set(0, h + 0.002, 0);
    g.add(innerTop);

    // Pila de hojas que crece dinámicamente al recibir hojas en MAP
    const paperMesh = new THREE.Mesh(
      new THREE.BoxGeometry(w - 0.1, 0.24, d - 0.12),
      openBoxPaperMat
    );
    paperMesh.position.set(0, h + 0.04, 0);
    paperMesh.visible = false;
    g.add(paperMesh);

    // Anillo resaltador en el suelo
    const highlightMat = new THREE.MeshBasicMaterial({
      color: key === 'RARAS' ? 0xf97316 : 0xeab308,
      transparent: true,
      opacity: 0.22
    });
    const highlightRing = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.54, 24), highlightMat);
    highlightRing.rotation.x = -Math.PI / 2;
    highlightRing.position.set(0, 0.012, 0);
    g.add(highlightRing);

    // Cartel flotante legible (Año + contador en vivo)
    const badgeCanvas = document.createElement('canvas');
    badgeCanvas.width = 280;
    badgeCanvas.height = 116;
    const badgeTex = new THREE.CanvasTexture(badgeCanvas);
    badgeTex.colorSpace = THREE.SRGBColorSpace;
    const badgeSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: badgeTex, transparent: true })
    );
    badgeSprite.position.set(0, h + 0.34, 0);
    badgeSprite.scale.set(0.62, 0.23, 1);
    g.add(badgeSprite);

    const hitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.16, h + 0.52, d + 0.16),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    hitMesh.position.set(0, h / 2 + 0.18, 0);
    const userData: InteractiveUserData = {
      interactiveType: 'YELLOW_BOX',
      id: key
    };
    hitMesh.userData = userData;
    g.add(hitMesh);
    interactiveMeshes.push(hitMesh);

    yellowBoxes[key] = {
      boxKey: key,
      group: g,
      hitMesh,
      paperMesh,
      highlightRing,
      highlightMat,
      badgeSprite,
      badgeCanvas,
      badgeTex,
      worldCenter: new THREE.Vector3(x, h + 0.14, z)
    };
  });

  // -------------------------------------------------------------------------
  // 7. 3 MESAS DE TRABAJO INDEPENDIENTES (FASE REDUCE)
  //    MESA_A (Orlando 2020-21), MESA_B (Felix 2022-23), MESA_C (José 2024-26, Escritorio oscuro foto 4)
  // -------------------------------------------------------------------------
  const buildWorkDesk = (
    deskId: DeskId,
    roleId: RoleId,
    pos: THREE.Vector3,
    rotY: number,
    isDarkOfficeDesk: boolean
  ): DeskVisual => {
    const role = ROLES[roleId];
    const g = new THREE.Group();
    g.position.copy(pos);
    g.rotation.y = rotY;
    scene.add(g);

    const deskW = 1.92;
    const deskH = 0.78;
    const deskD = 0.92;

    const topMat = isDarkOfficeDesk
      ? darkWoodMat
      : new THREE.MeshStandardMaterial({ color: 0xe9e4d9, roughness: 0.55 });
    const legMat = isDarkOfficeDesk
      ? darkWoodMat
      : new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.5 });

    // Tablero superior
    const topMesh = new THREE.Mesh(new THREE.BoxGeometry(deskW, 0.05, deskD), topMat);
    topMesh.position.set(0, deskH, 0);
    topMesh.castShadow = true;
    topMesh.receiveShadow = true;
    g.add(topMesh);

    // Borde de color del rol alrededor del tablero
    const trimMat = new THREE.MeshStandardMaterial({ color: role.colorHex, roughness: 0.4 });
    const trimFront = new THREE.Mesh(new THREE.BoxGeometry(deskW + 0.02, 0.036, 0.03), trimMat);
    trimFront.position.set(0, deskH - 0.01, -deskD / 2 - 0.005);
    g.add(trimFront);

    if (isDarkOfficeDesk) {
      // Escritorio real de foto 4: lateral izquierdo + cajonera de 3 cajones con tiradores plateados
      const leftSide = new THREE.Mesh(new THREE.BoxGeometry(0.05, deskH, deskD - 0.06), darkWoodMat);
      leftSide.position.set(-deskW / 2 + 0.04, deskH / 2, 0);
      leftSide.castShadow = true;
      g.add(leftSide);

      const pedestal = new THREE.Mesh(new THREE.BoxGeometry(0.56, deskH - 0.03, deskD - 0.08), darkWoodMat);
      pedestal.position.set(deskW / 2 - 0.3, (deskH - 0.03) / 2, 0);
      pedestal.castShadow = true;
      g.add(pedestal);

      for (const yHandle of [0.18, 0.41, 0.64]) {
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.022, 0.035), silverMat);
        handle.position.set(deskW / 2 - 0.3, yHandle, deskD / 2 - 0.02);
        g.add(handle);
      }
    } else {
      // 4 patas metálicas limpias para mesas plegables de trabajo
      for (const lx of [-deskW / 2 + 0.08, deskW / 2 - 0.08]) {
        for (const lz of [-deskD / 2 + 0.08, deskD / 2 - 0.08]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.055, deskH, 0.055), legMat);
          leg.position.set(lx, deskH / 2, lz);
          leg.castShadow = true;
          g.add(leg);
        }
      }
    }

    // Pila de entrada del año activo (lado izquierdo de la mesa)
    const queueStackMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.16, 0.36),
      openBoxPaperMat
    );
    queueStackMesh.position.set(-0.68, deskH + 0.1, -0.12);
    queueStackMesh.visible = false;
    g.add(queueStackMesh);

    // 4 tapetes de colores para Micro-pasada 1 (Turno 1 Amarilla, T2 Azul, T3 Verde, T4 Rosada)
    const turnoPads = {} as DeskVisual['turnoPads'];
    TURNO_ORDER.forEach((t, idx) => {
      const tInfo = TURNOS[t];
      const px = -0.22 + idx * 0.32;
      const pz = -0.18;
      const padMat = new THREE.MeshStandardMaterial({
        color: tInfo.colorHex,
        emissive: 0x000000,
        roughness: 0.45
      });
      const padMesh = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.022, 0.32), padMat);
      padMesh.position.set(px, deskH + 0.035, pz);
      g.add(padMesh);

      const padHitMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.3, 0.18, 0.34),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
      );
      padHitMesh.position.set(px, deskH + 0.1, pz);
      const userData: InteractiveUserData = {
        interactiveType: 'DESK_TURNO_PAD',
        id: `${deskId}_T${t}`,
        deskId,
        turno: t
      };
      padHitMesh.userData = userData;
      g.add(padHitMesh);
      interactiveMeshes.push(padHitMesh);

      const stackMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.22, 0.11, 0.26),
        openBoxPaperMat
      );
      stackMesh.position.set(px, deskH + 0.095, pz);
      stackMesh.visible = false;
      g.add(stackMesh);

      g.updateMatrixWorld(true);
      const worldPos = new THREE.Vector3();
      padMesh.getWorldPosition(worldPos);
      worldPos.y += 0.12;

      turnoPads[t] = { padMesh, padMat, stackMesh, worldPos };
    });

    // Bandeja de Meses (Ene–Dic) para Micro-pasada 2 y 3 (frente de la mesa)
    const monthRackMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      emissive: 0x000000,
      roughness: 0.55
    });
    const monthRackMesh = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.028, 0.28), monthRackMat);
    monthRackMesh.position.set(0.12, deskH + 0.036, 0.24);
    g.add(monthRackMesh);

    const monthHitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1.48, 0.24, 0.34),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    monthHitMesh.position.set(0.12, deskH + 0.13, 0.24);
    const monthUserData: InteractiveUserData = {
      interactiveType: 'DESK_MONTH_RACK',
      id: `${deskId}_MES`,
      deskId
    };
    monthHitMesh.userData = monthUserData;
    g.add(monthHitMesh);
    interactiveMeshes.push(monthHitMesh);

    const monthStackMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1.24, 0.11, 0.22),
      openBoxPaperMat
    );
    monthStackMesh.position.set(0.12, deskH + 0.1, 0.24);
    monthStackMesh.visible = false;
    g.add(monthStackMesh);

    // Cartulina de color del turno sobre la mesa (cuando se añade en Micro-pasada 3)
    const cardstockMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4 });
    const cardstockMesh = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.018, 0.34), cardstockMat);
    cardstockMesh.position.set(-0.68, deskH + 0.06, 0.24);
    cardstockMesh.visible = false;
    g.add(cardstockMesh);

    // Post-it rojo visible DESPUÉS de marcar el duplicado en mesa ("POSIBLE DUP.")
    const postItMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.022, 0.22),
      deskPostItMaterials
    );
    postItMesh.position.set(0.12, deskH + 0.172, 0.24);
    postItMesh.rotation.y = 0.06;
    postItMesh.visible = false;
    g.add(postItMesh);

    // Cartel del escritorio en esquina trasera derecha (en MESA_C adelantado para no recortarse con la pared derecha)
    const badgeCanvas = document.createElement('canvas');
    badgeCanvas.width = 440;
    badgeCanvas.height = 112;
    const badgeTex = new THREE.CanvasTexture(badgeCanvas);
    badgeTex.colorSpace = THREE.SRGBColorSpace;
    const badgeSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: badgeTex, transparent: true })
    );
    if (isDarkOfficeDesk) {
      badgeSprite.position.set(0.24, deskH + 0.5, 0.08);
      badgeSprite.scale.set(0.82, 0.21, 1);
    } else {
      badgeSprite.position.set(0.42, deskH + 0.34, -0.44);
      badgeSprite.scale.set(0.84, 0.21, 1);
    }
    g.add(badgeSprite);

    // Superficie de respaldo clicable del tablero (nunca bloquea tapetes ni bandeja)
    const surfaceHitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(deskW, 0.16, deskD),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    surfaceHitMesh.position.set(0, deskH + 0.04, 0);
    surfaceHitMesh.userData = {
      interactiveType: 'DESK_SURFACE',
      id: deskId,
      deskId
    } satisfies InteractiveUserData;
    g.add(surfaceHitMesh);
    fallbackHitMeshes.push(surfaceHitMesh);

    g.updateMatrixWorld(true);
    const worldCenter = new THREE.Vector3(pos.x, deskH + 0.18, pos.z);
    // Posición lateral despejada del trabajador para no tapar los tapetes ni el Post-it frente a la cámara
    const standLocal = new THREE.Vector3(-1.22, 0, 0.56);
    standLocal.applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
    const standPoint = pos.clone().add(standLocal);
    standPoint.y = 0;

    return {
      deskId,
      group: g,
      queueStackMesh,
      turnoPads,
      monthRackMesh,
      monthRackMat,
      monthStackMesh,
      postItMesh,
      cardstockMesh,
      cardstockMat,
      badgeSprite,
      badgeCanvas,
      badgeTex,
      worldCenter,
      standPoint
    };
  };

  desks.MESA_A = buildWorkDesk('MESA_A', 'A', new THREE.Vector3(-2.35, 0, 2.52), 0, false);
  desks.MESA_B = buildWorkDesk('MESA_B', 'B', new THREE.Vector3(0.55, 0, 2.52), 0, false);
  // Escritorio oscuro pegado a la pared derecha con cajonera a la derecha mirando hacia la sala (fiel a foto 4)
  desks.MESA_C = buildWorkDesk(
    'MESA_C',
    'C',
    new THREE.Vector3(4.38, 0, 0.22),
    -Math.PI / 2,
    true
  );

  // -------------------------------------------------------------------------
  // 8. CARTELES 3D DE ZONAS DEL SEMÁFORO EN EL ESPACIO
  // -------------------------------------------------------------------------
  const makeZoneBanner = (
    title: string,
    sub: string,
    bg: string,
    border: string,
    pos: THREE.Vector3
  ) => {
    const tex = createLabelTexture(title, sub, bg, border, '#ffffff', 512, 136);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
    sprite.position.copy(pos);
    sprite.scale.set(2.15, 0.56, 1);
    scene.add(sprite);
    return sprite;
  };

  // Franja de piso plana para Zona Amarilla (nunca tapa las cajas centrales!)
  const yellowFloorTex = createLabelTexture(
    'ZONA AMARILLA · EN TRÁNSITO',
    '8 cajas centrales (2020–2026 + ! RARAS)',
    'rgba(161, 98, 7, 0.95)',
    '#fde047',
    '#ffffff',
    640,
    120
  );
  const yellowFloorBanner = new THREE.Mesh(
    new THREE.PlaneGeometry(2.8, 0.52),
    new THREE.MeshBasicMaterial({ map: yellowFloorTex, transparent: true })
  );
  yellowFloorBanner.rotation.x = -Math.PI / 2;
  yellowFloorBanner.position.set(-0.45, 0.015, 1.18);
  scene.add(yellowFloorBanner);

  const zoneBanners = {
    red: makeZoneBanner(
      'ZONA ROJA · SIN AUDITAR',
      'Cajas del piso y estantes viejos',
      'rgba(185, 28, 28, 0.92)',
      '#fca5a5',
      new THREE.Vector3(1.55, 1.38, -3.55)
    ),
    yellow: yellowFloorBanner,
    green: makeZoneBanner(
      'ZONA VERDE · AUDITADO Y SELLADO',
      'Cubículos limpios (prohibido Rojo directo)',
      'rgba(21, 128, 61, 0.92)',
      '#86efac',
      new THREE.Vector3(-1.82, 2.84, -3.72)
    )
  };
  zoneBanners.red.scale.set(1.65, 0.42, 1);
  zoneBanners.green.scale.set(1.85, 0.44, 1);
  zoneBanners.red.visible = false;
  zoneBanners.yellow.visible = false;
  zoneBanners.green.visible = false;

  // -------------------------------------------------------------------------
  // 9. 3 AVATARES DEL EQUIPO (ORLANDO A, FELIX B, JOSÉ C) — En pasillos despejados
  // -------------------------------------------------------------------------
  const initialAvatarPos: Record<RoleId, THREE.Vector3> = {
    A: new THREE.Vector3(-3.2, 0, -1.55),
    B: new THREE.Vector3(-0.45, 0, 1.48),
    C: new THREE.Vector3(2.25, 0, -1.55)
  };

  for (const roleId of ['A', 'B', 'C'] as RoleId[]) {
    const info = ROLES[roleId];
    const g = new THREE.Group();
    g.position.copy(initialAvatarPos[roleId]);
    scene.add(g);

    const bodyGroup = new THREE.Group();
    g.add(bodyGroup);

    const shirtMat = new THREE.MeshStandardMaterial({ color: info.colorHex, roughness: 0.55 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.75 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xe6b894, roughness: 0.65 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x1f1916, roughness: 0.8 });

    // Piernas
    for (const lx of [-0.1, 0.1]) {
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.52, 6, 10), pantsMat);
      leg.position.set(lx, 0.36, 0);
      leg.castShadow = true;
      bodyGroup.add(leg);
    }

    // Torso (polo/chaleco del color del rol)
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.42, 8, 12), shirtMat);
    torso.position.set(0, 0.98, 0);
    torso.castShadow = true;
    bodyGroup.add(torso);

    // Brazos
    for (const ax of [-0.25, 0.25]) {
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.36, 6, 10), shirtMat);
      arm.position.set(ax, 0.96, 0);
      arm.rotation.z = ax < 0 ? 0.14 : -0.14;
      bodyGroup.add(arm);
    }

    // Cabeza + cabello
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.155, 16, 14), skinMat);
    head.position.set(0, 1.44, 0);
    head.castShadow = true;
    bodyGroup.add(head);

    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
      hairMat
    );
    hair.position.set(0, 1.46, -0.01);
    bodyGroup.add(hair);

    // Caja clicable de respaldo sobre el avatar (orienta al jugador si hace clic en un personaje)
    const avatarHit = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.28, 1.65, 10),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    avatarHit.position.set(0, 0.85, 0);
    avatarHit.userData = {
      interactiveType: 'AVATAR',
      id: `AVATAR_${roleId}`,
      roleId
    } satisfies InteractiveUserData;
    bodyGroup.add(avatarHit);
    fallbackHitMeshes.push(avatarHit);

    // Anillo luminoso en el piso para indicar quién tiene el turno activo
    const haloMat = new THREE.MeshBasicMaterial({
      color: info.colorHex,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide
    });
    const haloMesh = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.46, 28), haloMat);
    haloMesh.rotation.x = -Math.PI / 2;
    haloMesh.position.set(0, 0.018, 0);
    g.add(haloMesh);

    // Cartel compacto sobre la cabeza (sin sobrecarga de texto)
    const nameTex = createLabelTexture(
      `${roleId} · ${info.shortName}`,
      '',
      info.colorHex,
      '#ffffff',
      '#ffffff',
      300,
      82
    );
    const nameSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTex, transparent: true }));
    nameSprite.position.set(0, 1.82, 0);
    nameSprite.scale.set(0.6, 0.165, 1);
    g.add(nameSprite);

    avatars[roleId] = {
      role: roleId,
      group: g,
      bodyGroup,
      nameSprite,
      haloMesh,
      haloMat,
      targetPos: initialAvatarPos[roleId].clone(),
      waypoints: []
    };
  }

  // -------------------------------------------------------------------------
  // 10. MARCADOR PERMANENTE 3D DE OBJETIVO (Flecha/baliza flotante + anillo)
  // -------------------------------------------------------------------------
  const beaconGroup = new THREE.Group();
  beaconGroup.visible = false;
  scene.add(beaconGroup);

  const arrowGroup = new THREE.Group();
  beaconGroup.add(arrowGroup);

  const arrowMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0xfacc15,
    emissiveIntensity: 0.72,
    roughness: 0.25,
    metalness: 0.15
  });

  // Punta cónica invertida apuntando directo al objetivo
  const coneMesh = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.28, 4), arrowMat);
  coneMesh.rotation.x = Math.PI;
  coneMesh.position.set(0, 0.14, 0);
  arrowGroup.add(coneMesh);

  // Corona diamante brillante encima
  const capMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.1, 0), arrowMat);
  capMesh.position.set(0, 0.36, 0);
  arrowGroup.add(capMesh);

  // Anillo pulsante en la superficie del objetivo
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const ringMesh = new THREE.Mesh(new THREE.RingGeometry(0.24, 0.34, 32), ringMat);
  ringMesh.rotation.x = -Math.PI / 2;
  beaconGroup.add(ringMesh);

  // Haz vertical translúcido muy suave que ayuda a ubicar el marcador desde 1ª, 3ª y 4ª persona
  const beaconBeamMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const beamMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.12, 1.35, 16, 1, true), beaconBeamMat);
  beamMesh.position.set(0, 0.68, 0);
  beaconGroup.add(beamMesh);

  const beacon: ObjectiveBeaconVisual = {
    group: beaconGroup,
    arrowGroup,
    arrowMat,
    ringMesh,
    ringMat,
    beamMesh,
    beamMat: beaconBeamMat,
    worldPos: new THREE.Vector3(),
    orientation: 'TOP',
    colorHex: '#facc15'
  };

  // Resolver anclas para animaciones y marcador 3D entre contenedores
  const getAnchorPosition = (id: string): THREE.Vector3 => {
    if (redBoxes[id]) return redBoxes[id].worldCenter.clone();
    if (cubicles[id]) return cubicles[id].worldCenter.clone();
    if (yellowBoxes[id as YellowBoxKey]) return yellowBoxes[id as YellowBoxKey].worldCenter.clone();
    if (id.startsWith('RED_')) {
      const code = id.replace('RED_', '').replace('_', '-');
      if (cubicles[code]) return cubicles[code].worldCenter.clone();
    }
    if (id.startsWith('YELLOW_')) {
      const key = id.replace('YELLOW_', '') as YellowBoxKey;
      if (yellowBoxes[key]) return yellowBoxes[key].worldCenter.clone();
    }
    if (id === 'MESA_A' || id === 'MESA_B' || id === 'MESA_C') {
      return desks[id].worldCenter.clone();
    }
    const padMatch = /^(MESA_[ABC])_T([1-4])$/.exec(id);
    if (padMatch) {
      const deskId = padMatch[1] as DeskId;
      const turno = Number(padMatch[2]) as TurnoId;
      return desks[deskId].turnoPads[turno].worldPos.clone();
    }
    const mesMatch = /^(MESA_[ABC])_MES$/.exec(id);
    if (mesMatch) {
      const deskId = mesMatch[1] as DeskId;
      const wp = new THREE.Vector3();
      desks[deskId].monthRackMesh.getWorldPosition(wp);
      wp.y += 0.12;
      return wp;
    }
    return new THREE.Vector3(0, 0.9, 0);
  };

  return {
    cubicles,
    redBoxes,
    yellowBoxes,
    desks,
    avatars,
    beacon,
    interactiveMeshes,
    fallbackHitMeshes,
    zoneBanners,
    whiteboard: {
      canvas: wbCanvas,
      texture: wbTex
    },
    getAnchorPosition
  };
}
