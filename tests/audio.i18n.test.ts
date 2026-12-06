import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACTOR_KINDS,
  RULE_ACTIONS,
  RULE_SUBJECTS,
  RULE_TRIGGERS,
  TILE_IDS,
  type SfxId,
  type SimEvent,
} from '../src/core/types';
import { ToySynth, toySynth, type AudioContextLike } from '../src/audio/synth';
import { STRINGS, loadLang, saveLang, t, type StringKey } from '../src/i18n/strings';
import {
  getActionSvg,
  getActorStampSvg,
  getSubjectSvg,
  getTileStampSvg,
  getTriggerSvg,
  getUiIconSvg,
  type UiIconName,
} from '../src/ui/pictograms';

const ALL_SFX: readonly SfxId[] = [
  'step',
  'jump',
  'boing',
  'speed',
  'teleport',
  'crumble',
  'spark',
  'shakePop',
  'win',
  'stamp',
  'uiPop',
  'scanOk',
  'scanErr',
];

const ALL_UI_ICONS: readonly UiIconName[] = [
  'frogBadge',
  'play',
  'stop',
  'stamp',
  'coop',
  'qr',
  'print',
  'camera',
  'upload',
  'undo',
  'reset',
  'trash',
  'soundOn',
  'soundOff',
  'airplane',
  'cardScan',
  'eyeOn',
  'eyeOff',
  'plus',
  'eraser',
  'checkOk',
  'frogCurious',
  'close',
];

const REQUIRED_STRING_KEYS: readonly StringKey[] = [
  'appName',
  'play',
  'edit',
  'stamp',
  'coop',
  'qrCard',
  'undo',
  'reset',
  'mute',
  'unmute',
  'printTab',
  'scanTab',
  'printCard',
  'cameraScan',
  'uploadPhoto',
  'stopCamera',
  'bytesLabel',
  'scanSuccess',
  'scanRetry',
  'scanCameraErr',
  'winBanner',
  'playAgain',
  'p1Controls',
  'p2Controls',
  'addRule',
  'ruleOn',
  'ruleOff',
  'deleteRule',
  'eraser',
  'close',
  'offlineReady',
  'cardFront',
  'cardBack',
  'theme_0',
  'theme_1',
  'theme_2',
  'theme_3',
  'starter_0',
  'starter_1',
  'starter_2',
  'starter_3',
  'starter_4',
  'starter_5',
  'starter_6',
  'starter_7',
  'subject_0',
  'subject_1',
  'trigger_0',
  'trigger_1',
  'trigger_2',
  'trigger_3',
  'trigger_4',
  'trigger_5',
  'trigger_6',
  'trigger_7',
  'action_0',
  'action_1',
  'action_2',
  'action_3',
  'action_4',
  'action_5',
  'action_6',
  'tile_0',
  'tile_1',
  'tile_2',
  'tile_3',
  'tile_4',
  'tile_5',
  'tile_6',
  'tile_7',
  'actor_0',
  'actor_1',
  'actor_2',
  'actor_3',
  'actor_4',
  'actor_5',
  'actor_6',
  'actor_7',
  'actor_8',
  'actor_9',
];

interface MockOscRecord {
  type: OscillatorType;
  startedAt: number | null;
  stoppedAt: number | null;
  initialFreq: number | null;
  connected: boolean;
}

interface MockAudioEnv {
  ctx: AudioContextLike;
  oscillators: MockOscRecord[];
  gainCreates: number;
  filterCreates: number;
  bufferSourceCreates: number;
  resumeCalls: number;
  resetCounts(): void;
}

