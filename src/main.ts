import './style.css';
import { DESK_BY_ROLE, RARAS_REVIEW_CUBICLE } from './game/constants';
import { ArchiveGameEngine } from './game/engine';
import type { ActionResult, YellowBoxKey } from './game/types';
import { AudioFx } from './scene/AudioFx';
import type { InteractiveUserData } from './scene/RoomBuilder';
import { SceneManager } from './scene/SceneManager';
import { HudController } from './ui/HudController';

const engine = new ArchiveGameEngine(202611);
const audio = new AudioFx();

const viewport = document.getElementById('viewport-3d')!;

function applyResult(res: ActionResult, allowAutoFocus = true, suppressPackets = false): void {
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
  }

  hud.showToast(res);
  hud.render(engine);
  sceneManager.syncFromEngine(engine, allowAutoFocus && res.ok);

  if (suppressPackets || phaseChanged || res.tone === 'duplicate' || hasPostIt || activeDeskHasPendingDup) {
    sceneManager.clearAnimations();
  } else if (res.events.length > 0) {
    sceneManager.triggerEvents(res.events);
  }
}

/** Traduce cualquier clic directo en la escena 3D a la acción correspondiente del motor */
function handle3DInteract(data: InteractiveUserData): void {
  const state = engine.getState();

  // PASO 0: SEMÁFORO DE ZONAS
  if (state.phase === 'PASO_0_SEMAFORO') {
    if (data.interactiveType === 'RED_SOURCE') {
      applyResult(engine.tagSemaforoZone('ROJO'));
      return;
    }
    if (data.interactiveType === 'YELLOW_BOX') {
      applyResult(engine.tagSemaforoZone('AMARILLO'));
      return;
    }
    if (data.interactiveType === 'CUBICLE') {
      const cub = state.cubicles[data.id];
      if (!cub.initialEmpty) {
        applyResult(engine.tagSemaforoZone('ROJO'));
      } else {
        applyResult(engine.tagSemaforoZone('VERDE'));
      }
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
      // ¿Es un cubículo Rojo con hojas sin auditar?
      const redSourceId = state.redSourceOrder.find(
        (sid) =>
          state.redSources[sid].cubicleCode === data.id &&
          state.redSources[sid].sheetIds.length > 0
      );
      if (redSourceId) {
        applyResult(engine.pickFromRedSource(redSourceId));
        return;
      }
      // Si el jugador tiene papel Rojo en la mano y hace clic en un cubículo Verde -> ¡Bloquear regla estricta!
      if (cub.zone === 'GREEN' && state.mapHand.kind !== 'NONE') {
        applyResult(engine.attemptDropRedIntoGreenCubicle(data.id), false);
        return;
      }
      hud.showToast({
        ok: true,
        tone: 'info',
        feedback: `Cubículo ${data.id} (${cub.zone === 'GREEN' ? '🟢 Zona Verde limpia: prohibido meter papel Rojo directo' : 'Vacío'}).`,
        events: []
      });
      return;
    }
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
            feedback: `Ahora es turno de ${activeDeskId.replace('_', ' ')} (Rol ${state.activeRole}), no de ${data.deskId?.replace('_', ' ')}.`,
            events: []
          },
          false
        );
        return;
      }
      applyResult(engine.reduceSortByTurno(data.turno));
      return;
    }

    if (data.interactiveType === 'DESK_MONTH_RACK') {
      if (data.deskId !== activeDeskId) {
        applyResult(
          {
            ok: false,
            tone: 'warning',
            feedback: `Ahora trabaja ${activeDeskId.replace('_', ' ')} (Rol ${state.activeRole}).`,
            events: []
          },
          false
        );
        return;
      }
      const prompt = engine.getCurrentReducePrompt(activeDeskId);
      if (prompt?.microStep === 'MICRO_3_SELLAR') {
        if (prompt.duplicatePair.length > 0) {
          applyResult(engine.resolveDuplicateAction('FLAG_POST_IT'), false);
          return;
        }
        if (!prompt.cardstockAdded) {
          applyResult(engine.addTurnoCardstock(), true);
          return;
        }
        applyResult(
          {
            ok: true,
            tone: 'info',
            feedback: `Cartulina lista. Haz clic en el cubículo VERDE ${prompt.targetCubicleCode} del estante blanco para sellar el bloque.`,
            events: []
          },
          false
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
    return;
  }

  // PASO FINAL: ! RARAS
  if (state.phase === 'PASO_FINAL_RARAS' && data.interactiveType === 'CUBICLE') {
    applyResult(engine.sealRarasForReview(data.id));
  }
}

const hud = new HudController({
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
  onFastPhase: () => applyResult(engine.completeCurrentPhase(), true, true),
  onReset: (newRandomSeed) => {
    const nextSeed = newRandomSeed ? Math.floor(Date.now() % 1000000) : 202611;
    engine.reset(nextSeed);
    sceneManager.clearAnimations();
    sceneManager.resetAvatarsToInitial();
    hud.render(engine);
    sceneManager.syncFromEngine(engine, true, true);
    hud.showToast({
      ok: true,
      tone: 'info',
      feedback: `🔄 Simulación reiniciada: ${engine.getProgress().total} hojas listas en Zona Roja para practicar Paso 0 → MAP → REDUCE.`,
      events: []
    });
  },
  onCameraPreset: (preset) => sceneManager.setCameraPreset(preset),
  onToggleAutoFocus: () => {
    sceneManager.autoFocusEnabled = !sceneManager.autoFocusEnabled;
    return sceneManager.autoFocusEnabled;
  },
  onToggleMute: () => {
    audio.muted = !audio.muted;
    return audio.muted;
  }
});

const sceneManager = new SceneManager(
  viewport,
  handle3DInteract,
  (hint) => hud.setHoverHint(hint)
);

// Render inicial
hud.render(engine);
sceneManager.syncFromEngine(engine, true, true);

// Utilidad de solo lectura para verificación 3D automatizada (proyección de coordenadas / estado)
(window as unknown as Record<string, unknown>).__ARCHIVE_SIM__ = {
  getPhase: () => engine.getState().phase,
  getActiveRole: () => engine.getState().activeRole,
  getProgress: () => engine.getProgress(),
  getSignboard: () => engine.getSignboard(),
  projectTarget: (id: string) => sceneManager.getProjectedScreenPoint(id),
  peekAt: (x: number, y: number) => sceneManager.peekInteractiveAtClientPoint(x, y),
  isDeskPostItVisible: (deskId: 'MESA_A' | 'MESA_B' | 'MESA_C') => sceneManager.isDeskPostItVisible(deskId),
  getFlyingPacketCount: () => sceneManager.getFlyingPacketCount(),
  getAvatarPositions: () => sceneManager.getAvatarPositions(),
  snapCamera: () => sceneManager.snapCameraToGoal()
};
