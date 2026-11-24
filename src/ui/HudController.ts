import {
  clampSheetCount,
  DESK_BY_ROLE,
  RARAS_REVIEW_CUBICLE,
  ROLE_ORDER,
  ROLES,
  TURNO_ORDER,
  TURNOS,
  YELLOW_BOX_KEYS
} from '../game/constants';
import type { ArchiveGameEngine } from '../game/engine';
import type { ActionResult, PhaseId, SemaforoTarget, TurnoId, YellowBoxKey } from '../game/types';
import type {
  BeaconScreenInfo,
  CameraPovMode,
  CameraPreset,
  GraphicsQuality
} from '../scene/SceneManager';

export interface UserSettings {
  sheetCount: number;
  graphicsQuality: GraphicsQuality;
  defaultPov: CameraPovMode;
  idleHintMs: 3000 | 5000 | 0;
  muted: boolean;
}

export interface HudCallbacks {
  onTagSemaforo: (target: SemaforoTarget) => void;
  onPickRedSource: (sourceId: string) => void;
  onCancelHand: () => void;
  onDepositYellow: (key: YellowBoxKey) => void;
  onTryRedToGreen: (cubicleCode: string) => void;
  onReduceTurno: (turno: TurnoId) => void;
  onReduceMonth: () => void;
  onResolveDuplicate: (action: 'FLAG_POST_IT' | 'DISCARD_ONE' | 'MERGE') => void;
  onAddCardstock: () => void;
  onSealCubicle: (cubicleCode: string) => void;
  onSealRaras: () => void;
  onFastRound: () => void;
  onFastPhase: () => void;
  onReset: (newRandomSeed: boolean) => void;
  onChangeSheetCount: (sheetCount: number) => void;
  onSetPovMode: (mode: CameraPovMode) => void;
  onCameraPreset: (preset: CameraPreset) => void;
  onRecenterBeacon: () => void;
  onIdleHintTriggered: () => void;
  onToggleMute: () => boolean;
  onSetGraphicsQuality: (quality: GraphicsQuality) => void;
  onSettingsChanged: (settings: UserSettings) => void;
}

const PHASE_LABELS: Record<PhaseId, string> = {
  PASO_0_SEMAFORO: 'Paso 0 · Semáforo',
  PASO_1A_MAP: 'Paso 1A · MAP',
  PASO_1B_REDUCE: 'Paso 1B · REDUCE',
  PASO_FINAL_RARAS: 'Cierre · ! RARAS',
  COMPLETADO: 'Completado'
};

const QUALITY_LABELS: Record<GraphicsQuality, string> = {
  low: 'Ahorro',
  standard: 'Estándar',
  high: 'Alta'
};

const ICON_VOLUME_ON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';

const ICON_VOLUME_OFF =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';

export class HudController {
  private callbacks: HudCallbacks;
  private settings: UserSettings;
  private toastTimer: number | null = null;
  private idleTimer: number | null = null;
  private currentStepKey: string | null = null;
  private currentHintButtonKey: string | null = null;
  private idleHintActive = false;
  private victoryModalShown = false;

  // Referencias DOM
  private elRoleDot = document.getElementById('tl-role-dot')!;
  private elRoleName = document.getElementById('tl-role-name')!;
  private elTurnDots = document.getElementById('tl-turn-dots')!;
  private elPhaseTag = document.getElementById('tl-phase-tag')!;
  private elCountText = document.getElementById('tl-count-text')!;
  private elBarTrack = document.getElementById('tl-bar-track')!;
  private elProgGreen = document.getElementById('prog-green')!;
  private elProgRaras = document.getElementById('prog-raras')!;
  private elProgYellow = document.getElementById('prog-yellow')!;
  private elProgRed = document.getElementById('prog-red')!;

  private elDoneRow = document.getElementById('mission-done-row')!;
  private elDoneText = document.getElementById('mission-done-text')!;
  private elNowBox = document.getElementById('mission-now-box')!;
  private elNowText = document.getElementById('mission-now-text')!;
  private elNextText = document.getElementById('mission-next-text')!;
  private elCyclePill = document.getElementById('mission-cycle-pill')!;
  private elMicroTag = document.getElementById('mission-micro-tag')!;
  private elContextSlip = document.getElementById('context-slip')!;