function createMockAudioContext(opts?: {
  minimal?: boolean;
  initialState?: string;
}): MockAudioEnv {
  const oscillators: MockOscRecord[] = [];
  let gainCreates = 0;
  let filterCreates = 0;
  let bufferSourceCreates = 0;
  let resumeCalls = 0;
  let state = opts?.initialState ?? 'running';

  const makeParam = (onSet?: (value: number) => void) => {
    const param = {
      value: 0,
      setValueAtTime: vi.fn((val: number) => {
        param.value = val;
        if (onSet) onSet(val);
      }),
      linearRampToValueAtTime: vi.fn((val: number) => {
        param.value = val;
      }),
      exponentialRampToValueAtTime: vi.fn((val: number) => {
        expect(val).toBeGreaterThan(0);
        param.value = val;
      }),
    };
    return param;
  };

  const ctx: AudioContextLike = {
    currentTime: 1.0,
    get state() {
      return state;
    },
    sampleRate: 44100,
    destination: { connect: vi.fn() },
    resume: vi.fn(() => {
      resumeCalls++;
      state = 'running';
      return Promise.resolve();
    }),
    createOscillator: vi.fn(() => {
      const rec: MockOscRecord = {
        type: 'sine',
        startedAt: null,
        stoppedAt: null,
        initialFreq: null,
        connected: false,
      };
      oscillators.push(rec);
      const freqParam = makeParam((v) => {
        if (rec.initialFreq === null) rec.initialFreq = v;
      });
      return {
        get type() {
          return rec.type;
        },
        set type(next: OscillatorType) {
          rec.type = next;
        },
        frequency: freqParam,
        connect: vi.fn(() => {
          rec.connected = true;
        }),
        start: vi.fn((when?: number) => {
          rec.startedAt = when ?? 0;
        }),
        stop: vi.fn((when?: number) => {
          rec.stoppedAt = when ?? 0;
        }),
      };
    }),
    createGain: vi.fn(() => {
      gainCreates++;
      return {
        gain: makeParam(),
        connect: vi.fn(),
      };
    }),
  };

  if (!opts?.minimal) {
    ctx.createBiquadFilter = vi.fn(() => {
      filterCreates++;
      return {
        type: 'lowpass' as BiquadFilterType,
        frequency: makeParam(),
        Q: makeParam(),
        connect: vi.fn(),
      };
    });
    ctx.createBuffer = vi.fn((_channels: number, length: number) => {
      const data = new Float32Array(length);
      return {
        getChannelData: () => data,
      };
    });
    ctx.createBufferSource = vi.fn(() => {
      bufferSourceCreates++;
      return {
        buffer: null,
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
    });
  }

  return {
    ctx,
    oscillators,
    get gainCreates() {
      return gainCreates;
    },
    get filterCreates() {
      return filterCreates;
    },
    get bufferSourceCreates() {
      return bufferSourceCreates;
    },
    get resumeCalls() {
      return resumeCalls;
    },
    resetCounts() {
      oscillators.length = 0;
      gainCreates = 0;
      filterCreates = 0;
      bufferSourceCreates = 0;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('i18n EN/DE dictionary', () => {
  it('has 100% EN/DE key parity covering every required key', () => {
    const enKeys = Object.keys(STRINGS.en).sort();
    const deKeys = Object.keys(STRINGS.de).sort();
    expect(enKeys).toEqual(deKeys);

    const expectedSorted = [...REQUIRED_STRING_KEYS].sort();
    expect(enKeys).toEqual(expectedSorted);
  });

  it('keeps every EN and DE label non-empty and compact (<= 28 chars, zero text walls)', () => {
    for (const lang of ['en', 'de'] as const) {
      for (const key of REQUIRED_STRING_KEYS) {
        const val = t(lang, key);
        expect(val.trim().length, `${lang}.${key} must be non-empty`).toBeGreaterThan(0);
        expect(val.length, `${lang}.${key} ("${val}") exceeds 28 chars`).toBeLessThanOrEqual(28);
        expect(val, `${lang}.${key} should be single-line`).not.toContain('\n');
      }
    }
  });

  it('loads and saves language safely with localStorage and navigator fallbacks', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    });
    vi.stubGlobal('navigator', { language: 'de-DE' });

    expect(loadLang()).toBe('de');

    saveLang('en');
    expect(loadLang()).toBe('en');

    saveLang('de');
    expect(loadLang()).toBe('de');
  });

  it('survives throwing localStorage gracefully', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceeded');
      },
    });
    vi.stubGlobal('navigator', { language: 'en-US' });

    expect(() => saveLang('de')).not.toThrow();
    expect(loadLang()).toBe('en');
  });
});

