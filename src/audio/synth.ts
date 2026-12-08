import { THEME, type SfxId, type SimEvent, type ThemeId } from '../core/types';

const MUTE_STORAGE_KEY = 'paperboing_muted';

// Warm C-major pentatonic scale frequencies (Hz)
const PENTATONIC_SPARK = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5] as const;

export type ToySfxId = SfxId | 'cardFlip' | 'diceRattle';

const SFX_PRIORITY: Record<ToySfxId, number> = {
  win: 10,
  scanOk: 9,
  scanErr: 9,
  boing: 8,
  teleport: 8,
  speed: 7,
  shakePop: 7,
  spark: 6,
  switchClick: 6,
  critterBoop: 6,
  crumble: 5,
  diceRattle: 5,
  jump: 4,
  cardFlip: 4,
  stamp: 3,
  skate: 2,
  uiPop: 2,
  step: 1,
};

const EVENT_COOLDOWN_MS: Record<ToySfxId, number> = {
  step: 90,
  skate: 95,
  jump: 60,
  boing: 70,
  speed: 120,
  teleport: 120,
  crumble: 85,
  spark: 50,
  shakePop: 110,
  win: 300,
  stamp: 35,
  uiPop: 30,
  scanOk: 150,
  scanErr: 150,
  switchClick: 75,
  critterBoop: 75,
  cardFlip: 60,
  diceRattle: 120,
};

const MAX_EVENTS_PER_BATCH = 4;

interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): unknown;
  linearRampToValueAtTime(value: number, endTime: number): unknown;
  exponentialRampToValueAtTime(value: number, endTime: number): unknown;
}

interface AudioNodeLike {
  connect(destination: AudioNodeLike): unknown;
  disconnect?: () => void;
}

interface GainNodeLike extends AudioNodeLike {
  gain: AudioParamLike;
}

interface OscillatorNodeLike extends AudioNodeLike {
  type: OscillatorType;
  frequency: AudioParamLike;
  onended?: (() => void) | null;
  start(when?: number): void;
  stop(when?: number): void;
}

interface BiquadFilterNodeLike extends AudioNodeLike {
  type: BiquadFilterType;
  frequency: AudioParamLike;
  Q?: AudioParamLike;
}

interface AudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

interface BufferSourceNodeLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  onended?: (() => void) | null;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly state?: string;
  readonly sampleRate?: number;
  readonly destination: AudioNodeLike;
  resume?: () => Promise<void> | void;
  close?: () => Promise<void> | void;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
  createOscillator(): OscillatorNodeLike;
  createGain(): GainNodeLike;
  createBiquadFilter?: () => BiquadFilterNodeLike;
  createBuffer?: (channels: number, length: number, sampleRate: number) => AudioBufferLike;
  createBufferSource?: () => BufferSourceNodeLike;
}

type AudioContextCtor = new () => AudioContextLike;

function getGlobalAudioContextCtor(): AudioContextCtor | null {
  const g = globalThis as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function safeDisconnect(node: AudioNodeLike | null | undefined): void {
  if (!node || typeof node.disconnect !== 'function') return;
  try {
    node.disconnect();
  } catch {
    // Ignore already-disconnected node errors on Safari/WebKit.
  }
}

interface SharedFilterBuses {
  lowpassWarm: BiquadFilterNodeLike;
  lowpassMid: BiquadFilterNodeLike;
  lowpassBright: BiquadFilterNodeLike;
  bandpassWarm: BiquadFilterNodeLike;
  bandpassCrisp: BiquadFilterNodeLike;
}

function resolvePitchMultiplier(pitch?: number): number {
  if (pitch === undefined || !Number.isFinite(pitch) || pitch <= 0) {
    return 1;
  }
  if (pitch > 2.5) {
    const idx = Math.min(PENTATONIC_SPARK.length - 1, Math.floor(pitch) - 1);
    const base = PENTATONIC_SPARK[0];
    const target = PENTATONIC_SPARK[Math.max(0, idx)] ?? base;
    return target / base;
  }
  return clamp(pitch, 0.5, 2.5);
}

function readPersistedMute(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem(MUTE_STORAGE_KEY);
    return raw === '1' || raw === 'true';
  } catch {
    return false;
  }
}

function writePersistedMute(muted: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
  } catch {
    // Ignore storage failures in private browsing or locked tablets.
  }
}

export class ToySynth {
  private readonly ownsContext: boolean;
  private ctx: AudioContextLike | null = null;
  private masterGain: GainNodeLike | null = null;
  private filterBuses: SharedFilterBuses | null = null;
  private filterBusesFailed = false;
  private noiseBuffer: AudioBufferLike | null = null;
  private stateChangeHandler: (() => void) | null = null;
  private primed = false;
  private resumeFailed = false;
  private lastResumeAttemptMs = 0;
  private sessionInterrupted = false;
  private clockFrozen = false;
  private lastClockTime: number | null = null;
  private lastClockCheckMs = 0;
  private lastSoundScheduledMs = 0;
  private muted: boolean;
  private themeId: ThemeId = THEME.MEADOW;
  private stepParity = 0;
  private sparkStreak = 0;
  private lastSparkTimeMs = 0;
  private lastEventTimeMs: Partial<Record<ToySfxId, number>> = {};

  constructor(audioContext?: AudioContextLike) {
    this.ownsContext = !audioContext;
    this.muted = readPersistedMute();
    if (audioContext) {
      this.attachContext(audioContext);
    }
  }

