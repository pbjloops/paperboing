/**
 * PaperBoing Studio Shell & Main App Controller.
 *
 * Orchestrates:
 * - Fixed 60Hz deterministic simulation loop (stepSim) + HiDPI Canvas2D renderer
 * - Top Bar (brand, 3 starters + Surprise Remix, Play, Stamp, Reset, 2P Co-Op,
 *   Card Box, QR Card, Touch Pad toggle, EN/DE, Mute)
 * - Non-overlapping Edit-only Stamp Bar (tiles, actors, theme, eraser, Undo)
 *   with single-pointer touch painting & Bresenham line interpolation
 * - Oversized 3-Slot Picture Rule Rack
 * - Multi-Touch Play Overlay (1P + 2P Split Co-Op)
 * - Offline Card Box Drawer + Non-blocking Scanned Card Save Toast
 * - Printable/Scannable QR Trading Card & A4 Deck Sheet Modal
 * - Read-only window.__PAPERBOING__ test inspection hook
 */

import { encodeStage } from '../core/codec';
import { createSim, stepSim } from '../core/physics';
import { getStarterStage } from '../core/presets';
import { remixStage } from '../core/remix';
import {
  ACTOR,
  FIXED_DT,
  LIMITS,
  THEME_IDS,
  TILE,
  cloneStage,
  tileIndex,
  type ActorKind,
  type Lang,
  type Rule,
  type SimState,
  type StageData,
  type ThemeId,
  type TileId,
} from '../core/types';
import { toySynth } from '../audio/synth';
import { loadLang, saveLang, t, type StringKey } from '../i18n/strings';
import { clearLocationHashSafely, decodeQrPayload } from '../qr/urlCodec';
import { cardBox } from '../storage/cardBox';
import { CardBoxModal } from './CardBoxModal';
import { InputManager } from './input';
import {
  getActorStampSvg,
  getTileStampSvg,
  getTriggerSvg,
  getUiIconSvg,
} from './pictograms';
import { QrModal } from './QrModal';
import { StageRenderer, type StampTool } from './renderer';
import { RuleRack } from './RuleRack';
import {
  TouchControls,
  createPortraitGuard,
  installTouchGestureGuards,
} from './touchControls';

export type StudioMode = 'play' | 'edit';

const MAX_UNDO_STEPS = 25;
const RULE_HINT_STORAGE_KEY = 'paperboing_rule_hint_seen';

const GAMEPLAY_HINT_KEYS = new Set<string>([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'Space',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
]);

function loadRuleHintSeen(): boolean {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(RULE_HINT_STORAGE_KEY) === '1';
    }
  } catch {
    // Ignore storage read errors in private mode or locked tablets
  }
  return false;
}

function saveRuleHintSeen(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RULE_HINT_STORAGE_KEY, '1');
    }
  } catch {
    // Ignore storage write errors in private mode or locked tablets
  }
}

const STAMP_TILES: readonly TileId[] = [
  TILE.GRASS,
  TILE.CRATE,
  TILE.BRIDGE,
  TILE.SPIKE,
  TILE.DIRT,
  TILE.MOVER_H,
  TILE.MOVER_V,
];

const STAMP_ACTORS: readonly ActorKind[] = [
  ACTOR.SPRING,
  ACTOR.CROWN,
  ACTOR.STAR,
  ACTOR.CHILI,
  ACTOR.PORTAL_A,
  ACTOR.PORTAL_B,
  ACTOR.SHROOM,
  ACTOR.FLOWER,
  ACTOR.FROG1,
  ACTOR.FROG2,
];

const UNIQUE_ACTORS = new Set<ActorKind>([
  ACTOR.FROG1,
  ACTOR.FROG2,
  ACTOR.CROWN,
  ACTOR.PORTAL_A,
  ACTOR.PORTAL_B,
]);

const SOLID_TILES = new Set<TileId>([
  TILE.GRASS,
  TILE.DIRT,
  TILE.CRATE,
  TILE.MOVER_H,
  TILE.MOVER_V,
  TILE.SPIKE,
]);

const THEME_SWATCHES: Record<ThemeId, string> = {
  0: 'linear-gradient(135deg, #62B8FA 50%, #39C05E 50%)',
  1: 'linear-gradient(135deg, #FF865E 50%, #FFD43B 50%)',
  2: 'linear-gradient(135deg, #24356B 50%, #62DB9E 50%)',
  3: 'linear-gradient(135deg, #FF9CC7 50%, #93E5BE 50%)',
};

export class PaperBoingApp {
  private readonly root: HTMLElement;
  private lang: Lang;
  private mode: StudioMode = 'play';
  private activeStarterIdx = 0;
  private stage: StageData;
  private sim: SimState;
  private undoStack: StageData[] = [];
  private stampTool: StampTool = { kind: 'tile', tile: TILE.GRASS };

  private hoverCell: { gx: number; gy: number } | null = null;
  private isPainting = false;
  private activePaintPointerId: number | null = null;
  private lastPaintedCell: { gx: number; gy: number } | null = null;
  private paintEraseMode = false;
  private lastPaintedKey = '';
  private lastStampSfxMs = 0;

  private readonly input: InputManager;
  private readonly renderer: StageRenderer;
  private readonly ruleRack: RuleRack;
  private readonly qrModal: QrModal;
  private readonly cardBoxModal: CardBoxModal;
  private readonly touchControls: TouchControls;
  private readonly portraitGuard: {
    el: HTMLDivElement;
    setLabel: (label: string) => void;
    destroy: () => void;
  };
  private readonly disposeGestureGuards: () => void;

  // Key DOM refs
  private readonly boardEl: HTMLElement;
  private readonly topBarEl: HTMLElement;
  private readonly stampBarEl: HTMLDivElement;
  private readonly canvasEl: HTMLCanvasElement;
  private readonly ruleRackEl: HTMLElement;
  private readonly coopHudEl: HTMLDivElement;
  private readonly p1PillEl: HTMLDivElement;
  private readonly p2PillEl: HTMLDivElement;
  private readonly winOverlayEl: HTMLDivElement;
  private readonly scanSaveToastEl: HTMLDivElement;
  private readonly hashErrorToastEl: HTMLDivElement;
  private readonly ruleHintEl: HTMLDivElement;