describe('ToySynth procedural WebAudio synthesizer', () => {
  it('safely plays every SfxId in headless Node without AudioContext', () => {
    expect(toySynth).toBeInstanceOf(ToySynth);
    const synth = new ToySynth();
    synth.setMuted(false);

    expect(() => synth.unlock()).not.toThrow();
    for (const sfx of ALL_SFX) {
      expect(() => synth.play(sfx)).not.toThrow();
    }
    expect(() => synth.play('spark', 1.3)).not.toThrow();
    expect(() =>
      synth.playEvents([
        { type: 'sfx', sound: 'boing' },
        { type: 'fx', kind: 'burst', x: 1, y: 1 },
        { type: 'sfx', sound: 'win' },
      ]),
    ).not.toThrow();
  });

  it('triggers oscillators and gains for every SfxId when unmuted, and skips all when muted', () => {
    const env = createMockAudioContext({ initialState: 'suspended' });
    const synth = new ToySynth(env.ctx);
    synth.setMuted(false);
    synth.unlock();
    expect(env.resumeCalls).toBe(1);

    for (const sfx of ALL_SFX) {
      env.resetCounts();
      synth.play(sfx);
      expect(env.oscillators.length, `sfx "${sfx}" should spawn oscillator(s)`).toBeGreaterThan(0);
      expect(env.gainCreates, `sfx "${sfx}" should spawn gain node(s)`).toBeGreaterThan(0);
      for (const osc of env.oscillators) {
        expect(osc.connected).toBe(true);
        expect(osc.startedAt).not.toBeNull();
        expect(osc.stoppedAt).not.toBeNull();
        expect(osc.stoppedAt!).toBeGreaterThan(osc.startedAt!);
        expect(osc.initialFreq!).toBeGreaterThan(0);
      }
    }

    // Verify pitch parameter raises spark frequency
    env.resetCounts();
    synth.play('spark', 1.0);
    const lowFreq = env.oscillators[0]?.initialFreq ?? 0;
    env.resetCounts();
    synth.play('spark', 1.5);
    const highFreq = env.oscillators[0]?.initialFreq ?? 0;
    expect(highFreq).toBeGreaterThan(lowFreq);

    // Muted mode must skip all oscillators and gains
    expect(synth.toggleMute()).toBe(true);
    expect(synth.isMuted()).toBe(true);
    env.resetCounts();
    for (const sfx of ALL_SFX) {
      synth.play(sfx);
    }
    synth.playEvents([{ type: 'sfx', sound: 'boing' }, { type: 'sfx', sound: 'win' }]);
    expect(env.oscillators.length).toBe(0);
    expect(env.gainCreates).toBe(0);
  });

  it('works cleanly with a minimal AudioContext mock lacking filters/buffers', () => {
    const env = createMockAudioContext({ minimal: true });
    const synth = new ToySynth(env.ctx);
    synth.setMuted(false);

    for (const sfx of ALL_SFX) {
      env.resetCounts();
      expect(() => synth.play(sfx)).not.toThrow();
      expect(env.oscillators.length).toBeGreaterThan(0);
      expect(env.gainCreates).toBeGreaterThan(0);
    }
  });

  it('rate-limits rapid spark bursts in playEvents and ignores non-sfx events', () => {
    const env = createMockAudioContext();
    const synth = new ToySynth(env.ctx);
    synth.setMuted(false);
    env.resetCounts();

    const burst: SimEvent[] = [
      { type: 'fx', kind: 'spark', x: 2, y: 2 },
      { type: 'ruleFired', ruleIndex: 0, playerId: 0, action: 5 },
    ];
    for (let i = 0; i < 16; i++) {
      burst.push({ type: 'sfx', sound: 'spark' });
    }

    synth.playEvents(burst);
    // At most 2 sparks (each uses 2 oscillators = 4 oscillators max), never 32!
    expect(env.oscillators.length).toBeGreaterThan(0);
    expect(env.oscillators.length).toBeLessThanOrEqual(4);
  });

  it('persists mute preference to localStorage key paperboing_muted safely', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    });

    const first = new ToySynth();
    expect(first.isMuted()).toBe(false);
    first.setMuted(true);
    expect(store.get('paperboing_muted')).toBe('1');

    const second = new ToySynth();
    expect(second.isMuted()).toBe(true);
    second.toggleMute();
    expect(second.isMuted()).toBe(false);
    expect(store.get('paperboing_muted')).toBe('0');
  });
});

describe('Handmade tactile SVG pictograms', () => {
  function assertValidSvg(markup: string, label: string): void {
    const trimmed = markup.trim();
    expect(trimmed.startsWith('<svg '), `${label} must start with <svg`).toBe(true);
    expect(trimmed.endsWith('</svg>'), `${label} must end with </svg>`).toBe(true);
    expect(trimmed, `${label} must specify viewBox`).toContain('viewBox="0 0 48 48"');
    expect(trimmed, `${label} must declare SVG xmlns`).toContain(
      'xmlns="http://www.w3.org/2000/svg"',
    );
    expect(
      /<(path|circle|rect|ellipse|polygon)\b/.test(trimmed),
      `${label} must render vector geometry`,
    ).toBe(true);
    expect(trimmed, `${label} must not use plain #000 outlines`).not.toMatch(/#000(?:000)?\b/i);
    expect(trimmed.toLowerCase(), `${label} must not contain scripts`).not.toContain('<script');
  }

  it('returns valid SVG for every RuleSubject, RuleTrigger, and RuleAction', () => {
    for (const s of RULE_SUBJECTS) {
      assertValidSvg(getSubjectSvg(s), `subject_${s}`);
    }
    for (const tr of RULE_TRIGGERS) {
      assertValidSvg(getTriggerSvg(tr), `trigger_${tr}`);
    }
    for (const ac of RULE_ACTIONS) {
      assertValidSvg(getActionSvg(ac), `action_${ac}`);
    }
  });

  it('returns valid SVG for every TileId and ActorKind stamp', () => {
    for (const tile of TILE_IDS) {
      assertValidSvg(getTileStampSvg(tile), `tile_${tile}`);
    }
    for (const actor of ACTOR_KINDS) {
      assertValidSvg(getActorStampSvg(actor), `actor_${actor}`);
    }
  });

  it('returns valid SVG for every UiIconName', () => {
    for (const name of ALL_UI_ICONS) {
      assertValidSvg(getUiIconSvg(name), `ui_${name}`);
    }
  });
});
