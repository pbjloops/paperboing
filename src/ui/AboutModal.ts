/**
 * Unobtrusive Kid-Safe "About / Parents" Modal for PaperBoing.
 *
 * - EN/DE language switcher synced live with the Studio shell.
 * - Live Offline-Ready indicator (Service Worker cache / offline-first status).
 * - Platform-aware PWA Install Helper (auto-hidden in standalone mode).
 * - 1-click Export / Import Backup (.json) for locally saved cards & packs.
 * - Links to PBJLoops Studio, Impressum, Privacy, GitHub source, and MIT license
 *   (strictly user-clicked external anchor links; ZERO automatic runtime requests).
 */

import type { Lang } from '../core/types';
import { toySynth } from '../audio/synth';
import { t } from '../i18n/strings';
import type { CardBoxStore } from '../storage/cardBox';
import type { CollectionStore } from '../storage/collections';
import { getUiIconSvg } from './pictograms';
import { installPromptController } from './pwa';

export interface AboutModalCallbacks {
  onToggleLang: () => void;
  onDeckChanged: () => void;
  onClose: () => void;
}

const STUDIO_LINKS = [
  {
    testId: 'about-link-studio',
    labelKey: 'aboutStudioLink',
    href: 'https://pbjloops.org',
    sub: 'pbjloops.org',
  },
  {
    testId: 'about-link-impressum',
    labelKey: 'aboutImpressum',
    href: 'https://pbjloops.org/impressum',
    sub: 'pbjloops.org/impressum',
  },
  {
    testId: 'about-link-privacy',
    labelKey: 'aboutPrivacy',
    href: 'https://pbjloops.org/privacy',
    sub: 'pbjloops.org/privacy',
  },
  {
    testId: 'about-link-github',
    labelKey: 'aboutGithub',
    href: 'https://github.com/pbjloops/paperboing',
    sub: 'github.com/pbjloops/paperboing',
  },
] as const;

export class AboutModal {
  private readonly store: CardBoxStore;
  private readonly collections: CollectionStore;
  private readonly callbacks: AboutModalCallbacks;

  private backdropEl: HTMLDivElement | null = null;
  private lang: Lang = 'en';
  private locked = false;
  private swCached = false;
  private backupStatus: { kind: 'ok' | 'error'; text: string } | null = null;
  private statusTimer: number | null = null;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onOnlineChangeBound: () => void;

  constructor(
    store: CardBoxStore,
    collections: CollectionStore,
    callbacks: AboutModalCallbacks,
  ) {
    this.store = store;
    this.collections = collections;
    this.callbacks = callbacks;

    this.onKeyDownBound = (e) => {
      if (e.key === 'Escape' && this.isOpen()) {
        this.close();
      }
    };
    this.onOnlineChangeBound = () => {
      if (this.isOpen()) {
        this.renderModal();
      }
    };
    document.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('online', this.onOnlineChangeBound);
    window.addEventListener('offline', this.onOnlineChangeBound);
  }

  public isOpen(): boolean {
    return this.backdropEl !== null;
  }

  public setSwCached(ready: boolean): void {
    this.swCached = ready;
    if (this.isOpen()) {
      this.renderModal();
    }
  }

  public setLang(lang: Lang): void {
    this.lang = lang;
    if (this.isOpen()) {
      this.renderModal();
    }
  }

  public setLocked(locked: boolean): void {
    this.locked = Boolean(locked);
    if (this.isOpen()) {
      this.renderModal();
    }
  }

  public open(lang: Lang, locked: boolean, swCached: boolean): void {
    this.lang = lang;
    this.locked = locked;
    this.swCached = swCached || this.detectSwReadySync();
    this.backupStatus = null;
    this.clearStatusTimer();
    this.renderModal();
  }

  public close(): void {
    this.clearStatusTimer();
    this.backupStatus = null;
    if (this.backdropEl) {
      this.backdropEl.remove();
      this.backdropEl = null;
      this.callbacks.onClose();
    }
  }

