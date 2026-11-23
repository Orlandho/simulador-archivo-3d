import './style.css';
import { DESK_BY_ROLE, RARAS_REVIEW_CUBICLE, ROLES } from './game/constants';
import { ArchiveGameEngine } from './game/engine';
import type { ActionResult, YellowBoxKey } from './game/types';
import { AudioFx } from './scene/AudioFx';
import type { InteractiveUserData } from './scene/RoomBuilder';
import { SceneManager, type CameraPovMode, type GraphicsQuality } from './scene/SceneManager';
import { HudController, type UserSettings } from './ui/HudController';

const SETTINGS_STORAGE_KEY = 'simulador3d.settings.v1';

const DEFAULT_SETTINGS: UserSettings = {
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
    return { graphicsQuality, defaultPov, idleHintMs, muted };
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
const engine = new ArchiveGameEngine(202611);
const audio = new AudioFx();
audio.muted = initialSettings.muted;

const viewport = document.getElementById('viewport-3d')!;

function applyResult(
  res: ActionResult,
  allowAutoFocus = true,
  suppressPackets = false,
  forceToast = false
): void {
  const prevPhase = sceneManager.getLastSyncedPhase();
  const curState = engine.getState();
  const phaseChanged = prevPhase !== null && prevPhase !== curState.phase;
  const hasPostIt = res.events.some((ev) => ev.kind === 'POST_IT');
  const activeDeskHasPendingDup =
    curState.phase === 'PASO_1B_REDUCE' &&
    curState.desks[DESK_BY_ROLE[curState.activeRole]].pendingDuplicateGroupId !== null;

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
  sceneManager.syncFromEngine(engine, allowAutoFocus && res.ok);

  if (suppressPackets || phaseChanged || res.tone === 'duplicate' || hasPostIt || activeDeskHasPendingDup) {
    sceneManager.clearAnimations();
  } else if (res.events.length > 0) {
    sceneManager.triggerEvents(res.events);
  }
}

/** Traduce cualquier clic 3D (incluidos avatares y tableros) sin dejar nunca al jugador atascado */
function handle3DInteract(data: InteractiveUserData): void {
  const state = engine.getState();
  const objective = engine.getCurrentObjective();

  // Clic sobre un avatar (Orlando / Felix / José): orientar hacia el marcador brillante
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
      applyResult(engine.tagSemaforoZone('ROJO'));
      return;
    }
    if (
      data.interactiveType === 'YELLOW_BOX' ||
      data.interactiveType === 'DESK_SURFACE' ||
      data.interactiveType === 'DESK_TURNO_PAD' ||
      data.interactiveType === 'DESK_MONTH_RACK'
    ) {
      applyResult(engine.tagSemaforoZone('AMARILLO'));
      return;
    }
    if (data.interactiveType === 'CUBICLE') {
      const cub = state.cubicles[data.id];
      applyResult(engine.tagSemaforoZone(cub.initialEmpty ? 'VERDE' : 'ROJO'));
      return;
    }
    return;
  }

  // PASO 1A: FASE MAP
  if (state.phase === 'PASO_1A_MAP') {
    if (data.interactiveType === 'RED_SOURCE') {
      applyResult(engine.pickFromRedSource(data.id));
      return;
    }
    if (data.interactiveType === 'YELLOW_BOX') {
      applyResult(engine.depositMapToYellowBox(data.id as YellowBoxKey));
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
        applyResult(engine.pickFromRedSource(redSourceId));
        return;
      }
      if (cub.zone === 'GREEN' && state.mapHand.kind !== 'NONE') {
        applyResult(engine.attemptDropRedIntoGreenCubicle(data.id), false);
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
          false
        );
        return;
      }
      applyResult(engine.reduceSortByTurno(data.turno));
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
          false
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
          applyResult(engine.resolveDuplicateAction('FLAG_POST_IT'), false);
          return;
        }
        if (!prompt.cardstockAdded) {
          applyResult(engine.addTurnoCardstock(), true);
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
      applyResult(engine.reduceSplitByMonth());
      return;
    }

    if (data.interactiveType === 'CUBICLE') {
      applyResult(engine.sealBundleInGreenCubicle(data.id));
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
      applyResult(engine.sealRarasForReview(data.id));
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

let currentSettings: UserSettings = { ...initialSettings };

const hud = new HudController(
  {
    onTagSemaforo: (target) => applyResult(engine.tagSemaforoZone(target)),
    onPickRedSource: (sourceId) => applyResult(engine.pickFromRedSource(sourceId)),
    onCancelHand: () => applyResult(engine.cancelMapHand(), false),
    onDepositYellow: (key) => applyResult(engine.depositMapToYellowBox(key)),
    onTryRedToGreen: (code) => applyResult(engine.attemptDropRedIntoGreenCubicle(code), false),
    onReduceTurno: (turno) => applyResult(engine.reduceSortByTurno(turno)),
    onReduceMonth: () => applyResult(engine.reduceSplitByMonth()),
    onResolveDuplicate: (action) => applyResult(engine.resolveDuplicateAction(action), false),
    onAddCardstock: () => applyResult(engine.addTurnoCardstock(), true),
    onSealCubicle: (code) => applyResult(engine.sealBundleInGreenCubicle(code)),
    onSealRaras: () => applyResult(engine.sealRarasForReview(RARAS_REVIEW_CUBICLE)),
    onFastRound: () => applyResult(engine.fastForwardOneRound(true)),
    onFastPhase: () => applyResult(engine.completeCurrentPhase(), true, true, true),
    onReset: (newRandomSeed) => {
      const nextSeed = newRandomSeed ? Math.floor(Date.now() % 1000000) : 202611;
      engine.reset(nextSeed);
      sceneManager.clearAnimations();
      sceneManager.resetAvatarsToInitial();
      hud.render(engine);
      setPovMode(currentSettings.defaultPov);
      sceneManager.syncFromEngine(engine, true, true);
      hud.showToast(
        {
          ok: true,
          tone: 'info',
          feedback: `Partida reiniciada con ${engine.getProgress().total} hojas listas.`,
          events: []
        },
        true
      );
    },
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
sceneManager.syncFromEngine(engine, true, true);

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
  setDebugCameraView: (pos: [number, number, number], target: [number, number, number]) =>
    sceneManager.setDebugCameraView(pos, target),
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
