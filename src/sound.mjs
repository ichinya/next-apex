import { ZZFX } from 'zzfx';
export class RaceSound {
  constructor() {
    this.enabled = true;
    this.cuesPlayed = 0;
    this.active = new Set();
    ZZFX.volume = 0.25;
    this.samples = new Map();
  }
  unlock() {
    return this.enabled ? ZZFX.audioContext.resume().catch(() => {}) : Promise.resolve();
  }
  play(kind, speed = 0) {
    if (!this.enabled) return;
    if (ZZFX.audioContext.state !== 'running') {
      this.unlock().then(() => {
        if (ZZFX.audioContext.state === 'running') this.play(kind, speed);
      });
      return;
    }
    const presets = {
      select: [0.06, 0, 450, 0.002, 0.006, 0.035],
      turn: [0.15, 0.02, 55 + speed * 0.22, 0.035, 0.7, 0.2, 2, 1.4, 14],
      contact: [0.22, 0.08, 65, 0.002, 0.035, 0.16, 4, 1.8, -22],
      // Guardrail: a short metallic clang with a noisy scrape tail.
      wall: [0.2, 0.05, 240, 0.001, 0.04, 0.24, 2, 2.4, -5, 0, 0, 0, 0, 0.7, 0, 0.12, 0, 0.7, 0.03],
      grass: [0.08, 0.08, 100, 0.01, 0.12, 0.15, 4, 1.3],
      done: [0.11, 0, 620, 0.005, 0.025, 0.1, 1],
      finish: [0.16, 0, 523, 0.02, 0.15, 0.28, 1, 1, 0, 0, 262, 0.13],
    };
    const key = kind === 'turn' ? `${kind}-${Math.round(speed / 20) * 20}` : kind;
    if (!this.samples.has(key)) this.samples.set(key, ZZFX.buildSamples(...presets[kind]));
    const source = ZZFX.playSamples([this.samples.get(key)]);
    this.active.add(source);
    source.onended = () => this.active.delete(source);
    this.cuesPlayed++;
  }
  toggle() {
    this.enabled = !this.enabled;
    if (!this.enabled) this.stop();
    else {
      this.unlock();
    }
    return this.enabled;
  }
  stop() {
    for (const source of this.active) {
      try {
        source.stop();
      } catch {}
    }
    this.active.clear();
  }
  get stats() {
    return {
      library: 'ZzFX',
      enabled: this.enabled,
      context: ZZFX.audioContext.state,
      cuesPlayed: this.cuesPlayed,
    };
  }
}
