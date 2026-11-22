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
import type { CameraPreset } from '../scene/SceneManager';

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
  onCameraPreset: (preset: CameraPreset) => void;
  onToggleAutoFocus: () => boolean;
  onToggleMute: () => boolean;
}

const PHASE_ORDER: PhaseId[] = [
  'PASO_0_SEMAFORO',
  'PASO_1A_MAP',
  'PASO_1B_REDUCE',
  'PASO_FINAL_RARAS',
  'COMPLETADO'
];

export class HudController {
  private callbacks: HudCallbacks;
  private toastTimer: number | null = null;
  private logCollapsed = false;
  private victoryModalShown = false;
  private syncLayoutFn: (() => void) | null = null;

  // Referencias DOM
  private elCycleBadge = document.getElementById('cycle-badge')!;
  private elCurrentStep = document.getElementById('sb-current-step')!;
  private elMicroPills = document.getElementById('sb-micro-pills')!;
  private elWhatNow = document.getElementById('sb-what-now')!;
  private elNextStep = document.getElementById('sb-next-step')!;
  private elCycleDetail = document.getElementById('sb-cycle-detail')!;
  private elTurnStrip = document.getElementById('turn-strip')!;
  private elProgressChips = document.getElementById('progress-chips')!;
  private elProgressTrack = document.querySelector<HTMLElement>('.progress-bar-track')!;
  private elProgGreen = document.getElementById('prog-green')!;
  private elProgRaras = document.getElementById('prog-raras')!;
  private elProgYellow = document.getElementById('prog-yellow')!;
  private elProgRed = document.getElementById('prog-red')!;
  private elInspector = document.getElementById('inspector-card')!;
  private elLogList = document.getElementById('activity-log')!;
  private elToast = document.getElementById('toast-banner')!;
  private elActionDock = document.getElementById('action-dock')!;
  private elHoverHint = document.getElementById('hover-hint')!;
  private elGuideModal = document.getElementById('guide-modal')!;
  private elVictoryModal = document.getElementById('victory-modal')!;
  private elVictoryBody = document.getElementById('victory-body')!;
  private elSignboardPanel = document.getElementById('signboard-panel')!;
  private elRightRail = document.getElementById('right-rail')!;
  private elBottomDock = document.getElementById('bottom-dock')!;
  private elBtnMute = document.getElementById('btn-mute')!;
  private elBtnAutoFocus = document.getElementById('btn-autofocus')!;
  private elBtnFastRound = document.getElementById('btn-fast-round') as HTMLButtonElement;
  private elBtnFastPhase = document.getElementById('btn-fast-phase') as HTMLButtonElement;

  constructor(callbacks: HudCallbacks) {
    this.callbacks = callbacks;
    this.bindStaticControls();
    this.bindDynamicLayout();
  }

