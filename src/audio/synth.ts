import type { SfxId, SimEvent } from '../core/types';

const MUTE_STORAGE_KEY = 'paperboing_muted';

// Warm C-major pentatonic scale frequencies (Hz)
const PENTATONIC_SPARK = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5] as const;

const SFX_PRIORITY: Record<SfxId, number> = {
  win: 10,
  scanOk: 9,
  scanErr: 9,
  boing: 8,
  teleport: 8,
  speed: 7,
  shakePop: 7,
  spark: 6,
  crumble: 5,
  jump: 4,
  stamp: 3,
  uiPop: 2,
  step: 1,
};

const EVENT_COOLDOWN_MS: Record<SfxId, number> = {
  step: 90,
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
}

interface GainNodeLike extends AudioNodeLike {
  gain: AudioParamLike;
}

interface OscillatorNodeLike extends AudioNodeLike {
  type: OscillatorType;
  frequency: AudioParamLike;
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
  start(when?: number): void;
  stop(when?: number): void;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly state?: string;
  readonly sampleRate?: number;
  readonly destination: AudioNodeLike;
  resume?: () => Promise<void> | void;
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
  private ctx: AudioContextLike | null = null;
  private masterGain: GainNodeLike | null = null;
  private noiseBuffer: AudioBufferLike | null = null;
  private muted: boolean;
  private stepParity = 0;
  private sparkStreak = 0;
  private lastSparkTimeMs = 0;
  private lastEventTimeMs: Partial<Record<SfxId, number>> = {};

  constructor(audioContext?: AudioContextLike) {
    this.muted = readPersistedMute();
    if (audioContext) {
      this.attachContext(audioContext);
    }
  }

  private attachContext(ctx: AudioContextLike): void {
    this.ctx = ctx;
    this.noiseBuffer = null;
    try {
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.72, ctx.currentTime);
      master.connect(ctx.destination);
      this.masterGain = master;
    } catch {
      this.masterGain = null;
    }
  }

  private ensureContext(): AudioContextLike | null {
    if (this.ctx) {
      return this.ctx;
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

  private maybeResume(ctx: AudioContextLike): void {
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try {
        const res = ctx.resume();
        if (res && typeof (res as Promise<void>).catch === 'function') {
          (res as Promise<void>).catch(() => {});
        }
      } catch {
        // Ignore resume errors before user gesture.
      }
    }
  }

  unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.maybeResume(ctx);
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    writePersistedMute(this.muted);
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  play(sound: SfxId, pitch?: number): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.maybeResume(ctx);
    const startTime = ctx.currentTime;
    this.scheduleSound(ctx, sound, startTime, pitch);
  }

  playEvents(events: readonly SimEvent[]): void {
    if (this.muted || events.length === 0) return;

    const sfxEvents: Array<{ sound: SfxId; pitch?: number }> = [];
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (ev && ev.type === 'sfx') {
        sfxEvents.push({ sound: ev.sound, pitch: ev.pitch });
      }
    }
    if (sfxEvents.length === 0) return;

    const ctx = this.ensureContext();
    if (!ctx) return;
    this.maybeResume(ctx);

    // Prioritize high-impact toy feedback so simultaneous sparks/steps never clip.
    sfxEvents.sort((a, b) => SFX_PRIORITY[b.sound] - SFX_PRIORITY[a.sound]);

    const nowMs = Date.now();
    const seenInBatch = new Map<SfxId, number>();
    let playedCount = 0;
    let sparkStaggerIndex = 0;

    for (let i = 0; i < sfxEvents.length; i++) {
      if (playedCount >= MAX_EVENTS_PER_BATCH) break;
      const item = sfxEvents[i];
      if (!item) continue;

      const batchCount = seenInBatch.get(item.sound) ?? 0;
      const maxInBatch = item.sound === 'spark' ? 2 : 1;
      if (batchCount >= maxInBatch) continue;

      const lastMs = this.lastEventTimeMs[item.sound];
      const cooldown = EVENT_COOLDOWN_MS[item.sound];
      if (batchCount === 0 && lastMs !== undefined && nowMs - lastMs < cooldown) {
        continue;
      }

      const staggerSec = item.sound === 'spark' ? sparkStaggerIndex * 0.05 : 0;
      if (item.sound === 'spark') {
        sparkStaggerIndex++;
      }

      this.scheduleSound(ctx, item.sound, ctx.currentTime + staggerSec, item.pitch);
      seenInBatch.set(item.sound, batchCount + 1);
      this.lastEventTimeMs[item.sound] = nowMs;
      playedCount++;
    }
  }

  private createVoiceTarget(
    ctx: AudioContextLike,
    cutoffHz?: number,
    filterType: BiquadFilterType = 'lowpass',
    q?: number,
  ): AudioNodeLike {
    const out = this.getOutputNode(ctx);
    if (!cutoffHz || typeof ctx.createBiquadFilter !== 'function') {
      return out;
    }
    try {
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(cutoffHz, ctx.currentTime);
      if (q !== undefined && filter.Q) {
        filter.Q.setValueAtTime(q, ctx.currentTime);
      }
      filter.connect(out);
      return filter;
    } catch {
      return out;
    }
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
      const target = this.createVoiceTarget(ctx, centerFreq, 'bandpass', 1.4);

      src.buffer = this.noiseBuffer;
      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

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
    sound: SfxId,
    t: number,
    pitch?: number,
  ): void {
    const mult = resolvePitchMultiplier(pitch);

    switch (sound) {
      case 'step': {
        // Soft 35ms hollow woodblock tick with subtle left/right alternation
        this.stepParity = this.stepParity === 0 ? 1 : 0;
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

        osc.connect(gain);
        gain.connect(target);
        osc.start(t);
        osc.stop(t + 0.43);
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
        // Joyful toy glockenspiel/marimba fanfare (C5-E5-G5-C6) + soft confetti flutter
        const fanfare = [
          { freq: 523.25, offset: 0.0, dur: 0.18 },
          { freq: 659.25, offset: 0.09, dur: 0.18 },
          { freq: 783.99, offset: 0.18, dur: 0.2 },
          { freq: 1046.5, offset: 0.28, dur: 0.44 },
        ];
        for (let i = 0; i < fanfare.length; i++) {
          const n = fanfare[i];
          if (!n) continue;
          const nt = t + n.offset;
          const f = n.freq * mult;
          this.playTone(ctx, {
            type: 'sine',
            startTime: nt,
            duration: n.dur,
            startFreq: f,
            endFreq: f,
            peakGain: 0.2,
            attack: 0.005,
            cutoffHz: 3800,
          });
          this.playTone(ctx, {
            type: 'triangle',
            startTime: nt,
            duration: Math.min(0.14, n.dur * 0.55),
            startFreq: f * 2,
            endFreq: f * 2,
            peakGain: 0.075,
            attack: 0.003,
            cutoffHz: 4200,
          });
        }
        // Warm final C-major chord undertone
        this.playTone(ctx, {
          type: 'sine',
          startTime: t + 0.28,
          duration: 0.42,
          startFreq: 523.25 * mult,
          endFreq: 523.25 * mult,
          peakGain: 0.1,
          attack: 0.01,
        });
        this.playTone(ctx, {
          type: 'sine',
          startTime: t + 0.28,
          duration: 0.42,
          startFreq: 659.25 * mult,
          endFreq: 659.25 * mult,
          peakGain: 0.09,
          attack: 0.01,
        });
        // Soft paper-confetti flutter
        this.playNoiseBurst(ctx, t + 0.26, 0.22, 0.085, 2800);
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
    }
  }
}

export const toySynth = new ToySynth();
