/**
 * Offline Kid-Friendly Card Box & 8-Level Starter Pack Drawer / Modal for PaperBoing.
 *
 * - Zero accounts, zero PII, zero free-text:
 *   Tab 1: Card Box — validated local PB1: cards from CardBoxStore (max 36 cards)
 *          with live stage thumbnails, closed-enum titles, 3-icon rule strips, 2P badges,
 *          1-tap Save current stage, Play, Duplicate, Delete-with-Undo, and Print A4.
 *   Tab 2: Starter Pack — 8 curated levels (STARTER_PACK) with live canvas thumbnails,
 *          #1..#8 badges, 2P chips, iconId emblems, multi-select Print A4, and
 *          1-tap Play, Print single card, or Save copy to Card Box.
 */

import { createSim } from '../core/physics';
import { STARTER_PACK, getStarterPackStage } from '../core/presets';
import type { Lang, StageData } from '../core/types';
import { toySynth } from '../audio/synth';
import { t, type StringKey } from '../i18n/strings';
import {
  CARD_BOX_LIMITS,
  type CardBoxStore,
  type SavedCard,
} from '../storage/cardBox';
import {
  CARD_ICON_BG,
  getActionSvg,
  getCardIconSvg,
  getSubjectSvg,
  getTriggerSvg,
  getUiIconSvg,
} from './pictograms';
import type { StageRenderer } from './renderer';

export type CardBoxTab = 'saved' | 'starters';

export interface CardBoxModalCallbacks {
  onLoadStage: (stage: StageData) => void;
  onPrintDeck: (stages: StageData[]) => void;
  onPrintSingle: (stage: StageData) => void;
  onDeckChanged: () => void;
  onClose: () => void;
}

export class CardBoxModal {
  private readonly store: CardBoxStore;
  private readonly renderer: StageRenderer;
  private readonly callbacks: CardBoxModalCallbacks;

  private backdropEl: HTMLDivElement | null = null;
  private currentStage: StageData | null = null;
  private lang: Lang = 'en';
  private activeTab: CardBoxTab = 'saved';
  private selectedSavedIds = new Set<string>();
  private selectedStarterIds = new Set<number>();
  private justSaved = false;
  private saveFlashTimer: number | null = null;
  private savedStarterIdx: number | null = null;
  private starterSaveTimer: number | null = null;

  private undoEntry: { card: SavedCard; index: number } | null = null;
  private undoToastTimer: number | null = null;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;