  private bindDynamicLayout(): void {
    const syncLayout = () => {
      const topBottom = Math.ceil(this.elSignboardPanel.getBoundingClientRect().bottom);
      const dockRect = this.elBottomDock.getBoundingClientRect();
      const bottomHeight = Math.ceil(window.innerHeight - dockRect.top);
      const topPx = topBottom + 6;
      const availableH = Math.max(96, window.innerHeight - topPx - bottomHeight - 8);
      this.elRightRail.style.top = `${topPx}px`;
      this.elRightRail.style.bottom = 'auto';
      this.elRightRail.style.maxHeight = `${availableH}px`;
      this.elToast.style.bottom = `${bottomHeight + 10}px`;

      // En pantallas compactas, si la carátula + bitácora no caben juntas, colapsar visualmente la lista de bitácora
      const inspectorVisible = !this.elInspector.classList.contains('hidden');
      const inspectorH = inspectorVisible ? this.elInspector.getBoundingClientRect().height : 0;
      const spaceForLog = availableH - inspectorH - 44;
      const toggleLogBtn = document.getElementById('btn-toggle-log') as HTMLButtonElement | null;
      if (this.logCollapsed || spaceForLog < 48) {
        this.elLogList.classList.add('hidden');
        if (toggleLogBtn) {
          const autoCompact = !this.logCollapsed && spaceForLog < 48;
          toggleLogBtn.textContent = autoCompact ? 'Compacto' : 'Mostrar';
          toggleLogBtn.disabled = autoCompact;
          toggleLogBtn.style.opacity = autoCompact ? '0.6' : '1';
        }
      } else {
        this.elLogList.classList.remove('hidden');
        this.elLogList.style.maxHeight = `${Math.min(150, Math.max(52, Math.floor(spaceForLog)))}px`;
        if (toggleLogBtn) {
          toggleLogBtn.textContent = 'Ocultar';
          toggleLogBtn.disabled = false;
          toggleLogBtn.style.opacity = '1';
        }
      }
    };

    this.syncLayoutFn = syncLayout;
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => syncLayout());
      ro.observe(this.elSignboardPanel);
      ro.observe(this.elBottomDock);
      ro.observe(this.elInspector);
    }
    window.addEventListener('resize', syncLayout);
    requestAnimationFrame(syncLayout);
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
      this.callbacks.onCameraPreset('shelves');
    });
    document.getElementById('btn-victory-restart')!.addEventListener('click', () => {
      this.elVictoryModal.classList.add('hidden');
      this.victoryModalShown = false;
      this.callbacks.onReset(true);
    });

    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!this.elGuideModal.classList.contains('hidden')) {
        this.elGuideModal.classList.add('hidden');
      }
      if (!this.elVictoryModal.classList.contains('hidden')) {
        this.elVictoryModal.classList.add('hidden');
      }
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

    this.elBtnAutoFocus.addEventListener('click', () => {
      const enabled = this.callbacks.onToggleAutoFocus();
      this.elBtnAutoFocus.classList.toggle('active', enabled);
      this.elBtnAutoFocus.textContent = enabled ? '🎯 Auto' : '🎯 Manual';
    });

    document.querySelectorAll<HTMLButtonElement>('.cam-btn[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = btn.dataset.preset as CameraPreset;
        this.callbacks.onCameraPreset(preset);
      });
    });

    const toggleLogBtn = document.getElementById('btn-toggle-log')!;
    toggleLogBtn.addEventListener('click', () => {
      this.logCollapsed = !this.logCollapsed;
      this.elLogList.classList.toggle('hidden', this.logCollapsed);
      toggleLogBtn.textContent = this.logCollapsed ? 'Mostrar' : 'Ocultar';
      if (this.syncLayoutFn) this.syncLayoutFn();
    });

    this.elBtnFastRound.addEventListener('click', () => this.callbacks.onFastRound());
    this.elBtnFastPhase.addEventListener('click', () => this.callbacks.onFastPhase());
  }

  public setHoverHint(text: string | null): void {
    this.elHoverHint.textContent =
      text ?? 'Arrastra para rotar 3D · Rueda para zoom · Haz clic en cajas, mesas o cubículos';
  }

  public showToast(result: ActionResult): void {
    this.elToast.textContent = result.feedback;
    this.elToast.className = `toast-banner tone-${result.tone}`;
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.elToast.classList.add('hidden');
    }, result.tone === 'error' ? 5200 : 3800);
  }

  public render(engine: ArchiveGameEngine): void {
    const state = engine.getState();
    const sign = engine.getSignboard();
    const prog = engine.getProgress();

    // 1. Píldoras de fase del flujo
    const curPhaseIdx = PHASE_ORDER.indexOf(state.phase);
    document.querySelectorAll<HTMLElement>('.pipe-pill').forEach((el) => {
      const phase = el.dataset.phase as PhaseId;
      const idx = PHASE_ORDER.indexOf(phase);
      el.classList.remove('active', 'done');
      if (state.phase === 'COMPLETADO' || idx < curPhaseIdx) {
        el.classList.add('done');
      } else if (idx === curPhaseIdx) {
        el.classList.add('active');
      }
    });

    // 2. Cartel de ciclo (¿Se repite o avanza?)
    this.elCycleBadge.textContent = sign.cycleBadgeText;
    this.elCycleBadge.className = `cycle-badge ${sign.cycleRepeats ? 'repeats' : 'advances'}`;

    // 3. Carteles: Paso Actual, Qué hacer ahora, Paso Siguiente
    this.elCurrentStep.textContent = sign.currentStepLabel;
    this.elWhatNow.textContent = sign.whatToDoNow;
    this.elNextStep.textContent = sign.nextStepLabel;
    this.elCycleDetail.textContent = sign.cycleDetail;

    if (sign.microStepIndex !== null) {
      this.elMicroPills.classList.remove('hidden');
      const labels = ['1/3 Turno', '2/3 Mes', '3/3 Cartulina + Verde'];
      this.elMicroPills.innerHTML = labels
        .map((lbl, idx) => {
          const stepNum = idx + 1;
          const cls =
            stepNum < sign.microStepIndex!
              ? 'done'
              : stepNum === sign.microStepIndex!
                ? 'active'
                : '';
          return `<span class="micro-pill ${cls}">${lbl}</span>`;
        })
        .join('');
    } else {
      this.elMicroPills.classList.add('hidden');
    }

    // 4. Barra de rotación de turnos A → B → C
    this.elTurnStrip.innerHTML = ROLE_ORDER.map((r, i) => {
      const info = ROLES[r];
      const isAct = state.phase !== 'COMPLETADO' && state.activeRole === r;
      const isNext = sign.nextRole === r && !isAct;
      const isDoneDesk =
        state.phase === 'PASO_1B_REDUCE' && state.desks[DESK_BY_ROLE[r]].microStep === 'DONE';
      const arrow = i < 2 ? '<span class="pipe-arrow">→</span>' : '';
      const borderStyle = isAct ? `border-color: ${info.colorHex}; background: ${info.softBgHex};` : '';
      const tag = isAct
        ? '<span class="role-tag">TURNO ACTUAL</span>'
        : isDoneDesk
          ? '<span class="role-tag">✓ LISTO</span>'
          : isNext
            ? '<span class="role-tag">SIGUIENTE</span>'
            : '';

      return `<div class="role-pill ${isAct ? 'active' : ''} ${isNext ? 'next' : ''} ${isDoneDesk ? 'finished' : ''}" style="${borderStyle}">
        <span class="role-dot" style="background:${info.colorHex}"></span>
        <span>${r} · ${info.name}</span>
        ${tag}
      </div>${arrow}`;
    }).join('');

    // 5. Progreso de las 100 hojas (conservación visible)
    const yellowTotal = prog.yellowCentral + prog.yellowDesks;
    const totalDiv = Math.max(1, prog.total);
    const rarasLabel =
      state.phase === 'PASO_1A_MAP' && prog.rarasPending > 0
        ? `${prog.rarasPending}/${prog.rarasTotal} caja`
        : `${prog.rarasSealed}/${prog.rarasTotal}`;
    this.elProgressChips.innerHTML = `
      <span class="p-chip red">🔴 Rojo: ${prog.red}</span>
      <span class="p-chip yellow">🟡 Amarillo: ${yellowTotal}</span>
      <span class="p-chip green">🟢 Verde: ${prog.greenSealed}/${prog.validTotal}</span>
      <span class="p-chip raras">⚠️ !RARAS: ${rarasLabel}</span>
      <span class="p-chip dup">📌 DUP: ${prog.duplicatesFlagged}/${prog.duplicatesTotal}</span>
      <span class="p-chip">⚡ Timsort: ${prog.timsortBlocksUsed}/${prog.timsortBlocksTotal}</span>
    `;

    this.elProgressTrack.setAttribute('aria-label', `Progreso de ${prog.total} hojas`);
    this.elProgGreen.style.width = `${(prog.greenSealed / totalDiv) * 100}%`;
    this.elProgRaras.style.width = `${(prog.rarasSealed / totalDiv) * 100}%`;
    this.elProgYellow.style.width = `${((yellowTotal + prog.rarasPending) / totalDiv) * 100}%`;
    this.elProgRed.style.width = `${(prog.red / totalDiv) * 100}%`;

    // 6. Botones de Paso Rápido (desactivar si ya completó)
    const isDone = state.phase === 'COMPLETADO';
    this.elBtnFastRound.disabled = isDone;
    this.elBtnFastPhase.disabled = isDone;
    this.elBtnFastRound.style.opacity = isDone ? '0.45' : '1';
    this.elBtnFastPhase.style.opacity = isDone ? '0.45' : '1';

    // 7. Panel lateral derecho: Carátula simulada + Bitácora
    this.renderInspector(engine);
    this.renderLog(engine);

    // 8. Barra inferior contextual de acciones
    this.renderActionDock(engine);

    // 9. Modal de victoria al llegar a 100/100
    if (state.phase === 'COMPLETADO' && !this.victoryModalShown) {
      this.victoryModalShown = true;
      this.showVictoryModal(engine);
    }

    if (this.syncLayoutFn) {
      requestAnimationFrame(this.syncLayoutFn);
    }
  }

  private renderInspector(engine: ArchiveGameEngine): void {
    const state = engine.getState();

    // En MAP con hoja en mano
    if (state.phase === 'PASO_1A_MAP' && state.mapHand.kind === 'SINGLE_SHEET') {
      const s = state.sheets[state.mapHand.sheetId];
      const tText = s.turno ? TURNOS[s.turno].shortLabel : 'Sin turno';
      this.elInspector.classList.remove('hidden');
      this.elInspector.innerHTML = `
        <div class="sheet-cover">
          <div class="cover-header">
            <span>CARÁTULA SIMULADA · FASE MAP</span>
            <span>FOLIO #${String(s.folioNumber).padStart(3, '0')}</span>
          </div>
          <div class="cover-focus-box ${s.isRare ? 'rare' : ''}">
            <div class="cover-focus-label">${s.isRare ? '⚠️ EXCEPCIÓN (! RARAS)' : 'LEE SOLO EL AÑO'}</div>
            <div class="cover-focus-val">${s.yearDisplay}</div>
          </div>
          <div class="cover-meta-row">
            <div class="cover-meta-item dim">Mes (ignorar en MAP)<strong>${s.monthDisplay}</strong></div>
            <div class="cover-meta-item dim">Turno (ignorar en MAP)<strong>${tText}</strong></div>
          </div>
          <div class="cover-meta-item dim">Expediente ficticio: <strong>${s.expCode}</strong></div>
        </div>
        <div class="cover-note">Deposita en la <strong>Caja Amarilla</strong> de ese año (clic en 3D o abajo). Nunca directo a Verde.</div>
      `;
      return;
    }

    // En MAP con bloque Timsort
    if (state.phase === 'PASO_1A_MAP' && state.mapHand.kind === 'TIMSORT_BLOCK') {
      const h = state.mapHand;
      const nextIdx = h.extractedIntruderIds.length;
      const hasColado = nextIdx < h.intruderIds.length;
      if (hasColado) {
        const intr = state.sheets[h.intruderIds[nextIdx]];
        this.elInspector.classList.remove('hidden');
        this.elInspector.innerHTML = `
          <div class="timsort-banner">
            <strong>⚡ ATAJO TIMSORT · PASO 1 DE 2</strong><br/>
            Bloque mayoritario: <strong>${h.bulkSheetIds.length} hojas de ${h.majorityYear}</strong>.<br/>
            Colado ${nextIdx + 1} de ${h.intruderIds.length} por sacar:
          </div>
          <div class="sheet-cover" style="margin-top:8px;">
            <div class="cover-header">
              <span>COLADO DETECTADO</span>
              <span>FOLIO #${String(intr.folioNumber).padStart(3, '0')}</span>
            </div>
            <div class="cover-focus-box rare">
              <div class="cover-focus-label">SACAR A SU CAJA AMARILLA</div>
              <div class="cover-focus-val">${intr.yearDisplay}</div>
            </div>
          </div>
        `;
      } else {
        this.elInspector.classList.remove('hidden');
        this.elInspector.innerHTML = `
          <div class="timsort-banner">
            <strong>⚡ ATAJO TIMSORT · PASO 2 DE 2</strong><br/>
            ¡Todos los colados salieron! Ahora mueve el <strong>bloque entero de ${h.bulkSheetIds.length} hojas (${h.majorityYear})</strong> de una sola vez a la Caja Amarilla <strong>${h.majorityYear}</strong> sin desarmarlo.
          </div>
        `;
      }
      return;
    }

    // En REDUCE
    if (state.phase === 'PASO_1B_REDUCE') {
      const prompt = engine.getCurrentReducePrompt();
      if (prompt) {
        this.elInspector.classList.remove('hidden');

        if (prompt.microStep === 'MICRO_1_TURNO') {
          const tInfo = TURNOS[prompt.turnoInHand!];
          const folios = prompt.sheets.map((s) => `#${String(s.folioNumber).padStart(3, '0')}`).join(', ');
          this.elInspector.innerHTML = `
            <div class="sheet-cover">
              <div class="cover-header">
                <span>MICRO 1/3 · SOLO TURNO</span>
                <span>AÑO ${prompt.year}</span>
              </div>
              <div class="cover-focus-box" style="background:${tInfo.colorHex}26; border-color:${tInfo.colorHex};">
                <div class="cover-focus-label" style="color:#0f172a;">LOTE EN MANO (${prompt.sheets.length} HOJAS)</div>
                <div class="cover-focus-val" style="font-size:20px;">${tInfo.shortLabel}</div>
              </div>
              <div class="cover-meta-item">Folios ficticios: <strong>${folios}</strong></div>
            </div>
          `;
          return;
        }

        if (prompt.microStep === 'MICRO_2_MES') {
          const tInfo = TURNOS[prompt.activeTurno!];
          const monthsList = prompt.sheets.map((s) => `${s.monthDisplay} (#${s.folioNumber})`).join(' · ');
          this.elInspector.innerHTML = `
            <div class="sheet-cover">
              <div class="cover-header">
                <span>MICRO 2/3 · SOLO MES</span>
                <span>${prompt.year} · ${tInfo.shortLabel}</span>
              </div>
              <div class="cover-focus-box">
                <div class="cover-focus-label">SEPARAR EN MESES (${prompt.year === 2026 ? 'Ene–Nov' : 'Ene–Dic'})</div>
                <div class="cover-focus-val" style="font-size:18px;">${prompt.sheets.length} hojas listas</div>
              </div>
              <div class="cover-meta-item">Meses del montón: <strong>${monthsList}</strong></div>
            </div>
          `;
          return;
        }

        if (prompt.microStep === 'MICRO_3_SELLAR') {
          const tInfo = TURNOS[prompt.activeTurno!];
          const orderedList = prompt.sheets
            .map((s) => `${s.monthDisplay} #${s.folioNumber}${s.duplicateFlagged ? ' 📌' : ''}`)
            .join(' → ');

          const dupHtml =
            prompt.duplicatePair.length > 0
              ? `<div class="dup-alert-box" style="margin-bottom:8px;">
                  <strong>⚠️ ¡SOSPECHA DE DUPLICADO!</strong><br/>
                  Folios <strong>#${prompt.duplicatePair[0].folioNumber}</strong> y <strong>#${prompt.duplicatePair[1].folioNumber}</strong> comparten expediente <code>${prompt.duplicatePair[0].expCode}</code> en <strong>${prompt.duplicatePair[0].monthDisplay} ${prompt.year}</strong>.
                </div>`
              : '';

          this.elInspector.innerHTML = `
            ${dupHtml}
            <div class="sheet-cover">
              <div class="cover-header">
                <span>MICRO 3/3 · SELLAR VERDE</span>
                <span>DESTINO ${prompt.targetCubicleCode}</span>
              </div>
              <div class="cover-focus-box" style="background:${tInfo.colorHex}26; border-color:${tInfo.colorHex};">
                <div class="cover-focus-label" style="color:#0f172a;">${prompt.cardstockAdded ? '✓ CARTULINA COLOCADA' : 'AÑADIR CARTULINA DE COLOR'}</div>
                <div class="cover-focus-val" style="font-size:19px;">${prompt.year} · ${tInfo.shortLabel}</div>
              </div>
              <div class="cover-meta-item">Orden Ene→Dic: <strong>${orderedList}</strong></div>
            </div>
          `;
          return;
        }
      }
    }

    this.elInspector.classList.add('hidden');
  }

  private renderLog(engine: ArchiveGameEngine): void {
    const entries = engine.getState().log.slice(0, 14);
    this.elLogList.innerHTML = entries
      .map(
        (e) =>
          `<li class="tone-${e.tone}"><strong>[T${e.turnNumber}·${e.role}]</strong> ${e.message}</li>`
      )
      .join('');
  }

  private renderActionDock(engine: ArchiveGameEngine): void {
    const state = engine.getState();
    const role = ROLES[state.activeRole];
    this.elActionDock.innerHTML = '';

    // PASO 0: SEMÁFORO DE ZONAS
    if (state.phase === 'PASO_0_SEMAFORO') {
      const nextTag: SemaforoTarget = !state.semaforoTagged.ROJO
        ? 'ROJO'
        : !state.semaforoTagged.AMARILLO
          ? 'AMARILLO'
          : 'VERDE';

      const title = document.createElement('div');
      title.className = 'dock-title';
      title.textContent = `Paso 0 · Turno de ${role.name} (Rol ${role.id}) — Clic en el cuarto 3D o usa el botón:`;
      this.elActionDock.appendChild(title);

      const row = document.createElement('div');
      row.className = 'dock-btn-row';

      const btn = document.createElement('button');
      if (nextTag === 'ROJO') {
        btn.className = 'action-btn red';
        btn.textContent = '🔴 Etiquetar ZONA ROJA (Cajas del piso y estantes sin auditar)';
      } else if (nextTag === 'AMARILLO') {
        btn.className = 'action-btn yellow';
        btn.textContent = '🟡 Etiquetar ZONA AMARILLA (8 cajas centrales + 3 mesas)';
      } else {
        btn.className = 'action-btn green';
        btn.textContent = '🟢 Sellar ZONA VERDE inicial (Cubículos vacíos · Prohibido Rojo→Verde)';
      }
      btn.addEventListener('click', () => this.callbacks.onTagSemaforo(nextTag));
      row.appendChild(btn);
      this.elActionDock.appendChild(row);
      return;
    }

    // PASO 1A: FASE MAP
    if (state.phase === 'PASO_1A_MAP') {
      const hand = state.mapHand;

      if (hand.kind === 'NONE') {
        const recId = engine.getRecommendedRedSourceId(state.activeRole);
        const title = document.createElement('div');
        title.className = 'dock-title';
        title.textContent = `Fase MAP · ${role.name} (Rol ${role.id}): Elige una fuente ROJA para vaciar en paralelo (o haz clic en 3D):`;
        this.elActionDock.appendChild(title);

        const row = document.createElement('div');
        row.className = 'dock-btn-row';

        for (const sid of engine.getNonEmptyRedSources()) {
          const src = state.redSources[sid];
          const isTim = Boolean(src.timsortMajorityYear && !src.timsortUsed);
          const isRec = sid === recId;
          const occupant = engine.getRedSourceOccupant(sid, state.activeRole);
          const btn = document.createElement('button');
          btn.className = `action-btn ${isTim ? 'timsort' : 'red'} ${isRec ? 'suggested' : ''} ${occupant ? 'occupied' : ''}`;
          const shortLbl = src.cubicleCode ? src.cubicleCode : src.id.replace('CAJA_PISO_', 'Caja #');
          const occSuffix = occupant ? ` · 👤${occupant}` : '';
          btn.textContent = `${isRec ? '⭐ ' : ''}${isTim ? '⚡ ' : '🔴 '}${shortLbl} (${src.sheetIds.length}h${isTim ? ' Timsort' : ''}${occSuffix})`;
          if (occupant) {
            btn.title = `${ROLES[occupant].shortName} (Rol ${occupant}) ya está vaciando esta fuente en paralelo`;
          }
          btn.addEventListener('click', () => this.callbacks.onPickRedSource(sid));
          row.appendChild(btn);
        }

        this.elActionDock.appendChild(row);
        return;
      }

      // Con hoja o bloque Timsort en mano -> 8 cajas Amarillas
      const title = document.createElement('div');
      title.className = 'dock-title';
      title.textContent =
        hand.kind === 'TIMSORT_BLOCK'
          ? hand.extractedIntruderIds.length < hand.intruderIds.length
            ? `⚡ Atajo Timsort (${role.shortName}): Deposita el colado en su Caja Amarilla:`
            : `⚡ Atajo Timsort (${role.shortName}): Deposita el bloque de ${hand.bulkSheetIds.length} hojas en Caja Amarilla ${hand.majorityYear}:`
          : `Fase MAP (${role.shortName}): Deposita la hoja en su Caja Amarilla (lee SOLO el Año):`;
      this.elActionDock.appendChild(title);

      const row = document.createElement('div');
      row.className = 'dock-btn-row';

      for (const key of YELLOW_BOX_KEYS) {
        const count = state.yellowBoxes[key].length;
        const btn = document.createElement('button');
        btn.className = `action-btn ${key === 'RARAS' ? 'raras' : 'yellow'}`;
        btn.textContent = `${key === 'RARAS' ? '⚠️ ! RARAS' : `📦 ${key}`} (${count})`;
        btn.addEventListener('click', () => this.callbacks.onDepositYellow(key));
        row.appendChild(btn);
      }

      // Botón pedagógico para comprobar la regla estricta Rojo -> Verde
      if (hand.kind === 'SINGLE_SHEET') {
        const testGreenBtn = document.createElement('button');
        testGreenBtn.className = 'action-btn danger-outline';
        testGreenBtn.title = 'Probar la regla del Semáforo (está prohibido)';
        testGreenBtn.textContent = '🚫 Probar meter a Verde';
        testGreenBtn.addEventListener('click', () => this.callbacks.onTryRedToGreen('E3-F1'));
        row.appendChild(testGreenBtn);

        const cancelBtn = document.createElement('button');
        cancelBtn.className = 'action-btn';
        cancelBtn.textContent = '↩ Cambiar caja';
        cancelBtn.addEventListener('click', () => this.callbacks.onCancelHand());
        row.appendChild(cancelBtn);
      }

      this.elActionDock.appendChild(row);
      return;
    }

    // PASO 1B: FASE REDUCE
    if (state.phase === 'PASO_1B_REDUCE') {
      const prompt = engine.getCurrentReducePrompt();
      if (!prompt) return;

      const title = document.createElement('div');
      title.className = 'dock-title';
      title.textContent = `Fase REDUCE · ${role.name} (${role.deskLabel}) · Año ${prompt.year}:`;
      this.elActionDock.appendChild(title);

      const row = document.createElement('div');
      row.className = 'dock-btn-row';

      if (prompt.microStep === 'MICRO_1_TURNO') {
        for (const t of TURNO_ORDER) {
          const tInfo = TURNOS[t];
          const btn = document.createElement('button');
          btn.className = `action-btn t${t}`;
          btn.textContent = `Pila ${tInfo.shortLabel}`;
          btn.addEventListener('click', () => this.callbacks.onReduceTurno(t));
          row.appendChild(btn);
        }
      } else if (prompt.microStep === 'MICRO_2_MES') {
        const tInfo = TURNOS[prompt.activeTurno!];
        const btn = document.createElement('button');
        btn.className = 'action-btn primary';
        btn.textContent = `📅 Separar ${prompt.year} · ${tInfo.shortLabel} (${prompt.sheets.length}h) por Mes (${prompt.year === 2026 ? 'Ene–Nov' : 'Ene–Dic'})`;
        btn.addEventListener('click', () => this.callbacks.onReduceMonth());
        row.appendChild(btn);
      } else if (prompt.microStep === 'MICRO_3_SELLAR') {
        const tInfo = TURNOS[prompt.activeTurno!];

        if (prompt.duplicatePair.length > 0) {
          const btnFlag = document.createElement('button');
          btnFlag.className = 'action-btn red';
          btnFlag.textContent = '📌 Pegar Post-it Rojo "POSIBLE DUP." (conservar ambos folios)';
          btnFlag.addEventListener('click', () => this.callbacks.onResolveDuplicate('FLAG_POST_IT'));
          row.appendChild(btnFlag);

          const btnDiscard = document.createElement('button');
          btnDiscard.className = 'action-btn danger-outline';
          btnDiscard.textContent = '🗑️ Descartar una copia';
          btnDiscard.addEventListener('click', () => this.callbacks.onResolveDuplicate('DISCARD_ONE'));
          row.appendChild(btnDiscard);

          const btnMerge = document.createElement('button');
          btnMerge.className = 'action-btn danger-outline';
          btnMerge.textContent = '📎 Fusionar en 1 folio';
          btnMerge.addEventListener('click', () => this.callbacks.onResolveDuplicate('MERGE'));
          row.appendChild(btnMerge);
        } else if (!prompt.cardstockAdded) {
          const btnCard = document.createElement('button');
          btnCard.className = `action-btn t${tInfo.id}`;
          btnCard.textContent = `🗂️ Añadir Cartulina ${tInfo.colorName.toUpperCase()} (${tInfo.shortLabel})`;
          btnCard.addEventListener('click', () => this.callbacks.onAddCardstock());
          row.appendChild(btnCard);
        } else {
          const btnSeal = document.createElement('button');
          btnSeal.className = 'action-btn green';
          btnSeal.textContent = `🟢 Guardar y Sellar en Cubículo VERDE ${prompt.targetCubicleCode} (o clic en el estante 3D)`;
          btnSeal.addEventListener('click', () => this.callbacks.onSealCubicle(prompt.targetCubicleCode!));
          row.appendChild(btnSeal);
        }
      }

      this.elActionDock.appendChild(row);
      return;
    }

    // CIERRE: ! RARAS
    if (state.phase === 'PASO_FINAL_RARAS') {
      const title = document.createElement('div');
      title.className = 'dock-title';
      title.textContent = 'Cierre · Turno de José Sócola (Rol C · Líder de Proyecto):';
      this.elActionDock.appendChild(title);

      const row = document.createElement('div');
      row.className = 'dock-btn-row';
      const btn = document.createElement('button');
      btn.className = 'action-btn raras';
      btn.textContent = `⚠️ Resguardar ${state.yellowBoxes.RARAS.length} hojas ! RARAS separadas en ${RARAS_REVIEW_CUBICLE} (Revisión Líder)`;
      btn.addEventListener('click', () => this.callbacks.onSealRaras());
      row.appendChild(btn);
      this.elActionDock.appendChild(row);
      return;
    }

    // COMPLETADO
    const prog = engine.getProgress();
    const title = document.createElement('div');
    title.className = 'dock-title';
    title.textContent = `🏁 Simulación completada (${prog.greenSealed + prog.rarasSealed}/${prog.total} hojas ordenadas en paralelo):`;
    this.elActionDock.appendChild(title);

    const row = document.createElement('div');
    row.className = 'dock-btn-row';

    const btnSummary = document.createElement('button');
    btnSummary.className = 'action-btn green';
    btnSummary.textContent = '🏆 Ver resumen de la jornada';
    btnSummary.addEventListener('click', () => this.showVictoryModal(engine));
    row.appendChild(btnSummary);

    const btnRestart = document.createElement('button');
    btnRestart.className = 'action-btn primary';
    btnRestart.textContent = '🔄 Jugar otra vez (mezcla nueva)';
    btnRestart.addEventListener('click', () => {
      this.victoryModalShown = false;
      this.callbacks.onReset(true);
    });
    row.appendChild(btnRestart);
    this.elActionDock.appendChild(row);
  }

  private showVictoryModal(engine: ArchiveGameEngine): void {
    const p = engine.getProgress();
    const totalGreenCubicles = VALID_YEARS.length * TURNO_ORDER.length;
    this.elVictoryBody.innerHTML = `
      <p style="font-size:14px; line-height:1.5; margin-bottom:10px;">
        El equipo completó el ordenamiento físico paralelo respetando el <strong>Semáforo de Zonas</strong>, la <strong>Fase MAP con Atajo Timsort</strong> y las <strong>3 micro-pasadas de la Fase REDUCE</strong> en las 3 mesas independientes.
      </p>
      <div class="victory-stats">
        <div class="v-stat">
          <div class="v-stat-num">${p.greenSealed}/${p.validTotal}</div>
          <div class="v-stat-label">Hojas selladas en ${totalGreenCubicles} cubículos Verdes (E1-F1..E${VALID_YEARS.length}-F${TURNO_ORDER.length})</div>
        </div>
        <div class="v-stat">
          <div class="v-stat-num" style="color:#fbbf24;">${p.rarasSealed}/${p.rarasTotal}</div>
          <div class="v-stat-label">Hojas ! RARAS separadas en ${RARAS_REVIEW_CUBICLE}</div>
        </div>
        <div class="v-stat">
          <div class="v-stat-num" style="color:#22d3ee;">${p.timsortBlocksUsed}/${p.timsortBlocksTotal}</div>
          <div class="v-stat-label">Bloques Timsort movidos sin barajar</div>
        </div>
        <div class="v-stat">
          <div class="v-stat-num" style="color:#fb7185;">${p.duplicatesFlagged}/${p.duplicatesTotal}</div>
          <div class="v-stat-label">Pares duplicados con Post-it Rojo (0 destruidos)</div>
        </div>
        <div class="v-stat">
          <div class="v-stat-num" style="color:#93c5fd;">${p.turnsByRole.A} / ${p.turnsByRole.B} / ${p.turnsByRole.C}</div>
          <div class="v-stat-label">Turnos: Orlando / Felix / José</div>
        </div>
        <div class="v-stat">
          <div class="v-stat-num" style="color:${p.mistakesCount === 0 ? '#4ade80' : '#fdba74'};">${p.mistakesCount}</div>
          <div class="v-stat-label">Correcciones educativas (${p.semaforoViolationsBlocked} Rojo→Verde)</div>
        </div>
      </div>
    `;
    this.elVictoryModal.classList.remove('hidden');
  }
}
