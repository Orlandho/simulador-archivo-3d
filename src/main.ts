import './style.css';
import {
  clampSheetCount,
  DEFAULT_SHEET_COUNT,
  DESK_BY_ROLE,
  RARAS_REVIEW_CUBICLE,
  ROLES,
  TURNOS
} from './game/constants';
import { ArchiveGameEngine } from './game/engine';
import type { ActionResult, SemaforoTarget, TurnoId, YellowBoxKey } from './game/types';
import { AudioFx } from './scene/AudioFx';
import type { InteractiveUserData } from './scene/RoomBuilder';
import {
  SceneManager,
  type CameraPovMode,
  type ChoreographyRequest,
  type GraphicsQuality
} from './scene/SceneManager';
import { HudController, type UserSettings } from './ui/HudController';

const SETTINGS_STORAGE_KEY = 'simulador3d.settings.v1';

const DEFAULT_SETTINGS: UserSettings = {
  sheetCount: DEFAULT_SHEET_COUNT,
  graphicsQuality: 'standard',
  defaultPov: '3rd',
  idleHintMs: 3000,
  muted: false
};

function loadSettings(): UserSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<UserSettings>;
    const sheetCount =
      typeof parsed.sheetCount === 'number'
        ? clampSheetCount(parsed.sheetCount)
        : DEFAULT_SETTINGS.sheetCount;
    const graphicsQuality: GraphicsQuality =
      parsed.graphicsQuality === 'low' ||
      parsed.graphicsQuality === 'standard' ||
      parsed.graphicsQuality === 'high'
        ? parsed.graphicsQuality
        : DEFAULT_SETTINGS.graphicsQuality;
    const defaultPov: CameraPovMode =
      parsed.defaultPov === '1st' || parsed.defaultPov === '3rd' || parsed.defaultPov === '4th'
        ? parsed.defaultPov
        : DEFAULT_SETTINGS.defaultPov;
    const idleHintMs: 3000 | 5000 | 0 =
      parsed.idleHintMs === 0 || parsed.idleHintMs === 3000 || parsed.idleHintMs === 5000
        ? parsed.idleHintMs
        : DEFAULT_SETTINGS.idleHintMs;
    const muted = typeof parsed.muted === 'boolean' ? parsed.muted : DEFAULT_SETTINGS.muted;
    return { sheetCount, graphicsQuality, defaultPov, idleHintMs, muted };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(settings: UserSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Almacenamiento local no disponible en algunos entornos restringidos
  }
}

const initialSettings = loadSettings();
const engine = new ArchiveGameEngine(202611, initialSettings.sheetCount);
const audio = new AudioFx();
audio.muted = initialSettings.muted;

const viewport = document.getElementById('viewport-3d')!;

function applyResult(
  res: ActionResult,
  allowAutoFocus = true,
  choreography: ChoreographyRequest | null = null,
  forceToast = false
): void {
  const prevPhase = sceneManager.getLastSyncedPhase();
  const curState = engine.getState();
  const phaseChanged = prevPhase !== null && prevPhase !== curState.phase;

  if (res.ok) {
    if (res.tone === 'timsort') audio.playTimsort();
    else if (res.tone === 'info') audio.playPick();
    else audio.playSuccess();
  } else {
    audio.playError();
    sceneManager.triggerBeaconFlare();
  }

  hud.showToast(res, forceToast || phaseChanged);
  hud.render(engine);
  sceneManager.syncFromEngine(engine, allowAutoFocus && res.ok, false, res.ok ? choreography : null);
}

// =========================================================================
// ACCIONES INTERACTIVAS CON COREOGRAFÍA FÍSICA REALISTA (CAMINAR -> AGARRAR / DEPOSITAR)
// =========================================================================

function runTagSemaforo(target: SemaforoTarget): void {
  const actorRole = engine.getState().activeRole;
  const targetId = target === 'ROJO' ? 'CAJA_PISO_1' : target === 'AMARILLO' ? '2021' : 'E3-F2';
  const accentHex = target === 'ROJO' ? '#dc2626' : target === 'AMARILLO' ? '#eab308' : '#16a34a';
  const res = engine.tagSemaforoZone(target);
  applyResult(res, true, {
    kind: 'TAG_SEMAFORO',
    actorRole,
    targetId,
    heldMode: 'tape',
    accentHex
  });
}

