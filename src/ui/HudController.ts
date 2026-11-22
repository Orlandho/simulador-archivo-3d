import {
  DESK_BY_ROLE,
  RARAS_REVIEW_CUBICLE,
  ROLE_ORDER,
  ROLES,
  TURNO_ORDER,
  TURNOS,
  VALID_YEARS,
  YELLOW_BOX_KEYS
} from '../game/constants';
import type { ArchiveGameEngine } from '../game/engine';
import type { ActionResult, PhaseId, SemaforoTarget, TurnoId, YellowBoxKey } from '../game/types';
import type { BeaconScreenInfo, CameraPovMode, CameraPreset } from '../scene/SceneManager';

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
  onSetPovMode: (mode: CameraPovMode) => void;
  onCameraPreset: (preset: CameraPreset) => void;
  onRecenterBeacon: () => void;
  onIdleHintTriggered: () => void;
  onToggleMute: () => boolean;
}

const IDLE_HINT_MS = 3000;

const PHASE_LABELS: Record<PhaseId, string> = {
  PASO_0_SEMAFORO: 'Paso 0 · Semáforo',
  PASO_1A_MAP: 'Paso 1A · MAP',
  PASO_1B_REDUCE: 'Paso 1B · REDUCE',
  PASO_FINAL_RARAS: 'Cierre · ! RARAS',
  COMPLETADO: 'Completado'
};

export class HudController {
  private callbacks: HudCallbacks;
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
  private elGuideModal = document.getElementById('guide-modal')!;
  private elVictoryModal = document.getElementById('victory-modal')!;
  private elVictoryBody = document.getElementById('victory-body')!;
  private elBtnMute = document.getElementById('btn-mute')!;
  private elBtnFastRound = document.getElementById('btn-fast-round') as HTMLButtonElement;
  private elBtnFastPhase = document.getElementById('btn-fast-phase') as HTMLButtonElement;

