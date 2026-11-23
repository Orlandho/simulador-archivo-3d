import * as THREE from 'three';
import { ROLES } from '../game/constants';
import type { RoleId } from '../game/types';
import type { InteractiveUserData } from './RoomBuilder';
import { createContactShadowTexture, createLabelTexture, createPostItTexture } from './Textures';

export type HeldVisualMode = 'none' | 'sheet' | 'stack' | 'postit' | 'cardstock' | 'tape';

export interface AvatarVisual {
  role: RoleId;
  group: THREE.Group;
  bodyGroup: THREE.Group;
  torsoPivot: THREE.Group;
  headGroup: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftForearmPivot: THREE.Group;
  rightForearmPivot: THREE.Group;
  leftHand: THREE.Group;
  rightHand: THREE.Group;
  heldItemGroup: THREE.Group;
  heldSingleSheet: THREE.Mesh;
  heldStackMesh: THREE.Mesh;
  heldStackCardstock: THREE.Mesh;
  heldStackCardstockMat: THREE.MeshStandardMaterial;
  heldCardstockSheet: THREE.Mesh;
  heldCardstockSheetMat: THREE.MeshStandardMaterial;
  heldPostItMesh: THREE.Mesh;
  heldTapeMesh: THREE.Mesh;
  heldTapeMat: THREE.MeshStandardMaterial;
  nameSprite: THREE.Sprite;
  haloMesh: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  targetPos: THREE.Vector3;
  waypoints: THREE.Vector3[];
  walkPhase: number;
  holdingMode: HeldVisualMode;
  heldAccentHex: string | null;
}

export interface CharacterAppearance {
  skinHex: number;
  hairHex: number;
  shirtHex: number;
  pantsHex: number;
  shoeHex: number;
  hasGlasses: boolean;
  hairStyle: 'parted' | 'textured' | 'combed';
}

export const CHARACTER_APPEARANCE: Record<RoleId, CharacterAppearance> = {
  A: {
    // Orlando Dorival
    skinHex: 0xe0ac86,
    hairHex: 0x1c1714,
    shirtHex: 0x1d4ed8,
    pantsHex: 0x1f2937,
    shoeHex: 0x262626,
    hasGlasses: false,
    hairStyle: 'parted'
  },
  B: {
    // Felix Ugarte
    skinHex: 0xd69d76,
    hairHex: 0x211915,
    shirtHex: 0xb45309,
    pantsHex: 0x27272a,
    shoeHex: 0x3f2e21,
    hasGlasses: false,
    hairStyle: 'textured'
  },
  C: {
    // José Sócola (Líder)
    skinHex: 0xd29a74,
    hairHex: 0x181514,
    shirtHex: 0x5b3a8c,
    pantsHex: 0x1e293b,
    shoeHex: 0x1c1917,
    hasGlasses: true,
    hairStyle: 'combed'
  }
};

/** Construye una mano articulada realista con palma, pulgar opuesto y 4 dedos graduados */
export function buildHandWithFingers(
  side: -1 | 1,
  skinMat: THREE.MeshStandardMaterial
): THREE.Group {
  const hand = new THREE.Group();

  // Palma esculpida (eje local: +Y hacia muñeca, -Y hacia dedos, +Z frente)
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.076, 0.026), skinMat);
  palm.position.set(0, -0.038, 0);
  palm.castShadow = true;
  hand.add(palm);

  // Base redondeada de nudillos
  const knuckleBar = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.066, 8), skinMat);
  knuckleBar.rotation.z = Math.PI / 2;
  knuckleBar.position.set(0, -0.074, 0);
  hand.add(knuckleBar);

  // 4 dedos con longitudes anatómicas (índice, medio, anular, meñique)
  const fingerSpecs = [
    { x: side * -0.023, len: 0.052, r: 0.0072 }, // Índice
    { x: side * -0.008, len: 0.058, r: 0.0074 }, // Medio
    { x: side * 0.008, len: 0.052, r: 0.007 },   // Anular
    { x: side * 0.023, len: 0.042, r: 0.0062 }   // Meñique
  ];

  for (const f of fingerSpecs) {
    const fingerGroup = new THREE.Group();
    fingerGroup.position.set(f.x, -0.075, 0.002);
    // Leve curvatura natural hacia adentro (+Z)
    fingerGroup.rotation.x = -0.18;

    const proximal = new THREE.Mesh(
      new THREE.CapsuleGeometry(f.r, f.len * 0.52, 4, 6),
      skinMat
    );
    proximal.position.set(0, -f.len * 0.28, 0);
    fingerGroup.add(proximal);

    const distal = new THREE.Mesh(
      new THREE.CapsuleGeometry(f.r * 0.88, f.len * 0.36, 4, 6),
      skinMat
    );
    distal.position.set(0, -f.len * 0.72, 0.004);
    distal.rotation.x = -0.22;
    fingerGroup.add(distal);

    hand.add(fingerGroup);
  }

  // Pulgar opuesto (hacia el lado interno del cuerpo)
  const thumbPivot = new THREE.Group();
  thumbPivot.position.set(side * -0.036, -0.036, 0.012);
  thumbPivot.rotation.z = side * -0.52;
  thumbPivot.rotation.x = -0.28;

  const thumbMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.0082, 0.034, 4, 6), skinMat);
  thumbMesh.position.set(0, -0.02, 0);
  thumbPivot.add(thumbMesh);
  hand.add(thumbPivot);

  return hand;
}

