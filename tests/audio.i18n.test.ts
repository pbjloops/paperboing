import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACTOR,
  ACTOR_KINDS,
  ICON_IDS,
  RULE_ACTIONS,
  RULE_SUBJECTS,
  RULE_TRIGGERS,
  THEME,
  TILE,
  TILE_IDS,
  TITLE_IDS,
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
  'switchClick',
  'critterBoop',
  'skate',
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
  'snowflake',
  'menu',
  'tablet',
  'build',
  'redo',
  'unlock',
  'verified',
  'warn',
  'duplexFlip',
  'blankFloor',
  'fullscreen',
  'fullscreenExit',
  'info',
  'install',
  'shareIos',
  'externalLink',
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
  'theme_4',
  'starter_0',
  'starter_1',
  'starter_2',
  'starter_3',
  'starter_4',
  'starter_5',
  'starter_6',
  'starter_7',
  'starter_8',
  'starter_9',
  'starter_10',
  'starter_11',
  'starter_12',
  'starter_13',
  'starter_14',
  'starter_15',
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
  'trigger_8',
  'trigger_9',
  'trigger_10',
  'trigger_11',
  'action_0',
  'action_1',
  'action_2',
  'action_3',
  'action_4',
  'action_5',
  'action_6',
  'action_7',
  'tile_0',
  'tile_1',
  'tile_2',
  'tile_3',
  'tile_4',
  'tile_5',
  'tile_6',
  'tile_7',
  'tile_8',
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
  'actor_10',
  'actor_11',
  'actor_12',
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
  'stampDecor',
  'playLocked',
  'holdToUnlock',
  'inkColor',
  'inkCrayon',
  'printScale100',
  'exportDeck',
  'importDeck',
  'deckImported',
  'deckImportErr',
  'themeTitle',
  'snowOn',
  'snowOff',
  'filterAll',
  'filterClassic',
  'filterWinter',
  'winterSpecial',
  'nextCard',
  'sessionOnlyWarn',
  'deckFullWarn',
  'actorLimitWarn',
  'updateReady',
  'reloadNow',
  'pocketMenu',
  'pocketRulesTitle',
  'tabletStudioHint',
  'switchFrog',
  'cardAdj_0',
  'cardAdj_1',
  'cardAdj_2',
  'cardAdj_3',
  'cardAdj_4',
  'cardAdj_5',
  'cardAdj_6',
  'cardAdj_7',
  'cardAdj_8',
  'cardAdj_9',
  'cardAdj_10',
  'cardAdj_11',
  'cardAdj_12',
  'cardAdj_13',
  'cardAdj_14',
  'cardAdj_15',
  'cardNoun_0',
  'cardNoun_1',
  'cardNoun_2',
  'cardNoun_3',
  'cardNoun_4',
  'cardNoun_5',
  'cardNoun_6',
  'cardNoun_7',
  'cardNoun_8',
  'cardNoun_9',
  'cardNoun_10',
  'cardNoun_11',
  'cardNoun_12',
  'cardNoun_13',
  'cardNoun_14',
  'cardNoun_15',
  'redo',
  'blankStage',
  'stageChanged',
  'buildLock',
  'cardRemixable',
  'cardPlayLock',
  'qrClarityEasy',
  'qrClarityGood',
  'qrClarityDense',
  'missingCrownWarn',
  'missingWinRuleWarn',
  'duplexFlipLongEdge',
  'selectAllToggle',
  'verifiedSeal',
  'beatenSeal',
  'allStarsSeal',
  'printSingleShort',
  'keyHintMove',
  'playLockHint',
  'autoRuleAdded',
  'crayonHandwriteHint',
  'stacksTab',
  'playStack',
  'saveStack',
  'stackSaved',
  'stackFullWarn',
  'stacksEmpty',
  'stackMapsCount',
  'stackComplete',
  'exitStack',
  'playStackAgain',
  'stackPrev',
  'stackNext',
  'stackIconHint',
  'stackRemoved',
  'curatedPacks',
  'myPacks',
  'curatedPackMeadow',
  'curatedPackWinter',
  'curatedPackCoop',
  'curatedPackPuzzle',
  'sharePackQr',
  'editPack',
  'doneEdit',
  'copyPackLink',
  'linkCopied',
  'printPackCover',
  'printPackCards',
  'packQrReady',
  'packCardReady',
  'packCoverOnly',
  'packLinkOnly',
  'packScanned',
  'savePackToBox',
  'scanSingleMode',
  'scanStackMode',
  'scanStackHint',
  'packMaxWarn',
  'nextUnbeaten',
  'addCurrentMap',
  'packTitle',
  'packTrophy',
  'fullscreen',
  'exitFullscreen',
  'installApp',
  'installIosStep1',
  'installIosStep2',
  'installInAppHint',
  'installReadyHint',
  'tapToRefresh',
  'aboutParents',
  'aboutPrivacyBadge',
  'aboutBackupTitle',
  'aboutLinksTitle',
  'aboutStudioLink',
  'aboutImpressum',
  'aboutPrivacy',
  'aboutGithub',
  'aboutLicense',
  'aboutOfflineActive',
  'aboutOfflineFirst',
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

  it('matches the first supported language in navigator.languages priority order', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {},
    });

    vi.stubGlobal('navigator', {
      language: 'fr-CH',
      languages: ['fr-CH', 'de-CH', 'en-US'],
    });
    expect(loadLang()).toBe('de');

    vi.stubGlobal('navigator', {
      language: 'en-US',
      languages: ['en-US', 'de-DE'],
    });
    expect(loadLang()).toBe('en');

    vi.stubGlobal('navigator', {
      language: 'es-ES',
      languages: ['es-ES', 'fr-FR'],
    });
    expect(loadLang()).toBe('en');
  });

  it('formatCardTitle preserves starter_0..15 on diagonal and produces 256 unique compact titles in EN and DE', () => {
    expect(ICON_IDS.length).toBe(16);
    expect(TITLE_IDS.length).toBe(16);

    for (const lang of ['en', 'de'] as const) {
      const seen = new Set<string>();
      for (const iconId of ICON_IDS) {
        for (const titleId of TITLE_IDS) {
          const title = formatCardTitle(lang, iconId as IconId, titleId as TitleId);
          expect(title.trim().length).toBeGreaterThan(0);
          expect(title).not.toContain('\n');
          expect(title.length, `${lang} "${title}" <= 28 chars`).toBeLessThanOrEqual(28);

          if (iconId === titleId && titleId < 16) {
            expect(title).toBe(t(lang, `starter_${titleId}` as StringKey));
          } else {
            const adj = t(lang, `cardAdj_${titleId}` as StringKey);
            const noun = t(lang, `cardNoun_${iconId}` as StringKey);
            if (lang === 'en') {
              expect(title).toBe(`${adj} ${noun}`);
            } else {
              expect(title).toBe(`${adj}-${noun}`);
            }
          }
          seen.add(title);
        }
      }
      expect(seen.size, `${lang} formatCardTitle must produce 256 unique titles`).toBe(256);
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

  it('synthesizes Winter theme celesta chimes, snow-crunch steps, sleigh-bell boing, and glassy skate cleanly', () => {
    const env = createMockAudioContext();
    const synth = new ToySynth(env.ctx);
    synth.setMuted(false);
    synth.setTheme(THEME.WINTER);
    expect(synth.getTheme()).toBe(THEME.WINTER);

    // Every SfxId works in Winter theme with valid oscillators
    for (const sfx of ALL_TOY_SFX) {
      env.resetCounts();
      expect(() => synth.play(sfx)).not.toThrow();
      expect(env.oscillators.length, `winter "${sfx}" oscillators`).toBeGreaterThan(0);
    }

    // Winter step uses snow-crunch noise burst + soft thump
    env.resetCounts();
    synth.play('step');
    expect(env.bufferSourceCreates).toBe(1);
    expect(env.oscillators.length).toBe(1);

    // Winter spark uses glassy celesta harmonics (fundamental + ~2.76x bell partial + 3x shimmer)
    env.resetCounts();
    synth.play('spark');
    expect(env.oscillators.length).toBe(3);
    expect(env.oscillators[1]!.initialFreq!).toBeCloseTo(env.oscillators[0]!.initialFreq! * 2.76, 0);

    // Winter win fanfare uses celesta chimes + shimmer noise
    env.resetCounts();
    synth.play('win');
    expect(env.oscillators.length).toBe(18);
    expect(env.bufferSourceCreates).toBe(1);

    // Glassy skate SFX works in both default and Winter themes
    synth.setTheme(THEME.MEADOW);
    env.resetCounts();
    synth.play('skate');
    expect(env.oscillators.length).toBe(2);
    expect(env.bufferSourceCreates).toBe(1);
  });

  it('recovers owned AudioContext on unmute toggle, closed state, failed resume, and frozen WebKit clock without reload', () => {
    const instances: Array<{
      env: MockAudioEnv;
      closed: boolean;
      setState: (s: string) => void;
      setTime: (t: number) => void;
      setResumeMode: (mode: 'ok' | 'reject' | 'hang') => void;
    }> = [];

    const FakeAudioContext = vi.fn(() => {
      let state = 'suspended';
      let currentTime = 0;
      let closed = false;
      let resumeMode: 'ok' | 'reject' | 'hang' = 'ok';
      const base = createMockAudioContext({ initialState: 'suspended' });
      const ctx: AudioContextLike = {
        ...base.ctx,
        get currentTime() {
          return currentTime;
        },
        get state() {
          return state;
        },
        resume: vi.fn(() => {
          if (resumeMode === 'reject') {
            return Promise.reject(new Error('NotAllowedError'));
          }
          if (resumeMode === 'hang') {
            return new Promise<void>(() => {});
          }
          state = 'running';
          currentTime += 0.1;
          return Promise.resolve();
        }),
        close: vi.fn(() => {
          closed = true;
          state = 'closed';
          return Promise.resolve();
        }),
      };
      const entry = {
        env: { ...base, ctx },
        get closed() {
          return closed;
        },
        setState(s: string) {
          state = s;
        },
        setTime(t: number) {
          currentTime = t;
        },
        setResumeMode(mode: 'ok' | 'reject' | 'hang') {
          resumeMode = mode;
        },
      };
      instances.push(entry);
      return ctx;
    });

    vi.stubGlobal('AudioContext', FakeAudioContext);

    const synth = new ToySynth();
    synth.setMuted(false);

    // 1. playEvents() in rAF before any user gesture must NOT construct AudioContext
    synth.playEvents([{ type: 'sfx', sound: 'step' }]);
    expect(instances.length).toBe(0);
    expect(synth.needsGestureRecovery()).toBe(true);

    // 2. First real user gesture constructs & unlocks AudioContext
    synth.unlock();
    expect(instances.length).toBe(1);
    expect(synth.isAudioLocked()).toBe(false);

    // 3. If AudioContext gets closed by OS/WebKit, next unlock() seamlessly recreates it
    instances[0]!.setState('closed');
    expect(synth.isAudioLocked()).toBe(true);
    expect(synth.needsGestureRecovery()).toBe(true);
    synth.unlock();
    expect(instances.length).toBe(2);
    expect(synth.isAudioLocked()).toBe(false);

    // 4. Toggling mute OFF -> ON inside a user gesture recreates owned AudioContext to heal wedged sessions
    expect(synth.toggleMute()).toBe(true);
    expect(synth.toggleMute()).toBe(false);
    expect(instances.length).toBe(3);
    expect(instances[1]!.closed).toBe(true);
    expect(synth.isAudioLocked()).toBe(false);

    // 5. WebKit zombie frozen-clock detection after page interruption
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(10_000);
    synth.markSessionInterrupted();
    expect(synth.needsGestureRecovery()).toBe(true);
    nowSpy.mockReturnValue(10_800);
    // currentTime did not advance for 800ms after interruption -> detected as locked/frozen
    expect(synth.isAudioLocked()).toBe(true);
    synth.unlock();
    expect(instances.length).toBe(4);
    expect(instances[2]!.closed).toBe(true);
    nowSpy.mockRestore();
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

  it('returns valid SVG for every RuleSubject, RuleTrigger (0..11), and RuleAction (0..7)', () => {
    expect(RULE_TRIGGERS.length).toBe(12);
    expect(RULE_ACTIONS.length).toBe(8);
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

  it('returns valid SVG for every TileId, ActorKind (0..12), and getActorStampSvg(actor, param) variant', () => {
    expect(ACTOR_KINDS.length).toBe(13);
    for (const tile of TILE_IDS) {
      assertValidSvg(getTileStampSvg(tile), `tile_${tile}`);
    }
    // Mover stamp SVGs match canvas tangerine (#FF9F43), and Ice stamp is crisp frost cyan
    expect(getTileStampSvg(TILE.MOVER_H)).toContain('#FF9F43');
    expect(getTileStampSvg(TILE.MOVER_V)).toContain('#FF9F43');
    expect(getTileStampSvg(TILE.ICE)).toContain('#7AD7F7');
    for (const actor of ACTOR_KINDS) {
      assertValidSvg(getActorStampSvg(actor), `actor_${actor}`);
    }

    const variantChecks: ReadonlyArray<{
      actor: (typeof ACTOR)[keyof typeof ACTOR];
      params: readonly number[];
      label: string;
    }> = [
      { actor: ACTOR.SPRING, params: [0, 1, 2], label: 'spring' },
      { actor: ACTOR.CROWN, params: [0, 1], label: 'crown' },
      { actor: ACTOR.SWITCH, params: [0, 1], label: 'switch' },
      { actor: ACTOR.GATE, params: [0, 4, 8, 12], label: 'gate' },
      { actor: ACTOR.CRITTER, params: [0, 1], label: 'critter' },
    ];

    for (const { actor, params, label } of variantChecks) {
      const svgs = new Set<string>();
      for (const p of params) {
        const svg = getActorStampSvg(actor, p);
        assertValidSvg(svg, `${label}_param_${p}`);
        svgs.add(svg);
      }
      expect(svgs.size, `${label} variants must produce distinct SVGs`).toBe(params.length);
    }
  });

  it('returns valid SVG for every UiIconName', () => {
    for (const name of ALL_UI_ICONS) {
      assertValidSvg(getUiIconSvg(name), `ui_${name}`);
    }
  });

  it('returns valid SVG and pastel background for every Card Icon (0..15)', () => {
    expect(ICON_IDS.length).toBe(16);
    for (const id of ICON_IDS) {
      assertValidSvg(getCardIconSvg(id), `card_icon_${id}`);
      const bg = CARD_ICON_BG[id];
      expect(bg, `CARD_ICON_BG[${id}] must be a hex color`).toMatch(/^#[0-9a-f]{6}$/i);
      expect(bg.toLowerCase()).not.toBe('#000000');
    }
  });
});