  constructor(callbacks: HudCallbacks) {
    this.callbacks = callbacks;
    this.bindStaticControls();
    this.bindDynamicLayout();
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
      !this.elGuideModal.classList.contains('hidden') ||
      !this.elVictoryModal.classList.contains('hidden')
    );
  }

  private bindStaticControls(): void {
    document.getElementById('btn-guide')!.addEventListener('click', () => {
      this.elGuideModal.classList.remove('hidden');
    });
    document.getElementById('btn-close-guide')!.addEventListener('click', () => {
      this.elGuideModal.classList.add('hidden');
    });
    this.elGuideModal.addEventListener('click', (e) => {
      if (e.target === this.elGuideModal) this.elGuideModal.classList.add('hidden');
    });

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

    document.getElementById('btn-reset')!.addEventListener('click', () => {
      this.elGuideModal.classList.add('hidden');
      this.elVictoryModal.classList.add('hidden');
      this.victoryModalShown = false;
      this.callbacks.onReset(false);
    });

    this.elBtnMute.addEventListener('click', () => {
      const muted = this.callbacks.onToggleMute();
      this.elBtnMute.textContent = muted ? '🔇' : '🔊';
    });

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

    // Atajos de teclado: Escape (cerrar modales), 1 / 3 / 4 (cambiar POV)
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!this.elGuideModal.classList.contains('hidden')) {
          this.elGuideModal.classList.add('hidden');
        }
        if (!this.elVictoryModal.classList.contains('hidden')) {
          this.elVictoryModal.classList.add('hidden');
        }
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
    // Evitar saturar la pantalla con popups repetitivos en clics rutinarios (ya se confirma en "✓ Antes")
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
      result.tone === 'error' ? 4600 : 3200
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

  private scheduleIdleHint(delayMs = IDLE_HINT_MS): void {
    this.clearIdleTimer();
    if (!this.currentHintButtonKey) return;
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

    // 1. Esquina superior izquierda: Rol activo + progreso minimalista
    this.elRoleDot.style.background = roleInfo.colorHex;
    this.elRoleDot.style.color = roleInfo.colorHex;
    this.elRoleName.textContent = roleInfo.name;

    this.elTurnDots.innerHTML = ROLE_ORDER.map((r) => {
      const info = ROLES[r];
      const isAct = state.phase !== 'COMPLETADO' && state.activeRole === r;
      const isDone =
        state.phase === 'COMPLETADO' ||
        (state.phase === 'PASO_1B_REDUCE' && state.desks[DESK_BY_ROLE[r]].microStep === 'DONE');
      const style = isAct ? `background:${info.colorHex}; border-color:#ffffff;` : '';
      return `<span class="turn-dot ${isAct ? 'active' : ''} ${isDone ? 'done' : ''}" style="${style}" title="${info.name}">${r}</span>`;
    }).join('');

    this.elPhaseTag.textContent = PHASE_LABELS[state.phase];
    const doneSheets = prog.greenSealed + prog.rarasSealed;
    this.elCountText.textContent = `${doneSheets}/${prog.total}`;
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

    // 3. Ficha contextual mínima (solo cuando hay hoja en mano, Timsort o Duplicado)
    this.renderContextSlip(engine);

    // 4. Botones de paso rápido
    const isDone = state.phase === 'COMPLETADO';
    this.elBtnFastRound.disabled = isDone;
    this.elBtnFastPhase.disabled = isDone;
    this.elBtnFastRound.style.opacity = isDone ? '0.42' : '1';
    this.elBtnFastPhase.style.opacity = isDone ? '0.42' : '1';

    // 5. Barra inferior contextual
    this.renderActionDock(engine);

    // 6. Temporizador de 3 segundos para iluminar el botón del turno actual
    if (obj.stepKey !== this.currentStepKey) {
      this.currentStepKey = obj.stepKey;
      this.currentHintButtonKey = obj.hintButtonKey;
      this.idleHintActive = false;
      this.scheduleIdleHint(IDLE_HINT_MS);
    } else {
      this.currentHintButtonKey = obj.hintButtonKey;
    }
    this.applyIdleHintClass();

    // 7. Modal de victoria al llegar a 100/100
    if (state.phase === 'COMPLETADO' && !this.victoryModalShown) {
      this.victoryModalShown = true;
      this.clearIdleTimer();
      this.showVictoryModal(engine);
    }
  }

  private renderContextSlip(engine: ArchiveGameEngine): void {
    const state = engine.getState();

    // Hoja en mano durante Fase MAP
    if (state.phase === 'PASO_1A_MAP' && state.mapHand.kind === 'SINGLE_SHEET') {
      const s = state.sheets[state.mapHand.sheetId];
      this.elContextSlip.classList.remove('hidden');
      this.elContextSlip.innerHTML = `
        <div class="slip-paper ${s.isRare ? 'rare' : ''}">
          <div class="slip-meta">
            <span class="slip-kicker">${s.isRare ? '⚠️ Excepción' : 'Hoja en mano · Solo Año'}</span>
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
              <span class="slip-kicker">⚡ Timsort · Colado ${idx + 1}/${h.intruderIds.length}</span>
              <span class="slip-sub">Bloque mayoritario: ${h.bulkSheetIds.length}h de ${h.majorityYear}</span>
            </div>
            <div class="slip-big">${intr.yearDisplay}</div>
          </div>
        `;
      } else {
        this.elContextSlip.innerHTML = `
          <div class="slip-paper timsort">
            <div class="slip-meta">
              <span class="slip-kicker">⚡ Timsort · Bloque listo</span>
              <span class="slip-sub">Mover sin barajar (${h.bulkSheetIds.length} hojas)</span>
            </div>
            <div class="slip-big">${h.majorityYear}</div>
          </div>
        `;
      }
      return;
    }

    // Alerta de duplicado en REDUCE
    if (state.phase === 'PASO_1B_REDUCE') {
      const prompt = engine.getCurrentReducePrompt();
      if (prompt?.microStep === 'MICRO_3_SELLAR' && prompt.duplicatePair.length > 0) {
        const pair = prompt.duplicatePair;
        this.elContextSlip.classList.remove('hidden');
        this.elContextSlip.innerHTML = `
          <div class="slip-paper dup">
            <div class="slip-meta">
              <span class="slip-kicker">⚠️ Posible duplicado</span>
              <span class="slip-sub">Folios #${pair[0].folioNumber} y #${pair[1].folioNumber} · ${pair[0].monthDisplay} ${prompt.year}</span>
            </div>
            <div class="slip-big" style="font-size:15px;">📌 DUP</div>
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
      title?: string
    ): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.className = `action-btn ${className}`;
      btn.textContent = text;
      btn.dataset.hintKey = hintKey;
      if (title) btn.title = title;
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
          makeBtn('🔴 Marcar Zona Roja', 'red', 'semaforo-ROJO', () =>
            this.callbacks.onTagSemaforo('ROJO')
          )
        );
      } else if (nextTag === 'AMARILLO') {
        this.elActionDock.appendChild(
          makeBtn('🟡 Marcar Zona Amarilla', 'yellow', 'semaforo-AMARILLO', () =>
            this.callbacks.onTagSemaforo('AMARILLO')
          )
        );
      } else {
        this.elActionDock.appendChild(
          makeBtn('🟢 Marcar Zona Verde', 'green', 'semaforo-VERDE', () =>
            this.callbacks.onTagSemaforo('VERDE')
          )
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
          const label = `${isTim ? '⚡' : '🔴'} ${shortLbl} (${src.sheetIds.length})`;
          const tip = occupant
            ? `En uso por ${ROLES[occupant].shortName}`
            : `Tomar de ${src.label}`;
          this.elActionDock.appendChild(
            makeBtn(label, cls, `red-${sid}`, () => this.callbacks.onPickRedSource(sid), tip)
          );
        }
        return;
      }

      // Con hoja o bloque Timsort -> 8 cajas Amarillas compactas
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
            '🚫 Probar Verde',
            'danger-outline',
            'try-green',
            () => this.callbacks.onTryRedToGreen('E3-F1'),
            'Comprobar regla: prohibido Rojo directo a Verde'
          )
        );
        this.elActionDock.appendChild(
          makeBtn('↩', '', 'cancel-hand', () => this.callbacks.onCancelHand(), 'Devolver hoja')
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
          makeBtn(
            `📅 Separar ${tInfo.shortLabel} por Mes (${range})`,
            'primary',
            'reduce-month',
            () => this.callbacks.onReduceMonth()
          )
        );
        return;
      }

      if (prompt.microStep === 'MICRO_3_SELLAR') {
        const tInfo = TURNOS[prompt.activeTurno!];
        if (prompt.duplicatePair.length > 0) {
          this.elActionDock.appendChild(
            makeBtn('📌 Post-it "POSIBLE DUP."', 'red', 'dup-flag', () =>
              this.callbacks.onResolveDuplicate('FLAG_POST_IT')
            )
          );
          this.elActionDock.appendChild(
            makeBtn('🗑️ Descartar', 'danger-outline', 'dup-discard', () =>
              this.callbacks.onResolveDuplicate('DISCARD_ONE')
            )
          );
          this.elActionDock.appendChild(
            makeBtn('📎 Fusionar', 'danger-outline', 'dup-merge', () =>
              this.callbacks.onResolveDuplicate('MERGE')
            )
          );
        } else if (!prompt.cardstockAdded) {
          this.elActionDock.appendChild(
            makeBtn(`🗂️ Cartulina ${tInfo.colorName}`, `t${tInfo.id}`, 'cardstock', () =>
              this.callbacks.onAddCardstock()
            )
          );
        } else {
          this.elActionDock.appendChild(
            makeBtn(
              `🟢 Sellar en ${prompt.targetCubicleCode}`,
              'green',
              `seal-${prompt.targetCubicleCode}`,
              () => this.callbacks.onSealCubicle(prompt.targetCubicleCode!)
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
          `⚠️ Guardar ! RARAS en ${RARAS_REVIEW_CUBICLE}`,
          'raras',
          'seal-raras',
          () => this.callbacks.onSealRaras()
        )
      );
      return;
    }

    // COMPLETADO
    this.elActionDock.appendChild(
      makeBtn('🏆 Ver resumen', 'green', 'done-summary', () => this.showVictoryModal(engine))
    );
    this.elActionDock.appendChild(
      makeBtn('🔄 Jugar otra vez', 'primary', 'done-restart', () => {
        this.victoryModalShown = false;
        this.callbacks.onReset(true);
      })
    );
  }

  private showVictoryModal(engine: ArchiveGameEngine): void {
    const p = engine.getProgress();
    const totalGreenCubicles = VALID_YEARS.length * TURNO_ORDER.length;
    this.elVictoryBody.innerHTML = `
      <p style="font-size:13.5px; line-height:1.5; margin-bottom:10px;">
        Completaron el ordenamiento físico paralelo respetando el <strong>Semáforo</strong>, la <strong>Fase MAP con Timsort</strong> y las <strong>3 micro-pasadas de REDUCE</strong> en las 3 mesas.
      </p>
      <div class="victory-stats">
        <div class="v-stat">
          <div class="v-stat-num">${p.greenSealed}/${p.validTotal}</div>
          <div class="v-stat-label">Hojas en ${totalGreenCubicles} cubículos Verdes</div>
        </div>
        <div class="v-stat">
          <div class="v-stat-num" style="color:#fbbf24;">${p.rarasSealed}/${p.rarasTotal}</div>
          <div class="v-stat-label">! RARAS separadas en ${RARAS_REVIEW_CUBICLE}</div>
        </div>
        <div class="v-stat">
          <div class="v-stat-num" style="color:#22d3ee;">${p.timsortBlocksUsed}/${p.timsortBlocksTotal}</div>
          <div class="v-stat-label">Bloques Timsort intactos</div>
        </div>
        <div class="v-stat">
          <div class="v-stat-num" style="color:#fb7185;">${p.duplicatesFlagged}/${p.duplicatesTotal}</div>
          <div class="v-stat-label">Duplicados con Post-it (0 botados)</div>
        </div>
        <div class="v-stat">
          <div class="v-stat-num" style="color:#93c5fd;">${p.turnsByRole.A} / ${p.turnsByRole.B} / ${p.turnsByRole.C}</div>
          <div class="v-stat-label">Turnos: Orlando / Felix / José</div>
        </div>
        <div class="v-stat">
          <div class="v-stat-num" style="color:${p.mistakesCount === 0 ? '#4ade80' : '#fdba74'};">${p.mistakesCount}</div>
          <div class="v-stat-label">Reglas probadas (${p.semaforoViolationsBlocked} Rojo→Verde)</div>
        </div>
      </div>
    `;
    this.elVictoryModal.classList.remove('hidden');
  }
}