  private detachContext(closeOld: boolean): void {
    const oldCtx = this.ctx;
    const oldHandler = this.stateChangeHandler;
    this.ctx = null;
    this.stateChangeHandler = null;
    this.primed = false;
    this.resumeFailed = false;
    this.lastResumeAttemptMs = 0;
    this.sessionInterrupted = false;
    this.clockFrozen = false;
    this.lastClockTime = null;
    this.lastClockCheckMs = 0;
    this.lastSoundScheduledMs = 0;
    this.noiseBuffer = null;

    if (this.filterBuses) {
      safeDisconnect(this.filterBuses.lowpassWarm);
      safeDisconnect(this.filterBuses.lowpassMid);
      safeDisconnect(this.filterBuses.lowpassBright);
      safeDisconnect(this.filterBuses.bandpassWarm);
      safeDisconnect(this.filterBuses.bandpassCrisp);
      this.filterBuses = null;
    }
    this.filterBusesFailed = false;

    safeDisconnect(this.masterGain);
    this.masterGain = null;

    if (oldCtx) {
      if (oldHandler && typeof oldCtx.removeEventListener === 'function') {
        try {
          oldCtx.removeEventListener('statechange', oldHandler);
        } catch {
          // Ignore listener cleanup errors.
        }
      }
      if (
        closeOld &&
        this.ownsContext &&
        typeof oldCtx.close === 'function' &&
        oldCtx.state !== 'closed'
      ) {
        try {
          const res = oldCtx.close();
          if (res && typeof (res as Promise<void>).catch === 'function') {
            (res as Promise<void>).catch(() => {});
          }
        } catch {
          // Ignore close errors on already-disposed contexts.
        }
      }
    }
  }

