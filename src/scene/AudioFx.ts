/** Efectos de audio suaves sintetizados con WebAudio (sin archivos externos, silenciables) */
export class AudioFx {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (typeof window === 'undefined') return null;
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  public playTone(freq: number, duration = 0.09, type: OscillatorType = 'sine', gain = 0.06): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  public playSuccess(): void {
    this.playTone(520, 0.07, 'triangle', 0.055);
    setTimeout(() => this.playTone(680, 0.09, 'triangle', 0.055), 55);
  }

  public playTimsort(): void {
    this.playTone(440, 0.07, 'triangle', 0.06);
    setTimeout(() => this.playTone(587, 0.07, 'triangle', 0.06), 60);
    setTimeout(() => this.playTone(880, 0.12, 'triangle', 0.065), 120);
  }

  public playError(): void {
    this.playTone(210, 0.14, 'sawtooth', 0.05);
    setTimeout(() => this.playTone(165, 0.16, 'sawtooth', 0.05), 90);
  }

  public playPick(): void {
    this.playTone(390, 0.05, 'sine', 0.04);
  }
}