function runPickRedSource(sourceId: string): void {
  const actorRole = engine.getState().activeRole;
  const srcBefore = engine.getState().redSources[sourceId];
  const targetId = srcBefore?.cubicleCode ?? sourceId;
  const res = engine.pickFromRedSource(sourceId);
  if (!res.ok) {
    applyResult(res, false, null);
    return;
  }

  const hand = engine.getState().mapHand;
  let heldMode: 'sheet' | 'stack' = 'sheet';
  let sheetTitle = '';
  let sheetSubtitle = '';
  let accentHex: string | null = '#292524';

  if (hand.kind === 'SINGLE_SHEET') {
    const s = engine.getState().sheets[hand.sheetId];
    sheetTitle = s.yearDisplay;
    sheetSubtitle = `FOLIO #${String(s.folioNumber).padStart(3, '0')}`;
    accentHex = s.isRare ? '#ea580c' : '#292524';
  } else if (hand.kind === 'TIMSORT_BLOCK') {
    if (hand.intruderIds.length > 0) {
      const intr = engine.getState().sheets[hand.intruderIds[0]];
      heldMode = 'sheet';
      sheetTitle = intr.yearDisplay;
      sheetSubtitle = `COLADO #${String(intr.folioNumber).padStart(3, '0')}`;
      accentHex = '#0f766e';
    } else {
      heldMode = 'stack';
      sheetTitle = String(hand.majorityYear);
      sheetSubtitle = `TIMSORT ×${hand.bulkSheetIds.length}`;
      accentHex = '#0f766e';
    }
  }

  applyResult(res, true, {
    kind: 'PICK_MAP',
    actorRole,
    targetId,
    heldMode,
    accentHex,
    sheetTitle,
    sheetSubtitle
  });
}

function runDepositYellow(key: YellowBoxKey): void {
  const before = engine.getState();
  const actorRole = before.activeRole;
  const hand = before.mapHand;
  let heldMode: 'sheet' | 'stack' = 'sheet';
  let movedCount = 1;
  let sheetTitle = key === 'RARAS' ? '! RARAS' : key;
  let sheetSubtitle = 'FOLIO';
  let accentHex: string | null = key === 'RARAS' ? '#ea580c' : '#292524';

  if (hand.kind === 'SINGLE_SHEET') {
    const s = before.sheets[hand.sheetId];
    sheetTitle = s.yearDisplay;
    sheetSubtitle = `FOLIO #${String(s.folioNumber).padStart(3, '0')}`;
  } else if (hand.kind === 'TIMSORT_BLOCK') {
    const idx = hand.extractedIntruderIds.length;
    if (idx < hand.intruderIds.length) {
      const intr = before.sheets[hand.intruderIds[idx]];
      heldMode = 'sheet';
      movedCount = 1;
      sheetTitle = intr.yearDisplay;
      sheetSubtitle = `COLADO #${String(intr.folioNumber).padStart(3, '0')}`;
      accentHex = '#0f766e';
    } else {
      heldMode = 'stack';
      movedCount = hand.bulkSheetIds.length;
      sheetTitle = String(hand.majorityYear);
      sheetSubtitle = `TIMSORT ×${movedCount}`;
      accentHex = '#0f766e';
    }
  }

  const res = engine.depositMapToYellowBox(key);
  const phaseChanged = engine.getState().phase !== 'PASO_1A_MAP';
  applyResult(
    res,
    true,
    res.ok && !phaseChanged
      ? {
          kind: 'DEPOSIT_YELLOW',
          actorRole,
          targetId: key,
          heldMode,
          accentHex,
          sheetTitle,
          sheetSubtitle,
          deferredTargetId: key,
          deferredCount: movedCount
        }
      : null
  );
}

function runReduceTurno(turno: TurnoId): void {
  const actorRole = engine.getState().activeRole;
  const deskId = DESK_BY_ROLE[actorRole];
  const prompt = engine.getCurrentReducePrompt(deskId);
  const tInfo = TURNOS[turno];
  const res = engine.reduceSortByTurno(turno);
  applyResult(
    res,
    true,
    res.ok
      ? {
          kind: 'REDUCE_TURNO',
          actorRole,
          targetId: `${deskId}_T${turno}`,
          heldMode: 'sheet',
          accentHex: tInfo.colorHex,
          sheetTitle: prompt ? String(prompt.year) : '',
          sheetSubtitle: tInfo.shortLabel
        }
      : null
  );
}

function runReduceMonth(): void {
  const actorRole = engine.getState().activeRole;
  const deskId = DESK_BY_ROLE[actorRole];
  const prompt = engine.getCurrentReducePrompt(deskId);
  const tInfo = prompt?.activeTurno ? TURNOS[prompt.activeTurno] : null;
  const res = engine.reduceSplitByMonth();
  applyResult(
    res,
    true,
    res.ok
      ? {
          kind: 'REDUCE_MES',
          actorRole,
          targetId: `${deskId}_MES`,
          heldMode: 'stack',
          accentHex: tInfo?.colorHex ?? null
        }
      : null
  );
}