  private elOffscreenBeacon = document.getElementById('offscreen-beacon') as HTMLButtonElement;
  private elOffscreenArrow = this.elOffscreenBeacon.querySelector('.offscreen-arrow') as HTMLElement;
  private elToast = document.getElementById('toast-banner')!;
  private elHoverChip = document.getElementById('hover-chip')!;
  private elActionDock = document.getElementById('action-dock')!;
  private elBottomDock = document.getElementById('bottom-dock')!;
  private elSettingsModal = document.getElementById('settings-modal')!;
  private elSettingsSheetsBadge = document.getElementById('settings-sheets-badge')!;
  private elSheetRange = document.getElementById('settings-sheet-range') as HTMLInputElement;
  private elSheetInput = document.getElementById('settings-sheet-input') as HTMLInputElement;
  private elBtnApplySheets = document.getElementById('btn-apply-sheets') as HTMLButtonElement;
  private elSettingsQualityBadge = document.getElementById('settings-quality-badge')!;
  private elSettingsMuteToggle = document.getElementById('settings-mute-toggle') as HTMLButtonElement;
  private elGuideModal = document.getElementById('guide-modal')!;
  private elVictoryModal = document.getElementById('victory-modal')!;
  private elVictoryBody = document.getElementById('victory-body')!;
  private elBtnMute = document.getElementById('btn-mute')!;
  private elBtnFastRound = document.getElementById('btn-fast-round') as HTMLButtonElement;
  private elBtnFastPhase = document.getElementById('btn-fast-phase') as HTMLButtonElement;

  constructor(callbacks: HudCallbacks, initialSettings: UserSettings) {
    this.callbacks = callbacks;
    this.settings = { ...initialSettings };
    this.bindStaticControls();
    this.bindDynamicLayout();
    this.syncSettingsUi();
  }