  constructor(
    store: CardBoxStore,
    renderer: StageRenderer,
    callbacks: CardBoxModalCallbacks,
  ) {
    this.store = store;
    this.renderer = renderer;
    this.callbacks = callbacks;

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

  public open(currentStage: StageData, lang: Lang, tab: CardBoxTab = 'saved'): void {
    this.currentStage = currentStage;
    this.lang = lang;
    this.activeTab = tab;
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

  public close(silent = false): void {
    this.clearSaveFlashTimer();
    this.clearStarterSaveTimer();
    this.clearUndoTimer();
    this.undoEntry = null;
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

  private pruneSelection(): void {
    const existingIds = new Set(this.store.listCards().map((c) => c.id));
    for (const id of Array.from(this.selectedSavedIds)) {
      if (!existingIds.has(id)) {
        this.selectedSavedIds.delete(id);
      }
    }
  }

  private renderModal(): void {
    if (this.backdropEl) {
      this.backdropEl.remove();
    }

    const cards = this.store.listCards();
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

    tabs.append(savedTabBtn, startersTabBtn);

    const headerActions = document.createElement('div');
    headerActions.className = 'cardbox-header-actions';

    if (savedActive) {
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'toy-btn toy-btn-emerald cardbox-save-btn';
      saveBtn.dataset.testid = 'card-box-save-btn';
      saveBtn.disabled = !this.currentStage || cards.length >= CARD_BOX_LIMITS.MAX_CARDS;
      saveBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg(this.justSaved ? 'checkOk' : 'save')}</span><span class="btn-label">${t(this.lang, this.justSaved ? 'savedOk' : 'saveCard')}</span>`;
      saveBtn.addEventListener('click', () => this.handleSaveCurrentStage());
      headerActions.append(saveBtn);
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

    headerActions.append(closeBtn);
    header.append(tabs, headerActions);

    // --- SHARED DECK PRINT BAR (operates on active tab) ---
    const deckBar = document.createElement('div');
    deckBar.className = 'cardbox-deckbar';

    const selGroup = document.createElement('div');
    selGroup.className = 'cardbox-sel-group';

    const totalItems = savedActive ? cards.length : STARTER_PACK.length;
    const activeSelCount = savedActive
      ? this.selectedSavedIds.size
      : this.selectedStarterIds.size;

    const selCount = document.createElement('span');
    selCount.className = 'cardbox-sel-count';
    selCount.textContent = `${activeSelCount} ${t(this.lang, 'selectedCount')}`;

    const allSelected = totalItems > 0 && activeSelCount === totalItems;
    const selectAllBtn = document.createElement('button');
    selectAllBtn.type = 'button';
    selectAllBtn.className = 'toy-btn toy-btn-cream cardbox-sel-all-btn';
    selectAllBtn.dataset.testid = 'card-box-select-all-btn';
    selectAllBtn.disabled = totalItems === 0;
    selectAllBtn.textContent = t(this.lang, allSelected ? 'clearSelection' : 'selectAll');
    selectAllBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      if (savedActive) {
        if (allSelected) {
          this.selectedSavedIds.clear();
        } else {
          for (const c of cards) {
            this.selectedSavedIds.add(c.id);
          }
        }
      } else {
        if (allSelected) {
          this.selectedStarterIds.clear();
        } else {
          for (let i = 0; i < STARTER_PACK.length; i++) {
            this.selectedStarterIds.add(i);
          }
        }
      }
      this.renderModal();
    });

    selGroup.append(selCount, selectAllBtn);

    const printDeckBtn = document.createElement('button');
    printDeckBtn.type = 'button';
    printDeckBtn.className = 'toy-btn toy-btn-cobalt cardbox-print-btn';
    printDeckBtn.dataset.testid = 'card-box-print-selected-btn';
    printDeckBtn.disabled = activeSelCount === 0;
    printDeckBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('print')}</span><span class="btn-label">${t(this.lang, 'printA4')}</span>`;
    printDeckBtn.addEventListener('click', () => {
      if (savedActive) {
        this.handlePrintSelectedSaved(cards);
      } else {
        this.handlePrintSelectedStarters();
      }
    });

    deckBar.append(selGroup, printDeckBtn);

    // --- RECESSED SCROLL BODY: Saved Cards OR 8-Level Starter Pack ---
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

        const emptyCta = document.createElement('button');
        emptyCta.type = 'button';
        emptyCta.className = 'toy-btn toy-btn-emerald cardbox-empty-cta';
        emptyCta.innerHTML = `<span class="btn-icon">${getUiIconSvg('save')}</span><span class="btn-label">${t(this.lang, 'saveCard')}</span>`;
        emptyCta.addEventListener('click', () => this.handleSaveCurrentStage());

        empty.append(emptyArt, emptyText, emptyCta);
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
    } else {
      const grid = document.createElement('div');
      grid.className = 'cardbox-grid';
      grid.dataset.testid = 'starter-pack-grid';

      for (let i = 0; i < STARTER_PACK.length; i++) {
        grid.append(this.buildStarterPackItem(i, cards.length));
      }
      body.append(grid);
    }

    modal.append(header, deckBar, body);

    // --- DELETE-WITH-UNDO TOAST (pinned bottom inside modal) ---
    if (this.undoEntry && savedActive) {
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
    }

    backdrop.append(modal);
    document.body.append(backdrop);
    this.backdropEl = backdrop;
  }

  private buildSavedCardItem(card: SavedCard): HTMLDivElement | null {
    const resolved = this.store.getCard(card.id);
    if (!resolved) return null;
    const { stage } = resolved;
    const previewSim = createSim(stage);
    const isSelected = this.selectedSavedIds.has(card.id);

    const item = document.createElement('div');
    item.className = `cardbox-item ${isSelected ? 'is-selected' : ''}`;
    item.dataset.testid = `card-box-item-${card.id}`;

    // Thumbnail stage window + selection checkbox + optional 2P chip
    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'cardbox-thumb-wrap';

    const canvas = document.createElement('canvas');
    canvas.className = 'cardbox-thumb-canvas';
    this.renderer.renderThumbnailToCanvas(canvas, stage, previewSim, 320, 210);
    thumbWrap.append(canvas);

    const selectBtn = document.createElement('button');
    selectBtn.type = 'button';
    selectBtn.className = `cardbox-select-btn ${isSelected ? 'is-checked' : ''}`;
    selectBtn.dataset.testid = `card-box-select-${card.id}`;
    selectBtn.setAttribute('aria-pressed', String(isSelected));
    selectBtn.setAttribute('aria-label', t(this.lang, 'selectedCount'));
    selectBtn.innerHTML = isSelected
      ? `<span class="cardbox-check-dot is-checked">${getUiIconSvg('checkOk')}</span>`
      : `<span class="cardbox-check-dot"></span>`;
    selectBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      if (this.selectedSavedIds.has(card.id)) {
        this.selectedSavedIds.delete(card.id);
      } else {
        this.selectedSavedIds.add(card.id);
      }
      this.renderModal();
    });
    thumbWrap.append(selectBtn);

    if (card.twoPlayer) {
      const chip = document.createElement('span');
      chip.className = 'cardbox-2p-chip';
      chip.textContent = t(this.lang, 'coop');
      thumbWrap.append(chip);
    }

    // Closed-enum stage title
    const title = document.createElement('div');
    title.className = 'cardbox-item-title';
    title.textContent = t(this.lang, `starter_${card.titleId}` as StringKey);

    // 3-icon primary rule strip
    const rulesRow = this.buildRuleStrip(stage);

    // Bottom action row (>= 44x44px hit targets)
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

    const dupBtn = document.createElement('button');
    dupBtn.type = 'button';
    dupBtn.className = 'toy-btn toy-btn-cream cardbox-act-icon-btn';
    dupBtn.dataset.testid = `card-box-dup-${card.id}`;
    dupBtn.title = t(this.lang, 'duplicate');
    dupBtn.setAttribute('aria-label', t(this.lang, 'duplicate'));
    dupBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('copy')}</span>`;
    dupBtn.addEventListener('click', () => {
      const res = this.store.duplicateCard(card.id);
      if (res.ok) {
        toySynth.play('uiPop');
        this.callbacks.onDeckChanged();
        this.renderModal();
      } else {
        toySynth.play('scanErr');
      }
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'toy-btn toy-btn-cream cardbox-act-icon-btn cardbox-del-btn';
    delBtn.dataset.testid = `card-box-del-${card.id}`;
    delBtn.title = t(this.lang, 'deleteRule');
    delBtn.setAttribute('aria-label', t(this.lang, 'deleteRule'));
    delBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('trash')}</span>`;
    delBtn.addEventListener('click', () => {
      const res = this.store.deleteCard(card.id);
      if (res.ok) {
        toySynth.play('uiPop');
        this.selectedSavedIds.delete(card.id);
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

    actions.append(playBtn, dupBtn, delBtn);
    item.append(thumbWrap, title, rulesRow, actions);
    return item;
  }

  private buildStarterPackItem(index: number, savedCount: number): HTMLDivElement {
    const stage = getStarterPackStage(index);
    const previewSim = createSim(stage);
    const isSelected = this.selectedStarterIds.has(index);
    const isJustSaved = this.savedStarterIdx === index;

    const item = document.createElement('div');
    item.className = `cardbox-item ${isSelected ? 'is-selected' : ''}`;
    item.dataset.testid = `starter-pack-item-${index}`;

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'cardbox-thumb-wrap';

    const canvas = document.createElement('canvas');
    canvas.className = 'cardbox-thumb-canvas';
    this.renderer.renderThumbnailToCanvas(canvas, stage, previewSim, 320, 210);
    thumbWrap.append(canvas);

    const selectBtn = document.createElement('button');
    selectBtn.type = 'button';
    selectBtn.className = `cardbox-select-btn ${isSelected ? 'is-checked' : ''}`;
    selectBtn.dataset.testid = `starter-pack-select-${index}`;
    selectBtn.setAttribute('aria-pressed', String(isSelected));
    selectBtn.setAttribute('aria-label', t(this.lang, 'selectedCount'));
    selectBtn.innerHTML = isSelected
      ? `<span class="cardbox-check-dot is-checked">${getUiIconSvg('checkOk')}</span>`
      : `<span class="cardbox-check-dot"></span>`;
    selectBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      if (this.selectedStarterIds.has(index)) {
        this.selectedStarterIds.delete(index);
      } else {
        this.selectedStarterIds.add(index);
      }
      this.renderModal();
    });
    thumbWrap.append(selectBtn);

    // Top-right badges: #1..#8 gold pill + optional 2P violet chip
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

    // Title row with mini iconId badge + closed-enum title
    const iconBg = CARD_ICON_BG[stage.iconId] ?? CARD_ICON_BG[0];
    const title = document.createElement('div');
    title.className = 'cardbox-item-title cardbox-item-title-with-ic';
    title.innerHTML = `
      <span class="cardbox-title-emblem" style="background:${iconBg}">${getCardIconSvg(stage.iconId)}</span>
      <span class="cardbox-title-text">${t(this.lang, `starter_${stage.titleId}` as StringKey)}</span>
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
      this.callbacks.onLoadStage(stage);
    });

    const printBtn = document.createElement('button');
    printBtn.type = 'button';
    printBtn.className = 'toy-btn toy-btn-cobalt cardbox-act-icon-btn';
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
    saveBtn.disabled = savedCount >= CARD_BOX_LIMITS.MAX_CARDS;
    saveBtn.title = t(this.lang, 'saveToBox');
    saveBtn.setAttribute('aria-label', t(this.lang, 'saveToBox'));
    saveBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg(isJustSaved ? 'checkOk' : 'save')}</span>`;
    saveBtn.addEventListener('click', () => {
      const res = this.store.saveCard(stage, 'created');
      if (res.ok) {
        toySynth.play('scanOk');
        this.savedStarterIdx = index;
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
    if (!this.currentStage) return;
    const res = this.store.saveCard(this.currentStage, 'created');
    if (res.ok) {
      toySynth.play('scanOk');
      this.justSaved = true;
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
    }
  }

  private handleRestoreDeleted(): void {
    if (!this.undoEntry) return;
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
