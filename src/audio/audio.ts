import { clamp } from '../core/math';

type Note = [name: string | null, eighths: number];

const parse = (s: string): Note[] =>
  s.trim().split(/\s+/).map((tok) => {
    const [n, len] = tok.split(':');
    return [n === '-' ? null : n, Number(len)];
  });

/** Traditional melodies, long in the public domain. Lengths are in eighth notes. */
const SILENT_NIGHT = {
  melody: parse(`G4:3 A4:1 G4:2 E4:6 G4:3 A4:1 G4:2 E4:6 D5:4 D5:2 B4:6 C5:4 C5:2 G4:6
    A4:4 A4:2 C5:3 B4:1 A4:2 G4:3 A4:1 G4:2 E4:6 A4:4 A4:2 C5:3 B4:1 A4:2 G4:3 A4:1 G4:2 E4:6
    D5:4 D5:2 F5:3 D5:1 B4:2 C5:6 E5:6 C5:3 G4:1 E4:2 G4:3 F4:1 D4:2 C4:12`),
  chords: 'C C C C G G C C F F C C F F C C G G C C C G C C'.split(' '),
  bar: 6,
  eighth: 0.27,
};
const JINGLE_BELLS = {
  melody: parse(`E4:2 E4:2 E4:4 E4:2 E4:2 E4:4 E4:2 G4:2 C4:3 D4:1 E4:8
    F4:2 F4:2 F4:3 F4:1 F4:2 E4:2 E4:2 E4:1 E4:1 E4:2 D4:2 D4:2 E4:2 D4:4 G4:4
    E4:2 E4:2 E4:4 E4:2 E4:2 E4:4 E4:2 G4:2 C4:3 D4:1 E4:8
    F4:2 F4:2 F4:3 F4:1 F4:2 E4:2 E4:2 E4:1 E4:1 G4:2 G4:2 F4:2 D4:2 C4:8`),
  chords: 'C C C C F C G G C C C C F C G C'.split(' '),
  bar: 8,
  eighth: 0.25,
};
type Tune = typeof SILENT_NIGHT;

const SEMI: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const freq = (n: string, shift = 0) => 440 * 2 ** ((SEMI[n[0]] + (Number(n[1]) - 4) * 12 - 9 + shift) / 12);
const CHORD: Record<string, string[]> = { C: ['C3', 'G3', 'E4'], F: ['F3', 'C4', 'A3'], G: ['G3', 'D4', 'B3'] };

export const DANCE_BEAT = JINGLE_BELLS.eighth * 2;