/** Construye un personaje humano creíble con torso articulado, ojos, rasgos faciales, ropa, manos y 5 dedos */
export function buildHumanAvatar(
  roleId: RoleId,
  initialPos: THREE.Vector3,
  scene: THREE.Scene,
  fallbackHitMeshes: THREE.Object3D[]
): AvatarVisual {
  const info = ROLES[roleId];
  const app = CHARACTER_APPEARANCE[roleId];

  const g = new THREE.Group();
  g.position.copy(initialPos);
  scene.add(g);

  const bodyGroup = new THREE.Group();
  g.add(bodyGroup);

  const skinMat = new THREE.MeshStandardMaterial({ color: app.skinHex, roughness: 0.62 });
  const hairMat = new THREE.MeshStandardMaterial({ color: app.hairHex, roughness: 0.82 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: app.shirtHex, roughness: 0.64 });
  const collarMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(app.shirtHex).multiplyScalar(0.84),
    roughness: 0.6
  });
  const pantsMat = new THREE.MeshStandardMaterial({ color: app.pantsHex, roughness: 0.78 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: app.shoeHex, roughness: 0.55 });
  const soleMat = new THREE.MeshStandardMaterial({ color: 0xe7e5e4, roughness: 0.75 });
  const beltMat = new THREE.MeshStandardMaterial({ color: 0x261d17, roughness: 0.45 });
  const buckleMat = new THREE.MeshStandardMaterial({ color: 0xd4d4d8, roughness: 0.25, metalness: 0.75 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 });
  const irisMat = new THREE.MeshStandardMaterial({ color: 0x3b2618, roughness: 0.2 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x09090b, roughness: 0.1 });

  // Sombra suave de contacto bajo los pies
  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.72, 0.72),
    new THREE.MeshBasicMaterial({
      map: createContactShadowTexture(),
      transparent: true,
      depthWrite: false
    })
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.008;
  g.add(contactShadow);

  // -------------------------------------------------------------------------
  // PIERNAS Y CALZADO (pivotes en cadera y = 0.76)
  // -------------------------------------------------------------------------
  const buildLeg = (side: -1 | 1): THREE.Group => {
    const legPivot = new THREE.Group();
    legPivot.position.set(side * 0.098, 0.76, 0);

    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.3, 6, 12), pantsMat);
    thigh.position.set(0, -0.18, 0);
    thigh.castShadow = true;
    legPivot.add(thigh);

    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.3, 6, 12), pantsMat);
    shin.position.set(0, -0.5, 0);
    shin.castShadow = true;
    legPivot.add(shin);

    const shoeUpper = new THREE.Mesh(new THREE.BoxGeometry(0.106, 0.062, 0.16), shoeMat);
    shoeUpper.position.set(0, -0.712, 0.012);
    shoeUpper.castShadow = true;
    legPivot.add(shoeUpper);

    const toeCap = new THREE.Mesh(new THREE.SphereGeometry(0.054, 12, 10), shoeMat);
    toeCap.scale.set(0.98, 0.58, 1.15);
    toeCap.position.set(0, -0.714, 0.09);
    legPivot.add(toeCap);

    const shoeSole = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.022, 0.215), soleMat);
    shoeSole.position.set(0, -0.748, 0.032);
    legPivot.add(shoeSole);

    return legPivot;
  };

  const leftLegPivot = buildLeg(-1);
  const rightLegPivot = buildLeg(1);
  bodyGroup.add(leftLegPivot, rightLegPivot);

  // -------------------------------------------------------------------------
  // PELVIS Y CINTURÓN FIJOS EN CADERA + TORSO ARTICULADO (torsoPivot en y = 0.85)
  // -------------------------------------------------------------------------
  const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(0.156, 0.152, 0.15, 16), pantsMat);
  pelvis.scale.set(1.06, 1, 0.65);
  pelvis.position.set(0, 0.79, 0);
  pelvis.castShadow = true;
  bodyGroup.add(pelvis);

  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.161, 0.161, 0.036, 16), beltMat);
  belt.scale.set(1.06, 1, 0.66);
  belt.position.set(0, 0.86, 0);
  bodyGroup.add(belt);

  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.038, 0.016), buckleMat);
  buckle.position.set(0, 0.86, 0.105);
  bodyGroup.add(buckle);

  const torsoPivot = new THREE.Group();
  torsoPivot.position.set(0, 0.85, 0);
  bodyGroup.add(torsoPivot);

  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.156, 0.44, 16), shirtMat);
  torso.scale.set(1.06, 1, 0.64);
  torso.position.set(0, 0.24, 0);
  torso.castShadow = true;
  torsoPivot.add(torso);

  const shoulders = new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.28, 8, 12), shirtMat);
  shoulders.rotation.z = Math.PI / 2;
  shoulders.scale.set(1, 1, 0.78);
  shoulders.position.set(0, 0.435, 0);
  shoulders.castShadow = true;
  torsoPivot.add(shoulders);

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.088, 0.048, 14), collarMat);
  collar.position.set(0, 0.485, 0);
  torsoPivot.add(collar);

  const placket = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.14, 0.014), collarMat);
  placket.position.set(0, 0.38, 0.116);
  torsoPivot.add(placket);

  const lanyardStrap = new THREE.Mesh(
    new THREE.TorusGeometry(0.095, 0.007, 6, 16, Math.PI),
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7 })
  );
  lanyardStrap.position.set(0, 0.42, 0.072);
  lanyardStrap.rotation.x = 0.42;
  lanyardStrap.rotation.z = Math.PI;
  torsoPivot.add(lanyardStrap);

  const badgeCard = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.084, 0.008), whiteMat);
  badgeCard.position.set(0, 0.26, 0.124);
  torsoPivot.add(badgeCard);
  const badgeBand = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.022, 0.009), shirtMat);
  badgeBand.position.set(0, 0.29, 0.125);
  torsoPivot.add(badgeBand);

  // -------------------------------------------------------------------------
  // CUELLO, CABEZA, OREJAS, OJOS DETALLADOS, CEJAS, NARIZ Y CABELLO
  // -------------------------------------------------------------------------
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.062, 0.09, 12), skinMat);
  neck.position.set(0, 0.535, 0);
  torsoPivot.add(neck);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.675, 0);
  torsoPivot.add(headGroup);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.132, 20, 18), skinMat);
  cranium.scale.set(0.94, 1.08, 0.98);
  cranium.castShadow = true;
  headGroup.add(cranium);

  for (const side of [-1, 1] as const) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), skinMat);
    ear.scale.set(0.45, 1.1, 0.72);
    ear.position.set(side * 0.124, -0.005, -0.008);
    headGroup.add(ear);
  }

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.017, 0.038, 8), skinMat);
  nose.rotation.x = Math.PI / 2;
  nose.position.set(0, -0.012, 0.132);
  headGroup.add(nose);

  for (const side of [-1, 1] as const) {
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(side * 0.044, 0.016, 0.114);

    const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.019, 12, 10), whiteMat);
    sclera.scale.set(1.08, 0.9, 0.62);
    eyeGroup.add(sclera);

    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.0115, 10, 8), irisMat);
    iris.scale.set(1, 1, 0.45);
    iris.position.set(0, 0, 0.009);
    eyeGroup.add(iris);

    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.0065, 8, 8), pupilMat);
    pupil.scale.set(1, 1, 0.4);
    pupil.position.set(0, 0, 0.0125);
    eyeGroup.add(pupil);

    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.0028, 6, 6), whiteMat);
    glint.position.set(0.004, 0.004, 0.0145);
    eyeGroup.add(glint);

    headGroup.add(eyeGroup);

    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.009, 0.012), hairMat);
    brow.position.set(side * 0.044, 0.044, 0.12);
    brow.rotation.z = side * -0.08;
    headGroup.add(brow);
  }

  const mouth = new THREE.Mesh(
    new THREE.BoxGeometry(0.042, 0.006, 0.008),
    new THREE.MeshStandardMaterial({ color: 0x9a5b48, roughness: 0.7 })
  );
  mouth.position.set(0, -0.056, 0.12);
  headGroup.add(mouth);

  if (app.hasGlasses) {
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x1c1917, roughness: 0.3, metalness: 0.5 });
    for (const side of [-1, 1] as const) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.0038, 6, 16), frameMat);
      rim.position.set(side * 0.044, 0.015, 0.132);
      headGroup.add(rim);
      const temple = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.004, 0.12), frameMat);
      temple.position.set(side * 0.078, 0.018, 0.072);
      headGroup.add(temple);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.004, 0.005), frameMat);
    bridge.position.set(0, 0.018, 0.133);
    headGroup.add(bridge);
  }

  const hairCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.138, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.43),
    hairMat
  );
  hairCap.scale.set(0.96, 1.07, 1.01);
  hairCap.position.set(0, 0.018, -0.012);
  headGroup.add(hairCap);

  const hairBackDome = new THREE.Mesh(new THREE.SphereGeometry(0.131, 18, 14), hairMat);
  hairBackDome.scale.set(0.94, 0.95, 0.78);
  hairBackDome.position.set(0, 0.002, -0.038);
  headGroup.add(hairBackDome);

  for (const side of [-1, 1] as const) {
    const sideburn = new THREE.Mesh(new THREE.CapsuleGeometry(0.013, 0.036, 4, 8), hairMat);
    sideburn.position.set(side * 0.118, 0.022, 0.012);
    headGroup.add(sideburn);
  }

  if (app.hairStyle === 'parted') {
    const sweep = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.095, 6, 10), hairMat);
    sweep.rotation.z = Math.PI / 2 - 0.14;
    sweep.position.set(0.012, 0.112, 0.048);
    headGroup.add(sweep);
  } else if (app.hairStyle === 'textured') {
    for (const bx of [-0.045, 0, 0.045]) {
      const curl = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 8), hairMat);
      curl.scale.set(1.05, 0.8, 0.92);
      curl.position.set(bx, 0.116, 0.048);
      headGroup.add(curl);
    }
  } else {
    const comb = new THREE.Mesh(new THREE.CapsuleGeometry(0.021, 0.105, 6, 10), hairMat);
    comb.rotation.z = Math.PI / 2;
    comb.position.set(0, 0.118, 0.036);
    headGroup.add(comb);
  }

  // -------------------------------------------------------------------------
  // BRAZOS ARTICULADOS, ANTEBRAZOS, MANOS Y 5 DEDOS POR MANO
  // -------------------------------------------------------------------------
  const buildArm = (side: -1 | 1) => {
    const armPivot = new THREE.Group();
    armPivot.position.set(side * 0.23, 0.425, 0);

    const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.12, 6, 10), shirtMat);
    sleeve.position.set(0, -0.08, 0);
    sleeve.castShadow = true;
    armPivot.add(sleeve);

    const upperSkin = new THREE.Mesh(new THREE.CapsuleGeometry(0.044, 0.11, 6, 10), skinMat);
    upperSkin.position.set(0, -0.2, 0);
    upperSkin.castShadow = true;
    armPivot.add(upperSkin);

    const forearmPivot = new THREE.Group();
    forearmPivot.position.set(0, -0.275, 0);
    armPivot.add(forearmPivot);

    const elbowJoint = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 8), skinMat);
    forearmPivot.add(elbowJoint);

    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.038, 0.19, 6, 10), skinMat);
    forearm.position.set(0, -0.12, 0);
    forearm.castShadow = true;
    forearmPivot.add(forearm);

    const hand = buildHandWithFingers(side, skinMat);
    hand.position.set(0, -0.23, 0);
    forearmPivot.add(hand);

    return { armPivot, forearmPivot, hand };
  };

  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);
  torsoPivot.add(leftArm.armPivot, rightArm.armPivot);

  // -------------------------------------------------------------------------
  // ELEMENTOS FÍSICOS SOSTENIDOS ENTRE LAS MANOS (siguen la posición real de ambas palmas)
  // -------------------------------------------------------------------------
  const heldItemGroup = new THREE.Group();
  heldItemGroup.position.set(0, 0.14, 0.34);
  torsoPivot.add(heldItemGroup);

  const heldSingleSheet = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.012, 0.31),
    new THREE.MeshStandardMaterial({ color: 0xfbfaf6, roughness: 0.72 })
  );
  heldSingleSheet.rotation.x = 0.18;
  heldSingleSheet.visible = false;
  heldSingleSheet.castShadow = true;
  heldItemGroup.add(heldSingleSheet);

  const heldStackMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.26, 0.1, 0.32),
    new THREE.MeshStandardMaterial({ color: 0xf4f2eb, roughness: 0.78 })
  );
  heldStackMesh.rotation.x = 0.1;
  heldStackMesh.visible = false;
  heldStackMesh.castShadow = true;
  heldItemGroup.add(heldStackMesh);

  // Separador de cartulina visible sobre el bloque al sellar un turno en Verde
  const heldStackCardstockMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.5 });
  const heldStackCardstock = new THREE.Mesh(
    new THREE.BoxGeometry(0.27, 0.014, 0.33),
    heldStackCardstockMat
  );
  heldStackCardstock.position.set(0, 0.056, 0);
  heldStackCardstock.visible = false;
  heldStackMesh.add(heldStackCardstock);

  // Cartulina individual al colocar separador en mesa
  const heldCardstockSheetMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.45 });
  const heldCardstockSheet = new THREE.Mesh(
    new THREE.BoxGeometry(0.26, 0.014, 0.32),
    heldCardstockSheetMat
  );
  heldCardstockSheet.rotation.x = 0.16;
  heldCardstockSheet.visible = false;
  heldItemGroup.add(heldCardstockSheet);

  // Post-it rojo "POSIBLE DUP." sostenido en mano derecha
  const postItFaceMat = new THREE.MeshBasicMaterial({ map: createPostItTexture() });
  const postItEdgeMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.55 });
  const heldPostItMesh = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.01, 0.11), [
    postItEdgeMat,
    postItEdgeMat,
    postItFaceMat,
    postItEdgeMat,
    postItEdgeMat,
    postItEdgeMat
  ]);
  heldPostItMesh.position.set(0.06, 0.02, 0.02);
  heldPostItMesh.visible = false;
  heldItemGroup.add(heldPostItMesh);

  // Rollo de cinta de color del Semáforo (Paso 0)
  const heldTapeMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45 });
  const heldTapeMesh = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.016, 8, 18), heldTapeMat);
  heldTapeMesh.position.set(0.07, 0.01, 0.02);
  heldTapeMesh.visible = false;
  heldItemGroup.add(heldTapeMesh);

  // Hitbox de respaldo clicable (nunca bloquea cajas ni cubículos detrás)
  const avatarHit = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.28, 1.68, 10),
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

  // Anillo discreto en el piso para indicar quién tiene el turno activo
  const haloMat = new THREE.MeshBasicMaterial({
    color: info.colorHex,
    transparent: true,
    opacity: 0.75,
    side: THREE.DoubleSide
  });
  const haloMesh = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.42, 32), haloMat);
  haloMesh.rotation.x = -Math.PI / 2;
  haloMesh.position.set(0, 0.016, 0);
  g.add(haloMesh);

  // Etiqueta limpia y compacta sobre la cabeza
  const nameTex = createLabelTexture(
    `${roleId} · ${info.shortName}`,
    '',
    'rgba(28, 25, 23, 0.88)',
    info.colorHex,
    '#fafaf9',
    280,
    76
  );
  const nameSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTex, transparent: true }));
  nameSprite.position.set(0, 1.84, 0);
  nameSprite.scale.set(0.56, 0.152, 1);
  g.add(nameSprite);

  return {
    role: roleId,
    group: g,
    bodyGroup,
    torsoPivot,
    headGroup,
    leftLegPivot,
    rightLegPivot,
    leftArmPivot: leftArm.armPivot,
    rightArmPivot: rightArm.armPivot,
    leftForearmPivot: leftArm.forearmPivot,
    rightForearmPivot: rightArm.forearmPivot,
    leftHand: leftArm.hand,
    rightHand: rightArm.hand,
    heldItemGroup,
    heldSingleSheet,
    heldStackMesh,
    heldStackCardstock,
    heldStackCardstockMat,
    heldCardstockSheet,
    heldCardstockSheetMat,
    heldPostItMesh,
    heldTapeMesh,
    heldTapeMat,
    nameSprite,
    haloMesh,
    haloMat,
    targetPos: initialPos.clone(),
    waypoints: [],
    walkPhase: 0,
    holdingMode: 'none',
    heldAccentHex: null
  };
}
