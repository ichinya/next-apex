import { ZZFX } from 'zzfx';

const cues = {
  select: [0.07, 0, 265, 0.004, 0.004, 0.04],
  contact: [0.26, 0.02, 89, 0.003, 0.018, 0.14, 1, 1.5, -0.75],
  wall: [0.19, 0.03, 176, 0.003, 0.025, 0.16, 1, 1.4, -0.5, 0, 0, 0, 0, 0.28],
  grass: [0.12, 0, 72, 0.03, 0.04, 0.13, 1, 1.3, 0, 0, 0, 0, 0, 1.4],
  done: [0.095, 0, 183, 0.005, 0.006, 0.075, 0, 1, -0.5],
  finish: [0.2, 0, 294, 0.018, 0.16, 0.27, 1, 1, 0, 0, 146, 0.13],
};

export class RaceSound {
  constructor(music) {
    this.enabled = true;
    this.musicEnabled = true;
    this.music = music;
    const ctx = ZZFX.audioContext;
    const gain = ctx.createGain();
    gain.gain.value = 0.32;
    ctx.createMediaElementSource(music).connect(gain).connect(ctx.destination);
    this.cuesPlayed = 0;
    this.generation = 0;
    this.active = new Set();
    ZZFX.volume = 1;
    this.samples = new Map();
  }
  unlock() {
    return this.enabled ? ZZFX.audioContext.resume().catch(() => {}) : Promise.resolve();
  }
  setMusicPlaying(racing) {
    if (!racing || !this.enabled || !this.musicEnabled) {
      this.music.pause();
    } else if (this.music.paused) {
      // A quick pause or mute can interrupt a pending play request.
      this.music.play().catch(() => {});
    }
  }
  play(kind, speed = 0, throttle = 0) {
    if (!this.enabled || document.hidden) return;
    if (ZZFX.audioContext.state !== 'running') {
      const generation = this.generation;
      this.unlock().then(() => {
        if (generation === this.generation && ZZFX.audioContext.state === 'running')
          this.play(kind, speed, throttle);
      });
      return;
    }
    const band = Math.round(speed / 20);
    const load = Math.sign(throttle);
    const key = kind === 'turn' ? `turn-${band}-${load}` : kind;
    if (!this.samples.has(key)) {
      // A short, low engine pulse rises under throttle and drops under braking.
      const preset =
        kind === 'turn' ? [0.18, 0, 78 + band * 3, 0.025, 0.06, 0.16, 1, 1, load * 0.25] : cues[kind];
      this.samples.set(key, ZZFX.buildSamples(...preset));
    }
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
    this.generation++;
    this.music.pause();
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
      musicEnabled: this.musicEnabled,
      musicPlaying: !this.music.paused,
      context: ZZFX.audioContext.state,
      cuesPlayed: this.cuesPlayed,
    };
  }
}