function runResolveDuplicate(action: 'FLAG_POST_IT' | 'DISCARD_ONE' | 'MERGE'): void {
  const actorRole = engine.getState().activeRole;
  const deskId = DESK_BY_ROLE[actorRole];
  const res = engine.resolveDuplicateAction(action);
  applyResult(
    res,
    false,
    res.ok && action === 'FLAG_POST_IT'
      ? {
          kind: 'APPLY_POST_IT',
          actorRole,
          targetId: `${deskId}_MES`,
          heldMode: 'postit',
          accentHex: '#dc2626'
        }
      : null
  );
}

function runAddCardstock(): void {
  const actorRole = engine.getState().activeRole;
  const deskId = DESK_BY_ROLE[actorRole];
  const prompt = engine.getCurrentReducePrompt(deskId);
  const colorHex = prompt?.activeTurno ? TURNOS[prompt.activeTurno].colorHex : '#facc15';
  const res = engine.addTurnoCardstock();
  applyResult(
    res,
    true,
    res.ok
      ? {
          kind: 'INSERT_CARDSTOCK',
          actorRole,
          targetId: `${deskId}_MES`,
          heldMode: 'cardstock',
          accentHex: colorHex
        }
      : null
  );
}

function runSealCubicle(cubicleCode: string): void {
  const actorRole = engine.getState().activeRole;
  const prompt = engine.getCurrentReducePrompt(DESK_BY_ROLE[actorRole]);
  const colorHex = prompt?.activeTurno ? TURNOS[prompt.activeTurno].colorHex : '#16a34a';
  const res = engine.sealBundleInGreenCubicle(cubicleCode);
  applyResult(
    res,
    true,
    res.ok
      ? {
          kind: 'SEAL_CUBICLE',
          actorRole,
          targetId: cubicleCode,
          heldMode: 'stack',
          accentHex: colorHex
        }
      : null
  );
}

function runSealRaras(cubicleCode = RARAS_REVIEW_CUBICLE): void {
  const res = engine.sealRarasForReview(cubicleCode);
  applyResult(
    res,
    true,
    res.ok
      ? {
          kind: 'SEAL_RARAS',
          actorRole: 'C',
          targetId: cubicleCode,
          heldMode: 'stack',
          accentHex: '#d97706'
        }
      : null
  );
}

