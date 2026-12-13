// Zero-asset Web Audio API synthesizer for instant tactile booth feedback.

export class SoundSynth {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  ensure() {
    if (this.muted || typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  tone(freq, duration = 0.09, type = "triangle", gainVal = 0.12, endFreq = null) {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  playHit(combo = 1, perfect = false) {
    const base = 360 + Math.min(combo, 24) * 18;
    this.tone(base, perfect ? 0.11 : 0.08, "triangle", perfect ? 0.16 : 0.11, base * 1.25);
  }

  playGlitch() {
    this.tone(150, 0.18, "sawtooth", 0.14, 75);
  }

  playWhiff() {
    this.tone(210, 0.07, "sine", 0.07, 150);
  }

  playUpgrade() {
    this.tone(520, 0.09, "triangle", 0.13, 780);
    setTimeout(() => this.tone(780, 0.12, "triangle", 0.12, 1040), 70);
  }

  playGameOver() {
    this.tone(523, 0.12, "triangle", 0.12);
    setTimeout(() => this.tone(659, 0.12, "triangle", 0.12), 110);
    setTimeout(() => this.tone(784, 0.22, "triangle", 0.14), 220);
  }
}
