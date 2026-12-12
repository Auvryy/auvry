// Two real shutter clicks recorded from a Holga film camera (public domain, see README).
// Nothing here is synthesised: each advance plays one of the recordings,
// with a slight change of speed and level so a run of them never repeats exactly.
// On the desk, a quiet loop of music plays under everything (see README for where it came from).

const STORAGE_KEY = 'auvry:sound';

export class Sound {
  private ctx: AudioContext | null = null;
  private input: AudioNode | null = null;
  private buffers: AudioBuffer[] = [];
  private lastAt = 0;
  private turn = 0;
  private music: HTMLAudioElement | null = null;
  private musicGain: GainNode | null = null;
  private ducked = false;
  private static MUSIC_LEVEL = 0.55;
  enabled: boolean;
  /** Called whenever sound starts or stops being audible. */
  onChange: (audible: boolean) => void = () => {};

  constructor() {
    this.enabled = localStorage.getItem(STORAGE_KEY) !== 'off';
    try {
      this.ctx = new AudioContext();
      const tone = this.ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 7200; // a little of the edge off, as if heard across a room
      tone.Q.value = 0.5;
      const level = this.ctx.createGain();
      level.gain.value = 0.7;
      tone.connect(level).connect(this.ctx.destination);
      this.input = tone;
      this.ctx.addEventListener('statechange', () => this.onChange(this.audible));
    } catch {
      this.ctx = null;
    }
  }

  async load(urls: string[]) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const decoded = await Promise.all(
      urls.map((u) =>
        fetch(u)
          .then((r) => r.arrayBuffer())
          .then((b) => ctx.decodeAudioData(b))
          .catch(() => null),
      ),
    );
    this.buffers = decoded.filter((b): b is AudioBuffer => b !== null);
  }

  /** True when clicks will actually be heard. */
  get audible() {
    return this.enabled && !this.locked;
  }

  /** True while the browser still needs a click or key press before it plays sound. */
  get locked() {
    return !this.ctx || this.ctx.state !== 'running';
  }

  /**
   * Asks the browser to start sound. Inside a click or key press it always may. Outside one it
   * may too when the visitor has already interacted with the page (Chrome keeps that across a
   * refresh), when the site has a high media engagement score, or when the visitor allowed
   * autoplay for the site; otherwise the request is quietly refused and sound waits.
   */
  unlock() {
    if (!this.ctx || this.ctx.state === 'running') return Promise.resolve();
    return this.ctx.resume().catch(() => undefined);
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
    if (on) void this.unlock();
    this.fadeMusic(1.2);
    this.onChange(this.audible);
  }

  /** Starts the music loop, faded in from silence. It only plays while sound is on. */
  startMusic(url: string) {
    const ctx = this.ctx;
    if (!ctx || this.music) return;
    const el = new Audio(url);
    el.loop = true;
    el.preload = 'auto';
    const src = ctx.createMediaElementSource(el);
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(g).connect(ctx.destination);
    this.music = el;
    this.musicGain = g;
    this.fadeMusic(4);
    ctx.addEventListener('statechange', () => this.fadeMusic(2));
  }

  /** Quieter while something else is talking (the introduction film). */
  duckMusic(on: boolean) {
    if (this.ducked === on) return;
    this.ducked = on;
    this.fadeMusic(0.8);
  }

  private fadeMusic(seconds: number) {
    const ctx = this.ctx;
    const el = this.music;
    const g = this.musicGain;
    if (!ctx || !el || !g) return;
    const to = this.audible ? Sound.MUSIC_LEVEL * (this.ducked ? 0.18 : 1) : 0;
    const now = ctx.currentTime;
    g.gain.cancelScheduledValues(now);
    g.gain.setValueAtTime(g.gain.value, now);
    g.gain.linearRampToValueAtTime(to, now + seconds);
    if (to > 0 && el.paused) void el.play().catch(() => undefined);
    if (to === 0) window.setTimeout(() => !this.audible && el.pause(), seconds * 1000 + 50);
  }

  /** One frame advance. `gain` 0..1; `delay` in seconds from now. */
  click(gain = 1, delay = 0, which?: number) {
    const ctx = this.ctx;
    if (!ctx || !this.input || !this.enabled || this.buffers.length === 0 || gain <= 0.01) return;
    if (ctx.state !== 'running') {
      // the browser may allow it by now (inside a press it always does); a click only counts if it comes right away
      const asked = performance.now();
      void this.unlock().then(() => {
        if (ctx.state === 'running' && performance.now() - asked < 150) this.click(gain, delay, which);
      });
      return;
    }
    const at = ctx.currentTime + delay;
    // a mechanism can't fire twice within 40 ms; skip rather than stack
    if (delay === 0 && at - this.lastAt < 0.04) return;
    this.lastAt = at;

    const src = ctx.createBufferSource();
    src.buffer = this.buffers[(which ?? this.turn++) % this.buffers.length];
    src.playbackRate.value = 0.96 + Math.random() * 0.08;
    const g = ctx.createGain();
    g.gain.value = gain * (0.86 + Math.random() * 0.14);
    src.connect(g).connect(this.input);
    src.start(at);
  }

  dispose() {
    this.music?.pause();
    void this.ctx?.close();
  }
}