/** All sound is made on the fly; there are no audio files. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private music!: GainNode;
  private echo!: ConvolverNode;
  private noise!: AudioBuffer;
  private rollGain!: GainNode;
  private rollFilter!: BiquadFilterNode;
  private windGain!: GainNode;
  private crunchDebt = 0;
  private timer = 0;
  private queueTime = 0;
  private noteIndex = 0;
  private barIndex = 0;
  private barTime = 0;
  private tune: Tune = SILENT_NIGHT;
  private danceStart = 0;
  private muteTimer = 0;
  private onVisibility = () => {
    if (!this.ctx) return;
    if (document.hidden || this.muted) void this.ctx.suspend();
    else void this.ctx.resume();
  };
  muted = false;

  /** Must be called from a click or key press, or the browser stays silent. */
  start(): void {
    if (this.ctx) {
      if (!this.muted) void this.ctx.resume();
      return;
    }
    let ctx: AudioContext;
    try {
      ctx = new AudioContext();
    } catch {
      return; // no audio device: the game works silently
    }
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    const limiter = ctx.createDynamicsCompressor();
    this.master.connect(limiter).connect(ctx.destination);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    const tail = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 1.5), ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = tail.getChannelData(ch);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3.2;
    }
    this.echo = ctx.createConvolver();
    this.echo.buffer = tail;
    const wet = ctx.createGain();
    wet.gain.value = 0.32;
    this.echo.connect(wet).connect(this.master);

    this.music = ctx.createGain();
    this.music.gain.value = 0.42;
    this.music.connect(this.master);
    this.music.connect(this.echo);

    const loop = (type: BiquadFilterType, f: number, q: number) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = f;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(this.master);
      src.start();
      return { filter, gain };
    };
    const wind = loop('bandpass', 330, 0.7);
    this.windGain = wind.gain;
    this.windGain.gain.setTargetAtTime(0.035, ctx.currentTime, 2);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const depth = ctx.createGain();
    depth.gain.value = 170;
    lfo.connect(depth).connect(wind.filter.frequency);
    lfo.start();
    const roll = loop('lowpass', 500, 0.4);
    this.rollFilter = roll.filter;
    this.rollGain = roll.gain;

    this.queueTime = ctx.currentTime + 1.2;
    this.barTime = this.queueTime;
    this.timer = window.setInterval(() => this.schedule(), 120);
    document.addEventListener('visibilitychange', this.onVisibility);
    if (this.muted) void ctx.suspend();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    clearTimeout(this.muteTimer);
    if (!this.ctx) return;
    if (m) {
      this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      this.muteTimer = window.setTimeout(() => {
        if (this.muted && this.ctx?.state === 'running') void this.ctx.suspend();
      }, 180);
    } else {
      if (!document.hidden) void this.ctx.resume();
      this.master.gain.setTargetAtTime(0.8, this.ctx.currentTime, 0.08);
    }
  }

  // ───────────── Music box
  private pluck(f: number, t: number, vol: number, long = 1.9): void {
    const ctx = this.ctx!;
    for (const [mult, v, len] of [[1, 1, 1], [2.0, 0.28, 0.6], [4.07, 0.16, 0.25], [6.9, 0.06, 0.12]]) {
      if (f * mult > 12000) continue;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f * mult;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol * v, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + long * len);
      o.connect(g).connect(this.music);
      o.start(t);
      o.stop(t + long * len + 0.05);
    }
  }

  private sleigh(t: number, vol: number): void {
    this.burst(t, 0.09, 'highpass', 7200, vol);
    this.burst(t + 0.03, 0.05, 'bandpass', 9800, vol * 0.7);
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const horizon = ctx.currentTime + 0.4;
    if (this.queueTime < ctx.currentTime - 1) {
      // Timers sleep in hidden tabs; pick the tune up again without a pile of late notes.
      this.restart(ctx.currentTime + 0.3);
    }
    const { melody, chords, bar, eighth } = this.tune;
    const dancing = this.tune === JINGLE_BELLS;
    while (this.queueTime < horizon && this.noteIndex < melody.length) {
      const [n, len] = melody[this.noteIndex++];
      if (n) this.pluck(freq(n, 12), this.queueTime, dancing ? 0.2 : 0.17);
      this.queueTime += len * eighth;
    }
    while (this.barTime < horizon && this.barIndex < chords.length) {
      const c = CHORD[chords[this.barIndex++]];
      if (dancing) {
        for (let b = 0; b < 4; b++) {
          this.pluck(freq(c[b % 2 ? 2 : b === 2 ? 1 : 0], b % 2 ? 12 : 0), this.barTime + b * eighth * 2, 0.1, 0.8);
          this.sleigh(this.barTime + b * eighth * 2, 0.05);
          this.sleigh(this.barTime + (b * 2 + 1) * eighth, 0.022);
        }
      } else {
        [0, 1, 2].forEach((k) => this.pluck(freq(c[k]), this.barTime + k * eighth * 2, 0.075, 2.4));
      }
      this.barTime += bar * eighth;
    }
    if (this.noteIndex >= melody.length && this.barIndex >= chords.length && ctx.currentTime > this.queueTime - 0.4) {
      // The dance tune is a whole number of beats long, so dancers just keep counting.
      this.restart(dancing ? this.queueTime : ctx.currentTime + 7, dancing);
    }
  }

  private restart(t: number, looping = false): void {
    this.noteIndex = 0;
    this.barIndex = 0;
    this.queueTime = t;
    this.barTime = t;
    if (this.tune === JINGLE_BELLS && !looping) this.danceStart = t;
  }

  setDance(on: boolean): void {
    const tune = on ? JINGLE_BELLS : SILENT_NIGHT;
    if (tune === this.tune) return;
    this.tune = tune;
    if (this.ctx) this.restart(this.ctx.currentTime + (on ? 0.35 : 3));
  }

  /** Beat position of the dance tune, or null when only silence or no audio is available. */
  beat(): number | null {
    if (!this.ctx || this.ctx.state !== 'running' || this.tune !== JINGLE_BELLS) return null;
    return Math.max(0, (this.ctx.currentTime - this.danceStart) / DANCE_BEAT);
  }

  // ───────────── Effects
  private burst(t: number, len: number, type: BiquadFilterType, f: number, vol: number, q = 0.8): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = f;
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(0.006, len / 4));
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    src.connect(filter).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.5, len + 0.05);
  }

  private tone(f0: number, f1: number, len: number, vol: number, type: OscillatorType = 'sine', delay = 0): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g);
    g.connect(this.master);
    g.connect(this.echo);
    o.start(t);
    o.stop(t + len + 0.05);
  }

  /** Called every frame; speed in metres per second, 0 when nothing rolls. */
  rolling(speed: number, radius: number, dt: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const k = clamp(speed / 7, 0, 1);
    this.rollGain.gain.setTargetAtTime(k * (0.05 + radius * 0.1), ctx.currentTime, 0.05);
    this.rollFilter.frequency.setTargetAtTime(760 - radius * 430 + k * 260, ctx.currentTime, 0.08);
    if (speed < 0.2) return;
    // Packed snow squeaks in little grains.
    this.crunchDebt += dt * speed * 6.5;
    while (this.crunchDebt > 1) {
      this.crunchDebt -= 1;
      this.burst(ctx.currentTime + Math.random() * 0.03, 0.03 + Math.random() * 0.045, 'bandpass', 900 + Math.random() * 1900, 0.05 + 0.09 * k, 2.2);
    }
  }

  thump(size = 0.5): void {
    if (!this.ctx) return;
    this.tone(150 - size * 60, 46, 0.24, 0.42);
    this.burst(this.ctx.currentTime, 0.2, 'lowpass', 1300, 0.42);
    for (let i = 0; i < 5; i++) this.burst(this.ctx.currentTime + 0.02 + Math.random() * 0.14, 0.04, 'bandpass', 1500 + Math.random() * 1500, 0.1, 2);
  }
  lift(): void {
    if (this.ctx) this.tone(230, 480, 0.16, 0.09);
  }
  place(): void {
    if (!this.ctx) return;
    this.burst(this.ctx.currentTime, 0.06, 'bandpass', 1700, 0.24, 1.4);
    this.tone(660 + Math.random() * 90, 990, 0.12, 0.1);
  }
  remove(): void {
    if (!this.ctx) return;
    this.tone(560, 270, 0.15, 0.1);
    this.burst(this.ctx.currentTime, 0.1, 'lowpass', 900, 0.16);
  }
  nope(): void {
    if (!this.ctx) return;
    this.tone(220, 180, 0.12, 0.1, 'triangle');
    this.tone(180, 150, 0.16, 0.1, 'triangle', 0.13);
  }
  click(): void {
    if (this.ctx) this.tone(880, 720, 0.05, 0.05);
  }
  gather(): void {
    if (!this.ctx) return;
    ['C4', 'E4', 'G4', 'B4', 'C5', 'D5', 'E5', 'G5', 'B5', 'C6', 'D6', 'E6'].forEach((n, i) => {
      this.tone(freq(n), freq(n) * 1.002, 0.8, 0.055 + i * 0.004, 'sine', 0.2 + i * 0.155 - i * i * 0.0015);
    });
  }
  magic(): void {
    if (!this.ctx) return;
    ['C5', 'E5', 'G5', 'C6', 'E6', 'G6'].forEach((n, i) => this.tone(freq(n), freq(n), 1.7, 0.1, 'sine', i * 0.045));
    this.burst(this.ctx.currentTime, 0.9, 'highpass', 5200, 0.12);
    this.tone(120, 50, 0.5, 0.3);
  }
  hello(): void {
    if (!this.ctx) return;
    [[330, 420], [420, 520], [390, 610]].forEach(([a, b], i) => this.tone(a, b, 0.15, 0.13, 'triangle', i * 0.17));
  }
  giggle(): void {
    if (!this.ctx) return;
    for (let i = 0; i < 4; i++) this.tone(500 + i * 40 + Math.random() * 50, 620 + i * 30, 0.09, 0.1, 'triangle', i * 0.1);
  }
  shutter(): void {
    if (!this.ctx) return;
    this.burst(this.ctx.currentTime, 0.04, 'highpass', 2600, 0.35);
    this.burst(this.ctx.currentTime + 0.09, 0.06, 'highpass', 1900, 0.3);
  }

  dispose(): void {
    clearInterval(this.timer);
    clearTimeout(this.muteTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    void this.ctx?.close();
  }
}
