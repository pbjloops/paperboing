/**
 * QR Trading Card Print & Scan Modal + Exact 55mm x 85mm & A4 Deck Print Generator.
 *
 * Print Tab:
 * - 3-Segment Print Mode Switcher:
 *   1. Single (1x): exact v0.1 Front + Back 55mm x 85mm trading card preview & print.
 *   2. A4 Fold (4x): 2x2 grid of 90deg-rotated foldable Front+Back pairs on 1 A4 sheet.
 *   3. A4 9-Up (9x): 2-page A4 duplex sheet (3x3 Fronts + row-mirrored 3x3 Backs + long-edge flip hint).
 * - Dual-QR Payload Bar: Pure Offline (PB1: Alphanumeric ECC M, default) vs Camera Link
 *   (URL-wrapped #PB1: Byte ECC M with inkjet density recommendation & auto-fallback),
 *   plus Color / Pure-Vector Crayon ink mode toggle.
 * - Compact Card Customizer (Single 1x): 16 closed-enum icon chips (8x2) + 16-title stepper
 *   (dimmed in Crayon mode) + 1-tap Play-Lock / Remixable toggle.
 * - Kid-friendly 3-bar QR Clarity Meter (with parent/debug stats tooltip), calm missing-goal
 *   warning, 1-tap Save Card PNG, and 1-tap Print Card / Print A4.
 *
 * Scan Tab:
 * - Camera Scan (live viewfinder, stops all tracks on close/tab/success/hidden).
 * - Upload Photo (EXIF-safe multi-scale offline jsqr decode).
 * - Immediate import + 320ms auto-close; calm icon feedback on corrupt/non-PaperBoing QR.
 */

import { encodePack, encodeStage } from '../core/codec';
import { createSim } from '../core/physics';
import { encodeQrMatrix } from '../core/qr';
import {
  ACTOR,
  ICON_IDS,
  LIMITS,
  PACK_LIMITS,
  PACK_SCHEMA_VERSION,
  RULE_ACTION,
  THEME,
  cloneStage,
  type IconId,
  type Lang,
  type PackData,
  type QrMatrix,
  type ScanAnyResult,
  type ScanErrorCode,
  type SimState,
  type StageData,
  type TitleId,
} from '../core/types';
import { toySynth } from '../audio/synth';
import { formatCardTitle, t, type StringKey } from '../i18n/strings';
import {
  downloadTradingCardPng,
  renderTradingCardPngCanvas,
} from '../qr/cardPng';
import { renderQrSvg } from '../qr/cardSvg';
import { renderCrayonSceneSvg } from '../qr/crayonArt';
import {
  decodeAnyQrFromFile,
  startCameraScanAny,
  type CameraScanHandle,
} from '../qr/scanner';
import {
  CAMERA_LINK_LIMITS,
  encodeCameraUrl,
  encodePackCameraUrl,
  resolvePublicQrBase,
  type QrLinkMode,
} from '../qr/urlCodec';
import { COLLECTION_LIMITS, collectionStore } from '../storage/collections';
import {
  CARD_ICON_BG,
  getActionSvg,
  getCardIconSvg,
  getSubjectSvg,
  getTriggerSvg,
  getUiIconSvg,
} from './pictograms';
import type { StageRenderer } from './renderer';

export type QrTab = 'print' | 'scan';
export type PrintMode = 'single' | 'a4-fold' | 'a4-9up';
export type A4PageSide = 'fronts' | 'backs';
export type InkMode = 'color' | 'crayon';

const TITLE_COUNT = 16;
const CAMERA_MAX_CODEWORDS = Math.ceil(CAMERA_LINK_LIMITS.HARD_MAX_BITS / 8); // 216 (V10-M)

export interface QrModalCallbacks {
  onImportStage: (stage: StageData, qrText?: string) => void;
  onImportPack?: (pack: PackData, qrText: string) => void;
  onImportStackStages?: (stages: StageData[], qrTexts: string[]) => void;
  onStageMetaChange?: (patch: { iconId?: IconId; titleId?: TitleId; locked?: boolean }) => void;
  onClose: () => void;
}

interface ResolvedQrPayload {
  rawQrText: string;
  payloadText: string;
  effectiveMode: QrLinkMode;
  byteCount: number;
  maxLimit: number;
  fitsRecommended: boolean;
  cameraDisabledReason: 'NO_BASE' | 'TOO_LONG' | null;
}

interface PreparedPrintCard {
  stage: StageData;
  sim: SimState;
  title: string;
  qrText: string;
  payloadText: string;
  effectiveMode: QrLinkMode;
  rawBytes: number;
  qrChars: number;
  byteCount: number;
  payloadChars: number;
  maxLimit: number;
  fitsRecommended: boolean;
  qrVersion: number;
  qrMatrix: QrMatrix;
  qrSvgPrint: string;
  qrSvgMini: string;
  thumbDataUrl: string;
  crayonSvg: string | null;
}

export class QrModal {
  private readonly callbacks: QrModalCallbacks;
  private readonly renderer: StageRenderer;
  private backdropEl: HTMLDivElement | null = null;
  private printSheetEl: HTMLDivElement;
  private activeTab: QrTab = 'print';
  private printMode: PrintMode = 'single';
  private qrLinkMode: QrLinkMode = 'offline';
  private inkMode: InkMode = 'color';
  private a4PageSide: A4PageSide = 'fronts';
  private lang: Lang = 'en';
  private stage: StageData | null = null;
  private sim: SimState | null = null;
  private deck: StageData[] = [];
  private locked = false;
  private packShare: { iconId: IconId; titleId: TitleId; stages: StageData[] } | null = null;
  private deckPackMeta: { iconId: IconId; titleId: TitleId } | null = null;
  private packCopyFeedback = false;
  private packCopyTimer: number | null = null;

  private deckCacheKey: string | null = null;
  private deckCacheCards: PreparedPrintCard[] = [];
  private packThumbCacheKey: string | null = null;
  private packThumbCache: Array<{ title: string; thumbDataUrl: string }> = [];

  private scanMode: 'single' | 'stack' = 'single';
  private scannedStack: Array<{ stage: StageData; qrText: string; thumbUrl: string }> = [];

  private cameraHandle: CameraScanHandle | null = null;
  private cameraActive = false;
  private scanStatusEl: HTMLDivElement | null = null;
  private scanStackTrayEl: HTMLDivElement | null = null;
  private scanModeSingleBtnEl: HTMLButtonElement | null = null;
  private scanModeStackBtnEl: HTMLButtonElement | null = null;
  private cameraBtnEl: HTMLButtonElement | null = null;
  private viewfinderEl: HTMLDivElement | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private autoCloseTimer: number | null = null;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onVisibilityChangeBound: () => void;

  constructor(renderer: StageRenderer, callbacks: QrModalCallbacks) {
    this.renderer = renderer;
    this.callbacks = callbacks;

    this.printSheetEl = document.createElement('div');
    this.printSheetEl.id = 'paperboing-print-sheet';
    this.printSheetEl.className = 'print-sheet';
    this.printSheetEl.setAttribute('aria-hidden', 'true');
    document.body.append(this.printSheetEl);

    this.onKeyDownBound = (e) => {
      if (e.key === 'Escape' && this.isOpen()) {
        this.close();
      }
    };
    this.onVisibilityChangeBound = () => {
      if (document.hidden) {
        this.stopCamera();
      }
    };
    document.addEventListener('keydown', this.onKeyDownBound);
    document.addEventListener('visibilitychange', this.onVisibilityChangeBound);
  }

  public isOpen(): boolean {
    return this.backdropEl !== null;
  }

