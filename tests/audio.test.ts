import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sound } from '../src/audio/audio';

/** Accepts any audio node call; only the state of the context and the master volume are real. */
const param = () => ({ value: 1, setTargetAtTime: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
const node = () => ({
  gain: param(), frequency: param(), Q: param(), connect: (to: unknown) => to, start: vi.fn(), stop: vi.fn(),
});
class FakeContext {
  static last: FakeContext;
  state = 'running';
  currentTime = 0;
  sampleRate = 100;
  destination = node();
  gains: ReturnType<typeof node>[] = [];
  suspend = vi.fn(async () => void (this.state = 'suspended'));
  resume = vi.fn(async () => void (this.state = 'running'));
  close = vi.fn(async () => {});
  constructor() {
    FakeContext.last = this;
  }
  createGain() {
    const g = node();
    this.gains.push(g);
    return g;
  }
  createOscillator = node;
  createBiquadFilter = node;
  createBufferSource = node;
  createDynamicsCompressor = node;
  createConvolver = node;
  createBuffer = (_: number, length: number) => ({ getChannelData: () => new Float32Array(length) });
}

describe('muting', () => {
  let page: { hidden: boolean; listener: () => void };
  beforeEach(() => {
    vi.useFakeTimers();
    page = { hidden: false, listener: () => {} };
    vi.stubGlobal('AudioContext', FakeContext);
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('document', {
      get hidden() {
        return page.hidden;
      },
      addEventListener: (_: string, f: () => void) => (page.listener = f),
      removeEventListener: vi.fn(),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('keeps the clock running, so nothing piles up and dancers keep the beat', () => {
    const sound = new Sound();
    sound.start();
    const ctx = FakeContext.last;
    const volume = ctx.gains[0].gain.setTargetAtTime;
    const play = (seconds: number) => {
      for (let i = 0; i < seconds * 10; i++) {
        if (ctx.state === 'running') ctx.currentTime += 0.1;
        vi.advanceTimersByTime(100);
      }
      return sound.beat()!;
    };
    sound.setDance(true);
    const before = play(3);
    sound.setMuted(true);
    expect(volume).toHaveBeenLastCalledWith(0, ctx.currentTime, expect.any(Number));
    const during = play(3);
    sound.setMuted(false);
    expect(volume).toHaveBeenLastCalledWith(0.8, ctx.currentTime, expect.any(Number));
    const after = play(3);
    expect(ctx.suspend).not.toHaveBeenCalled();
    expect(during - before).toBeGreaterThan(1);
    expect(after - during).toBeCloseTo(during - before);
    sound.dispose();
  });

  it('keeps the clock running when the game starts muted', () => {
    const sound = new Sound();
    sound.setMuted(true);
    sound.start();
    vi.advanceTimersByTime(1000);
    expect(FakeContext.last.suspend).not.toHaveBeenCalled();
    expect(FakeContext.last.gains[0].gain.value).toBe(0);
    sound.dispose();
  });

  it('still sleeps in a hidden tab and wakes up again, muted or not', () => {
    const sound = new Sound();
    sound.start();
    sound.setMuted(true);
    page.hidden = true;
    page.listener();
    expect(FakeContext.last.state).toBe('suspended');
    page.hidden = false;
    page.listener();
    expect(FakeContext.last.state).toBe('running');
    sound.dispose();
  });
});
