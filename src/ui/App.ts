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
import {
  STARTER_PACK,
  STARTER_STAGES,
  WINTER_STARTER_START_INDEX,
  getStarterPackStage,
  getStarterStage,
} from '../core/presets';
import { remixStage } from '../core/remix';
import {
  ACTOR,
  FIXED_DT,
  GRID_H,
  GRID_W,
  LIMITS,
  RULE_ACTION,
  RULE_SUBJECT,
  RULE_TRIGGER,
  SCHEMA_VERSION,
  THEME,
  THEME_IDS,
  TILE,
  TILE_COUNT,
  cloneStage,
  getGateFootprint,
  getGateSpan,
  tileIndex,
  type ActorKind,
  type ActorSpawn,
  type IconId,
  type Lang,
  type PackData,
  type Rule,
  type RuleAction,
  type RuleTrigger,
  type SimState,
  type StageData,
  type TileId,
  type TitleId,
} from '../core/types';
import { toySynth } from '../audio/synth';
import { formatCardTitle, loadLang, saveLang, t, type StringKey } from '../i18n/strings';
import { clearLocationHashSafely, decodeAnyQrPayload } from '../qr/urlCodec';
import { cardBox } from '../storage/cardBox';
import { collectionStore } from '../storage/collections';
import { studioState } from '../storage/studioState';
import { CardBoxModal } from './CardBoxModal';
import { AboutModal } from './AboutModal';
import { InputManager, type CouchAction, type PlayerInputSource } from './input';
import {
  CARD_ICON_BG,
  getActionSvg,
  getActorStampSvg,
  getCardIconSvg,
  getSubjectSvg,
  getTileStampSvg,
  getTriggerSvg,
  getUiIconSvg,
} from './pictograms';
import { QrModal } from './QrModal';
import { StageRenderer, type RenderPrevSnapshot, type StampTool } from './renderer';
import { RuleRack } from './RuleRack';
import { getThemeProfile } from './themes';
import {
  TouchControls,
  createPortraitGuard,
  installTouchGestureGuards,
  isPhonePocketViewport,
  type TouchPref,
} from './touchControls';
import {
  installPromptController,
  isFullscreenActive,
  isFullscreenSupported,
  toggleFullscreen,
  type InstallHelperKind,
} from './pwa';

export type StudioMode = 'play' | 'edit';

interface ActiveCollectionRun {
  id: string | null;
  iconId: IconId;
  titleId: TitleId;
  stages: StageData[];
  cardKeys: string[];
  index: number;
  beaten: boolean[];
  starsEarned: number[];
  starsPossible: number[];
}

const MAX_UNDO_STEPS = 25;
const MAX_GHOST_TRAIL_POINTS = 64;
const PLAY_UNDO_TOAST_MS = 6000;
const RULE_HINT_STORAGE_KEY = 'paperboing_rule_hint_seen';
const SNOW_ENABLED_STORAGE_KEY = 'paperboing_snow_enabled';
const PLAY_LOCK_HOLD_MS = 2000;
const PLAY_LOCK_REVEAL_MS = 150;
const DOCK_MAX_RULE_ICONS = 4;

const CANONICAL_AUTO_RULE_ACTION: Partial<Record<RuleTrigger, RuleAction>> = {
  [RULE_TRIGGER.SPRING]: RULE_ACTION.BOING,
  [RULE_TRIGGER.PORTAL]: RULE_ACTION.TELEPORT,
  [RULE_TRIGGER.CHILI]: RULE_ACTION.SPEED_BURST,
  [RULE_TRIGGER.CRATE]: RULE_ACTION.CRUMBLE_DROP,
  [RULE_TRIGGER.SPIKE]: RULE_ACTION.SHAKE_POP,
  [RULE_TRIGGER.STAR]: RULE_ACTION.SPARK_POP,
  [RULE_TRIGGER.CROWN]: RULE_ACTION.CONFETTI_WIN,
  [RULE_TRIGGER.SWITCH]: RULE_ACTION.FLIP_SWITCH,
  [RULE_TRIGGER.CRITTER]: RULE_ACTION.BOING,
};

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

function loadSnowEnabled(): boolean {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(SNOW_ENABLED_STORAGE_KEY);
      if (raw === '0' || raw === 'false') return false;
    }
  } catch {
    // Ignore storage read errors in private mode or locked tablets
  }
  return true;
}

function saveSnowEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SNOW_ENABLED_STORAGE_KEY, enabled ? '1' : '0');
    }
  } catch {
    // Ignore storage write errors in private mode or locked tablets
  }
}

const STAMP_TILES: readonly TileId[] = [
  TILE.GRASS,
  TILE.ICE,
  TILE.CRATE,
  TILE.BRIDGE,
  TILE.SPIKE,
  TILE.MOVER_H,
];

const STAMP_ACTORS: readonly ActorKind[] = [
  ACTOR.SPRING,
  ACTOR.CROWN,
  ACTOR.STAR,
  ACTOR.CHILI,
  ACTOR.PORTAL_A,
  ACTOR.SWITCH,
  ACTOR.GATE,
  ACTOR.CRITTER,
  ACTOR.SHROOM,
  ACTOR.FROG1,
  ACTOR.FROG2,
];

function nextSpringParam(param: number): 0 | 1 | 2 {
  return param === 0 ? 1 : param === 1 ? 2 : 0;
}

function springBadgeText(param: number): string {
  return param === 1 ? '↗' : param === 2 ? '↖' : '↑';
}

function switchBadgeText(param: number): string {
  return (param & 1) !== 0 ? '↓' : '⇄';
}

function gateBadgeText(param: number): string {
  const span = getGateSpan(param);
  if (span === 1) return '1×2';
  if (span === 2) return '2×1';
  if (span === 3) return '3×1';
  return '1×1';
}

function critterBadgeText(param: number): string {
  return (param & 1) !== 0 ? '»' : '›';
}

function isGrassOrDirt(tile: TileId): boolean {
  return tile === TILE.GRASS || tile === TILE.DIRT;
}

function triggerForActor(kind: ActorKind): RuleTrigger | null {
  switch (kind) {
    case ACTOR.SPRING:
      return RULE_TRIGGER.SPRING;
    case ACTOR.CROWN:
      return RULE_TRIGGER.CROWN;
    case ACTOR.STAR:
      return RULE_TRIGGER.STAR;
    case ACTOR.CHILI:
      return RULE_TRIGGER.CHILI;
    case ACTOR.PORTAL_A:
    case ACTOR.PORTAL_B:
      return RULE_TRIGGER.PORTAL;
    case ACTOR.FROG2:
      return RULE_TRIGGER.BUDDY;
    case ACTOR.SWITCH:
    case ACTOR.GATE:
      return RULE_TRIGGER.SWITCH;
    case ACTOR.CRITTER:
      return RULE_TRIGGER.CRITTER;
    default:
      return null;
  }
}

function triggerForTile(tile: TileId): RuleTrigger | null {
  if (tile === TILE.CRATE) return RULE_TRIGGER.CRATE;
  if (tile === TILE.SPIKE) return RULE_TRIGGER.SPIKE;
  if (tile === TILE.ICE) return RULE_TRIGGER.ICE;
  return null;
}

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
  TILE.ICE,
]);

export class PaperBoingApp {
  private readonly root: HTMLElement;
  private lang: Lang;
  private mode: StudioMode = 'play';
  private activeStarterIdx = 0;
  private activePackIdx = 0;
  private activeCollection: ActiveCollectionRun | null = null;
  private snowEnabled: boolean;
  private stage: StageData;
  private sim: SimState;
  private undoStack: StageData[] = [];
  private redoStack: StageData[] = [];
  private stageOrigin: 'starter' | 'custom' | 'imported' = 'starter';
  private ghostTrail: Array<{ x: number; y: number }> = [];
  private stampBurst: { col: number; row: number; age: number } | null = null;
  private prevSnapshot: RenderPrevSnapshot = { players: [], movers: [], critters: [] };
  private hasPrevSnapshot = false;
  private editDirty = true;
  private lastEditDrawMs = 0;
  private stampTool: StampTool = { kind: 'tile', tile: TILE.GRASS };
  private moverAxis: 'h' | 'v' = 'h';
  private springParam: 0 | 1 | 2 = 0;
  private switchParam: 0 | 1 = 0;
  private gateParam: 0 | 4 | 8 | 12 = 0;
  private critterParam: 0 | 1 = 0;
  private decorKind: typeof ACTOR.SHROOM | typeof ACTOR.FLOWER = ACTOR.SHROOM;
  private crownParam: 0 | 1 = 0;
  private lastPlacedPortal: 'a' | 'b' = 'b';
  private activeStrokePortal: ActorKind | null = null;

  private playLocked = false;
  private lockHoldTimer: number | null = null;
  private lockRevealTimer: number | null = null;
  private lockHoldCompleted = false;
  private lockHoldPointerId: number | null = null;

  private dockRulesExpanded = false;
  private phonePocket = false;
  private phoneOrientation: 'portrait' | 'landscape' = 'portrait';
  private pocketMenuOpen = false;
  private pocketMenuEl: HTMLDivElement | null = null;
  private pocketRulesOpen = false;
  private pocketRulesEl: HTMLDivElement | null = null;
  private inputPopoverOpen = false;
  private inputPopoverEl: HTMLDivElement | null = null;
  private themePopoverOpen = false;
  private themePopoverEl: HTMLDivElement | null = null;
  private installPopoverOpen = false;
  private installPopoverEl: HTMLDivElement | null = null;
  private unsubInstallPrompt: (() => void) | null = null;
  private lastGamepadSyncKey = '';
  private lastGamepadAnyActive = false;
  private audioHintTimer: number | null = null;
  private audioHintActive = false;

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
  private readonly aboutModal: AboutModal;
  private readonly touchControls: TouchControls;
  private readonly portraitGuard: {
    el: HTMLDivElement;
    setLabel: (label: string) => void;
    destroy: () => void;
  };
  private readonly disposeGestureGuards: () => void;

  // Key DOM refs
  private readonly deskEl: HTMLElement;
  private readonly boardEl: HTMLElement;
  private readonly topBarEl: HTMLElement;
  private readonly stampBarEl: HTMLDivElement;
  private readonly stageWrapEl: HTMLDivElement;
  private readonly canvasEl: HTMLCanvasElement;
  private readonly ruleRackEl: HTMLElement;
  private readonly dockRuleStripEl: HTMLDivElement;
  private readonly pocketLiveRuleEl: HTMLDivElement;
  private readonly pocketLiveSubEl: HTMLSpanElement;
  private readonly pocketLiveTrigEl: HTMLSpanElement;
  private readonly pocketLiveActEl: HTMLSpanElement;
  private pocketLiveRuleIdx = 0;
  private lastPocketRuleKey = '';
  private lastPocketRuleFiring = false;
  private dockRuleIcons: HTMLElement[] = [];
  private lastDockGlowMask = 0;
  private readonly coopHudEl: HTMLDivElement;
  private readonly p1PillEl: HTMLDivElement;
  private readonly p2PillEl: HTMLDivElement;
  private readonly starHudPillEl: HTMLDivElement;
  private lastStarHudKey = '';
  private readonly desktopKeyHintEl: HTMLDivElement;
  private readonly stampVariantBarEl: HTMLDivElement;
  private readonly playUndoToastEl: HTMLDivElement;
  private playUndoVisible = false;
  private playUndoTimer: number | null = null;
  private readonly winOverlayEl: HTMLDivElement;
  private readonly scanSaveToastEl: HTMLDivElement;
  private readonly hashErrorToastEl: HTMLDivElement;
  private readonly noticeToastEl: HTMLDivElement;
  private readonly swUpdateToastEl: HTMLDivElement;
  private readonly cornerDockEl: HTMLDivElement;
  private readonly ruleHintEl: HTMLDivElement;

  private scanToastStage: StageData | null = null;
  private scanToastPack: PackData | null = null;
  private scanToastTimer: number | null = null;
  private hashErrorVisible = false;
  private hashErrorTimer: number | null = null;
  private noticeText = '';
  private noticeTimer: number | null = null;
  private swUpdateReady = false;
  private swCacheReady = false;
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
  private readonly onDocPointerDownBound: (e: PointerEvent) => void;
  private readonly onWindowResizeBound: () => void;
  private readonly onOrientationChangeBound: () => void;
  private readonly onVisualViewportBound: () => void;
  private readonly onSwUpdateBound: () => void;
  private readonly onSwReadyBound: () => void;
  private readonly onFullscreenChangeBound: () => void;
  private viewportSettleTimers: number[] = [];