/** Traduce cualquier clic 3D (incluidos avatares y tableros) sin dejar nunca al jugador atascado */
function handle3DInteract(data: InteractiveUserData): void {
  const state = engine.getState();
  const objective = engine.getCurrentObjective();

  if (data.interactiveType === 'AVATAR') {
    const activeInfo = ROLES[state.activeRole];
    sceneManager.triggerBeaconFlare();
    hud.showToast(
      {
        ok: true,
        tone: 'info',
        feedback: `Turno de ${activeInfo.name}: ${objective.nowShort}.`,
        events: []
      },
      true
    );
    return;
  }

  // PASO 0: SEMÁFORO DE ZONAS
  if (state.phase === 'PASO_0_SEMAFORO') {
    if (data.interactiveType === 'RED_SOURCE') {
      runTagSemaforo('ROJO');
      return;
    }
    if (
      data.interactiveType === 'YELLOW_BOX' ||
      data.interactiveType === 'DESK_SURFACE' ||
      data.interactiveType === 'DESK_TURNO_PAD' ||
      data.interactiveType === 'DESK_MONTH_RACK'
    ) {
      runTagSemaforo('AMARILLO');
      return;
    }
    if (data.interactiveType === 'CUBICLE') {
      const cub = state.cubicles[data.id];
      runTagSemaforo(cub.initialEmpty ? 'VERDE' : 'ROJO');
      return;
    }
    return;
  }

  // PASO 1A: FASE MAP
  if (state.phase === 'PASO_1A_MAP') {
    if (data.interactiveType === 'RED_SOURCE') {
      runPickRedSource(data.id);
      return;
    }
    if (data.interactiveType === 'YELLOW_BOX') {
      runDepositYellow(data.id as YellowBoxKey);
      return;
    }
    if (data.interactiveType === 'CUBICLE') {
      const cub = state.cubicles[data.id];
      const redSourceId = state.redSourceOrder.find(
        (sid) =>
          state.redSources[sid].cubicleCode === data.id &&
          state.redSources[sid].sheetIds.length > 0
      );
      if (redSourceId) {
        runPickRedSource(redSourceId);
        return;
      }
      if (cub.zone === 'GREEN' && state.mapHand.kind !== 'NONE') {
        applyResult(engine.attemptDropRedIntoGreenCubicle(data.id), false, null);
        return;
      }
      sceneManager.triggerBeaconFlare();
      hud.showToast(
        {
          ok: true,
          tone: 'info',
          feedback: `Ahora: ${objective.nowShort}.`,
          events: []
        },
        true
      );
      return;
    }
    sceneManager.triggerBeaconFlare();
    hud.showToast(
      {
        ok: true,
        tone: 'info',
        feedback: `Las mesas se usan en Fase REDUCE. Ahora: ${objective.nowShort}.`,
        events: []
      },
      true
    );
    return;
  }

  // PASO 1B: FASE REDUCE
  if (state.phase === 'PASO_1B_REDUCE') {
    const activeDeskId = DESK_BY_ROLE[state.activeRole];
    if (data.interactiveType === 'DESK_TURNO_PAD' && data.turno) {
      if (data.deskId !== activeDeskId) {
        applyResult(
          {
            ok: false,
            tone: 'warning',
            feedback: `Turno de ${ROLES[state.activeRole].shortName} en ${activeDeskId.replace('_', ' ')}.`,
            events: []
          },
          false,
          null
        );
        return;
      }
      runReduceTurno(data.turno);
      return;
    }

    if (data.interactiveType === 'DESK_MONTH_RACK' || data.interactiveType === 'DESK_SURFACE') {
      if (data.deskId !== activeDeskId) {
        applyResult(
          {
            ok: false,
            tone: 'warning',
            feedback: `Ahora trabaja ${ROLES[state.activeRole].shortName} en ${activeDeskId.replace('_', ' ')}.`,
            events: []
          },
          false,
          null
        );
        return;
      }
      const prompt = engine.getCurrentReducePrompt(activeDeskId);
      if (prompt?.microStep === 'MICRO_1_TURNO') {
        sceneManager.triggerBeaconFlare();
        hud.showToast(
          {
            ok: true,
            tone: 'info',
            feedback: `Selecciona el tapete de color indicado: ${objective.nowShort}.`,
            events: []
          },
          true
        );
        return;
      }
      if (prompt?.microStep === 'MICRO_3_SELLAR') {
        if (prompt.duplicatePair.length > 0) {
          runResolveDuplicate('FLAG_POST_IT');
          return;
        }
        if (!prompt.cardstockAdded) {
          runAddCardstock();
          return;
        }
        sceneManager.triggerBeaconFlare();
        hud.showToast(
          {
            ok: true,
            tone: 'info',
            feedback: `Cartulina lista: selecciona el cubículo verde ${prompt.targetCubicleCode}.`,
            events: []
          },
          true
        );
        return;
      }
      runReduceMonth();
      return;
    }

    if (data.interactiveType === 'CUBICLE') {
      runSealCubicle(data.id);
      return;
    }

    sceneManager.triggerBeaconFlare();
    hud.showToast(
      {
        ok: true,
        tone: 'info',
        feedback: `Ahora en tu mesa: ${objective.nowShort}.`,
        events: []
      },
      true
    );
    return;
  }

  // PASO FINAL: ! RARAS
  if (state.phase === 'PASO_FINAL_RARAS') {
    if (data.interactiveType === 'CUBICLE') {
      runSealRaras(data.id);
      return;
    }
    sceneManager.triggerBeaconFlare();
    hud.showToast(
      {
        ok: true,
        tone: 'info',
        feedback: `Selecciona el cubículo ${RARAS_REVIEW_CUBICLE} en la pared izquierda para guardar ! RARAS.`,
        events: []
      },
      true
    );
  }
}

function setPovMode(mode: CameraPovMode): void {
  hud.setActivePovButton(mode);
  sceneManager.setPovMode(mode, engine);
}

function setGraphicsQuality(quality: GraphicsQuality): void {
  sceneManager.setGraphicsQuality(quality);
  hud.setGraphicsQualityUi(quality);
}

function restartWithSheetCount(sheetCount: number, newRandomSeed = false): void {
  const safeCount = clampSheetCount(sheetCount);
  const nextSeed = newRandomSeed ? Math.floor(Date.now() % 1000000) : 202611;
  currentSettings = { ...currentSettings, sheetCount: safeCount };
  saveSettings(currentSettings);
  engine.reset(nextSeed, safeCount);
  sceneManager.clearAnimations();
  sceneManager.resetAvatarsToInitial();
  hud.setSheetCountUi(safeCount);
  hud.render(engine);
  setPovMode(currentSettings.defaultPov);
  sceneManager.syncFromEngine(engine, true, true, null);
  hud.showToast(
    {
      ok: true,
      tone: 'info',
      feedback: `Partida configurada con ${engine.getProgress().total} historias clínicas.`,
      events: []
    },
    true
  );
}

