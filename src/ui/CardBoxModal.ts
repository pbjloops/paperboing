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
  STARTER_PACK,
  WINTER_STARTER_START_INDEX,
  getStarterPackStage,
} from '../core/presets';
import { RULE_TRIGGER, THEME, type IconId, type Lang, type StageData } from '../core/types';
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
    opts?: { id?: string | null; iconId?: IconId },
  ) => void;
  onPrintDeck: (stages: StageData[]) => void;
  onPrintSingle: (stage: StageData) => void;
  onDeckChanged: () => void;
  onClose: () => void;
}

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
  private selectedSavedIds = new Set<string>();
  private selectedStarterIds = new Set<number>();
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

  private pruneSelection(): void {
    const existingIds = new Set(this.store.listCards().map((c) => c.id));
    for (const id of Array.from(this.selectedSavedIds)) {
      if (!existingIds.has(id)) {
        this.selectedSavedIds.delete(id);
      }
    }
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

  private getSelectionOrder(tab: 'saved' | 'starters', key: string | number): number {
    if (tab === 'saved') {
      let idx = 1;
      for (const id of this.selectedSavedIds) {
        if (id === key) return idx;
        idx += 1;
      }
      return 0;
    }
    let idx = 1;
    for (const id of this.selectedStarterIds) {
      if (id === key) return idx;
      idx += 1;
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
        const order = this.getSelectionOrder('starters', idx);
        this.patchCardCheckState(ref, order > 0, order);
      }
    }
  }

  private patchDeckBarSelection(): void {
    const savedActive = this.activeTab === 'saved';
    const visibleStarterIndices = this.getVisibleStarterIndices();
    const totalItems = savedActive ? this.store.count() : visibleStarterIndices.length;
    const activeSelCount = savedActive
      ? this.selectedSavedIds.size
      : visibleStarterIndices.filter((idx) => this.selectedStarterIds.has(idx)).length;
    const allSelected = totalItems > 0 && activeSelCount === totalItems;
    const totalSelected = savedActive ? this.selectedSavedIds.size : this.selectedStarterIds.size;

    if (this.selCountEl) {
      this.selCountEl.textContent = `${activeSelCount} ${t(this.lang, 'selectedCount')}`;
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
      ? this.selectedSavedIds.size
      : visibleStarterIndices.filter((idx) => this.selectedStarterIds.has(idx)).length;

    const selCount = document.createElement('span');
    selCount.className = 'cardbox-sel-count';
    selCount.textContent = `${activeSelCount} ${t(this.lang, 'selectedCount')}`;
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
          currentCards.length > 0 && this.selectedSavedIds.size === currentCards.length;
        if (currentlyAll) {
          this.selectedSavedIds.clear();
        } else {
          for (const c of currentCards) {
            this.selectedSavedIds.add(c.id);
          }
        }
      } else {
        const currentVisible = this.getVisibleStarterIndices();
        const currentlyAll =
          currentVisible.length > 0 &&
          currentVisible.every((idx) => this.selectedStarterIds.has(idx));
        if (currentlyAll) {
          for (const idx of currentVisible) {
            this.selectedStarterIds.delete(idx);
          }
        } else {
          for (const idx of currentVisible) {
            this.selectedStarterIds.add(idx);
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

    const totalSelectedCount = savedActive
      ? this.selectedSavedIds.size
      : this.selectedStarterIds.size;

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
    printDeckBtn.addEventListener('click', () => {
      if (savedActive) {
        this.handlePrintSelectedSaved(this.store.listCards());
      } else {
        this.handlePrintSelectedStarters();
      }
    });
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
      if (stacks.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'cardbox-empty';
        empty.dataset.testid = 'stacks-empty';

        const emptyArt = document.createElement('div');
        emptyArt.className = 'cardbox-empty-art';
        emptyArt.innerHTML = `<span class="cardbox-empty-frog">${getUiIconSvg('pack')}</span><span class="cardbox-empty-card">${getUiIconSvg('play')}</span>`;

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
        body.append(empty);
      } else {
        const grid = document.createElement('div');
        grid.className = 'cardbox-stacks-grid';
        grid.dataset.testid = 'stacks-grid';

        for (const col of stacks) {
          const stackEl = this.buildStackItem(col);
          if (stackEl) grid.append(stackEl);
        }
        body.append(grid);
      }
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
    const isSelected = this.selectedSavedIds.has(card.id);

    const item = document.createElement('div');
    item.className = `cardbox-item ${isSelected ? 'is-selected is-card-selected' : ''}`;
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
    const savedOrder = isSelected ? this.getSelectionOrder('saved', card.id) : 0;
    checkBox.innerHTML = isSelected
      ? `<span class="cardbox-order-num">${savedOrder}</span>`
      : '';
    selectBtn.append(checkBox);

    const ref: CardSelectionRef = { item, selectBtn, checkBox };
    this.savedCardRefs.set(card.id, ref);

    selectBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      if (this.selectedSavedIds.has(card.id)) {
        this.selectedSavedIds.delete(card.id);
      } else {
        this.selectedSavedIds.add(card.id);
      }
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
        this.selectedSavedIds.delete(card.id);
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
    const isSelected = this.selectedStarterIds.has(index);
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
    const starterOrder = isSelected ? this.getSelectionOrder('starters', index) : 0;
    checkBox.innerHTML = isSelected
      ? `<span class="cardbox-order-num">${starterOrder}</span>`
      : '';
    selectBtn.append(checkBox);

    const ref: CardSelectionRef = { item, selectBtn, checkBox };
    this.starterCardRefs.set(index, ref);

    selectBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      if (this.selectedStarterIds.has(index)) {
        this.selectedStarterIds.delete(index);
      } else {
        this.selectedStarterIds.add(index);
      }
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
      const json = this.store.exportDeckJson();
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

    const { added, skippedInvalid, skippedDuplicate, skippedFull, persisted } = res.value;
    if (skippedFull > 0) {
      toySynth.play(added > 0 ? 'scanOk' : 'scanErr');
      const msg =
        added > 0
          ? `${t(this.lang, 'deckImported')} (+${added}) · ${t(this.lang, 'deckFullWarn')}`
          : t(this.lang, 'deckFullWarn');
      this.showStatusToast('error', msg);
      if (added > 0) this.callbacks.onDeckChanged();
    } else if (added > 0) {
      toySynth.play('scanOk');
      if (!persisted) {
        this.showStatusToast('error', `${t(this.lang, 'deckImported')} (+${added}) · ${t(this.lang, 'sessionOnlyWarn')}`);
      } else {
        this.showStatusToast('ok', `${t(this.lang, 'deckImported')} (+${added})`);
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

  private buildStackItem(col: SavedCollection): HTMLDivElement | null {
    const resolved = this.collections.getCollection(col.id);
    if (!resolved) return null;
    const { stages } = resolved;

    const card = document.createElement('div');
    card.className = 'cardbox-stack-card';
    card.dataset.testid = `stack-card-${col.id}`;

    // Header: Tappable closed-enum Icon Emblem + Title + Count/Player badges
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
    titleEl.textContent = formatCardTitle(this.lang, col.iconId, col.iconId);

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

    meta.append(titleEl, subEl);
    topRow.append(iconBtn, meta);

    // Ordered mini-thumbnail strip (up to 4 previews + "+N" badge)
    const thumbs = document.createElement('div');
    thumbs.className = 'cardbox-stack-thumbs';
    const previewCount = Math.min(4, stages.length);
    for (let i = 0; i < previewCount; i += 1) {
      const st = stages[i]!;
      const qr = col.cards[i] ?? null;
      const mini = document.createElement('div');
      mini.className = 'cardbox-stack-mini';
      mini.append(this.createThumbElement(st, qr));
      const num = document.createElement('span');
      num.className = 'cardbox-stack-mini-num';
      num.textContent = String(i + 1);
      mini.append(num);
      thumbs.append(mini);
    }
    if (stages.length > 4) {
      const more = document.createElement('span');
      more.className = 'cardbox-stack-more';
      more.textContent = `+${stages.length - 4}`;
      thumbs.append(more);
    }

    // Bottom Actions: Play Pack | Print A4 | Delete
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
      this.callbacks.onPlayCollection?.(stages, { id: col.id, iconId: col.iconId });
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
      this.callbacks.onPrintDeck(stages);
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

    actions.append(playBtn, printBtn, delBtn);
    card.append(topRow, thumbs, actions);
    return card;
  }

  private resolveSelectedStagesInOrder(): StageData[] {
    const stages: StageData[] = [];
    if (this.activeTab === 'saved') {
      for (const id of this.selectedSavedIds) {
        if (stages.length >= COLLECTION_LIMITS.MAX_CARDS) break;
        const resolved = this.store.getCard(id);
        if (resolved) stages.push(resolved.stage);
      }
    } else if (this.activeTab === 'starters') {
      for (const idx of this.selectedStarterIds) {
        if (stages.length >= COLLECTION_LIMITS.MAX_CARDS) break;
        if (idx >= 0 && idx < STARTER_PACK.length) {
          stages.push(getStarterPackStage(idx));
        }
      }
    }
    return stages;
  }

  private handlePlaySelectedStack(): void {
    const stages = this.resolveSelectedStagesInOrder();
    if (stages.length < COLLECTION_LIMITS.MIN_CARDS) return;
    toySynth.play('cardFlip');
    const iconId = stages[0]?.iconId ?? 0;
    this.close(true);
    this.callbacks.onPlayCollection?.(stages, { id: null, iconId });
  }

  private handleSaveSelectedStack(): void {
    if (this.locked) return;
    const stages = this.resolveSelectedStagesInOrder();
    if (stages.length < COLLECTION_LIMITS.MIN_CARDS) return;
    const res = this.collections.saveCollection(stages);
    if (res.ok) {
      toySynth.play('scanOk');
      if (!res.persisted) {
        this.showStatusToast(
          'error',
          `${t(this.lang, 'stackSaved')} · ${t(this.lang, 'sessionOnlyWarn')}`,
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

  private handlePrintSelectedSaved(cards: readonly SavedCard[]): void {
    const stages: StageData[] = [];
    for (const card of cards) {
      if (!this.selectedSavedIds.has(card.id)) continue;
      const resolved = this.store.getCard(card.id);
      if (resolved) stages.push(resolved.stage);
    }
    if (stages.length === 0) return;
    this.close(true);
    this.callbacks.onPrintDeck(stages);
  }

  private handlePrintSelectedStarters(): void {
    const stages: StageData[] = [];
    for (let i = 0; i < STARTER_PACK.length; i++) {
      if (this.selectedStarterIds.has(i)) {
        stages.push(getStarterPackStage(i));
      }
    }
    if (stages.length === 0) return;
    this.close(true);
    this.callbacks.onPrintDeck(stages);
  }
}