  constructor(root: HTMLElement) {
    this.root = root;
    this.lang = loadLang();
    this.ruleHintDismissed = loadRuleHintSeen();
    this.snowEnabled = loadSnowEnabled();
    this.stage = getStarterStage(0);
    this.sim = createSim(this.stage);
    this.input = new InputManager();

    // Build root studio structure
    this.root.innerHTML = '';
    const desk = document.createElement('main');
    desk.className = 'studio-desk';
    this.deskEl = desk;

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
    this.stageWrapEl = stageWrap;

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

    // Non-blocking Editor Notice Toast (e.g. 16-actor cap feedback)
    const noticeToast = document.createElement('div');
    noticeToast.className = 'stage-notice-toast is-hidden';
    noticeToast.dataset.testid = 'stage-notice-toast';
    noticeToast.setAttribute('role', 'status');
    this.noticeToastEl = noticeToast;

    // Non-blocking Service Worker Update Toast
    const swUpdateToast = document.createElement('div');
    swUpdateToast.className = 'sw-update-toast is-hidden';
    swUpdateToast.dataset.testid = 'sw-update-toast';
    swUpdateToast.setAttribute('role', 'status');
    this.swUpdateToastEl = swUpdateToast;

    // Live Star Progress HUD Pill inside stage-wrap
    const starHudPill = document.createElement('div');
    starHudPill.className = 'star-hud-pill is-hidden';
    starHudPill.dataset.testid = 'star-hud-pill';
    starHudPill.setAttribute('aria-hidden', 'true');
    this.starHudPillEl = starHudPill;

    // Fading 1P Desktop Keyboard Hint inside stage-wrap
    const desktopKeyHint = document.createElement('div');
    desktopKeyHint.className = 'desktop-key-hint is-hidden';
    desktopKeyHint.dataset.testid = 'desktop-key-hint';
    desktopKeyHint.setAttribute('aria-hidden', 'true');
    this.desktopKeyHintEl = desktopKeyHint;

    // Floating Visual Stamp Variant Mini-Bar inside stage-wrap (Edit mode)
    const stampVariantBar = document.createElement('div');
    stampVariantBar.className = 'stamp-variant-bar is-hidden';
    stampVariantBar.dataset.testid = 'stamp-variant-bar';
    this.stampVariantBarEl = stampVariantBar;

    // 6s Contextual Play-Mode Undo Toast inside stage-wrap
    const playUndoToast = document.createElement('div');
    playUndoToast.className = 'play-undo-toast is-hidden';
    playUndoToast.dataset.testid = 'play-undo-toast';
    playUndoToast.setAttribute('role', 'status');
    this.playUndoToastEl = playUndoToast;

    // Non-blocking Win Celebration Overlay
    const winOverlay = document.createElement('div');
    winOverlay.className = 'win-overlay is-hidden';
    winOverlay.dataset.testid = 'win-overlay';
    this.winOverlayEl = winOverlay;

    // Unobtrusive bottom-right corner utility dock (Fullscreen, Install helper, About/Parents)
    const cornerDock = document.createElement('div');
    cornerDock.className = 'studio-corner-dock';
    cornerDock.dataset.testid = 'studio-corner-dock';
    this.cornerDockEl = cornerDock;

    // First-visit Rule Rack Bounce Hint (mounted in stage-wrap so RuleRack.render() never wipes it)
    const ruleHint = document.createElement('div');
    ruleHint.className = 'rule-rack-hint is-hidden';
    ruleHint.dataset.testid = 'rule-rack-hint';
    ruleHint.setAttribute('aria-hidden', 'true');
    this.ruleHintEl = ruleHint;

    stageWrap.append(
      canvas,
      coopHud,
      starHudPill,
      desktopKeyHint,
      stampVariantBar,
      scanSaveToast,
      hashErrorToast,
      noticeToast,
      playUndoToast,
      swUpdateToast,
      cornerDock,
      winOverlay,
      ruleHint,
    );

    const ruleRackEl = document.createElement('section');
    ruleRackEl.className = 'rule-rack';
    ruleRackEl.dataset.testid = 'rule-rack';
    this.ruleRackEl = ruleRackEl;

    const playDockEl = document.createElement('section');
    playDockEl.className = 'play-dock';
    playDockEl.dataset.testid = 'play-dock';

    const dockRuleStripEl = document.createElement('div');
    dockRuleStripEl.className = 'dock-rule-strip';
    dockRuleStripEl.dataset.testid = 'dock-rule-strip';
    this.dockRuleStripEl = dockRuleStripEl;

    // Phone Portrait Live 3-Span Active Rule Strip (fills ~180px void between stage & touch pad)
    const pocketLiveRuleEl = document.createElement('div');
    pocketLiveRuleEl.className = 'pocket-live-rule';
    pocketLiveRuleEl.dataset.testid = 'pocket-live-rule';
    pocketLiveRuleEl.setAttribute('aria-hidden', 'true');
    const pocketLiveSubEl = document.createElement('span');
    pocketLiveSubEl.className = 'pocket-live-slot';
    const pocketPlusOp = document.createElement('span');
    pocketPlusOp.className = 'pocket-live-op';
    pocketPlusOp.textContent = '+';
    const pocketLiveTrigEl = document.createElement('span');
    pocketLiveTrigEl.className = 'pocket-live-slot';
    const pocketArrowOp = document.createElement('span');
    pocketArrowOp.className = 'pocket-live-op';
    pocketArrowOp.textContent = '→';
    const pocketLiveActEl = document.createElement('span');
    pocketLiveActEl.className = 'pocket-live-slot';
    pocketLiveRuleEl.append(
      pocketLiveSubEl,
      pocketPlusOp,
      pocketLiveTrigEl,
      pocketArrowOp,
      pocketLiveActEl,
    );
    this.pocketLiveRuleEl = pocketLiveRuleEl;
    this.pocketLiveSubEl = pocketLiveSubEl;
    this.pocketLiveTrigEl = pocketLiveTrigEl;
    this.pocketLiveActEl = pocketLiveActEl;

    this.portraitGuard = createPortraitGuard(t(this.lang, 'rotateLandscape'));

    board.append(topBar, stampBar, stageWrap, ruleRackEl, playDockEl);
    desk.append(board, this.portraitGuard.el);
    this.root.append(desk);

    // Install iPad/tablet gesture guards (blocks pinch-zoom, preserves modal scrolling)
    this.disposeGestureGuards = installTouchGestureGuards(stageWrap);

    // Initialize subsystems
    this.renderer = new StageRenderer(this.canvasEl);

    // Mount TouchControls inside .play-dock (zero stage occlusion!)
    this.touchControls = new TouchControls(playDockEl, {
      onChange: (p1Bits, p2Bits) => {
        if (p1Bits !== 0 || p2Bits !== 0) {
          this.dismissRuleHint();
        }
        this.input.setTouchInput(p1Bits, p2Bits);
      },
      onPocketPlayerChange: (activePlayer) => {
        this.dismissRuleHint();
        if (activePlayer === 1) {
          this.input.clearP1TouchOverride();
        }
        toySynth.play('uiPop');
      },
    });
    playDockEl.append(dockRuleStripEl, pocketLiveRuleEl);

    this.ruleRack = new RuleRack(this.ruleRackEl, {
      onUpdateRule: (index, next) => this.handleUpdateRule(index, next),
      onAddRule: (rule) => this.handleAddRule(rule),
      onDeleteRule: (index) => this.handleDeleteRule(index),
      onCollapseToDock: () => {
        this.dockRulesExpanded = false;
        this.syncControlsState();
      },
    });

    this.onRuleRackInteractBound = () => {
      this.dismissRuleHint();
    };
    this.ruleRackEl.addEventListener('pointerdown', this.onRuleRackInteractBound);
    this.ruleRackEl.addEventListener('click', this.onRuleRackInteractBound);

    this.qrModal = new QrModal(this.renderer, {
      onImportStage: (imported, qrText) => this.handleImportStage(imported, qrText),
      onImportPack: (pack, qrText) => this.handleImportPack(pack, qrText, false),
      onStageMetaChange: (patch) => {
        if (!this.qrModalTracksActiveStage || this.playLocked) return;
        this.pushUndoSnapshot();
        if (patch.locked !== undefined) {
          if (patch.locked) {
            this.stage.locked = true;
          } else {
            delete this.stage.locked;
          }
        } else {
          this.clearStageLocked();
        }
        if (patch.iconId !== undefined) this.stage.iconId = patch.iconId;
        if (patch.titleId !== undefined) this.stage.titleId = patch.titleId;
        this.stageOrigin = 'custom';
        this.persistDraft();
        this.updateUndoButtonState();
      },
      onClose: () => {
        this.syncControlsState();
        this.renderCoopHud();
        this.renderDesktopKeyHint();
        this.renderRuleHint();
        this.renderStageNow();
      },
    });

    this.cardBoxModal = new CardBoxModal(cardBox, this.renderer, {
      onLoadStage: (loaded, starterIndex) => this.handleLoadFromCardBox(loaded, starterIndex),
      onPlayCollection: (stages, opts) => this.startCollectionRun(stages, opts),
      onSharePackQr: (pack) => {
        toySynth.play('cardFlip');
        this.dismissScanSaveToast();
        this.qrModalTracksActiveStage = false;
        this.qrModal.setLocked(this.playLocked);
        this.qrModal.openPack(pack, this.lang);
        this.syncControlsState();
      },
      onPrintDeck: (stages, packMeta) => {
        toySynth.play('cardFlip');
        this.dismissScanSaveToast();
        this.qrModalTracksActiveStage = false;
        this.qrModal.setLocked(this.playLocked);
        this.qrModal.openDeck(stages, this.lang, packMeta);
        this.syncControlsState();
      },
      onPrintSingle: (starterStage) => {
        toySynth.play('cardFlip');
        this.dismissScanSaveToast();
        this.qrModalTracksActiveStage = false;
        this.qrModal.setLocked(this.playLocked);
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
        this.renderStageNow();
      },
    });

    this.aboutModal = new AboutModal(cardBox, collectionStore, {
      onToggleLang: () => this.toggleLang(),
      onDeckChanged: () => {
        this.renderTopBar();
      },
      onClose: () => {
        this.syncControlsState();
        this.renderCoopHud();
        this.renderDesktopKeyHint();
        this.renderRuleHint();
        this.renderStageNow();
      },
    });

    this.bindCanvasPointerEvents();

    this.onKeyDownBound = (e) => {
      if (e.key === 'Escape' && this.pocketRulesOpen) {
        this.closePocketRules();
        return;
      }
      if (e.key === 'Escape' && this.pocketMenuOpen) {
        this.closePocketMenu();
        return;
      }
      if (e.key === 'Escape' && this.themePopoverOpen) {
        this.closeThemePopover();
        return;
      }
      if (e.key === 'Escape' && this.inputPopoverOpen) {
        this.closeInputPopover();
        return;
      }
      if (e.key === 'Escape' && this.installPopoverOpen) {
        this.closeInstallPopover();
        return;
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y') &&
        !this.isAnyModalOpen()
      ) {
        if (!this.playLocked) {
          const isRedo = e.key.toLowerCase() === 'y' || e.shiftKey;
          if (isRedo && this.redoStack.length > 0) {
            e.preventDefault();
            this.handleRedo();
          } else if (!isRedo && this.undoStack.length > 0) {
            e.preventDefault();
            this.handleUndo();
          }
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
    this.onDocPointerDownBound = (e) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (this.inputPopoverOpen && this.inputPopoverEl) {
        const anchor = this.topBarEl.querySelector('[data-testid="touch-toggle-btn"]');
        if (!this.inputPopoverEl.contains(target) && (!anchor || !anchor.contains(target))) {
          this.closeInputPopover();
        }
      }
      if (this.themePopoverOpen && this.themePopoverEl) {
        const anchor = this.stampBarEl.querySelector('[data-testid="theme-btn"]');
        if (!this.themePopoverEl.contains(target) && (!anchor || !anchor.contains(target))) {
          this.closeThemePopover();
        }
      }
      if (this.pocketMenuOpen && this.pocketMenuEl) {
        const anchor = this.topBarEl.querySelector('[data-testid="pocket-menu-btn"]');
        if (!this.pocketMenuEl.contains(target) && (!anchor || !anchor.contains(target))) {
          this.closePocketMenu();
        }
      }
      if (this.pocketRulesOpen && this.pocketRulesEl) {
        const anchor = this.dockRuleStripEl.querySelector('[data-testid="pocket-rule-strip"]');
        if (!this.pocketRulesEl.contains(target) && (!anchor || !anchor.contains(target))) {
          this.closePocketRules();
        }
      }
      if (this.installPopoverOpen && this.installPopoverEl) {
        const anchor = this.cornerDockEl.querySelector('[data-testid="install-app-btn"], [data-testid="install-inapp-btn"]');
        if (!this.installPopoverEl.contains(target) && (!anchor || !anchor.contains(target))) {
          this.closeInstallPopover();
        }
      }
    };
    this.onWindowResizeBound = () => {
      this.syncPhoneViewport(true);
      this.syncVisualViewport();
      this.renderer.invalidateViewport();
      if (this.inputPopoverOpen) {
        this.positionInputPopover();
      }
      if (this.themePopoverOpen) {
        this.positionThemePopover();
      }
      if (this.pocketMenuOpen) {
        this.positionPocketMenu();
      }
      if (this.pocketRulesOpen) {
        this.positionPocketRules();
      }
      this.updateStampPaletteFade();
    };
    this.onOrientationChangeBound = () => {
      this.scheduleViewportSettle();
    };
    this.onVisualViewportBound = () => {
      this.syncPhoneViewport(true);
      this.syncVisualViewport();
      this.renderer.invalidateViewport();
      if (this.inputPopoverOpen) {
        this.positionInputPopover();
      }
      if (this.themePopoverOpen) {
        this.positionThemePopover();
      }
      if (this.pocketMenuOpen) {
        this.positionPocketMenu();
      }
      if (this.pocketRulesOpen) {
        this.positionPocketRules();
      }
    };
    this.onSwUpdateBound = () => {
      this.swUpdateReady = true;
      this.swCacheReady = true;
      this.aboutModal.setSwCached(true);
      this.renderSwUpdateToast();
    };
    this.onSwReadyBound = () => {
      this.swCacheReady = true;
      this.aboutModal.setSwCached(true);
    };
    this.onFullscreenChangeBound = () => {
      this.renderCornerDock();
      if (this.pocketMenuOpen) {
        this.renderPocketMenuContent();
      }
      this.renderer.invalidateViewport();
    };
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('beforeprint', this.onBeforePrintBound);
    window.addEventListener('hashchange', this.onHashChangeBound);
    window.addEventListener('resize', this.onWindowResizeBound);
    window.addEventListener('orientationchange', this.onOrientationChangeBound);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', this.onVisualViewportBound);
      window.visualViewport.addEventListener('scroll', this.onVisualViewportBound);
    }
    window.addEventListener('paperboing-sw-update', this.onSwUpdateBound);
    window.addEventListener('paperboing-sw-ready', this.onSwReadyBound);
    document.addEventListener('fullscreenchange', this.onFullscreenChangeBound);
    document.addEventListener('webkitfullscreenchange', this.onFullscreenChangeBound);
    document.addEventListener('pointerdown', this.onDocPointerDownBound);
    installPromptController.init();
    this.unsubInstallPrompt = installPromptController.subscribe(() => {
      const state = installPromptController.getState();
      if (state.standalone || state.bannerKind === null) {
        this.closeInstallPopover();
      }
      this.renderCornerDock();
      if (this.pocketMenuOpen) {
        this.renderPocketMenuContent();
      }
    });

    // Expose read-only inspection hook for E2E verification
    (
      window as Window & {
        __PAPERBOING__?: {
          getState: () => SimState;
          getStage: () => StageData;
          getQrText: () => string;
          getCardBoxCount: () => number;
          getCollectionState: () => {
            active: boolean;
            id: string | null;
            index: number;
            total: number;
            beatenCount: number;
          };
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
      getCollectionState: () => {
        const col = this.activeCollection;
        if (!col) {
          return { active: false, id: null, index: -1, total: 0, beatenCount: 0 };
        }
        return {
          active: true,
          id: col.id,
          index: col.index,
          total: col.stages.length,
          beatenCount: col.beaten.filter(Boolean).length,
        };
      },
    };

    // Restore silent local draft if present (URL #PB1: hash below takes priority!)
    const restoredDraft = studioState.loadDraft();
    if (restoredDraft) {
      this.stage = cloneStage(restoredDraft);
      this.activeStarterIdx = -1;
      this.activePackIdx = -1;
      this.stageOrigin = 'custom';
      this.sim = createSim(this.stage);
    }

    // Hash Boot Auto-Import (#PB1:... or /PB1:...) before initial render
    this.tryImportFromLocation(true);

    // Initial UI render + start 60Hz loop
    document.documentElement.lang = this.lang;
    this.syncPhoneViewport(false);
    this.syncVisualViewport();
    this.syncStageTheme();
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
    window.removeEventListener('resize', this.onWindowResizeBound);
    window.removeEventListener('orientationchange', this.onOrientationChangeBound);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', this.onVisualViewportBound);
      window.visualViewport.removeEventListener('scroll', this.onVisualViewportBound);
    }
    this.clearViewportSettleTimers();
    window.removeEventListener('paperboing-sw-update', this.onSwUpdateBound);
    window.removeEventListener('paperboing-sw-ready', this.onSwReadyBound);
    document.removeEventListener('fullscreenchange', this.onFullscreenChangeBound);
    document.removeEventListener('webkitfullscreenchange', this.onFullscreenChangeBound);
    document.removeEventListener('pointerdown', this.onDocPointerDownBound);
    if (this.unsubInstallPrompt) {
      this.unsubInstallPrompt();
      this.unsubInstallPrompt = null;
    }
    this.closeInstallPopover();
    this.ruleRackEl.removeEventListener('pointerdown', this.onRuleRackInteractBound);
    this.ruleRackEl.removeEventListener('click', this.onRuleRackInteractBound);
    this.cancelLockHold();
    this.clearAudioHint();
    this.closeInputPopover();
    this.closeThemePopover();
    this.closePocketMenu();
    this.closePocketRules();
    this.dismissScanSaveToast();
    this.dismissHashErrorToast();
    this.dismissNoticeToast();
    this.dismissPlayUndoToast();
    this.disposeGestureGuards();
    this.renderer.destroy();
    this.portraitGuard.destroy();
    this.touchControls.destroy();
    this.input.destroy();
    this.ruleRack.destroy();
    this.qrModal.destroy();
    this.cardBoxModal.destroy();
    this.aboutModal.destroy();
  }

  private clearViewportSettleTimers(): void {
    for (const id of this.viewportSettleTimers) {
      window.clearTimeout(id);
    }
    this.viewportSettleTimers = [];
  }

  private scheduleViewportSettle(): void {
    this.clearViewportSettleTimers();
    const run = (): void => {
      if (this.phonePocket && !this.isAnyModalOpen()) {
        window.scrollTo(0, 0);
      }
      this.onWindowResizeBound();
    };
    run();
    this.viewportSettleTimers.push(
      window.setTimeout(run, 120),
      window.setTimeout(run, 340),
      window.setTimeout(run, 480),
    );
  }

  private getLiveViewportBox(): { left: number; top: number; width: number; height: number } {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (vv && vv.width > 0 && vv.height > 0) {
      return {
        left: Math.max(0, Math.round(vv.offsetLeft)),
        top: Math.max(0, Math.round(vv.offsetTop)),
        width: Math.floor(vv.width),
        height: Math.floor(vv.height),
      };
    }
    return {
      left: 0,
      top: 0,
      width: typeof window !== 'undefined' ? window.innerWidth : 1280,
      height: typeof window !== 'undefined' ? window.innerHeight : 720,
    };
  }

  private syncVisualViewport(): void {
    const rootStyle = document.documentElement.style;
    if (!this.phonePocket) {
      for (const styleObj of [rootStyle, this.deskEl.style]) {
        styleObj.removeProperty('--vv-top');
        styleObj.removeProperty('--vv-left');
        styleObj.removeProperty('--vv-width');
        styleObj.removeProperty('--vv-height');
      }
      return;
    }

    if (!this.isAnyModalOpen() && (window.scrollY !== 0 || window.scrollX !== 0)) {
      window.scrollTo(0, 0);
    }

    const vv = window.visualViewport;
    const vals =
      vv && vv.width > 0 && vv.height > 0
        ? {
            top: `${Math.max(0, Math.round(vv.offsetTop))}px`,
            left: `${Math.max(0, Math.round(vv.offsetLeft))}px`,
            width: `${Math.floor(vv.width)}px`,
            height: `${Math.floor(vv.height)}px`,
          }
        : {
            top: '0px',
            left: '0px',
            width: '100vw',
            height: '100dvh',
          };
    for (const styleObj of [rootStyle, this.deskEl.style]) {
      styleObj.setProperty('--vv-top', vals.top);
      styleObj.setProperty('--vv-left', vals.left);
      styleObj.setProperty('--vv-width', vals.width);
      styleObj.setProperty('--vv-height', vals.height);
    }
  }

  private syncPhoneViewport(reRender = true): boolean {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    const w =
      vv && vv.width > 0
        ? Math.round(vv.width)
        : typeof window !== 'undefined'
          ? window.innerWidth
          : 1280;
    const h =
      vv && vv.height > 0
        ? Math.round(vv.height)
        : typeof window !== 'undefined'
          ? window.innerHeight
          : 720;
    const nextPocket = isPhonePocketViewport(w, h);
    const nextOrient: 'portrait' | 'landscape' = w >= h ? 'landscape' : 'portrait';
    const changed = nextPocket !== this.phonePocket || nextOrient !== this.phoneOrientation;

    this.phonePocket = nextPocket;
    this.phoneOrientation = nextOrient;

    this.deskEl.classList.toggle('is-phone-pocket', nextPocket);
    this.boardEl.classList.toggle('is-phone-pocket', nextPocket);
    this.boardEl.classList.toggle('is-phone-portrait', nextPocket && nextOrient === 'portrait');
    this.boardEl.classList.toggle('is-phone-landscape', nextPocket && nextOrient === 'landscape');
    this.boardEl.dataset.layout = nextPocket
      ? nextOrient === 'landscape'
        ? 'phone-landscape'
        : 'phone-portrait'
      : 'studio';

    this.touchControls.setPhonePocket(nextPocket);
    if (changed) {
      this.touchControls.clear();
    }

    if (nextPocket) {
      if (this.mode === 'edit') {
        this.mode = 'play';
        this.hoverCell = null;
        this.isPainting = false;
        this.activePaintPointerId = null;
        this.lastPaintedCell = null;
        this.activeStrokePortal = null;
      }
      this.dockRulesExpanded = false;
      this.ruleRack.closePicker();
      this.closeInputPopover();
      this.closeThemePopover();
    } else {
      this.closePocketMenu();
      this.closePocketRules();
    }

    if (changed && reRender) {
      this.syncVisualViewport();
      this.syncControlsState();
      this.renderAllChrome();
    }
    return changed;
  }

  private syncStageTheme(): void {
    toySynth.setTheme(this.stage.themeId);
    this.stageWrapEl.classList.toggle('is-winter-theme', this.stage.themeId === THEME.WINTER);
  }

  private renderStageNow(): void {
    this.editDirty = false;
    this.renderer.render(this.stage, this.sim, {
      mode: this.mode,
      hoverCell: this.mode === 'edit' ? this.hoverCell : null,
      stampTool: this.stampTool,
      timeSec: this.animTimeSec,
      snowEnabled: this.snowEnabled,
      alpha: 1,
      prevSnapshot: null,
      ghostTrail: this.mode === 'edit' ? this.ghostTrail : undefined,
      stampBurst: this.mode === 'edit' ? this.stampBurst : null,
      editMode: this.mode === 'edit',
    });
  }

  private persistDraft(): void {
    if (this.stageOrigin === 'custom') {
      studioState.saveDraft(this.stage);
    } else {
      studioState.clearDraft();
    }
  }

  private isAnyModalOpen(): boolean {
    return this.qrModal.isOpen() || this.cardBoxModal.isOpen() || this.aboutModal.isOpen();
  }

  private toggleLang(): void {
    this.lang = this.lang === 'en' ? 'de' : 'en';
    saveLang(this.lang);
    document.documentElement.lang = this.lang;
    this.portraitGuard.setLabel(t(this.lang, 'rotateLandscape'));
    this.renderAllChrome();
    this.qrModal.setLang(this.lang);
    this.cardBoxModal.setLang(this.lang);
    this.aboutModal.setLang(this.lang);
  }

  private openAboutModal(): void {
    toySynth.play('uiPop');
    this.ruleRack.closePicker();
    this.closeInputPopover();
    this.closeThemePopover();
    this.closePocketMenu();
    this.closePocketRules();
    this.closeInstallPopover();
    this.dismissScanSaveToast();
    this.aboutModal.open(this.lang, this.playLocked, this.swCacheReady);
    this.syncControlsState();
  }

  private syncControlsState(): void {
    const playActive = this.mode === 'play' && !this.isAnyModalOpen();
    this.input.setEnabled(playActive);
    this.touchControls.setTwoPlayer(this.stage.twoPlayer);
    this.touchControls.setVisible(playActive);
    const dockReady = playActive && this.touchControls.isDockVisible();
    const showDock = this.phonePocket ? playActive : dockReady && !this.dockRulesExpanded;
    this.boardEl.classList.toggle('is-touch-dock', showDock);
    this.ruleRack.setShowDockCollapse(!this.phonePocket && dockReady && this.dockRulesExpanded);
    this.renderCoopHud();
    this.renderDesktopKeyHint();
    this.renderStarHudPill();
    this.renderRuleHint();
  }

  private renderAllChrome(): void {
    this.syncStageTheme();
    this.touchControls.setSwapLabel(t(this.lang, 'switchFrog'));
    this.renderTopBar();
    this.renderStampBar();
    this.renderStampVariantBar();
    this.renderDockRuleStrip();
    this.updatePocketLiveRule(this.pocketLiveRuleIdx, true);
    this.renderCoopHud();
    this.renderDesktopKeyHint();
    this.renderStarHudPill();
    this.renderWinOverlay();
    this.renderScanSaveToast();
    this.renderHashErrorToast();
    this.renderNoticeToast();
    this.renderPlayUndoToast();
    this.renderSwUpdateToast();
    this.renderCornerDock();
    this.renderRuleHint();
    this.ruleRack.setState(this.stage.rules, this.lang);
    this.boardEl.classList.toggle('is-edit-mode', this.mode === 'edit');
    this.stampBarEl.classList.toggle('is-hidden', this.mode !== 'edit');
    this.editDirty = true;
    if (this.mode !== 'edit') {
      this.closeThemePopover();
    }
    if (this.inputPopoverOpen) {
      this.renderInputPopoverContent();
    }
    if (this.themePopoverOpen) {
      this.renderThemePopoverContent();
    }
    if (this.pocketMenuOpen) {
      this.renderPocketMenuContent();
      this.positionPocketMenu();
    }
    if (this.pocketRulesOpen) {
      this.renderPocketRulesContent();
      this.positionPocketRules();
    }
    if (this.installPopoverOpen) {
      this.renderInstallPopoverContent();
    }
  }

  private renderTopBar(): void {
    this.topBarEl.innerHTML = '';
    this.boardEl.classList.toggle('is-collection-active', this.activeCollection !== null);

    if (this.phonePocket) {
      this.renderPocketTopBar();
      return;
    }

    // Left: Brand + Starter Tray (3 Starters + Amber Surprise Remix Dice)
    const leftGroup = document.createElement('div');
    leftGroup.className = 'top-group top-left';

    const brand = document.createElement('div');
    brand.className = 'brand-lockup';
    brand.innerHTML = `<span class="brand-badge">${getUiIconSvg('frogBadge')}</span><span class="brand-name">${t(this.lang, 'appName')}</span>`;

    const col = this.activeCollection;
    if (col) {
      // Collection Play Mode: replace starter tray with unmistakable Pack Stepper/Pills
      const collectionTray = document.createElement('div');
      collectionTray.className = 'collection-tray';
      collectionTray.dataset.testid = 'collection-tray';

      const emblem = document.createElement('span');
      emblem.className = 'collection-tray-emblem';
      emblem.style.background = CARD_ICON_BG[col.iconId] ?? CARD_ICON_BG[0];
      emblem.innerHTML = getCardIconSvg(col.iconId);
      collectionTray.append(emblem);

      if (col.stages.length <= 5) {
        for (let i = 0; i < col.stages.length; i += 1) {
          const isCurrent = i === col.index;
          const isBeaten = Boolean(col.beaten[i]);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `toy-btn toy-btn-cream collection-level-pill ${isCurrent ? 'is-col-active' : ''} ${isBeaten ? 'is-col-beaten' : ''}`;
          btn.dataset.testid = `collection-level-${i}`;
          btn.setAttribute('aria-current', isCurrent ? 'step' : 'false');
          const stageAt = col.stages[i]!;
          const label = `${i + 1}/${col.stages.length} · ${formatCardTitle(this.lang, stageAt.iconId, stageAt.titleId)}`;
          btn.title = label;
          btn.setAttribute('aria-label', label);
          btn.innerHTML = isBeaten
            ? `<span class="col-pill-num">${i + 1}</span><span class="col-pill-check">${getUiIconSvg('checkOk')}</span>`
            : `<span class="col-pill-num">${i + 1}</span>`;
          btn.addEventListener('click', () => this.loadCollectionLevel(i));
          collectionTray.append(btn);
        }
      } else {
        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'toy-btn toy-btn-cream collection-step-btn';
        prevBtn.dataset.testid = 'collection-prev-btn';
        prevBtn.disabled = col.index <= 0;
        prevBtn.title = t(this.lang, 'stackPrev');
        prevBtn.setAttribute('aria-label', t(this.lang, 'stackPrev'));
        prevBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('chevronLeft')}</span>`;
        prevBtn.addEventListener('click', () => {
          if (col.index > 0) this.loadCollectionLevel(col.index - 1);
        });

        const counter = document.createElement('span');
        counter.className = 'collection-step-counter';
        counter.dataset.testid = 'collection-counter';
        const dotsHtml = col.stages
          .map((_st, i) => {
            const cls =
              i === col.index
                ? 'is-active'
                : col.beaten[i]
                  ? 'is-beaten'
                  : '';
            return `<span class="collection-dot ${cls}" data-testid="collection-dot-${i}"></span>`;
          })
          .join('');
        counter.innerHTML = `<span class="collection-step-text">${col.index + 1} / ${col.stages.length}</span><span class="collection-dots" aria-hidden="true">${dotsHtml}</span>`;

        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'toy-btn toy-btn-cream collection-step-btn';
        nextBtn.dataset.testid = 'collection-next-btn';
        nextBtn.disabled = col.index >= col.stages.length - 1;
        nextBtn.title = t(this.lang, 'stackNext');
        nextBtn.setAttribute('aria-label', t(this.lang, 'stackNext'));
        nextBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('chevronRight')}</span>`;
        nextBtn.addEventListener('click', () => {
          if (col.index < col.stages.length - 1) this.loadCollectionLevel(col.index + 1);
        });

        collectionTray.append(prevBtn, counter, nextBtn);
      }

      if (!this.playLocked) {
        const exitBtn = document.createElement('button');
        exitBtn.type = 'button';
        exitBtn.className = 'toy-btn toy-btn-cream collection-exit-btn';
        exitBtn.dataset.testid = 'collection-exit-btn';
        exitBtn.title = t(this.lang, 'exitStack');
        exitBtn.setAttribute('aria-label', t(this.lang, 'exitStack'));
        exitBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('close')}</span>`;
        exitBtn.addEventListener('click', () => this.exitCollectionRun());
        collectionTray.append(exitBtn);
      }

      leftGroup.append(brand, collectionTray);
    } else {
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
    }

    // Right: Play, Stamp, Reset, 2P, Card Box, QR, Touch Pad, EN/DE, Mute
    const rightGroup = document.createElement('div');
    rightGroup.className = 'top-group top-right';

    // Paired Play | Build Mode Switch Tray (0 net new top-bar controls)
    const modeTray = document.createElement('div');
    modeTray.className = 'mode-switch-tray';
    modeTray.dataset.testid = 'mode-switch-tray';

    // 1. Play Button (Emerald — always enters/restarts Play cleanly!)
    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = `toy-btn toy-btn-emerald play-btn ${this.mode === 'play' ? 'is-mode-active' : 'is-play-invite'}`;
    playBtn.dataset.testid = 'play-btn';
    playBtn.setAttribute('aria-pressed', String(this.mode === 'play'));
    playBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('play')}</span><span class="btn-label">${t(this.lang, 'play')}</span>`;
    playBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.enterPlayMode(true);
    });

    // 2. Build / Edit Toggle Button (Workshop Gold, or calm pewter-cream padlock when Play-Locked)
    const stampBtn = document.createElement('button');
    stampBtn.type = 'button';
    stampBtn.className = `toy-btn ${this.playLocked ? 'is-play-locked' : 'toy-btn-craft'} stamp-mode-btn ${this.mode === 'edit' ? 'is-mode-active is-active' : ''}`;
    stampBtn.dataset.testid = 'stamp-btn';
    stampBtn.dataset.playLocked = String(this.playLocked);
    const buildLabel = t(this.lang, 'edit');
    const stampTitle = this.playLocked
      ? `${t(this.lang, 'playLocked')} · ${t(this.lang, 'playLockHint')}`
      : buildLabel;
    stampBtn.title = stampTitle;
    stampBtn.setAttribute('aria-label', stampTitle);
    stampBtn.setAttribute('aria-pressed', String(this.mode === 'edit'));
    stampBtn.innerHTML =
      `<span class="btn-icon">${getUiIconSvg(this.playLocked ? 'lock' : 'build')}</span>` +
      `<span class="btn-label">${buildLabel}</span>`;
    stampBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      if (this.playLocked) {
        stampBtn.classList.remove('is-lock-wiggling');
        void stampBtn.offsetWidth;
        stampBtn.classList.add('is-lock-wiggling');
        this.showNoticeToast(t(this.lang, 'playLockHint'));
        return;
      }
      if (this.mode === 'edit') {
        this.enterPlayMode(false);
      } else {
        this.enterEditMode();
      }
    });

    modeTray.append(playBtn, stampBtn);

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

    // 4. 2P Couch Co-Op Toggle (Cream when 1P OFF, Violet ONLY when 2P ON)
    const coopBtn = document.createElement('button');
    coopBtn.type = 'button';
    coopBtn.className = `toy-btn coop-btn ${this.stage.twoPlayer ? 'is-active' : ''}`;
    coopBtn.dataset.testid = 'coop-btn';
    coopBtn.title = t(this.lang, 'coop');
    coopBtn.setAttribute('aria-label', t(this.lang, 'coop'));
    coopBtn.setAttribute('aria-pressed', String(this.stage.twoPlayer));
    coopBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('coop')}</span><span class="btn-short">${t(this.lang, 'coop')}</span>`;
    coopBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.pushUndoSnapshot();
      this.clearStageLocked();
      this.stage.twoPlayer = !this.stage.twoPlayer;
      this.stageOrigin = 'custom';
      this.persistDraft();
      this.resetSim();
      this.syncControlsState();
      this.renderTopBar();
      this.renderCoopHud();
      this.renderDesktopKeyHint();
    });

    // 5. Offline Card Box Button (Cream, clean icon without notification badge)
    const cardBoxBtn = document.createElement('button');
    cardBoxBtn.type = 'button';
    cardBoxBtn.className = 'toy-btn toy-btn-cream icon-toy-btn card-box-btn';
    cardBoxBtn.dataset.testid = 'card-box-btn';
    cardBoxBtn.title = t(this.lang, 'cardBox');
    cardBoxBtn.setAttribute('aria-label', t(this.lang, 'cardBox'));
    cardBoxBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('cardBox')}</span>`;
    cardBoxBtn.addEventListener('click', () => {
      toySynth.play('cardFlip');
      this.ruleRack.closePicker();
      this.closeInputPopover();
      this.closeThemePopover();
      this.dismissScanSaveToast();
      this.cardBoxModal.setLocked(this.playLocked);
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
      this.closeInputPopover();
      this.closeThemePopover();
      this.dismissScanSaveToast();
      this.qrModalTracksActiveStage = true;
      this.qrModal.setLocked(this.playLocked);
      const stageForQr = this.playLocked
        ? { ...cloneStage(this.stage), locked: true }
        : this.stage;
      // Use a clean preview sim so card front shows crisp frogs & items
      const previewSim = this.mode === 'play' ? this.sim : createSim(stageForQr);
      this.qrModal.open(stageForQr, previewSim, this.lang, 'print');
      this.syncControlsState();
    });

    // 7. Touch Pad & Controllers Popover Trigger (0 net new top-bar buttons!)
    const touchOn = this.touchControls.isEnabled();
    const touchBtn = document.createElement('button');
    touchBtn.type = 'button';
    touchBtn.className = `toy-btn toy-btn-cream icon-toy-btn touch-toggle-btn ${touchOn ? 'is-touch-on' : ''} ${this.inputPopoverOpen ? 'is-active' : ''}`;
    touchBtn.dataset.testid = 'touch-toggle-btn';
    touchBtn.title = t(this.lang, 'inputTitle');
    touchBtn.setAttribute('aria-label', t(this.lang, 'touchControls'));
    touchBtn.setAttribute('aria-pressed', String(touchOn));
    touchBtn.setAttribute('aria-haspopup', 'dialog');
    touchBtn.setAttribute('aria-expanded', String(this.inputPopoverOpen));
    touchBtn.innerHTML =
      `<span class="btn-icon">${getUiIconSvg('gamepad')}</span>` +
      (this.lastGamepadAnyActive
        ? `<span class="pad-connected-dot" data-testid="pad-connected-dot" aria-hidden="true"></span>`
        : '');
    touchBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toySynth.play('uiPop');
      if (this.inputPopoverOpen) {
        this.closeInputPopover();
      } else {
        this.openInputPopover();
      }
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
      this.toggleLang();
    });

    // 9. 1-Tap Mute Toggle
    const muted = toySynth.isMuted();
    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = `toy-btn toy-btn-cream icon-toy-btn ${muted ? 'is-muted-ctrl' : ''} ${this.audioHintActive && !muted ? 'is-audio-hint' : ''}`;
    muteBtn.dataset.testid = 'mute-btn';
    muteBtn.title =
      this.audioHintActive && !muted
        ? t(this.lang, 'tapForSound')
        : t(this.lang, muted ? 'unmute' : 'mute');
    muteBtn.setAttribute('aria-label', t(this.lang, muted ? 'unmute' : 'mute'));
    muteBtn.setAttribute('aria-pressed', String(muted));
    muteBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg(muted ? 'soundOff' : 'soundOn')}</span>`;
    muteBtn.addEventListener('click', () => {
      this.clearAudioHint();
      const nextMuted = toySynth.toggleMute();
      if (!nextMuted) toySynth.play('uiPop');
      this.renderTopBar();
    });

    rightGroup.append(
      modeTray,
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

  private renderPocketTopBar(): void {
    // Left: Frog brand badge (portrait), Pocket Menu (•••), 1-Tap Reset
    const leftGroup = document.createElement('div');
    leftGroup.className = 'top-group top-left pocket-top-left';

    const brand = document.createElement('div');
    brand.className = 'brand-lockup pocket-brand-lockup';
    brand.innerHTML = `<span class="brand-badge">${getUiIconSvg('frogBadge')}</span>`;

    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = `toy-btn toy-btn-cream icon-toy-btn pocket-menu-btn ${this.pocketMenuOpen ? 'is-active' : ''}`;
    menuBtn.dataset.testid = 'pocket-menu-btn';
    menuBtn.title = t(this.lang, 'pocketMenu');
    menuBtn.setAttribute('aria-label', t(this.lang, 'pocketMenu'));
    menuBtn.setAttribute('aria-haspopup', 'dialog');
    menuBtn.setAttribute('aria-expanded', String(this.pocketMenuOpen));
    menuBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('menu')}</span>`;
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toySynth.play('uiPop');
      if (this.pocketMenuOpen) {
        this.closePocketMenu();
      } else {
        this.openPocketMenu();
      }
    });

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'toy-btn toy-btn-cream icon-toy-btn';
    resetBtn.dataset.testid = 'reset-btn';
    resetBtn.title = t(this.lang, 'reset');
    resetBtn.setAttribute('aria-label', t(this.lang, 'reset'));
    resetBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('reset')}</span>`;
    resetBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.closePocketMenu();
      this.closePocketRules();
      this.handleReset();
    });

    if (this.activeCollection) {
      const col = this.activeCollection;
      const colPill = document.createElement('button');
      colPill.type = 'button';
      colPill.className = 'toy-btn toy-btn-amber pocket-collection-pill';
      colPill.dataset.testid = 'collection-tray';
      colPill.title = t(this.lang, 'stacksTab');
      colPill.setAttribute('aria-label', `${col.index + 1}/${col.stages.length}`);
      colPill.innerHTML =
        `<span class="pocket-col-ic">${getCardIconSvg(col.iconId)}</span>` +
        `<span class="pocket-col-count">${col.index + 1}/${col.stages.length}</span>`;
      colPill.addEventListener('click', (e) => {
        e.stopPropagation();
        toySynth.play('uiPop');
        if (this.pocketMenuOpen) {
          this.closePocketMenu();
        } else {
          this.openPocketMenu();
        }
      });
      leftGroup.append(brand, menuBtn, colPill, resetBtn);
    } else {
      leftGroup.append(brand, menuBtn, resetBtn);
    }

    // Right: Surprise Remix (portrait top bar when not in a pack; also inside Pocket Menu), Card Box, QR Scan/Card
    const rightGroup = document.createElement('div');
    rightGroup.className = 'top-group top-right pocket-top-right';

    if (!this.activeCollection) {
      const remixBtn = document.createElement('button');
      remixBtn.type = 'button';
      remixBtn.className = 'toy-btn toy-btn-amber remix-btn pocket-portrait-only';
      remixBtn.dataset.testid = 'remix-btn';
      remixBtn.title = t(this.lang, 'remix');
      remixBtn.setAttribute('aria-label', t(this.lang, 'remix'));
      remixBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('dice')}</span>`;
      remixBtn.addEventListener('click', () => {
        this.closePocketMenu();
        this.closePocketRules();
        this.handleSurpriseRemix();
      });
      rightGroup.append(remixBtn);
    }

    const cardBoxBtn = document.createElement('button');
    cardBoxBtn.type = 'button';
    cardBoxBtn.className = 'toy-btn toy-btn-cream icon-toy-btn card-box-btn';
    cardBoxBtn.dataset.testid = 'card-box-btn';
    cardBoxBtn.title = t(this.lang, 'cardBox');
    cardBoxBtn.setAttribute('aria-label', t(this.lang, 'cardBox'));
    cardBoxBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('cardBox')}</span>`;
    cardBoxBtn.addEventListener('click', () => {
      toySynth.play('cardFlip');
      this.closePocketMenu();
      this.closePocketRules();
      this.dismissScanSaveToast();
      this.cardBoxModal.setLocked(this.playLocked);
      this.cardBoxModal.open(this.stage, this.lang);
      this.syncControlsState();
    });

    const qrBtn = document.createElement('button');
    qrBtn.type = 'button';
    qrBtn.className = 'toy-btn toy-btn-cobalt icon-toy-btn';
    qrBtn.dataset.testid = 'qr-btn';
    qrBtn.title = t(this.lang, 'scanTab');
    qrBtn.setAttribute('aria-label', t(this.lang, 'qrCard'));
    qrBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('qr')}</span>`;
    qrBtn.addEventListener('click', () => {
      toySynth.play('cardFlip');
      this.closePocketMenu();
      this.closePocketRules();
      this.dismissScanSaveToast();
      this.qrModalTracksActiveStage = true;
      this.qrModal.setLocked(this.playLocked);
      const stageForQr = this.playLocked
        ? { ...cloneStage(this.stage), locked: true }
        : this.stage;
      const previewSim = this.mode === 'play' ? this.sim : createSim(stageForQr);
      // Phones open straight to the Scan tab so kids can scan a friend's card in 1 tap
      this.qrModal.open(stageForQr, previewSim, this.lang, 'scan');
      this.syncControlsState();
    });

    rightGroup.append(cardBoxBtn, qrBtn);
    this.topBarEl.append(leftGroup, rightGroup);
  }

  private resolveNextPortalKind(): ActorKind {
    const hasA = this.stage.actors.some((a) => a.kind === ACTOR.PORTAL_A);
    const hasB = this.stage.actors.some((a) => a.kind === ACTOR.PORTAL_B);
    if (!hasA) return ACTOR.PORTAL_A;
    if (!hasB) return ACTOR.PORTAL_B;
    return this.lastPlacedPortal === 'a' ? ACTOR.PORTAL_B : ACTOR.PORTAL_A;
  }

  private renderStampBar(): void {
    this.stampBarEl.innerHTML = '';

    const palette = document.createElement('div');
    palette.className = 'stamp-palette';

    // Smart Tile Stamps (5 tiles: Grass/Dirt auto-pair, Crate, Bridge, Spike, Mover H/V)
    for (const tileId of STAMP_TILES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'stamp-tool-btn';
      const isMover = tileId === TILE.MOVER_H;
      const isSelected = isMover
        ? this.stampTool.kind === 'tile' &&
          (this.stampTool.tile === TILE.MOVER_H || this.stampTool.tile === TILE.MOVER_V)
        : this.stampTool.kind === 'tile' && this.stampTool.tile === tileId;
      if (isSelected) btn.classList.add('is-selected');
      const label = isMover
        ? t(this.lang, 'stampMover')
        : t(this.lang, `tile_${tileId}` as StringKey);
      btn.dataset.testid = `stamp-tile-${tileId}`;
      if (isMover) {
        btn.dataset.moverAxis = this.moverAxis;
      }
      btn.title = label;
      btn.setAttribute('aria-label', label);
      const svg = getTileStampSvg(
        isMover ? (this.moverAxis === 'h' ? TILE.MOVER_H : TILE.MOVER_V) : tileId,
      );
      const badgeHtml = isMover
        ? `<span class="stamp-badge" aria-hidden="true">${this.moverAxis === 'h' ? '↔' : '↕'}</span>`
        : '';
      btn.innerHTML = svg + badgeHtml;
      btn.addEventListener('click', () => {
        toySynth.play('uiPop');
        if (isMover) {
          if (isSelected) {
            this.moverAxis = this.moverAxis === 'h' ? 'v' : 'h';
          }
          this.stampTool = {
            kind: 'tile',
            tile: this.moverAxis === 'h' ? TILE.MOVER_H : TILE.MOVER_V,
          };
        } else {
          this.stampTool = { kind: 'tile', tile: tileId };
        }
        this.renderStampBar();
      });
      palette.append(btn);
    }

    const divider = document.createElement('div');
    divider.className = 'stamp-divider';
    palette.append(divider);

    const existingCrown = this.stage.actors.find((a) => a.kind === ACTOR.CROWN);
    const effectiveCrownParam: 0 | 1 = existingCrown
      ? existingCrown.param === 1
        ? 1
        : 0
      : this.crownParam;

    // Smart Actor Stamps (11 actors: Portal auto-pairs A/B, Decor folds Shroom/Flower, Tap-to-Cycle variants)
    for (const actorKind of STAMP_ACTORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'stamp-tool-btn';
      const isPortal = actorKind === ACTOR.PORTAL_A;
      const isDecor = actorKind === ACTOR.SHROOM;
      const isSpring = actorKind === ACTOR.SPRING;
      const isCrown = actorKind === ACTOR.CROWN;
      const isSwitch = actorKind === ACTOR.SWITCH;
      const isGate = actorKind === ACTOR.GATE;
      const isCritter = actorKind === ACTOR.CRITTER;

      const isSelected = isPortal
        ? this.stampTool.kind === 'actor' &&
          (this.stampTool.actor === ACTOR.PORTAL_A || this.stampTool.actor === ACTOR.PORTAL_B)
        : isDecor
          ? this.stampTool.kind === 'actor' &&
            (this.stampTool.actor === ACTOR.SHROOM || this.stampTool.actor === ACTOR.FLOWER)
          : this.stampTool.kind === 'actor' && this.stampTool.actor === actorKind;
      if (isSelected) btn.classList.add('is-selected');

      const label = isPortal
        ? t(this.lang, 'stampPortal')
        : isDecor
          ? t(this.lang, 'stampDecor')
          : t(this.lang, `actor_${actorKind}` as StringKey);
      btn.dataset.testid = `stamp-actor-${actorKind}`;
      btn.title = label;
      btn.setAttribute('aria-label', label);

      let displayActor: ActorKind = actorKind;
      let displayParam = 0;
      let badgeHtml = '';

      if (isPortal) {
        displayActor = this.resolveNextPortalKind();
      } else if (isDecor) {
        displayActor = this.decorKind;
        btn.dataset.decorKind = String(this.decorKind);
        badgeHtml = '<span class="stamp-badge" aria-hidden="true">◐</span>';
      } else if (isSpring) {
        displayParam = this.springParam;
        btn.dataset.stampParam = String(this.springParam);
        badgeHtml = `<span class="stamp-badge" aria-hidden="true">${springBadgeText(this.springParam)}</span>`;
      } else if (isCrown) {
        displayParam = effectiveCrownParam;
        btn.dataset.stampParam = String(effectiveCrownParam);
        if (effectiveCrownParam === 1) {
          badgeHtml = `<span class="stamp-badge stamp-badge-lock" aria-hidden="true">${getUiIconSvg('lock')}</span>`;
        }
      } else if (isSwitch) {
        displayParam = this.switchParam;
        btn.dataset.stampParam = String(this.switchParam);
        badgeHtml = `<span class="stamp-badge" aria-hidden="true">${switchBadgeText(this.switchParam)}</span>`;
      } else if (isGate) {
        displayParam = this.gateParam;
        btn.dataset.stampParam = String(this.gateParam);
        badgeHtml = `<span class="stamp-badge" aria-hidden="true">${gateBadgeText(this.gateParam)}</span>`;
      } else if (isCritter) {
        displayParam = this.critterParam;
        btn.dataset.stampParam = String(this.critterParam);
        badgeHtml = `<span class="stamp-badge" aria-hidden="true">${critterBadgeText(this.critterParam)}</span>`;
      }

      btn.innerHTML = getActorStampSvg(displayActor, displayParam) + badgeHtml;
      btn.addEventListener('click', () => {
        toySynth.play('uiPop');
        if (isPortal) {
          this.stampTool = { kind: 'actor', actor: this.resolveNextPortalKind() };
        } else if (isDecor) {
          if (isSelected) {
            this.decorKind = this.decorKind === ACTOR.SHROOM ? ACTOR.FLOWER : ACTOR.SHROOM;
          }
          this.stampTool = { kind: 'actor', actor: this.decorKind };
        } else if (isSpring) {
          if (isSelected) {
            this.springParam = nextSpringParam(this.springParam);
          }
          this.stampTool = { kind: 'actor', actor: ACTOR.SPRING, param: this.springParam };
        } else if (isCrown) {
          if (isSelected) {
            const nextParam: 0 | 1 = effectiveCrownParam === 1 ? 0 : 1;
            this.crownParam = nextParam;
            this.stampTool = { kind: 'actor', actor: ACTOR.CROWN, param: nextParam };
            if (existingCrown && !this.playLocked) {
              this.pushUndoSnapshot();
              this.clearStageLocked();
              existingCrown.param = nextParam;
              this.sim = createSim(this.stage);
            }
          } else {
            this.crownParam = effectiveCrownParam;
            this.stampTool = { kind: 'actor', actor: ACTOR.CROWN, param: effectiveCrownParam };
          }
        } else if (isSwitch) {
          if (isSelected) {
            this.switchParam = this.switchParam === 0 ? 1 : 0;
          }
          this.stampTool = { kind: 'actor', actor: ACTOR.SWITCH, param: this.switchParam };
        } else if (isGate) {
          if (isSelected) {
            this.gateParam = (((getGateSpan(this.gateParam) + 1) & 3) << 2) as 0 | 4 | 8 | 12;
          }
          this.stampTool = { kind: 'actor', actor: ACTOR.GATE, param: this.gateParam };
        } else if (isCritter) {
          if (isSelected) {
            this.critterParam = this.critterParam === 0 ? 1 : 0;
          }
          this.stampTool = { kind: 'actor', actor: ACTOR.CRITTER, param: this.critterParam };
        } else {
          this.stampTool = { kind: 'actor', actor: actorKind };
        }
        this.renderStampBar();
      });
      palette.append(btn);
    }

    // Pinned Right Controls: Theme & Snow Popover + Eraser + Undo (NO duplicate reset-btn!)
    const utils = document.createElement('div');
    utils.className = 'stamp-utils';

    const themeBtn = document.createElement('button');
    themeBtn.type = 'button';
    themeBtn.className = `stamp-tool-btn stamp-theme-btn ${this.themePopoverOpen ? 'is-selected' : ''}`;
    themeBtn.dataset.testid = 'theme-btn';
    const themeLabel = t(this.lang, `theme_${this.stage.themeId}` as StringKey);
    themeBtn.title = `${t(this.lang, 'themeTitle')}: ${themeLabel}`;
    themeBtn.setAttribute('aria-label', themeLabel);
    themeBtn.setAttribute('aria-haspopup', 'dialog');
    themeBtn.setAttribute('aria-expanded', String(this.themePopoverOpen));
    const activeThemeProfile = getThemeProfile(this.stage.themeId);
    themeBtn.innerHTML =
      `<span class="theme-swatch" style="background:${activeThemeProfile.swatch}"></span>` +
      (this.stage.themeId === THEME.WINTER
        ? `<span class="stamp-badge stamp-badge-winter" aria-hidden="true">${getUiIconSvg('snowflake')}</span>`
        : '');
    themeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toySynth.play('uiPop');
      if (this.themePopoverOpen) {
        this.closeThemePopover();
      } else {
        this.openThemePopover();
      }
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

    const redoBtn = document.createElement('button');
    redoBtn.type = 'button';
    redoBtn.className = 'toy-btn toy-btn-cream stamp-undo-btn';
    redoBtn.dataset.testid = 'redo-btn';
    redoBtn.disabled = this.redoStack.length === 0;
    redoBtn.title = t(this.lang, 'redo');
    redoBtn.setAttribute('aria-label', t(this.lang, 'redo'));
    redoBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('redo')}</span>`;
    redoBtn.addEventListener('click', () => this.handleRedo());

    // Overflow Scroll Chevron (shown automatically at narrow desktop e.g. 1024px when palette scrolls)
    const overflowBtn = document.createElement('button');
    overflowBtn.type = 'button';
    overflowBtn.className = 'stamp-overflow-btn is-hidden';
    overflowBtn.dataset.testid = 'stamp-overflow-btn';
    overflowBtn.title = t(this.lang, 'nextCard');
    overflowBtn.setAttribute('aria-label', t(this.lang, 'nextCard'));
    overflowBtn.innerHTML = getUiIconSvg('chevronRight');
    overflowBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      const maxScroll = palette.scrollWidth - palette.clientWidth;
      if (palette.scrollLeft >= maxScroll - 6) {
        palette.scrollTo({ left: 0, behavior: 'smooth' });
      } else {
        palette.scrollBy({ left: 196, behavior: 'smooth' });
      }
    });

    utils.append(themeBtn, eraserBtn, undoBtn, redoBtn);
    palette.addEventListener('scroll', () => this.updateStampPaletteFade(), { passive: true });
    this.stampBarEl.append(palette, overflowBtn, utils);
    this.renderStampVariantBar();
    window.requestAnimationFrame(() => this.updateStampPaletteFade());
  }

  private renderStampVariantBar(): void {
    this.stampVariantBarEl.innerHTML = '';
    if (this.mode !== 'edit' || this.phonePocket) {
      this.stampVariantBarEl.classList.add('is-hidden');
      return;
    }

    interface VariantChoice {
      label: string;
      svg: string;
      badge?: string;
      selected: boolean;
      testId: string;
      onSelect: () => void;
    }

    const choices: VariantChoice[] = [];

    if (
      this.stampTool.kind === 'tile' &&
      (this.stampTool.tile === TILE.MOVER_H || this.stampTool.tile === TILE.MOVER_V)
    ) {
      choices.push(
        {
          label: t(this.lang, 'tile_4'),
          svg: getTileStampSvg(TILE.MOVER_H),
          badge: '↔',
          selected: this.moverAxis === 'h',
          testId: 'stamp-variant-mover-h',
          onSelect: () => {
            this.moverAxis = 'h';
            this.stampTool = { kind: 'tile', tile: TILE.MOVER_H };
          },
        },
        {
          label: t(this.lang, 'tile_5'),
          svg: getTileStampSvg(TILE.MOVER_V),
          badge: '↕',
          selected: this.moverAxis === 'v',
          testId: 'stamp-variant-mover-v',
          onSelect: () => {
            this.moverAxis = 'v';
            this.stampTool = { kind: 'tile', tile: TILE.MOVER_V };
          },
        },
      );
    } else if (this.stampTool.kind === 'actor') {
      const actor = this.stampTool.actor;
      if (actor === ACTOR.SPRING) {
        const dirs: Array<{ p: 0 | 1 | 2; txt: string }> = [
          { p: 0, txt: '↑' },
          { p: 1, txt: '↗' },
          { p: 2, txt: '↖' },
        ];
        for (const d of dirs) {
          choices.push({
            label: `${t(this.lang, 'actor_2')} ${d.txt}`,
            svg: getActorStampSvg(ACTOR.SPRING, d.p),
            badge: d.txt,
            selected: this.springParam === d.p,
            testId: `stamp-variant-spring-${d.p}`,
            onSelect: () => {
              this.springParam = d.p;
              this.stampTool = { kind: 'actor', actor: ACTOR.SPRING, param: d.p };
            },
          });
        }
      } else if (actor === ACTOR.CROWN) {
        const existingCrown = this.stage.actors.find((a) => a.kind === ACTOR.CROWN);
        const effParam: 0 | 1 = existingCrown
          ? existingCrown.param === 1
            ? 1
            : 0
          : this.crownParam;
        const crownOpts: Array<{ p: 0 | 1; icon?: string; label: string }> = [
          { p: 0, label: t(this.lang, 'actor_4') },
          { p: 1, icon: '★', label: t(this.lang, 'trigger_9') },
        ];
        for (const opt of crownOpts) {
          choices.push({
            label: opt.label,
            svg: getActorStampSvg(ACTOR.CROWN, opt.p),
            badge: opt.icon,
            selected: effParam === opt.p,
            testId: `stamp-variant-crown-${opt.p}`,
            onSelect: () => {
              this.crownParam = opt.p;
              this.stampTool = { kind: 'actor', actor: ACTOR.CROWN, param: opt.p };
              if (existingCrown && !this.playLocked && existingCrown.param !== opt.p) {
                this.pushUndoSnapshot();
                this.clearStageLocked();
                existingCrown.param = opt.p;
                this.stageOrigin = 'custom';
                this.persistDraft();
                this.sim = createSim(this.stage);
                this.editDirty = true;
              }
            },
          });
        }
      } else if (actor === ACTOR.SWITCH) {
        const swOpts: Array<{ p: 0 | 1; txt: string }> = [
          { p: 0, txt: '⇄' },
          { p: 1, txt: '↓' },
        ];
        for (const opt of swOpts) {
          choices.push({
            label: `${t(this.lang, 'actor_10')} ${opt.txt}`,
            svg: getActorStampSvg(ACTOR.SWITCH, opt.p),
            badge: opt.txt,
            selected: this.switchParam === opt.p,
            testId: `stamp-variant-switch-${opt.p}`,
            onSelect: () => {
              this.switchParam = opt.p;
              this.stampTool = { kind: 'actor', actor: ACTOR.SWITCH, param: opt.p };
            },
          });
        }
      } else if (actor === ACTOR.GATE) {
        const gateOpts: Array<{ p: 0 | 4 | 8 | 12; txt: string }> = [
          { p: 0, txt: '1×1' },
          { p: 4, txt: '1×2' },
          { p: 8, txt: '2×1' },
          { p: 12, txt: '3×1' },
        ];
        for (const opt of gateOpts) {
          choices.push({
            label: `${t(this.lang, 'actor_11')} ${opt.txt}`,
            svg: getActorStampSvg(ACTOR.GATE, opt.p),
            badge: opt.txt,
            selected: this.gateParam === opt.p,
            testId: `stamp-variant-gate-${opt.p}`,
            onSelect: () => {
              this.gateParam = opt.p;
              this.stampTool = { kind: 'actor', actor: ACTOR.GATE, param: opt.p };
            },
          });
        }
      } else if (actor === ACTOR.CRITTER) {
        const critOpts: Array<{ p: 0 | 1; txt: string }> = [
          { p: 0, txt: '›' },
          { p: 1, txt: '»' },
        ];
        for (const opt of critOpts) {
          choices.push({
            label: `${t(this.lang, 'actor_12')} ${opt.txt}`,
            svg: getActorStampSvg(ACTOR.CRITTER, opt.p),
            badge: opt.txt,
            selected: this.critterParam === opt.p,
            testId: `stamp-variant-critter-${opt.p}`,
            onSelect: () => {
              this.critterParam = opt.p;
              this.stampTool = { kind: 'actor', actor: ACTOR.CRITTER, param: opt.p };
            },
          });
        }
      } else if (actor === ACTOR.SHROOM || actor === ACTOR.FLOWER) {
        choices.push(
          {
            label: t(this.lang, 'actor_8'),
            svg: getActorStampSvg(ACTOR.SHROOM, 0),
            selected: this.decorKind === ACTOR.SHROOM,
            testId: 'stamp-variant-decor-shroom',
            onSelect: () => {
              this.decorKind = ACTOR.SHROOM;
              this.stampTool = { kind: 'actor', actor: ACTOR.SHROOM };
            },
          },
          {
            label: t(this.lang, 'actor_9'),
            svg: getActorStampSvg(ACTOR.FLOWER, 0),
            selected: this.decorKind === ACTOR.FLOWER,
            testId: 'stamp-variant-decor-flower',
            onSelect: () => {
              this.decorKind = ACTOR.FLOWER;
              this.stampTool = { kind: 'actor', actor: ACTOR.FLOWER };
            },
          },
        );
      }
    }

    if (choices.length === 0) {
      this.stampVariantBarEl.classList.add('is-hidden');
      return;
    }

    this.stampVariantBarEl.classList.remove('is-hidden');
    for (const choice of choices) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `stamp-variant-opt ${choice.selected ? 'is-selected' : ''}`;
      btn.dataset.testid = choice.testId;
      btn.title = choice.label;
      btn.setAttribute('aria-label', choice.label);
      btn.setAttribute('aria-pressed', String(choice.selected));
      btn.innerHTML =
        choice.svg + (choice.badge ? `<span>${choice.badge}</span>` : '');
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        toySynth.play('uiPop');
        choice.onSelect();
        this.editDirty = true;
        this.renderStampBar();
      });
      this.stampVariantBarEl.append(btn);
    }
  }

  private updateStampPaletteFade(): void {
    const palette = this.stampBarEl.querySelector<HTMLElement>('.stamp-palette');
    const overflowBtn = this.stampBarEl.querySelector<HTMLButtonElement>(
      '[data-testid="stamp-overflow-btn"]',
    );
    if (!palette) return;
    // Measure natural overflow without the chevron consuming 54px (prevents resize-up hysteresis lock-in)
    overflowBtn?.classList.add('is-hidden');
    const naturalOverflow = palette.scrollWidth - palette.clientWidth;
    if (naturalOverflow <= 2) {
      palette.classList.remove('has-fade-left', 'has-fade-right');
      return;
    }
    if (overflowBtn) {
      overflowBtn.classList.remove('is-hidden');
    }
    const maxScroll = palette.scrollWidth - palette.clientWidth;
    const atEnd = palette.scrollLeft >= maxScroll - 6;
    palette.classList.toggle('has-fade-left', palette.scrollLeft > 4);
    palette.classList.toggle('has-fade-right', !atEnd);
    if (overflowBtn) {
      overflowBtn.innerHTML = getUiIconSvg(atEnd ? 'chevronLeft' : 'chevronRight');
    }
  }

  private openThemePopover(): void {
    this.ruleRack.closePicker();
    this.closeInputPopover();
    this.themePopoverOpen = true;
    if (!this.themePopoverEl) {
      const pop = document.createElement('div');
      pop.className = 'theme-popover';
      pop.dataset.testid = 'theme-popover';
      pop.setAttribute('role', 'dialog');
      document.body.append(pop);
      this.themePopoverEl = pop;
    }
    this.renderThemePopoverContent();
    this.positionThemePopover();
    this.syncThemeButtonAria();
  }

  private closeThemePopover(): void {
    if (!this.themePopoverOpen && !this.themePopoverEl) return;
    this.themePopoverOpen = false;
    if (this.themePopoverEl) {
      this.themePopoverEl.remove();
      this.themePopoverEl = null;
    }
    this.syncThemeButtonAria();
  }

  private syncThemeButtonAria(): void {
    const btn = this.stampBarEl.querySelector<HTMLButtonElement>('[data-testid="theme-btn"]');
    if (!btn) return;
    btn.setAttribute('aria-expanded', String(this.themePopoverOpen));
    btn.classList.toggle('is-selected', this.themePopoverOpen);
  }

  private renderThemePopoverContent(): void {
    if (!this.themePopoverEl) return;
    const pop = this.themePopoverEl;
    pop.setAttribute('aria-label', t(this.lang, 'themeTitle'));
    pop.innerHTML = '';

    const grid = document.createElement('div');
    grid.className = 'theme-popover-grid';
    grid.setAttribute('role', 'group');

    for (const id of THEME_IDS) {
      const prof = getThemeProfile(id);
      const label = t(this.lang, `theme_${id}` as StringKey);
      const active = this.stage.themeId === id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `theme-opt-btn ${active ? 'is-selected' : ''} ${id === THEME.WINTER ? 'is-winter-opt' : ''}`;
      btn.dataset.testid = `theme-opt-${id}`;
      btn.setAttribute('aria-pressed', String(active));
      btn.innerHTML =
        `<span class="theme-opt-swatch" style="background:${prof.swatch}">${
          id === THEME.WINTER ? `<span class="theme-opt-flake">${getUiIconSvg('snowflake')}</span>` : ''
        }</span>` +
        `<span class="theme-opt-label">${label}</span>`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        toySynth.play('uiPop');
        if (this.stage.themeId !== id) {
          this.pushUndoSnapshot();
          this.clearStageLocked();
          this.stage.themeId = id;
          this.stageOrigin = 'custom';
          this.persistDraft();
          this.renderer.invalidateStaticCache();
          this.editDirty = true;
          this.syncStageTheme();
          this.renderStampBar();
        }
        this.renderThemePopoverContent();
        this.positionThemePopover();
      });
      grid.append(btn);
    }

    // Local Calm / Snow On-Off toggle chip (device-local preference, zero QR wire overhead)
    const snowBtn = document.createElement('button');
    snowBtn.type = 'button';
    snowBtn.className = `toy-btn toy-btn-cream theme-snow-toggle ${this.snowEnabled ? 'is-snow-on' : ''}`;
    snowBtn.dataset.testid = 'snow-toggle-btn';
    snowBtn.setAttribute('aria-pressed', String(this.snowEnabled));
    snowBtn.innerHTML =
      `<span class="btn-icon">${getUiIconSvg('snowflake')}</span>` +
      `<span class="btn-label">${t(this.lang, this.snowEnabled ? 'snowOn' : 'snowOff')}</span>`;
    snowBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toySynth.play('uiPop');
      this.snowEnabled = !this.snowEnabled;
      saveSnowEnabled(this.snowEnabled);
      this.editDirty = true;
      this.renderThemePopoverContent();
    });

    // Safe Undoable Blank Flat Floor builder starter
    const blankBtn = document.createElement('button');
    blankBtn.type = 'button';
    blankBtn.className = 'toy-btn toy-btn-cream theme-snow-toggle blank-stage-btn';
    blankBtn.dataset.testid = 'blank-stage-btn';
    blankBtn.innerHTML =
      `<span class="btn-icon">${getUiIconSvg('blankFloor')}</span>` +
      `<span class="btn-label">${t(this.lang, 'blankStage')}</span>`;
    blankBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handleBlankFlatFloor();
    });

    pop.append(grid, snowBtn, blankBtn);
  }

  private handleBlankFlatFloor(): void {
    if (this.playLocked) return;
    toySynth.play('uiPop');
    this.pushUndoSnapshot();
    const tiles = new Uint8Array(TILE_COUNT);
    for (let gx = 0; gx < GRID_W; gx++) {
      tiles[tileIndex(gx, 8)] = TILE.GRASS;
      tiles[tileIndex(gx, 9)] = TILE.DIRT;
    }
    const actors: ActorSpawn[] = [
      { kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 },
      { kind: ACTOR.CROWN, gx: 13, gy: 7, param: 0 },
    ];
    if (this.stage.twoPlayer) {
      actors.push({ kind: ACTOR.FROG2, gx: 3, gy: 7, param: 0 });
    }
    this.stage = {
      version: SCHEMA_VERSION,
      themeId: this.stage.themeId,
      iconId: this.stage.iconId,
      titleId: 7, // 'My Card'
      twoPlayer: this.stage.twoPlayer,
      seed: ((this.stage.seed + 31) & 0xffff) || 1,
      tiles,
      actors,
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.CROWN,
          action: RULE_ACTION.CONFETTI_WIN,
          enabled: true,
        },
      ],
    };
    this.activeStarterIdx = -1;
    this.activePackIdx = -1;
    this.stageOrigin = 'custom';
    this.ghostTrail = [];
    this.persistDraft();
    this.renderer.invalidateStaticCache();
    this.closeThemePopover();
    this.resetSim();
    this.syncControlsState();
    this.renderAllChrome();
  }

  private positionThemePopover(): void {
    if (!this.themePopoverEl) return;
    const anchor = this.stampBarEl.querySelector<HTMLElement>('[data-testid="theme-btn"]');
    const pRect = this.themePopoverEl.getBoundingClientRect();
    const margin = 12;

    if (!anchor) {
      this.themePopoverEl.style.left = `${margin}px`;
      this.themePopoverEl.style.top = '136px';
      return;
    }

    const aRect = anchor.getBoundingClientRect();
    let left = aRect.right - pRect.width;
    left = Math.max(margin, Math.min(window.innerWidth - pRect.width - margin, left));

    let top = aRect.bottom + 8;
    if (top + pRect.height > window.innerHeight - margin) {
      top = Math.max(margin, aRect.top - pRect.height - 8);
    }

    this.themePopoverEl.style.left = `${Math.round(left)}px`;
    this.themePopoverEl.style.top = `${Math.round(top)}px`;
  }

  private renderDockRuleStrip(): void {
    this.dockRuleStripEl.innerHTML = '';
    this.dockRuleIcons = [];
    this.lastDockGlowMask = 0;

    const iconsWrap = document.createElement('div');
    iconsWrap.className = 'dock-rule-icons';

    const maxCount = Math.min(this.stage.rules.length, DOCK_MAX_RULE_ICONS);
    for (let i = 0; i < maxCount; i++) {
      const rule = this.stage.rules[i];
      if (!rule) continue;
      if (this.phonePocket) {
        const badge = document.createElement('span');
        badge.className = `dock-rule-icon ${rule.enabled ? '' : 'is-muted'}`;
        badge.dataset.testid = `dock-rule-icon-${i}`;
        badge.setAttribute('aria-hidden', 'true');
        badge.innerHTML = getTriggerSvg(rule.trigger);
        this.dockRuleIcons.push(badge);
        iconsWrap.append(badge);
      } else {
        const badgeBtn = document.createElement('button');
        badgeBtn.type = 'button';
        badgeBtn.className = `dock-rule-icon ${rule.enabled ? '' : 'is-muted'}`;
        badgeBtn.dataset.testid = `dock-rule-icon-${i}`;
        badgeBtn.title = t(this.lang, `trigger_${rule.trigger}` as StringKey);
        badgeBtn.setAttribute('aria-label', t(this.lang, `trigger_${rule.trigger}` as StringKey));
        badgeBtn.innerHTML = getTriggerSvg(rule.trigger);
        badgeBtn.addEventListener('click', () => {
          toySynth.play('uiPop');
          this.dismissRuleHint();
          this.dockRulesExpanded = true;
          this.syncControlsState();
          this.ruleRack.focusRuleIndex(i);
        });
        this.dockRuleIcons.push(badgeBtn);
        iconsWrap.append(badgeBtn);
      }
    }

    if (this.phonePocket) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `pocket-rule-strip-btn ${this.pocketRulesOpen ? 'is-active' : ''}`;
      pill.dataset.testid = 'pocket-rule-strip';
      pill.setAttribute('aria-haspopup', 'dialog');
      pill.setAttribute('aria-expanded', String(this.pocketRulesOpen));
      pill.title = t(this.lang, 'pocketRulesTitle');

      const titleEl = document.createElement('span');
      titleEl.className = 'pocket-stage-title';
      titleEl.dataset.testid = 'pocket-stage-title';
      titleEl.textContent = formatCardTitle(this.lang, this.stage.iconId, this.stage.titleId);

      pill.append(titleEl, iconsWrap);
      pill.addEventListener('click', (e) => {
        e.stopPropagation();
        toySynth.play('uiPop');
        if (this.pocketRulesOpen) {
          this.closePocketRules();
        } else {
          this.openPocketRules();
        }
      });

      this.dockRuleStripEl.append(pill);
      return;
    }

    const expandBtn = document.createElement('button');
    expandBtn.type = 'button';
    expandBtn.className = 'toy-btn toy-btn-cream dock-expand-btn';
    expandBtn.dataset.testid = 'dock-expand-rules-btn';
    expandBtn.title = t(this.lang, 'showRules');
    expandBtn.setAttribute('aria-label', t(this.lang, 'showRules'));
    expandBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('chevronUp')}</span>`;
    expandBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.dismissRuleHint();
      this.dockRulesExpanded = true;
      this.syncControlsState();
    });

    this.dockRuleStripEl.append(iconsWrap, expandBtn);
  }

  private syncDockGlow(activeRuleGlow: Uint8Array): void {
    let mask = 0;
    for (let i = 0; i < this.dockRuleIcons.length; i++) {
      if ((activeRuleGlow[i] ?? 0) > 0) mask |= 1 << i;
    }
    if (mask !== this.lastDockGlowMask) {
      this.lastDockGlowMask = mask;
      for (let i = 0; i < this.dockRuleIcons.length; i++) {
        const icon = this.dockRuleIcons[i];
        if (icon) {
          icon.classList.toggle('is-glowing', (mask & (1 << i)) !== 0);
        }
      }
    }
    if (this.phonePocket && this.phoneOrientation === 'portrait') {
      const firing = (activeRuleGlow[this.pocketLiveRuleIdx] ?? 0) > 0;
      if (firing !== this.lastPocketRuleFiring) {
        this.lastPocketRuleFiring = firing;
        this.pocketLiveRuleEl.classList.toggle('is-firing', firing);
      }
    }
  }

  private updatePocketLiveRule(ruleIndex: number, force = false): void {
    const count = this.stage.rules.length;
    if (count === 0) {
      this.pocketLiveRuleEl.classList.add('is-hidden');
      this.lastPocketRuleKey = '';
      return;
    }
    this.pocketLiveRuleEl.classList.remove('is-hidden');
    const safeIdx = ruleIndex >= 0 && ruleIndex < count ? ruleIndex : 0;
    this.pocketLiveRuleIdx = safeIdx;
    const rule = this.stage.rules[safeIdx];
    if (!rule) return;
    const key = `${this.lang}:${safeIdx}:${rule.subject}:${rule.trigger}:${rule.action}:${rule.enabled ? 1 : 0}`;
    if (!force && key === this.lastPocketRuleKey) return;
    this.lastPocketRuleKey = key;

    this.pocketLiveSubEl.innerHTML =
      `${getSubjectSvg(rule.subject)}<span class="pocket-live-label">${t(this.lang, `subject_${rule.subject}` as StringKey)}</span>`;
    this.pocketLiveTrigEl.innerHTML =
      `${getTriggerSvg(rule.trigger)}<span class="pocket-live-label">${t(this.lang, `trigger_${rule.trigger}` as StringKey)}</span>`;
    this.pocketLiveActEl.innerHTML =
      `${getActionSvg(rule.action)}<span class="pocket-live-label">${t(this.lang, `action_${rule.action}` as StringKey)}</span>`;
  }

  private openInputPopover(): void {
    this.ruleRack.closePicker();
    this.inputPopoverOpen = true;
    if (!this.inputPopoverEl) {
      const pop = document.createElement('div');
      pop.className = 'input-popover';
      pop.dataset.testid = 'input-popover';
      pop.setAttribute('role', 'dialog');
      document.body.append(pop);
      this.inputPopoverEl = pop;
    }
    this.renderInputPopoverContent();
    this.positionInputPopover();
    this.syncTouchToggleButtonAria();
  }

  private closeInputPopover(): void {
    if (!this.inputPopoverOpen && !this.inputPopoverEl) return;
    this.inputPopoverOpen = false;
    if (this.inputPopoverEl) {
      this.inputPopoverEl.remove();
      this.inputPopoverEl = null;
    }
    this.syncTouchToggleButtonAria();
  }

  private syncTouchToggleButtonAria(): void {
    const btn = this.topBarEl.querySelector<HTMLButtonElement>('[data-testid="touch-toggle-btn"]');
    if (!btn) return;
    btn.setAttribute('aria-expanded', String(this.inputPopoverOpen));
    btn.classList.toggle('is-active', this.inputPopoverOpen);
  }

  private renderInputPopoverContent(): void {
    if (!this.inputPopoverEl) return;
    const pop = this.inputPopoverEl;
    pop.setAttribute('aria-label', t(this.lang, 'inputTitle'));
    pop.innerHTML = '';

    const gp = this.input.getGamepadStatus(
      this.stage.twoPlayer,
      this.touchControls.isEnabled(),
    );

    const sourceInfo = (src: PlayerInputSource | 'idle'): { icon: 'gamepad' | 'touchHand' | 'keyboard'; label: string } => {
      if (src === 'gamepad') return { icon: 'gamepad', label: t(this.lang, 'srcPad') };
      if (src === 'touch') return { icon: 'touchHand', label: t(this.lang, 'srcTouch') };
      return { icon: 'keyboard', label: t(this.lang, 'srcKeys') };
    };

    // Row 1: Live P1 / P2 Input Source Status Pills
    const statusRow = document.createElement('div');
    statusRow.className = 'input-status-row';

    const p1Src: PlayerInputSource = gp.p1Source;
    const p1Meta = sourceInfo(p1Src);
    const p1Pill = document.createElement('div');
    p1Pill.className = 'input-status-pill';
    p1Pill.dataset.testid = 'input-status-p1';
    p1Pill.dataset.source = p1Src;
    p1Pill.innerHTML =
      `<span class="coop-dot coop-dot-p1"></span>` +
      `<span class="input-status-ic">${getUiIconSvg(p1Meta.icon)}</span>` +
      `<span class="input-status-txt">P1 · ${p1Meta.label}</span>`;

    const p2Src: PlayerInputSource | 'idle' = this.stage.twoPlayer ? gp.p2Source : 'idle';
    const p2Meta = sourceInfo(p2Src);
    const p2Pill = document.createElement('div');
    p2Pill.className = `input-status-pill ${this.stage.twoPlayer ? '' : 'is-dimmed'}`;
    p2Pill.dataset.testid = 'input-status-p2';
    p2Pill.dataset.source = p2Src;
    p2Pill.innerHTML =
      `<span class="coop-dot coop-dot-p2"></span>` +
      `<span class="input-status-ic">${getUiIconSvg(p2Meta.icon)}</span>` +
      `<span class="input-status-txt">P2 · ${p2Meta.label}</span>`;

    statusRow.append(p1Pill, p2Pill);

    // Row 2: Touch Mode Segmented Control (Auto / Touch / Off)
    const segRow = document.createElement('div');
    segRow.className = 'input-seg';
    const currentPref = this.touchControls.getPref();
    const prefs: Array<{ pref: TouchPref; testId: string; key: StringKey }> = [
      { pref: 'auto', testId: 'touch-pref-auto', key: 'touchAuto' },
      { pref: 'on', testId: 'touch-pref-on', key: 'touchOn' },
      { pref: 'off', testId: 'touch-pref-off', key: 'touchOff' },
    ];
    for (const item of prefs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const active = currentPref === item.pref;
      btn.className = `input-seg-btn ${active ? 'is-selected' : ''}`;
      btn.dataset.testid = item.testId;
      btn.setAttribute('aria-pressed', String(active));
      btn.textContent = t(this.lang, item.key);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        toySynth.play('uiPop');
        this.touchControls.setPref(item.pref);
        if (!this.touchControls.isEnabled()) {
          this.input.clearP1TouchOverride();
        }
        if (item.pref === 'on' || item.pref === 'off') {
          this.dockRulesExpanded = false;
        }
        this.syncControlsState();
        this.renderTopBar();
        this.renderCoopHud();
        this.renderInputPopoverContent();
        this.positionInputPopover();
      });
      segRow.append(btn);
    }

    // Row 3: P2 Mirror Toggle
    const mirrored = this.touchControls.getP2Mirrored();
    const mirrorBtn = document.createElement('button');
    mirrorBtn.type = 'button';
    mirrorBtn.className = `toy-btn toy-btn-cream input-mirror-btn ${mirrored ? 'is-mirrored' : ''}`;
    mirrorBtn.dataset.testid = 'p2-mirror-toggle';
    mirrorBtn.setAttribute('aria-pressed', String(mirrored));
    mirrorBtn.innerHTML =
      `<span class="input-mirror-label">${t(this.lang, 'p2Mirror')}</span>` +
      `<span class="input-mirror-badge" aria-hidden="true">${mirrored ? '▲ ◀ ▶' : '◀ ▶ ▲'}</span>`;
    mirrorBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toySynth.play('uiPop');
      this.touchControls.setP2Mirrored(!mirrored);
      this.renderInputPopoverContent();
    });

    // Row 4: Relocated Session Play-Lock (1-tap lock ON, 2s-hold guard to unlock)
    const lockBtn = document.createElement('button');
    lockBtn.type = 'button';
    lockBtn.className = `toy-btn toy-btn-cream input-lock-btn ${this.playLocked ? 'is-play-locked' : ''}`;
    lockBtn.dataset.testid = 'input-play-lock-btn';
    lockBtn.dataset.playLocked = String(this.playLocked);
    lockBtn.setAttribute('aria-pressed', String(this.playLocked));
    const lockLabel = this.playLocked
      ? t(this.lang, 'holdToUnlock')
      : t(this.lang, 'buildLock');
    lockBtn.innerHTML =
      `<span class="btn-icon">${getUiIconSvg(this.playLocked ? 'lock' : 'unlock')}</span>` +
      `<span class="input-mirror-label">${lockLabel}</span>` +
      `<span class="input-mirror-badge" aria-hidden="true">${this.playLocked ? 'ON' : 'OFF'}</span>`;
    lockBtn.addEventListener('contextmenu', (e) => e.preventDefault());
    lockBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (this.playLocked) {
        this.startLockHold(lockBtn, e.pointerId);
      }
    });
    const endPopoverLockHold = (e: PointerEvent): void => {
      if (this.lockHoldPointerId !== null && e.pointerId !== this.lockHoldPointerId) return;
      this.cancelLockHold(lockBtn);
    };
    lockBtn.addEventListener('pointerup', endPopoverLockHold);
    lockBtn.addEventListener('pointercancel', endPopoverLockHold);
    lockBtn.addEventListener('pointerleave', endPopoverLockHold);
    lockBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.lockHoldCompleted) {
        this.lockHoldCompleted = false;
        return;
      }
      if (!this.playLocked) {
        this.togglePlayLock();
        return;
      }
      toySynth.play('uiPop');
      lockBtn.classList.remove('is-lock-wiggling');
      void lockBtn.offsetWidth;
      lockBtn.classList.add('is-lock-wiggling');
    });

    pop.append(statusRow, segRow, mirrorBtn, lockBtn);
  }

  private positionInputPopover(): void {
    if (!this.inputPopoverEl) return;
    const anchor = this.topBarEl.querySelector<HTMLElement>('[data-testid="touch-toggle-btn"]');
    const pRect = this.inputPopoverEl.getBoundingClientRect();
    const margin = 12;

    if (!anchor) {
      this.inputPopoverEl.style.left = `${margin}px`;
      this.inputPopoverEl.style.top = '72px';
      return;
    }

    const aRect = anchor.getBoundingClientRect();
    let left = aRect.right - pRect.width;
    left = Math.max(margin, Math.min(window.innerWidth - pRect.width - margin, left));

    let top = aRect.bottom + 8;
    if (top + pRect.height > window.innerHeight - margin) {
      top = Math.max(margin, aRect.top - pRect.height - 8);
    }

    this.inputPopoverEl.style.left = `${Math.round(left)}px`;
    this.inputPopoverEl.style.top = `${Math.round(top)}px`;
  }

  private openPocketMenu(): void {
    this.closePocketRules();
    this.pocketMenuOpen = true;
    if (!this.pocketMenuEl) {
      const pop = document.createElement('div');
      pop.className = 'pocket-menu-popover';
      pop.dataset.testid = 'pocket-menu-popover';
      pop.setAttribute('role', 'dialog');
      document.body.append(pop);
      this.pocketMenuEl = pop;
    }
    this.renderPocketMenuContent();
    this.positionPocketMenu();
    this.syncPocketMenuButtonAria();
  }

  private closePocketMenu(): void {
    if (!this.pocketMenuOpen && !this.pocketMenuEl) return;
    this.pocketMenuOpen = false;
    if (this.pocketMenuEl) {
      this.pocketMenuEl.remove();
      this.pocketMenuEl = null;
    }
    this.syncPocketMenuButtonAria();
  }

  private syncPocketMenuButtonAria(): void {
    const btn = this.topBarEl.querySelector<HTMLButtonElement>('[data-testid="pocket-menu-btn"]');
    if (!btn) return;
    btn.setAttribute('aria-expanded', String(this.pocketMenuOpen));
    btn.classList.toggle('is-active', this.pocketMenuOpen);
  }

  private renderPocketMenuContent(): void {
    if (!this.pocketMenuEl) return;
    const pop = this.pocketMenuEl;
    pop.setAttribute('aria-label', t(this.lang, 'pocketMenu'));
    pop.innerHTML = '';

    // Header: Stage title + Close button
    const header = document.createElement('div');
    header.className = 'pocket-popover-header';

    const title = document.createElement('span');
    title.className = 'pocket-popover-title';
    title.textContent = formatCardTitle(this.lang, this.stage.iconId, this.stage.titleId);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toy-btn toy-btn-cream icon-toy-btn';
    closeBtn.dataset.testid = 'pocket-menu-close';
    closeBtn.title = t(this.lang, 'close');
    closeBtn.setAttribute('aria-label', t(this.lang, 'close'));
    closeBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('close')}</span>`;
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toySynth.play('uiPop');
      this.closePocketMenu();
    });
    header.append(title, closeBtn);

    // Row 1: Active Collection Levels OR 3 Quick Starters + Surprise Remix Dice
    const starterRow = document.createElement('div');
    starterRow.className = 'pocket-starter-row';
    if (this.activeCollection) {
      const col = this.activeCollection;
      for (let i = 0; i < col.stages.length; i += 1) {
        const btn = document.createElement('button');
        btn.type = 'button';
        const isCurrent = i === col.index;
        const isBeaten = Boolean(col.beaten[i]);
        btn.className = `toy-btn toy-btn-cream collection-level-pill ${isCurrent ? 'is-col-active' : ''} ${isBeaten ? 'is-col-beaten' : ''}`;
        btn.dataset.testid = `collection-level-${i}`;
        btn.innerHTML = isBeaten
          ? `<span class="col-pill-num">${i + 1}</span><span class="col-pill-check">${getUiIconSvg('checkOk')}</span>`
          : `<span class="col-pill-num">${i + 1}</span>`;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.closePocketMenu();
          this.loadCollectionLevel(i);
        });
        starterRow.append(btn);
      }
      if (!this.playLocked) {
        const exitBtn = document.createElement('button');
        exitBtn.type = 'button';
        exitBtn.className = 'toy-btn toy-btn-cream collection-exit-btn';
        exitBtn.dataset.testid = 'collection-exit-btn';
        exitBtn.title = t(this.lang, 'exitStack');
        exitBtn.setAttribute('aria-label', t(this.lang, 'exitStack'));
        exitBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('close')}</span>`;
        exitBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.closePocketMenu();
          this.exitCollectionRun();
        });
        starterRow.append(exitBtn);
      }
    } else {
      const starterTriggers = [0, 3, 5] as const;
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
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.closePocketMenu();
          this.selectStarter(i);
        });
        starterRow.append(btn);
      }

      const remixBtn = document.createElement('button');
      remixBtn.type = 'button';
      remixBtn.className = 'toy-btn toy-btn-amber remix-btn';
      remixBtn.dataset.testid = 'pocket-remix-btn';
      remixBtn.title = t(this.lang, 'remix');
      remixBtn.setAttribute('aria-label', t(this.lang, 'remix'));
      remixBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('dice')}</span>`;
      remixBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closePocketMenu();
        this.handleSurpriseRemix();
      });
      starterRow.append(remixBtn);
    }

    // Row 2: View Rules + EN/DE + Sound Mute
    const utilRow = document.createElement('div');
    utilRow.className = 'pocket-util-row';

    const rulesBtn = document.createElement('button');
    rulesBtn.type = 'button';
    rulesBtn.className = 'toy-btn toy-btn-cream pocket-rules-trigger-btn';
    rulesBtn.dataset.testid = 'pocket-rules-btn';
    rulesBtn.innerHTML =
      `<span class="btn-icon">${getTriggerSvg(this.stage.rules[0]?.trigger ?? 0)}</span>` +
      `<span class="btn-label">${t(this.lang, 'pocketRulesTitle')}</span>`;
    rulesBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toySynth.play('uiPop');
      this.closePocketMenu();
      this.openPocketRules();
    });

    const langBtn = document.createElement('button');
    langBtn.type = 'button';
    langBtn.className = 'toy-btn toy-btn-cream lang-btn';
    langBtn.dataset.testid = 'lang-btn';
    langBtn.setAttribute('aria-label', this.lang === 'en' ? 'Deutsch' : 'English');
    langBtn.textContent = this.lang.toUpperCase();
    langBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toySynth.play('uiPop');
      this.toggleLang();
    });

    const muted = toySynth.isMuted();
    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = `toy-btn toy-btn-cream icon-toy-btn ${muted ? 'is-muted-ctrl' : ''}`;
    muteBtn.dataset.testid = 'mute-btn';
    muteBtn.title = t(this.lang, muted ? 'unmute' : 'mute');
    muteBtn.setAttribute('aria-label', t(this.lang, muted ? 'unmute' : 'mute'));
    muteBtn.setAttribute('aria-pressed', String(muted));
    muteBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg(muted ? 'soundOff' : 'soundOn')}</span>`;
    muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.clearAudioHint();
      const nextMuted = toySynth.toggleMute();
      if (!nextMuted) toySynth.play('uiPop');
      this.renderPocketMenuContent();
    });

    utilRow.append(rulesBtn, langBtn, muteBtn);

    if (isFullscreenSupported()) {
      const fsActive = isFullscreenActive();
      const fsBtn = document.createElement('button');
      fsBtn.type = 'button';
      fsBtn.className = `toy-btn toy-btn-cream icon-toy-btn ${fsActive ? 'is-active' : ''}`;
      fsBtn.dataset.testid = 'pocket-fullscreen-btn';
      const fsLabel = t(this.lang, fsActive ? 'exitFullscreen' : 'fullscreen');
      fsBtn.title = fsLabel;
      fsBtn.setAttribute('aria-label', fsLabel);
      fsBtn.setAttribute('aria-pressed', String(fsActive));
      fsBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg(fsActive ? 'fullscreenExit' : 'fullscreen')}</span>`;
      fsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toySynth.play('uiPop');
        this.closePocketMenu();
        void toggleFullscreen().then(() => this.renderCornerDock());
      });
      utilRow.append(fsBtn);
    }

    const aboutBtn = document.createElement('button');
    aboutBtn.type = 'button';
    aboutBtn.className = 'toy-btn toy-btn-cream icon-toy-btn';
    aboutBtn.dataset.testid = 'pocket-about-btn';
    aboutBtn.title = t(this.lang, 'aboutParents');
    aboutBtn.setAttribute('aria-label', t(this.lang, 'aboutParents'));
    aboutBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('info')}</span>`;
    aboutBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openAboutModal();
    });
    utilRow.append(aboutBtn);

    // Row 3: Calm non-blocking "Build & print on tablet or laptop" badge
    const studioNote = document.createElement('div');
    studioNote.className = 'pocket-studio-note';
    studioNote.dataset.testid = 'pocket-studio-note';
    studioNote.innerHTML =
      `<span class="pocket-studio-note-ic">${getUiIconSvg('tablet')}</span>` +
      `<span class="pocket-studio-note-text">${t(this.lang, 'tabletStudioHint')}</span>`;

    // Row 3: Optional platform-aware Install Helper in Pocket Menu (auto-hidden in standalone)
    const installState = installPromptController.getState();
    if (!installState.standalone && installState.bannerKind !== null) {
      const installBtn = document.createElement('button');
      installBtn.type = 'button';
      installBtn.className = 'toy-btn toy-btn-cream pocket-install-btn';
      installBtn.dataset.testid = 'pocket-install-btn';
      const label =
        installState.bannerKind === 'in-app'
          ? t(this.lang, 'installInAppHint')
          : t(this.lang, 'installApp');
      installBtn.innerHTML =
        `<span class="btn-icon">${getUiIconSvg(installState.bannerKind === 'in-app' ? 'externalLink' : 'install')}</span>` +
        `<span class="btn-label">${label}</span>`;
      installBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toySynth.play('uiPop');
        this.closePocketMenu();
        this.handleInstallHelperClick(installState.bannerKind);
      });
      pop.append(header, starterRow, utilRow, installBtn, studioNote);
      return;
    }

    pop.append(header, starterRow, utilRow, studioNote);
  }

  private positionPocketMenu(): void {
    if (!this.pocketMenuEl) return;
    const anchor = this.topBarEl.querySelector<HTMLElement>('[data-testid="pocket-menu-btn"]');
    const pRect = this.pocketMenuEl.getBoundingClientRect();
    const vv = this.getLiveViewportBox();
    const margin = 10;

    let left = vv.left + margin;
    let top = vv.top + 66;
    if (anchor) {
      const aRect = anchor.getBoundingClientRect();
      left = Math.max(
        vv.left + margin,
        Math.min(vv.left + vv.width - pRect.width - margin, aRect.left),
      );
      top = aRect.bottom + 8;
      if (top + pRect.height > vv.top + vv.height - margin) {
        top = Math.max(vv.top + margin, vv.top + vv.height - pRect.height - margin);
      }
    }

    this.pocketMenuEl.style.left = `${Math.round(left)}px`;
    this.pocketMenuEl.style.top = `${Math.round(top)}px`;
  }

  private openPocketRules(): void {
    this.closePocketMenu();
    this.pocketRulesOpen = true;
    if (!this.pocketRulesEl) {
      const pop = document.createElement('div');
      pop.className = 'pocket-rules-popover';
      pop.dataset.testid = 'pocket-rules-popover';
      pop.setAttribute('role', 'dialog');
      document.body.append(pop);
      this.pocketRulesEl = pop;
    }
    this.renderPocketRulesContent();
    this.positionPocketRules();
    this.syncPocketRuleStripAria();
  }

  private closePocketRules(): void {
    if (!this.pocketRulesOpen && !this.pocketRulesEl) return;
    this.pocketRulesOpen = false;
    if (this.pocketRulesEl) {
      this.pocketRulesEl.remove();
      this.pocketRulesEl = null;
    }
    this.syncPocketRuleStripAria();
  }

  private syncPocketRuleStripAria(): void {
    const btn = this.dockRuleStripEl.querySelector<HTMLButtonElement>('[data-testid="pocket-rule-strip"]');
    if (!btn) return;
    btn.setAttribute('aria-expanded', String(this.pocketRulesOpen));
    btn.classList.toggle('is-active', this.pocketRulesOpen);
  }

  private renderPocketRulesContent(): void {
    if (!this.pocketRulesEl) return;
    const pop = this.pocketRulesEl;
    pop.setAttribute('aria-label', t(this.lang, 'pocketRulesTitle'));
    pop.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'pocket-popover-header';

    const title = document.createElement('span');
    title.className = 'pocket-popover-title';
    title.textContent = t(this.lang, 'pocketRulesTitle');

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toy-btn toy-btn-cream icon-toy-btn';
    closeBtn.dataset.testid = 'pocket-rules-close';
    closeBtn.title = t(this.lang, 'close');
    closeBtn.setAttribute('aria-label', t(this.lang, 'close'));
    closeBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('close')}</span>`;
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toySynth.play('uiPop');
      this.closePocketRules();
    });
    header.append(title, closeBtn);

    const list = document.createElement('div');
    list.className = 'pocket-rules-list';

    for (let i = 0; i < this.stage.rules.length; i++) {
      const rule = this.stage.rules[i];
      if (!rule) continue;
      const row = document.createElement('div');
      row.className = `pocket-rule-row ${rule.enabled ? '' : 'is-muted'}`;
      row.innerHTML =
        `<span class="pocket-rule-slot">${getSubjectSvg(rule.subject)}<span class="pocket-rule-lbl">${t(this.lang, `subject_${rule.subject}` as StringKey)}</span></span>` +
        `<span class="pocket-rule-op">+</span>` +
        `<span class="pocket-rule-slot">${getTriggerSvg(rule.trigger)}<span class="pocket-rule-lbl">${t(this.lang, `trigger_${rule.trigger}` as StringKey)}</span></span>` +
        `<span class="pocket-rule-op">→</span>` +
        `<span class="pocket-rule-slot">${getActionSvg(rule.action)}<span class="pocket-rule-lbl">${t(this.lang, `action_${rule.action}` as StringKey)}</span></span>`;
      list.append(row);
    }

    const studioNote = document.createElement('div');
    studioNote.className = 'pocket-studio-note';
    studioNote.innerHTML =
      `<span class="pocket-studio-note-ic">${getUiIconSvg('tablet')}</span>` +
      `<span class="pocket-studio-note-text">${t(this.lang, 'tabletStudioHint')}</span>`;

    pop.append(header, list, studioNote);
  }

  private positionPocketRules(): void {
    if (!this.pocketRulesEl) return;
    const pRect = this.pocketRulesEl.getBoundingClientRect();
    const vv = this.getLiveViewportBox();
    const margin = 10;
    const left = Math.max(
      vv.left + margin,
      Math.round(vv.left + (vv.width - pRect.width) / 2),
    );
    const top = Math.max(
      vv.top + margin,
      Math.round(vv.top + (vv.height - pRect.height) / 2),
    );
    this.pocketRulesEl.style.left = `${left}px`;
    this.pocketRulesEl.style.top = `${top}px`;
  }

  private startLockHold(stampBtn: HTMLButtonElement, pointerId: number): void {
    this.cancelLockHold(stampBtn);
    this.lockHoldCompleted = false;
    this.lockHoldPointerId = pointerId;

    this.lockRevealTimer = window.setTimeout(() => {
      this.lockRevealTimer = null;
      stampBtn.classList.add('is-lock-holding');
    }, PLAY_LOCK_REVEAL_MS);

    this.lockHoldTimer = window.setTimeout(() => {
      this.lockHoldTimer = null;
      this.lockHoldCompleted = true;
      this.cancelLockHold(stampBtn);
      this.togglePlayLock();
    }, PLAY_LOCK_HOLD_MS);
  }

  private cancelLockHold(stampBtn?: HTMLButtonElement): void {
    if (this.lockRevealTimer !== null) {
      window.clearTimeout(this.lockRevealTimer);
      this.lockRevealTimer = null;
    }
    if (this.lockHoldTimer !== null) {
      window.clearTimeout(this.lockHoldTimer);
      this.lockHoldTimer = null;
    }
    this.lockHoldPointerId = null;
    if (stampBtn) {
      stampBtn.classList.remove('is-lock-holding');
    } else {
      const btn = this.inputPopoverEl?.querySelector<HTMLElement>('[data-testid="input-play-lock-btn"]');
      btn?.classList.remove('is-lock-holding');
    }
  }

  private clearStageLocked(): void {
    if (!this.playLocked) {
      delete this.stage.locked;
    }
  }

  private setPlayLocked(next: boolean, playSound = false): void {
    this.playLocked = next;
    if (playSound) {
      toySynth.play(this.playLocked ? 'scanOk' : 'uiPop');
    }
    if (this.playLocked && this.mode === 'edit') {
      this.mode = 'play';
      this.hoverCell = null;
      this.isPainting = false;
      this.activePaintPointerId = null;
      this.lastPaintedCell = null;
      this.activeStrokePortal = null;
      this.resetSim();
    }
    if (this.playLocked) {
      this.dismissScanSaveToast();
    }
    this.ruleRack.setLocked(this.playLocked);
    this.cardBoxModal.setLocked(this.playLocked);
    this.qrModal.setLocked(this.playLocked);
    this.aboutModal.setLocked(this.playLocked);
  }

  private togglePlayLock(): void {
    this.setPlayLocked(!this.playLocked, true);
    this.syncControlsState();
    this.renderAllChrome();
  }

  private triggerMuteAudioHint(): void {
    if (toySynth.isMuted()) return;
    if (this.audioHintTimer !== null) {
      window.clearTimeout(this.audioHintTimer);
    }
    const wasActive = this.audioHintActive;
    this.audioHintActive = true;
    if (!wasActive) {
      const muteBtn = this.topBarEl.querySelector<HTMLButtonElement>('[data-testid="mute-btn"]');
      if (muteBtn) {
        muteBtn.classList.add('is-audio-hint');
        muteBtn.title = t(this.lang, 'tapForSound');
      }
    }
    this.audioHintTimer = window.setTimeout(() => {
      this.clearAudioHint();
    }, 2200);
  }

  private clearAudioHint(): void {
    if (this.audioHintTimer !== null) {
      window.clearTimeout(this.audioHintTimer);
      this.audioHintTimer = null;
    }
    if (!this.audioHintActive) return;
    this.audioHintActive = false;
    const muteBtn = this.topBarEl.querySelector<HTMLButtonElement>('[data-testid="mute-btn"]');
    if (muteBtn) {
      muteBtn.classList.remove('is-audio-hint');
      muteBtn.title = t(this.lang, toySynth.isMuted() ? 'unmute' : 'mute');
    }
  }

  private renderCoopHud(): void {
    const hideKeyboardHud =
      this.phonePocket ||
      this.touchControls.isDockVisible() ||
      this.touchControls.isEnabled() ||
      this.lastGamepadAnyActive;
    const show =
      this.stage.twoPlayer &&
      this.mode === 'play' &&
      !this.isAnyModalOpen() &&
      !hideKeyboardHud &&
      this.sim.status !== 'won';
    this.coopHudEl.classList.toggle('is-hidden', !show);
    this.p1PillEl.innerHTML = `<span class="coop-dot coop-dot-p1"></span><span>${t(this.lang, 'p1Controls')}</span>`;
    this.p2PillEl.innerHTML = `<span class="coop-dot coop-dot-p2"></span><span>${t(this.lang, 'p2Controls')}</span>`;
    const flags = this.input.getMovementFlags();
    this.p1PillEl.classList.toggle('is-faded', flags.p1Moved);
    this.p2PillEl.classList.toggle('is-faded', flags.p2Moved);
  }

  private renderStarHudPill(): void {
    const total = this.sim.coinsTotal;
    const collected = this.sim.coinsCollected;
    const show =
      this.mode === 'play' &&
      !this.isAnyModalOpen() &&
      total > 0 &&
      this.sim.status !== 'won';
    const key = `${show ? 1 : 0}:${collected}/${total}`;
    if (key === this.lastStarHudKey) return;
    this.lastStarHudKey = key;
    this.starHudPillEl.classList.toggle('is-hidden', !show);
    if (!show) return;
    const allGot = collected >= total;
    this.starHudPillEl.classList.toggle('is-all-stars', allGot);
    this.starHudPillEl.innerHTML = `${getTriggerSvg(RULE_TRIGGER.STAR)}<span>${collected}/${total}</span>`;
  }

  private renderDesktopKeyHint(): void {
    const hideKeyboardHud =
      this.phonePocket ||
      this.touchControls.isDockVisible() ||
      this.touchControls.isEnabled() ||
      this.lastGamepadAnyActive;
    const show =
      !this.stage.twoPlayer &&
      this.mode === 'play' &&
      !this.isAnyModalOpen() &&
      !hideKeyboardHud &&
      this.sim.status !== 'won';
    this.desktopKeyHintEl.classList.toggle('is-hidden', !show);
    if (!show) return;
    const flags = this.input.getMovementFlags();
    this.desktopKeyHintEl.classList.toggle('is-faded', flags.p1Moved);
    this.desktopKeyHintEl.innerHTML =
      `<kbd>◀</kbd><kbd>▶</kbd><kbd>▲</kbd><span>${t(this.lang, 'keyHintMove')}</span>`;
  }

  private recordWinSeals(): void {
    const allStars = this.sim.coinsTotal > 0 && this.sim.coinsCollected >= this.sim.coinsTotal;
    if (this.activePackIdx >= 0 && this.activePackIdx < STARTER_PACK.length) {
      studioState.recordStarterWin(this.activePackIdx, allStars);
    }
    const enc = encodeStage(this.stage);
    if (enc.ok) {
      studioState.recordStageWin(enc.qrText, {
        allStars,
        creatorVerified: this.stageOrigin === 'custom',
      });
    }
    const col = this.activeCollection;
    if (col) {
      const starSlots = this.sim.coinsTotal > 0 ? Math.min(5, this.sim.coinsTotal) : 3;
      const earnedCount =
        this.sim.coinsTotal > 0 ? Math.min(starSlots, this.sim.coinsCollected) : starSlots;
      col.beaten[col.index] = true;
      col.starsEarned[col.index] = Math.max(col.starsEarned[col.index] ?? 0, earnedCount);
      col.starsPossible[col.index] = starSlots;
      if (col.cardKeys.length >= 2) {
        const totalEarned = col.starsEarned.reduce((acc, v) => acc + v, 0);
        const totalPossible = col.starsPossible.reduce((acc, v) => acc + v, 0);
        studioState.recordPackProgress(col.cardKeys, {
          beatenCount: col.beaten.filter(Boolean).length,
          totalCount: col.stages.length,
          starsEarned: totalEarned,
          starsPossible: totalPossible,
        });
      }
      this.renderTopBar();
    }
  }

  private findNextCollectionIndex(col: ActiveCollectionRun): number {
    const len = col.stages.length;
    for (let step = 1; step <= len; step += 1) {
      const candidate = (col.index + step) % len;
      if (!col.beaten[candidate]) {
        return candidate;
      }
    }
    return (col.index + 1) % len;
  }

  private renderWinOverlay(): void {
    const won = this.sim.status === 'won' && this.mode === 'play';
    this.winOverlayEl.classList.toggle('is-hidden', !won);
    if (!won) return;

    const col = this.activeCollection;
    const colFinished = col !== null && col.beaten.every(Boolean);

    this.winOverlayEl.innerHTML = '';
    const card = document.createElement('div');
    card.className = `win-pill ${colFinished ? 'is-collection-finale' : ''}`;

    const icon = document.createElement('span');
    icon.className = 'win-pill-icon';
    icon.innerHTML = getTriggerSvg(1); // Glowing Crown

    const text = document.createElement('span');
    text.className = 'win-pill-text';
    text.textContent = colFinished ? t(this.lang, 'stackComplete') : t(this.lang, 'winBanner');

    // Collection Progress Chip (e.g., "2 / 4") when playing inside a collection
    let colBadge: HTMLSpanElement | null = null;
    if (col) {
      colBadge = document.createElement('span');
      colBadge.className = 'win-collection-badge';
      colBadge.dataset.testid = 'win-collection-badge';
      if (colFinished) {
        const totalEarned = col.starsEarned.reduce((acc, v) => acc + v, 0);
        const totalPossible = col.starsPossible.reduce((acc, v) => acc + v, 0);
        colBadge.textContent =
          totalPossible > 0
            ? `${col.beaten.filter(Boolean).length}/${col.stages.length} · ★ ${totalEarned}/${totalPossible}`
            : `${col.beaten.filter(Boolean).length}/${col.stages.length}`;
      } else {
        colBadge.textContent = `${col.index + 1} / ${col.stages.length}`;
      }
    }

    // Win Banner Stars (★ ★ ☆)
    const starsWrap = document.createElement('div');
    starsWrap.className = 'win-stars';
    starsWrap.dataset.testid = 'win-stars';
    const starSlots = this.sim.coinsTotal > 0 ? Math.min(5, this.sim.coinsTotal) : 3;
    const earnedCount =
      this.sim.coinsTotal > 0 ? Math.min(starSlots, this.sim.coinsCollected) : starSlots;
    starsWrap.dataset.earned = String(earnedCount);
    starsWrap.dataset.total = String(starSlots);
    const starSvg = getTriggerSvg(RULE_TRIGGER.STAR);
    for (let i = 0; i < starSlots; i++) {
      const s = document.createElement('span');
      s.className = `win-star ${i < earnedCount ? 'is-earned' : ''}`;
      s.innerHTML = starSvg;
      starsWrap.append(s);
    }

    const actions = document.createElement('div');
    actions.className = 'win-actions-row';

    if (col && colFinished) {
      const replayPackBtn = document.createElement('button');
      replayPackBtn.type = 'button';
      replayPackBtn.className = 'toy-btn toy-btn-emerald win-replay-btn';
      replayPackBtn.dataset.testid = 'win-replay-pack-btn';
      replayPackBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('reset')}</span><span class="btn-label">${t(this.lang, 'playStackAgain')}</span>`;
      replayPackBtn.addEventListener('click', () => {
        toySynth.play('cardFlip');
        this.startCollectionRun(col.stages, { id: col.id, iconId: col.iconId, titleId: col.titleId });
      });
      actions.append(replayPackBtn);

      if (!this.playLocked) {
        const exitPackBtn = document.createElement('button');
        exitPackBtn.type = 'button';
        exitPackBtn.className = 'toy-btn toy-btn-cream win-exit-pack-btn';
        exitPackBtn.dataset.testid = 'win-exit-pack-btn';
        exitPackBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('close')}</span><span class="btn-label">${t(this.lang, 'exitStack')}</span>`;
        exitPackBtn.addEventListener('click', () => {
          this.exitCollectionRun();
        });
        actions.append(exitPackBtn);
      }
    } else {
      const replayBtn = document.createElement('button');
      replayBtn.type = 'button';
      replayBtn.className = 'toy-btn toy-btn-emerald win-replay-btn';
      replayBtn.dataset.testid = 'win-replay-btn';
      replayBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('reset')}</span><span class="btn-label">${t(this.lang, 'playAgain')}</span>`;
      replayBtn.addEventListener('click', () => {
        toySynth.play('uiPop');
        this.resetSim();
      });
      actions.append(replayBtn);

      // For unsaved custom creations on desktop/tablet (outside a collection), offer 1-tap Save & Build
      if (!col && this.stageOrigin === 'custom' && !this.playLocked && !this.phonePocket) {
        const enc = encodeStage(this.stage);
        const alreadySaved = enc.ok && cardBox.hasQrText(enc.qrText);
        if (!alreadySaved) {
          const saveBtn = document.createElement('button');
          saveBtn.type = 'button';
          saveBtn.className = 'toy-btn toy-btn-amber win-save-btn';
          saveBtn.dataset.testid = 'win-save-btn';
          saveBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('save')}</span><span class="btn-label">${t(this.lang, 'saveCard')}</span>`;
          saveBtn.addEventListener('click', () => {
            const res = cardBox.saveCard(this.stage, 'created');
            if (res.ok) {
              toySynth.play('scanOk');
              this.showNoticeToast(t(this.lang, 'savedOk'));
            } else {
              toySynth.play('scanErr');
              if (res.code === 'DECK_FULL') {
                this.showNoticeToast(t(this.lang, 'deckFullWarn'));
              }
            }
            this.renderWinOverlay();
          });
          actions.append(saveBtn);
        }

        const buildBtn = document.createElement('button');
        buildBtn.type = 'button';
        buildBtn.className = 'toy-btn toy-btn-craft win-build-btn';
        buildBtn.dataset.testid = 'win-build-btn';
        buildBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('build')}</span><span class="btn-label">${t(this.lang, 'edit')}</span>`;
        buildBtn.addEventListener('click', () => {
          toySynth.play('uiPop');
          this.enterEditMode();
        });
        actions.append(buildBtn);
      }

      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'toy-btn toy-btn-cobalt win-next-btn';
      nextBtn.dataset.testid = 'win-next-btn';
      const nextColIdx = col ? this.findNextCollectionIndex(col) : 0;
      const nextLabel = col
        ? `${t(this.lang, 'nextCard')} (${nextColIdx + 1}/${col.stages.length})`
        : t(this.lang, 'nextCard');
      nextBtn.innerHTML = `<span class="btn-label">${nextLabel}</span><span class="btn-icon">${getUiIconSvg('chevronRight')}</span>`;
      nextBtn.addEventListener('click', () => {
        toySynth.play('cardFlip');
        this.advanceToNextCard();
      });
      actions.append(nextBtn);
    }

    if (colBadge) {
      card.append(icon, text, colBadge, starsWrap, actions);
    } else {
      card.append(icon, text, starsWrap, actions);
    }
    this.winOverlayEl.append(card);
  }

  private findNextMatchingPackIndex(
    startIdx: number,
    endExclusive: number,
    currentIdx: number,
    wantTwoPlayer: boolean,
  ): number | null {
    const count = endExclusive - startIdx;
    if (count <= 0) return null;
    for (let step = 1; step <= count; step += 1) {
      const candidate = startIdx + ((currentIdx - startIdx + step) % count);
      const st = STARTER_PACK[candidate];
      if (st && st.twoPlayer === wantTwoPlayer && candidate !== currentIdx) {
        return candidate;
      }
    }
    return null;
  }

  private advanceToNextCard(): void {
    const col = this.activeCollection;
    if (col) {
      const nextIdx = this.findNextCollectionIndex(col);
      this.loadCollectionLevel(nextIdx);
      return;
    }

    const wantTwoPlayer = this.stage.twoPlayer;

    // Inside Winter Special: stay in Winter matching player count (or across full Starter Pack if only 1 Winter map matches, e.g. 2P)
    if (this.activePackIdx >= WINTER_STARTER_START_INDEX && this.activePackIdx < STARTER_PACK.length) {
      const nextWinter = this.findNextMatchingPackIndex(
        WINTER_STARTER_START_INDEX,
        STARTER_PACK.length,
        this.activePackIdx,
        wantTwoPlayer,
      );
      if (nextWinter !== null) {
        this.loadPackStarter(nextWinter);
        return;
      }
      const nextAny = this.findNextMatchingPackIndex(
        0,
        STARTER_PACK.length,
        this.activePackIdx,
        wantTwoPlayer,
      );
      if (nextAny !== null) {
        this.loadPackStarter(nextAny);
        return;
      }
    }

    if (this.activePackIdx >= 0 && this.activePackIdx < STARTER_PACK.length) {
      const nextMatching = this.findNextMatchingPackIndex(
        0,
        STARTER_PACK.length,
        this.activePackIdx,
        wantTwoPlayer,
      );
      if (nextMatching !== null) {
        this.loadPackStarter(nextMatching);
        return;
      }
    }

    // Custom / remixed stage: roll another matching-player-count map for effortless couch flow
    if (this.stageOrigin === 'custom') {
      this.handleSurpriseRemix();
      return;
    }

    this.cycleDeckCard(1);
  }

  private startCollectionRun(
    stages: readonly StageData[],
    opts?: { id?: string | null; iconId?: IconId; titleId?: TitleId; startIndex?: number },
  ): void {
    if (stages.length === 0) return;
    const cloned = stages.map((st) => cloneStage(st));
    const cardKeys: string[] = [];
    for (const st of cloned) {
      const enc = encodeStage(st);
      if (enc.ok) cardKeys.push(enc.qrText);
    }
    const startIdx =
      opts?.startIndex !== undefined &&
      Number.isInteger(opts.startIndex) &&
      opts.startIndex >= 0 &&
      opts.startIndex < cloned.length
        ? opts.startIndex
        : 0;
    const iconId = opts?.iconId ?? cloned[0]!.iconId;
    const titleId = opts?.titleId ?? iconId;
    this.activeCollection = {
      id: opts?.id ?? null,
      iconId,
      titleId,
      stages: cloned,
      cardKeys,
      index: startIdx,
      beaten: cloned.map(() => false),
      starsEarned: cloned.map(() => 0),
      starsPossible: cloned.map(() => 0),
    };
    this.loadCollectionLevel(startIdx, false);
  }

  private loadCollectionLevel(index: number, playSfx = true): void {
    const col = this.activeCollection;
    if (!col || index < 0 || index >= col.stages.length) return;
    if (playSfx) {
      toySynth.play('cardFlip');
    }
    this.pushUndoSnapshot();
    col.index = index;
    this.activeStarterIdx = -1;
    this.activePackIdx = -1;
    this.stageOrigin = 'imported';
    this.ghostTrail = [];
    this.stage = cloneStage(col.stages[index]!);
    this.mode = 'play';
    this.dockRulesExpanded = false;
    this.ruleRack.closePicker();
    this.dismissScanSaveToast();
    this.persistDraft();
    this.renderer.invalidateStaticCache();
    this.syncStageTheme();
    this.resetSim();
    this.syncControlsState();
    this.renderAllChrome();
  }

  private exitCollectionRun(): void {
    if (!this.activeCollection) return;
    toySynth.play('uiPop');
    this.activeCollection = null;
    this.renderTopBar();
    this.renderWinOverlay();
    this.syncControlsState();
  }

  private loadPackStarter(packIdx: number): void {
    this.pushUndoSnapshot();
    this.activePackIdx = packIdx;
    this.activeStarterIdx = packIdx < STARTER_STAGES.length ? packIdx : -1;
    this.stageOrigin = 'starter';
    this.ghostTrail = [];
    this.stage = getStarterPackStage(packIdx);
    this.mode = 'play';
    this.dockRulesExpanded = false;
    this.ruleRack.closePicker();
    this.dismissScanSaveToast();
    this.persistDraft();
    this.renderer.invalidateStaticCache();
    this.syncStageTheme();
    this.resetSim();
    this.syncControlsState();
    this.renderAllChrome();
  }

  private showScanSaveToast(stage: StageData): void {
    this.dismissScanSaveToast();
    this.scanToastStage = stage;
    this.scanToastPack = null;
    this.renderScanSaveToast();
    this.scanToastTimer = window.setTimeout(() => {
      this.scanToastTimer = null;
      this.scanToastStage = null;
      this.scanToastPack = null;
      this.renderScanSaveToast();
    }, 8000);
  }

  private showPackSaveToast(pack: PackData): void {
    this.dismissScanSaveToast();
    this.scanToastStage = null;
    this.scanToastPack = {
      version: pack.version,
      iconId: pack.iconId,
      titleId: pack.titleId,
      stages: pack.stages.map((s) => cloneStage(s)),
    };
    this.renderScanSaveToast();
    this.scanToastTimer = window.setTimeout(() => {
      this.scanToastTimer = null;
      this.scanToastStage = null;
      this.scanToastPack = null;
      this.renderScanSaveToast();
    }, 9000);
  }

  private dismissScanSaveToast(): void {
    if (this.scanToastTimer !== null) {
      window.clearTimeout(this.scanToastTimer);
      this.scanToastTimer = null;
    }
    this.scanToastStage = null;
    this.scanToastPack = null;
    this.renderScanSaveToast();
  }

  private renderScanSaveToast(): void {
    const stage = this.scanToastStage;
    const pack = this.scanToastPack;
    const hidden = (!stage && !pack) || (this.sim.status === 'won' && this.mode === 'play');
    this.scanSaveToastEl.classList.toggle('is-hidden', hidden);
    this.scanSaveToastEl.innerHTML = '';
    if (hidden) return;

    const ic = document.createElement('span');
    ic.className = 'scan-toast-ic';
    ic.innerHTML = getUiIconSvg('checkOk');

    const text = document.createElement('span');
    text.className = 'scan-toast-text';
    text.textContent = pack ? t(this.lang, 'packScanned') : t(this.lang, 'scanSuccess');

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'toy-btn toy-btn-emerald scan-save-btn';

    if (pack) {
      saveBtn.dataset.testid = 'scan-save-pack-btn';
      saveBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('save')}</span><span class="btn-label">${t(this.lang, 'savePackToBox')}</span>`;
      saveBtn.addEventListener('click', () => {
        const res = collectionStore.saveCollection(pack.stages, pack.iconId, pack.titleId);
        if (res.ok) {
          toySynth.play('scanOk');
          this.showNoticeToast(t(this.lang, 'stackSaved'));
        } else {
          toySynth.play('scanErr');
          if (res.code === 'COLLECTIONS_FULL') {
            this.showNoticeToast(t(this.lang, 'stackFullWarn'));
          }
        }
        this.dismissScanSaveToast();
        this.renderTopBar();
      });
    } else if (stage) {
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
    }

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
    if (/#PBP?1(?::|%3A)/i.test(hash)) {
      return hash;
    }
    const pathname = window.location.pathname ?? '';
    if (/\/PBP?1(?::|%3A)/i.test(pathname)) {
      return pathname;
    }
    return null;
  }

  private tryImportFromLocation(isBoot: boolean): void {
    const raw = this.extractRawHashOrPathPayload();
    if (!raw) return;

    const res = decodeAnyQrPayload(raw);
    clearLocationHashSafely();

    if (res.ok) {
      if (res.kind === 'pack') {
        this.handleImportPack(res.pack, res.qrText, isBoot);
        return;
      }
      if (!isBoot) {
        this.pushUndoSnapshot();
        toySynth.play('scanOk');
      }
      this.stage = cloneStage(res.stage);
      this.activeStarterIdx = -1;
      this.activePackIdx = -1;
      this.mode = 'play';
      this.ruleRack.closePicker();
      this.dismissHashErrorToast();
      if (this.stage.locked === true) {
        this.setPlayLocked(true);
      }
      this.syncStageTheme();
      this.resetSim();
      this.syncControlsState();
      if (!isBoot) {
        this.renderAllChrome();
      }
      if (!this.playLocked && !cardBox.hasQrText(res.qrText)) {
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

  private showNoticeToast(text: string): void {
    this.dismissNoticeToast();
    this.noticeText = text;
    this.renderNoticeToast();
    this.noticeTimer = window.setTimeout(() => {
      this.noticeTimer = null;
      this.noticeText = '';
      this.renderNoticeToast();
    }, 2600);
  }

  private dismissNoticeToast(): void {
    if (this.noticeTimer !== null) {
      window.clearTimeout(this.noticeTimer);
      this.noticeTimer = null;
    }
    this.noticeText = '';
    this.renderNoticeToast();
  }

  private renderNoticeToast(): void {
    this.noticeToastEl.classList.toggle('is-hidden', !this.noticeText);
    this.noticeToastEl.textContent = this.noticeText;
    this.renderRuleHint();
  }

  private showPlayUndoToast(): void {
    if (this.playLocked || this.mode !== 'play' || this.undoStack.length === 0) return;
    this.dismissPlayUndoToast();
    this.playUndoVisible = true;
    this.renderPlayUndoToast();
    this.playUndoTimer = window.setTimeout(() => {
      this.playUndoTimer = null;
      this.playUndoVisible = false;
      this.renderPlayUndoToast();
    }, PLAY_UNDO_TOAST_MS);
  }

  private dismissPlayUndoToast(): void {
    if (this.playUndoTimer !== null) {
      window.clearTimeout(this.playUndoTimer);
      this.playUndoTimer = null;
    }
    this.playUndoVisible = false;
    this.renderPlayUndoToast();
  }

  private renderPlayUndoToast(): void {
    const show =
      this.playUndoVisible &&
      this.mode === 'play' &&
      !this.playLocked &&
      this.undoStack.length > 0 &&
      this.sim.status !== 'won';
    this.playUndoToastEl.classList.toggle('is-hidden', !show);
    this.playUndoToastEl.innerHTML = '';
    if (!show) {
      this.renderRuleHint();
      return;
    }

    const text = document.createElement('span');
    text.textContent = t(this.lang, 'stageChanged');

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'toy-btn toy-btn-amber';
    undoBtn.dataset.testid = 'play-undo-btn';
    undoBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('undo')}</span><span class="btn-label">${t(this.lang, 'undo')}</span>`;
    undoBtn.addEventListener('click', () => {
      this.dismissPlayUndoToast();
      this.handleUndo();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toy-btn toy-btn-cream icon-toy-btn';
    closeBtn.title = t(this.lang, 'close');
    closeBtn.setAttribute('aria-label', t(this.lang, 'close'));
    closeBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('close')}</span>`;
    closeBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.dismissPlayUndoToast();
    });

    this.playUndoToastEl.append(text, undoBtn, closeBtn);
    this.renderRuleHint();
  }

  private renderSwUpdateToast(): void {
    this.swUpdateToastEl.classList.toggle('is-hidden', !this.swUpdateReady);
    this.swUpdateToastEl.innerHTML = '';
    if (!this.swUpdateReady) {
      this.renderRuleHint();
      return;
    }

    const text = document.createElement('span');
    text.className = 'sw-update-text';
    text.textContent = t(this.lang, 'updateReady');

    const reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.className = 'toy-btn toy-btn-emerald sw-update-reload-btn';
    reloadBtn.dataset.testid = 'sw-update-reload-btn';
    reloadBtn.textContent = t(this.lang, 'tapToRefresh');
    reloadBtn.addEventListener('click', () => {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        void navigator.serviceWorker
          .getRegistration()
          .then((reg) => {
            if (reg?.waiting) {
              let reloaded = false;
              navigator.serviceWorker.addEventListener(
                'controllerchange',
                () => {
                  if (!reloaded) {
                    reloaded = true;
                    window.location.reload();
                  }
                },
                { once: true },
              );
              reg.waiting.postMessage({ type: 'SKIP_WAITING' });
              window.setTimeout(() => {
                if (!reloaded) window.location.reload();
              }, 350);
              return;
            }
            window.location.reload();
          })
          .catch(() => {
            window.location.reload();
          });
      } else {
        window.location.reload();
      }
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toy-btn toy-btn-cream scan-save-dismiss';
    closeBtn.title = t(this.lang, 'close');
    closeBtn.setAttribute('aria-label', t(this.lang, 'close'));
    closeBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('close')}</span>`;
    closeBtn.addEventListener('click', () => {
      this.swUpdateReady = false;
      this.renderSwUpdateToast();
    });

    this.swUpdateToastEl.append(text, reloadBtn, closeBtn);
    this.renderRuleHint();
  }

  private renderCornerDock(): void {
    this.cornerDockEl.innerHTML = '';

    // In Edit mode, keep the stage corner completely clear so kids can paint every corner tile.
    // On Phone Landscape, controls live inside Pocket Menu for 0px stage occlusion.
    const hideDock =
      this.mode === 'edit' || (this.phonePocket && this.phoneOrientation === 'landscape');
    if (hideDock) {
      this.cornerDockEl.classList.add('is-hidden');
      this.closeInstallPopover();
      return;
    }

    // Subtle, non-spammy Install Helper (auto-hidden in standalone mode or after dismissal)
    const installState = installPromptController.getState();
    if (!installState.standalone && installState.bannerKind !== null) {
      const kind = installState.bannerKind;
      const instBtn = document.createElement('button');
      instBtn.type = 'button';
      instBtn.className = `corner-dock-btn corner-dock-install ${this.installPopoverOpen ? 'is-active' : ''}`;
      instBtn.dataset.testid = kind === 'in-app' ? 'install-inapp-btn' : 'install-app-btn';
      const label =
        kind === 'in-app' ? t(this.lang, 'installInAppHint') : t(this.lang, 'installApp');
      instBtn.title = label;
      instBtn.setAttribute('aria-label', label);
      instBtn.innerHTML =
        `<span class="corner-dock-ic">${getUiIconSvg(kind === 'in-app' ? 'externalLink' : 'install')}</span>` +
        `<span class="corner-dock-lbl">${label}</span>`;
      instBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toySynth.play('uiPop');
        this.handleInstallHelperClick(kind);
      });
      this.cornerDockEl.append(instBtn);
    }

    if (isFullscreenSupported()) {
      const fsActive = isFullscreenActive();
      const fsBtn = document.createElement('button');
      fsBtn.type = 'button';
      fsBtn.className = `corner-dock-btn ${fsActive ? 'is-active' : ''}`;
      fsBtn.dataset.testid = 'fullscreen-btn';
      const fsLabel = t(this.lang, fsActive ? 'exitFullscreen' : 'fullscreen');
      fsBtn.title = fsLabel;
      fsBtn.setAttribute('aria-label', fsLabel);
      fsBtn.setAttribute('aria-pressed', String(fsActive));
      fsBtn.innerHTML = `<span class="corner-dock-ic">${getUiIconSvg(fsActive ? 'fullscreenExit' : 'fullscreen')}</span>`;
      fsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toySynth.play('uiPop');
        void toggleFullscreen().then(() => this.renderCornerDock());
      });
      this.cornerDockEl.append(fsBtn);
    }

    // Unobtrusive corner About / Parents info button
    const aboutBtn = document.createElement('button');
    aboutBtn.type = 'button';
    aboutBtn.className = 'corner-dock-btn';
    aboutBtn.dataset.testid = 'about-btn';
    const aboutLabel = t(this.lang, 'aboutParents');
    aboutBtn.title = aboutLabel;
    aboutBtn.setAttribute('aria-label', aboutLabel);
    aboutBtn.innerHTML = `<span class="corner-dock-ic">${getUiIconSvg('info')}</span>`;
    aboutBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openAboutModal();
    });
    this.cornerDockEl.append(aboutBtn);

    this.cornerDockEl.classList.toggle('is-hidden', this.cornerDockEl.childElementCount === 0);
  }

  private handleInstallHelperClick(kind: InstallHelperKind): void {
    if (kind === 'chromium') {
      void installPromptController.triggerChromiumInstall();
      return;
    }
    if (kind === 'ios-safari' || kind === 'in-app') {
      if (this.installPopoverOpen) {
        this.closeInstallPopover();
      } else {
        this.openInstallPopover();
      }
    }
  }

  private openInstallPopover(): void {
    this.closeInputPopover();
    this.closeThemePopover();
    this.closePocketMenu();
    this.closePocketRules();
    this.installPopoverOpen = true;
    if (!this.installPopoverEl) {
      const pop = document.createElement('div');
      pop.className = 'install-helper-popover';
      pop.dataset.testid = 'install-helper-popover';
      pop.setAttribute('role', 'dialog');
      document.body.append(pop);
      this.installPopoverEl = pop;
    }
    this.renderInstallPopoverContent();
    this.renderCornerDock();
  }

  private closeInstallPopover(): void {
    if (!this.installPopoverOpen && !this.installPopoverEl) return;
    this.installPopoverOpen = false;
    if (this.installPopoverEl) {
      this.installPopoverEl.remove();
      this.installPopoverEl = null;
    }
  }

  private renderInstallPopoverContent(): void {
    if (!this.installPopoverEl) return;
    const pop = this.installPopoverEl;
    const state = installPromptController.getState();
    const kind = state.modalKind;
    if (!kind || kind === 'chromium') {
      this.closeInstallPopover();
      return;
    }

    pop.setAttribute('aria-label', t(this.lang, 'installApp'));
    pop.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'install-helper-head';

    const title = document.createElement('span');
    title.className = 'install-helper-title';
    title.textContent =
      kind === 'in-app' ? t(this.lang, 'installInAppHint') : t(this.lang, 'installApp');

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'corner-dock-btn install-helper-close';
    closeBtn.dataset.testid = 'install-helper-dismiss';
    closeBtn.title = t(this.lang, 'close');
    closeBtn.setAttribute('aria-label', t(this.lang, 'close'));
    closeBtn.innerHTML = `<span class="corner-dock-ic">${getUiIconSvg('close')}</span>`;
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toySynth.play('uiPop');
      installPromptController.dismiss();
      this.closeInstallPopover();
    });
    head.append(title, closeBtn);
    pop.append(head);

    if (kind === 'ios-safari') {
      const steps = document.createElement('div');
      steps.className = 'install-ios-steps';
      steps.innerHTML =
        `<div class="install-ios-step">` +
        `<span class="install-step-ic">${getUiIconSvg('shareIos')}</span>` +
        `<span class="install-step-txt">${t(this.lang, 'installIosStep1')}</span>` +
        `</div>` +
        `<div class="install-ios-step">` +
        `<span class="install-step-ic">${getUiIconSvg('plus')}</span>` +
        `<span class="install-step-txt">${t(this.lang, 'installIosStep2')}</span>` +
        `</div>`;
      pop.append(steps);
    } else {
      const note = document.createElement('div');
      note.className = 'install-inapp-note';
      note.innerHTML =
        `<span class="install-step-ic">${getUiIconSvg('airplane')}</span>` +
        `<span class="install-step-txt">${t(this.lang, 'installReadyHint')}</span>`;
      pop.append(note);
    }
  }

  private dismissRuleHint(): void {
    if (this.ruleHintDismissed) return;
    this.ruleHintDismissed = true;
    saveRuleHintSeen();
    this.renderRuleHint();
  }

  private renderRuleHint(): void {
    const pickerOpen = document.querySelector('[data-testid="rule-picker"]') !== null;
    const dockShowing = this.boardEl.classList.contains('is-touch-dock');
    const bottomToastVisible =
      !this.noticeToastEl.classList.contains('is-hidden') ||
      !this.playUndoToastEl.classList.contains('is-hidden') ||
      !this.swUpdateToastEl.classList.contains('is-hidden');
    const show =
      !this.phonePocket &&
      !this.ruleHintDismissed &&
      !this.playLocked &&
      this.mode === 'play' &&
      !this.isAnyModalOpen() &&
      !pickerOpen &&
      !dockShowing &&
      !bottomToastVisible;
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
    this.activeCollection = null;
    this.activeStarterIdx = index;
    this.activePackIdx = index;
    this.stageOrigin = 'starter';
    this.ghostTrail = [];
    this.stage = getStarterStage(index);
    this.mode = 'play';
    this.dockRulesExpanded = false;
    this.ruleRack.closePicker();
    this.dismissScanSaveToast();
    this.persistDraft();
    this.renderer.invalidateStaticCache();
    this.syncStageTheme();
    this.resetSim();
    this.syncControlsState();
    this.renderAllChrome();
    this.showPlayUndoToast();
  }

  private handleSurpriseRemix(): void {
    toySynth.play('diceRattle');
    this.pushUndoSnapshot();
    this.activeCollection = null;
    const nextSeed = (this.stage.seed * 251 + 17) & 0xffff;
    this.stage = remixStage(this.stage, nextSeed);
    this.activeStarterIdx = -1;
    this.activePackIdx = -1;
    this.stageOrigin = 'custom';
    this.ghostTrail = [];
    this.mode = 'play';
    this.dockRulesExpanded = false;
    this.ruleRack.closePicker();
    this.dismissScanSaveToast();
    this.persistDraft();
    this.renderer.invalidateStaticCache();
    this.syncStageTheme();
    this.resetSim();
    this.syncControlsState();
    this.renderAllChrome();
    this.showPlayUndoToast();
  }

  private handleLoadFromCardBox(loaded: StageData, starterIndex?: number): void {
    this.pushUndoSnapshot();
    this.activeCollection = null;
    this.stage = cloneStage(loaded);
    this.activePackIdx = starterIndex !== undefined ? starterIndex : -1;
    this.activeStarterIdx =
      starterIndex !== undefined && starterIndex < STARTER_STAGES.length ? starterIndex : -1;
    this.stageOrigin = starterIndex !== undefined ? 'starter' : 'imported';
    this.ghostTrail = [];
    this.mode = 'play';
    this.dockRulesExpanded = false;
    this.ruleRack.closePicker();
    this.dismissScanSaveToast();
    if (this.stage.locked === true) {
      this.setPlayLocked(true);
    }
    this.persistDraft();
    this.renderer.invalidateStaticCache();
    this.syncStageTheme();
    this.resetSim();
    this.syncControlsState();
    this.renderAllChrome();
  }

  private enterPlayMode(restartIfAlreadyPlaying: boolean): void {
    const wasEdit = this.mode === 'edit';
    this.mode = 'play';
    this.dockRulesExpanded = false;
    this.hoverCell = null;
    this.isPainting = false;
    this.activePaintPointerId = null;
    this.lastPaintedCell = null;
    this.activeStrokePortal = null;
    this.stampBurst = null;
    this.ruleRack.closePicker();
    if (wasEdit || restartIfAlreadyPlaying || this.sim.status === 'won') {
      this.ghostTrail = [];
      this.resetSim();
    }
    this.syncControlsState();
    this.renderAllChrome();
  }

  private enterEditMode(): void {
    if (this.phonePocket) {
      this.showNoticeToast(t(this.lang, 'tabletStudioHint'));
      return;
    }
    if (this.playLocked) return;
    this.mode = 'edit';
    this.dockRulesExpanded = false;
    this.closeInputPopover();
    this.dismissScanSaveToast();
    this.dismissPlayUndoToast();
    this.resetSim();
    this.renderer.invalidateRectCache();
    this.editDirty = true;
    this.syncControlsState();
    this.renderAllChrome();
  }

  private handleReset(): void {
    // Safe Edit-Reset: restarts frogs/preview cleanly in BOTH Play and Edit without wiping custom stages!
    this.resetSim();
    this.renderCoopHud();
    this.renderWinOverlay();
  }

  private handleCouchAction(action: CouchAction): void {
    switch (action) {
      case 'playAgain':
        if (this.sim.status === 'won' && this.mode === 'play') {
          toySynth.play('uiPop');
          this.resetSim();
        }
        break;
      case 'restart':
        toySynth.play('uiPop');
        this.handleReset();
        break;
      case 'toggleCoop':
        toySynth.play('uiPop');
        this.pushUndoSnapshot();
        this.clearStageLocked();
        this.stage.twoPlayer = !this.stage.twoPlayer;
        this.resetSim();
        this.syncControlsState();
        this.renderTopBar();
        this.renderCoopHud();
        if (this.inputPopoverOpen) {
          this.renderInputPopoverContent();
        }
        break;
      case 'prevCard':
        this.cycleDeckCard(-1);
        break;
      case 'nextCard':
        this.cycleDeckCard(1);
        break;
    }
  }

  private cycleDeckCard(delta: -1 | 1): void {
    const starterCount = STARTER_STAGES.length;
    const saved = cardBox.listCards();
    const total = starterCount + saved.length;
    if (total <= 0) return;

    let currentIdx = -1;
    if (this.activeStarterIdx >= 0 && this.activeStarterIdx < starterCount) {
      currentIdx = this.activeStarterIdx;
    } else if (saved.length > 0) {
      const enc = encodeStage(this.stage);
      if (enc.ok) {
        const savedIdx = saved.findIndex((c) => c.qrText === enc.qrText);
        if (savedIdx >= 0) {
          currentIdx = starterCount + savedIdx;
        }
      }
    }

    const baseIdx = currentIdx >= 0 ? currentIdx : delta > 0 ? -1 : 0;
    const nextIdx = ((baseIdx + delta) % total + total) % total;

    if (nextIdx < starterCount) {
      this.selectStarter(nextIdx);
      return;
    }

    const targetSaved = saved[nextIdx - starterCount];
    if (targetSaved) {
      const loaded = cardBox.getCard(targetSaved.id);
      if (loaded) {
        toySynth.play('uiPop');
        this.handleLoadFromCardBox(loaded.stage);
        return;
      }
    }
    this.selectStarter(0);
  }

  private resetSim(): void {
    this.sim = createSim(this.stage);
    this.wasWon = false;
    this.accumulator = 0;
    this.hasPrevSnapshot = false;
    this.lastStarHudKey = '';
    this.renderer.clearParticles();
    this.input.resetMovementFlags();
    this.touchControls.resetPocketActivePlayer();
    this.renderWinOverlay();
    this.renderStarHudPill();
    this.renderDesktopKeyHint();
    this.renderScanSaveToast();
    this.renderCoopHud();
  }

  private pushUndoSnapshot(): void {
    this.undoStack.push(cloneStage(this.stage));
    if (this.undoStack.length > MAX_UNDO_STEPS) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    this.updateUndoButtonState();
  }

  private updateUndoButtonState(): void {
    const btn = this.stampBarEl.querySelector<HTMLButtonElement>('[data-testid="undo-btn"]');
    if (btn) {
      btn.disabled = this.undoStack.length === 0;
    }
    const redoBtn = this.stampBarEl.querySelector<HTMLButtonElement>('[data-testid="redo-btn"]');
    if (redoBtn) {
      redoBtn.disabled = this.redoStack.length === 0;
    }
  }

  private handleUndo(): void {
    if (this.playLocked) return;
    const prev = this.undoStack.pop();
    if (!prev) return;
    toySynth.play('uiPop');
    this.redoStack.push(cloneStage(this.stage));
    if (this.redoStack.length > MAX_UNDO_STEPS) {
      this.redoStack.shift();
    }
    this.stage = prev;
    const restoredCrown = this.stage.actors.find((a) => a.kind === ACTOR.CROWN);
    if (restoredCrown) {
      this.crownParam = restoredCrown.param === 1 ? 1 : 0;
      if (this.stampTool.kind === 'actor' && this.stampTool.actor === ACTOR.CROWN) {
        this.stampTool = { kind: 'actor', actor: ACTOR.CROWN, param: this.crownParam };
      }
    }
    this.persistDraft();
    this.renderer.invalidateStaticCache();
    this.resetSim();
    this.syncControlsState();
    this.renderAllChrome();
  }

  private handleRedo(): void {
    if (this.playLocked) return;
    const next = this.redoStack.pop();
    if (!next) return;
    toySynth.play('uiPop');
    this.undoStack.push(cloneStage(this.stage));
    if (this.undoStack.length > MAX_UNDO_STEPS) {
      this.undoStack.shift();
    }
    this.stage = next;
    const restoredCrown = this.stage.actors.find((a) => a.kind === ACTOR.CROWN);
    if (restoredCrown) {
      this.crownParam = restoredCrown.param === 1 ? 1 : 0;
      if (this.stampTool.kind === 'actor' && this.stampTool.actor === ACTOR.CROWN) {
        this.stampTool = { kind: 'actor', actor: ACTOR.CROWN, param: this.crownParam };
      }
    }
    this.persistDraft();
    this.renderer.invalidateStaticCache();
    this.resetSim();
    this.syncControlsState();
    this.renderAllChrome();
  }

  private handleUpdateRule(index: number, next: Rule): void {
    if (this.playLocked) return;
    if (index < 0 || index >= this.stage.rules.length) return;
    this.pushUndoSnapshot();
    this.clearStageLocked();
    this.stage.rules[index] = next;
    this.stageOrigin = 'custom';
    this.persistDraft();
    this.ruleRack.setState(this.stage.rules, this.lang, index);
    this.renderDockRuleStrip();
    this.updatePocketLiveRule(index, true);
    this.updateUndoButtonState();
    if (this.mode === 'play') {
      this.showPlayUndoToast();
    }
  }

  private handleAddRule(rule: Rule): void {
    if (this.playLocked) return;
    if (this.stage.rules.length >= LIMITS.MAX_RULES) return;
    this.pushUndoSnapshot();
    this.clearStageLocked();
    this.stage.rules.push(rule);
    this.stageOrigin = 'custom';
    this.persistDraft();
    const addedIdx = this.stage.rules.length - 1;
    this.ruleRack.setState(this.stage.rules, this.lang, addedIdx);
    this.renderDockRuleStrip();
    this.updatePocketLiveRule(addedIdx, true);
    this.updateUndoButtonState();
    if (this.mode === 'play') {
      this.showPlayUndoToast();
    }
  }

  private handleDeleteRule(index: number): void {
    if (this.playLocked) return;
    if (index < 0 || index >= this.stage.rules.length) return;
    this.pushUndoSnapshot();
    this.clearStageLocked();
    this.stage.rules.splice(index, 1);
    this.stageOrigin = 'custom';
    this.persistDraft();
    const nextIdx = Math.max(0, Math.min(index, this.stage.rules.length - 1));
    this.ruleRack.setState(this.stage.rules, this.lang, nextIdx);
    this.renderDockRuleStrip();
    this.updatePocketLiveRule(nextIdx, true);
    this.updateUndoButtonState();
    if (this.mode === 'play') {
      this.showPlayUndoToast();
    }
  }

  private handleImportPack(pack: PackData, _qrText: string, isBoot: boolean): void {
    if (!pack || pack.stages.length === 0) return;
    if (!isBoot) {
      this.pushUndoSnapshot();
      toySynth.play('scanOk');
    }
    this.dismissHashErrorToast();
    this.startCollectionRun(pack.stages, {
      id: null,
      iconId: pack.iconId,
      titleId: pack.titleId,
    });
    if (this.playLocked) {
      this.dismissScanSaveToast();
      return;
    }
    // Check if an identical ordered pack already exists
    const encodedCards: string[] = [];
    for (const st of pack.stages) {
      const enc = encodeStage(st);
      if (enc.ok) encodedCards.push(enc.qrText);
    }
    const alreadySaved = collectionStore
      .listCollections()
      .some(
        (c) =>
          c.cards.length === encodedCards.length &&
          c.cards.every((qr, idx) => qr === encodedCards[idx]),
      );
    if (!alreadySaved) {
      this.showPackSaveToast(pack);
    } else {
      this.dismissScanSaveToast();
    }
  }

  private handleImportStage(imported: StageData, qrText?: string): void {
    this.pushUndoSnapshot();
    this.activeCollection = null;
    this.stage = cloneStage(imported);
    this.activeStarterIdx = -1;
    this.activePackIdx = -1;
    this.stageOrigin = 'imported';
    this.ghostTrail = [];
    this.mode = 'play';
    this.dockRulesExpanded = false;
    this.ruleRack.closePicker();
    if (this.stage.locked === true) {
      this.setPlayLocked(true);
    }
    this.persistDraft();
    this.renderer.invalidateStaticCache();
    this.syncStageTheme();
    this.resetSim();
    this.syncControlsState();
    this.renderAllChrome();

    // Offer 1-tap Save to Card Box via non-blocking toast (skip if locked or already saved)
    if (this.playLocked) {
      this.dismissScanSaveToast();
      return;
    }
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
      if (this.mode !== 'edit') {
        // Playful idle frog ribbit/sparkle tap feedback in Play mode (zero core sim mutation)
        if (!this.isAnyModalOpen()) {
          const p1 = this.sim.players[0];
          if (p1) {
            toySynth.play('jump');
            this.renderer.consumeEvents([{ type: 'fx', kind: 'dust', x: p1.x + 0.4, y: p1.y + 0.8 }]);
          }
        }
        return;
      }
      // Ignore secondary fingers / resting palm while a stroke is already active
      if (this.activePaintPointerId !== null) return;
      this.renderer.invalidateRectCache();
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
      this.editDirty = true;
      this.pushUndoSnapshot();
      this.applyStampAt(cell.gx, cell.gy, this.paintEraseMode, true, false);
    });

    this.canvasEl.addEventListener('pointermove', (e) => {
      if (this.mode !== 'edit') return;
      if (this.isPainting) {
        if (e.pointerId !== this.activePaintPointerId) return;
        const cell = this.renderer.clientToGrid(e.clientX, e.clientY);
        this.hoverCell = cell;
        this.editDirty = true;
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
            this.applyStampAt(cell.gx, cell.gy, this.paintEraseMode, false, false);
          }
          this.lastPaintedCell = cell;
        }
        return;
      }
      const cell = this.renderer.clientToGrid(e.clientX, e.clientY);
      if (
        (cell === null) !== (this.hoverCell === null) ||
        (cell && this.hoverCell && (cell.gx !== this.hoverCell.gx || cell.gy !== this.hoverCell.gy))
      ) {
        this.hoverCell = cell;
        this.editDirty = true;
      }
    });

    const endPaint = (e: PointerEvent): void => {
      if (this.activePaintPointerId !== null && e.pointerId !== this.activePaintPointerId) {
        return;
      }
      this.isPainting = false;
      this.activePaintPointerId = null;
      this.lastPaintedKey = '';
      this.lastPaintedCell = null;
      this.activeStrokePortal = null;
      if (e.pointerType === 'touch') {
        this.hoverCell = null;
      }
      this.editDirty = true;
    };
    this.canvasEl.addEventListener('pointerup', endPaint);
    this.canvasEl.addEventListener('pointercancel', endPaint);
    this.canvasEl.addEventListener('pointerleave', (e) => {
      if (this.activePaintPointerId === null) {
        if (this.hoverCell !== null) {
          this.hoverCell = null;
          this.editDirty = true;
        }
      } else if (e.pointerId === this.activePaintPointerId && e.pointerType === 'mouse') {
        this.hoverCell = null;
        endPaint(e);
      }
    });
  }

  /**
   * Bresenham grid line interpolation so rapid finger swipes paint continuous
   * platforms without skipping cells. Hoists createSim() once after the line.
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
    let mutated = false;
    while (guard++ < 48) {
      if (this.applyStampAt(cx, cy, forceErase, false, true)) {
        mutated = true;
      }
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
    if (mutated) {
      this.renderer.invalidateStaticCache();
      this.sim = createSim(this.stage);
      this.persistDraft();
      this.editDirty = true;
    }
  }

  private restoreGrassBelowIfUncovered(gx: number, gy: number): void {
    if (gy + 1 >= GRID_H) return;
    const belowIdx = tileIndex(gx, gy + 1);
    if ((this.stage.tiles[belowIdx] as TileId) === TILE.DIRT) {
      this.stage.tiles[belowIdx] = TILE.GRASS;
    }
  }

  private findGateAtCell(gx: number, gy: number): ActorSpawn | undefined {
    return this.stage.actors.find(
      (a) =>
        a.kind === ACTOR.GATE &&
        getGateFootprint(a.gx, a.gy, a.param).some((c) => c.gx === gx && c.gy === gy),
    );
  }

  private clearSolidTilesUnderGate(gx: number, gy: number, param: number): void {
    for (const cell of getGateFootprint(gx, gy, param)) {
      const cIdx = tileIndex(cell.gx, cell.gy);
      const tile = (this.stage.tiles[cIdx] ?? TILE.EMPTY) as TileId;
      if (SOLID_TILES.has(tile)) {
        this.stage.tiles[cIdx] = TILE.EMPTY;
        this.restoreGrassBelowIfUncovered(cell.gx, cell.gy);
      }
    }
  }

  private placeRepeatableActor(kind: ActorKind, gx: number, gy: number, param: number): boolean {
    // Remove any same-cell non-frog actor first
    this.stage.actors = this.stage.actors.filter(
      (a) => !(a.gx === gx && a.gy === gy && a.kind !== ACTOR.FROG1 && a.kind !== ACTOR.FROG2),
    );
    if (this.stage.actors.length >= LIMITS.MAX_ACTORS) {
      // Gently recycle oldest decorative/repeatable actor to honor <= 16 limit & show calm cap toast
      const recycleIdx = this.stage.actors.findIndex((a) => !UNIQUE_ACTORS.has(a.kind));
      if (recycleIdx >= 0) {
        this.stage.actors.splice(recycleIdx, 1);
      }
      this.showNoticeToast(t(this.lang, 'actorLimitWarn'));
    }
    if (this.stage.actors.length < LIMITS.MAX_ACTORS) {
      this.stage.actors.push({ kind, gx, gy, param });
      return true;
    }
    this.showNoticeToast(t(this.lang, 'actorLimitWarn'));
    return false;
  }

  private ensureAutoRuleForTrigger(trigger: RuleTrigger | null): number | null {
    if (trigger === null) return null;
    const canonicalAction = CANONICAL_AUTO_RULE_ACTION[trigger];
    if (canonicalAction === undefined) return null;
    if (this.stage.rules.some((r) => r.trigger === trigger)) return null;
    if (this.stage.rules.length >= LIMITS.MAX_RULES) return null;
    this.stage.rules.push({
      subject: RULE_SUBJECT.FROG,
      trigger,
      action: canonicalAction,
      enabled: true,
    });
    return this.stage.rules.length - 1;
  }

  private applyStampAt(
    gx: number,
    gy: number,
    forceErase: boolean,
    isInitialTap: boolean,
    deferSimRebuild = false,
  ): boolean {
    const key = `${gx},${gy}`;
    if (key === this.lastPaintedKey) return false;
    this.lastPaintedKey = key;

    this.clearStageLocked();
    this.stageOrigin = 'custom';
    this.activeStarterIdx = -1;
    this.activePackIdx = -1;
    this.stampBurst = { col: gx, row: gy, age: 0 };
    this.editDirty = true;

    const idx = tileIndex(gx, gy);
    let playCyclePop = false;
    let shouldRefreshStampBar = false;
    let focusTrigger: RuleTrigger | null = null;
    let autoAddedRuleIndex: number | null = null;

    if (forceErase || this.stampTool.kind === 'eraser') {
      this.stage.tiles[idx] = TILE.EMPTY;
      this.restoreGrassBelowIfUncovered(gx, gy);
      // Remove non-FROG1 actors at this cell (including any Gate covering this footprint cell)
      this.stage.actors = this.stage.actors.filter((a) => {
        if (a.kind === ACTOR.FROG1) return true;
        if (a.kind === ACTOR.GATE) {
          return !getGateFootprint(a.gx, a.gy, a.param).some((c) => c.gx === gx && c.gy === gy);
        }
        return !(a.gx === gx && a.gy === gy);
      });
      if (
        this.stampTool.kind === 'actor' &&
        (this.stampTool.actor === ACTOR.PORTAL_A || this.stampTool.actor === ACTOR.PORTAL_B)
      ) {
        this.stampTool = { kind: 'actor', actor: this.resolveNextPortalKind() };
        shouldRefreshStampBar = true;
      }
    } else if (this.stampTool.kind === 'tile') {
      const existingTile = (this.stage.tiles[idx] ?? TILE.EMPTY) as TileId;
      let tileToWrite: TileId = this.stampTool.tile;

      if (tileToWrite === TILE.GRASS) {
        const aboveTile =
          gy > 0 ? ((this.stage.tiles[tileIndex(gx, gy - 1)] ?? TILE.EMPTY) as TileId) : TILE.EMPTY;
        tileToWrite = isGrassOrDirt(aboveTile) ? TILE.DIRT : TILE.GRASS;
        this.stage.tiles[idx] = tileToWrite;
        if (gy + 1 < GRID_H) {
          const belowIdx = tileIndex(gx, gy + 1);
          if ((this.stage.tiles[belowIdx] as TileId) === TILE.GRASS) {
            this.stage.tiles[belowIdx] = TILE.DIRT;
          }
        }
      } else if (
        (tileToWrite === TILE.MOVER_H || tileToWrite === TILE.MOVER_V) &&
        isInitialTap &&
        (existingTile === TILE.MOVER_H || existingTile === TILE.MOVER_V)
      ) {
        tileToWrite = existingTile === TILE.MOVER_H ? TILE.MOVER_V : TILE.MOVER_H;
        this.moverAxis = tileToWrite === TILE.MOVER_H ? 'h' : 'v';
        this.stampTool = { kind: 'tile', tile: tileToWrite };
        this.stage.tiles[idx] = tileToWrite;
        playCyclePop = true;
        shouldRefreshStampBar = true;
      } else {
        this.stage.tiles[idx] = tileToWrite;
        if (!isGrassOrDirt(tileToWrite)) {
          this.restoreGrassBelowIfUncovered(gx, gy);
        }
      }

      if (SOLID_TILES.has(tileToWrite)) {
        this.stage.actors = this.stage.actors.filter((a) => {
          if (a.kind === ACTOR.FROG1) return true;
          if (a.kind === ACTOR.GATE) {
            return !getGateFootprint(a.gx, a.gy, a.param).some((c) => c.gx === gx && c.gy === gy);
          }
          return !(a.gx === gx && a.gy === gy);
        });
      }

      const tileTrig = triggerForTile(tileToWrite);
      autoAddedRuleIndex = this.ensureAutoRuleForTrigger(tileTrig);
      if (isInitialTap) {
        focusTrigger = tileTrig;
      }
    } else {
      let actorKind: ActorKind = this.stampTool.actor;
      const isPortalStamp = actorKind === ACTOR.PORTAL_A || actorKind === ACTOR.PORTAL_B;
      if (isPortalStamp) {
        if (isInitialTap || this.activeStrokePortal === null) {
          actorKind = this.resolveNextPortalKind();
          this.activeStrokePortal = actorKind;
          this.lastPlacedPortal = actorKind === ACTOR.PORTAL_A ? 'a' : 'b';
        } else {
          actorKind = this.activeStrokePortal;
        }
      }

      // Clear solid tile underneath so actor sits cleanly in open space
      const existingTile = (this.stage.tiles[idx] ?? TILE.EMPTY) as TileId;
      if (SOLID_TILES.has(existingTile)) {
        this.stage.tiles[idx] = TILE.EMPTY;
        this.restoreGrassBelowIfUncovered(gx, gy);
      }

      let placedNewOrMoved = false;
      if (actorKind === ACTOR.CROWN) {
        const existing = this.stage.actors.find((a) => a.kind === ACTOR.CROWN);
        if (existing) {
          if (isInitialTap && existing.gx === gx && existing.gy === gy) {
            existing.param = existing.param === 1 ? 0 : 1;
            this.crownParam = existing.param as 0 | 1;
            this.stampTool = { kind: 'actor', actor: ACTOR.CROWN, param: this.crownParam };
            playCyclePop = true;
            shouldRefreshStampBar = true;
          } else {
            existing.gx = gx;
            existing.gy = gy;
            placedNewOrMoved = true;
          }
        } else if (this.stage.actors.length < LIMITS.MAX_ACTORS) {
          this.stage.actors.push({ kind: ACTOR.CROWN, gx, gy, param: this.crownParam });
          placedNewOrMoved = true;
        }
      } else if (UNIQUE_ACTORS.has(actorKind)) {
        const existing = this.stage.actors.find((a) => a.kind === actorKind);
        if (existing) {
          existing.gx = gx;
          existing.gy = gy;
          placedNewOrMoved = true;
        } else if (this.stage.actors.length < LIMITS.MAX_ACTORS) {
          this.stage.actors.push({ kind: actorKind, gx, gy, param: 0 });
          placedNewOrMoved = true;
        }
      } else if (actorKind === ACTOR.SPRING) {
        const existing = this.stage.actors.find(
          (a) => a.kind === ACTOR.SPRING && a.gx === gx && a.gy === gy,
        );
        if (existing) {
          if (isInitialTap) {
            const nextP = nextSpringParam(existing.param);
            existing.param = nextP;
            this.springParam = nextP;
            this.stampTool = { kind: 'actor', actor: ACTOR.SPRING, param: nextP };
            playCyclePop = true;
            shouldRefreshStampBar = true;
          }
        } else {
          placedNewOrMoved = this.placeRepeatableActor(ACTOR.SPRING, gx, gy, this.springParam);
        }
      } else if (actorKind === ACTOR.SWITCH) {
        const existing = this.stage.actors.find(
          (a) => a.kind === ACTOR.SWITCH && a.gx === gx && a.gy === gy,
        );
        if (existing) {
          if (isInitialTap) {
            existing.param = (existing.param ^ 1) & 0x0f;
            this.switchParam = (existing.param & 1) as 0 | 1;
            this.stampTool = { kind: 'actor', actor: ACTOR.SWITCH, param: this.switchParam };
            playCyclePop = true;
            shouldRefreshStampBar = true;
          }
        } else {
          placedNewOrMoved = this.placeRepeatableActor(ACTOR.SWITCH, gx, gy, this.switchParam);
        }
      } else if (actorKind === ACTOR.GATE) {
        const existing = this.findGateAtCell(gx, gy);
        if (existing) {
          if (isInitialTap) {
            const nextSpan = (getGateSpan(existing.param) + 1) & 3;
            existing.param = (nextSpan << 2) | (existing.param & 3);
            this.gateParam = (nextSpan << 2) as 0 | 4 | 8 | 12;
            this.stampTool = { kind: 'actor', actor: ACTOR.GATE, param: this.gateParam };
            this.clearSolidTilesUnderGate(existing.gx, existing.gy, existing.param);
            playCyclePop = true;
            shouldRefreshStampBar = true;
          }
        } else {
          this.clearSolidTilesUnderGate(gx, gy, this.gateParam);
          placedNewOrMoved = this.placeRepeatableActor(ACTOR.GATE, gx, gy, this.gateParam);
        }
      } else if (actorKind === ACTOR.CRITTER) {
        const existing = this.stage.actors.find(
          (a) => a.kind === ACTOR.CRITTER && a.gx === gx && a.gy === gy,
        );
        if (existing) {
          if (isInitialTap) {
            existing.param = (existing.param ^ 1) & 0x0f;
            this.critterParam = (existing.param & 1) as 0 | 1;
            this.stampTool = { kind: 'actor', actor: ACTOR.CRITTER, param: this.critterParam };
            playCyclePop = true;
            shouldRefreshStampBar = true;
          }
        } else {
          placedNewOrMoved = this.placeRepeatableActor(ACTOR.CRITTER, gx, gy, this.critterParam);
        }
      } else if (actorKind === ACTOR.SHROOM || actorKind === ACTOR.FLOWER) {
        const existing = this.stage.actors.find(
          (a) =>
            (a.kind === ACTOR.SHROOM || a.kind === ACTOR.FLOWER) &&
            a.gx === gx &&
            a.gy === gy,
        );
        if (existing) {
          if (isInitialTap) {
            const nextDecor = existing.kind === ACTOR.SHROOM ? ACTOR.FLOWER : ACTOR.SHROOM;
            existing.kind = nextDecor;
            this.decorKind = nextDecor;
            this.stampTool = { kind: 'actor', actor: nextDecor };
            playCyclePop = true;
            shouldRefreshStampBar = true;
          }
        } else {
          this.placeRepeatableActor(this.decorKind, gx, gy, 0);
        }
      } else {
        placedNewOrMoved = this.placeRepeatableActor(actorKind, gx, gy, 0);
      }

      if (placedNewOrMoved && actorKind !== ACTOR.GATE) {
        autoAddedRuleIndex = this.ensureAutoRuleForTrigger(triggerForActor(actorKind));
      }

      if (isPortalStamp) {
        this.stampTool = { kind: 'actor', actor: this.resolveNextPortalKind() };
        shouldRefreshStampBar = true;
      }

      if (isInitialTap) {
        focusTrigger = triggerForActor(actorKind);
      }
    }

    if (playCyclePop) {
      toySynth.play('uiPop');
    } else {
      const now = performance.now();
      if (now - this.lastStampSfxMs > 55) {
        toySynth.play('stamp');
        this.lastStampSfxMs = now;
      }
    }

    if (autoAddedRuleIndex !== null) {
      this.ruleRack.setState(this.stage.rules, this.lang, autoAddedRuleIndex);
      this.ruleRack.pulseChip(autoAddedRuleIndex);
      this.renderDockRuleStrip();
      this.updatePocketLiveRule(autoAddedRuleIndex, true);
    } else if (focusTrigger !== null) {
      this.ruleRack.focusRuleForTrigger(focusTrigger);
    }

    if (!deferSimRebuild) {
      this.renderer.invalidateStaticCache();
      this.sim = createSim(this.stage);
      this.persistDraft();
    }
    if (shouldRefreshStampBar) {
      this.renderStampBar();
    } else {
      this.updateUndoButtonState();
    }
    return true;
  }

  private capturePrevSnapshot(): void {
    const players: Array<{ id: 0 | 1; x: number; y: number }> = [];
    for (const p of this.sim.players) {
      players.push({ id: p.id, x: p.x, y: p.y });
    }
    const movers: Array<{ x: number; y: number }> = [];
    for (const m of this.sim.movers) {
      movers.push({ x: m.x, y: m.y });
    }
    const critters: Array<{ x: number; y: number; alive: boolean }> = [];
    for (const ent of this.sim.entities) {
      if (ent.kind === ACTOR.CRITTER) {
        critters.push({ x: ent.x, y: ent.y, alive: ent.active });
      }
    }
    this.prevSnapshot = { players, movers, critters };
    this.hasPrevSnapshot = true;
  }

  private recordGhostTrailPoint(): void {
    const p1 = this.sim.players[0];
    if (!p1) return;
    const cx = p1.x + 0.4;
    const cy = p1.y + 0.5;
    const last = this.ghostTrail[this.ghostTrail.length - 1];
    if (!last || Math.hypot(cx - last.x, cy - last.y) >= 0.45) {
      this.ghostTrail.push({ x: cx, y: cy });
      if (this.ghostTrail.length > MAX_GHOST_TRAIL_POINTS) {
        this.ghostTrail.shift();
      }
    }
  }

  private tickLoop(nowMs: number): void {
    const rawElapsed = Math.max(0, Math.min(0.05, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    // 60Hz dt-snap (15–18ms -> exact FIXED_DT) eliminates micro-stutter on standard 60Hz displays
    const rawDt = rawElapsed >= 0.015 && rawElapsed <= 0.018 ? FIXED_DT : rawElapsed;
    this.animTimeSec += rawDt;

    // Poll gamepads ONCE per RAF outside the fixed-step loop
    const couchActions = this.input.pollGamepads(this.stage.twoPlayer);
    const gpStatus = this.input.getGamepadStatus(
      this.stage.twoPlayer,
      this.touchControls.isEnabled(),
    );
    const p1HasPad = gpStatus.p1PadIndex !== null;
    const p2HasPad = gpStatus.p2PadIndex !== null;
    const padKey = `${gpStatus.connectedCount}:${p1HasPad ? 1 : 0}:${p2HasPad ? 1 : 0}:${gpStatus.p1Source}:${gpStatus.p2Source}`;
    if (padKey !== this.lastGamepadSyncKey) {
      this.lastGamepadSyncKey = padKey;
      this.lastGamepadAnyActive = gpStatus.anyActive;
      this.touchControls.setGamepadStatus({ p1HasPad, p2HasPad });
      this.syncControlsState();
      this.renderTopBar();
      this.renderCoopHud();
      this.renderDesktopKeyHint();
      if (this.inputPopoverOpen) {
        this.renderInputPopoverContent();
      }
    }

    if (gpStatus.justPressedAny && toySynth.isAudioLocked()) {
      this.triggerMuteAudioHint();
    } else if (this.audioHintActive && !toySynth.isAudioLocked()) {
      this.clearAudioHint();
    }

    if (!this.isAnyModalOpen() && couchActions.length > 0) {
      for (const action of couchActions) {
        this.handleCouchAction(action);
      }
    }

    if (this.mode === 'play' && !this.isAnyModalOpen()) {
      this.accumulator += rawDt;
      let steps = 0;
      let firedRuleIndex = -1;
      while (this.accumulator >= FIXED_DT && steps < 4) {
        this.capturePrevSnapshot();
        const frame = this.input.sample(this.stage.twoPlayer);
        this.sim = stepSim(this.sim, this.stage, frame);
        if (this.sim.events.length > 0) {
          toySynth.playEvents(this.sim.events);
          this.renderer.consumeEvents(this.sim.events);
          for (const ev of this.sim.events) {
            if (ev.type === 'ruleFired') {
              firedRuleIndex = ev.ruleIndex;
            }
          }
        }
        this.recordGhostTrailPoint();
        this.accumulator -= FIXED_DT;
        steps++;
      }

      // Coalesce RuleRack & Phone Portrait live rule updates to 1x per rAF AFTER physics loop
      if (firedRuleIndex >= 0) {
        this.ruleRack.focusRuleIndex(firedRuleIndex);
        this.updatePocketLiveRule(firedRuleIndex);
      }

      if (this.sim.status === 'won' && !this.wasWon) {
        this.wasWon = true;
        this.recordWinSeals();
        this.renderWinOverlay();
        this.renderCoopHud();
        this.renderStarHudPill();
        this.renderDesktopKeyHint();
        this.renderScanSaveToast();
        this.renderPlayUndoToast();
      } else if (this.sim.status !== 'won' && this.wasWon) {
        this.wasWon = false;
        this.renderWinOverlay();
        this.renderCoopHud();
        this.renderStarHudPill();
        this.renderDesktopKeyHint();
        this.renderScanSaveToast();
      } else {
        this.renderStarHudPill();
      }

      const flags = this.input.getMovementFlags();
      if (this.stage.twoPlayer) {
        this.p1PillEl.classList.toggle('is-faded', flags.p1Moved);
        this.p2PillEl.classList.toggle('is-faded', flags.p2Moved);
      } else {
        this.desktopKeyHintEl.classList.toggle('is-faded', flags.p1Moved);
      }

      this.ruleRack.syncGlow(this.sim.activeRuleGlow);
      this.syncDockGlow(this.sim.activeRuleGlow);
    }

    if (this.stampBurst) {
      this.stampBurst = {
        col: this.stampBurst.col,
        row: this.stampBurst.row,
        age: this.stampBurst.age + rawDt * 4.5,
      };
      if (this.stampBurst.age >= 1) {
        this.stampBurst = null;
      }
      this.editDirty = true;
    }

    // Pause stage redraws while modals are open; throttle idle Edit redraws to ~15Hz
    if (!this.isAnyModalOpen()) {
      const isEdit = this.mode === 'edit';
      const shouldDrawEdit =
        !isEdit ||
        this.isPainting ||
        this.stampBurst !== null ||
        this.editDirty ||
        (this.stage.themeId === THEME.WINTER && this.snowEnabled) ||
        nowMs - this.lastEditDrawMs >= 66;

      if (shouldDrawEdit) {
        if (isEdit) {
          this.lastEditDrawMs = nowMs;
          this.editDirty = false;
        }
        this.renderer.stepParticles(rawDt);
        const alpha =
          !isEdit && this.hasPrevSnapshot
            ? Math.max(0, Math.min(1, this.accumulator / FIXED_DT))
            : 1;
        this.renderer.render(this.stage, this.sim, {
          mode: this.mode,
          hoverCell: isEdit ? this.hoverCell : null,
          stampTool: this.stampTool,
          timeSec: this.animTimeSec,
          snowEnabled: this.snowEnabled,
          alpha,
          prevSnapshot: !isEdit && this.hasPrevSnapshot ? this.prevSnapshot : null,
          ghostTrail: isEdit ? this.ghostTrail : undefined,
          stampBurst: isEdit ? this.stampBurst : null,
          editMode: isEdit,
        });
      }
    }

    this.rafId = window.requestAnimationFrame((tNext) => this.tickLoop(tNext));
  }
}