  private scanToastStage: StageData | null = null;
  private scanToastTimer: number | null = null;
  private hashErrorVisible = false;
  private hashErrorTimer: number | null = null;
  private ruleHintDismissed: boolean;
  private qrModalTracksActiveStage = true;

  private rafId = 0;
  private lastFrameMs = 0;
  private accumulator = 0;
  private animTimeSec = 0;
  private wasWon = false;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onBeforePrintBound: () => void;
  private readonly onHashChangeBound: () => void;
  private readonly onRuleRackInteractBound: () => void;

  constructor(root: HTMLElement) {
    this.root = root;
    this.lang = loadLang();
    this.ruleHintDismissed = loadRuleHintSeen();
    this.stage = getStarterStage(0);
    this.sim = createSim(this.stage);
    this.input = new InputManager();

    // Build root studio structure
    this.root.innerHTML = '';
    const desk = document.createElement('main');
    desk.className = 'studio-desk';

    const board = document.createElement('section');
    board.className = 'studio-board';
    board.dataset.testid = 'studio-board';
    this.boardEl = board;

    const topBar = document.createElement('header');
    topBar.className = 'top-bar';
    topBar.dataset.testid = 'top-bar';
    this.topBarEl = topBar;

    const stampBar = document.createElement('div');
    stampBar.className = 'stamp-bar is-hidden';
    stampBar.dataset.testid = 'stamp-bar';
    this.stampBarEl = stampBar;

    const stageWrap = document.createElement('div');
    stageWrap.className = 'stage-wrap';

    const canvas = document.createElement('canvas');
    canvas.className = 'stage-canvas';
    canvas.dataset.testid = 'stage-canvas';
    this.canvasEl = canvas;

    // 2P Corner HUD (pointer-events: none; hidden while Touch Overlay active)
    const coopHud = document.createElement('div');
    coopHud.className = 'coop-hud is-hidden';
    const p1Pill = document.createElement('div');
    p1Pill.className = 'coop-pill coop-pill-p1';
    const p2Pill = document.createElement('div');
    p2Pill.className = 'coop-pill coop-pill-p2';
    coopHud.append(p1Pill, p2Pill);
    this.coopHudEl = coopHud;
    this.p1PillEl = p1Pill;
    this.p2PillEl = p2Pill;

    // Non-blocking Scanned-Card Save Toast inside stage-wrap
    const scanSaveToast = document.createElement('div');
    scanSaveToast.className = 'scan-save-toast is-hidden';
    scanSaveToast.dataset.testid = 'scan-save-toast';
    this.scanSaveToastEl = scanSaveToast;

    // Non-blocking Hash Import Error Toast inside stage-wrap
    const hashErrorToast = document.createElement('div');
    hashErrorToast.className = 'hash-error-toast is-hidden';
    hashErrorToast.dataset.testid = 'hash-error-toast';
    hashErrorToast.setAttribute('role', 'status');
    this.hashErrorToastEl = hashErrorToast;

    // Non-blocking Win Celebration Overlay
    const winOverlay = document.createElement('div');
    winOverlay.className = 'win-overlay is-hidden';
    winOverlay.dataset.testid = 'win-overlay';
    this.winOverlayEl = winOverlay;

    // First-visit Rule Rack Bounce Hint (mounted in stage-wrap so RuleRack.render() never wipes it)
    const ruleHint = document.createElement('div');
    ruleHint.className = 'rule-rack-hint is-hidden';
    ruleHint.dataset.testid = 'rule-rack-hint';
    ruleHint.setAttribute('aria-hidden', 'true');
    this.ruleHintEl = ruleHint;

    stageWrap.append(canvas, coopHud, scanSaveToast, hashErrorToast, winOverlay, ruleHint);

    const ruleRackEl = document.createElement('section');
    ruleRackEl.className = 'rule-rack';
    ruleRackEl.dataset.testid = 'rule-rack';
    this.ruleRackEl = ruleRackEl;

    this.portraitGuard = createPortraitGuard(t(this.lang, 'rotateLandscape'));

    board.append(topBar, stampBar, stageWrap, ruleRackEl);
    desk.append(board, this.portraitGuard.el);
    this.root.append(desk);

    // Install iPad/tablet gesture guards (blocks pinch-zoom, preserves modal scrolling)
    this.disposeGestureGuards = installTouchGestureGuards(stageWrap);

    // Initialize subsystems
    this.renderer = new StageRenderer(this.canvasEl);

    this.touchControls = new TouchControls(stageWrap, {
      onChange: (p1Bits, p2Bits) => {
        if (p1Bits !== 0 || p2Bits !== 0) {
          this.dismissRuleHint();
        }
        this.input.setTouchInput(p1Bits, p2Bits);
      },
    });

    this.ruleRack = new RuleRack(this.ruleRackEl, {
      onUpdateRule: (index, next) => this.handleUpdateRule(index, next),
      onAddRule: (rule) => this.handleAddRule(rule),
      onDeleteRule: (index) => this.handleDeleteRule(index),
    });

    this.onRuleRackInteractBound = () => {
      this.dismissRuleHint();
    };
    this.ruleRackEl.addEventListener('pointerdown', this.onRuleRackInteractBound);
    this.ruleRackEl.addEventListener('click', this.onRuleRackInteractBound);

    this.qrModal = new QrModal(this.renderer, {
      onImportStage: (imported, qrText) => this.handleImportStage(imported, qrText),
      onStageMetaChange: (patch) => {
        if (!this.qrModalTracksActiveStage) return;
        this.pushUndoSnapshot();
        if (patch.iconId !== undefined) this.stage.iconId = patch.iconId;
        if (patch.titleId !== undefined) this.stage.titleId = patch.titleId;
        this.updateUndoButtonState();
      },
      onClose: () => {
        this.syncControlsState();
        this.renderCoopHud();
        this.renderRuleHint();
      },
    });

    this.cardBoxModal = new CardBoxModal(cardBox, this.renderer, {
      onLoadStage: (loaded) => this.handleLoadFromCardBox(loaded),
      onPrintDeck: (stages) => {
        toySynth.play('cardFlip');
        this.dismissScanSaveToast();
        this.qrModalTracksActiveStage = false;
        this.qrModal.openDeck(stages, this.lang);
        this.syncControlsState();
      },
      onPrintSingle: (starterStage) => {
        toySynth.play('cardFlip');
        this.dismissScanSaveToast();
        this.qrModalTracksActiveStage = false;
        const copy = cloneStage(starterStage);
        this.qrModal.open(copy, createSim(copy), this.lang, 'print');
        this.syncControlsState();
      },
      onDeckChanged: () => {
        this.renderTopBar();
      },
      onClose: () => {
        this.syncControlsState();
        this.renderCoopHud();
        this.renderRuleHint();
      },
    });

    this.bindCanvasPointerEvents();

    this.onKeyDownBound = (e) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'z' &&
        !this.isAnyModalOpen()
      ) {
        if (this.undoStack.length > 0) {
          e.preventDefault();
          this.handleUndo();
        }
        return;
      }
      if (
        !this.ruleHintDismissed &&
        this.mode === 'play' &&
        !this.isAnyModalOpen() &&
        GAMEPLAY_HINT_KEYS.has(e.code)
      ) {
        this.dismissRuleHint();
      }
    };
    this.onBeforePrintBound = () => {
      this.qrModal.syncPrintSheet();
    };
    this.onHashChangeBound = () => {
      this.tryImportFromLocation(false);
    };
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('beforeprint', this.onBeforePrintBound);
    window.addEventListener('hashchange', this.onHashChangeBound);

    // Expose read-only inspection hook for E2E verification
    (
      window as Window & {
        __PAPERBOING__?: {
          getState: () => SimState;
          getStage: () => StageData;
          getQrText: () => string;
          getCardBoxCount: () => number;
        };
      }
    ).__PAPERBOING__ = {
      getState: () => this.sim,
      getStage: () => this.stage,
      getQrText: () => {
        const res = encodeStage(this.stage);
        return res.ok ? res.qrText : '';
      },
      getCardBoxCount: () => cardBox.count(),
    };

    // Hash Boot Auto-Import (#PB1:... or /PB1:...) before initial render
    this.tryImportFromLocation(true);

    // Initial UI render + start 60Hz loop
    document.documentElement.lang = this.lang;
    this.syncControlsState();
    this.renderAllChrome();
    this.lastFrameMs = performance.now();
    this.rafId = window.requestAnimationFrame((now) => this.tickLoop(now));
  }

  public destroy(): void {
    window.cancelAnimationFrame(this.rafId);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('beforeprint', this.onBeforePrintBound);
    window.removeEventListener('hashchange', this.onHashChangeBound);
    this.ruleRackEl.removeEventListener('pointerdown', this.onRuleRackInteractBound);
    this.ruleRackEl.removeEventListener('click', this.onRuleRackInteractBound);
    this.dismissScanSaveToast();
    this.dismissHashErrorToast();
    this.disposeGestureGuards();
    this.portraitGuard.destroy();
    this.touchControls.destroy();
    this.input.destroy();
    this.ruleRack.destroy();
    this.qrModal.destroy();
    this.cardBoxModal.destroy();
  }

  private isAnyModalOpen(): boolean {
    return this.qrModal.isOpen() || this.cardBoxModal.isOpen();
  }

  private syncControlsState(): void {
    const playActive = this.mode === 'play' && !this.isAnyModalOpen();
    this.input.setEnabled(playActive);
    this.touchControls.setTwoPlayer(this.stage.twoPlayer);
    this.touchControls.setVisible(playActive);
    this.renderRuleHint();
  }

  private renderAllChrome(): void {
    this.renderTopBar();
    this.renderStampBar();
    this.renderCoopHud();
    this.renderWinOverlay();
    this.renderScanSaveToast();
    this.renderHashErrorToast();
    this.renderRuleHint();
    this.ruleRack.setState(this.stage.rules, this.lang);
    this.boardEl.classList.toggle('is-edit-mode', this.mode === 'edit');
    this.stampBarEl.classList.toggle('is-hidden', this.mode !== 'edit');
  }

  private renderTopBar(): void {
    this.topBarEl.innerHTML = '';

    // Left: Brand + Starter Tray (3 Starters + Amber Surprise Remix Dice)
    const leftGroup = document.createElement('div');
    leftGroup.className = 'top-group top-left';

    const brand = document.createElement('div');
    brand.className = 'brand-lockup';
    brand.innerHTML = `<span class="brand-badge">${getUiIconSvg('frogBadge')}</span><span class="brand-name">${t(this.lang, 'appName')}</span>`;

    const starterTray = document.createElement('div');
    starterTray.className = 'starter-tray';
    const starterTriggers = [0, 3, 5] as const; // Spring, Chili, Portal icons
    for (let i = 0; i < 3; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toy-btn toy-btn-cream starter-pill';
      if (this.activeStarterIdx === i) btn.classList.add('is-starter-active');
      btn.dataset.testid = `starter-${i}`;
      const titleKey = `starter_${i}` as StringKey;
      btn.title = t(this.lang, titleKey);
      btn.setAttribute('aria-label', t(this.lang, titleKey));
      const trigId = starterTriggers[i] ?? 0;
      btn.innerHTML = `<span class="starter-icon">${getTriggerSvg(trigId)}</span><span class="starter-num">${i + 1}</span>`;
      btn.addEventListener('click', () => this.selectStarter(i));
      starterTray.append(btn);
    }

    // Surprise Remix Dice Button (Amber)
    const remixBtn = document.createElement('button');
    remixBtn.type = 'button';
    remixBtn.className = 'toy-btn toy-btn-amber remix-btn';
    remixBtn.dataset.testid = 'remix-btn';
    remixBtn.title = t(this.lang, 'remix');
    remixBtn.setAttribute('aria-label', t(this.lang, 'remix'));
    remixBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('dice')}</span>`;
    remixBtn.addEventListener('click', () => this.handleSurpriseRemix());
    starterTray.append(remixBtn);

    leftGroup.append(brand, starterTray);

    // Right: Play, Stamp, Reset, 2P, Card Box, QR, Touch Pad, EN/DE, Mute
    const rightGroup = document.createElement('div');
    rightGroup.className = 'top-group top-right';

    // 1. Play Button (Emerald — always enters/restarts Play cleanly!)
    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = `toy-btn toy-btn-emerald play-btn ${this.mode === 'play' ? 'is-mode-active' : 'is-play-invite'}`;
    playBtn.dataset.testid = 'play-btn';
    playBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('play')}</span><span class="btn-label">${t(this.lang, 'play')}</span>`;
    playBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.enterPlayMode(true);
    });

    // 2. Stamp / Edit Toggle Button (Coral)
    const stampBtn = document.createElement('button');
    stampBtn.type = 'button';
    stampBtn.className = `toy-btn toy-btn-coral icon-toy-btn ${this.mode === 'edit' ? 'is-active' : ''}`;
    stampBtn.dataset.testid = 'stamp-btn';
    stampBtn.title = t(this.lang, 'stamp');
    stampBtn.setAttribute('aria-label', t(this.lang, 'stamp'));
    stampBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('stamp')}</span>`;
    stampBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      if (this.mode === 'edit') {
        this.enterPlayMode(false);
      } else {
        this.enterEditMode();
      }
    });

    // 3. 1-Tap Reset Button (Cream utility — ONLY reset-btn in DOM!)
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'toy-btn toy-btn-cream icon-toy-btn';
    resetBtn.dataset.testid = 'reset-btn';
    resetBtn.title = t(this.lang, 'reset');
    resetBtn.setAttribute('aria-label', t(this.lang, 'reset'));
    resetBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('reset')}</span>`;
    resetBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.handleReset();
    });

    // 4. 2P Couch Co-Op Toggle (Violet)
    const coopBtn = document.createElement('button');
    coopBtn.type = 'button';
    coopBtn.className = `toy-btn toy-btn-violet coop-btn ${this.stage.twoPlayer ? 'is-active' : ''}`;
    coopBtn.dataset.testid = 'coop-btn';
    coopBtn.title = t(this.lang, 'coop');
    coopBtn.setAttribute('aria-label', t(this.lang, 'coop'));
    coopBtn.setAttribute('aria-pressed', String(this.stage.twoPlayer));
    coopBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('coop')}</span><span class="btn-short">${t(this.lang, 'coop')}</span>`;
    coopBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.pushUndoSnapshot();
      this.stage.twoPlayer = !this.stage.twoPlayer;
      this.resetSim();
      this.syncControlsState();
      this.renderTopBar();
      this.renderCoopHud();
    });

    // 5. Offline Card Box Button (Cream + Count Badge when count > 0)
    const boxCount = cardBox.count();
    const cardBoxBtn = document.createElement('button');
    cardBoxBtn.type = 'button';
    cardBoxBtn.className = 'toy-btn toy-btn-cream icon-toy-btn card-box-btn';
    cardBoxBtn.dataset.testid = 'card-box-btn';
    cardBoxBtn.title = t(this.lang, 'cardBox');
    cardBoxBtn.setAttribute('aria-label', t(this.lang, 'cardBox'));
    cardBoxBtn.innerHTML =
      `<span class="btn-icon">${getUiIconSvg('cardBox')}</span>` +
      (boxCount > 0
        ? `<span class="card-box-badge" data-testid="card-box-badge">${boxCount}</span>`
        : '');
    cardBoxBtn.addEventListener('click', () => {
      toySynth.play('cardFlip');
      this.ruleRack.closePicker();
      this.dismissScanSaveToast();
      this.cardBoxModal.open(this.stage, this.lang);
      this.syncControlsState();
    });

    // 6. QR Trading Card Modal Button (Cobalt)
    const qrBtn = document.createElement('button');
    qrBtn.type = 'button';
    qrBtn.className = 'toy-btn toy-btn-cobalt icon-toy-btn';
    qrBtn.dataset.testid = 'qr-btn';
    qrBtn.title = t(this.lang, 'qrCard');
    qrBtn.setAttribute('aria-label', t(this.lang, 'qrCard'));
    qrBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('qr')}</span>`;
    qrBtn.addEventListener('click', () => {
      toySynth.play('cardFlip');
      this.ruleRack.closePicker();
      this.dismissScanSaveToast();
      this.qrModalTracksActiveStage = true;
      // Use a clean preview sim so card front shows crisp frogs & items
      const previewSim = this.mode === 'play' ? this.sim : createSim(this.stage);
      this.qrModal.open(this.stage, previewSim, this.lang, 'print');
      this.syncControlsState();
    });

    // 7. Touch Pad Overlay Toggle (Cream -> Sky-blue tint when enabled)
    const touchOn = this.touchControls.isEnabled();
    const touchBtn = document.createElement('button');
    touchBtn.type = 'button';
    touchBtn.className = `toy-btn toy-btn-cream icon-toy-btn touch-toggle-btn ${touchOn ? 'is-touch-on' : ''}`;
    touchBtn.dataset.testid = 'touch-toggle-btn';
    touchBtn.title = t(this.lang, 'touchControls');
    touchBtn.setAttribute('aria-label', t(this.lang, 'touchControls'));
    touchBtn.setAttribute('aria-pressed', String(touchOn));
    touchBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('gamepad')}</span>`;
    touchBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.touchControls.toggleEnabled();
      this.syncControlsState();
      this.renderTopBar();
      this.renderCoopHud();
    });

    // 8. Language Switcher (EN / DE)
    const langBtn = document.createElement('button');
    langBtn.type = 'button';
    langBtn.className = 'toy-btn toy-btn-cream lang-btn';
    langBtn.dataset.testid = 'lang-btn';
    langBtn.setAttribute('aria-label', this.lang === 'en' ? 'Deutsch' : 'English');
    langBtn.textContent = this.lang.toUpperCase();
    langBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.lang = this.lang === 'en' ? 'de' : 'en';
      saveLang(this.lang);
      document.documentElement.lang = this.lang;
      this.portraitGuard.setLabel(t(this.lang, 'rotateLandscape'));
      this.renderAllChrome();
      this.qrModal.setLang(this.lang);
      this.cardBoxModal.setLang(this.lang);
    });

    // 9. 1-Tap Mute Toggle
    const muted = toySynth.isMuted();
    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = `toy-btn toy-btn-cream icon-toy-btn ${muted ? 'is-muted-ctrl' : ''}`;
    muteBtn.dataset.testid = 'mute-btn';
    muteBtn.title = t(this.lang, muted ? 'unmute' : 'mute');
    muteBtn.setAttribute('aria-label', t(this.lang, muted ? 'unmute' : 'mute'));
    muteBtn.setAttribute('aria-pressed', String(muted));
    muteBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg(muted ? 'soundOff' : 'soundOn')}</span>`;
    muteBtn.addEventListener('click', () => {
      const nextMuted = toySynth.toggleMute();
      if (!nextMuted) toySynth.play('uiPop');
      this.renderTopBar();
    });

    rightGroup.append(
      playBtn,
      stampBtn,
      resetBtn,
      coopBtn,
      cardBoxBtn,
      qrBtn,
      touchBtn,
      langBtn,
      muteBtn,
    );
    this.topBarEl.append(leftGroup, rightGroup);
  }

  private renderStampBar(): void {
    this.stampBarEl.innerHTML = '';

    const palette = document.createElement('div');
    palette.className = 'stamp-palette';

    // Tile stamps
    for (const tileId of STAMP_TILES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'stamp-tool-btn';
      const isSelected = this.stampTool.kind === 'tile' && this.stampTool.tile === tileId;
      if (isSelected) btn.classList.add('is-selected');
      const label = t(this.lang, `tile_${tileId}` as StringKey);
      btn.dataset.testid = `stamp-tile-${tileId}`;
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.innerHTML = getTileStampSvg(tileId);
      btn.addEventListener('click', () => {
        toySynth.play('uiPop');
        this.stampTool = { kind: 'tile', tile: tileId };
        this.renderStampBar();
      });
      palette.append(btn);
    }

    const divider = document.createElement('div');
    divider.className = 'stamp-divider';
    palette.append(divider);

    // Actor stamps
    for (const actorKind of STAMP_ACTORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'stamp-tool-btn';
      const isSelected = this.stampTool.kind === 'actor' && this.stampTool.actor === actorKind;
      if (isSelected) btn.classList.add('is-selected');
      const label = t(this.lang, `actor_${actorKind}` as StringKey);
      btn.dataset.testid = `stamp-actor-${actorKind}`;
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.innerHTML = getActorStampSvg(actorKind);
      btn.addEventListener('click', () => {
        toySynth.play('uiPop');
        this.stampTool = { kind: 'actor', actor: actorKind };
        this.renderStampBar();
      });
      palette.append(btn);
    }

    // Pinned Right Controls: Theme Cycle + Eraser + Undo (NO duplicate reset-btn!)
    const utils = document.createElement('div');
    utils.className = 'stamp-utils';

    const themeBtn = document.createElement('button');
    themeBtn.type = 'button';
    themeBtn.className = 'stamp-tool-btn stamp-theme-btn';
    themeBtn.dataset.testid = 'theme-btn';
    const themeLabel = t(this.lang, `theme_${this.stage.themeId}` as StringKey);
    themeBtn.title = themeLabel;
    themeBtn.setAttribute('aria-label', themeLabel);
    themeBtn.innerHTML = `<span class="theme-swatch" style="background:${THEME_SWATCHES[this.stage.themeId]}"></span>`;
    themeBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.pushUndoSnapshot();
      const nextIdx = (THEME_IDS.indexOf(this.stage.themeId) + 1) % THEME_IDS.length;
      this.stage.themeId = THEME_IDS[nextIdx] ?? 0;
      this.renderStampBar();
    });

    const eraserBtn = document.createElement('button');
    eraserBtn.type = 'button';
    eraserBtn.className = `stamp-tool-btn stamp-eraser-btn ${this.stampTool.kind === 'eraser' ? 'is-selected' : ''}`;
    eraserBtn.dataset.testid = 'stamp-eraser';
    eraserBtn.title = t(this.lang, 'eraser');
    eraserBtn.setAttribute('aria-label', t(this.lang, 'eraser'));
    eraserBtn.innerHTML = getUiIconSvg('eraser');
    eraserBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.stampTool = { kind: 'eraser' };
      this.renderStampBar();
    });

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'toy-btn toy-btn-cream stamp-undo-btn';
    undoBtn.dataset.testid = 'undo-btn';
    undoBtn.disabled = this.undoStack.length === 0;
    undoBtn.title = t(this.lang, 'undo');
    undoBtn.setAttribute('aria-label', t(this.lang, 'undo'));
    undoBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('undo')}</span>`;
    undoBtn.addEventListener('click', () => this.handleUndo());

    utils.append(themeBtn, eraserBtn, undoBtn);
    this.stampBarEl.append(palette, utils);
  }

  private renderCoopHud(): void {
    const touchActive =
      this.mode === 'play' && !this.isAnyModalOpen() && this.touchControls.isEnabled();
    const show = this.stage.twoPlayer && this.mode === 'play' && !touchActive;
    this.coopHudEl.classList.toggle('is-hidden', !show);
    this.p1PillEl.innerHTML = `<span class="coop-dot coop-dot-p1"></span><span>${t(this.lang, 'p1Controls')}</span>`;
    this.p2PillEl.innerHTML = `<span class="coop-dot coop-dot-p2"></span><span>${t(this.lang, 'p2Controls')}</span>`;
    const flags = this.input.getMovementFlags();
    this.p1PillEl.classList.toggle('is-faded', flags.p1Moved);
    this.p2PillEl.classList.toggle('is-faded', flags.p2Moved);
  }

  private renderWinOverlay(): void {
    const won = this.sim.status === 'won' && this.mode === 'play';
    this.winOverlayEl.classList.toggle('is-hidden', !won);
    if (!won) return;

    this.winOverlayEl.innerHTML = '';
    const card = document.createElement('div');
    card.className = 'win-pill';

    const icon = document.createElement('span');
    icon.className = 'win-pill-icon';
    icon.innerHTML = getTriggerSvg(1); // Glowing Crown

    const text = document.createElement('span');
    text.className = 'win-pill-text';
    text.textContent = t(this.lang, 'winBanner');

    const replayBtn = document.createElement('button');
    replayBtn.type = 'button';
    replayBtn.className = 'toy-btn toy-btn-emerald win-replay-btn';
    replayBtn.dataset.testid = 'win-replay-btn';
    replayBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('reset')}</span><span class="btn-label">${t(this.lang, 'playAgain')}</span>`;
    replayBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.resetSim();
    });

    card.append(icon, text, replayBtn);
    this.winOverlayEl.append(card);
  }

  private showScanSaveToast(stage: StageData): void {
    this.dismissScanSaveToast();
    this.scanToastStage = stage;
    this.renderScanSaveToast();
    this.scanToastTimer = window.setTimeout(() => {
      this.scanToastTimer = null;
      this.scanToastStage = null;
      this.renderScanSaveToast();
    }, 8000);
  }

  private dismissScanSaveToast(): void {
    if (this.scanToastTimer !== null) {
      window.clearTimeout(this.scanToastTimer);
      this.scanToastTimer = null;
    }
    this.scanToastStage = null;
    this.renderScanSaveToast();
  }

  private renderScanSaveToast(): void {
    const stage = this.scanToastStage;
    this.scanSaveToastEl.classList.toggle('is-hidden', !stage);
    this.scanSaveToastEl.innerHTML = '';
    if (!stage) return;

    const ic = document.createElement('span');
    ic.className = 'scan-toast-ic';
    ic.innerHTML = getUiIconSvg('checkOk');

    const text = document.createElement('span');
    text.className = 'scan-toast-text';
    text.textContent = t(this.lang, 'scanSuccess');

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'toy-btn toy-btn-emerald scan-save-btn';
    saveBtn.dataset.testid = 'scan-save-btn';
    saveBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('save')}</span><span class="btn-label">${t(this.lang, 'saveToBox')}</span>`;
    saveBtn.addEventListener('click', () => {
      const res = cardBox.saveCard(stage, 'scanned');
      if (res.ok) {
        toySynth.play('scanOk');
      } else {
        toySynth.play('scanErr');
      }
      this.dismissScanSaveToast();
      this.renderTopBar();
    });

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'toy-btn toy-btn-cream scan-save-dismiss';
    dismissBtn.dataset.testid = 'scan-save-dismiss';
    dismissBtn.title = t(this.lang, 'close');
    dismissBtn.setAttribute('aria-label', t(this.lang, 'close'));
    dismissBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('close')}</span>`;
    dismissBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.dismissScanSaveToast();
    });

    this.scanSaveToastEl.append(ic, text, saveBtn, dismissBtn);
  }

  private extractRawHashOrPathPayload(): string | null {
    if (typeof window === 'undefined' || !window.location) return null;
    const hash = window.location.hash ?? '';
    if (/#PB1(?::|%3A)/i.test(hash)) {
      return hash;
    }
    const pathname = window.location.pathname ?? '';
    if (/\/PB1(?::|%3A)/i.test(pathname)) {
      return pathname;
    }
    return null;
  }

  private tryImportFromLocation(isBoot: boolean): void {
    const raw = this.extractRawHashOrPathPayload();
    if (!raw) return;

    const res = decodeQrPayload(raw);
    clearLocationHashSafely();

    if (res.ok) {
      if (!isBoot) {
        this.pushUndoSnapshot();
        toySynth.play('scanOk');
      }
      this.stage = cloneStage(res.stage);
      this.activeStarterIdx = -1;
      this.mode = 'play';
      this.ruleRack.closePicker();
      this.dismissHashErrorToast();
      this.resetSim();
      this.syncControlsState();
      if (!isBoot) {
        this.renderAllChrome();
      }
      if (!cardBox.hasQrText(res.qrText)) {
        this.showScanSaveToast(cloneStage(this.stage));
      } else {
        this.dismissScanSaveToast();
      }
    } else {
      toySynth.play('scanErr');
      this.showHashErrorToast();
    }
  }

  private showHashErrorToast(): void {
    this.dismissHashErrorToast();
    this.hashErrorVisible = true;
    this.renderHashErrorToast();
    this.hashErrorTimer = window.setTimeout(() => {
      this.hashErrorTimer = null;
      this.hashErrorVisible = false;
      this.renderHashErrorToast();
    }, 5000);
  }

  private dismissHashErrorToast(): void {
    if (this.hashErrorTimer !== null) {
      window.clearTimeout(this.hashErrorTimer);
      this.hashErrorTimer = null;
    }
    this.hashErrorVisible = false;
    this.renderHashErrorToast();
  }

  private renderHashErrorToast(): void {
    this.hashErrorToastEl.classList.toggle('is-hidden', !this.hashErrorVisible);
    this.hashErrorToastEl.innerHTML = '';
    if (!this.hashErrorVisible) return;

    const ic = document.createElement('span');
    ic.className = 'hash-error-ic';
    ic.innerHTML = getUiIconSvg('frogCurious');

    const text = document.createElement('span');
    text.className = 'hash-error-text';
    text.textContent = t(this.lang, 'scanRetry');

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toy-btn toy-btn-cream scan-save-dismiss';
    closeBtn.title = t(this.lang, 'close');
    closeBtn.setAttribute('aria-label', t(this.lang, 'close'));
    closeBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('close')}</span>`;
    closeBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.dismissHashErrorToast();
    });

    this.hashErrorToastEl.append(ic, text, closeBtn);
  }

  private dismissRuleHint(): void {
    if (this.ruleHintDismissed) return;
    this.ruleHintDismissed = true;
    saveRuleHintSeen();
    this.renderRuleHint();
  }

  private renderRuleHint(): void {
    const pickerOpen = document.querySelector('[data-testid="rule-picker"]') !== null;
    const show =
      !this.ruleHintDismissed &&
      this.mode === 'play' &&
      !this.isAnyModalOpen() &&
      !pickerOpen;
    this.ruleHintEl.classList.toggle('is-hidden', !show);
    if (!show) return;
    this.ruleHintEl.innerHTML = `
      <span class="rule-rack-hint-arrow">${getUiIconSvg('arrowDown')}</span>
      <span class="rule-rack-hint-text">${t(this.lang, 'ruleHint')}</span>
    `;
  }

  private selectStarter(index: number): void {
    toySynth.play('uiPop');
    this.pushUndoSnapshot();
    this.activeStarterIdx = index;
    this.stage = getStarterStage(index);
    this.mode = 'play';
    this.ruleRack.closePicker();
    this.dismissScanSaveToast();
    this.resetSim();
    this.syncControlsState();
    this.renderAllChrome();
  }

  private handleSurpriseRemix(): void {
    toySynth.play('diceRattle');
    this.pushUndoSnapshot();
    const nextSeed = (this.stage.seed * 251 + 17) & 0xffff;
    this.stage = remixStage(this.stage, nextSeed);
    this.activeStarterIdx = -1;
    this.mode = 'play';
    this.ruleRack.closePicker();
    this.dismissScanSaveToast();
    this.resetSim();
    this.syncControlsState();
    this.renderAllChrome();
  }

  private handleLoadFromCardBox(loaded: StageData): void {
    this.pushUndoSnapshot();
    this.stage = cloneStage(loaded);
    this.activeStarterIdx = -1;
    this.mode = 'play';
    this.ruleRack.closePicker();
    this.dismissScanSaveToast();
    this.resetSim();
    this.syncControlsState();
    this.renderAllChrome();
  }

  private enterPlayMode(restartIfAlreadyPlaying: boolean): void {
    const wasEdit = this.mode === 'edit';
    this.mode = 'play';
    this.hoverCell = null;
    this.isPainting = false;
    this.activePaintPointerId = null;
    this.lastPaintedCell = null;
    this.ruleRack.closePicker();
    if (wasEdit || restartIfAlreadyPlaying || this.sim.status === 'won') {
      this.resetSim();
    }
    this.syncControlsState();
    this.renderAllChrome();
  }

  private enterEditMode(): void {
    this.mode = 'edit';
    this.dismissScanSaveToast();
    this.resetSim();
    this.syncControlsState();
    this.renderAllChrome();
  }

  private handleReset(): void {
    if (this.mode === 'edit') {
      this.pushUndoSnapshot();
      const idx = this.activeStarterIdx >= 0 ? this.activeStarterIdx : 0;
      this.stage = getStarterStage(idx);
      this.resetSim();
      this.syncControlsState();
      this.renderAllChrome();
    } else {
      this.resetSim();
      this.renderCoopHud();
      this.renderWinOverlay();
    }
  }

  private resetSim(): void {
    this.sim = createSim(this.stage);
    this.wasWon = false;
    this.accumulator = 0;
    this.renderer.clearParticles();
    this.input.resetMovementFlags();
    this.renderWinOverlay();
    this.renderCoopHud();
  }

  private pushUndoSnapshot(): void {
    this.undoStack.push(cloneStage(this.stage));
    if (this.undoStack.length > MAX_UNDO_STEPS) {
      this.undoStack.shift();
    }
    this.updateUndoButtonState();
  }

  private updateUndoButtonState(): void {
    const btn = this.stampBarEl.querySelector<HTMLButtonElement>('[data-testid="undo-btn"]');
    if (btn) {
      btn.disabled = this.undoStack.length === 0;
    }
  }

  private handleUndo(): void {
    const prev = this.undoStack.pop();
    if (!prev) return;
    toySynth.play('uiPop');
    this.stage = prev;
    this.resetSim();
    this.syncControlsState();
    this.renderAllChrome();
  }

  private handleUpdateRule(index: number, next: Rule): void {
    if (index < 0 || index >= this.stage.rules.length) return;
    this.pushUndoSnapshot();
    this.stage.rules[index] = next;
    this.ruleRack.setState(this.stage.rules, this.lang, index);
    this.updateUndoButtonState();
  }

  private handleAddRule(rule: Rule): void {
    if (this.stage.rules.length >= LIMITS.MAX_RULES) return;
    this.pushUndoSnapshot();
    this.stage.rules.push(rule);
    this.ruleRack.setState(this.stage.rules, this.lang, this.stage.rules.length - 1);
    this.updateUndoButtonState();
  }

  private handleDeleteRule(index: number): void {
    if (index < 0 || index >= this.stage.rules.length) return;
    this.pushUndoSnapshot();
    this.stage.rules.splice(index, 1);
    const nextIdx = Math.max(0, Math.min(index, this.stage.rules.length - 1));
    this.ruleRack.setState(this.stage.rules, this.lang, nextIdx);
    this.updateUndoButtonState();
  }

  private handleImportStage(imported: StageData, qrText?: string): void {
    this.pushUndoSnapshot();
    this.stage = cloneStage(imported);
    this.activeStarterIdx = -1;
    this.mode = 'play';
    this.ruleRack.closePicker();
    this.resetSim();
    this.syncControlsState();
    this.renderAllChrome();

    // Offer 1-tap Save to Card Box via non-blocking toast (skip if already saved)
    let resolvedQr = qrText ?? '';
    if (!resolvedQr) {
      const enc = encodeStage(this.stage);
      if (enc.ok) resolvedQr = enc.qrText;
    }
    if (resolvedQr && !cardBox.hasQrText(resolvedQr)) {
      this.showScanSaveToast(cloneStage(this.stage));
    } else {
      this.dismissScanSaveToast();
    }
  }

  private bindCanvasPointerEvents(): void {
    this.canvasEl.addEventListener('contextmenu', (e) => {
      if (this.mode === 'edit') {
        e.preventDefault();
      }
    });

    this.canvasEl.addEventListener('pointerdown', (e) => {
      this.dismissRuleHint();
      if (this.mode !== 'edit') return;
      // Ignore secondary fingers / resting palm while a stroke is already active
      if (this.activePaintPointerId !== null) return;
      const cell = this.renderer.clientToGrid(e.clientX, e.clientY);
      if (!cell) return;
      this.activePaintPointerId = e.pointerId;
      try {
        this.canvasEl.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic pointer events may reject capture
      }
      this.isPainting = true;
      this.paintEraseMode = e.button === 2 || this.stampTool.kind === 'eraser';
      this.lastPaintedKey = '';
      this.lastPaintedCell = cell;
      this.hoverCell = cell;
      this.pushUndoSnapshot();
      this.applyStampAt(cell.gx, cell.gy, this.paintEraseMode);
    });

    this.canvasEl.addEventListener('pointermove', (e) => {
      if (this.mode !== 'edit') return;
      if (this.isPainting) {
        if (e.pointerId !== this.activePaintPointerId) return;
        const cell = this.renderer.clientToGrid(e.clientX, e.clientY);
        this.hoverCell = cell;
        if (cell) {
          if (this.lastPaintedCell) {
            this.applyStampLine(
              this.lastPaintedCell.gx,
              this.lastPaintedCell.gy,
              cell.gx,
              cell.gy,
              this.paintEraseMode,
            );
          } else {
            this.applyStampAt(cell.gx, cell.gy, this.paintEraseMode);
          }
          this.lastPaintedCell = cell;
        }
        return;
      }
      const cell = this.renderer.clientToGrid(e.clientX, e.clientY);
      this.hoverCell = cell;
    });

    const endPaint = (e: PointerEvent): void => {
      if (this.activePaintPointerId !== null && e.pointerId !== this.activePaintPointerId) {
        return;
      }
      this.isPainting = false;
      this.activePaintPointerId = null;
      this.lastPaintedKey = '';
      this.lastPaintedCell = null;
      if (e.pointerType === 'touch') {
        this.hoverCell = null;
      }
    };
    this.canvasEl.addEventListener('pointerup', endPaint);
    this.canvasEl.addEventListener('pointercancel', endPaint);
    this.canvasEl.addEventListener('pointerleave', (e) => {
      if (this.activePaintPointerId === null) {
        this.hoverCell = null;
      } else if (e.pointerId === this.activePaintPointerId && e.pointerType === 'mouse') {
        this.hoverCell = null;
        endPaint(e);
      }
    });
  }

  /**
   * Bresenham grid line interpolation so rapid finger swipes paint continuous
   * platforms without skipping cells.
   */
  private applyStampLine(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    forceErase: boolean,
  ): void {
    let cx = x0;
    let cy = y0;
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;

    let guard = 0;
    while (guard++ < 48) {
      this.applyStampAt(cx, cy, forceErase);
      if (cx === x1 && cy === y1) break;
      const e2 = err * 2;
      if (e2 > -dy) {
        err -= dy;
        cx += sx;
      }
      if (e2 < dx) {
        err += dx;
        cy += sy;
      }
    }
  }

  private applyStampAt(gx: number, gy: number, forceErase: boolean): void {
    const key = `${gx},${gy}`;
    if (key === this.lastPaintedKey) return;
    this.lastPaintedKey = key;

    const idx = tileIndex(gx, gy);
    if (forceErase || this.stampTool.kind === 'eraser') {
      this.stage.tiles[idx] = TILE.EMPTY;
      // Remove non-FROG1 actors at this cell (always keep P1 spawn safe!)
      this.stage.actors = this.stage.actors.filter(
        (a) => !(a.gx === gx && a.gy === gy && a.kind !== ACTOR.FROG1),
      );
    } else if (this.stampTool.kind === 'tile') {
      const tileId = this.stampTool.tile;
      this.stage.tiles[idx] = tileId;
      if (SOLID_TILES.has(tileId)) {
        this.stage.actors = this.stage.actors.filter(
          (a) => !(a.gx === gx && a.gy === gy && a.kind !== ACTOR.FROG1),
        );
      }
    } else {
      const actorKind = this.stampTool.actor;
      // Clear solid tile underneath so actor sits cleanly in open space
      const existingTile = (this.stage.tiles[idx] ?? TILE.EMPTY) as TileId;
      if (SOLID_TILES.has(existingTile)) {
        this.stage.tiles[idx] = TILE.EMPTY;
      }

      if (UNIQUE_ACTORS.has(actorKind)) {
        const existing = this.stage.actors.find((a) => a.kind === actorKind);
        if (existing) {
          existing.gx = gx;
          existing.gy = gy;
        } else if (this.stage.actors.length < LIMITS.MAX_ACTORS) {
          this.stage.actors.push({ kind: actorKind, gx, gy, param: 0 });
        }
      } else {
        // Remove any same-cell non-frog actor first
        this.stage.actors = this.stage.actors.filter(
          (a) => !(a.gx === gx && a.gy === gy && a.kind !== ACTOR.FROG1 && a.kind !== ACTOR.FROG2),
        );
        if (this.stage.actors.length >= LIMITS.MAX_ACTORS) {
          // Gently recycle oldest decorative/repeatable actor to honor <= 16 limit
          const recycleIdx = this.stage.actors.findIndex((a) => !UNIQUE_ACTORS.has(a.kind));
          if (recycleIdx >= 0) {
            this.stage.actors.splice(recycleIdx, 1);
          }
        }
        if (this.stage.actors.length < LIMITS.MAX_ACTORS) {
          this.stage.actors.push({ kind: actorKind, gx, gy, param: 0 });
        }
      }
    }

    const now = performance.now();
    if (now - this.lastStampSfxMs > 55) {
      toySynth.play('stamp');
      this.lastStampSfxMs = now;
    }

    // Rebuild preview sim immediately so frogs/movers/actors reflect edit cleanly
    this.sim = createSim(this.stage);
    this.updateUndoButtonState();
  }

  private tickLoop(nowMs: number): void {
    const rawDt = Math.max(0, Math.min(0.05, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    this.animTimeSec += rawDt;

    if (this.mode === 'play' && !this.isAnyModalOpen()) {
      this.accumulator += rawDt;
      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < 4) {
        const frame = this.input.sample(this.stage.twoPlayer);
        this.sim = stepSim(this.sim, this.stage, frame);
        if (this.sim.events.length > 0) {
          toySynth.playEvents(this.sim.events);
          this.renderer.consumeEvents(this.sim.events);
        }
        this.accumulator -= FIXED_DT;
        steps++;
      }

      if (this.sim.status === 'won' && !this.wasWon) {
        this.wasWon = true;
        this.renderWinOverlay();
      } else if (this.sim.status !== 'won' && this.wasWon) {
        this.wasWon = false;
        this.renderWinOverlay();
      }

      if (this.stage.twoPlayer) {
        const flags = this.input.getMovementFlags();
        this.p1PillEl.classList.toggle('is-faded', flags.p1Moved);
        this.p2PillEl.classList.toggle('is-faded', flags.p2Moved);
      }

      this.ruleRack.syncGlow(this.sim.activeRuleGlow);
    }

    this.renderer.stepParticles(rawDt);
    this.renderer.render(this.stage, this.sim, {
      mode: this.mode,
      hoverCell: this.mode === 'edit' ? this.hoverCell : null,
      stampTool: this.stampTool,
      timeSec: this.animTimeSec,
    });

    this.rafId = window.requestAnimationFrame((tNext) => this.tickLoop(tNext));
  }
}