  public destroy(): void {
    this.close();
    this.invalidateDeckCache();
    this.printSheetEl.remove();
    document.removeEventListener('keydown', this.onKeyDownBound);
    document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);
  }

  public open(stage: StageData, sim: SimState, lang: Lang, tab: QrTab = 'print'): void {
    this.packShare = null;
    this.deckPackMeta = null;
    this.packCopyFeedback = false;
    this.scanMode = 'single';
    this.scannedStack = [];
    this.stage = stage;
    this.sim = sim;
    this.deck = [stage];
    this.lang = lang;
    this.activeTab = tab;
    this.printMode = 'single';
    this.qrLinkMode = 'offline';
    this.inkMode = 'color';
    this.a4PageSide = 'fronts';
    this.invalidateDeckCache();
    this.clearAutoClose();
    this.clearPackCopyTimer();
    this.stopCamera();
    this.renderModal();
    this.syncPrintSheet();
  }

  public openDeck(
    stages: StageData[],
    lang: Lang,
    packMeta?: { iconId: IconId; titleId: TitleId },
  ): void {
    const valid = stages.filter((s) => encodeStage(s).ok).map((s) => cloneStage(s));
    if (valid.length === 0) return;
    this.packShare = null;
    this.deckPackMeta = packMeta ?? null;
    this.packCopyFeedback = false;
    this.scanMode = 'single';
    this.scannedStack = [];
    this.deck = valid;
    this.stage = valid[0] ?? null;
    this.sim = this.stage ? createSim(this.stage) : null;
    this.lang = lang;
    this.activeTab = 'print';
    this.printMode = valid.length <= 4 ? 'a4-fold' : 'a4-9up';
    this.qrLinkMode = 'offline';
    this.inkMode = 'color';
    this.a4PageSide = 'fronts';
    this.invalidateDeckCache();
    this.clearAutoClose();
    this.clearPackCopyTimer();
    this.stopCamera();
    this.renderModal();
    this.syncPrintSheet();
  }

  public openPack(
    pack: { iconId: IconId; titleId: TitleId; stages: StageData[] },
    lang: Lang,
  ): void {
    const valid = pack.stages.filter((s) => encodeStage(s).ok).map((s) => cloneStage(s));
    if (valid.length === 0) return;
    this.packShare = { iconId: pack.iconId, titleId: pack.titleId, stages: valid };
    this.deck = valid;
    this.deckPackMeta = { iconId: pack.iconId, titleId: pack.titleId };
    this.stage = valid[0] ?? null;
    this.sim = this.stage ? createSim(this.stage) : null;
    this.lang = lang;
    this.activeTab = 'print';
    this.printMode = valid.length <= 4 ? 'a4-fold' : 'a4-9up';
    this.qrLinkMode = 'offline';
    this.inkMode = 'color';
    this.a4PageSide = 'fronts';
    this.packCopyFeedback = false;
    this.scanMode = 'single';
    this.scannedStack = [];
    this.invalidateDeckCache();
    this.clearAutoClose();
    this.clearPackCopyTimer();
    this.stopCamera();
    this.renderModal();
    this.syncPrintSheet();
  }

  public setLang(lang: Lang): void {
    this.lang = lang;
    this.invalidateDeckCache();
    if (this.isOpen()) {
      this.stopCamera();
      this.renderModal();
      this.syncPrintSheet();
    }
  }

  public setLocked(locked: boolean): void {
    const next = Boolean(locked);
    if (this.locked === next) return;
    this.locked = next;
    if (this.isOpen()) {
      this.renderModal();
      this.syncPrintSheet();
    }
  }

  public close(): void {
    this.clearAutoClose();
    this.clearPackCopyTimer();
    this.stopCamera();
    if (this.backdropEl) {
      this.backdropEl.remove();
      this.backdropEl = null;
      this.scanStatusEl = null;
      this.scanStackTrayEl = null;
      this.scanModeSingleBtnEl = null;
      this.scanModeStackBtnEl = null;
      this.cameraBtnEl = null;
      this.viewfinderEl = null;
      this.videoEl = null;
      this.callbacks.onClose();
    }
  }

  private invalidateDeckCache(): void {
    this.deckCacheKey = null;
    this.deckCacheCards = [];
    this.packThumbCacheKey = null;
    this.packThumbCache = [];
  }

  private clearAutoClose(): void {
    if (this.autoCloseTimer !== null) {
      window.clearTimeout(this.autoCloseTimer);
      this.autoCloseTimer = null;
    }
  }

  private clearPackCopyTimer(): void {
    if (this.packCopyTimer !== null) {
      window.clearTimeout(this.packCopyTimer);
      this.packCopyTimer = null;
    }
  }

  private stopCamera(): void {
    const hadCamera = this.cameraHandle !== null || this.cameraActive;
    if (this.cameraHandle) {
      try {
        this.cameraHandle.stop();
      } catch {
        // Ignore cleanup errors
      }
      this.cameraHandle = null;
    }
    if (hadCamera) {
      // iOS/iPadOS getUserMedia disrupts AVAudioSession; flag synth so next gesture heals cleanly.
      toySynth.markSessionInterrupted();
    }
    this.cameraActive = false;
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
    if (this.viewfinderEl) {
      this.viewfinderEl.classList.remove('is-live');
    }
    if (this.cameraBtnEl) {
      this.cameraBtnEl.classList.remove('is-active');
      this.cameraBtnEl.innerHTML = `<span class="btn-icon">${getUiIconSvg('camera')}</span><span class="btn-label">${t(this.lang, 'cameraScan')}</span>`;
    }
  }

  private resolvePayloadForRaw(rawQrText: string, qrChars: number, desiredMode: QrLinkMode): ResolvedQrPayload {
    const urlRes = encodeCameraUrl(rawQrText);
    const cameraDisabledReason = urlRes.ok ? null : urlRes.reason;

    if (desiredMode === 'camera' && urlRes.ok) {
      return {
        rawQrText,
        payloadText: urlRes.url,
        effectiveMode: 'camera',
        byteCount: Math.ceil(urlRes.bits / 8),
        maxLimit: CAMERA_MAX_CODEWORDS,
        fitsRecommended: urlRes.fitsRecommended,
        cameraDisabledReason: null,
      };
    }

    return {
      rawQrText,
      payloadText: rawQrText,
      effectiveMode: 'offline',
      byteCount: qrChars,
      maxLimit: LIMITS.MAX_QR_CHARS,
      fitsRecommended: qrChars <= LIMITS.STARTER_TARGET_CHARS,
      cameraDisabledReason,
    };
  }

  private renderModal(): void {
    if (this.backdropEl) {
      this.backdropEl.remove();
    }

    const backdrop = document.createElement('div');
    backdrop.className = 'qr-modal-backdrop';
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        toySynth.play('uiPop');
        this.close();
      }
    });

    const modal = document.createElement('div');
    modal.className = 'qr-modal';
    modal.dataset.testid = 'qr-modal';
    modal.dataset.locked = String(this.locked);
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    // Header: Print Tab | Scan Tab | Close
    const header = document.createElement('div');
    header.className = 'qr-modal-header';

    const tabs = document.createElement('div');
    tabs.className = 'qr-tabs';

    const printTabBtn = document.createElement('button');
    printTabBtn.type = 'button';
    printTabBtn.className = `toy-btn qr-tab-btn ${this.activeTab === 'print' ? 'toy-btn-cobalt is-tab-active' : 'toy-btn-cream'}`;
    printTabBtn.dataset.testid = 'qr-tab-print';
    printTabBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('print')}</span><span class="btn-label">${t(this.lang, 'printTab')}</span>`;
    printTabBtn.addEventListener('click', () => {
      if (this.activeTab === 'print') return;
      toySynth.play('uiPop');
      this.stopCamera();
      this.activeTab = 'print';
      this.renderModal();
      this.syncPrintSheet();
    });

    const scanTabBtn = document.createElement('button');
    scanTabBtn.type = 'button';
    scanTabBtn.className = `toy-btn qr-tab-btn ${this.activeTab === 'scan' ? 'toy-btn-emerald is-tab-active' : 'toy-btn-cream'}`;
    scanTabBtn.dataset.testid = 'qr-tab-scan';
    scanTabBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('camera')}</span><span class="btn-label">${t(this.lang, 'scanTab')}</span>`;
    scanTabBtn.addEventListener('click', () => {
      if (this.activeTab === 'scan') return;
      toySynth.play('uiPop');
      this.activeTab = 'scan';
      this.renderModal();
    });

    tabs.append(printTabBtn, scanTabBtn);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toy-btn toy-btn-cream qr-close-btn';
    closeBtn.dataset.testid = 'qr-close-btn';
    closeBtn.title = t(this.lang, 'close');
    closeBtn.setAttribute('aria-label', t(this.lang, 'close'));
    closeBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('close')}</span>`;
    closeBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.close();
    });

    header.append(tabs, closeBtn);

    const body = document.createElement('div');
    body.className = 'qr-modal-body';

    if (this.activeTab === 'print') {
      this.buildPrintTab(body);
    } else {
      this.buildScanTab(body);
    }

    modal.append(header, body);
    backdrop.append(modal);
    document.body.append(backdrop);
    this.backdropEl = backdrop;
  }

  private buildPrintTab(container: HTMLElement): void {
    if (this.packShare !== null) {
      this.buildPackShareView(container, this.packShare);
      return;
    }

    const stage = this.stage;
    const sim = this.sim;
    if (!stage || !sim) return;

    // Row 1: 3-Segment Print Mode Switcher (Single 1x | A4 Fold 4x | A4 9-Up 9x)
    const modeRow = document.createElement('div');
    modeRow.className = 'qr-print-modes';
    modeRow.dataset.testid = 'qr-print-modes';
    modeRow.setAttribute('role', 'group');

    const modeDefs: ReadonlyArray<{
      mode: PrintMode;
      testId: string;
      icon: 'qr' | 'sheetFold' | 'sheetGrid';
      labelKey: StringKey;
    }> = [
      { mode: 'single', testId: 'print-mode-single', icon: 'qr', labelKey: 'modeSingle' },
      { mode: 'a4-fold', testId: 'print-mode-a4-fold', icon: 'sheetFold', labelKey: 'modeA4Fold' },
      { mode: 'a4-9up', testId: 'print-mode-a4-9up', icon: 'sheetGrid', labelKey: 'modeA4Nine' },
    ];

    for (const def of modeDefs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const active = this.printMode === def.mode;
      btn.className = `qr-mode-btn ${active ? 'is-selected' : ''}`;
      btn.dataset.testid = def.testId;
      btn.setAttribute('aria-pressed', String(active));
      btn.innerHTML = `<span class="qr-mode-ic">${getUiIconSvg(def.icon)}</span><span>${t(this.lang, def.labelKey)}</span>`;
      btn.addEventListener('click', () => {
        if (this.printMode === def.mode) return;
        toySynth.play('uiPop');
        this.printMode = def.mode;
        this.renderModal();
        this.syncPrintSheet();
      });
      modeRow.append(btn);
    }

    container.append(modeRow);

    if (this.printMode === 'single') {
      this.buildSinglePreviewAndFooter(container, stage, sim);
    } else {
      this.buildA4PreviewAndFooter(container);
    }
  }

  private buildPayloadBar(opts: {
    cameraDisabled: boolean;
    disabledReason: 'NO_BASE' | 'TOO_LONG' | null;
    fitsRecommended: boolean;
  }): HTMLDivElement {
    const { cameraDisabled, disabledReason, fitsRecommended } = opts;

    // Auto-fallback to offline if camera link is unavailable for this stage/deck
    if (cameraDisabled && this.qrLinkMode === 'camera') {
      this.qrLinkMode = 'offline';
    }

    const bar = document.createElement('div');
    bar.className = 'qr-payload-bar';
    bar.dataset.testid = 'qr-payload-bar';

    const toggle = document.createElement('div');
    toggle.className = 'qr-payload-toggle';
    toggle.setAttribute('role', 'group');

    const offlineBtn = document.createElement('button');
    offlineBtn.type = 'button';
    const offlineActive = this.qrLinkMode === 'offline';
    offlineBtn.className = `qr-payload-btn ${offlineActive ? 'is-selected is-offline' : ''}`;
    offlineBtn.dataset.testid = 'qr-mode-offline';
    offlineBtn.setAttribute('aria-pressed', String(offlineActive));
    offlineBtn.innerHTML = `<span class="qr-payload-ic">${getUiIconSvg('airplane')}</span><span>${t(this.lang, 'qrModeOffline')}</span>`;
    offlineBtn.addEventListener('click', () => {
      if (this.qrLinkMode === 'offline') return;
      toySynth.play('uiPop');
      this.qrLinkMode = 'offline';
      this.renderModal();
      this.syncPrintSheet();
    });

    const urlBtn = document.createElement('button');
    urlBtn.type = 'button';
    const urlActive = this.qrLinkMode === 'camera' && !cameraDisabled;
    urlBtn.className = `qr-payload-btn ${urlActive ? 'is-selected is-camera' : ''}`;
    urlBtn.dataset.testid = 'qr-mode-url';
    urlBtn.disabled = cameraDisabled;
    urlBtn.setAttribute('aria-pressed', String(urlActive));
    urlBtn.innerHTML = `<span class="qr-payload-ic">${getUiIconSvg('link')}</span><span>${t(this.lang, 'qrModeLink')}</span>`;
    urlBtn.addEventListener('click', () => {
      if (cameraDisabled || this.qrLinkMode === 'camera') return;
      toySynth.play('uiPop');
      this.qrLinkMode = 'camera';
      this.renderModal();
      this.syncPrintSheet();
    });

    toggle.append(offlineBtn, urlBtn);

    // Compact Color | Crayon ink toggle beside Offline | Link
    const inkToggle = document.createElement('div');
    inkToggle.className = 'qr-ink-toggle';
    inkToggle.dataset.testid = 'qr-ink-toggle';
    inkToggle.setAttribute('role', 'group');

    const colorBtn = document.createElement('button');
    colorBtn.type = 'button';
    const colorActive = this.inkMode === 'color';
    colorBtn.className = `qr-ink-btn ${colorActive ? 'is-selected' : ''}`;
    colorBtn.dataset.testid = 'qr-ink-color';
    colorBtn.setAttribute('aria-pressed', String(colorActive));
    colorBtn.innerHTML = `<span class="qr-payload-ic">${getUiIconSvg('palette')}</span><span>${t(this.lang, 'inkColor')}</span>`;
    colorBtn.addEventListener('click', () => {
      if (this.inkMode === 'color') return;
      toySynth.play('uiPop');
      this.inkMode = 'color';
      this.renderModal();
      this.syncPrintSheet();
    });

    const crayonBtn = document.createElement('button');
    crayonBtn.type = 'button';
    const crayonActive = this.inkMode === 'crayon';
    crayonBtn.className = `qr-ink-btn ${crayonActive ? 'is-selected is-crayon' : ''}`;
    crayonBtn.dataset.testid = 'qr-ink-crayon';
    crayonBtn.setAttribute('aria-pressed', String(crayonActive));
    crayonBtn.innerHTML = `<span class="qr-payload-ic">${getUiIconSvg('crayon')}</span><span>${t(this.lang, 'inkCrayon')}</span>`;
    crayonBtn.addEventListener('click', () => {
      if (this.inkMode === 'crayon') return;
      toySynth.play('uiPop');
      this.inkMode = 'crayon';
      this.renderModal();
      this.syncPrintSheet();
    });

    inkToggle.append(colorBtn, crayonBtn);

    // Live hint pill
    let hintEl: HTMLElement;
    if (urlActive && !fitsRecommended) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'qr-payload-hint is-amber is-clickable';
      btn.dataset.testid = 'qr-payload-hint';
      btn.dataset.hintKind = 'inkjet';
      btn.innerHTML = `<span class="qr-hint-ic">${getUiIconSvg('airplane')}</span><span>${t(this.lang, 'inkjetHint')}</span>`;
      btn.addEventListener('click', () => {
        toySynth.play('uiPop');
        this.qrLinkMode = 'offline';
        this.renderModal();
        this.syncPrintSheet();
      });
      hintEl = btn;
    } else if (urlActive) {
      const pill = document.createElement('div');
      pill.className = 'qr-payload-hint is-sky';
      pill.dataset.testid = 'qr-payload-hint';
      pill.dataset.hintKind = 'camera';
      pill.innerHTML = `<span class="qr-hint-ic">${getUiIconSvg('link')}</span><span>${t(this.lang, 'cameraLinkReady')}</span>`;
      hintEl = pill;
    } else if (cameraDisabled && disabledReason === 'TOO_LONG') {
      const pill = document.createElement('div');
      pill.className = 'qr-payload-hint is-amber';
      pill.dataset.testid = 'qr-payload-hint';
      pill.dataset.hintKind = 'too-long';
      pill.innerHTML = `<span class="qr-hint-ic">${getUiIconSvg('airplane')}</span><span>${t(this.lang, 'linkTooLong')}</span>`;
      hintEl = pill;
    } else {
      const pill = document.createElement('div');
      pill.className = 'qr-payload-hint is-mint';
      pill.dataset.testid = 'qr-payload-hint';
      pill.dataset.hintKind = 'offline';
      pill.innerHTML = `<span class="qr-hint-ic">${getUiIconSvg('airplane')}</span><span>${t(this.lang, 'offlineReady')}</span>`;
      hintEl = pill;
    }

    bar.append(toggle, inkToggle, hintEl);
    return bar;
  }

  private buildCustomizerRow(stage: StageData): HTMLDivElement {
    const sessionLocked = this.locked;
    const cardLocked = stage.locked === true;
    const metaLocked = sessionLocked || cardLocked;
    const isCrayon = this.inkMode === 'crayon';

    const tray = document.createElement('div');
    tray.className = metaLocked ? 'qr-customizer is-locked' : 'qr-customizer';
    tray.dataset.testid = 'qr-customizer';
    tray.dataset.locked = String(metaLocked);

    const iconsGroup = document.createElement('div');
    iconsGroup.className = 'qr-customizer-icons';
    iconsGroup.setAttribute('role', 'group');
    iconsGroup.setAttribute('aria-label', t(this.lang, 'cardIcon'));

    for (const iconId of ICON_IDS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const active = stage.iconId === iconId;
      btn.className = `qr-icon-chip ${active ? 'is-selected' : ''}`;
      btn.dataset.testid = `card-icon-${iconId}`;
      btn.disabled = metaLocked;
      btn.setAttribute('aria-pressed', String(active));
      btn.setAttribute('aria-label', `${t(this.lang, 'cardIcon')} ${iconId + 1}`);
      btn.style.background = CARD_ICON_BG[iconId] ?? CARD_ICON_BG[0];
      btn.innerHTML = getCardIconSvg(iconId);
      btn.addEventListener('click', () => {
        if (metaLocked || stage.iconId === iconId) return;
        toySynth.play('cardFlip');
        stage.iconId = iconId;
        this.callbacks.onStageMetaChange?.({ iconId });
        this.invalidateDeckCache();
        this.renderModal();
        this.syncPrintSheet();
      });
      iconsGroup.append(btn);
    }

    const divider = document.createElement('div');
    divider.className = 'qr-customizer-div';
    divider.setAttribute('aria-hidden', 'true');

    const titleColumn = document.createElement('div');
    titleColumn.className = 'qr-customizer-right';

    const titleGroup = document.createElement('div');
    titleGroup.className = `qr-customizer-title qr-title-stepper${isCrayon ? ' is-crayon-dimmed' : ''}`;
    titleGroup.setAttribute('role', 'group');
    titleGroup.setAttribute('aria-label', t(this.lang, 'cardTitle'));
    if (isCrayon) {
      titleGroup.title = t(this.lang, 'crayonHandwriteHint');
    }

    const stepTitle = (delta: number): void => {
      if (metaLocked) return;
      const nextId = (((stage.titleId + delta) % TITLE_COUNT) + TITLE_COUNT) % TITLE_COUNT as TitleId;
      toySynth.play('cardFlip');
      stage.titleId = nextId;
      this.callbacks.onStageMetaChange?.({ titleId: nextId });
      this.invalidateDeckCache();
      this.renderModal();
      this.syncPrintSheet();
    };

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'qr-title-step-btn';
    prevBtn.dataset.testid = 'card-title-prev';
    prevBtn.disabled = metaLocked;
    prevBtn.setAttribute('aria-label', t(this.lang, 'cardTitle'));
    prevBtn.innerHTML = getUiIconSvg('chevronLeft');
    prevBtn.addEventListener('click', () => stepTitle(-1));

    const cycleBtn = document.createElement('button');
    cycleBtn.type = 'button';
    cycleBtn.className = 'qr-title-cycle-btn';
    cycleBtn.dataset.testid = 'card-title-cycle';
    cycleBtn.dataset.titleId = String(stage.titleId);
    cycleBtn.disabled = metaLocked;
    cycleBtn.textContent = formatCardTitle(this.lang, stage.iconId, stage.titleId);
    if (isCrayon) {
      cycleBtn.title = t(this.lang, 'crayonHandwriteHint');
    }
    cycleBtn.addEventListener('click', () => stepTitle(1));

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'qr-title-step-btn';
    nextBtn.dataset.testid = 'card-title-next';
    nextBtn.disabled = metaLocked;
    nextBtn.setAttribute('aria-label', t(this.lang, 'cardTitle'));
    nextBtn.innerHTML = getUiIconSvg('chevronRight');
    nextBtn.addEventListener('click', () => stepTitle(1));

    titleGroup.append(prevBtn, cycleBtn, nextBtn);

    const lockToggleBtn = document.createElement('button');
    lockToggleBtn.type = 'button';
    lockToggleBtn.className = `toy-btn toy-btn-cream qr-lock-toggle ${cardLocked ? 'is-locked' : ''}`;
    lockToggleBtn.dataset.testid = 'qr-lock-toggle';
    lockToggleBtn.disabled = sessionLocked;
    lockToggleBtn.setAttribute('aria-pressed', String(cardLocked));
    lockToggleBtn.title = t(this.lang, cardLocked ? 'cardPlayLock' : 'cardRemixable');
    lockToggleBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg(cardLocked ? 'lock' : 'unlock')}</span><span class="btn-label">${t(this.lang, cardLocked ? 'cardPlayLock' : 'cardRemixable')}</span>`;
    lockToggleBtn.addEventListener('click', () => {
      if (this.locked) return;
      const nextLocked = !(stage.locked === true);
      toySynth.play('cardFlip');
      if (nextLocked) {
        stage.locked = true;
      } else {
        delete stage.locked;
      }
      this.callbacks.onStageMetaChange?.({ locked: nextLocked });
      this.invalidateDeckCache();
      this.renderModal();
      this.syncPrintSheet();
    });

    titleColumn.append(titleGroup, lockToggleBtn);

    tray.append(iconsGroup, divider, titleColumn);
    return tray;
  }

  private buildClarityMeter(opts: {
    valid: boolean;
    rawBytes: number;
    payloadChars: number;
    maxLimit: number;
    qrVersion: number;
    locked: boolean;
  }): HTMLDivElement {
    const meter = document.createElement('div');
    meter.className = 'qr-clarity-meter';
    meter.dataset.testid = 'qr-clarity-meter';

    const lockBadge = opts.locked
      ? `<span class="gauge-lock-ic" data-testid="qr-lock-badge" aria-hidden="true">${getUiIconSvg('lock')}</span>`
      : '';

    if (!opts.valid) {
      meter.classList.add('is-dense', 'gauge-red');
      const statsText = `>${LIMITS.MAX_RAW_BYTES}B · >${LIMITS.MAX_QR_CHARS}/${LIMITS.MAX_QR_CHARS} · V-`;
      meter.title = statsText;
      meter.dataset.qrStats = statsText;
      meter.innerHTML = `
        <span class="qr-clarity-bars" aria-hidden="true">
          <span class="qr-clarity-bar is-lit"></span>
          <span class="qr-clarity-bar"></span>
          <span class="qr-clarity-bar"></span>
        </span>
        ${lockBadge}
        <span class="qr-clarity-label">${t(this.lang, 'qrClarityDense')}</span>
      `;
      return meter;
    }

    let litBars: 1 | 2 | 3;
    let labelKey: 'qrClarityEasy' | 'qrClarityGood' | 'qrClarityDense';
    let tierClasses: readonly [string, string];

    if (opts.payloadChars <= 120 && opts.qrVersion <= 6) {
      litBars = 3;
      labelKey = 'qrClarityEasy';
      tierClasses = ['is-easy', 'gauge-green'];
    } else if (opts.payloadChars <= 175 && opts.qrVersion <= 7) {
      litBars = 2;
      labelKey = 'qrClarityGood';
      tierClasses = ['is-good', 'gauge-amber'];
    } else {
      litBars = 1;
      labelKey = 'qrClarityDense';
      tierClasses = ['is-dense', 'gauge-red'];
    }

    meter.classList.add(...tierClasses);
    const statsText = `${opts.rawBytes}B · ${opts.payloadChars}/${opts.maxLimit} · V${opts.qrVersion}`;
    meter.title = statsText;
    meter.dataset.qrStats = statsText;

    const barsHtml = [1, 2, 3]
      .map((n) => `<span class="qr-clarity-bar${n <= litBars ? ' is-lit' : ''}"></span>`)
      .join('');

    meter.innerHTML = `
      <span class="qr-clarity-bars" aria-hidden="true">${barsHtml}</span>
      ${lockBadge}
      <span class="qr-clarity-label">${t(this.lang, labelKey)}</span>
    `;
    return meter;
  }

  private createWinterCornersMarkup(isPrint: boolean): string {
    const cls = isPrint ? 'print-winter-flake' : 'card-winter-flake';
    const flake = getUiIconSvg('snowflake');
    return (
      `<span class="${cls} is-tl" aria-hidden="true">${flake}</span>` +
      `<span class="${cls} is-tr" aria-hidden="true">${flake}</span>` +
      `<span class="${cls} is-bl" aria-hidden="true">${flake}</span>` +
      `<span class="${cls} is-br" aria-hidden="true">${flake}</span>`
    );
  }

  private createBackFooterIconsMarkup(mode: QrLinkMode, isPrint: boolean): string {
    const icClass = isPrint ? 'print-foot-ic' : 'card-foot-ic';
    const dotClass = isPrint ? 'print-dot' : 'card-mini-dot';
    if (mode === 'camera') {
      return `
        <span class="${icClass}">${getUiIconSvg('camera')}</span>
        <span class="${dotClass}">•</span>
        <span class="${icClass}">${getUiIconSvg('link')}</span>
      `;
    }
    return `
      <span class="${icClass}">${getUiIconSvg('cardScan')}</span>
      <span class="${dotClass}">•</span>
      <span class="${icClass}">${getUiIconSvg('airplane')}</span>
    `;
  }

  private buildPrintTipsStrip(): HTMLDivElement {
    const tips = document.createElement('div');
    tips.className = 'qr-print-tips';
    tips.dataset.testid = 'qr-print-tips';
    tips.innerHTML = `
      <span class="qr-print-tip-item">
        <span class="qr-print-tip-ic">${getUiIconSvg('scale100')}</span>
        <span>${t(this.lang, 'printScale100')}</span>
      </span>
      <span class="qr-print-tip-dot" aria-hidden="true">·</span>
      <span class="qr-print-tip-item">
        <span class="qr-print-tip-ic">${getUiIconSvg('scissors')}</span>
      </span>
      <span class="qr-print-tip-dot" aria-hidden="true">·</span>
      <span class="qr-print-tip-item">
        <span class="qr-print-tip-ic">${getUiIconSvg('fold')}</span>
      </span>
    `;
    return tips;
  }

  private exportActiveCardPng(stage: StageData, sim: SimState): void {
    const encoded = encodeStage(stage);
    if (!encoded.ok) {
      toySynth.play('scanErr');
      return;
    }
    const resolved = this.resolvePayloadForRaw(encoded.qrText, encoded.qrChars, this.qrLinkMode);
    const qrMatrix = encodeQrMatrix(resolved.payloadText);
    const thumbCanvas = document.createElement('canvas');
    this.renderer.renderThumbnailToCanvas(thumbCanvas, stage, sim, 480, 520);
    const title = formatCardTitle(this.lang, stage.iconId, stage.titleId);
    const pngCanvas = renderTradingCardPngCanvas({
      stage,
      title,
      qrMatrix,
      qrMode: resolved.effectiveMode,
      thumbCanvas,
      inkSaver: this.inkMode === 'crayon',
    });
    downloadTradingCardPng(pngCanvas, `paperboing-card-${stage.titleId + 1}.png`);
    toySynth.play('cardFlip');
  }

  private buildSinglePreviewAndFooter(
    container: HTMLElement,
    stage: StageData,
    sim: SimState,
  ): void {
    const encoded = encodeStage(stage);
    const resolved = encoded.ok
      ? this.resolvePayloadForRaw(encoded.qrText, encoded.qrChars, this.qrLinkMode)
      : null;

    // Row 2: Dual-QR Payload Bar
    const payloadBar = this.buildPayloadBar({
      cameraDisabled: !resolved || resolved.cameraDisabledReason !== null,
      disabledReason: resolved ? resolved.cameraDisabledReason : null,
      fitsRecommended: resolved ? resolved.fitsRecommended : false,
    });
    container.append(payloadBar);

    // Row 3: Two-Sided Trading Card Preview
    const isCrayon = this.inkMode === 'crayon';
    const previewRow = document.createElement('div');
    previewRow.className = 'qr-card-pair';
    previewRow.dataset.inkMode = this.inkMode;

    const titleText = formatCardTitle(this.lang, stage.iconId, stage.titleId);
    const iconBg = CARD_ICON_BG[stage.iconId] ?? CARD_ICON_BG[0];
    const iconSvg = getCardIconSvg(stage.iconId);

    // --- CARD FRONT ---
    const isWinter = stage.themeId === THEME.WINTER;
    const frontCard = document.createElement('div');
    frontCard.className = `trading-card trading-card-front ${isWinter ? 'is-winter-card' : ''}`;
    if (isWinter) {
      frontCard.insertAdjacentHTML('beforeend', this.createWinterCornersMarkup(false));
    }

    const frontStageBox = document.createElement('div');
    frontStageBox.className = 'card-stage-thumb-wrap';
    if (isCrayon) {
      const svgWrap = document.createElement('div');
      svgWrap.className = 'card-stage-svg';
      svgWrap.innerHTML = renderCrayonSceneSvg(stage);
      frontStageBox.append(svgWrap);
    } else {
      const rawThumbCanvas = document.createElement('canvas');
      this.renderer.renderThumbnailToCanvas(rawThumbCanvas, stage, sim, 372, 392);
      rawThumbCanvas.className = 'card-stage-thumb';
      frontStageBox.append(rawThumbCanvas);
    }

    if (stage.twoPlayer) {
      const badge2p = document.createElement('span');
      badge2p.className = `card-badge-2p ${isCrayon ? 'is-crayon-outline' : ''}`;
      badge2p.textContent = t(this.lang, 'coop');
      frontCard.append(badge2p);
    }

    if (this.deckPackMeta !== null && this.deck.length > 1) {
      const seqBadge = document.createElement('span');
      seqBadge.className = `card-pack-seq${isCrayon ? ' is-crayon-outline' : ''}`;
      seqBadge.textContent = `1/${this.deck.length}`;
      frontCard.append(seqBadge);
    }

    const frontTitle = document.createElement('div');
    frontTitle.className = isCrayon ? 'card-front-title is-crayon-ribbon' : 'card-front-title';
    if (isCrayon) {
      frontTitle.innerHTML = `<span class="card-title-emblem is-crayon-outline">${iconSvg}</span><span class="card-crayon-line" style="display:inline-block;width:96px;height:0;margin-top:8px;border-bottom:1.5px dotted #627082;" aria-hidden="true"></span>`;
    } else {
      const emblemEl = document.createElement('span');
      emblemEl.className = 'card-title-emblem';
      emblemEl.style.background = iconBg;
      emblemEl.innerHTML = iconSvg;
      const textEl = document.createElement('span');
      textEl.className = 'card-title-text';
      textEl.textContent = titleText;
      frontTitle.append(emblemEl, textEl);
    }

    const ruleStrip = document.createElement('div');
    ruleStrip.className = isCrayon ? 'card-rule-preview is-crayon-outline' : 'card-rule-preview';
    const r0 = stage.rules[0];
    if (r0) {
      ruleStrip.innerHTML = `
        <span class="card-mini-icon">${getSubjectSvg(r0.subject)}</span>
        <span class="card-mini-dot">•</span>
        <span class="card-mini-icon">${getTriggerSvg(r0.trigger)}</span>
        <span class="card-mini-dot">•</span>
        <span class="card-mini-icon">${getActionSvg(r0.action)}</span>
      `;
    } else {
      ruleStrip.innerHTML = `<span class="card-mini-icon">${getUiIconSvg('frogBadge')}</span>`;
    }

    frontCard.append(frontStageBox, frontTitle, ruleStrip);

    // --- CARD BACK ---
    const backCard = document.createElement('div');
    backCard.className = `trading-card trading-card-back ${isWinter ? 'is-winter-card' : ''}`;
    if (isWinter) {
      backCard.insertAdjacentHTML('beforeend', this.createWinterCornersMarkup(false));
    }

    const backBadge = document.createElement('div');
    backBadge.className = isCrayon ? 'card-frog-pill is-crayon-outline' : 'card-frog-pill';
    if (!isCrayon) {
      backBadge.style.background = iconBg;
    }
    backBadge.innerHTML = iconSvg;

    const qrPlate = document.createElement('div');
    qrPlate.className = 'card-qr-plate';
    qrPlate.dataset.testid = 'qr-svg-container';
    qrPlate.dataset.qrMode = resolved ? resolved.effectiveMode : 'offline';

    let qrVersion = 1;
    if (resolved) {
      const matrix = encodeQrMatrix(resolved.payloadText);
      qrVersion = matrix.version;
      qrPlate.innerHTML = renderQrSvg(matrix, { quietZone: 4, sizePx: 152 });
    } else {
      qrPlate.innerHTML = `<div class="qr-overflow-icon">${getUiIconSvg('frogCurious')}</div>`;
    }

    const backFoot = document.createElement('div');
    backFoot.className = 'card-back-icons';
    backFoot.innerHTML = this.createBackFooterIconsMarkup(
      resolved ? resolved.effectiveMode : 'offline',
      false,
    );

    backCard.append(backBadge, qrPlate, backFoot);
    previewRow.append(frontCard, backCard);

    // Row 4: Compact Card Customizer (Single 1x only)
    const customizer = this.buildCustomizerRow(stage);

    container.append(previewRow, customizer);

    // Calm non-blocking missing-goal warning
    const hasCrown = stage.actors.some((a) => a.kind === ACTOR.CROWN);
    const hasWinRule = stage.rules.some(
      (r) => r.enabled && r.action === RULE_ACTION.CONFETTI_WIN,
    );
    if (!hasCrown || !hasWinRule) {
      const warnMsg = !hasCrown
        ? t(this.lang, 'missingCrownWarn')
        : t(this.lang, 'missingWinRuleWarn');
      const warnEl = document.createElement('div');
      warnEl.className = 'qr-stage-warn';
      warnEl.dataset.testid = 'qr-stage-warn';
      warnEl.setAttribute('role', 'status');
      warnEl.innerHTML = `<span class="qr-stage-warn-ic">${getUiIconSvg('warn')}</span><span>${warnMsg}</span>`;
      container.append(warnEl);
    }

    // Row 5: Footer — 3-Bar QR Clarity Meter | Save PNG + Print Card
    const footer = document.createElement('div');
    footer.className = 'qr-print-footer';

    const clarityMeter = this.buildClarityMeter(
      encoded.ok && resolved
        ? {
            valid: true,
            rawBytes: resolved.effectiveMode === 'camera' ? resolved.byteCount : encoded.byteLength,
            payloadChars: resolved.payloadText.length,
            maxLimit: resolved.maxLimit,
            qrVersion,
            locked: stage.locked === true,
          }
        : {
            valid: false,
            rawBytes: LIMITS.MAX_RAW_BYTES + 1,
            payloadChars: LIMITS.MAX_QR_CHARS + 1,
            maxLimit: LIMITS.MAX_QR_CHARS,
            qrVersion: 8,
            locked: stage.locked === true,
          },
    );

    const actions = document.createElement('div');
    actions.className = 'qr-print-actions';

    const savePngBtn = document.createElement('button');
    savePngBtn.type = 'button';
    savePngBtn.className = 'toy-btn toy-btn-emerald qr-save-png-btn';
    savePngBtn.dataset.testid = 'qr-save-png-btn';
    savePngBtn.disabled = !encoded.ok;
    savePngBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('download')}</span><span class="btn-label">${t(this.lang, 'savePng')}</span>`;
    savePngBtn.addEventListener('click', () => this.exportActiveCardPng(stage, sim));

    const printBtn = document.createElement('button');
    printBtn.type = 'button';
    printBtn.className = 'toy-btn toy-btn-cobalt qr-print-btn';
    printBtn.dataset.testid = 'qr-print-btn';
    printBtn.disabled = !encoded.ok;
    printBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('print')}</span><span class="btn-label">${t(this.lang, 'printCard')}</span>`;
    printBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.syncPrintSheet();
      window.print();
    });

    actions.append(savePngBtn, printBtn);
    footer.append(clarityMeter, actions);
    container.append(this.buildPrintTipsStrip(), footer);
  }

  private buildA4PreviewAndFooter(container: HTMLElement): void {
    const sourceStages = this.deck.length > 0 ? this.deck : this.stage ? [this.stage] : [];
    const hasBase = resolvePublicQrBase() !== null;
    let anyCameraOk = false;
    let anyTooLong = false;
    let anyDense = false;

    for (const s of sourceStages) {
      const enc = encodeStage(s);
      if (!enc.ok) continue;
      const u = encodeCameraUrl(enc.qrText);
      if (u.ok) {
        anyCameraOk = true;
        if (!u.fitsRecommended) anyDense = true;
      } else if (u.reason === 'TOO_LONG') {
        anyTooLong = true;
      }
    }

    const cameraDisabled = !hasBase || !anyCameraOk;
    const payloadBar = this.buildPayloadBar({
      cameraDisabled,
      disabledReason: !hasBase ? 'NO_BASE' : anyTooLong ? 'TOO_LONG' : null,
      fitsRecommended: !anyTooLong && !anyDense,
    });
    container.append(payloadBar);

    const cards = this.prepareDeckCards();
    const isCrayon = this.inkMode === 'crayon';

    const stageWrap = document.createElement('div');
    stageWrap.className = 'qr-a4-stage';

    // Top controls inside A4 preview tray (sheet info + Fronts/Backs toggle + Duplex flip hint in 9-Up mode)
    const controlsBar = document.createElement('div');
    controlsBar.className = 'qr-a4-controls';

    const capacity = this.printMode === 'a4-fold' ? 4 : 9;
    const totalSheets = Math.max(1, Math.ceil(cards.length / capacity));
    const countPill = document.createElement('div');
    countPill.className = 'qr-a4-info-pill';
    countPill.textContent =
      totalSheets > 1 ? `${cards.length}× · ${totalSheets} A4` : `${cards.length}× · A4`;
    controlsBar.append(countPill);

    if (this.printMode === 'a4-9up') {
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'qr-a4-page-toggle';
      toggleBtn.dataset.testid = 'qr-a4-page-toggle';
      toggleBtn.dataset.side = this.a4PageSide;
      const frontActive = this.a4PageSide === 'fronts';
      toggleBtn.innerHTML = `
        <span class="qr-side-chip ${frontActive ? 'is-active' : ''}">${t(this.lang, 'pageFronts')}</span>
        <span class="qr-side-chip ${!frontActive ? 'is-active' : ''}">${t(this.lang, 'pageBacks')}</span>
      `;
      toggleBtn.addEventListener('click', () => {
        toySynth.play('uiPop');
        this.a4PageSide = this.a4PageSide === 'fronts' ? 'backs' : 'fronts';
        this.renderModal();
      });
      controlsBar.append(toggleBtn);

      const duplexHint = document.createElement('div');
      duplexHint.className = 'qr-duplex-hint';
      duplexHint.dataset.testid = 'qr-duplex-hint';
      duplexHint.innerHTML = `<span class="qr-duplex-ic">${getUiIconSvg('duplexFlip')}</span><span>${t(this.lang, 'duplexFlipLongEdge')}</span>`;
      controlsBar.append(duplexHint);
    }

    // Miniature white A4 paper sheet (aspect-ratio 210/297)
    const sheetEl = document.createElement('div');
    sheetEl.className = `qr-a4-preview is-${this.printMode}`;
    sheetEl.dataset.testid = 'qr-a4-preview';
    sheetEl.dataset.printMode = this.printMode;
    sheetEl.dataset.pageSide = this.a4PageSide;
    sheetEl.dataset.inkMode = this.inkMode;

    if (this.printMode === 'a4-fold') {
      const grid = document.createElement('div');
      grid.className = 'qr-mini-fold-grid';
      for (let i = 0; i < 4; i++) {
        const card = cards[i];
        const slot = document.createElement('div');
        slot.className = card ? 'qr-mini-fold-slot' : 'qr-mini-fold-slot is-empty';
        if (card) {
          const frontArtHtml =
            isCrayon && card.crayonSvg
              ? `<div class="qr-mini-thumb card-stage-svg">${card.crayonSvg}</div>`
              : `<img class="qr-mini-thumb" src="${card.thumbDataUrl}" alt="" />`;
          const packSeqBadge =
            this.deckPackMeta !== null && cards.length > 1
              ? `<span class="card-pack-seq is-mini${isCrayon ? ' is-crayon-outline' : ''}">${i + 1}/${cards.length}</span>`
              : '';
          slot.innerHTML = `
            <div class="qr-mini-fold-half qr-mini-fold-front">
              ${packSeqBadge}
              ${frontArtHtml}
            </div>
            <div class="qr-mini-fold-crease" aria-hidden="true"></div>
            <div class="qr-mini-fold-half qr-mini-fold-back">
              <div class="qr-mini-qr">${card.qrSvgMini}</div>
            </div>
          `;
        }
        grid.append(slot);
      }
      sheetEl.append(grid);
    } else {
      const grid = document.createElement('div');
      grid.className = 'qr-mini-9up-grid';
      const firstNine = cards.slice(0, 9);

      if (this.a4PageSide === 'fronts') {
        for (let i = 0; i < 9; i++) {
          const card = firstNine[i];
          const cell = document.createElement('div');
          cell.className = card ? 'qr-mini-9up-cell' : 'qr-mini-9up-cell is-empty';
          cell.dataset.slotIndex = String(i);
          if (card) {
            const badge2p = card.stage.twoPlayer
              ? `<span class="card-badge-2p is-mini${isCrayon ? ' is-crayon-outline' : ''}">${t(this.lang, 'coop')}</span>`
              : '';
            const packSeqBadge =
              this.deckPackMeta !== null && cards.length > 1
                ? `<span class="card-pack-seq is-mini${isCrayon ? ' is-crayon-outline' : ''}">${i + 1}/${cards.length}</span>`
                : '';
            if (isCrayon) {
              cell.innerHTML = `
                ${badge2p}
                ${packSeqBadge}
                <div class="qr-mini-thumb card-stage-svg">${card.crayonSvg ?? ''}</div>
                <span class="qr-mini-crayon-line" aria-hidden="true"></span>
              `;
            } else {
              cell.innerHTML = `
                ${badge2p}
                ${packSeqBadge}
                <img class="qr-mini-thumb" src="${card.thumbDataUrl}" alt="" />
                <span class="qr-mini-title">${card.title}</span>
              `;
            }
          }
          grid.append(cell);
        }
      } else {
        // Horizontally mirrored per row [c2, c1, c0] for duplex registration!
        for (let row = 0; row < 3; row++) {
          for (let col = 2; col >= 0; col--) {
            const srcIdx = row * 3 + col;
            const card = firstNine[srcIdx];
            const cell = document.createElement('div');
            cell.className = card ? 'qr-mini-9up-cell is-back' : 'qr-mini-9up-cell is-empty';
            cell.dataset.duplexSource = String(srcIdx);
            if (card) {
              cell.innerHTML = `<div class="qr-mini-qr">${card.qrSvgMini}</div>`;
            }
            grid.append(cell);
          }
        }
      }
      sheetEl.append(grid);
    }

    stageWrap.append(controlsBar, sheetEl);

    // Footer: Worst-case clarity meter across deck | Save PNG + Print A4 button
    const footer = document.createElement('div');
    footer.className = 'qr-print-footer';

    let worstCard: PreparedPrintCard | null = null;
    for (const c of cards) {
      if (
        !worstCard ||
        c.payloadChars > worstCard.payloadChars ||
        (c.payloadChars === worstCard.payloadChars && c.qrVersion > worstCard.qrVersion)
      ) {
        worstCard = c;
      }
    }
    const anyLocked = cards.some((c) => c.stage.locked === true);

    const clarityMeter = this.buildClarityMeter(
      worstCard
        ? {
            valid: true,
            rawBytes: worstCard.effectiveMode === 'camera' ? worstCard.byteCount : worstCard.rawBytes,
            payloadChars: worstCard.payloadChars,
            maxLimit: worstCard.maxLimit,
            qrVersion: worstCard.qrVersion,
            locked: anyLocked,
          }
        : {
            valid: false,
            rawBytes: LIMITS.MAX_RAW_BYTES + 1,
            payloadChars: LIMITS.MAX_QR_CHARS + 1,
            maxLimit: LIMITS.MAX_QR_CHARS,
            qrVersion: 8,
            locked: anyLocked,
          },
    );

    const actions = document.createElement('div');
    actions.className = 'qr-print-actions';

    const activeCard = cards[0];
    const savePngBtn = document.createElement('button');
    savePngBtn.type = 'button';
    savePngBtn.className = 'toy-btn toy-btn-emerald qr-save-png-btn';
    savePngBtn.dataset.testid = 'qr-save-png-btn';
    savePngBtn.disabled = !activeCard;
    savePngBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('download')}</span><span class="btn-label">${t(this.lang, 'savePng')}</span>`;
    savePngBtn.addEventListener('click', () => {
      if (activeCard) {
        this.exportActiveCardPng(activeCard.stage, activeCard.sim);
      }
    });

    const printBtn = document.createElement('button');
    printBtn.type = 'button';
    printBtn.className = 'toy-btn toy-btn-cobalt qr-print-btn';
    printBtn.dataset.testid = 'qr-print-btn';
    printBtn.disabled = cards.length === 0;
    printBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('print')}</span><span class="btn-label">${t(this.lang, 'printA4')}</span>`;
    printBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.syncPrintSheet();
      window.print();
    });

    actions.append(savePngBtn, printBtn);
    footer.append(clarityMeter, actions);
    container.append(stageWrap, this.buildPrintTipsStrip(), footer);
  }

  private resolvePackShareState(pack: {
    iconId: IconId;
    titleId: TitleId;
    stages: StageData[];
  }): {
    encoded: ReturnType<typeof encodePack>;
    urlRes: ReturnType<typeof encodePackCameraUrl> | null;
    cameraDisabled: boolean;
    resolvedMode: QrLinkMode;
    payload: string | null;
    qrVersion: number | null;
    qrMatrix: QrMatrix | null;
    fitsCardQr: boolean;
    fitsCoverQr: boolean;
  } {
    const encoded = encodePack(pack);
    const urlRes = encoded.ok ? encodePackCameraUrl(encoded.qrText) : null;
    const cameraDisabled = !(urlRes && urlRes.ok && urlRes.fitsQr);

    if (cameraDisabled && this.qrLinkMode === 'camera') {
      this.qrLinkMode = 'offline';
    }
    const resolvedMode: QrLinkMode =
      this.qrLinkMode === 'camera' && !cameraDisabled ? 'camera' : 'offline';

    let payload: string | null = null;
    let qrVersion: number | null = null;
    let fitsCardQr = false;
    let fitsCoverQr = false;

    if (resolvedMode === 'camera' && urlRes && urlRes.ok && urlRes.fitsQr) {
      payload = urlRes.url;
      qrVersion = urlRes.version;
      fitsCardQr = urlRes.fitsCardQr;
      fitsCoverQr = urlRes.fitsQr;
    } else if (encoded.ok && encoded.fitsCoverQr) {
      payload = encoded.qrText;
      qrVersion = encoded.qrVersion;
      fitsCardQr = encoded.fitsCardQr;
      fitsCoverQr = encoded.fitsCoverQr;
    }

    let qrMatrix: QrMatrix | null = null;
    if (payload !== null && qrVersion !== null) {
      try {
        qrMatrix = encodeQrMatrix(payload, { maxVersion: PACK_LIMITS.MAX_COVER_QR_VERSION });
      } catch {
        qrMatrix = null;
      }
    }

    return {
      encoded,
      urlRes,
      cameraDisabled,
      resolvedMode,
      payload,
      qrVersion,
      qrMatrix,
      fitsCardQr,
      fitsCoverQr,
    };
  }

  private preparePackThumbs(stages: StageData[]): Array<{ title: string; thumbDataUrl: string }> {
    const keyParts: string[] = [];
    const validStages: StageData[] = [];
    for (const s of stages) {
      const enc = encodeStage(s);
      if (!enc.ok) continue;
      keyParts.push(enc.qrText);
      validStages.push(s);
    }

    const cacheKey = `${keyParts.join(',')}::${this.lang}`;
    if (this.packThumbCacheKey === cacheKey) {
      return this.packThumbCache;
    }

    const thumbs: Array<{ title: string; thumbDataUrl: string }> = [];
    const scratchCanvas = document.createElement('canvas');
    for (let i = 0; i < validStages.length; i++) {
      const st = validStages[i]!;
      const sim = createSim(st);
      let thumbDataUrl = '';
      try {
        this.renderer.renderThumbnailToCanvas(scratchCanvas, st, sim, 240, 260);
        thumbDataUrl = scratchCanvas.toDataURL('image/png');
      } catch {
        thumbDataUrl = '';
      }
      thumbs.push({
        title: formatCardTitle(this.lang, st.iconId, st.titleId),
        thumbDataUrl,
      });
    }

    this.packThumbCacheKey = cacheKey;
    this.packThumbCache = thumbs;
    return thumbs;
  }

  private buildPackShareView(
    container: HTMLElement,
    pack: { iconId: IconId; titleId: TitleId; stages: StageData[] },
  ): void {
    const state = this.resolvePackShareState(pack);
    const thumbs = this.preparePackThumbs(pack.stages);
    const iconBg = CARD_ICON_BG[pack.iconId] ?? CARD_ICON_BG[0];
    const packTitle = formatCardTitle(this.lang, pack.iconId, pack.titleId);

    // 1. Top Header Card (.qr-pack-hero)
    const hero = document.createElement('div');
    hero.className = 'qr-pack-hero';

    const heroMeta = document.createElement('div');
    heroMeta.className = 'qr-pack-hero-meta';
    heroMeta.innerHTML = `
      <span class="qr-pack-hero-emblem" style="background:${iconBg}">${getCardIconSvg(pack.iconId)}</span>
      <div class="qr-pack-hero-text">
        <div class="qr-pack-hero-title">${packTitle}</div>
        <span class="qr-pack-hero-count">${pack.stages.length} ${t(this.lang, 'stackMapsCount')}</span>
      </div>
    `;

    const heroThumbs = document.createElement('div');
    heroThumbs.className = 'qr-pack-hero-thumbs';
    const previewLimit = Math.min(4, thumbs.length);
    for (let i = 0; i < previewLimit; i++) {
      const item = thumbs[i]!;
      if (item.thumbDataUrl) {
        const img = document.createElement('img');
        img.className = 'qr-pack-hero-thumb';
        img.src = item.thumbDataUrl;
        img.alt = item.title;
        heroThumbs.append(img);
      }
    }
    if (pack.stages.length > 4) {
      const more = document.createElement('span');
      more.className = 'qr-pack-hero-more';
      more.textContent = `+${pack.stages.length - 4}`;
      heroThumbs.append(more);
    }

    hero.append(heroMeta, heroThumbs);

    // 2. Payload Toggle Bar (Offline PBP1: vs Camera Link #PBP1:...) + Compatibility Pill
    const payloadBar = document.createElement('div');
    payloadBar.className = 'qr-payload-bar';
    payloadBar.dataset.testid = 'qr-payload-bar';

    const toggle = document.createElement('div');
    toggle.className = 'qr-payload-toggle';
    toggle.setAttribute('role', 'group');

    const offlineBtn = document.createElement('button');
    offlineBtn.type = 'button';
    const offlineActive = state.resolvedMode === 'offline';
    offlineBtn.className = `qr-payload-btn ${offlineActive ? 'is-selected is-offline' : ''}`;
    offlineBtn.dataset.testid = 'qr-mode-offline';
    offlineBtn.setAttribute('aria-pressed', String(offlineActive));
    offlineBtn.innerHTML = `<span class="qr-payload-ic">${getUiIconSvg('airplane')}</span><span>${t(this.lang, 'qrModeOffline')}</span>`;
    offlineBtn.addEventListener('click', () => {
      if (this.qrLinkMode === 'offline') return;
      toySynth.play('uiPop');
      this.qrLinkMode = 'offline';
      this.renderModal();
      this.syncPrintSheet();
    });

    const urlBtn = document.createElement('button');
    urlBtn.type = 'button';
    const urlActive = state.resolvedMode === 'camera' && !state.cameraDisabled;
    urlBtn.className = `qr-payload-btn ${urlActive ? 'is-selected is-camera' : ''}`;
    urlBtn.dataset.testid = 'qr-mode-url';
    urlBtn.disabled = state.cameraDisabled;
    urlBtn.setAttribute('aria-pressed', String(urlActive));
    urlBtn.innerHTML = `<span class="qr-payload-ic">${getUiIconSvg('link')}</span><span>${t(this.lang, 'qrModeLink')}</span>`;
    urlBtn.addEventListener('click', () => {
      if (state.cameraDisabled || this.qrLinkMode === 'camera') return;
      toySynth.play('uiPop');
      this.qrLinkMode = 'camera';
      this.renderModal();
      this.syncPrintSheet();
    });

    toggle.append(offlineBtn, urlBtn);

    const compatPill = document.createElement('div');
    compatPill.dataset.testid = 'pack-qr-compat';
    const byteLabel = state.encoded.ok
      ? `${state.encoded.byteLength}B`
      : `>${PACK_LIMITS.MAX_RAW_BYTES}B`;
    const charLabel = state.payload
      ? `${state.payload.length}c`
      : state.encoded.ok
        ? `${state.encoded.qrChars}c`
        : '>';
    const statsText = `${byteLabel} · ${charLabel} · V${state.qrVersion ?? '-'}`;
    compatPill.title = statsText;
    compatPill.dataset.qrStats = statsText;

    if (state.fitsCardQr && state.qrVersion !== null) {
      compatPill.className = 'qr-pack-compat gauge-green';
      compatPill.innerHTML = `<span class="qr-hint-ic">${getUiIconSvg('checkOk')}</span><span>${t(this.lang, 'packCardReady')} (V${state.qrVersion})</span>`;
    } else if (state.fitsCoverQr && state.qrVersion !== null) {
      compatPill.className = 'qr-pack-compat gauge-amber';
      compatPill.innerHTML = `<span class="qr-hint-ic">${getUiIconSvg('qr')}</span><span>${t(this.lang, 'packQrReady')} (V${state.qrVersion})</span>`;
    } else {
      compatPill.className = 'qr-pack-compat gauge-amber';
      compatPill.innerHTML = `<span class="qr-hint-ic">${getUiIconSvg('link')}</span><span>${t(this.lang, 'packLinkOnly')}</span>`;
    }

    payloadBar.append(toggle, compatPill);

    // 3. Crisp QR Plate (data-testid="pack-qr-svg")
    const qrWrap = document.createElement('div');
    qrWrap.className = 'qr-pack-qr-wrap';

    const qrPlate = document.createElement('div');
    qrPlate.className = 'qr-pack-qr-plate';
    qrPlate.dataset.testid = 'pack-qr-svg';
    qrPlate.dataset.qrMode = state.resolvedMode;

    if (state.qrMatrix) {
      qrPlate.innerHTML = renderQrSvg(state.qrMatrix, { quietZone: 4, sizePx: 216 });
    } else {
      qrPlate.innerHTML = `
        <div class="qr-pack-fallback">
          <div class="qr-overflow-icon">${getUiIconSvg('frogCurious')}</div>
          <span>${t(this.lang, 'packLinkOnly')}</span>
        </div>
      `;
    }
    qrWrap.append(qrPlate);

    // 4. Action Row (all >= 48px tall .toy-btn)
    const actionsRow = document.createElement('div');
    actionsRow.className = 'qr-pack-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = `toy-btn toy-btn-cream qr-pack-copy-btn${this.packCopyFeedback ? ' is-copied' : ''}`;
    copyBtn.dataset.testid = 'pack-copy-link-btn';
    copyBtn.disabled = !(state.urlRes && state.urlRes.ok);
    copyBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg(this.packCopyFeedback ? 'checkOk' : 'link')}</span><span class="btn-label">${t(this.lang, this.packCopyFeedback ? 'linkCopied' : 'copyPackLink')}</span>`;
    copyBtn.addEventListener('click', () => {
      if (!state.urlRes || !state.urlRes.ok) return;
      void this.copyPackLink(state.urlRes.url, copyBtn);
    });

    const printCoverBtn = document.createElement('button');
    printCoverBtn.type = 'button';
    printCoverBtn.className = 'toy-btn toy-btn-cobalt qr-pack-print-cover-btn';
    printCoverBtn.dataset.testid = 'pack-print-cover-btn';
    printCoverBtn.disabled = !state.qrMatrix;
    printCoverBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('print')}</span><span class="btn-label">${t(this.lang, 'printPackCover')}</span>`;
    printCoverBtn.addEventListener('click', () => {
      if (!state.qrMatrix) return;
      toySynth.play('uiPop');
      this.syncPackCoverPrintSheet(pack, state.qrMatrix, state.resolvedMode);
      window.print();
    });

    const printCardsBtn = document.createElement('button');
    printCardsBtn.type = 'button';
    printCardsBtn.className = 'toy-btn toy-btn-emerald qr-pack-print-cards-btn';
    printCardsBtn.dataset.testid = 'pack-print-cards-btn';
    printCardsBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('sheetGrid')}</span><span class="btn-label">${t(this.lang, 'printPackCards')}</span>`;
    printCardsBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.openDeck(pack.stages, this.lang, { iconId: pack.iconId, titleId: pack.titleId });
    });

    actionsRow.append(copyBtn, printCoverBtn, printCardsBtn);
    container.append(hero, payloadBar, qrWrap, actionsRow);
  }

  private async copyPackLink(url: string, btn: HTMLButtonElement): Promise<void> {
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(url);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.pointerEvents = 'none';
        document.body.append(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      } catch {
        // Ignore clipboard fallback errors
      }
    }

    toySynth.play('uiPop');
    this.packCopyFeedback = true;
    if (btn.isConnected) {
      btn.classList.add('is-copied');
      btn.innerHTML = `<span class="btn-icon">${getUiIconSvg('checkOk')}</span><span class="btn-label">${t(this.lang, 'linkCopied')}</span>`;
    }

    this.clearPackCopyTimer();
    this.packCopyTimer = window.setTimeout(() => {
      this.packCopyTimer = null;
      this.packCopyFeedback = false;
      if (btn.isConnected) {
        btn.classList.remove('is-copied');
        btn.innerHTML = `<span class="btn-icon">${getUiIconSvg('link')}</span><span class="btn-label">${t(this.lang, 'copyPackLink')}</span>`;
      }
    }, 1800);
  }

  private buildScanTab(container: HTMLElement): void {
    // 2-pill mode toggle: 1 Card | Scan Pack
    const modeToggle = document.createElement('div');
    modeToggle.className = 'qr-scan-mode-toggle';
    modeToggle.dataset.testid = 'qr-scan-mode-toggle';
    modeToggle.setAttribute('role', 'group');

    const singleBtn = document.createElement('button');
    singleBtn.type = 'button';
    singleBtn.className = `qr-scan-mode-btn${this.scanMode === 'single' ? ' is-selected' : ''}`;
    singleBtn.dataset.testid = 'qr-scan-mode-single';
    singleBtn.setAttribute('aria-pressed', String(this.scanMode === 'single'));
    singleBtn.innerHTML = `<span class="qr-mode-ic">${getUiIconSvg('qr')}</span><span>${t(this.lang, 'scanSingleMode')}</span>`;
    singleBtn.addEventListener('click', () => this.setScanMode('single'));

    const stackBtn = document.createElement('button');
    stackBtn.type = 'button';
    stackBtn.className = `qr-scan-mode-btn${this.scanMode === 'stack' ? ' is-selected' : ''}`;
    stackBtn.dataset.testid = 'qr-scan-mode-stack';
    stackBtn.setAttribute('aria-pressed', String(this.scanMode === 'stack'));
    stackBtn.innerHTML = `<span class="qr-mode-ic">${getUiIconSvg('pack')}</span><span>${t(this.lang, 'scanStackMode')}</span>`;
    stackBtn.addEventListener('click', () => this.setScanMode('stack'));

    this.scanModeSingleBtnEl = singleBtn;
    this.scanModeStackBtnEl = stackBtn;
    modeToggle.append(singleBtn, stackBtn);

    const actionsRow = document.createElement('div');
    actionsRow.className = 'qr-scan-actions';

    // Button 1: Live Camera Scan (56px)
    const camBtn = document.createElement('button');
    camBtn.type = 'button';
    camBtn.className = 'toy-btn toy-btn-cobalt qr-scan-big-btn';
    camBtn.dataset.testid = 'qr-camera-btn';
    camBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('camera')}</span><span class="btn-label">${t(this.lang, 'cameraScan')}</span>`;
    camBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      if (this.cameraActive) {
        this.stopCamera();
      } else {
        void this.beginCameraScan();
      }
    });
    this.cameraBtnEl = camBtn;

    // Button 2: Upload Photo (56px label containing accessible <input type="file">)
    const uploadWrap = document.createElement('label');
    uploadWrap.className = 'toy-btn toy-btn-emerald qr-scan-big-btn qr-upload-label';

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.className = 'qr-file-input';
    fileInput.dataset.testid = 'qr-file-input';
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      void this.handlePhotoUpload(file);
    });

    uploadWrap.innerHTML = `<span class="btn-icon">${getUiIconSvg('upload')}</span><span class="btn-label">${t(this.lang, 'uploadPhoto')}</span>`;
    uploadWrap.append(fileInput);

    actionsRow.append(camBtn, uploadWrap);

    // Camera viewfinder box (collapses cleanly when idle, opens with rounded brackets when live)
    const viewfinder = document.createElement('div');
    viewfinder.className = 'qr-viewfinder';
    const video = document.createElement('video');
    video.className = 'qr-video';
    video.playsInline = true;
    video.muted = true;
    video.autoplay = true;
    const frame = document.createElement('div');
    frame.className = 'qr-reticle';
    frame.setAttribute('aria-hidden', 'true');
    viewfinder.append(video, frame);
    this.viewfinderEl = viewfinder;
    this.videoEl = video;

    // Calm visual status panel
    const statusBox = document.createElement('div');
    statusBox.className = 'qr-scan-status';
    statusBox.dataset.testid = 'qr-scan-status';
    statusBox.dataset.status = 'idle';
    const idleText =
      this.scanMode === 'stack'
        ? this.scannedStack.length > 0
          ? `${this.scannedStack.length}/${COLLECTION_LIMITS.MAX_CARDS} ${t(this.lang, 'stackMapsCount')}`
          : t(this.lang, 'scanStackHint')
        : t(this.lang, 'offlineReady');
    statusBox.innerHTML = `<span class="scan-status-icon">${getUiIconSvg('cardScan')}</span><span class="scan-status-text">${idleText}</span>`;
    this.scanStatusEl = statusBox;

    // Multi-card Scan Pack tray (kept in its own container so updates never disturb live <video>)
    const stackTray = document.createElement('div');
    stackTray.className = 'qr-scan-stack-tray';
    stackTray.dataset.testid = 'qr-scan-stack-tray';
    this.scanStackTrayEl = stackTray;

    container.append(modeToggle, actionsRow, viewfinder, statusBox, stackTray);
    this.renderScanStackTray();
  }

  private setScanMode(mode: 'single' | 'stack'): void {
    if (this.scanMode === mode) return;
    toySynth.play('uiPop');
    this.scanMode = mode;
    if (this.scanModeSingleBtnEl) {
      const active = mode === 'single';
      this.scanModeSingleBtnEl.classList.toggle('is-selected', active);
      this.scanModeSingleBtnEl.setAttribute('aria-pressed', String(active));
    }
    if (this.scanModeStackBtnEl) {
      const active = mode === 'stack';
      this.scanModeStackBtnEl.classList.toggle('is-selected', active);
      this.scanModeStackBtnEl.setAttribute('aria-pressed', String(active));
    }
    if (this.scanStatusEl && this.scanStatusEl.dataset.status === 'idle') {
      const idleText =
        mode === 'stack'
          ? this.scannedStack.length > 0
            ? `${this.scannedStack.length}/${COLLECTION_LIMITS.MAX_CARDS} ${t(this.lang, 'stackMapsCount')}`
            : t(this.lang, 'scanStackHint')
          : t(this.lang, 'offlineReady');
      this.setScanStatus('idle', 'cardScan', idleText);
    }
    this.renderScanStackTray();
  }

  private setScanStatus(
    status: 'idle' | 'ok' | 'error',
    icon: 'cardScan' | 'checkOk' | 'frogCurious',
    text: string,
    errorCode?: ScanErrorCode,
  ): void {
    if (!this.scanStatusEl) return;
    this.scanStatusEl.dataset.status = status;
    if (errorCode) {
      this.scanStatusEl.dataset.errorCode = errorCode;
    } else {
      delete this.scanStatusEl.dataset.errorCode;
    }
    this.scanStatusEl.classList.toggle('is-ok', status === 'ok');
    this.scanStatusEl.classList.toggle('is-error', status === 'error');
    this.scanStatusEl.innerHTML = `<span class="scan-status-icon">${getUiIconSvg(icon)}</span><span class="scan-status-text">${text}</span>`;
  }

  private renderScanStackTray(): void {
    const tray = this.scanStackTrayEl;
    if (!tray) return;

    if (this.scanMode !== 'stack') {
      tray.hidden = true;
      tray.innerHTML = '';
      return;
    }

    tray.hidden = false;
    tray.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'qr-scan-stack-head';
    head.textContent = `${this.scannedStack.length}/${COLLECTION_LIMITS.MAX_CARDS} ${t(this.lang, 'stackMapsCount')}`;

    const list = document.createElement('div');
    list.className = 'qr-scan-stack-list';

    for (let i = 0; i < this.scannedStack.length; i++) {
      const item = this.scannedStack[i]!;
      const pill = document.createElement('div');
      pill.className = 'qr-scan-stack-pill';
      pill.dataset.testid = `qr-scan-stack-item-${i}`;

      const idxSpan = document.createElement('span');
      idxSpan.className = 'qr-scan-stack-idx';
      idxSpan.textContent = String(i + 1);

      const iconSpan = document.createElement('span');
      iconSpan.className = 'qr-scan-stack-ic';
      iconSpan.style.background = CARD_ICON_BG[item.stage.iconId] ?? CARD_ICON_BG[0];
      iconSpan.innerHTML = getCardIconSvg(item.stage.iconId);

      const titleSpan = document.createElement('span');
      titleSpan.className = 'qr-scan-stack-title';
      titleSpan.textContent = formatCardTitle(this.lang, item.stage.iconId, item.stage.titleId);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'qr-scan-stack-remove';
      removeBtn.dataset.testid = `qr-scan-stack-remove-${i}`;
      removeBtn.setAttribute('aria-label', t(this.lang, 'deleteRule'));
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => {
        this.scannedStack.splice(i, 1);
        toySynth.play('uiPop');
        this.renderScanStackTray();
        if (this.scannedStack.length === 0) {
          this.setScanStatus('idle', 'cardScan', t(this.lang, 'scanStackHint'));
        } else {
          this.setScanStatus(
            'ok',
            'checkOk',
            `${this.scannedStack.length}/${COLLECTION_LIMITS.MAX_CARDS} ${t(this.lang, 'stackMapsCount')}`,
          );
        }
      });

      pill.append(idxSpan, iconSpan, titleSpan, removeBtn);
      list.append(pill);
    }

    const actions = document.createElement('div');
    actions.className = 'qr-scan-stack-actions';

    const canPlayOrSave = this.scannedStack.length >= COLLECTION_LIMITS.MIN_CARDS;

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'toy-btn toy-btn-emerald qr-scan-stack-play-btn';
    playBtn.dataset.testid = 'qr-scan-play-stack-btn';
    playBtn.disabled = !canPlayOrSave;
    playBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('play')}</span><span class="btn-label">${t(this.lang, 'playStack')}</span>`;
    playBtn.addEventListener('click', () => {
      if (this.scannedStack.length < COLLECTION_LIMITS.MIN_CARDS) return;
      const stages = this.scannedStack.map((entry) => cloneStage(entry.stage));
      const qrTexts = this.scannedStack.map((entry) => entry.qrText);
      const first = stages[0]!;
      const pack: PackData = {
        version: PACK_SCHEMA_VERSION,
        iconId: first.iconId,
        titleId: first.titleId,
        stages,
      };
      const enc = encodePack(pack);
      const packQrText = enc.ok ? enc.qrText : '';
      toySynth.play('scanOk');
      if (this.callbacks.onImportStackStages) {
        this.callbacks.onImportStackStages(stages, qrTexts);
      } else {
        this.callbacks.onImportPack?.(pack, packQrText);
      }
      this.close();
    });

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'toy-btn toy-btn-cobalt qr-scan-stack-save-btn';
    saveBtn.dataset.testid = 'qr-scan-save-stack-btn';
    saveBtn.disabled = !canPlayOrSave || this.locked;
    saveBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('save')}</span><span class="btn-label">${t(this.lang, 'savePackToBox')}</span>`;
    saveBtn.addEventListener('click', () => {
      if (this.scannedStack.length < COLLECTION_LIMITS.MIN_CARDS || this.locked) return;
      const qrTexts = this.scannedStack.map((entry) => entry.qrText);
      const first = this.scannedStack[0]!;
      const res = collectionStore.saveCollection(
        qrTexts,
        first.stage.iconId,
        first.stage.titleId,
      );
      if (res.ok) {
        toySynth.play('scanOk');
        this.setScanStatus('ok', 'checkOk', t(this.lang, 'stackSaved'));
      } else {
        toySynth.play('scanErr');
        const msg =
          res.code === 'COLLECTIONS_FULL'
            ? t(this.lang, 'stackFullWarn')
            : t(this.lang, 'scanRetry');
        this.setScanStatus('error', 'frogCurious', msg);
      }
    });

    actions.append(playBtn, saveBtn);
    tray.append(head, list, actions);
  }

  private async beginCameraScan(): Promise<void> {
    if (!this.videoEl || !this.viewfinderEl || !this.cameraBtnEl) return;
    this.stopCamera();
    this.cameraActive = true;
    this.viewfinderEl.classList.add('is-live');
    this.cameraBtnEl.classList.add('is-active');
    this.cameraBtnEl.innerHTML = `<span class="btn-icon">${getUiIconSvg('stop')}</span><span class="btn-label">${t(this.lang, 'stopCamera')}</span>`;

    try {
      const handle = await startCameraScanAny(
        this.videoEl,
        (res) => this.handleScanAnyResult(res),
        (code) => this.showScanError(code),
        { keepAlive: () => this.scanMode === 'stack' },
      );
      if (!this.cameraActive || !this.isOpen()) {
        handle.stop();
        return;
      }
      this.cameraHandle = handle;
    } catch {
      this.stopCamera();
      this.showScanError('CAMERA_UNAVAILABLE');
    }
  }

  private async handlePhotoUpload(file: File): Promise<void> {
    this.stopCamera();
    try {
      const res = await decodeAnyQrFromFile(file);
      this.handleScanAnyResult(res);
    } catch {
      this.showScanError('IMAGE_LOAD_FAILED');
    }
  }

  private handleScanAnyResult(res: ScanAnyResult): void {
    if (!res.ok) {
      this.showScanError(res.code);
      return;
    }

    if (res.kind === 'pack') {
      this.stopCamera();
      toySynth.play('scanOk');
      this.setScanStatus('ok', 'checkOk', t(this.lang, 'packScanned'));
      this.callbacks.onImportPack?.(res.pack, res.qrText);
      this.clearAutoClose();
      this.autoCloseTimer = window.setTimeout(() => {
        this.autoCloseTimer = null;
        this.close();
      }, 320);
      return;
    }

    if (this.scanMode === 'single') {
      this.stopCamera();
      toySynth.play('scanOk');
      this.setScanStatus('ok', 'checkOk', t(this.lang, 'scanSuccess'));
      // Load immediately into Play mode so there is never a timing race
      this.callbacks.onImportStage(res.stage, res.qrText);
      this.clearAutoClose();
      this.autoCloseTimer = window.setTimeout(() => {
        this.autoCloseTimer = null;
        this.close();
      }, 320);
      return;
    }

    // Multi-card Scan Pack mode: keep camera alive & update stack tray in-place
    if (this.scannedStack.some((entry) => entry.qrText === res.qrText)) {
      return;
    }
    if (this.scannedStack.length >= COLLECTION_LIMITS.MAX_CARDS) {
      toySynth.play('scanErr');
      this.setScanStatus('error', 'frogCurious', t(this.lang, 'packMaxWarn'));
      return;
    }

    let thumbUrl = '';
    try {
      const c = document.createElement('canvas');
      this.renderer.renderThumbnailToCanvas(c, res.stage, createSim(res.stage), 144, 156);
      thumbUrl = c.toDataURL('image/png');
    } catch {
      thumbUrl = '';
    }

    this.scannedStack.push({
      stage: cloneStage(res.stage),
      qrText: res.qrText,
      thumbUrl,
    });
    toySynth.play('scanOk');
    const cardTitle = formatCardTitle(this.lang, res.stage.iconId, res.stage.titleId);
    this.setScanStatus(
      'ok',
      'checkOk',
      `${this.scannedStack.length}/${COLLECTION_LIMITS.MAX_CARDS} · ${cardTitle}`,
    );
    this.renderScanStackTray();
  }

  private showScanError(code: ScanErrorCode): void {
    toySynth.play('scanErr');
    if (code === 'CAMERA_DENIED' || code === 'CAMERA_UNAVAILABLE') {
      this.stopCamera();
    }
    const msgKey: StringKey =
      code === 'CAMERA_DENIED' || code === 'CAMERA_UNAVAILABLE'
        ? 'scanCameraErr'
        : 'scanRetry';
    this.setScanStatus('error', 'frogCurious', t(this.lang, msgKey), code);
  }

  private prepareDeckCards(): PreparedPrintCard[] {
    const sourceStages = this.deck.length > 0 ? this.deck : this.stage ? [this.stage] : [];
    const encodedEntries: Array<{
      index: number;
      stage: StageData;
      qrText: string;
      rawBytes: number;
      qrChars: number;
    }> = [];
    const keyParts: string[] = [];

    for (let i = 0; i < sourceStages.length; i++) {
      const stage = sourceStages[i];
      if (!stage) continue;
      const encoded = encodeStage(stage);
      if (!encoded.ok) continue;
      encodedEntries.push({
        index: i,
        stage,
        qrText: encoded.qrText,
        rawBytes: encoded.byteLength,
        qrChars: encoded.qrChars,
      });
      keyParts.push(encoded.qrText);
    }

    const packMetaKey = this.deckPackMeta
      ? `${this.deckPackMeta.iconId}:${this.deckPackMeta.titleId}`
      : 'none';
    const cacheKey = `${keyParts.join(',')}::${packMetaKey}::${this.qrLinkMode}::${this.inkMode}::${this.lang}`;
    if (this.deckCacheKey === cacheKey) {
      return this.deckCacheCards;
    }

    const prepared: PreparedPrintCard[] = [];
    const isCrayon = this.inkMode === 'crayon';
    const scratchCanvas = isCrayon ? null : document.createElement('canvas');

    for (const entry of encodedEntries) {
      const { index, stage, qrText, rawBytes, qrChars } = entry;
      const sim = index === 0 && this.sim && stage === this.stage ? this.sim : createSim(stage);
      // Graceful per-card fallback to raw PB1: if Camera Link exceeds 213 B or has no base
      const resolved = this.resolvePayloadForRaw(qrText, qrChars, this.qrLinkMode);
      const matrix = encodeQrMatrix(resolved.payloadText);
      const qrSvgPrint = renderQrSvg(matrix, { quietZone: 4, sizePx: 260 });
      const qrSvgMini = renderQrSvg(matrix, { quietZone: 4, sizePx: 96 });

      let thumbDataUrl = '';
      let crayonSvg: string | null = null;
      if (isCrayon) {
        crayonSvg = renderCrayonSceneSvg(stage);
      } else if (scratchCanvas) {
        this.renderer.renderThumbnailToCanvas(scratchCanvas, stage, sim, 480, 520);
        thumbDataUrl = scratchCanvas.toDataURL('image/png');
      }

      const title = formatCardTitle(this.lang, stage.iconId, stage.titleId);

      prepared.push({
        stage,
        sim,
        title,
        qrText,
        payloadText: resolved.payloadText,
        effectiveMode: resolved.effectiveMode,
        rawBytes,
        qrChars,
        byteCount: resolved.byteCount,
        payloadChars: resolved.payloadText.length,
        maxLimit: resolved.maxLimit,
        fitsRecommended: resolved.fitsRecommended,
        qrVersion: matrix.version,
        qrMatrix: matrix,
        qrSvgPrint,
        qrSvgMini,
        thumbDataUrl,
        crayonSvg,
      });
    }

    this.deckCacheKey = cacheKey;
    this.deckCacheCards = prepared;
    return prepared;
  }

  private createPrintFrontEl(
    card: PreparedPrintCard,
    cardIdx?: number,
    totalCards?: number,
  ): HTMLDivElement {
    const isWinter = card.stage.themeId === THEME.WINTER;
    const isCrayon = this.inkMode === 'crayon';
    const front = document.createElement('div');
    front.className = `print-card print-card-front ${isWinter ? 'is-winter-card' : ''}`;
    if (isWinter) {
      front.insertAdjacentHTML('beforeend', this.createWinterCornersMarkup(true));
    }

    let frontArt: HTMLElement;
    if (isCrayon) {
      const svgWrap = document.createElement('div');
      svgWrap.className = 'print-stage-svg';
      svgWrap.innerHTML = card.crayonSvg ?? renderCrayonSceneSvg(card.stage);
      frontArt = svgWrap;
    } else {
      const frontImg = document.createElement('img');
      frontImg.className = 'print-stage-img';
      frontImg.src = card.thumbDataUrl;
      frontImg.alt = card.title;
      frontArt = frontImg;
    }

    if (card.stage.twoPlayer) {
      const badge2p = document.createElement('span');
      badge2p.className = `print-badge-2p ${isCrayon ? 'is-crayon-outline' : ''}`;
      badge2p.textContent = t(this.lang, 'coop');
      front.append(badge2p);
    }

    if (
      this.deckPackMeta !== null &&
      totalCards !== undefined &&
      totalCards > 1 &&
      cardIdx !== undefined
    ) {
      const seqEl = document.createElement('span');
      seqEl.className = `print-pack-seq${isCrayon ? ' is-crayon-outline' : ''}`;
      seqEl.textContent = `${cardIdx + 1}/${totalCards}`;
      front.append(seqEl);
    }

    const iconBg = CARD_ICON_BG[card.stage.iconId] ?? CARD_ICON_BG[0];
    const frontTitle = document.createElement('div');
    if (isCrayon) {
      frontTitle.className = 'print-card-title is-crayon-ribbon';
      frontTitle.innerHTML = `<span class="print-title-emblem is-crayon-outline">${getCardIconSvg(card.stage.iconId)}</span><span class="print-crayon-line" aria-hidden="true"></span>`;
    } else {
      frontTitle.className = 'print-card-title';
      const emblemEl = document.createElement('span');
      emblemEl.className = 'print-title-emblem';
      emblemEl.style.background = iconBg;
      emblemEl.innerHTML = getCardIconSvg(card.stage.iconId);
      const textEl = document.createElement('span');
      textEl.className = 'print-title-text';
      textEl.textContent = card.title;
      frontTitle.append(emblemEl, textEl);
    }

    const frontRules = document.createElement('div');
    frontRules.className = isCrayon ? 'print-card-rules is-crayon-outline' : 'print-card-rules';
    const r0 = card.stage.rules[0];
    if (r0) {
      frontRules.innerHTML = `
        <span class="print-mini-ic">${getSubjectSvg(r0.subject)}</span>
        <span class="print-dot">•</span>
        <span class="print-mini-ic">${getTriggerSvg(r0.trigger)}</span>
        <span class="print-dot">•</span>
        <span class="print-mini-ic">${getActionSvg(r0.action)}</span>
      `;
    } else {
      frontRules.innerHTML = `<span class="print-mini-ic">${getUiIconSvg('frogBadge')}</span>`;
    }

    front.append(frontArt, frontTitle, frontRules);
    return front;
  }

  private createPrintBackEl(card: PreparedPrintCard): HTMLDivElement {
    const isWinter = card.stage.themeId === THEME.WINTER;
    const isCrayon = this.inkMode === 'crayon';
    const back = document.createElement('div');
    back.className = `print-card print-card-back ${isWinter ? 'is-winter-card' : ''}`;
    const iconBg = CARD_ICON_BG[card.stage.iconId] ?? CARD_ICON_BG[0];
    const pillStyle = isCrayon ? '' : ` style="background:${iconBg}"`;
    back.innerHTML = `
      ${isWinter ? this.createWinterCornersMarkup(true) : ''}
      <div class="print-frog-pill${isCrayon ? ' is-crayon-outline' : ''}"${pillStyle}>${getCardIconSvg(card.stage.iconId)}</div>
      <div class="print-qr-plate">${card.qrSvgPrint}</div>
      <div class="print-card-foot">
        ${this.createBackFooterIconsMarkup(card.effectiveMode, true)}
        <span class="print-dot">·</span>
        <span class="print-foot-url">pbjloops.org/b</span>
      </div>
    `;
    return back;
  }

  private createA4LegendEl(kind: 'fold' | '9up-front' | '9up-back'): HTMLDivElement {
    const legend = document.createElement('div');
    legend.className = 'print-sheet-legend';
    legend.setAttribute('aria-hidden', 'true');

    const scaleItem = `
      <span class="print-legend-item">
        <span class="print-legend-ic">${getUiIconSvg('scale100')}</span>
        <span>${t(this.lang, 'printScale100')}</span>
      </span>
    `;

    if (kind === 'fold') {
      legend.innerHTML = `
        ${scaleItem}
        <span class="print-legend-sep">·</span>
        <span class="print-legend-item">
          <span class="print-legend-ic">${getUiIconSvg('scissors')}</span>
          <span class="print-legend-dash"></span>
        </span>
        <span class="print-legend-sep">·</span>
        <span class="print-legend-item">
          <span class="print-legend-ic">${getUiIconSvg('fold')}</span>
          <span class="print-legend-fold"></span>
        </span>
        <span class="print-legend-sep">·</span>
        <span class="print-legend-url">pbjloops.org/b</span>
      `;
    } else {
      const pageLabel = kind === '9up-front' ? '1/2' : '2/2';
      legend.innerHTML = `
        ${scaleItem}
        <span class="print-legend-sep">·</span>
        <span class="print-legend-item">
          <span class="print-legend-ic">${getUiIconSvg('scissors')}</span>
          <span class="print-legend-dash"></span>
        </span>
        <span class="print-legend-sep">·</span>
        <span class="print-legend-page">${pageLabel}</span>
        <span class="print-legend-sep">·</span>
        <span class="print-legend-url">pbjloops.org/b</span>
      `;
    }
    return legend;
  }

  private syncPackCoverPrintSheet(
    pack: { iconId: IconId; titleId: TitleId; stages: StageData[] },
    qrMatrix: QrMatrix,
    mode: QrLinkMode,
  ): void {
    this.printSheetEl.innerHTML = '';
    this.printSheetEl.dataset.printMode = 'pack-cover';
    this.printSheetEl.dataset.qrMode = mode;
    this.printSheetEl.dataset.inkMode = 'color';
    this.printSheetEl.classList.remove('is-crayon-mode');

    const page = document.createElement('div');
    page.className = 'print-a4-page print-pack-cover-page';
    page.dataset.testid = 'print-pack-cover-page';

    const iconBg = CARD_ICON_BG[pack.iconId] ?? CARD_ICON_BG[0];
    const packTitle = formatCardTitle(this.lang, pack.iconId, pack.titleId);

    const header = document.createElement('div');
    header.className = 'print-pack-header';
    header.innerHTML = `
      <span class="print-pack-emblem" style="background:${iconBg}">${getCardIconSvg(pack.iconId)}</span>
      <div class="print-pack-heading">
        <div class="print-pack-title">${packTitle}</div>
        <div class="print-pack-count">${pack.stages.length} ${t(this.lang, 'stackMapsCount')}</div>
      </div>
    `;

    const qrPlate = document.createElement('div');
    qrPlate.className = 'print-pack-qr-plate';
    qrPlate.innerHTML = renderQrSvg(qrMatrix, { quietZone: 4, sizePx: 420 });

    const thumbs = this.preparePackThumbs(pack.stages).slice(0, 9);
    const strip = document.createElement('div');
    strip.className = 'print-pack-thumbs';
    for (let i = 0; i < thumbs.length; i++) {
      const item = thumbs[i]!;
      const thumbBox = document.createElement('div');
      thumbBox.className = 'print-pack-thumb-item';
      thumbBox.innerHTML = `
        <span class="print-pack-thumb-num">${i + 1}</span>
        ${item.thumbDataUrl ? `<img class="print-pack-thumb-img" src="${item.thumbDataUrl}" alt="${item.title}" />` : ''}
      `;
      strip.append(thumbBox);
    }

    const footer = document.createElement('div');
    footer.className = 'print-pack-foot';
    footer.innerHTML = `${this.createBackFooterIconsMarkup(mode, true)}<span class="print-dot">·</span><span class="print-foot-url">pbjloops.org/b</span>`;

    page.append(header, qrPlate, strip, footer);
    this.printSheetEl.append(page);
  }

  /**
   * Populates the hidden @media print sheet for the active print mode:
   * - 'pack-cover': A4 Pack Cover page with 95mm x 95mm PBP1: / Camera Link QR
   * - 'single': exact v0.1 55mm x 85mm Front + Back side-by-side
   * - 'a4-fold': 2x2 rotated foldable Front+Back pairs on A4 portrait
   * - 'a4-9up': 2-page A4 duplex (Page 1 = 3x3 Fronts, Page 2 = row-mirrored 3x3 Backs)
   */
  public syncPrintSheet(): void {
    if (this.packShare !== null) {
      const state = this.resolvePackShareState(this.packShare);
      if (state.qrMatrix) {
        this.syncPackCoverPrintSheet(this.packShare, state.qrMatrix, state.resolvedMode);
      } else {
        this.printSheetEl.innerHTML = '';
        this.printSheetEl.dataset.printMode = 'pack-cover';
        this.printSheetEl.dataset.qrMode = state.resolvedMode;
        this.printSheetEl.dataset.inkMode = 'color';
        this.printSheetEl.classList.remove('is-crayon-mode');
      }
      return;
    }

    this.printSheetEl.innerHTML = '';
    this.printSheetEl.dataset.printMode = this.printMode;
    this.printSheetEl.dataset.qrMode = this.qrLinkMode;
    this.printSheetEl.dataset.inkMode = this.inkMode;
    this.printSheetEl.classList.toggle('is-crayon-mode', this.inkMode === 'crayon');

    const cards = this.prepareDeckCards();
    if (cards.length === 0) return;

    if (this.printMode === 'single') {
      const card = cards[0];
      if (!card) return;
      const sheet = document.createElement('div');
      sheet.className = 'print-single-sheet';
      sheet.append(
        this.createPrintFrontEl(card, 0, cards.length),
        this.createPrintBackEl(card),
      );
      this.printSheetEl.append(sheet);
      return;
    }

    if (this.printMode === 'a4-fold') {
      for (let offset = 0; offset < cards.length; offset += 4) {
        const page = document.createElement('div');
        page.className = 'print-a4-page print-a4-fold-page';

        const grid = document.createElement('div');
        grid.className = 'print-fold-grid';

        for (let i = 0; i < 4; i++) {
          const card = cards[offset + i];
          if (!card) {
            const empty = document.createElement('div');
            empty.className = 'print-fold-slot-empty';
            grid.append(empty);
            continue;
          }

          const slot = document.createElement('div');
          slot.className = 'print-fold-slot';

          // 3mm L-crop marks at all 4 outer corners
          for (const pos of ['tl', 'tr', 'bl', 'br'] as const) {
            const mark = document.createElement('span');
            mark.className = `print-crop print-crop-${pos}`;
            mark.setAttribute('aria-hidden', 'true');
            slot.append(mark);
          }

          const pair = document.createElement('div');
          pair.className = 'print-fold-pair';
          pair.append(
            this.createPrintFrontEl(card, offset + i, cards.length),
            this.createPrintBackEl(card),
          );
          slot.append(pair);
          grid.append(slot);
        }

        page.append(grid, this.createA4LegendEl('fold'));
        this.printSheetEl.append(page);
      }
      return;
    }

    // Mode 'a4-9up': 2-page A4 duplex sheets (Fronts + row-mirrored Backs)
    for (let offset = 0; offset < cards.length; offset += 9) {
      const slice = cards.slice(offset, offset + 9);

      // Page 1: 3x3 Fronts
      const frontsPage = document.createElement('div');
      frontsPage.className = 'print-a4-page print-a4-9up-page print-a4-9up-fronts';
      const frontsGrid = document.createElement('div');
      frontsGrid.className = 'print-9up-grid';

      for (let i = 0; i < 9; i++) {
        const card = slice[i];
        if (!card) {
          const empty = document.createElement('div');
          empty.className = 'print-card-empty';
          frontsGrid.append(empty);
          continue;
        }
        const cell = document.createElement('div');
        cell.className = 'print-9up-cell';
        cell.dataset.slotIndex = String(i);
        cell.append(this.createPrintFrontEl(card, offset + i, cards.length));
        frontsGrid.append(cell);
      }
      frontsPage.append(frontsGrid, this.createA4LegendEl('9up-front'));

      // Page 2: 3x3 Backs (horizontally mirror every row [c0, c1, c2] -> [c2, c1, c0])
      const backsPage = document.createElement('div');
      backsPage.className = 'print-a4-page print-a4-9up-page print-a4-9up-backs';
      const backsGrid = document.createElement('div');
      backsGrid.className = 'print-9up-grid';

      for (let row = 0; row < 3; row++) {
        for (let col = 2; col >= 0; col--) {
          const srcIdx = row * 3 + col;
          const card = slice[srcIdx];
          if (!card) {
            const empty = document.createElement('div');
            empty.className = 'print-card-empty';
            empty.dataset.duplexSource = String(srcIdx);
            backsGrid.append(empty);
            continue;
          }
          const cell = document.createElement('div');
          cell.className = 'print-9up-cell';
          cell.dataset.duplexSource = String(srcIdx);
          cell.append(this.createPrintBackEl(card));
          backsGrid.append(cell);
        }
      }
      backsPage.append(backsGrid, this.createA4LegendEl('9up-back'));

      this.printSheetEl.append(frontsPage, backsPage);
    }
  }
}