  private bindDynamicLayout(): void {
    const syncToastOffset = () => {
      const dockRect = this.elBottomDock.getBoundingClientRect();
      const bottomH = Math.ceil(window.innerHeight - dockRect.top);
      this.elToast.style.bottom = `${bottomH + 12}px`;
      this.elHoverChip.style.bottom = `${bottomH + 10}px`;
    };
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(syncToastOffset);
      ro.observe(this.elBottomDock);
    }
    window.addEventListener('resize', syncToastOffset);
    requestAnimationFrame(syncToastOffset);
  }

  private isAnyModalOpen(): boolean {
    return (
      !this.elSettingsModal.classList.contains('hidden') ||
      !this.elGuideModal.classList.contains('hidden') ||
      !this.elVictoryModal.classList.contains('hidden')
    );
  }

  private closeAllModals(): void {
    this.elSettingsModal.classList.add('hidden');
    this.elGuideModal.classList.add('hidden');
    this.elVictoryModal.classList.add('hidden');
  }

  public syncSettingsUi(): void {
    // Cantidad de hojas (10..100, predeterminado 10)
    const count = clampSheetCount(this.settings.sheetCount);
    this.elSettingsSheetsBadge.textContent = `${count} hojas`;
    this.elSheetRange.value = String(count);
    this.elSheetInput.value = String(count);
    document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-sheet-preset]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.sheetPreset) === count);
    });

    // Calidad gráfica
    this.elSettingsQualityBadge.textContent = QUALITY_LABELS[this.settings.graphicsQuality];
    document.querySelectorAll<HTMLButtonElement>('.quality-option[data-quality]').forEach((btn) => {
      const active = btn.dataset.quality === this.settings.graphicsQuality;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    });

    // Cámara al iniciar
    document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-default-pov]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.defaultPov === this.settings.defaultPov);
    });

    // Tiempo de ayuda por inactividad
    document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-idle-ms]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.idleMs) === this.settings.idleHintMs);
    });

    // Estado de sonido en barra superior y modal de ajustes
    this.elBtnMute.innerHTML = this.settings.muted ? ICON_VOLUME_OFF : ICON_VOLUME_ON;
    this.elBtnMute.classList.toggle('is-muted', this.settings.muted);
    this.elBtnMute.title = this.settings.muted ? 'Sonido silenciado (clic para activar)' : 'Silenciar sonido';
    this.elSettingsMuteToggle.textContent = this.settings.muted ? 'Silenciado' : 'Activado';
  }

  public setGraphicsQualityUi(quality: GraphicsQuality): void {
    this.settings.graphicsQuality = quality;
    this.syncSettingsUi();
  }

  public setSheetCountUi(sheetCount: number): void {
    this.settings.sheetCount = clampSheetCount(sheetCount);
    this.victoryModalShown = false;
    this.syncSettingsUi();
  }

  private bindStaticControls(): void {
    // Guía
    document.getElementById('btn-guide')!.addEventListener('click', () => {
      this.closeAllModals();
      this.elGuideModal.classList.remove('hidden');
    });
    document.getElementById('btn-close-guide')!.addEventListener('click', () => {
      this.elGuideModal.classList.add('hidden');
    });
    this.elGuideModal.addEventListener('click', (e) => {
      if (e.target === this.elGuideModal) this.elGuideModal.classList.add('hidden');
    });

    // Ajustes
    document.getElementById('btn-settings')!.addEventListener('click', () => {
      this.closeAllModals();
      this.syncSettingsUi();
      this.elSettingsModal.classList.remove('hidden');
    });
    document.getElementById('btn-close-settings')!.addEventListener('click', () => {
      this.elSettingsModal.classList.add('hidden');
    });
    this.elSettingsModal.addEventListener('click', (e) => {
      if (e.target === this.elSettingsModal) this.elSettingsModal.classList.add('hidden');
    });

    // Cantidad de hojas (slider, input numérico, presets y botón Aplicar)
    const syncDraftSheetCount = (rawVal: number) => {
      const clamped = clampSheetCount(rawVal);
      this.elSheetRange.value = String(clamped);
      this.elSheetInput.value = String(clamped);
      this.elSettingsSheetsBadge.textContent = `${clamped} hojas`;
      document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-sheet-preset]').forEach((btn) => {
        btn.classList.toggle('active', Number(btn.dataset.sheetPreset) === clamped);
      });
      return clamped;
    };

    const applySheetCount = (rawVal: number) => {
      const clamped = syncDraftSheetCount(rawVal);
      this.settings.sheetCount = clamped;
      this.victoryModalShown = false;
      this.callbacks.onSettingsChanged({ ...this.settings });
      this.callbacks.onChangeSheetCount(clamped);
      this.syncSettingsUi();
    };

    this.elSheetRange.addEventListener('input', () => {
      syncDraftSheetCount(Number(this.elSheetRange.value));
    });
    this.elSheetInput.addEventListener('input', () => {
      const parsed = Number(this.elSheetInput.value);
      if (Number.isFinite(parsed) && parsed >= 10 && parsed <= 100) {
        this.elSheetRange.value = String(Math.round(parsed));
        this.elSettingsSheetsBadge.textContent = `${Math.round(parsed)} hojas`;
      }
    });
    this.elSheetInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') applySheetCount(Number(this.elSheetInput.value));
    });
    this.elBtnApplySheets.addEventListener('click', () => {
      applySheetCount(Number(this.elSheetInput.value));
    });
    document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-sheet-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        applySheetCount(Number(btn.dataset.sheetPreset));
      });
    });

    document.querySelectorAll<HTMLButtonElement>('.quality-option[data-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const quality = btn.dataset.quality as GraphicsQuality;
        this.settings.graphicsQuality = quality;
        this.callbacks.onSetGraphicsQuality(quality);
        this.callbacks.onSettingsChanged({ ...this.settings });
        this.syncSettingsUi();
      });
    });

    document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-default-pov]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pov = btn.dataset.defaultPov as CameraPovMode;
        this.settings.defaultPov = pov;
        this.callbacks.onSetPovMode(pov);
        this.callbacks.onSettingsChanged({ ...this.settings });
        this.syncSettingsUi();
      });
    });

    document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-idle-ms]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ms = Number(btn.dataset.idleMs) as 3000 | 5000 | 0;
        this.settings.idleHintMs = ms;
        this.callbacks.onSettingsChanged({ ...this.settings });
        this.syncSettingsUi();
        if (ms === 0) {
          this.clearIdleTimer();
          this.idleHintActive = false;
          this.applyIdleHintClass();
        } else {
          this.idleHintActive = false;
          this.applyIdleHintClass();
          this.scheduleIdleHint(ms);
        }
      });
    });

    const toggleMute = () => {
      const muted = this.callbacks.onToggleMute();
      this.settings.muted = muted;
      this.callbacks.onSettingsChanged({ ...this.settings });
      this.syncSettingsUi();
    };
    this.elBtnMute.addEventListener('click', toggleMute);
    this.elSettingsMuteToggle.addEventListener('click', toggleMute);

    // Victoria
    document.getElementById('btn-close-victory')!.addEventListener('click', () => {
      this.elVictoryModal.classList.add('hidden');
    });
    this.elVictoryModal.addEventListener('click', (e) => {
      if (e.target === this.elVictoryModal) this.elVictoryModal.classList.add('hidden');
    });
    document.getElementById('btn-victory-explore')!.addEventListener('click', () => {
      this.elVictoryModal.classList.add('hidden');
      this.callbacks.onSetPovMode('4th');
      this.callbacks.onCameraPreset('shelves');
    });
    document.getElementById('btn-victory-restart')!.addEventListener('click', () => {
      this.elVictoryModal.classList.add('hidden');
      this.victoryModalShown = false;
      this.callbacks.onReset(true);
    });

    // Reiniciar
    document.getElementById('btn-reset')!.addEventListener('click', () => {
      this.closeAllModals();
      this.victoryModalShown = false;
      this.callbacks.onReset(false);
    });

    // POV inferior
    document.querySelectorAll<HTMLButtonElement>('.pov-btn[data-pov]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.pov as CameraPovMode;
        this.callbacks.onSetPovMode(mode);
      });
    });

    this.elOffscreenBeacon.addEventListener('click', () => {
      this.callbacks.onRecenterBeacon();
    });

    this.elBtnFastRound.addEventListener('click', () => this.callbacks.onFastRound());
    this.elBtnFastPhase.addEventListener('click', () => this.callbacks.onFastPhase());

    // Atajos de teclado: Escape (cerrar modales), 1 / 3 / 4 (cambiar cámara)
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.isAnyModalOpen()) this.closeAllModals();
        return;
      }
      if (this.isAnyModalOpen()) return;
      if (e.key === '1') this.callbacks.onSetPovMode('1st');
      else if (e.key === '3') this.callbacks.onSetPovMode('3rd');
      else if (e.key === '4') this.callbacks.onSetPovMode('4th');
    });
  }

  public setActivePovButton(mode: CameraPovMode): void {
    document.querySelectorAll<HTMLButtonElement>('.pov-btn[data-pov]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.pov === mode);
    });
  }

  public setHoverHint(text: string | null): void {
    if (!text) {
      this.elHoverChip.classList.add('hidden');
      return;
    }
    this.elHoverChip.textContent = text;
    this.elHoverChip.classList.remove('hidden');
  }

  public updateOffscreenBeacon(info: BeaconScreenInfo): void {
    if (!info.visible || info.inView || this.isAnyModalOpen()) {
      this.elOffscreenBeacon.classList.add('hidden');
      return;
    }
    this.elOffscreenBeacon.classList.remove('hidden');
    this.elOffscreenBeacon.style.left = `${Math.round(info.x)}px`;
    this.elOffscreenBeacon.style.top = `${Math.round(info.y)}px`;
    this.elOffscreenBeacon.style.borderColor = info.colorHex;
    this.elOffscreenArrow.style.transform = `rotate(${info.angleRad}rad)`;
  }

  public showToast(result: ActionResult, forceShow = false): void {
    const shouldShow =
      forceShow ||
      !result.ok ||
      result.tone === 'error' ||
      result.tone === 'warning' ||
      result.tone === 'timsort' ||
      result.tone === 'duplicate';

    if (!shouldShow) return;

    this.elToast.textContent = result.feedback;
    this.elToast.className = `toast-banner tone-${result.tone}`;
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(
      () => {
        this.elToast.classList.add('hidden');
      },
      result.tone === 'error' ? 4600 : 3400
    );
  }

  public isIdleHintActive(): boolean {
    return this.idleHintActive;
  }

  public getActiveHintButtonKey(): string | null {
    return this.idleHintActive ? this.currentHintButtonKey : null;
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleHint(delayMs: number = this.settings.idleHintMs): void {
    this.clearIdleTimer();
    if (!this.currentHintButtonKey || delayMs <= 0) return;
    this.idleTimer = window.setTimeout(() => {
      if (this.isAnyModalOpen()) {
        this.scheduleIdleHint(600);
        return;
      }
      this.idleHintActive = true;
      this.applyIdleHintClass();
      this.callbacks.onIdleHintTriggered();
    }, delayMs);
  }

  private applyIdleHintClass(): void {
    this.elActionDock.querySelectorAll('.idle-hint-active').forEach((el) => {
      el.classList.remove('idle-hint-active');
    });
    if (!this.idleHintActive || !this.currentHintButtonKey) return;
    const btn = this.elActionDock.querySelector<HTMLElement>(
      `[data-hint-key="${this.currentHintButtonKey}"]`
    );
    if (btn) {
      btn.classList.add('idle-hint-active');
    }
  }

  public render(engine: ArchiveGameEngine): void {
    const state = engine.getState();
    const prog = engine.getProgress();
    const obj = engine.getCurrentObjective();
    const sign = engine.getSignboard();
    const roleInfo = ROLES[state.activeRole];

    // 1. Esquina superior izquierda: integrante activo y progreso
    this.elRoleDot.style.background = roleInfo.colorHex;
    this.elRoleName.textContent = roleInfo.name;

    this.elTurnDots.innerHTML = ROLE_ORDER.map((r) => {
      const info = ROLES[r];
      const isAct = state.phase !== 'COMPLETADO' && state.activeRole === r;
      const isDone =
        state.phase === 'COMPLETADO' ||
        (state.phase === 'PASO_1B_REDUCE' && state.desks[DESK_BY_ROLE[r]].microStep === 'DONE');
      const style = isAct ? `background:${info.colorHex};` : '';
      return `<span class="turn-dot ${isAct ? 'active' : ''} ${isDone ? 'done' : ''}" style="${style}" title="${info.name}">${r}</span>`;
    }).join('');

    this.elPhaseTag.textContent = PHASE_LABELS[state.phase];
    const doneSheets = prog.greenSealed + prog.rarasSealed;
    this.elCountText.textContent = `${doneSheets} / ${prog.total}`;
    this.elBarTrack.setAttribute('aria-label', `Progreso: ${doneSheets} de ${prog.total} hojas`);

    const totalDiv = Math.max(1, prog.total);
    const yellowTotal = prog.yellowCentral + prog.yellowDesks;
    this.elProgGreen.style.width = `${(prog.greenSealed / totalDiv) * 100}%`;
    this.elProgRaras.style.width = `${(prog.rarasSealed / totalDiv) * 100}%`;
    this.elProgYellow.style.width = `${((yellowTotal + prog.rarasPending) / totalDiv) * 100}%`;
    this.elProgRed.style.width = `${(prog.red / totalDiv) * 100}%`;

    // 2. Esquina superior derecha: Antes / Ahora / Después
    if (obj.doneShort) {
      this.elDoneRow.classList.remove('hidden');
      this.elDoneText.textContent = obj.doneShort;
    } else {
      this.elDoneRow.classList.add('hidden');
    }
    this.elNowBox.style.borderLeftColor = obj.beaconColorHex;
    this.elNowText.textContent = obj.nowShort;
    this.elNextText.textContent = obj.nextShort;
    this.elCyclePill.textContent = obj.cycleShort;
    this.elCyclePill.className = `cycle-pill ${obj.cycleRepeats ? 'repeats' : 'advances'}`;

    if (sign.microStepIndex !== null) {
      this.elMicroTag.classList.remove('hidden');
      this.elMicroTag.textContent = `Paso ${sign.microStepIndex}/3`;
    } else {
      this.elMicroTag.classList.add('hidden');
    }

    // 3. Ficha contextual (solo cuando corresponde)
    this.renderContextSlip(engine);

    // 4. Botones de avance rápido
    const isDone = state.phase === 'COMPLETADO';
    this.elBtnFastRound.disabled = isDone;
    this.elBtnFastPhase.disabled = isDone;

    // 5. Barra inferior contextual
    this.renderActionDock(engine);

    // 6. Temporizador de ayuda por inactividad
    if (obj.stepKey !== this.currentStepKey) {
      this.currentStepKey = obj.stepKey;
      this.currentHintButtonKey = obj.hintButtonKey;
      this.idleHintActive = false;
      this.scheduleIdleHint(this.settings.idleHintMs);
    } else {
      this.currentHintButtonKey = obj.hintButtonKey;
    }
    this.applyIdleHintClass();

    // 7. Resumen final al llegar a 100/100
    if (state.phase === 'COMPLETADO' && !this.victoryModalShown) {
      this.victoryModalShown = true;
      this.clearIdleTimer();
      this.showVictoryModal(engine);
    }
  }

  private renderContextSlip(engine: ArchiveGameEngine): void {
    const state = engine.getState();

    // Folio en mano durante Fase MAP
    if (state.phase === 'PASO_1A_MAP' && state.mapHand.kind === 'SINGLE_SHEET') {
      const s = state.sheets[state.mapHand.sheetId];
      this.elContextSlip.classList.remove('hidden');
      this.elContextSlip.innerHTML = `
        <div class="slip-paper ${s.isRare ? 'rare' : ''}">
          <div class="slip-meta">
            <span class="slip-kicker">${s.isRare ? 'Excepción · ! RARAS' : 'En mano · Solo año'}</span>
            <span class="slip-sub">Folio #${String(s.folioNumber).padStart(3, '0')}</span>
          </div>
          <div class="slip-big">${s.yearDisplay}</div>
        </div>
      `;
      return;
    }

    // Bloque Timsort
    if (state.phase === 'PASO_1A_MAP' && state.mapHand.kind === 'TIMSORT_BLOCK') {
      const h = state.mapHand;
      const idx = h.extractedIntruderIds.length;
      const hasColado = idx < h.intruderIds.length;
      this.elContextSlip.classList.remove('hidden');
      if (hasColado) {
        const intr = state.sheets[h.intruderIds[idx]];
        this.elContextSlip.innerHTML = `
          <div class="slip-paper timsort">
            <div class="slip-meta">
              <span class="slip-kicker">Atajo Timsort · Colado ${idx + 1}/${h.intruderIds.length}</span>
              <span class="slip-sub">Bloque: ${h.bulkSheetIds.length} hojas de ${h.majorityYear}</span>
            </div>
            <div class="slip-big">${intr.yearDisplay}</div>
          </div>
        `;
      } else {
        this.elContextSlip.innerHTML = `
          <div class="slip-paper timsort">
            <div class="slip-meta">
              <span class="slip-kicker">Atajo Timsort · Bloque limpio</span>
              <span class="slip-sub">Mover ${h.bulkSheetIds.length} hojas sin barajar</span>
            </div>
            <div class="slip-big">${h.majorityYear}</div>
          </div>
        `;
      }
      return;
    }

    // Posible duplicado inter-turno en REDUCE (criterio clínica: mismo paciente en 2+ turnos/médicos distintos)
    if (state.phase === 'PASO_1B_REDUCE') {
      const prompt = engine.getCurrentReducePrompt();
      if (prompt?.microStep === 'MICRO_3_SELLAR' && prompt.duplicatePair.length > 0) {
        const group = prompt.duplicatePair;
        const pCode = group[0].patientCode;
        const turnosDesc = group
          .map((s) => `T${s.turno ?? '?'} (#${String(s.folioNumber).padStart(3, '0')})`)
          .join(' · ');
        this.elContextSlip.classList.remove('hidden');
        this.elContextSlip.innerHTML = `
          <div class="slip-paper dup">
            <div class="slip-meta">
              <span class="slip-kicker">Duplicado entre turnos · ${pCode}</span>
              <span class="slip-sub">${turnosDesc} · Médicos distintos</span>
            </div>
            <div class="slip-big" style="font-size:14px;">POSIBLE DUP.</div>
          </div>
        `;
        return;
      }
    }

    this.elContextSlip.classList.add('hidden');
  }

  private renderActionDock(engine: ArchiveGameEngine): void {
    const state = engine.getState();
    this.elActionDock.innerHTML = '';

    const makeBtn = (
      text: string,
      className: string,
      hintKey: string,
      onClick: () => void,
      options?: { title?: string; dotColor?: string }
    ): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.className = `action-btn ${className}`;
      btn.dataset.hintKey = hintKey;
      if (options?.title) btn.title = options.title;
      if (options?.dotColor) {
        const dot = document.createElement('span');
        dot.className = 'btn-dot';
        dot.style.background = options.dotColor;
        btn.appendChild(dot);
      }
      const span = document.createElement('span');
      span.textContent = text;
      btn.appendChild(span);
      btn.addEventListener('click', onClick);
      return btn;
    };

    // PASO 0: SEMÁFORO DE ZONAS
    if (state.phase === 'PASO_0_SEMAFORO') {
      const nextTag: SemaforoTarget = !state.semaforoTagged.ROJO
        ? 'ROJO'
        : !state.semaforoTagged.AMARILLO
          ? 'AMARILLO'
          : 'VERDE';

      if (nextTag === 'ROJO') {
        this.elActionDock.appendChild(
          makeBtn('Marcar zona roja', 'red', 'semaforo-ROJO', () => this.callbacks.onTagSemaforo('ROJO'), {
            dotColor: '#dc2626'
          })
        );
      } else if (nextTag === 'AMARILLO') {
        this.elActionDock.appendChild(
          makeBtn(
            'Marcar zona amarilla',
            'yellow',
            'semaforo-AMARILLO',
            () => this.callbacks.onTagSemaforo('AMARILLO'),
            { dotColor: '#eab308' }
          )
        );
      } else {
        this.elActionDock.appendChild(
          makeBtn('Marcar zona verde', 'green', 'semaforo-VERDE', () => this.callbacks.onTagSemaforo('VERDE'), {
            dotColor: '#16a34a'
          })
        );
      }
      return;
    }

    // PASO 1A: FASE MAP
    if (state.phase === 'PASO_1A_MAP') {
      const hand = state.mapHand;
      if (hand.kind === 'NONE') {
        for (const sid of engine.getNonEmptyRedSources()) {
          const src = state.redSources[sid];
          const isTim = Boolean(src.timsortMajorityYear && !src.timsortUsed);
          const occupant = engine.getRedSourceOccupant(sid, state.activeRole);
          const shortLbl = src.cubicleCode ? src.cubicleCode : src.id.replace('CAJA_PISO_', 'Caja #');
          const cls = `${isTim ? 'timsort' : 'red'} ${occupant ? 'occupied' : ''}`;
          const label = isTim ? `Timsort ${shortLbl} (${src.sheetIds.length})` : `${shortLbl} (${src.sheetIds.length})`;
          const tip = occupant ? `En uso por ${ROLES[occupant].shortName}` : `Tomar de ${src.label}`;
          this.elActionDock.appendChild(
            makeBtn(label, cls, `red-${sid}`, () => this.callbacks.onPickRedSource(sid), {
              title: tip,
              dotColor: isTim ? '#0f766e' : '#dc2626'
            })
          );
        }
        return;
      }

      // 8 cajas amarillas centrales
      for (const key of YELLOW_BOX_KEYS) {
        const count = state.yellowBoxes[key].length;
        const cls = key === 'RARAS' ? 'raras' : 'yellow';
        const label = key === 'RARAS' ? `! RARAS (${count})` : `${key} (${count})`;
        this.elActionDock.appendChild(
          makeBtn(label, cls, `yellow-${key}`, () => this.callbacks.onDepositYellow(key))
        );
      }

      if (hand.kind === 'SINGLE_SHEET') {
        this.elActionDock.appendChild(
          makeBtn(
            'Probar verde',
            'danger-outline',
            'try-green',
            () => this.callbacks.onTryRedToGreen('E3-F1'),
            { title: 'Comprobar regla: prohibido llevar papel rojo directo a verde' }
          )
        );
        this.elActionDock.appendChild(
          makeBtn('Soltar', '', 'cancel-hand', () => this.callbacks.onCancelHand(), {
            title: 'Devolver el folio a la fuente roja'
          })
        );
      }
      return;
    }

    // PASO 1B: FASE REDUCE
    if (state.phase === 'PASO_1B_REDUCE') {
      const prompt = engine.getCurrentReducePrompt();
      if (!prompt) return;

      if (prompt.microStep === 'MICRO_1_TURNO') {
        for (const t of TURNO_ORDER) {
          const tInfo = TURNOS[t];
          this.elActionDock.appendChild(
            makeBtn(tInfo.shortLabel, `t${t}`, `turno-${t}`, () => this.callbacks.onReduceTurno(t))
          );
        }
        return;
      }

      if (prompt.microStep === 'MICRO_2_MES') {
        const tInfo = TURNOS[prompt.activeTurno!];
        const range = prompt.year === 2026 ? 'Ene–Nov' : 'Ene–Dic';
        this.elActionDock.appendChild(
          makeBtn(`Separar ${tInfo.shortLabel} por mes (${range})`, 'primary', 'reduce-month', () =>
            this.callbacks.onReduceMonth()
          )
        );
        return;
      }

      if (prompt.microStep === 'MICRO_3_SELLAR') {
        const tInfo = TURNOS[prompt.activeTurno!];
        if (prompt.duplicatePair.length > 0) {
          this.elActionDock.appendChild(
            makeBtn('Pegar post-it "POSIBLE DUP."', 'red', 'dup-flag', () =>
              this.callbacks.onResolveDuplicate('FLAG_POST_IT')
            )
          );
          this.elActionDock.appendChild(
            makeBtn('Descartar copia', 'danger-outline', 'dup-discard', () =>
              this.callbacks.onResolveDuplicate('DISCARD_ONE')
            )
          );
          this.elActionDock.appendChild(
            makeBtn('Fusionar', 'danger-outline', 'dup-merge', () =>
              this.callbacks.onResolveDuplicate('MERGE')
            )
          );
        } else if (!prompt.cardstockAdded) {
          this.elActionDock.appendChild(
            makeBtn(`Añadir cartulina ${tInfo.colorName.toLowerCase()}`, `t${tInfo.id}`, 'cardstock', () =>
              this.callbacks.onAddCardstock()
            )
          );
        } else {
          this.elActionDock.appendChild(
            makeBtn(
              `Sellar en ${prompt.targetCubicleCode}`,
              'green',
              `seal-${prompt.targetCubicleCode}`,
              () => this.callbacks.onSealCubicle(prompt.targetCubicleCode!),
              { dotColor: '#16a34a' }
            )
          );
        }
      }
      return;
    }

    // CIERRE ! RARAS
    if (state.phase === 'PASO_FINAL_RARAS') {
      this.elActionDock.appendChild(
        makeBtn(
          `Guardar ! RARAS en ${RARAS_REVIEW_CUBICLE}`,
          'raras',
          'seal-raras',
          () => this.callbacks.onSealRaras(),
          { dotColor: '#d97706' }
        )
      );
      return;
    }

    // COMPLETADO
    this.elActionDock.appendChild(
      makeBtn('Ver resumen', 'green', 'done-summary', () => this.showVictoryModal(engine))
    );
    this.elActionDock.appendChild(
      makeBtn('Nueva partida', 'primary', 'done-restart', () => {
        this.victoryModalShown = false;
        this.callbacks.onReset(true);
      })
    );
  }

  private showVictoryModal(engine: ArchiveGameEngine): void {
    const state = engine.getState();
    const p = engine.getProgress();
    const sealedGreenCubicles = state.cubicleOrder.filter(
      (code) => state.cubicles[code].zone === 'GREEN' && state.cubicles[code].sealedSheetIds.length > 0
    ).length;
    this.elVictoryBody.innerHTML = `
      <p class="victory-lead">
        Las <strong>${p.total} historias clínicas</strong> llegaron a su destino definitivo en los <strong>estantes blancos</strong> (Columna = Año, Fila = Turno, Meses de Enero a Diciembre de izquierda a derecha), respetando el <strong>Semáforo</strong>, las <strong>cajas de tránsito MAP con Timsort</strong> y los <strong>duplicados inter-turno</strong>.
      </p>
      <div class="victory-stats">
        <div class="v-stat">
          <div class="v-stat-num accent-green">${p.greenSealed}/${p.validTotal}</div>
          <div class="v-stat-label">Historias en ${sealedGreenCubicles} cubículos de estante</div>
        </div>
        <div class="v-stat">
          <div class="v-stat-num accent-amber">${p.rarasSealed}/${p.rarasTotal}</div>
          <div class="v-stat-label">! RARAS separadas en ${RARAS_REVIEW_CUBICLE}</div>
        </div>
        <div class="v-stat">
          <div class="v-stat-num accent-teal">${p.timsortBlocksUsed}/${p.timsortBlocksTotal}</div>
          <div class="v-stat-label">Bloques Timsort intactos</div>
        </div>
        <div class="v-stat">
          <div class="v-stat-num accent-red">${p.duplicatesFlagged}/${p.duplicatesTotal}</div>
          <div class="v-stat-label">Duplicados entre turnos con post-it</div>
        </div>
        <div class="v-stat">
          <div class="v-stat-num">${p.turnsByRole.A} / ${p.turnsByRole.B} / ${p.turnsByRole.C}</div>
          <div class="v-stat-label">Turnos: Orlando / Felix / José</div>
        </div>
        <div class="v-stat">
          <div class="v-stat-num">${p.mistakesCount}</div>
          <div class="v-stat-label">Reglas probadas (${p.semaforoViolationsBlocked} rojo→verde)</div>
        </div>
      </div>
    `;
    this.elVictoryModal.classList.remove('hidden');
  }
}