  private attachContext(ctx: AudioContextLike): void {
    this.ctx = ctx;
    this.noiseBuffer = null;
    this.filterBuses = null;
    this.filterBusesFailed = false;
    this.primed = false;
    this.resumeFailed = false;
    this.lastResumeAttemptMs = 0;
    this.sessionInterrupted = ctx.state === 'interrupted';
    this.clockFrozen = false;
    this.lastClockTime = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
    this.lastClockCheckMs = Date.now();
    this.lastSoundScheduledMs = 0;

    if (typeof ctx.addEventListener === 'function') {
      const onStateChange = (): void => {
        if (this.ctx !== ctx) return;
        const st = ctx.state;
        if (st === 'interrupted' || st === 'closed') {
          this.sessionInterrupted = true;
          this.primed = false;
        } else if (st === 'running') {
          this.resumeFailed = false;
          this.clockFrozen = false;
          this.lastClockTime = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
          this.lastClockCheckMs = Date.now();
        }
      };
      this.stateChangeHandler = onStateChange;
      try {
        ctx.addEventListener('statechange', onStateChange);
      } catch {
        this.stateChangeHandler = null;
      }
    }

    try {
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.72, ctx.currentTime);
      master.connect(ctx.destination);
      this.masterGain = master;
    } catch {
      this.masterGain = null;
    }
  }

  private sampleClockHealth(ctx: AudioContextLike): void {
    if (!this.ownsContext) return;
    if (ctx.state === 'closed') {
      this.clockFrozen = true;
      return;
    }
    if (ctx.state !== 'running') return;
    const now = Date.now();
    const t = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
    if (this.lastClockTime === null) {
      this.lastClockTime = t;
      this.lastClockCheckMs = now;
      return;
    }
    if (t > this.lastClockTime + 0.0005) {
      this.lastClockTime = t;
      this.lastClockCheckMs = now;
      this.clockFrozen = false;
      this.sessionInterrupted = false;
      return;
    }
    if (
      now - this.lastClockCheckMs >= 650 &&
      (this.sessionInterrupted || this.lastSoundScheduledMs >= this.lastClockCheckMs)
    ) {
      this.clockFrozen = true;
    }
  }

  private isContextUnusable(ctx: AudioContextLike): boolean {
    return ctx.state === 'closed' || this.resumeFailed || this.clockFrozen;
  }

  private primeContext(ctx: AudioContextLike): void {
    if (!this.ownsContext || this.primed) return;
    if (typeof ctx.createBuffer !== 'function' || typeof ctx.createBufferSource !== 'function') {
      this.primed = true;
      return;
    }
    try {
      const sampleRate = ctx.sampleRate ?? 22050;
      const buf = ctx.createBuffer(1, 1, sampleRate);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.onended = () => {
        src.onended = null;
        safeDisconnect(src);
      };
      src.connect(ctx.destination);
      src.start(0);
      if (ctx.state === 'running') {
        this.primed = true;
      }
    } catch {
      // Ignore warm-up kick errors on restricted audio hardware.
    }
  }

  private ensureFilterBuses(ctx: AudioContextLike): SharedFilterBuses | null {
    if (this.filterBuses) return this.filterBuses;
    if (this.filterBusesFailed || typeof ctx.createBiquadFilter !== 'function') {
      return null;
    }
    const out = this.getOutputNode(ctx);
    try {
      const makeBus = (type: BiquadFilterType, freqHz: number, q?: number): BiquadFilterNodeLike => {
        const filter = ctx.createBiquadFilter!();
        filter.type = type;
        filter.frequency.setValueAtTime(freqHz, ctx.currentTime);
        if (q !== undefined && filter.Q) {
          filter.Q.setValueAtTime(q, ctx.currentTime);
        }
        filter.connect(out);
        return filter;
      };
      this.filterBuses = {
        lowpassWarm: makeBus('lowpass', 1400),
        lowpassMid: makeBus('lowpass', 2600),
        lowpassBright: makeBus('lowpass', 4200),
        bandpassWarm: makeBus('bandpass', 2600, 1.4),
        bandpassCrisp: makeBus('bandpass', 4500, 1.4),
      };
      return this.filterBuses;
    } catch {
      this.filterBusesFailed = true;
      return null;
    }
  }

  private attachAutoDisconnect(
    source: OscillatorNodeLike | BufferSourceNodeLike,
    gain: GainNodeLike,
  ): void {
    source.onended = () => {
      source.onended = null;
      safeDisconnect(source);
      safeDisconnect(gain);
    };
  }

  private ensureContext(): AudioContextLike | null {
    if (this.ctx) {
      if (this.ownsContext && this.ctx.state === 'closed') {
        this.detachContext(false);
      } else {
        return this.ctx;
      }
    }
    const Ctor = getGlobalAudioContextCtor();
    if (!Ctor) {
      return null;
    }
    try {
      const ctx = new Ctor();
      this.attachContext(ctx);
      return ctx;
    } catch {
      return null;
    }
  }

  private getOutputNode(ctx: AudioContextLike): AudioNodeLike {
    return this.masterGain ?? ctx.destination;
  }

  private maybeResume(ctx: AudioContextLike): Promise<void> | null {
    if (
      (ctx.state === 'suspended' || ctx.state === 'interrupted') &&
      typeof ctx.resume === 'function'
    ) {
      if (this.lastResumeAttemptMs === 0) {
        this.lastResumeAttemptMs = Date.now();
      }
      try {
        const res = ctx.resume();
        if (res && typeof (res as Promise<void>).then === 'function') {
          return (res as Promise<void>).then(
            () => {
              if (this.ctx !== ctx) return;
              if ((ctx.state as string | undefined) === 'running') {
                this.resumeFailed = false;
                this.lastResumeAttemptMs = 0;
                this.clockFrozen = false;
                this.sessionInterrupted = false;
                this.primed = true;
                this.lastClockTime = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
                this.lastClockCheckMs = Date.now();
              }
            },
            () => {
              if (this.ctx === ctx) {
                this.resumeFailed = true;
              }
            },
          );
        }
        if ((ctx.state as string | undefined) === 'running') {
          this.resumeFailed = false;
          this.lastResumeAttemptMs = 0;
          this.clockFrozen = false;
          this.sessionInterrupted = false;
        }
      } catch {
        this.resumeFailed = true;
      }
    }
    return null;
  }

  public isAudioLocked(): boolean {
    if (this.muted) return false;
    if (!this.ctx) {
      return getGlobalAudioContextCtor() !== null;
    }
    this.sampleClockHealth(this.ctx);
    return (
      this.ctx.state === 'suspended' ||
      this.ctx.state === 'interrupted' ||
      this.ctx.state === 'closed' ||
      this.clockFrozen ||
      this.resumeFailed
    );
  }

  public needsGestureRecovery(): boolean {
    if (this.muted) return false;
    if (!this.ctx) {
      return getGlobalAudioContextCtor() !== null;
    }
    this.sampleClockHealth(this.ctx);
    return (
      this.ctx.state !== 'running' ||
      !this.primed ||
      this.sessionInterrupted ||
      this.clockFrozen ||
      this.resumeFailed
    );
  }

  public markSessionInterrupted(): void {
    if (!this.ctx) return;
    this.sessionInterrupted = true;
    this.primed = false;
    this.lastClockTime = Number.isFinite(this.ctx.currentTime) ? this.ctx.currentTime : 0;
    this.lastClockCheckMs = Date.now();
  }

  public handlePageReturn(): void {
    if (!this.ctx) return;
    this.markSessionInterrupted();
    if (!this.muted) {
      this.maybeResume(this.ctx);
    }
  }

  unlock(forceRecreate = false): void {
    if (this.ownsContext && this.ctx) {
      this.sampleClockHealth(this.ctx);
      const resumeHung =
        (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') &&
        this.lastResumeAttemptMs > 0 &&
        Date.now() - this.lastResumeAttemptMs >= 450;
      if (
        forceRecreate ||
        resumeHung ||
        this.isContextUnusable(this.ctx) ||
        (this.sessionInterrupted && this.ctx.state !== 'running')
      ) {
        this.detachContext(true);
      }
    }
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.maybeResume(ctx);
    this.primeContext(ctx);
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    writePersistedMute(this.muted);
  }

  toggleMute(): boolean {
    const nextMuted = !this.muted;
    this.setMuted(nextMuted);
    if (!nextMuted) {
      // Unmuting inside a user gesture acts as a self-healing audio reset for
      // wedged iOS/Safari audio sessions (tab switch, screen lock, camera scan, audio route change).
      this.unlock(this.ownsContext && this.ctx !== null);
    }
    return this.muted;
  }

  setTheme(themeId: ThemeId): void {
    this.themeId = themeId;
  }

  getTheme(): ThemeId {
    return this.themeId;
  }

  play(sound: ToySfxId, pitch?: number): void {
    if (this.muted) return;
    if (this.ownsContext && this.ctx) {
      this.sampleClockHealth(this.ctx);
      if (this.isContextUnusable(this.ctx)) {
        this.detachContext(true);
      }
    }
    const ctx = this.ensureContext();
    if (!ctx) return;
    const resumePromise = this.maybeResume(ctx);
    this.primeContext(ctx);
    if (this.ownsContext && (ctx.state === 'suspended' || ctx.state === 'interrupted')) {
      if (resumePromise) {
        void resumePromise.then(() => {
          if (this.muted || this.ctx !== ctx || ctx.state !== 'running') return;
          this.lastSoundScheduledMs = Date.now();
          this.scheduleSound(ctx, sound, ctx.currentTime, pitch);
        });
      }
      return;
    }
    this.lastSoundScheduledMs = Date.now();
    const startTime = ctx.currentTime;
    this.scheduleSound(ctx, sound, startTime, pitch);
  }

  playEvents(events: readonly SimEvent[]): void {
    if (this.muted || events.length === 0) return;

    const sfxEvents: Array<{ sound: ToySfxId; pitch?: number }> = [];
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (ev && ev.type === 'sfx') {
        sfxEvents.push({ sound: ev.sound, pitch: ev.pitch });
      }
    }
    if (sfxEvents.length === 0) return;

    // Never construct a new AudioContext inside rAF outside a real user gesture.
    if (this.ownsContext && !this.ctx) return;

    const ctx = this.ensureContext();
    if (!ctx) return;
    this.sampleClockHealth(ctx);
    if (this.ownsContext) {
      if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
        this.maybeResume(ctx);
        return;
      }
      if (ctx.state === 'closed' || this.clockFrozen) {
        return;
      }
    } else {
      this.maybeResume(ctx);
    }

    // Prioritize high-impact toy feedback so simultaneous sparks/steps never clip.
    sfxEvents.sort((a, b) => SFX_PRIORITY[b.sound] - SFX_PRIORITY[a.sound]);

    const nowMs = Date.now();
    const seenInBatch = new Map<ToySfxId, number>();
    let playedCount = 0;
    let sparkStaggerIndex = 0;
    let boingStaggerIndex = 0;

    for (let i = 0; i < sfxEvents.length; i++) {
      if (playedCount >= MAX_EVENTS_PER_BATCH) break;
      const item = sfxEvents[i];
      if (!item) continue;

      const batchCount = seenInBatch.get(item.sound) ?? 0;
      const maxInBatch = item.sound === 'spark' || item.sound === 'boing' ? 2 : 1;
      if (batchCount >= maxInBatch) continue;

      const lastMs = this.lastEventTimeMs[item.sound];
      const cooldown = EVENT_COOLDOWN_MS[item.sound];
      if (batchCount === 0 && lastMs !== undefined && nowMs - lastMs < cooldown) {
        continue;
      }

      let staggerSec = 0;
      if (item.sound === 'spark') {
        staggerSec = sparkStaggerIndex * 0.05;
        sparkStaggerIndex++;
      } else if (item.sound === 'boing') {
        staggerSec = boingStaggerIndex * 0.025;
        boingStaggerIndex++;
      }

      this.scheduleSound(ctx, item.sound, ctx.currentTime + staggerSec, item.pitch);
      seenInBatch.set(item.sound, batchCount + 1);
      this.lastEventTimeMs[item.sound] = nowMs;
      this.lastSoundScheduledMs = nowMs;
      playedCount++;
    }
  }

  private createVoiceTarget(
    ctx: AudioContextLike,
    cutoffHz?: number,
    filterType: BiquadFilterType = 'lowpass',
  ): AudioNodeLike {
    const out = this.getOutputNode(ctx);
    if (!cutoffHz) {
      return out;
    }
    const buses = this.ensureFilterBuses(ctx);
    if (!buses) {
      return out;
    }
    if (filterType === 'bandpass') {
      return cutoffHz <= 3400 ? buses.bandpassWarm : buses.bandpassCrisp;
    }
    if (cutoffHz <= 1850) {
      return buses.lowpassWarm;
    }
    if (cutoffHz <= 3450) {
      return buses.lowpassMid;
    }
    return buses.lowpassBright;
  }

  private playTone(
    ctx: AudioContextLike,
    opts: {
      type: OscillatorType;
      startTime: number;
      duration: number;
      startFreq: number;
      endFreq?: number;
      peakGain: number;
      attack?: number;
      cutoffHz?: number;
      linearSweep?: boolean;
    },
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const target = this.createVoiceTarget(ctx, opts.cutoffHz);

    const t0 = opts.startTime;
    const attack = opts.attack ?? 0.005;
    const tEnd = t0 + opts.duration;
    const f0 = Math.max(40, opts.startFreq);
    const f1 = Math.max(40, opts.endFreq ?? opts.startFreq);

    osc.type = opts.type;
    osc.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) {
      if (opts.linearSweep) {
        osc.frequency.linearRampToValueAtTime(f1, tEnd);
      } else {
        osc.frequency.exponentialRampToValueAtTime(f1, tEnd);
      }
    }

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(opts.peakGain, t0 + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, tEnd);

    this.attachAutoDisconnect(osc, gain);
    osc.connect(gain);
    gain.connect(target);
    osc.start(t0);
    osc.stop(tEnd + 0.01);
  }

  private playNoiseBurst(
    ctx: AudioContextLike,
    startTime: number,
    duration: number,
    peakGain: number,
    centerFreq: number,
  ): void {
    if (
      typeof ctx.createBuffer !== 'function' ||
      typeof ctx.createBufferSource !== 'function'
    ) {
      // Gentle percussive triangle fallback for minimal audio environments.
      this.playTone(ctx, {
        type: 'triangle',
        startTime,
        duration: Math.min(duration, 0.08),
        startFreq: centerFreq * 0.65,
        endFreq: centerFreq * 0.9,
        peakGain: peakGain * 0.45,
        attack: 0.004,
      });
      return;
    }

    try {
      const sampleRate = ctx.sampleRate ?? 44100;
      if (!this.noiseBuffer) {
        const length = Math.max(1024, Math.floor(sampleRate * 0.25));
        const buffer = ctx.createBuffer(1, length, sampleRate);
        const data = buffer.getChannelData(0);
        // Deterministic LCG white noise (zero external randomness).
        let seed = 0x51a7b3d1;
        for (let i = 0; i < data.length; i++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          data[i] = (seed / 0xffffffff) * 2 - 1;
        }
        this.noiseBuffer = buffer;
      }

      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      const target = this.createVoiceTarget(ctx, centerFreq, 'bandpass');

      src.buffer = this.noiseBuffer;
      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

      this.attachAutoDisconnect(src, gain);
      src.connect(gain);
      gain.connect(target);
      src.start(startTime);
      src.stop(startTime + duration + 0.01);
    } catch {
      // Graceful no-op if buffer playback fails.
    }
  }

  private scheduleSound(
    ctx: AudioContextLike,
    sound: ToySfxId,
    t: number,
    pitch?: number,
  ): void {
    const mult = resolvePitchMultiplier(pitch);
    const isWinter = this.themeId === THEME.WINTER;

    switch (sound) {
      case 'step': {
        this.stepParity = this.stepParity === 0 ? 1 : 0;
        if (isWinter) {
          // Crisp snow-crunch step (~4200Hz filtered LCG noise + soft muted snow thud)
          const crunchFreq = (this.stepParity === 0 ? 4100 : 4400) * Math.min(1.25, mult);
          this.playNoiseBurst(ctx, t, 0.048, 0.11, crunchFreq);
          const thud = (this.stepParity === 0 ? 205 : 228) * mult;
          this.playTone(ctx, {
            type: 'triangle',
            startTime: t,
            duration: 0.036,
            startFreq: thud,
            endFreq: thud * 0.62,
            peakGain: 0.08,
            attack: 0.003,
            cutoffHz: 900,
          });
          break;
        }
        // Soft 35ms hollow woodblock tick with subtle left/right alternation
        const base = (this.stepParity === 0 ? 330 : 362) * mult;
        this.playTone(ctx, {
          type: 'triangle',
          startTime: t,
          duration: 0.035,
          startFreq: base,
          endFreq: base * 0.64,
          peakGain: 0.11,
          attack: 0.002,
          cutoffHz: 1400,
        });
        break;
      }

      case 'skate': {
        // Glassy ice-skate crystalline tap + subtle high ice-edge shimmer (works in any theme on TILE.ICE)
        this.stepParity = this.stepParity === 0 ? 1 : 0;
        const skateBase = (this.stepParity === 0 ? 1046.5 : 1174.66) * mult;
        this.playTone(ctx, {
          type: 'sine',
          startTime: t,
          duration: 0.065,
          startFreq: skateBase,
          endFreq: skateBase * 1.12,
          peakGain: 0.11,
          attack: 0.002,
          cutoffHz: 4600,
        });
        this.playTone(ctx, {
          type: 'sine',
          startTime: t,
          duration: 0.042,
          startFreq: skateBase * 2.76,
          endFreq: skateBase * 2.76,
          peakGain: 0.045,
          attack: 0.001,
        });
        this.playNoiseBurst(ctx, t, 0.04, 0.065, 5200);
        break;
      }

      case 'jump': {
        // Cheerful rising sine chirp + soft warm woody undertone
        this.playTone(ctx, {
          type: 'sine',
          startTime: t,
          duration: 0.135,
          startFreq: 329.63 * mult,
          endFreq: 659.25 * mult,
          peakGain: 0.2,
          attack: 0.005,
          cutoffHz: 2600,
        });
        this.playTone(ctx, {
          type: 'triangle',
          startTime: t,
          duration: 0.09,
          startFreq: 261.63 * mult,
          endFreq: 523.25 * mult,
          peakGain: 0.08,
          attack: 0.004,
          cutoffHz: 1800,
        });
        break;
      }

      case 'boing': {
        // Woody pop + rubbery elastic spring twang (140 -> 560Hz pitch wobble)
        this.playTone(ctx, {
          type: 'triangle',
          startTime: t,
          duration: 0.048,
          startFreq: 230 * mult,
          endFreq: 120 * mult,
          peakGain: 0.17,
          attack: 0.002,
          cutoffHz: 1400,
        });

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const target = this.createVoiceTarget(ctx, 2400);

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(140 * mult, t);
        osc.frequency.exponentialRampToValueAtTime(420 * mult, t + 0.055);
        osc.frequency.exponentialRampToValueAtTime(280 * mult, t + 0.105);
        osc.frequency.exponentialRampToValueAtTime(560 * mult, t + 0.175);
        osc.frequency.exponentialRampToValueAtTime(430 * mult, t + 0.24);
        osc.frequency.exponentialRampToValueAtTime(523.25 * mult, t + 0.32);
        osc.frequency.exponentialRampToValueAtTime(465 * mult, t + 0.4);

        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(0.24, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);

        this.attachAutoDisconnect(osc, gain);
        osc.connect(gain);
        gain.connect(target);
        osc.start(t);
        osc.stop(t + 0.43);

        // Soft sleigh-bell bounce shimmer in Winter theme
        if (isWinter) {
          this.playTone(ctx, {
            type: 'sine',
            startTime: t + 0.015,
            duration: 0.14,
            startFreq: 2093.0 * mult,
            endFreq: 2093.0 * mult,
            peakGain: 0.055,
            attack: 0.002,
          });
          this.playTone(ctx, {
            type: 'sine',
            startTime: t + 0.04,
            duration: 0.12,
            startFreq: 2637.02 * mult,
            endFreq: 2637.02 * mult,
            peakGain: 0.045,
            attack: 0.002,
          });
        }
        break;
      }

      case 'speed': {
        // Crisp maraca whoosh + bubbly 3-note rising chiptune arpeggio (C5-E5-G5)
        this.playNoiseBurst(ctx, t, 0.14, 0.12, 2400);
        const notes = [523.25, 659.25, 783.99];
        for (let i = 0; i < notes.length; i++) {
          const noteFreq = (notes[i] ?? 523.25) * mult;
          const nt = t + i * 0.055;
          this.playTone(ctx, {
            type: 'triangle',
            startTime: nt,
            duration: 0.1,
            startFreq: noteFreq * 0.94,
            endFreq: noteFreq,
            peakGain: 0.17,
            attack: 0.005,
            cutoffHz: 2800,
          });
          this.playTone(ctx, {
            type: 'sine',
            startTime: nt,
            duration: 0.09,
            startFreq: noteFreq * 2,
            endFreq: noteFreq * 2,
            peakGain: 0.05,
            attack: 0.004,
          });
        }
        break;
      }

      case 'teleport': {
        // Shimmering dual-sine octave bell swirl
        const oscLow = ctx.createOscillator();
        const gainLow = ctx.createGain();
        const targetLow = this.createVoiceTarget(ctx, 3600);
        oscLow.type = 'sine';
        oscLow.frequency.setValueAtTime(523.25 * mult, t);
        oscLow.frequency.exponentialRampToValueAtTime(783.99 * mult, t + 0.15);
        oscLow.frequency.exponentialRampToValueAtTime(1046.5 * mult, t + 0.34);
        gainLow.gain.setValueAtTime(0.0001, t);
        gainLow.gain.linearRampToValueAtTime(0.18, t + 0.02);
        gainLow.gain.exponentialRampToValueAtTime(0.0001, t + 0.36);
        this.attachAutoDisconnect(oscLow, gainLow);
        oscLow.connect(gainLow);
        gainLow.connect(targetLow);
        oscLow.start(t);
        oscLow.stop(t + 0.37);

        const oscHigh = ctx.createOscillator();
        const gainHigh = ctx.createGain();
        const targetHigh = this.createVoiceTarget(ctx, 4200);
        oscHigh.type = 'sine';
        oscHigh.frequency.setValueAtTime(1046.5 * mult, t + 0.025);
        oscHigh.frequency.exponentialRampToValueAtTime(1567.98 * mult, t + 0.18);
        oscHigh.frequency.exponentialRampToValueAtTime(2093.0 * mult, t + 0.36);
        gainHigh.gain.setValueAtTime(0.0001, t + 0.025);
        gainHigh.gain.linearRampToValueAtTime(0.09, t + 0.05);
        gainHigh.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
        this.attachAutoDisconnect(oscHigh, gainHigh);
        oscHigh.connect(gainHigh);
        gainHigh.connect(targetHigh);
        oscHigh.start(t + 0.025);
        oscHigh.stop(t + 0.39);

        // Bell sparkle accent
        this.playTone(ctx, {
          type: 'sine',
          startTime: t + 0.09,
          duration: 0.22,
          startFreq: 1318.51 * mult,
          endFreq: 1318.51 * mult,
          peakGain: 0.07,
          attack: 0.008,
        });
        break;
      }

      case 'crumble': {
        if (isWinter) {
          // Crisp cracking-ice crystalline taps + frosty drop
          const iceTaps = [880, 740, 622];
          for (let i = 0; i < iceTaps.length; i++) {
            const f = (iceTaps[i] ?? 740) * mult;
            this.playTone(ctx, {
              type: 'sine',
              startTime: t + i * 0.048,
              duration: 0.045,
              startFreq: f,
              endFreq: f * 0.82,
              peakGain: 0.13,
              attack: 0.002,
              cutoffHz: 3800,
            });
            this.playTone(ctx, {
              type: 'sine',
              startTime: t + i * 0.048,
              duration: 0.032,
              startFreq: f * 2.76,
              endFreq: f * 2.4,
              peakGain: 0.045,
              attack: 0.001,
            });
          }
          this.playNoiseBurst(ctx, t + 0.09, 0.09, 0.08, 4600);
          break;
        }
        // 3 rapid wooden rattle taps + soft hollow drop
        const taps = [415, 365, 310];
        for (let i = 0; i < taps.length; i++) {
          const f = (taps[i] ?? 350) * mult;
          this.playTone(ctx, {
            type: 'triangle',
            startTime: t + i * 0.05,
            duration: 0.038,
            startFreq: f,
            endFreq: f * 0.72,
            peakGain: 0.14,
            attack: 0.002,
            cutoffHz: 1600,
          });
        }
        this.playTone(ctx, {
          type: 'sine',
          startTime: t + 0.16,
          duration: 0.135,
          startFreq: 245 * mult,
          endFreq: 120 * mult,
          peakGain: 0.15,
          attack: 0.005,
          cutoffHz: 1100,
        });
        break;
      }

      case 'spark': {
        // Warm marimba/kalimba pentatonic plink (climbs pitch on streak or via pitch param)
        let baseFreq: number;
        if (pitch !== undefined && Number.isFinite(pitch) && pitch > 0) {
          baseFreq = PENTATONIC_SPARK[0] * resolvePitchMultiplier(pitch);
        } else {
          const nowMs = Date.now();
          if (nowMs - this.lastSparkTimeMs < 1400) {
            this.sparkStreak = (this.sparkStreak + 1) % PENTATONIC_SPARK.length;
          } else {
            this.sparkStreak = 0;
          }
          this.lastSparkTimeMs = nowMs;
          baseFreq = PENTATONIC_SPARK[this.sparkStreak] ?? PENTATONIC_SPARK[0];
        }

        if (isWinter) {
          // Original C-major pentatonic celesta / ice-chime (sine + 2.76x bell partial + 3x shimmer)
          this.playTone(ctx, {
            type: 'sine',
            startTime: t,
            duration: 0.28,
            startFreq: baseFreq,
            endFreq: baseFreq,
            peakGain: 0.19,
            attack: 0.003,
            cutoffHz: 4600,
          });
          this.playTone(ctx, {
            type: 'sine',
            startTime: t,
            duration: 0.15,
            startFreq: baseFreq * 2.76,
            endFreq: baseFreq * 2.76,
            peakGain: 0.075,
            attack: 0.002,
          });
          this.playTone(ctx, {
            type: 'sine',
            startTime: t + 0.012,
            duration: 0.19,
            startFreq: baseFreq * 3.0,
            endFreq: baseFreq * 3.0,
            peakGain: 0.045,
            attack: 0.003,
          });
          break;
        }

        // Fundamental kalimba body
        this.playTone(ctx, {
          type: 'sine',
          startTime: t,
          duration: 0.24,
          startFreq: baseFreq,
          endFreq: baseFreq,
          peakGain: 0.21,
          attack: 0.004,
          cutoffHz: 3200,
        });
        // Warm wooden mallet overtone
        this.playTone(ctx, {
          type: 'triangle',
          startTime: t,
          duration: 0.075,
          startFreq: baseFreq * 2,
          endFreq: baseFreq * 2,
          peakGain: 0.08,
          attack: 0.002,
          cutoffHz: 3600,
        });
        break;
      }

      case 'shakePop': {
        // Silly cartoon bubble-plop ("bloop-pop!", friendly, never harsh)
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const target = this.createVoiceTarget(ctx, 2000);
        osc.type = 'sine';
        osc.frequency.setValueAtTime(380 * mult, t);
        osc.frequency.exponentialRampToValueAtTime(210 * mult, t + 0.055);
        osc.frequency.exponentialRampToValueAtTime(490 * mult, t + 0.11);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(0.19, t + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
        this.attachAutoDisconnect(osc, gain);
        osc.connect(gain);
        gain.connect(target);
        osc.start(t);
        osc.stop(t + 0.13);

        // Second cute bubble pop!
        this.playTone(ctx, {
          type: 'sine',
          startTime: t + 0.12,
          duration: 0.09,
          startFreq: 260 * mult,
          endFreq: 620 * mult,
          peakGain: 0.19,
          attack: 0.005,
          cutoffHz: 2200,
        });
        break;
      }

      case 'win': {
        if (isWinter) {
          // Original C-major pentatonic winter celesta & ice-chime ascending fanfare (C5-D5-E5-G5-C6)
          const winterFanfare = [
            { freq: 523.25, offset: 0.0, dur: 0.2 },
            { freq: 587.33, offset: 0.075, dur: 0.2 },
            { freq: 659.25, offset: 0.15, dur: 0.2 },
            { freq: 783.99, offset: 0.225, dur: 0.22 },
            { freq: 1046.5, offset: 0.3, dur: 0.52 },
          ];
          for (let i = 0; i < winterFanfare.length; i++) {
            const n = winterFanfare[i];
            if (!n) continue;
            const nt = t + n.offset;
            const f = n.freq * mult;
            this.playTone(ctx, {
              type: 'sine',
              startTime: nt,
              duration: n.dur,
              startFreq: f,
              endFreq: f,
              peakGain: 0.18,
              attack: 0.003,
              cutoffHz: 4600,
            });
            // Celesta 2.76x bell partial
            this.playTone(ctx, {
              type: 'sine',
              startTime: nt,
              duration: Math.min(0.18, n.dur * 0.65),
              startFreq: f * 2.76,
              endFreq: f * 2.76,
              peakGain: 0.06,
              attack: 0.002,
            });
            // Sparkling 3x ice chime harmonic
            this.playTone(ctx, {
              type: 'sine',
              startTime: nt + 0.008,
              duration: Math.min(0.22, n.dur * 0.72),
              startFreq: f * 3.0,
              endFreq: f * 3.0,
              peakGain: 0.04,
              attack: 0.003,
            });
          }
          // Warm C-major celesta triad (C5-E5-G5) + soft snow-confetti shimmer
          for (const note of [
            { freq: 523.25, gain: 0.09 },
            { freq: 659.25, gain: 0.08 },
            { freq: 783.99, gain: 0.075 },
          ]) {
            this.playTone(ctx, {
              type: 'sine',
              startTime: t + 0.3,
              duration: 0.48,
              startFreq: note.freq * mult,
              endFreq: note.freq * mult,
              peakGain: note.gain,
              attack: 0.008,
            });
          }
          this.playNoiseBurst(ctx, t + 0.28, 0.24, 0.075, 4200);
          break;
        }
        // Joyful warm wooden marimba + glockenspiel ascending fanfare (C5-E5-G5-B5-C6)
        const fanfare = [
          { freq: 523.25, offset: 0.0, dur: 0.16 },
          { freq: 659.25, offset: 0.075, dur: 0.16 },
          { freq: 783.99, offset: 0.15, dur: 0.16 },
          { freq: 987.77, offset: 0.225, dur: 0.15 },
          { freq: 1046.5, offset: 0.3, dur: 0.46 },
        ];
        for (let i = 0; i < fanfare.length; i++) {
          const n = fanfare[i];
          if (!n) continue;
          const nt = t + n.offset;
          const f = n.freq * mult;
          // Pure marimba fundamental
          this.playTone(ctx, {
            type: 'sine',
            startTime: nt,
            duration: n.dur,
            startFreq: f,
            endFreq: f,
            peakGain: 0.19,
            attack: 0.004,
            cutoffHz: 3600,
          });
          // Rich wooden marimba body
          this.playTone(ctx, {
            type: 'triangle',
            startTime: nt,
            duration: Math.min(0.065, n.dur * 0.4),
            startFreq: f * 0.5,
            endFreq: f * 0.5,
            peakGain: 0.085,
            attack: 0.002,
            cutoffHz: 1600,
          });
          // Bright glockenspiel harmonic shimmer
          this.playTone(ctx, {
            type: 'triangle',
            startTime: nt,
            duration: Math.min(0.14, n.dur * 0.55),
            startFreq: f * 2,
            endFreq: f * 2,
            peakGain: 0.07,
            attack: 0.003,
            cutoffHz: 4400,
          });
        }
        // Final warm C-major triad (C5-E5-G5)
        const triad = [
          { freq: 523.25, gain: 0.095 },
          { freq: 659.25, gain: 0.085 },
          { freq: 783.99, gain: 0.08 },
        ];
        for (let i = 0; i < triad.length; i++) {
          const note = triad[i];
          if (!note) continue;
          this.playTone(ctx, {
            type: 'sine',
            startTime: t + 0.3,
            duration: 0.44,
            startFreq: note.freq * mult,
            endFreq: note.freq * mult,
            peakGain: note.gain,
            attack: 0.01,
            cutoffHz: 3200,
          });
        }
        // Soft paper-confetti flutter
        this.playNoiseBurst(ctx, t + 0.28, 0.24, 0.085, 2800);
        break;
      }

      case 'stamp': {
        // Chunky LEGO-tile clack
        this.playTone(ctx, {
          type: 'triangle',
          startTime: t,
          duration: 0.03,
          startFreq: 520 * mult,
          endFreq: 250 * mult,
          peakGain: 0.18,
          attack: 0.002,
          cutoffHz: 2200,
        });
        this.playTone(ctx, {
          type: 'sine',
          startTime: t + 0.02,
          duration: 0.026,
          startFreq: 860 * mult,
          endFreq: 440 * mult,
          peakGain: 0.12,
          attack: 0.002,
          cutoffHz: 2600,
        });
        break;
      }

      case 'uiPop': {
        // Soft rubber button/slot pop
        this.playTone(ctx, {
          type: 'sine',
          startTime: t,
          duration: 0.068,
          startFreq: 392.0 * mult,
          endFreq: 587.33 * mult,
          peakGain: 0.15,
          attack: 0.004,
          cutoffHz: 2200,
        });
        break;
      }

      case 'scanOk': {
        // Warm camera shutter click + bright 2-note chime (G5 -> C6)
        this.playTone(ctx, {
          type: 'triangle',
          startTime: t,
          duration: 0.022,
          startFreq: 880 * mult,
          endFreq: 310 * mult,
          peakGain: 0.15,
          attack: 0.001,
          cutoffHz: 2400,
        });
        this.playTone(ctx, {
          type: 'sine',
          startTime: t + 0.06,
          duration: 0.18,
          startFreq: 783.99 * mult,
          endFreq: 783.99 * mult,
          peakGain: 0.18,
          attack: 0.004,
        });
        this.playTone(ctx, {
          type: 'sine',
          startTime: t + 0.14,
          duration: 0.3,
          startFreq: 1046.5 * mult,
          endFreq: 1046.5 * mult,
          peakGain: 0.2,
          attack: 0.005,
        });
        this.playTone(ctx, {
          type: 'triangle',
          startTime: t + 0.14,
          duration: 0.14,
          startFreq: 2093.0 * mult,
          endFreq: 2093.0 * mult,
          peakGain: 0.06,
          attack: 0.003,
        });
        break;
      }

      case 'scanErr': {
        // Gentle soft wooden double-boop (calm, never alarming)
        this.playTone(ctx, {
          type: 'sine',
          startTime: t,
          duration: 0.11,
          startFreq: 329.63 * mult,
          endFreq: 311.13 * mult,
          peakGain: 0.14,
          attack: 0.006,
          cutoffHz: 1100,
        });
        this.playTone(ctx, {
          type: 'sine',
          startTime: t + 0.13,
          duration: 0.14,
          startFreq: 261.63 * mult,
          endFreq: 246.94 * mult,
          peakGain: 0.13,
          attack: 0.006,
          cutoffHz: 1000,
        });
        break;
      }

      case 'switchClick': {
        // Crisp mechanical triangle click (740 -> 280Hz, 28ms) + warm sine latch chime (523.25 -> 659.25Hz, 95ms)
        this.playTone(ctx, {
          type: 'triangle',
          startTime: t,
          duration: 0.028,
          startFreq: 740 * mult,
          endFreq: 280 * mult,
          peakGain: 0.18,
          attack: 0.002,
          cutoffHz: 2600,
        });
        this.playTone(ctx, {
          type: 'sine',
          startTime: t + 0.018,
          duration: 0.095,
          startFreq: 523.25 * mult,
          endFreq: 659.25 * mult,
          peakGain: 0.16,
          attack: 0.004,
          cutoffHz: 3200,
        });
        break;
      }

      case 'critterBoop': {
        // Bouncy sine pop (440 -> 780Hz, 85ms) + soft triangle harmonic (620 -> 490Hz, 65ms)
        this.playTone(ctx, {
          type: 'sine',
          startTime: t,
          duration: 0.085,
          startFreq: 440 * mult,
          endFreq: 780 * mult,
          peakGain: 0.19,
          attack: 0.004,
          cutoffHz: 2800,
        });
        this.playTone(ctx, {
          type: 'triangle',
          startTime: t + 0.012,
          duration: 0.065,
          startFreq: 620 * mult,
          endFreq: 490 * mult,
          peakGain: 0.1,
          attack: 0.003,
          cutoffHz: 2200,
        });
        break;
      }

      case 'cardFlip': {
        // Soft paper-card swish (0.09s @ 2600Hz) + crisp card-edge snap (680 -> 320Hz, 0.03s)
        this.playNoiseBurst(ctx, t, 0.09, 0.13, 2600);
        this.playTone(ctx, {
          type: 'triangle',
          startTime: t + 0.025,
          duration: 0.03,
          startFreq: 680 * mult,
          endFreq: 320 * mult,
          peakGain: 0.15,
          attack: 0.002,
          cutoffHz: 2600,
        });
        break;
      }

      case 'diceRattle': {
        // 4 rapid playful wooden dice tumbles over 0.19s with crisp overtones
        const tumbles = [
          { freq: 520, offset: 0.0 },
          { freq: 640, offset: 0.048 },
          { freq: 480, offset: 0.098 },
          { freq: 740, offset: 0.15 },
        ];
        for (let i = 0; i < tumbles.length; i++) {
          const item = tumbles[i];
          if (!item) continue;
          const nt = t + item.offset;
          const f = item.freq * mult;
          this.playTone(ctx, {
            type: 'triangle',
            startTime: nt,
            duration: 0.038,
            startFreq: f,
            endFreq: f * 0.72,
            peakGain: 0.15,
            attack: 0.002,
            cutoffHz: 2200,
          });
          this.playTone(ctx, {
            type: 'sine',
            startTime: nt,
            duration: 0.024,
            startFreq: f * 1.9,
            endFreq: f * 1.5,
            peakGain: 0.055,
            attack: 0.001,
            cutoffHz: 3400,
          });
        }
        break;
      }
    }
  }
}

export const toySynth = new ToySynth();
