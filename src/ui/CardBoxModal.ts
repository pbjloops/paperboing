/**
 * Offline Kid-Friendly Card Box & 12-Level Starter Pack Drawer / Modal for PaperBoing.
 *
 * - Zero accounts, zero PII, zero free-text:
 *   Tab 1: Card Box — validated local PB1: cards from CardBoxStore (max 36 cards)
 *          with cached live stage thumbnails, closed-enum titles, 3-icon rule strips,
 *          2P & lock badges, local completion/verified seals, 1-tap Save current stage,
 *          Play, Print, Duplicate, Delete-with-Undo, and Print A4.
 *   Tab 2: Starter Pack — curated levels (STARTER_PACK) with cached live canvas thumbnails,
 *          #1..#N badges, 2P chips, iconId emblems, local completion seals,
 *          multi-select Print A4, and 1-tap Play, Print single card, or Save copy to Card Box.
 */

import { encodeStage } from '../core/codec';
import { createSim } from '../core/physics';
import {
  CLASSIC_STARTER_COUNT,
  CURATED_PACKS,
  STARTER_PACK,
  WINTER_STARTER_START_INDEX,
  getCuratedPackStages,
  getStarterPackStage,
  type CuratedPackDef,
} from '../core/presets';
import {
  RULE_TRIGGER,
  THEME,
  type IconId,
  type Lang,
  type StageData,
  type TitleId,
} from '../core/types';
import { toySynth } from '../audio/synth';
import { formatCardTitle, t } from '../i18n/strings';
import {
  CARD_BOX_LIMITS,
  type CardBoxStore,
  type SavedCard,
} from '../storage/cardBox';
import {
  COLLECTION_LIMITS,
  collectionStore,
  type CollectionStore,
  type SavedCollection,
} from '../storage/collections';
import {
  studioState,
  type PackSeal,
  type StageSeal,
  type StudioStateStore,
} from '../storage/studioState';
import {
  CARD_ICON_BG,
  getActionSvg,
  getCardIconSvg,
  getSubjectSvg,
  getTriggerSvg,
  getUiIconSvg,
} from './pictograms';
import type { StageRenderer } from './renderer';

export type CardBoxTab = 'saved' | 'starters' | 'stacks';
export type StarterFilter = 'all' | 'classic' | 'winter';

export interface CardBoxModalCallbacks {
  onLoadStage: (stage: StageData, starterIndex?: number) => void;
  onPlayCollection?: (
    stages: StageData[],
    opts?: { id?: string | null; iconId?: IconId; titleId?: TitleId; startIndex?: number },
  ) => void;
  onSharePackQr?: (pack: { iconId: IconId; titleId: TitleId; stages: StageData[] }) => void;
  onPrintDeck: (stages: StageData[], packMeta?: { iconId: IconId; titleId: TitleId }) => void;
  onPrintSingle: (stage: StageData) => void;
  onDeckChanged: () => void;
  onClose: () => void;
}

type SelectionEntry = { kind: 'saved'; id: string } | { kind: 'starter'; index: number };

interface CardSelectionRef {
  item: HTMLDivElement;
  selectBtn: HTMLButtonElement;
  checkBox: HTMLSpanElement;
}

const THUMB_CACHE_MAX = 64;

export class CardBoxModal {
  private readonly store: CardBoxStore;
  private readonly renderer: StageRenderer;
  private readonly callbacks: CardBoxModalCallbacks;
  private readonly studioState: StudioStateStore;
  private readonly collections: CollectionStore;

  private readonly thumbCache = new Map<string, string>();
  private readonly starterQrCache = new Map<number, string>();

  private backdropEl: HTMLDivElement | null = null;
  private currentStage: StageData | null = null;
  private lang: Lang = 'en';
  private activeTab: CardBoxTab = 'saved';
  private starterFilter: StarterFilter = 'all';
  private selectionOrder: SelectionEntry[] = [];
  private editingStackId: string | null = null;
  private justSaved = false;
  private saveFlashTimer: number | null = null;
  private savedStarterIdx: number | null = null;
  private starterSaveTimer: number | null = null;

  private undoEntry: { card: SavedCard; index: number } | null = null;
  private undoStackEntry: { collection: SavedCollection; index: number } | null = null;
  private undoToastTimer: number | null = null;
  private statusToast: { kind: 'ok' | 'error'; text: string } | null = null;
  private statusToastTimer: number | null = null;
  private locked = false;

  private selCountEl: HTMLSpanElement | null = null;
  private selectAllBtnEl: HTMLButtonElement | null = null;
  private printDeckBtnEl: HTMLButtonElement | null = null;
  private playStackBtnEl: HTMLButtonElement | null = null;
  private saveStackBtnEl: HTMLButtonElement | null = null;
  private savedCardRefs = new Map<string, CardSelectionRef>();
  private starterCardRefs = new Map<number, CardSelectionRef>();

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;

  constructor(
    store: CardBoxStore,
    renderer: StageRenderer,
    callbacks: CardBoxModalCallbacks,
    studioStateStore: StudioStateStore = studioState,
    collections: CollectionStore = collectionStore,
  ) {
    this.store = store;
    this.renderer = renderer;
    this.callbacks = callbacks;
    this.studioState = studioStateStore;
    this.collections = collections;

    this.onKeyDownBound = (e) => {
      if (e.key === 'Escape' && this.isOpen()) {
        this.close();
      }
    };
    document.addEventListener('keydown', this.onKeyDownBound);
  }

  public isOpen(): boolean {
    return this.backdropEl !== null;
  }

  public destroy(): void {
    this.close();
    document.removeEventListener('keydown', this.onKeyDownBound);
  }

  public open(currentStage: StageData, lang: Lang, tab?: CardBoxTab): void {
    this.currentStage = currentStage;
    this.lang = lang;
    this.activeTab = tab ?? (this.store.count() === 0 ? 'starters' : 'saved');
    this.justSaved = false;
    this.savedStarterIdx = null;
    this.pruneSelection();
    this.renderModal();
  }

  public setLang(lang: Lang): void {
    this.lang = lang;
    if (this.isOpen()) {
      this.renderModal();
    }
  }

  public setLocked(locked: boolean): void {
    const next = Boolean(locked);
    if (this.locked === next) return;
    this.locked = next;
    if (next) {
      this.clearUndoTimer();
      this.undoEntry = null;
      this.undoStackEntry = null;
      this.editingStackId = null;
    }
    if (this.isOpen()) {
      this.renderModal();
    }
  }

  public close(silent = false): void {
    this.clearSaveFlashTimer();
    this.clearStarterSaveTimer();
    this.clearUndoTimer();
    this.clearStatusToastTimer();
    this.undoEntry = null;
    this.undoStackEntry = null;
    this.editingStackId = null;
    this.statusToast = null;
    this.selCountEl = null;
    this.selectAllBtnEl = null;
    this.printDeckBtnEl = null;
    this.playStackBtnEl = null;
    this.saveStackBtnEl = null;
    this.savedCardRefs.clear();
    this.starterCardRefs.clear();
    if (this.backdropEl) {
      this.backdropEl.remove();
      this.backdropEl = null;
      if (!silent) {
        this.callbacks.onClose();
      }
    }
  }

  private clearSaveFlashTimer(): void {
    if (this.saveFlashTimer !== null) {
      window.clearTimeout(this.saveFlashTimer);
      this.saveFlashTimer = null;
    }
  }

  private clearStarterSaveTimer(): void {
    if (this.starterSaveTimer !== null) {
      window.clearTimeout(this.starterSaveTimer);
      this.starterSaveTimer = null;
    }
  }

  private clearUndoTimer(): void {
    if (this.undoToastTimer !== null) {
      window.clearTimeout(this.undoToastTimer);
      this.undoToastTimer = null;
    }
  }

  private clearStatusToastTimer(): void {
    if (this.statusToastTimer !== null) {
      window.clearTimeout(this.statusToastTimer);
      this.statusToastTimer = null;
    }
  }

  private showStatusToast(kind: 'ok' | 'error', text: string): void {
    this.clearUndoTimer();
    this.undoEntry = null;
    this.undoStackEntry = null;
    this.clearStatusToastTimer();
    this.statusToast = { kind, text };
    this.statusToastTimer = window.setTimeout(() => {
      this.statusToastTimer = null;
      this.statusToast = null;
      if (this.isOpen()) this.renderModal();
    }, 4000);
  }

  private isEntrySelected(kind: 'saved' | 'starter', key: string | number): boolean {
    return this.selectionOrder.some((entry) =>
      kind === 'saved'
        ? entry.kind === 'saved' && entry.id === key
        : entry.kind === 'starter' && entry.index === key,
    );
  }

  private addSelection(entry: SelectionEntry): void {
    if (
      entry.kind === 'saved'
        ? this.isEntrySelected('saved', entry.id)
        : this.isEntrySelected('starter', entry.index)
    ) {
      return;
    }
    this.selectionOrder.push(entry);
  }

  private removeSelection(kind: 'saved' | 'starter', key: string | number): void {
    this.selectionOrder = this.selectionOrder.filter((entry) =>
      kind === 'saved'
        ? !(entry.kind === 'saved' && entry.id === key)
        : !(entry.kind === 'starter' && entry.index === key),
    );
  }

  private toggleSelection(entry: SelectionEntry): void {
    const key = entry.kind === 'saved' ? entry.id : entry.index;
    if (this.isEntrySelected(entry.kind, key)) {
      this.removeSelection(entry.kind, key);
    } else {
      this.selectionOrder.push(entry);
    }
  }

  private pruneSelection(): void {
    const existingIds = new Set(this.store.listCards().map((c) => c.id));
    this.selectionOrder = this.selectionOrder.filter(
      (entry) => entry.kind !== 'saved' || existingIds.has(entry.id),
    );
  }

  private getVisibleStarterIndices(): number[] {
    const indices: number[] = [];
    for (let i = 0; i < STARTER_PACK.length; i++) {
      if (this.starterFilter === 'classic' && i >= CLASSIC_STARTER_COUNT) continue;
      if (this.starterFilter === 'winter' && i < WINTER_STARTER_START_INDEX) continue;
      indices.push(i);
    }
    return indices;
  }