let currentSettings: UserSettings = { ...initialSettings };

const hud = new HudController(
  {
    onTagSemaforo: (target) => runTagSemaforo(target),
    onPickRedSource: (sourceId) => runPickRedSource(sourceId),
    onCancelHand: () => applyResult(engine.cancelMapHand(), false, null),
    onDepositYellow: (key) => runDepositYellow(key),
    onTryRedToGreen: (code) => applyResult(engine.attemptDropRedIntoGreenCubicle(code), false, null),
    onReduceTurno: (turno) => runReduceTurno(turno),
    onReduceMonth: () => runReduceMonth(),
    onResolveDuplicate: (action) => runResolveDuplicate(action),
    onAddCardstock: () => runAddCardstock(),
    onSealCubicle: (code) => runSealCubicle(code),
    onSealRaras: () => runSealRaras(RARAS_REVIEW_CUBICLE),
    onFastRound: () => applyResult(engine.fastForwardOneRound(true), true, null),
    onFastPhase: () => applyResult(engine.completeCurrentPhase(), true, null, true),
    onReset: (newRandomSeed) => restartWithSheetCount(currentSettings.sheetCount, newRandomSeed),
    onChangeSheetCount: (count) => restartWithSheetCount(count, false),
    onSetPovMode: (mode) => setPovMode(mode),
    onCameraPreset: (preset) => sceneManager.setCameraPreset(preset),
    onRecenterBeacon: () => sceneManager.recenterOnObjective(engine),
    onIdleHintTriggered: () => sceneManager.triggerBeaconFlare(),
    onToggleMute: () => {
      audio.muted = !audio.muted;
      return audio.muted;
    },
    onSetGraphicsQuality: (quality) => {
      sceneManager.setGraphicsQuality(quality);
    },
    onSettingsChanged: (next) => {
      currentSettings = { ...next };
      saveSettings(currentSettings);
    }
  },
  initialSettings
);

const sceneManager = new SceneManager(
  viewport,
  handle3DInteract,
  (hint) => hud.setHoverHint(hint),
  (info) => hud.updateOffscreenBeacon(info)
);

// Aplicar preferencias guardadas (por defecto: Calidad Estándar y 3ª Persona)
sceneManager.setGraphicsQuality(initialSettings.graphicsQuality);
hud.setActivePovButton(initialSettings.defaultPov);
hud.render(engine);
sceneManager.setPovMode(initialSettings.defaultPov, engine);
sceneManager.syncFromEngine(engine, true, true, null);

// Utilidad de inspección y pruebas 3D automatizadas
(window as unknown as Record<string, unknown>).__ARCHIVE_SIM__ = {
  getPhase: () => engine.getState().phase,
  getActiveRole: () => engine.getState().activeRole,
  getProgress: () => engine.getProgress(),
  getSignboard: () => engine.getSignboard(),
  getObjective: () => engine.getCurrentObjective(),
  getPovMode: () => sceneManager.getPovMode(),
  setPovMode: (mode: CameraPovMode) => setPovMode(mode),
  getGraphicsQuality: () => sceneManager.getGraphicsQuality(),
  setGraphicsQuality: (q: GraphicsQuality) => setGraphicsQuality(q),
  getSheetCount: () => engine.getConfiguredSheetCount(),
  setSheetCount: (count: number) => restartWithSheetCount(count, false),
  setDebugCameraView: (pos: [number, number, number], target: [number, number, number]) =>
    sceneManager.setDebugCameraView(pos, target),
  getChoreographyState: () => sceneManager.getChoreographyState(),
  isBeaconVisible: () => sceneManager.isBeaconVisible(),
  isIdleHintActive: () => hud.isIdleHintActive(),
  getActiveHintButtonKey: () => hud.getActiveHintButtonKey(),
  projectTarget: (id: string) => sceneManager.getProjectedScreenPoint(id),
  peekAt: (x: number, y: number) => sceneManager.peekInteractiveAtClientPoint(x, y),
  isDeskPostItVisible: (deskId: 'MESA_A' | 'MESA_B' | 'MESA_C') => sceneManager.isDeskPostItVisible(deskId),
  getFlyingPacketCount: () => sceneManager.getFlyingPacketCount(),
  getAvatarPositions: () => sceneManager.getAvatarPositions(),
  snapCamera: () => sceneManager.snapCameraToGoal()
};
