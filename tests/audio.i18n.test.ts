import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACTOR_KINDS,
  RULE_ACTIONS,
  RULE_SUBJECTS,
  RULE_TRIGGERS,
  TILE_IDS,
  type IconId,
  type SfxId,
  type SimEvent,
  type TitleId,
} from '../src/core/types';
import {
  ToySynth,
  toySynth,
  type AudioContextLike,
  type ToySfxId,
} from '../src/audio/synth';
import {
  STRINGS,
  formatCardTitle,
  loadLang,
  saveLang,
  t,
  type StringKey,
} from '../src/i18n/strings';
import {
  CARD_ICON_BG,
  getActionSvg,
  getActorStampSvg,
  getCardIconSvg,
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

const ALL_TOY_SFX: readonly ToySfxId[] = [...ALL_SFX, 'cardFlip', 'diceRattle'];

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
  'cardBox',
  'gamepad',
  'dice',
  'copy',
  'save',
  'chevronLeft',
  'chevronRight',
  'chevronUp',
  'sheetFold',
  'sheetGrid',
  'link',
  'download',
  'scissors',
  'fold',
  'pack',
  'arrowDown',
  'rotateTablet',
  'lock',
  'crayon',
  'palette',
  'scale100',
  'touchHand',
  'keyboard',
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
  'cardBox',
  'saveCard',
  'saveToBox',
  'savedOk',
  'remix',
  'touchControls',
  'duplicate',
  'cardRemoved',
  'cardBoxEmpty',
  'selectedCount',
  'selectAll',
  'clearSelection',
  'printA4',
  'modeSingle',
  'modeA4Fold',
  'modeA4Nine',
  'pageFronts',
  'pageBacks',
  'rotateLandscape',
  'qrModeOffline',
  'qrModeLink',
  'cameraLinkReady',
  'inkjetHint',
  'linkTooLong',
  'savePng',
  'cardIcon',
  'cardTitle',
  'starterPack',
  'ruleHint',
  'showRules',
  'showPad',
  'inputTitle',
  'touchAuto',
  'touchOn',
  'touchOff',
  'p2Mirror',
  'srcPad',
  'srcTouch',
  'srcKeys',
  'gamepadConnected',
  'tapForSound',
  'stampMover',
  'stampPortal',
  'playLocked',
  'holdToUnlock',
  'inkColor',
  'inkCrayon',
  'printScale100',
  'exportDeck',
  'importDeck',
  'deckImported',
  'deckImportErr',
  'cardAdj_0',
  'cardAdj_1',
  'cardAdj_2',
  'cardAdj_3',
  'cardAdj_4',
  'cardAdj_5',
  'cardAdj_6',
  'cardAdj_7',
  'cardNoun_0',
  'cardNoun_1',
  'cardNoun_2',
  'cardNoun_3',
  'cardNoun_4',
  'cardNoun_5',
  'cardNoun_6',
  'cardNoun_7',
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

  it('formatCardTitle preserves starter_0..7 on diagonal and produces 64 unique compact titles in EN and DE', () => {
    const ids: readonly (IconId & TitleId)[] = [0, 1, 2, 3, 4, 5, 6, 7];

    for (const lang of ['en', 'de'] as const) {
      const seen = new Set<string>();
      for (const iconId of ids) {
        for (const titleId of ids) {
          const title = formatCardTitle(lang, iconId, titleId);
          expect(title.trim().length).toBeGreaterThan(0);
          expect(title).not.toContain('\n');

          if (iconId === titleId) {
            expect(title).toBe(t(lang, `starter_${titleId}` as StringKey));
          } else {
            const adj = t(lang, `cardAdj_${titleId}` as StringKey);
            const noun = t(lang, `cardNoun_${iconId}` as StringKey);
            if (lang === 'en') {
              expect(title).toBe(`${adj} ${noun}`);
              expect(title.length, `EN "${title}" <= 14 chars`).toBeLessThanOrEqual(14);
            } else {
              expect(title).toBe(`${adj}-${noun}`);
              expect(title.length, `DE "${title}" <= 13 chars`).toBeLessThanOrEqual(13);
            }
          }
          seen.add(title);
        }
      }
      expect(seen.size, `${lang} formatCardTitle must produce 64 unique titles`).toBe(64);
    }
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
    expect(second.toggleMute()).toBe(false);
    expect(second.isMuted()).toBe(false);
    expect(store.get('paperboing_muted')).toBe('0');
  });

  it('synthesizes Wave 3 cardFlip, diceRattle, polished win fanfare, and staggered 2P boing pitches', () => {
    const env = createMockAudioContext();
    const synth = new ToySynth(env.ctx);
    synth.setMuted(false);

    // Every ToySfxId including cardFlip & diceRattle runs cleanly
    for (const sfx of ALL_TOY_SFX) {
      env.resetCounts();
      expect(() => synth.play(sfx)).not.toThrow();
      expect(env.oscillators.length, `${sfx} should spawn oscillators`).toBeGreaterThan(0);
    }

    // cardFlip: paper noise burst + edge snap oscillator
    env.resetCounts();
    synth.play('cardFlip');
    expect(env.bufferSourceCreates).toBe(1);
    expect(env.oscillators.length).toBe(1);
    expect(env.oscillators[0]!.initialFreq).toBeCloseTo(680, 1);

    // diceRattle: 4 rapid wooden tumbles x 2 oscillators each = 8 oscillators
    env.resetCounts();
    synth.play('diceRattle');
    expect(env.oscillators.length).toBe(8);
    expect(env.oscillators[0]!.startedAt).toBe(1.0);
    expect(env.oscillators[6]!.startedAt).toBeGreaterThan(1.1);

    // Polished win fanfare: 5 ascending marimba/glockenspiel notes (15 oscs) + 3-note C-major triad (3 oscs) + confetti flutter noise
    env.resetCounts();
    synth.play('win');
    expect(env.oscillators.length).toBe(18);
    expect(env.bufferSourceCreates).toBe(1);

    // Simultaneous 2P boing events in playEvents: both P1 (1.0) & P2 (1.22) play, staggered by 0.025s
    env.resetCounts();
    synth.playEvents([
      { type: 'sfx', sound: 'boing' },
      { type: 'sfx', sound: 'boing', pitch: 1.22 },
      { type: 'sfx', sound: 'boing', pitch: 1.4 }, // capped at maxInBatch = 2
    ]);
    // Each boing spawns 2 oscillators -> 2 boings = 4 oscillators
    expect(env.oscillators.length).toBe(4);
    expect(env.oscillators[0]!.startedAt).toBeCloseTo(1.0, 4);
    expect(env.oscillators[2]!.startedAt).toBeCloseTo(1.025, 4);
    expect(env.oscillators[2]!.initialFreq!).toBeGreaterThan(env.oscillators[0]!.initialFreq!);
  });

  it('reports isAudioLocked() accurately across mute, unconstructed AudioContext, running, suspended, and interrupted states', () => {
    // 1. Headless Node (no AudioContext ctor) -> false
    const headless = new ToySynth();
    headless.setMuted(false);
    expect(headless.isAudioLocked()).toBe(false);

    // 2. AudioContext ctor exists, not yet unlocked -> true, WITHOUT constructing AudioContext
    const ctorSpy = vi.fn(() => createMockAudioContext({ initialState: 'suspended' }).ctx);
    vi.stubGlobal('AudioContext', ctorSpy);

    const lazy = new ToySynth();
    lazy.setMuted(false);
    expect(lazy.isAudioLocked()).toBe(true);
    expect(ctorSpy).toHaveBeenCalledTimes(0);

    // Muted always reports false
    lazy.setMuted(true);
    expect(lazy.isAudioLocked()).toBe(false);
    expect(ctorSpy).toHaveBeenCalledTimes(0);

    // 3. Attached suspended context -> true until unlock() transitions it to running
    const suspEnv = createMockAudioContext({ initialState: 'suspended' });
    const suspSynth = new ToySynth(suspEnv.ctx);
    suspSynth.setMuted(false);
    expect(suspSynth.isAudioLocked()).toBe(true);
    suspSynth.unlock();
    expect(suspSynth.isAudioLocked()).toBe(false);

    // 4. iOS Safari 'interrupted' state -> true until resumed
    const intEnv = createMockAudioContext({ initialState: 'interrupted' });
    const intSynth = new ToySynth(intEnv.ctx);
    intSynth.setMuted(false);
    expect(intSynth.isAudioLocked()).toBe(true);
    intSynth.setMuted(true);
    expect(intSynth.isAudioLocked()).toBe(false);
    intSynth.setMuted(false);
    intSynth.unlock();
    expect(intSynth.isAudioLocked()).toBe(false);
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

  it('returns valid SVG and pastel background for every Card Icon (0..7)', () => {
    const iconIds: readonly IconId[] = [0, 1, 2, 3, 4, 5, 6, 7];
    for (const id of iconIds) {
      assertValidSvg(getCardIconSvg(id), `card_icon_${id}`);
      const bg = CARD_ICON_BG[id];
      expect(bg, `CARD_ICON_BG[${id}] must be a hex color`).toMatch(/^#[0-9a-f]{6}$/i);
      expect(bg.toLowerCase()).not.toBe('#000000');
    }
  });
});