  private getStarterQrKey(index: number, stage: StageData): string | null {
    const cached = this.starterQrCache.get(index);
    if (cached !== undefined) return cached;
    const enc = encodeStage(stage);
    if (!enc.ok) return null;
    this.starterQrCache.set(index, enc.qrText);
    return enc.qrText;
  }

  private createThumbElement(stage: StageData, cacheKey: string | null): HTMLElement {
    if (cacheKey !== null) {
      const cached = this.thumbCache.get(cacheKey);
      if (cached !== undefined) {
        this.thumbCache.delete(cacheKey);
        this.thumbCache.set(cacheKey, cached);
        const img = document.createElement('img');
        img.className = 'cardbox-thumb-canvas';
        img.src = cached;
        img.alt = '';
        img.decoding = 'async';
        return img;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.className = 'cardbox-thumb-canvas';
    const previewSim = createSim(stage);
    this.renderer.renderThumbnailToCanvas(canvas, stage, previewSim, 320, 210);

    if (cacheKey !== null) {
      try {
        const dataUrl = canvas.toDataURL('image/png');
        if (dataUrl.startsWith('data:image/')) {
          if (this.thumbCache.size >= THUMB_CACHE_MAX) {
            const oldestKey = this.thumbCache.keys().next().value;
            if (oldestKey !== undefined) {
              this.thumbCache.delete(oldestKey);
            }
          }
          this.thumbCache.set(cacheKey, dataUrl);
          const img = document.createElement('img');
          img.className = 'cardbox-thumb-canvas';
          img.src = dataUrl;
          img.alt = '';
          img.decoding = 'async';
          return img;
        }
      } catch {
        // Fall back to direct canvas in headless environments without image encoding
      }
    }

    return canvas;
  }

  private getSelectionOrder(kind: 'saved' | 'starter', key: string | number): number {
    for (let i = 0; i < this.selectionOrder.length; i += 1) {
      const entry = this.selectionOrder[i]!;
      if (
        kind === 'saved'
          ? entry.kind === 'saved' && entry.id === key
          : entry.kind === 'starter' && entry.index === key
      ) {
        return i + 1;
      }
    }
    return 0;
  }

  private patchCardCheckState(ref: CardSelectionRef, selected: boolean, orderNum = 0): void {
    ref.item.classList.toggle('is-selected', selected);
    ref.item.classList.toggle('is-card-selected', selected);
    ref.selectBtn.classList.toggle('is-selected', selected);
    ref.selectBtn.classList.toggle('is-checked', selected);
    ref.selectBtn.setAttribute('aria-pressed', String(selected));
    ref.checkBox.classList.toggle('is-selected', selected);
    ref.checkBox.classList.toggle('is-checked', selected);
    if (!selected) {
      ref.checkBox.innerHTML = '';
    } else if (orderNum > 0) {
      ref.checkBox.innerHTML = `<span class="cardbox-order-num">${orderNum}</span>`;
    } else {
      ref.checkBox.innerHTML = getUiIconSvg('checkOk');
    }
  }

  private refreshSelectionOrderBadges(): void {
    if (this.activeTab === 'saved') {
      for (const [id, ref] of this.savedCardRefs) {
        const order = this.getSelectionOrder('saved', id);
        this.patchCardCheckState(ref, order > 0, order);
      }
    } else if (this.activeTab === 'starters') {
      for (const [idx, ref] of this.starterCardRefs) {
        const order = this.getSelectionOrder('starter', idx);
        this.patchCardCheckState(ref, order > 0, order);
      }
    }
  }

  private patchDeckBarSelection(): void {
    const savedActive = this.activeTab === 'saved';
    const visibleStarterIndices = this.getVisibleStarterIndices();
    const totalItems = savedActive ? this.store.count() : visibleStarterIndices.length;
    const activeSelCount = savedActive
      ? this.selectionOrder.filter((entry) => entry.kind === 'saved').length
      : visibleStarterIndices.filter((idx) => this.isEntrySelected('starter', idx)).length;
    const allSelected = totalItems > 0 && activeSelCount === totalItems;
    const totalSelected = this.selectionOrder.length;

    if (this.selCountEl) {
      this.selCountEl.textContent =
        totalSelected > COLLECTION_LIMITS.MAX_CARDS
          ? `${totalSelected} ${t(this.lang, 'selectedCount')} · ${COLLECTION_LIMITS.MAX_CARDS} max`
          : `${totalSelected} ${t(this.lang, 'selectedCount')}`;
    }
    if (this.selectAllBtnEl) {
      this.selectAllBtnEl.disabled = totalItems === 0;
      this.selectAllBtnEl.classList.toggle('is-selected', allSelected);
      this.selectAllBtnEl.setAttribute('aria-pressed', String(allSelected));
      this.selectAllBtnEl.innerHTML = `<span class="btn-icon">${getUiIconSvg('checkOk')}</span><span class="btn-label">${t(this.lang, allSelected ? 'clearSelection' : 'selectAllToggle')}</span>`;
    }
    if (this.playStackBtnEl) {
      this.playStackBtnEl.disabled = totalSelected < COLLECTION_LIMITS.MIN_CARDS;
    }
    if (this.saveStackBtnEl) {
      this.saveStackBtnEl.disabled =
        this.locked ||
        totalSelected < COLLECTION_LIMITS.MIN_CARDS ||
        this.collections.count() >= COLLECTION_LIMITS.MAX_COLLECTIONS;
    }
    if (this.printDeckBtnEl) {
      this.printDeckBtnEl.disabled = totalSelected === 0;
    }
  }

  private renderModal(): void {
    if (this.backdropEl) {
      this.backdropEl.remove();
    }
    this.savedCardRefs.clear();
    this.starterCardRefs.clear();
    this.selCountEl = null;
    this.selectAllBtnEl = null;
    this.printDeckBtnEl = null;
    this.playStackBtnEl = null;
    this.saveStackBtnEl = null;

    const cards = this.store.listCards();
    const stacks = this.collections.listCollections();
    this.pruneSelection();

    const backdrop = document.createElement('div');
    backdrop.className = 'cardbox-modal-backdrop';
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        toySynth.play('uiPop');
        this.close();
      }
    });

    const modal = document.createElement('div');
    modal.className = 'cardbox-modal';
    modal.dataset.testid = 'card-box-modal';
    modal.dataset.locked = String(this.locked);
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    // --- HEADER: 2-Tab Switcher (Card Box | Starter Pack) | Save Stage (Saved tab) + Close ---
    const header = document.createElement('div');
    header.className = 'cardbox-header';

    const tabs = document.createElement('div');
    tabs.className = 'cardbox-tabs';
    tabs.setAttribute('role', 'tablist');

    const savedActive = this.activeTab === 'saved';
    const savedTabBtn = document.createElement('button');
    savedTabBtn.type = 'button';
    savedTabBtn.className = `toy-btn cardbox-tab-btn ${savedActive ? 'toy-btn-cobalt is-tab-active' : 'toy-btn-cream'}`;
    savedTabBtn.dataset.testid = 'cardbox-tab-saved';
    savedTabBtn.setAttribute('role', 'tab');
    savedTabBtn.setAttribute('aria-selected', String(savedActive));
    savedTabBtn.innerHTML = `
      <span class="btn-icon">${getUiIconSvg('cardBox')}</span>
      <span class="btn-label">${t(this.lang, 'cardBox')}</span>
      <span class="cardbox-tab-pill">${cards.length}/${CARD_BOX_LIMITS.MAX_CARDS}</span>
    `;
    savedTabBtn.addEventListener('click', () => {
      if (this.activeTab === 'saved') return;
      toySynth.play('cardFlip');
      this.activeTab = 'saved';
      this.renderModal();
    });

    const startersActive = this.activeTab === 'starters';
    const startersTabBtn = document.createElement('button');
    startersTabBtn.type = 'button';
    startersTabBtn.className = `toy-btn cardbox-tab-btn ${startersActive ? 'toy-btn-amber is-tab-active' : 'toy-btn-cream'}`;
    startersTabBtn.dataset.testid = 'cardbox-tab-starters';
    startersTabBtn.setAttribute('role', 'tab');
    startersTabBtn.setAttribute('aria-selected', String(startersActive));
    startersTabBtn.innerHTML = `
      <span class="btn-icon">${getUiIconSvg('pack')}</span>
      <span class="btn-label">${t(this.lang, 'starterPack')}</span>
      <span class="cardbox-tab-pill">${STARTER_PACK.length}</span>
    `;
    startersTabBtn.addEventListener('click', () => {
      if (this.activeTab === 'starters') return;
      toySynth.play('cardFlip');
      this.activeTab = 'starters';
      this.renderModal();
    });

    const stacksActive = this.activeTab === 'stacks';
    const stacksTabBtn = document.createElement('button');
    stacksTabBtn.type = 'button';
    stacksTabBtn.className = `toy-btn cardbox-tab-btn ${stacksActive ? 'toy-btn-emerald is-tab-active' : 'toy-btn-cream'}`;
    stacksTabBtn.dataset.testid = 'cardbox-tab-stacks';
    stacksTabBtn.setAttribute('role', 'tab');
    stacksTabBtn.setAttribute('aria-selected', String(stacksActive));
    stacksTabBtn.innerHTML = `
      <span class="btn-icon">${getUiIconSvg('play')}</span>
      <span class="btn-label">${t(this.lang, 'stacksTab')}</span>
      <span class="cardbox-tab-pill">${stacks.length}/${COLLECTION_LIMITS.MAX_COLLECTIONS}</span>
    `;
    stacksTabBtn.addEventListener('click', () => {
      if (this.activeTab === 'stacks') return;
      toySynth.play('cardFlip');
      this.activeTab = 'stacks';
      this.renderModal();
    });

    tabs.append(savedTabBtn, startersTabBtn, stacksTabBtn);