  public destroy(): void {
    this.close();
    document.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('online', this.onOnlineChangeBound);
    window.removeEventListener('offline', this.onOnlineChangeBound);
  }

  private detectSwReadySync(): boolean {
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        return Boolean(navigator.serviceWorker.controller);
      }
    } catch {
      // Ignore restricted environments
    }
    return false;
  }

  private clearStatusTimer(): void {
    if (this.statusTimer !== null) {
      window.clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
  }

  private showBackupStatus(kind: 'ok' | 'error', text: string): void {
    this.clearStatusTimer();
    this.backupStatus = { kind, text };
    this.statusTimer = window.setTimeout(() => {
      this.statusTimer = null;
      this.backupStatus = null;
      if (this.isOpen()) this.renderModal();
    }, 4000);
    if (this.isOpen()) this.renderModal();
  }

  private handleExportBackup(): void {
    try {
      const json = this.store.exportDeckJson(this.collections.exportCollections());
      const filename = 'paperboing-backup.json';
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
      this.showBackupStatus('ok', t(this.lang, 'savedOk'));
    } catch {
      toySynth.play('scanErr');
    }
  }

  private async handleImportBackupFile(file: File): Promise<void> {
    if (this.locked) return;
    if (file.size > 256 * 1024) {
      toySynth.play('scanErr');
      this.showBackupStatus('error', t(this.lang, 'deckImportErr'));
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
      this.showBackupStatus('error', t(this.lang, 'deckImportErr'));
      return;
    }

    const res = this.store.importDeckJson(rawText);
    if (!res.ok) {
      toySynth.play('scanErr');
      this.showBackupStatus('error', t(this.lang, 'deckImportErr'));
      return;
    }

    const { added, skippedInvalid, skippedDuplicate, skippedFull, importedPacks } = res.value;
    let packsAdded = 0;
    if (importedPacks && importedPacks.length > 0 && !this.locked) {
      const packImportRes = this.collections.importCollections(importedPacks);
      packsAdded = packImportRes.added;
    }
    const totalAdded = added + packsAdded;

    if (totalAdded > 0) {
      toySynth.play('scanOk');
      this.callbacks.onDeckChanged();
      this.showBackupStatus('ok', `${t(this.lang, 'deckImported')} (+${totalAdded})`);
    } else if (skippedFull > 0) {
      toySynth.play('scanErr');
      this.showBackupStatus('error', t(this.lang, 'deckFullWarn'));
    } else if (skippedInvalid > 0 && skippedDuplicate === 0) {
      toySynth.play('scanErr');
      this.showBackupStatus('error', t(this.lang, 'deckImportErr'));
    } else {
      toySynth.play('uiPop');
      this.showBackupStatus('ok', t(this.lang, 'deckImported'));
    }
  }

  private renderModal(): void {
    if (!this.backdropEl) {
      const backdrop = document.createElement('div');
      backdrop.className = 'about-modal-backdrop';
      backdrop.dataset.testid = 'about-modal-backdrop';
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          this.close();
        }
      });
      document.body.append(backdrop);
      this.backdropEl = backdrop;
    }

    this.backdropEl.innerHTML = '';

    const modal = document.createElement('div');
    modal.className = 'about-modal';
    modal.dataset.testid = 'about-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', t(this.lang, 'aboutParents'));

    // Header: Brand + Title + EN/DE Switcher + Close
    const header = document.createElement('div');
    header.className = 'about-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'about-title-wrap';
    titleWrap.innerHTML =
      `<span class="about-brand-badge">${getUiIconSvg('frogBadge')}</span>` +
      `<div class="about-title-stack">` +
      `<div class="about-title-row"><span class="about-title">${t(this.lang, 'appName')}</span><span class="about-version-pill">v3.0</span></div>` +
      `<span class="about-subtitle">${t(this.lang, 'aboutParents')}</span>` +
      `</div>`;

    const headerActions = document.createElement('div');
    headerActions.className = 'about-header-actions';

    const langBtn = document.createElement('button');
    langBtn.type = 'button';
    langBtn.className = 'toy-btn toy-btn-cream about-lang-btn';
    langBtn.dataset.testid = 'about-lang-btn';
    langBtn.setAttribute('aria-label', this.lang === 'en' ? 'Deutsch' : 'English');
    langBtn.textContent = this.lang === 'en' ? 'EN / DE' : 'DE / EN';
    langBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.callbacks.onToggleLang();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toy-btn toy-btn-cream icon-toy-btn';
    closeBtn.dataset.testid = 'about-close-btn';
    closeBtn.title = t(this.lang, 'close');
    closeBtn.setAttribute('aria-label', t(this.lang, 'close'));
    closeBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('close')}</span>`;
    closeBtn.addEventListener('click', () => {
      toySynth.play('uiPop');
      this.close();
    });

    headerActions.append(langBtn, closeBtn);
    header.append(titleWrap, headerActions);

    // Status Badges Row: Offline-Ready Indicator + School/Kid Privacy Promise
    const statusRow = document.createElement('div');
    statusRow.className = 'about-status-row';

    const offlineReady = this.swCached || this.detectSwReadySync();
    const offlinePill = document.createElement('div');
    offlinePill.className = `about-status-pill ${offlineReady ? 'is-cached' : ''}`;
    offlinePill.dataset.testid = 'about-offline-status';
    offlinePill.dataset.offlineCached = String(offlineReady);
    offlinePill.innerHTML =
      `<span class="about-status-dot" aria-hidden="true"></span>` +
      `<span class="about-status-ic">${getUiIconSvg('airplane')}</span>` +
      `<span>${t(this.lang, offlineReady ? 'aboutOfflineActive' : 'aboutOfflineFirst')}</span>`;

    const privacyPill = document.createElement('div');
    privacyPill.className = 'about-status-pill about-privacy-pill';
    privacyPill.innerHTML =
      `<span class="about-status-ic">${getUiIconSvg('verified')}</span>` +
      `<span>${t(this.lang, 'aboutPrivacyBadge')}</span>`;

    statusRow.append(offlinePill, privacyPill);

    // Body container
    const body = document.createElement('div');
    body.className = 'about-body';
    body.append(statusRow);

    // Optional Platform-Aware Install Helper section (hidden in standalone mode)
    const installState = installPromptController.getState();
    if (!installState.standalone && installState.modalKind !== null) {
      const installCard = document.createElement('div');
      installCard.className = 'about-section';
      installCard.dataset.testid = 'about-install-section';

      const secTitle = document.createElement('div');
      secTitle.className = 'about-section-title';
      secTitle.textContent = t(this.lang, 'installApp');
      installCard.append(secTitle);

      if (installState.modalKind === 'chromium') {
        const instBtn = document.createElement('button');
        instBtn.type = 'button';
        instBtn.className = 'toy-btn toy-btn-emerald about-install-btn';
        instBtn.dataset.testid = 'about-install-btn';
        instBtn.innerHTML =
          `<span class="btn-icon">${getUiIconSvg('install')}</span>` +
          `<span class="btn-label">${t(this.lang, 'installApp')}</span>`;
        instBtn.addEventListener('click', () => {
          toySynth.play('uiPop');
          void installPromptController.triggerChromiumInstall().then(() => {
            if (this.isOpen()) this.renderModal();
          });
        });
        installCard.append(instBtn);
      } else if (installState.modalKind === 'ios-safari') {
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
        installCard.append(steps);
      } else {
        const note = document.createElement('div');
        note.className = 'install-inapp-note';
        note.innerHTML =
          `<span class="install-step-ic">${getUiIconSvg('externalLink')}</span>` +
          `<span class="install-step-txt">${t(this.lang, 'installInAppHint')}</span>`;
        installCard.append(note);
      }

      body.append(installCard);
    }

    // Local Backup (.json) Section
    const backupSection = document.createElement('div');
    backupSection.className = 'about-section';

    const backupHead = document.createElement('div');
    backupHead.className = 'about-backup-head';

    const backupTitle = document.createElement('span');
    backupTitle.className = 'about-section-title';
    backupTitle.textContent = t(this.lang, 'aboutBackupTitle');

    const backupCount = document.createElement('span');
    backupCount.className = 'about-backup-count';
    backupCount.textContent = `${this.store.count()} · ${this.collections.count()} ${t(this.lang, 'stacksTab')}`;

    backupHead.append(backupTitle, backupCount);

    const backupActions = document.createElement('div');
    backupActions.className = 'about-backup-actions';

    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'toy-btn toy-btn-cream about-backup-btn';
    exportBtn.dataset.testid = 'about-export-btn';
    exportBtn.innerHTML =
      `<span class="btn-icon">${getUiIconSvg('download')}</span>` +
      `<span class="btn-label">${t(this.lang, 'exportDeck')}</span>`;
    exportBtn.addEventListener('click', () => this.handleExportBackup());

    const importLabel = document.createElement('label');
    importLabel.className = `toy-btn toy-btn-cream about-backup-btn cardbox-import-label ${this.locked ? 'is-disabled' : ''}`;
    importLabel.dataset.testid = 'about-import-btn';
    importLabel.hidden = this.locked;

    const importInput = document.createElement('input');
    importInput.type = 'file';
    importInput.accept = '.paperboing,.json,application/json';
    importInput.className = 'qr-file-input';
    importInput.dataset.testid = 'about-import-input';
    importInput.disabled = this.locked;
    importInput.addEventListener('change', () => {
      const file = importInput.files?.[0];
      importInput.value = '';
      if (!file || this.locked) return;
      void this.handleImportBackupFile(file);
    });

    importLabel.innerHTML =
      `<span class="btn-icon">${getUiIconSvg('upload')}</span>` +
      `<span class="btn-label">${t(this.lang, 'importDeck')}</span>`;
    importLabel.append(importInput);

    backupActions.append(exportBtn, importLabel);
    backupSection.append(backupHead, backupActions);

    if (this.backupStatus) {
      const toast = document.createElement('div');
      toast.className = `about-backup-status is-${this.backupStatus.kind}`;
      toast.dataset.testid = 'about-backup-status';
      toast.setAttribute('role', 'status');
      toast.textContent = this.backupStatus.text;
      backupSection.append(toast);
    }

    body.append(backupSection);

    // PBJLoops Studio, Legal, GitHub & License Links
    const linksSection = document.createElement('div');
    linksSection.className = 'about-section';

    const linksHead = document.createElement('div');
    linksHead.className = 'about-backup-head';

    const linksTitle = document.createElement('span');
    linksTitle.className = 'about-section-title';
    linksTitle.textContent = t(this.lang, 'aboutLinksTitle');

    const licensePill = document.createElement('span');
    licensePill.className = 'about-license-pill';
    licensePill.dataset.testid = 'about-license-badge';
    licensePill.textContent = t(this.lang, 'aboutLicense');

    linksHead.append(linksTitle, licensePill);

    const linksGrid = document.createElement('div');
    linksGrid.className = 'about-links-grid';

    for (const item of STUDIO_LINKS) {
      const a = document.createElement('a');
      a.className = 'about-link-card';
      a.dataset.testid = item.testId;
      a.href = item.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.innerHTML =
        `<span class="about-link-text">` +
        `<span class="about-link-label">${t(this.lang, item.labelKey)}</span>` +
        `<span class="about-link-url">${item.sub}</span>` +
        `</span>` +
        `<span class="about-link-ic">${getUiIconSvg('externalLink')}</span>`;
      linksGrid.append(a);
    }

    linksSection.append(linksHead, linksGrid);
    body.append(linksSection);

    modal.append(header, body);
    this.backdropEl.append(modal);
  }
}