    if (savedActive) {
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'toy-btn toy-btn-emerald cardbox-save-btn';
      saveBtn.dataset.testid = 'card-box-save-btn';
      saveBtn.disabled =
        this.locked || !this.currentStage || cards.length >= CARD_BOX_LIMITS.MAX_CARDS;
      saveBtn.hidden = this.locked;
      saveBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg(this.justSaved ? 'checkOk' : 'save')}</span><span class="btn-label">${t(this.lang, this.justSaved ? 'savedOk' : 'saveCard')}</span>`;
      saveBtn.addEventListener('click', () => this.handleSaveCurrentStage());
      header.append(tabs, saveBtn);
    } else {
      header.append(tabs);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toy-btn toy-btn-cream qr-close-btn';
    closeBtn.dataset.testid = 'card-box-close-btn';
    closeBtn.title = t(this.lang, 'close');
    closeBtn.setAttribute('aria-label', t(this.lang, 'close'));
    closeBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('close')}</span>`;
    closeBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.close();
    });

    header.append(closeBtn);

    // --- SHARED DECK PRINT BAR (operates on active tab) ---
    const deckBar = document.createElement('div');
    deckBar.className = 'cardbox-deckbar';

    const selGroup = document.createElement('div');
    selGroup.className = 'cardbox-sel-group';

    const visibleStarterIndices = this.getVisibleStarterIndices();
    const totalItems = savedActive ? cards.length : visibleStarterIndices.length;
    const activeSelCount = savedActive
      ? this.selectionOrder.filter((entry) => entry.kind === 'saved').length
      : visibleStarterIndices.filter((idx) => this.isEntrySelected('starter', idx)).length;
    const totalSelectedCount = this.selectionOrder.length;

    const selCount = document.createElement('span');
    selCount.className = 'cardbox-sel-count';
    selCount.textContent =
      totalSelectedCount > COLLECTION_LIMITS.MAX_CARDS
        ? `${totalSelectedCount} ${t(this.lang, 'selectedCount')} · ${COLLECTION_LIMITS.MAX_CARDS} max`
        : `${totalSelectedCount} ${t(this.lang, 'selectedCount')}`;
    this.selCountEl = selCount;

    const allSelected = totalItems > 0 && activeSelCount === totalItems;
    const selectAllBtn = document.createElement('button');
    selectAllBtn.type = 'button';
    selectAllBtn.className = `toy-btn toy-btn-cream cardbox-select-all-btn cardbox-sel-all-btn ${allSelected ? 'is-selected' : ''}`;
    selectAllBtn.dataset.testid = 'cardbox-select-all-btn';
    selectAllBtn.disabled = totalItems === 0;
    selectAllBtn.setAttribute('aria-pressed', String(allSelected));
    selectAllBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('checkOk')}</span><span class="btn-label">${t(this.lang, allSelected ? 'clearSelection' : 'selectAllToggle')}</span>`;
    this.selectAllBtnEl = selectAllBtn;

    selectAllBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      if (savedActive) {
        const currentCards = this.store.listCards();
        const currentlyAll =
          currentCards.length > 0 &&
          currentCards.every((c) => this.isEntrySelected('saved', c.id));
        if (currentlyAll) {
          this.selectionOrder = this.selectionOrder.filter((entry) => entry.kind !== 'saved');
        } else {
          for (const c of currentCards) {
            this.addSelection({ kind: 'saved', id: c.id });
          }
        }
      } else {
        const currentVisible = this.getVisibleStarterIndices();
        const currentlyAll =
          currentVisible.length > 0 &&
          currentVisible.every((idx) => this.isEntrySelected('starter', idx));
        if (currentlyAll) {
          const visibleSet = new Set(currentVisible);
          this.selectionOrder = this.selectionOrder.filter(
            (entry) => !(entry.kind === 'starter' && visibleSet.has(entry.index)),
          );
        } else {
          for (const idx of currentVisible) {
            this.addSelection({ kind: 'starter', index: idx });
          }
        }
      }
      this.refreshSelectionOrderBadges();
      this.patchDeckBarSelection();
    });

    selGroup.append(selCount, selectAllBtn);

    // Starter Pack filter pills: All | Classic | Snowflake Winter
    if (!savedActive) {
      const filterGroup = document.createElement('div');
      filterGroup.className = 'cardbox-filter-pills';
      filterGroup.dataset.testid = 'starter-filter-pills';
      filterGroup.setAttribute('role', 'group');

      const filters: ReadonlyArray<{
        id: StarterFilter;
        testId: string;
        labelKey: 'filterAll' | 'filterClassic' | 'filterWinter';
        withSnowflake?: boolean;
      }> = [
        { id: 'all', testId: 'starter-filter-all', labelKey: 'filterAll' },
        { id: 'classic', testId: 'starter-filter-classic', labelKey: 'filterClassic' },
        { id: 'winter', testId: 'starter-filter-winter', labelKey: 'filterWinter', withSnowflake: true },
      ];

      for (const f of filters) {
        const fBtn = document.createElement('button');
        fBtn.type = 'button';
        const active = this.starterFilter === f.id;
        fBtn.className = `cardbox-filter-pill ${active ? 'is-selected' : ''} ${f.withSnowflake ? 'is-winter-pill' : ''}`;
        fBtn.dataset.testid = f.testId;
        fBtn.setAttribute('aria-pressed', String(active));
        fBtn.innerHTML = f.withSnowflake
          ? `<span class="filter-pill-ic">${getUiIconSvg('snowflake')}</span><span>${t(this.lang, f.labelKey)}</span>`
          : `<span>${t(this.lang, f.labelKey)}</span>`;
        fBtn.addEventListener('click', () => {
          if (this.starterFilter === f.id) return;
          toySynth.play('uiPop');
          this.starterFilter = f.id;
          this.renderModal();
        });
        filterGroup.append(fBtn);
      }

      selGroup.append(filterGroup);
    }

    const deckActions = document.createElement('div');
    deckActions.className = 'cardbox-deck-actions';

    if (savedActive) {
      const exportBtn = document.createElement('button');
      exportBtn.type = 'button';
      exportBtn.className = 'toy-btn toy-btn-cream cardbox-deck-btn cardbox-export-btn';
      exportBtn.dataset.testid = 'card-box-export-btn';
      exportBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('download')}</span><span class="btn-label">${t(this.lang, 'exportDeck')}</span>`;
      exportBtn.addEventListener('click', () => this.handleExportDeck());
      deckActions.append(exportBtn);

      const importLabel = document.createElement('label');
      importLabel.className = `toy-btn toy-btn-cream cardbox-deck-btn cardbox-import-label ${this.locked ? 'is-disabled' : ''}`;
      importLabel.dataset.testid = 'card-box-import-btn';
      importLabel.hidden = this.locked;
      if (this.locked) {
        importLabel.setAttribute('aria-disabled', 'true');
      }

      const importInput = document.createElement('input');
      importInput.type = 'file';
      importInput.accept = '.paperboing,.json,application/json';
      importInput.className = 'qr-file-input';
      importInput.dataset.testid = 'card-box-import-input';
      importInput.disabled = this.locked;
      importInput.addEventListener('change', () => {
        const file = importInput.files?.[0];
        importInput.value = '';
        if (!file || this.locked) return;
        void this.handleImportDeckFile(file);
      });

      importLabel.innerHTML = `<span class="btn-icon">${getUiIconSvg('upload')}</span><span class="btn-label">${t(this.lang, 'importDeck')}</span>`;
      importLabel.append(importInput);
      deckActions.append(importLabel);
    }

    const playStackBtn = document.createElement('button');
    playStackBtn.type = 'button';
    playStackBtn.className = 'toy-btn toy-btn-emerald cardbox-stack-play-btn';
    playStackBtn.dataset.testid = 'card-box-play-stack-btn';
    playStackBtn.disabled = totalSelectedCount < COLLECTION_LIMITS.MIN_CARDS;
    playStackBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('play')}</span><span class="btn-label">${t(this.lang, 'playStack')}</span>`;
    playStackBtn.addEventListener('click', () => this.handlePlaySelectedStack());
    this.playStackBtnEl = playStackBtn;

    const saveStackBtn = document.createElement('button');
    saveStackBtn.type = 'button';
    saveStackBtn.className = 'toy-btn toy-btn-amber cardbox-stack-save-btn';
    saveStackBtn.dataset.testid = 'card-box-save-stack-btn';
    saveStackBtn.hidden = this.locked;
    saveStackBtn.disabled =
      this.locked ||
      totalSelectedCount < COLLECTION_LIMITS.MIN_CARDS ||
      stacks.length >= COLLECTION_LIMITS.MAX_COLLECTIONS;
    saveStackBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('save')}</span><span class="btn-label">${t(this.lang, 'saveStack')}</span>`;
    saveStackBtn.addEventListener('click', () => this.handleSaveSelectedStack());
    this.saveStackBtnEl = saveStackBtn;

    const printDeckBtn = document.createElement('button');
    printDeckBtn.type = 'button';
    printDeckBtn.className = 'toy-btn toy-btn-cobalt cardbox-print-btn';
    printDeckBtn.dataset.testid = 'card-box-print-selected-btn';
    printDeckBtn.disabled = totalSelectedCount === 0;
    printDeckBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('print')}</span><span class="btn-label">${t(this.lang, 'printA4')}</span>`;
    printDeckBtn.addEventListener('click', () => this.handlePrintSelected());
    this.printDeckBtnEl = printDeckBtn;

    deckActions.append(playStackBtn, saveStackBtn, printDeckBtn);
    deckBar.append(selGroup, deckActions);

    // --- RECESSED SCROLL BODY: Saved Cards OR 12-Level Starter Pack ---
    const body = document.createElement('div');
    body.className = 'cardbox-body';

    if (savedActive) {
      if (cards.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'cardbox-empty';
        empty.dataset.testid = 'card-box-empty';

        const emptyArt = document.createElement('div');
        emptyArt.className = 'cardbox-empty-art';
        emptyArt.innerHTML = `<span class="cardbox-empty-frog">${getUiIconSvg('frogBadge')}</span><span class="cardbox-empty-card">${getUiIconSvg('cardBox')}</span>`;

        const emptyText = document.createElement('div');
        emptyText.className = 'cardbox-empty-text';
        emptyText.textContent = t(this.lang, 'cardBoxEmpty');

        const emptyActions = document.createElement('div');
        emptyActions.className = 'cardbox-empty-actions';

        const emptyCta = document.createElement('button');
        emptyCta.type = 'button';
        emptyCta.className = 'toy-btn toy-btn-emerald cardbox-empty-cta';
        emptyCta.disabled = this.locked || !this.currentStage;
        emptyCta.hidden = this.locked;
        emptyCta.innerHTML = `<span class="btn-icon">${getUiIconSvg('save')}</span><span class="btn-label">${t(this.lang, 'saveCard')}</span>`;
        emptyCta.addEventListener('click', () => this.handleSaveCurrentStage());

        const winterCta = document.createElement('button');
        winterCta.type = 'button';
        winterCta.className = 'toy-btn toy-btn-cream cardbox-empty-winter-btn';
        winterCta.dataset.testid = 'cardbox-empty-winter-btn';
        winterCta.innerHTML = `<span class="btn-icon">${getUiIconSvg('snowflake')}</span><span class="btn-label">${t(this.lang, 'winterSpecial')}</span>`;
        winterCta.addEventListener('click', () => {
          toySynth.play('cardFlip');
          this.activeTab = 'starters';
          this.starterFilter = 'winter';
          this.renderModal();
        });

        emptyActions.append(emptyCta, winterCta);
        empty.append(emptyArt, emptyText, emptyActions);
        body.append(empty);
      } else {
        const grid = document.createElement('div');
        grid.className = 'cardbox-grid';
        grid.dataset.testid = 'card-box-grid';

        for (const card of cards) {
          const itemEl = this.buildSavedCardItem(card);
          if (itemEl) grid.append(itemEl);
        }
        body.append(grid);
      }
    } else if (stacksActive) {
      const mySection = document.createElement('div');
      mySection.className = 'cardbox-stacks-section';

      if (stacks.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'cardbox-empty cardbox-stacks-banner';
        empty.dataset.testid = 'stacks-empty';

        const emptyArt = document.createElement('div');
        emptyArt.className = 'cardbox-empty-art';
        emptyArt.innerHTML = `<span class="cardbox-empty-frog">${getUiIconSvg('pack')}</span>`;

        const emptyText = document.createElement('div');
        emptyText.className = 'cardbox-empty-text';
        emptyText.textContent = t(this.lang, 'stacksEmpty');

        const emptyActions = document.createElement('div');
        emptyActions.className = 'cardbox-empty-actions';

        const goStartersBtn = document.createElement('button');
        goStartersBtn.type = 'button';
        goStartersBtn.className = 'toy-btn toy-btn-amber cardbox-empty-cta';
        goStartersBtn.dataset.testid = 'stacks-empty-starters-btn';
        goStartersBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('pack')}</span><span class="btn-label">${t(this.lang, 'starterPack')}</span>`;
        goStartersBtn.addEventListener('click', () => {
          toySynth.play('cardFlip');
          this.activeTab = 'starters';
          this.renderModal();
        });
        emptyActions.append(goStartersBtn);

        if (cards.length >= COLLECTION_LIMITS.MIN_CARDS) {
          const goSavedBtn = document.createElement('button');
          goSavedBtn.type = 'button';
          goSavedBtn.className = 'toy-btn toy-btn-cobalt cardbox-empty-cta';
          goSavedBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('cardBox')}</span><span class="btn-label">${t(this.lang, 'cardBox')}</span>`;
          goSavedBtn.addEventListener('click', () => {
            toySynth.play('cardFlip');
            this.activeTab = 'saved';
            this.renderModal();
          });
          emptyActions.append(goSavedBtn);
        }

        empty.append(emptyArt, emptyText, emptyActions);
        mySection.append(empty);
      } else {
        const myHeader = document.createElement('div');
        myHeader.className = 'cardbox-section-header';
        myHeader.textContent = t(this.lang, 'myPacks');
        mySection.append(myHeader);

        const grid = document.createElement('div');
        grid.className = 'cardbox-stacks-grid';
        grid.dataset.testid = 'stacks-grid';

        for (const col of stacks) {
          const stackEl = this.buildStackItem(col);
          if (stackEl) grid.append(stackEl);
        }
        mySection.append(grid);
      }

      const curatedSection = document.createElement('div');
      curatedSection.className = 'cardbox-stacks-section';

      const curatedHeader = document.createElement('div');
      curatedHeader.className = 'cardbox-section-header';
      curatedHeader.textContent = t(this.lang, 'curatedPacks');
      curatedSection.append(curatedHeader);

      const curatedGrid = document.createElement('div');
      curatedGrid.className = 'cardbox-stacks-grid';
      curatedGrid.dataset.testid = 'curated-packs-grid';

      for (const def of CURATED_PACKS) {
        curatedGrid.append(this.buildCuratedPackItem(def));
      }
      curatedSection.append(curatedGrid);

      body.append(mySection, curatedSection);
    } else {
      const grid = document.createElement('div');
      grid.className = 'cardbox-grid';
      grid.dataset.testid = 'starter-pack-grid';

      for (const i of visibleStarterIndices) {
        grid.append(this.buildStarterPackItem(i, cards.length));
      }
      body.append(grid);
    }

    if (stacksActive) {
      modal.append(header, body);
    } else {
      modal.append(header, deckBar, body);
    }

    // --- DELETE-WITH-UNDO OR STATUS TOAST (pinned bottom inside modal) ---
    if (this.undoEntry && savedActive && !this.locked) {
      const toast = document.createElement('div');
      toast.className = 'cardbox-undo-toast';
      toast.dataset.testid = 'card-box-undo-toast';

      const toastLabel = document.createElement('span');
      toastLabel.className = 'cardbox-undo-text';
      toastLabel.textContent = t(this.lang, 'cardRemoved');

      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'toy-btn toy-btn-cream cardbox-undo-btn';
      undoBtn.dataset.testid = 'card-box-undo-btn';
      undoBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('undo')}</span><span class="btn-label">${t(this.lang, 'undo')}</span>`;
      undoBtn.addEventListener('click', () => this.handleRestoreDeleted());

      toast.append(toastLabel, undoBtn);
      modal.append(toast);
    } else if (this.undoStackEntry && stacksActive && !this.locked) {
      const toast = document.createElement('div');
      toast.className = 'cardbox-undo-toast';
      toast.dataset.testid = 'card-box-undo-toast';

      const toastLabel = document.createElement('span');
      toastLabel.className = 'cardbox-undo-text';
      toastLabel.textContent = t(this.lang, 'stackRemoved');

      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'toy-btn toy-btn-cream cardbox-undo-btn';
      undoBtn.dataset.testid = 'card-box-undo-btn';
      undoBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('undo')}</span><span class="btn-label">${t(this.lang, 'undo')}</span>`;
      undoBtn.addEventListener('click', () => this.handleRestoreDeletedStack());

      toast.append(toastLabel, undoBtn);
      modal.append(toast);
    } else if (this.statusToast) {
      const statusEl = document.createElement('div');
      statusEl.className = `cardbox-status-toast ${this.statusToast.kind === 'ok' ? 'is-ok' : 'is-error'}`;
      statusEl.dataset.testid = 'card-box-status-toast';
      statusEl.dataset.status = this.statusToast.kind;
      statusEl.setAttribute('role', 'status');
      const iconName = this.statusToast.kind === 'ok' ? 'checkOk' : 'frogCurious';
      statusEl.innerHTML = `<span class="qr-hint-ic cardbox-status-ic">${getUiIconSvg(iconName)}</span><span class="cardbox-status-text">${this.statusToast.text}</span>`;
      modal.append(statusEl);
    }

    backdrop.append(modal);
    document.body.append(backdrop);
    this.backdropEl = backdrop;
  }

  private buildSealRow(seal: StageSeal): HTMLDivElement | null {
    if (!seal.beaten && !seal.allStars && !seal.verified) {
      return null;
    }
    const row = document.createElement('div');
    row.className = 'cardbox-seal-row';

    if (seal.beaten) {
      const badge = document.createElement('span');
      badge.className = 'cardbox-seal cardbox-seal-beaten';
      badge.title = t(this.lang, 'beatenSeal');
      badge.setAttribute('aria-label', t(this.lang, 'beatenSeal'));
      badge.innerHTML = getTriggerSvg(RULE_TRIGGER.CROWN);
      row.append(badge);
    }
    if (seal.allStars) {
      const badge = document.createElement('span');
      badge.className = 'cardbox-seal cardbox-seal-stars';
      badge.title = t(this.lang, 'allStarsSeal');
      badge.setAttribute('aria-label', t(this.lang, 'allStarsSeal'));
      badge.innerHTML = getTriggerSvg(RULE_TRIGGER.STAR);
      row.append(badge);
    }
    if (seal.verified) {
      const badge = document.createElement('span');
      badge.className = 'cardbox-seal cardbox-seal-verified';
      badge.title = t(this.lang, 'verifiedSeal');
      badge.setAttribute('aria-label', t(this.lang, 'verifiedSeal'));
      badge.innerHTML = getUiIconSvg('verified');
      row.append(badge);
    }
    return row;
  }

  private buildSavedCardItem(card: SavedCard): HTMLDivElement | null {
    const resolved = this.store.getCard(card.id);
    if (!resolved) return null;
    const { stage } = resolved;
    const savedOrder = this.getSelectionOrder('saved', card.id);
    const isSelected = savedOrder > 0;

    const item = document.createElement('div');
    item.className = `cardbox-item cardbox-item-saved ${isSelected ? 'is-selected is-card-selected' : ''}`;
    item.dataset.testid = `card-box-item-${card.id}`;

    // Thumbnail stage window + translucent rounded-square checkbox + badges + seals
    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'cardbox-thumb-wrap';
    thumbWrap.append(this.createThumbElement(stage, card.qrText));

    const selectBtn = document.createElement('button');
    selectBtn.type = 'button';
    selectBtn.className = `cardbox-select-btn ${isSelected ? 'is-selected is-checked' : ''}`;
    selectBtn.dataset.testid = `card-box-select-${card.id}`;
    selectBtn.setAttribute('aria-pressed', String(isSelected));
    selectBtn.setAttribute('aria-label', t(this.lang, 'selectedCount'));

    const checkBox = document.createElement('span');
    checkBox.className = `cardbox-check-box ${isSelected ? 'is-selected is-checked' : ''}`;
    checkBox.innerHTML = isSelected
      ? `<span class="cardbox-order-num">${savedOrder}</span>`
      : '';
    selectBtn.append(checkBox);

    const ref: CardSelectionRef = { item, selectBtn, checkBox };
    this.savedCardRefs.set(card.id, ref);

    selectBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.toggleSelection({ kind: 'saved', id: card.id });
      this.refreshSelectionOrderBadges();
      this.patchDeckBarSelection();
    });
    thumbWrap.append(selectBtn);

    if (stage.locked === true || card.twoPlayer) {
      const badges = document.createElement('div');
      badges.className = 'cardbox-thumb-badges';

      if (stage.locked === true) {
        const lockChip = document.createElement('span');
        lockChip.className = 'cardbox-lock-chip';
        lockChip.dataset.testid = `card-box-lock-${card.id}`;
        lockChip.title = t(this.lang, 'playLocked');
        lockChip.setAttribute('aria-label', t(this.lang, 'playLocked'));
        lockChip.innerHTML = getUiIconSvg('lock');
        badges.append(lockChip);
      }

      if (card.twoPlayer) {
        const chip = document.createElement('span');
        chip.className = 'cardbox-2p-chip is-inline';
        chip.textContent = t(this.lang, 'coop');
        badges.append(chip);
      }

      thumbWrap.append(badges);
    }

    const sealRow = this.buildSealRow(this.studioState.getStageSeal(card.qrText));
    if (sealRow) {
      thumbWrap.append(sealRow);
    }

    // Closed-enum stage title
    const title = document.createElement('div');
    title.className = 'cardbox-item-title';
    title.textContent = formatCardTitle(this.lang, card.iconId, card.titleId);

    // 3-icon primary rule strip
    const rulesRow = this.buildRuleStrip(stage);

    // Bottom action row: Play | Print | Duplicate | Delete
    const actions = document.createElement('div');
    actions.className = 'cardbox-item-actions';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'toy-btn toy-btn-emerald cardbox-load-btn';
    playBtn.dataset.testid = `card-box-load-${card.id}`;
    playBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('play')}</span><span class="btn-label">${t(this.lang, 'play')}</span>`;
    playBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.close(true);
      this.callbacks.onLoadStage(stage);
    });

    const printBtn = document.createElement('button');
    printBtn.type = 'button';
    printBtn.className = 'toy-btn toy-btn-cobalt cardbox-act-icon-btn cardbox-print-btn';
    printBtn.dataset.testid = `card-box-print-${card.id}`;
    printBtn.title = t(this.lang, 'printSingleShort');
    printBtn.setAttribute('aria-label', t(this.lang, 'printSingleShort'));
    printBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('print')}</span>`;
    printBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.close(true);
      this.callbacks.onPrintSingle(stage);
    });

    const dupBtn = document.createElement('button');
    dupBtn.type = 'button';
    dupBtn.className = 'toy-btn toy-btn-cream cardbox-act-icon-btn';
    dupBtn.dataset.testid = `card-box-dup-${card.id}`;
    dupBtn.disabled = this.locked;
    dupBtn.hidden = this.locked;
    dupBtn.title = t(this.lang, 'duplicate');
    dupBtn.setAttribute('aria-label', t(this.lang, 'duplicate'));
    dupBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('copy')}</span>`;
    dupBtn.addEventListener('click', () => {
      if (this.locked) return;
      const res = this.store.duplicateCard(card.id);
      if (res.ok) {
        toySynth.play('uiPop');
        if (!res.persisted) {
          this.showStatusToast('error', t(this.lang, 'sessionOnlyWarn'));
        }
        this.callbacks.onDeckChanged();
        this.renderModal();
      } else {
        toySynth.play('scanErr');
        if (res.code === 'DECK_FULL') {
          this.showStatusToast('error', t(this.lang, 'deckFullWarn'));
          this.renderModal();
        }
      }
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'toy-btn toy-btn-cream cardbox-act-icon-btn cardbox-del-btn';
    delBtn.dataset.testid = `card-box-del-${card.id}`;
    delBtn.disabled = this.locked;
    delBtn.hidden = this.locked;
    delBtn.title = t(this.lang, 'deleteRule');
    delBtn.setAttribute('aria-label', t(this.lang, 'deleteRule'));
    delBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('trash')}</span>`;
    delBtn.addEventListener('click', () => {
      if (this.locked) return;
      const res = this.store.deleteCard(card.id);
      if (res.ok) {
        toySynth.play('uiPop');
        this.removeSelection('saved', card.id);
        this.clearStatusToastTimer();
        this.statusToast = null;
        this.undoEntry = { card: res.value.deleted, index: res.value.index };
        this.clearUndoTimer();
        this.undoToastTimer = window.setTimeout(() => {
          this.undoToastTimer = null;
          this.undoEntry = null;
          if (this.isOpen()) this.renderModal();
        }, 6000);
        this.callbacks.onDeckChanged();
        this.renderModal();
      } else {
        toySynth.play('scanErr');
      }
    });

    actions.append(playBtn, printBtn, dupBtn, delBtn);
    item.append(thumbWrap, title, rulesRow, actions);
    return item;
  }

  private buildStarterPackItem(index: number, savedCount: number): HTMLDivElement {
    const stage = getStarterPackStage(index);
    const cacheKey = this.getStarterQrKey(index, stage);
    const starterOrder = this.getSelectionOrder('starter', index);
    const isSelected = starterOrder > 0;
    const isJustSaved = this.savedStarterIdx === index;

    const item = document.createElement('div');
    const isWinterCard = stage.themeId === THEME.WINTER;
    item.className = `cardbox-item ${isSelected ? 'is-selected is-card-selected' : ''} ${isWinterCard ? 'is-winter-item' : ''}`;
    item.dataset.testid = `starter-pack-item-${index}`;

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'cardbox-thumb-wrap';
    thumbWrap.append(this.createThumbElement(stage, cacheKey));

    const selectBtn = document.createElement('button');
    selectBtn.type = 'button';
    selectBtn.className = `cardbox-select-btn ${isSelected ? 'is-selected is-checked' : ''}`;
    selectBtn.dataset.testid = `starter-pack-select-${index}`;
    selectBtn.setAttribute('aria-pressed', String(isSelected));
    selectBtn.setAttribute('aria-label', t(this.lang, 'selectedCount'));

    const checkBox = document.createElement('span');
    checkBox.className = `cardbox-check-box ${isSelected ? 'is-selected is-checked' : ''}`;
    checkBox.innerHTML = isSelected
      ? `<span class="cardbox-order-num">${starterOrder}</span>`
      : '';
    selectBtn.append(checkBox);

    const ref: CardSelectionRef = { item, selectBtn, checkBox };
    this.starterCardRefs.set(index, ref);

    selectBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.toggleSelection({ kind: 'starter', index });
      this.refreshSelectionOrderBadges();
      this.patchDeckBarSelection();
    });
    thumbWrap.append(selectBtn);

    // Top-right badges: #1..#N gold pill + optional 2P violet chip
    const badges = document.createElement('div');
    badges.className = 'cardbox-thumb-badges';

    const numPill = document.createElement('span');
    numPill.className = 'cardbox-num-chip';
    numPill.textContent = `#${index + 1}`;
    badges.append(numPill);

    if (stage.twoPlayer) {
      const coopChip = document.createElement('span');
      coopChip.className = 'cardbox-2p-chip is-inline';
      coopChip.textContent = t(this.lang, 'coop');
      badges.append(coopChip);
    }
    thumbWrap.append(badges);

    const sealRow = this.buildSealRow(this.studioState.getStarterSeal(index));
    if (sealRow) {
      thumbWrap.append(sealRow);
    }

    // Title row with mini iconId badge + closed-enum title
    const iconBg = CARD_ICON_BG[stage.iconId] ?? CARD_ICON_BG[0];
    const title = document.createElement('div');
    title.className = 'cardbox-item-title cardbox-item-title-with-ic';
    title.innerHTML = `
      <span class="cardbox-title-emblem" style="background:${iconBg}">${getCardIconSvg(stage.iconId)}</span>
      <span class="cardbox-title-text">${formatCardTitle(this.lang, stage.iconId, stage.titleId)}</span>
    `;

    // 3-icon primary rule strip
    const rulesRow = this.buildRuleStrip(stage);

    // Action row: Emerald Play | Cobalt Print | Cream Save
    const actions = document.createElement('div');
    actions.className = 'cardbox-item-actions';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'toy-btn toy-btn-emerald cardbox-load-btn';
    playBtn.dataset.testid = `starter-pack-play-${index}`;
    playBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('play')}</span><span class="btn-label">${t(this.lang, 'play')}</span>`;
    playBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.close(true);
      this.callbacks.onLoadStage(stage, index);
    });

    const printBtn = document.createElement('button');
    printBtn.type = 'button';
    printBtn.className = 'toy-btn toy-btn-cobalt cardbox-act-icon-btn cardbox-print-btn';
    printBtn.dataset.testid = `starter-pack-print-${index}`;
    printBtn.title = t(this.lang, 'printCard');
    printBtn.setAttribute('aria-label', t(this.lang, 'printCard'));
    printBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('print')}</span>`;
    printBtn.addEventListener('click', () => {
      this.close(true);
      this.callbacks.onPrintSingle(stage);
    });

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'toy-btn toy-btn-cream cardbox-act-icon-btn';
    saveBtn.dataset.testid = `starter-pack-save-${index}`;
    saveBtn.disabled = this.locked || savedCount >= CARD_BOX_LIMITS.MAX_CARDS;
    saveBtn.hidden = this.locked;
    saveBtn.title = t(this.lang, 'saveToBox');
    saveBtn.setAttribute('aria-label', t(this.lang, 'saveToBox'));
    saveBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg(isJustSaved ? 'checkOk' : 'save')}</span>`;
    saveBtn.addEventListener('click', () => {
      if (this.locked) return;
      const res = this.store.saveCard(stage, 'created');
      if (res.ok) {
        toySynth.play('scanOk');
        this.savedStarterIdx = index;
        if (!res.persisted) {
          this.showStatusToast('error', t(this.lang, 'sessionOnlyWarn'));
        }
        this.clearStarterSaveTimer();
        this.starterSaveTimer = window.setTimeout(() => {
          this.starterSaveTimer = null;
          this.savedStarterIdx = null;
          if (this.isOpen()) this.renderModal();
        }, 1200);
        this.callbacks.onDeckChanged();
        this.renderModal();
      } else {
        toySynth.play('scanErr');
        if (res.code === 'DECK_FULL') {
          this.showStatusToast('error', t(this.lang, 'deckFullWarn'));
          this.renderModal();
        }
      }
    });

    actions.append(playBtn, printBtn, saveBtn);
    item.append(thumbWrap, title, rulesRow, actions);
    return item;
  }

  private buildRuleStrip(stage: StageData): HTMLDivElement {
    const rulesRow = document.createElement('div');
    rulesRow.className = 'cardbox-item-rules';
    const r0 = stage.rules[0];
    if (r0) {
      rulesRow.innerHTML = `
        <span class="cardbox-rule-ic">${getSubjectSvg(r0.subject)}</span>
        <span class="card-mini-dot">•</span>
        <span class="cardbox-rule-ic">${getTriggerSvg(r0.trigger)}</span>
        <span class="card-mini-dot">•</span>
        <span class="cardbox-rule-ic">${getActionSvg(r0.action)}</span>
      `;
    } else {
      rulesRow.innerHTML = `<span class="cardbox-rule-ic">${getUiIconSvg('frogBadge')}</span>`;
    }
    return rulesRow;
  }

  private handleSaveCurrentStage(): void {
    if (this.locked || !this.currentStage) return;
    const res = this.store.saveCard(this.currentStage, 'created');
    if (res.ok) {
      toySynth.play('scanOk');
      this.justSaved = true;
      if (!res.persisted) {
        this.showStatusToast('error', t(this.lang, 'sessionOnlyWarn'));
      }
      this.clearSaveFlashTimer();
      this.saveFlashTimer = window.setTimeout(() => {
        this.saveFlashTimer = null;
        this.justSaved = false;
        if (this.isOpen()) this.renderModal();
      }, 1400);
      this.callbacks.onDeckChanged();
      this.renderModal();
    } else {
      toySynth.play('scanErr');
      if (res.code === 'DECK_FULL') {
        this.showStatusToast('error', t(this.lang, 'deckFullWarn'));
        this.renderModal();
      }
    }
  }

  private handleExportDeck(): void {
    try {
      const json = this.store.exportDeckJson(this.collections.exportCollections());
      const filename = 'paperboing-deck.paperboing.json';
      const triggerAnchor = (href: string): void => {
        const a = document.createElement('a');
        a.href = href;
        a.download = filename;
        a.rel = 'noopener';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
      };

      if (
        typeof Blob !== 'undefined' &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
      ) {
        const blob = new Blob([json], { type: 'application/json' });
        const objectUrl = URL.createObjectURL(blob);
        triggerAnchor(objectUrl);
        if (typeof URL.revokeObjectURL === 'function') {
          window.setTimeout(() => {
            try {
              URL.revokeObjectURL(objectUrl);
            } catch {
              // Ignore revoke errors
            }
          }, 2000);
        }
      } else {
        triggerAnchor(`data:application/json;charset=utf-8,${encodeURIComponent(json)}`);
      }
      toySynth.play('cardFlip');
    } catch {
      toySynth.play('scanErr');
    }
  }

  private async handleImportDeckFile(file: File): Promise<void> {
    if (this.locked) return;
    if (file.size > 256 * 1024) {
      toySynth.play('scanErr');
      this.showStatusToast('error', t(this.lang, 'deckImportErr'));
      if (this.isOpen()) this.renderModal();
      return;
    }

    let rawText = '';
    try {
      if (typeof file.text === 'function') {
        rawText = await file.text();
      } else {
        rawText = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
          reader.onerror = () => reject(new Error('READ_FAILED'));
          reader.readAsText(file);
        });
      }
    } catch {
      toySynth.play('scanErr');
      this.showStatusToast('error', t(this.lang, 'deckImportErr'));
      if (this.isOpen()) this.renderModal();
      return;
    }

    const res = this.store.importDeckJson(rawText);
    if (!res.ok) {
      toySynth.play('scanErr');
      this.showStatusToast('error', t(this.lang, 'deckImportErr'));
      if (this.isOpen()) this.renderModal();
      return;
    }

    const {
      added,
      skippedInvalid,
      skippedDuplicate,
      skippedFull,
      persisted,
      importedPacks,
    } = res.value;
    let packsAdded = 0;
    let packsPersisted = true;
    if (importedPacks && importedPacks.length > 0 && !this.locked) {
      const packImportRes = this.collections.importCollections(importedPacks);
      packsAdded = packImportRes.added;
      packsPersisted = packImportRes.persisted;
    }
    const totalAdded = added + packsAdded;
    const allPersisted = persisted && packsPersisted;

    if (skippedFull > 0) {
      toySynth.play(totalAdded > 0 ? 'scanOk' : 'scanErr');
      const msg =
        totalAdded > 0
          ? `${t(this.lang, 'deckImported')} (+${totalAdded}) · ${t(this.lang, 'deckFullWarn')}`
          : t(this.lang, 'deckFullWarn');
      this.showStatusToast('error', msg);
      if (totalAdded > 0) this.callbacks.onDeckChanged();
    } else if (totalAdded > 0) {
      toySynth.play('scanOk');
      if (!allPersisted) {
        this.showStatusToast(
          'error',
          `${t(this.lang, 'deckImported')} (+${totalAdded}) · ${t(this.lang, 'sessionOnlyWarn')}`,
        );
      } else {
        this.showStatusToast('ok', `${t(this.lang, 'deckImported')} (+${totalAdded})`);
      }
      this.callbacks.onDeckChanged();
    } else if (skippedInvalid > 0 && skippedDuplicate === 0 && skippedFull === 0) {
      toySynth.play('scanErr');
      this.showStatusToast('error', t(this.lang, 'deckImportErr'));
    } else {
      toySynth.play('scanOk');
      this.showStatusToast('ok', t(this.lang, 'deckImported'));
    }

    if (this.isOpen()) {
      this.renderModal();
    }
  }

  private buildPackSealBadge(seal: PackSeal, testId: string): HTMLSpanElement | null {
    if (!seal.completed && seal.beatenCount <= 0) {
      return null;
    }
    const badge = document.createElement('span');
    badge.className = `cardbox-pack-seal ${seal.completed ? 'is-completed' : ''}`;
    badge.dataset.testid = testId;
    const label = t(this.lang, seal.completed ? 'packTrophy' : 'beatenSeal');
    badge.title = label;
    badge.setAttribute('aria-label', `${label} (${seal.beatenCount}/${seal.totalCount})`);
    const iconSvg = seal.completed
      ? getUiIconSvg('verified')
      : getTriggerSvg(RULE_TRIGGER.CROWN);
    badge.innerHTML = `${iconSvg}<span>${seal.beatenCount}/${seal.totalCount}</span>`;
    return badge;
  }

  private buildPackMiniThumbs(
    stages: readonly StageData[],
    qrKeys: readonly (string | null)[],
    testIdPrefix: string,
    onPickStart: (startIndex: number) => void,
  ): HTMLDivElement {
    const thumbs = document.createElement('div');
    thumbs.className = 'cardbox-stack-thumbs';
    const previewCount = Math.min(4, stages.length);
    for (let i = 0; i < previewCount; i += 1) {
      const st = stages[i]!;
      const qr = qrKeys[i] ?? null;
      const mini = document.createElement('button');
      mini.type = 'button';
      mini.className = 'cardbox-stack-mini';
      mini.dataset.testid = `${testIdPrefix}-${i}`;
      const label = `${t(this.lang, 'play')} #${i + 1}`;
      mini.title = label;
      mini.setAttribute('aria-label', label);
      mini.append(this.createThumbElement(st, qr));
      const num = document.createElement('span');
      num.className = 'cardbox-stack-mini-num';
      num.textContent = String(i + 1);
      mini.append(num);
      mini.addEventListener('click', () => onPickStart(i));
      thumbs.append(mini);
    }
    if (stages.length > 4) {
      const more = document.createElement('span');
      more.className = 'cardbox-stack-more';
      more.textContent = `+${stages.length - 4}`;
      thumbs.append(more);
    }
    return thumbs;
  }

  private buildCuratedPackItem(def: CuratedPackDef): HTMLDivElement {
    const stages = getCuratedPackStages(def.id);
    const qrKeys = stages.map((st, idx) => {
      const starterIdx = def.stageIndices[idx];
      if (starterIdx !== undefined) {
        return this.getStarterQrKey(starterIdx, st);
      }
      const enc = encodeStage(st);
      return enc.ok ? enc.qrText : null;
    });
    const cardQrTexts = qrKeys.filter((q): q is string => q !== null);
    const packSeal = this.studioState.getPackSeal(cardQrTexts);

    const card = document.createElement('div');
    card.className = 'cardbox-stack-card';
    card.dataset.testid = `curated-pack-card-${def.id}`;

    const topRow = document.createElement('div');
    topRow.className = 'cardbox-stack-top';

    const iconBg = CARD_ICON_BG[def.iconId] ?? CARD_ICON_BG[0];
    const iconEmblem = document.createElement('div');
    iconEmblem.className = 'cardbox-stack-icon-emblem';
    iconEmblem.style.background = iconBg;
    iconEmblem.innerHTML = getCardIconSvg(def.iconId);

    const meta = document.createElement('div');
    meta.className = 'cardbox-stack-meta';

    const titleEl = document.createElement('div');
    titleEl.className = 'cardbox-stack-title';
    titleEl.textContent = t(this.lang, def.titleKey);

    const subEl = document.createElement('div');
    subEl.className = 'cardbox-stack-sub';

    const countChip = document.createElement('span');
    countChip.className = 'cardbox-stack-count';
    countChip.textContent = `${stages.length} ${t(this.lang, 'stackMapsCount')}`;
    subEl.append(countChip);

    const has2P = stages.some((s) => s.twoPlayer);
    const has1P = stages.some((s) => !s.twoPlayer);
    if (has2P) {
      const coopChip = document.createElement('span');
      coopChip.className = 'cardbox-2p-chip is-inline';
      coopChip.textContent = has1P ? '1P+2P' : t(this.lang, 'coop');
      subEl.append(coopChip);
    }

    const sealBadge = this.buildPackSealBadge(packSeal, `curated-pack-seal-${def.id}`);
    if (sealBadge) {
      subEl.append(sealBadge);
    }

    meta.append(titleEl, subEl);
    topRow.append(iconEmblem, meta);

    const thumbs = this.buildPackMiniThumbs(
      stages,
      qrKeys,
      `curated-pack-mini-${def.id}`,
      (startIndex) => {
        toySynth.play('cardFlip');
        this.close(true);
        this.callbacks.onPlayCollection?.(stages, {
          id: `curated-${def.id}`,
          iconId: def.iconId,
          titleId: def.titleId,
          startIndex,
        });
      },
    );

    const actions = document.createElement('div');
    actions.className = 'cardbox-item-actions';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'toy-btn toy-btn-emerald cardbox-load-btn';
    playBtn.dataset.testid = `curated-pack-play-${def.id}`;
    playBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('play')}</span><span class="btn-label">${t(this.lang, 'playStack')}</span>`;
    playBtn.addEventListener('click', () => {
      toySynth.play('cardFlip');
      this.close(true);
      this.callbacks.onPlayCollection?.(stages, {
        id: `curated-${def.id}`,
        iconId: def.iconId,
        titleId: def.titleId,
      });
    });

    const qrBtn = document.createElement('button');
    qrBtn.type = 'button';
    qrBtn.className = 'toy-btn toy-btn-amber cardbox-act-icon-btn';
    qrBtn.dataset.testid = `curated-pack-qr-${def.id}`;
    qrBtn.title = t(this.lang, 'sharePackQr');
    qrBtn.setAttribute('aria-label', t(this.lang, 'sharePackQr'));
    qrBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('qr')}</span>`;
    qrBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      if (this.callbacks.onSharePackQr) {
        this.close(true);
        this.callbacks.onSharePackQr({ iconId: def.iconId, titleId: def.titleId, stages });
      } else {
        this.close();
      }
    });

    const printBtn = document.createElement('button');
    printBtn.type = 'button';
    printBtn.className = 'toy-btn toy-btn-cobalt cardbox-act-icon-btn cardbox-print-btn';
    printBtn.dataset.testid = `curated-pack-print-${def.id}`;
    printBtn.title = t(this.lang, 'printA4');
    printBtn.setAttribute('aria-label', t(this.lang, 'printA4'));
    printBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('print')}</span>`;
    printBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.close(true);
      this.callbacks.onPrintDeck(stages, { iconId: def.iconId, titleId: def.titleId });
    });

    actions.append(playBtn, qrBtn, printBtn);
    card.append(topRow, thumbs, actions);
    return card;
  }

  private buildStackEditor(col: SavedCollection, stages: readonly StageData[]): HTMLDivElement {
    const editor = document.createElement('div');
    editor.className = 'cardbox-stack-editor';
    editor.dataset.testid = `stack-editor-${col.id}`;

    // Title stepper row: < Title >
    const titleRow = document.createElement('div');
    titleRow.className = 'cardbox-stack-title-row';

    const prevTitleBtn = document.createElement('button');
    prevTitleBtn.type = 'button';
    prevTitleBtn.className = 'toy-btn toy-btn-cream cardbox-editor-step-btn';
    prevTitleBtn.dataset.testid = `stack-title-prev-${col.id}`;
    prevTitleBtn.title = t(this.lang, 'packTitle');
    prevTitleBtn.setAttribute('aria-label', t(this.lang, 'packTitle'));
    prevTitleBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('chevronLeft')}</span>`;
    prevTitleBtn.addEventListener('click', () => {
      if (this.locked) return;
      toySynth.play('uiPop');
      const nextTitle = (((col.titleId - 1) + 16) % 16) as TitleId;
      this.collections.updateCollectionMeta(col.id, { titleId: nextTitle });
      this.renderModal();
    });

    const titleVal = document.createElement('div');
    titleVal.className = 'cardbox-stack-title-val';
    titleVal.textContent = formatCardTitle(this.lang, col.iconId, col.titleId);

    const nextTitleBtn = document.createElement('button');
    nextTitleBtn.type = 'button';
    nextTitleBtn.className = 'toy-btn toy-btn-cream cardbox-editor-step-btn';
    nextTitleBtn.dataset.testid = `stack-title-next-${col.id}`;
    nextTitleBtn.title = t(this.lang, 'packTitle');
    nextTitleBtn.setAttribute('aria-label', t(this.lang, 'packTitle'));
    nextTitleBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('chevronRight')}</span>`;
    nextTitleBtn.addEventListener('click', () => {
      if (this.locked) return;
      toySynth.play('uiPop');
      const nextTitle = ((col.titleId + 1) % 16) as TitleId;
      this.collections.updateCollectionMeta(col.id, { titleId: nextTitle });
      this.renderModal();
    });

    titleRow.append(prevTitleBtn, titleVal, nextTitleBtn);
    editor.append(titleRow);

    // Ordered map slots (1..N)
    const list = document.createElement('div');
    list.className = 'cardbox-stack-editor-list';

    for (let i = 0; i < col.cards.length; i += 1) {
      const st = stages[i];
      const qr = col.cards[i];
      if (!st || !qr) continue;

      const slot = document.createElement('div');
      slot.className = 'cardbox-stack-editor-slot';

      const thumb = document.createElement('div');
      thumb.className = 'cardbox-stack-editor-thumb';
      thumb.append(this.createThumbElement(st, qr));
      const num = document.createElement('span');
      num.className = 'cardbox-stack-mini-num';
      num.textContent = String(i + 1);
      thumb.append(num);

      const controls = document.createElement('div');
      controls.className = 'cardbox-stack-editor-controls';

      const moveLeftBtn = document.createElement('button');
      moveLeftBtn.type = 'button';
      moveLeftBtn.className = 'toy-btn toy-btn-cream cardbox-editor-btn';
      moveLeftBtn.dataset.testid = `stack-move-left-${col.id}-${i}`;
      moveLeftBtn.disabled = i === 0;
      moveLeftBtn.title = t(this.lang, 'stackPrev');
      moveLeftBtn.setAttribute('aria-label', `${t(this.lang, 'stackPrev')} #${i + 1}`);
      moveLeftBtn.textContent = '←';
      moveLeftBtn.addEventListener('click', () => {
        if (this.locked || i === 0) return;
        const nextCards = col.cards.slice();
        const prev = nextCards[i - 1]!;
        nextCards[i - 1] = nextCards[i]!;
        nextCards[i] = prev;
        const res = this.collections.updateCollectionCards(col.id, nextCards);
        if (res.ok) {
          toySynth.play('uiPop');
          this.renderModal();
        } else {
          toySynth.play('scanErr');
        }
      });

      const moveRightBtn = document.createElement('button');
      moveRightBtn.type = 'button';
      moveRightBtn.className = 'toy-btn toy-btn-cream cardbox-editor-btn';
      moveRightBtn.dataset.testid = `stack-move-right-${col.id}-${i}`;
      moveRightBtn.disabled = i === col.cards.length - 1;
      moveRightBtn.title = t(this.lang, 'stackNext');
      moveRightBtn.setAttribute('aria-label', `${t(this.lang, 'stackNext')} #${i + 1}`);
      moveRightBtn.textContent = '→';
      moveRightBtn.addEventListener('click', () => {
        if (this.locked || i >= col.cards.length - 1) return;
        const nextCards = col.cards.slice();
        const next = nextCards[i + 1]!;
        nextCards[i + 1] = nextCards[i]!;
        nextCards[i] = next;
        const res = this.collections.updateCollectionCards(col.id, nextCards);
        if (res.ok) {
          toySynth.play('uiPop');
          this.renderModal();
        } else {
          toySynth.play('scanErr');
        }
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'toy-btn toy-btn-cream cardbox-editor-btn cardbox-del-btn';
      removeBtn.dataset.testid = `stack-remove-map-${col.id}-${i}`;
      removeBtn.disabled = col.cards.length <= COLLECTION_LIMITS.MIN_CARDS;
      removeBtn.title = t(this.lang, 'deleteRule');
      removeBtn.setAttribute('aria-label', `${t(this.lang, 'deleteRule')} #${i + 1}`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => {
        if (this.locked || col.cards.length <= COLLECTION_LIMITS.MIN_CARDS) return;
        const nextCards = col.cards.filter((_, idx) => idx !== i);
        const res = this.collections.updateCollectionCards(col.id, nextCards);
        if (res.ok) {
          toySynth.play('uiPop');
          this.renderModal();
        } else {
          toySynth.play('scanErr');
        }
      });

      controls.append(moveLeftBtn, moveRightBtn, removeBtn);
      slot.append(thumb, controls);
      list.append(slot);
    }
    editor.append(list);

    // + This Map button
    let currentQrText: string | null = null;
    if (this.currentStage) {
      const enc = encodeStage(this.currentStage);
      if (enc.ok) currentQrText = enc.qrText;
    }
    const alreadyInPack = currentQrText !== null && col.cards.includes(currentQrText);
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'toy-btn toy-btn-emerald cardbox-stack-add-btn';
    addBtn.dataset.testid = `stack-add-current-${col.id}`;
    addBtn.disabled =
      !this.currentStage ||
      currentQrText === null ||
      col.cards.length >= COLLECTION_LIMITS.MAX_CARDS ||
      alreadyInPack;
    addBtn.innerHTML = `<span class="btn-label">${t(this.lang, 'addCurrentMap')}</span>`;
    addBtn.addEventListener('click', () => {
      if (this.locked || !this.currentStage) return;
      const res = this.collections.addCardToCollection(col.id, this.currentStage);
      if (res.ok) {
        toySynth.play('scanOk');
        this.renderModal();
      } else {
        toySynth.play('scanErr');
        if (res.code === 'PACK_FULL') {
          this.showStatusToast('error', t(this.lang, 'packMaxWarn'));
          this.renderModal();
        }
      }
    });
    editor.append(addBtn);

    return editor;
  }

  private buildStackItem(col: SavedCollection): HTMLDivElement | null {
    const resolved = this.collections.getCollection(col.id);
    if (!resolved) return null;
    const { stages } = resolved;
    const isEditing = this.editingStackId === col.id && !this.locked;
    const packSeal = this.studioState.getPackSeal(col.cards);

    const card = document.createElement('div');
    card.className = 'cardbox-stack-card';
    card.dataset.testid = `stack-card-${col.id}`;

    // Header: Tappable closed-enum Icon Emblem + Title + Count/Player/Seal badges
    const topRow = document.createElement('div');
    topRow.className = 'cardbox-stack-top';

    const iconBg = CARD_ICON_BG[col.iconId] ?? CARD_ICON_BG[0];
    const iconBtn = document.createElement('button');
    iconBtn.type = 'button';
    iconBtn.className = 'cardbox-stack-icon-btn';
    iconBtn.dataset.testid = `stack-icon-${col.id}`;
    iconBtn.style.background = iconBg;
    iconBtn.disabled = this.locked;
    iconBtn.title = t(this.lang, 'stackIconHint');
    iconBtn.setAttribute('aria-label', t(this.lang, 'stackIconHint'));
    iconBtn.innerHTML = getCardIconSvg(col.iconId);
    iconBtn.addEventListener('click', () => {
      if (this.locked) return;
      toySynth.play('uiPop');
      const nextIcon = ((col.iconId + 1) % 16) as IconId;
      this.collections.updateCollectionIcon(col.id, nextIcon);
      this.renderModal();
    });

    const meta = document.createElement('div');
    meta.className = 'cardbox-stack-meta';

    const titleEl = document.createElement('div');
    titleEl.className = 'cardbox-stack-title';
    titleEl.textContent = formatCardTitle(this.lang, col.iconId, col.titleId);

    const subEl = document.createElement('div');
    subEl.className = 'cardbox-stack-sub';

    const countChip = document.createElement('span');
    countChip.className = 'cardbox-stack-count';
    countChip.textContent = `${stages.length} ${t(this.lang, 'stackMapsCount')}`;
    subEl.append(countChip);

    const has2P = stages.some((s) => s.twoPlayer);
    const has1P = stages.some((s) => !s.twoPlayer);
    if (has2P) {
      const coopChip = document.createElement('span');
      coopChip.className = 'cardbox-2p-chip is-inline';
      coopChip.textContent = has1P ? '1P+2P' : t(this.lang, 'coop');
      subEl.append(coopChip);
    }

    const sealBadge = this.buildPackSealBadge(packSeal, `stack-seal-${col.id}`);
    if (sealBadge) {
      subEl.append(sealBadge);
    }

    meta.append(titleEl, subEl);
    topRow.append(iconBtn, meta);

    // Ordered clickable mini-thumbnail strip (up to 4 previews + "+N" badge)
    const thumbs = this.buildPackMiniThumbs(
      stages,
      col.cards,
      `stack-mini-${col.id}`,
      (startIndex) => {
        toySynth.play('cardFlip');
        this.close(true);
        this.callbacks.onPlayCollection?.(stages, {
          id: col.id,
          iconId: col.iconId,
          titleId: col.titleId,
          startIndex,
        });
      },
    );

    // Bottom Actions: Play Pack | Pack QR | Edit | Print A4 | Delete
    const actions = document.createElement('div');
    actions.className = 'cardbox-item-actions';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'toy-btn toy-btn-emerald cardbox-load-btn';
    playBtn.dataset.testid = `stack-play-${col.id}`;
    playBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('play')}</span><span class="btn-label">${t(this.lang, 'playStack')}</span>`;
    playBtn.addEventListener('click', () => {
      toySynth.play('cardFlip');
      this.close(true);
      this.callbacks.onPlayCollection?.(stages, {
        id: col.id,
        iconId: col.iconId,
        titleId: col.titleId,
      });
    });

    const qrBtn = document.createElement('button');
    qrBtn.type = 'button';
    qrBtn.className = 'toy-btn toy-btn-amber cardbox-act-icon-btn';
    qrBtn.dataset.testid = `stack-qr-${col.id}`;
    qrBtn.title = t(this.lang, 'sharePackQr');
    qrBtn.setAttribute('aria-label', t(this.lang, 'sharePackQr'));
    qrBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('qr')}</span>`;
    qrBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      if (this.callbacks.onSharePackQr) {
        this.close(true);
        this.callbacks.onSharePackQr({ iconId: col.iconId, titleId: col.titleId, stages });
      } else {
        this.close();
      }
    });

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = `toy-btn ${isEditing ? 'toy-btn-amber is-selected' : 'toy-btn-cream'} cardbox-act-icon-btn`;
    editBtn.dataset.testid = `stack-edit-${col.id}`;
    editBtn.disabled = this.locked;
    editBtn.hidden = this.locked;
    editBtn.setAttribute('aria-pressed', String(isEditing));
    editBtn.title = t(this.lang, isEditing ? 'doneEdit' : 'editPack');
    editBtn.setAttribute('aria-label', t(this.lang, isEditing ? 'doneEdit' : 'editPack'));
    editBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg(isEditing ? 'checkOk' : 'build')}</span>`;
    editBtn.addEventListener('click', () => {
      if (this.locked) return;
      toySynth.play('uiPop');
      this.editingStackId = this.editingStackId === col.id ? null : col.id;
      this.renderModal();
    });

    const printBtn = document.createElement('button');
    printBtn.type = 'button';
    printBtn.className = 'toy-btn toy-btn-cobalt cardbox-act-icon-btn cardbox-print-btn';
    printBtn.dataset.testid = `stack-print-${col.id}`;
    printBtn.title = t(this.lang, 'printA4');
    printBtn.setAttribute('aria-label', t(this.lang, 'printA4'));
    printBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('print')}</span>`;
    printBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.close(true);
      this.callbacks.onPrintDeck(stages, { iconId: col.iconId, titleId: col.titleId });
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'toy-btn toy-btn-cream cardbox-act-icon-btn cardbox-del-btn';
    delBtn.dataset.testid = `stack-del-${col.id}`;
    delBtn.disabled = this.locked;
    delBtn.hidden = this.locked;
    delBtn.title = t(this.lang, 'deleteRule');
    delBtn.setAttribute('aria-label', t(this.lang, 'deleteRule'));
    delBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('trash')}</span>`;
    delBtn.addEventListener('click', () => {
      if (this.locked) return;
      const res = this.collections.deleteCollection(col.id);
      if (res.ok) {
        toySynth.play('uiPop');
        if (this.editingStackId === col.id) {
          this.editingStackId = null;
        }
        this.clearStatusToastTimer();
        this.statusToast = null;
        this.undoEntry = null;
        this.undoStackEntry = { collection: res.value.deleted, index: res.value.index };
        this.clearUndoTimer();
        this.undoToastTimer = window.setTimeout(() => {
          this.undoToastTimer = null;
          this.undoStackEntry = null;
          if (this.isOpen()) this.renderModal();
        }, 6000);
        this.renderModal();
      } else {
        toySynth.play('scanErr');
      }
    });

    actions.append(playBtn, qrBtn, editBtn, printBtn, delBtn);
    card.append(topRow, thumbs, actions);
    if (isEditing) {
      card.append(this.buildStackEditor(col, stages));
    }
    return card;
  }

  private resolveSelectedStagesInOrder(maxCards: number = COLLECTION_LIMITS.MAX_CARDS): StageData[] {
    const stages: StageData[] = [];
    for (const entry of this.selectionOrder) {
      if (stages.length >= maxCards) break;
      if (entry.kind === 'saved') {
        const resolved = this.store.getCard(entry.id);
        if (resolved) stages.push(resolved.stage);
      } else if (entry.index >= 0 && entry.index < STARTER_PACK.length) {
        stages.push(getStarterPackStage(entry.index));
      }
    }
    return stages;
  }

  private handlePlaySelectedStack(): void {
    const stages = this.resolveSelectedStagesInOrder();
    if (stages.length < COLLECTION_LIMITS.MIN_CARDS) return;
    toySynth.play('cardFlip');
    const first = stages[0];
    const iconId = first?.iconId ?? 0;
    const titleId = first?.titleId ?? iconId;
    this.close(true);
    this.callbacks.onPlayCollection?.(stages, { id: null, iconId, titleId });
  }

  private handleSaveSelectedStack(): void {
    if (this.locked) return;
    const stages = this.resolveSelectedStagesInOrder();
    if (stages.length < COLLECTION_LIMITS.MIN_CARDS) return;
    const truncated = this.selectionOrder.length > COLLECTION_LIMITS.MAX_CARDS;
    const res = this.collections.saveCollection(stages);
    if (res.ok) {
      toySynth.play('scanOk');
      const notes: string[] = [];
      if (truncated) notes.push(t(this.lang, 'packMaxWarn'));
      if (!res.persisted) notes.push(t(this.lang, 'sessionOnlyWarn'));
      if (notes.length > 0) {
        this.showStatusToast(
          res.persisted ? 'ok' : 'error',
          `${t(this.lang, 'stackSaved')} · ${notes.join(' · ')}`,
        );
      } else {
        this.showStatusToast('ok', t(this.lang, 'stackSaved'));
      }
      this.renderModal();
    } else {
      toySynth.play('scanErr');
      if (res.code === 'COLLECTIONS_FULL') {
        this.showStatusToast('error', t(this.lang, 'stackFullWarn'));
        this.renderModal();
      }
    }
  }

  private handleRestoreDeletedStack(): void {
    if (this.locked || !this.undoStackEntry) return;
    const { collection, index } = this.undoStackEntry;
    const res = this.collections.restoreCollection(collection, index);
    if (res.ok) {
      toySynth.play('uiPop');
      this.clearUndoTimer();
      this.undoStackEntry = null;
      this.renderModal();
    } else {
      toySynth.play('scanErr');
    }
  }

  private handleRestoreDeleted(): void {
    if (this.locked || !this.undoEntry) return;
    const { card, index } = this.undoEntry;
    const res = this.store.restoreCard(card, index);
    if (res.ok) {
      toySynth.play('uiPop');
      this.clearUndoTimer();
      this.undoEntry = null;
      this.callbacks.onDeckChanged();
      this.renderModal();
    } else {
      toySynth.play('scanErr');
    }
  }

  private handlePrintSelected(): void {
    const stages = this.resolveSelectedStagesInOrder(Number.POSITIVE_INFINITY);
    if (stages.length === 0) return;
    this.close(true);
    this.callbacks.onPrintDeck(stages);
  }
}
