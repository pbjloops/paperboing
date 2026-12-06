/**
 * QR Trading Card Print & Scan Modal + Exact 55mm x 85mm Print Sheet Generator.
 *
 * Print Tab:
 * - Two-sided live preview matching docs/concept/north_star_mockup.png:
 *   - Front: warm cream cardstock, crisp live stage canvas thumbnail, 3-icon rule strip.
 *   - Back: mint frog pill badge, pure #000 on #FFF crisp vector QR (>=4 quiet zone),
 *     card-scan + offline airplane mini icons.
 * - Live byte/char gauge (<=160 green, <=205 amber, >205 red) & 1-tap Print button.
 *
 * Scan Tab:
 * - Camera Scan (live viewfinder, stops all tracks on close/tab/success/hidden).
 * - Upload Photo (EXIF-safe offline jsqr decode).
 * - Calm icon feedback on bad/corrupt QR without touching active stage.
 */

import { encodeStage } from '../core/codec';
import { encodeQrMatrix } from '../core/qr';
import {
  LIMITS,
  type Lang,
  type ScanErrorCode,
  type ScanResult,
  type SimState,
  type StageData,
} from '../core/types';
import { toySynth } from '../audio/synth';
import { t, type StringKey } from '../i18n/strings';
import { renderQrSvg } from '../qr/cardSvg';
import { decodeQrFromFile, startCameraScan, type CameraScanHandle } from '../qr/scanner';
import {
  getActionSvg,
  getSubjectSvg,
  getTriggerSvg,
  getUiIconSvg,
} from './pictograms';
import type { StageRenderer } from './renderer';

export type QrTab = 'print' | 'scan';

export interface QrModalCallbacks {
  onImportStage: (stage: StageData) => void;
  onClose: () => void;
}

export class QrModal {
  private readonly callbacks: QrModalCallbacks;
  private readonly renderer: StageRenderer;
  private backdropEl: HTMLDivElement | null = null;
  private printSheetEl: HTMLDivElement;
  private activeTab: QrTab = 'print';
  private lang: Lang = 'en';
  private stage: StageData | null = null;
  private sim: SimState | null = null;

  private cameraHandle: CameraScanHandle | null = null;
  private cameraActive = false;
  private scanStatusEl: HTMLDivElement | null = null;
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
    this.printSheetEl.remove();
    document.removeEventListener('keydown', this.onKeyDownBound);
    document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);
  }

  public open(stage: StageData, sim: SimState, lang: Lang, tab: QrTab = 'print'): void {
    this.stage = stage;
    this.sim = sim;
    this.lang = lang;
    this.activeTab = tab;
    this.clearAutoClose();
    this.stopCamera();
    this.renderModal();
    this.syncPrintSheet();
  }

  public setLang(lang: Lang): void {
    this.lang = lang;
    if (this.isOpen()) {
      this.stopCamera();
      this.renderModal();
      this.syncPrintSheet();
    }
  }

  public close(): void {
    this.clearAutoClose();
    this.stopCamera();
    if (this.backdropEl) {
      this.backdropEl.remove();
      this.backdropEl = null;
      this.scanStatusEl = null;
      this.cameraBtnEl = null;
      this.viewfinderEl = null;
      this.videoEl = null;
      this.callbacks.onClose();
    }
  }

  private clearAutoClose(): void {
    if (this.autoCloseTimer !== null) {
      window.clearTimeout(this.autoCloseTimer);
      this.autoCloseTimer = null;
    }
  }

  private stopCamera(): void {
    if (this.cameraHandle) {
      try {
        this.cameraHandle.stop();
      } catch {
        // Ignore cleanup errors
      }
      this.cameraHandle = null;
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
    const stage = this.stage;
    const sim = this.sim;
    if (!stage || !sim) return;

    const encoded = encodeStage(stage);
    const previewRow = document.createElement('div');
    previewRow.className = 'qr-card-pair';

    // --- CARD FRONT ---
    const frontCard = document.createElement('div');
    frontCard.className = 'trading-card trading-card-front';

    const frontStageBox = document.createElement('div');
    frontStageBox.className = 'card-stage-thumb-wrap';
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.className = 'card-stage-thumb';
    // Match 186x196 portrait card window cleanly (2x HiDPI) so all 16 columns fit edge-to-edge
    this.renderer.renderThumbnailToCanvas(thumbCanvas, stage, sim, 372, 392);
    frontStageBox.append(thumbCanvas);

    const frontTitle = document.createElement('div');
    frontTitle.className = 'card-front-title';
    frontTitle.textContent = t(this.lang, `starter_${stage.titleId}` as StringKey);

    const ruleStrip = document.createElement('div');
    ruleStrip.className = 'card-rule-preview';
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
    backCard.className = 'trading-card trading-card-back';

    const backBadge = document.createElement('div');
    backBadge.className = 'card-frog-pill';
    backBadge.innerHTML = getUiIconSvg('frogBadge');

    const qrPlate = document.createElement('div');
    qrPlate.className = 'card-qr-plate';
    qrPlate.dataset.testid = 'qr-svg-container';

    let qrVersionText = '';
    if (encoded.ok) {
      const matrix = encodeQrMatrix(encoded.qrText);
      qrVersionText = `V${matrix.version}`;
      qrPlate.innerHTML = renderQrSvg(matrix, { quietZone: 4, sizePx: 176 });
    } else {
      qrPlate.innerHTML = `<div class="qr-overflow-icon">${getUiIconSvg('frogCurious')}</div>`;
    }

    const backFoot = document.createElement('div');
    backFoot.className = 'card-back-icons';
    backFoot.innerHTML = `
      <span class="card-foot-ic">${getUiIconSvg('cardScan')}</span>
      <span class="card-mini-dot">•</span>
      <span class="card-foot-ic">${getUiIconSvg('airplane')}</span>
    `;

    backCard.append(backBadge, qrPlate, backFoot);
    previewRow.append(frontCard, backCard);

    // --- FOOTER: Byte Gauge + Print Action ---
    const footer = document.createElement('div');
    footer.className = 'qr-print-footer';

    const gauge = document.createElement('div');
    gauge.className = 'qr-byte-gauge';
    gauge.dataset.testid = 'qr-byte-gauge';

    if (encoded.ok) {
      const chars = encoded.qrChars;
      const tier =
        chars <= LIMITS.STARTER_TARGET_CHARS
          ? 'gauge-green'
          : chars <= 205
            ? 'gauge-amber'
            : 'gauge-red';
      gauge.classList.add(tier);
      gauge.innerHTML = `<span class="gauge-dot"></span><span>${chars} / ${LIMITS.MAX_QR_CHARS} B</span><span class="gauge-ver">${qrVersionText}</span>`;
    } else {
      gauge.classList.add('gauge-red');
      gauge.innerHTML = `<span class="gauge-dot"></span><span>&gt; ${LIMITS.MAX_QR_CHARS} B</span>`;
    }

    const offlineBadge = document.createElement('div');
    offlineBadge.className = 'qr-offline-pill';
    offlineBadge.innerHTML = `<span class="offline-ic">${getUiIconSvg('airplane')}</span><span>${t(this.lang, 'offlineReady')}</span>`;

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

    footer.append(gauge, offlineBadge, printBtn);
    container.append(previewRow, footer);
  }

  private buildScanTab(container: HTMLElement): void {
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
    statusBox.innerHTML = `<span class="scan-status-icon">${getUiIconSvg('cardScan')}</span><span class="scan-status-text">${t(this.lang, 'offlineReady')}</span>`;
    this.scanStatusEl = statusBox;

    container.append(actionsRow, viewfinder, statusBox);
  }

  private async beginCameraScan(): Promise<void> {
    if (!this.videoEl || !this.viewfinderEl || !this.cameraBtnEl) return;
    this.stopCamera();
    this.cameraActive = true;
    this.viewfinderEl.classList.add('is-live');
    this.cameraBtnEl.classList.add('is-active');
    this.cameraBtnEl.innerHTML = `<span class="btn-icon">${getUiIconSvg('stop')}</span><span class="btn-label">${t(this.lang, 'stopCamera')}</span>`;

    try {
      const handle = await startCameraScan(
        this.videoEl,
        (res) => this.handleScanResult(res),
        (code) => this.showScanError(code),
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
      const res = await decodeQrFromFile(file);
      this.handleScanResult(res);
    } catch {
      this.showScanError('IMAGE_LOAD_FAILED');
    }
  }

  private handleScanResult(res: ScanResult): void {
    if (res.ok) {
      this.stopCamera();
      toySynth.play('scanOk');
      if (this.scanStatusEl) {
        this.scanStatusEl.dataset.status = 'ok';
        this.scanStatusEl.classList.remove('is-error');
        this.scanStatusEl.classList.add('is-ok');
        this.scanStatusEl.innerHTML = `<span class="scan-status-icon">${getUiIconSvg('checkOk')}</span><span class="scan-status-text">${t(this.lang, 'scanSuccess')}</span>`;
      }
      // Load immediately into Play mode so there is never a timing race
      this.callbacks.onImportStage(res.stage);
      this.clearAutoClose();
      this.autoCloseTimer = window.setTimeout(() => {
        this.autoCloseTimer = null;
        this.close();
      }, 320);
    } else {
      this.showScanError(res.code);
    }
  }

  private showScanError(code: ScanErrorCode): void {
    toySynth.play('scanErr');
    if (code === 'CAMERA_DENIED' || code === 'CAMERA_UNAVAILABLE') {
      this.stopCamera();
    }
    if (!this.scanStatusEl) return;
    const msgKey: StringKey =
      code === 'CAMERA_DENIED' || code === 'CAMERA_UNAVAILABLE'
        ? 'scanCameraErr'
        : 'scanRetry';
    this.scanStatusEl.dataset.status = 'error';
    this.scanStatusEl.dataset.errorCode = code;
    this.scanStatusEl.classList.remove('is-ok');
    this.scanStatusEl.classList.add('is-error');
    this.scanStatusEl.innerHTML = `<span class="scan-status-icon">${getUiIconSvg('frogCurious')}</span><span class="scan-status-text">${t(this.lang, msgKey)}</span>`;
  }

  /**
   * Populates the hidden @media print sheet with exact 55mm x 85mm Front + Back
   * trading cards (high-DPI front snapshot + crisp #000/#FFF vector QR SVG).
   */
  public syncPrintSheet(): void {
    const stage = this.stage;
    const sim = this.sim;
    if (!stage || !sim) return;

    const encoded = encodeStage(stage);
    this.printSheetEl.innerHTML = '';
    if (!encoded.ok) return;

    const matrix = encodeQrMatrix(encoded.qrText);
    const qrSvg = renderQrSvg(matrix, { quietZone: 4, sizePx: 260 });

    // Front 55mm x 85mm Card
    const front = document.createElement('div');
    front.className = 'print-card print-card-front';

    const frontCanvas = document.createElement('canvas');
    frontCanvas.className = 'print-stage-img';
    // Match 48mm x 52mm portrait print frame so full 16-column stage renders uncropped
    this.renderer.renderThumbnailToCanvas(frontCanvas, stage, sim, 480, 520);
    const frontImg = document.createElement('img');
    frontImg.className = 'print-stage-img';
    frontImg.src = frontCanvas.toDataURL('image/png');
    frontImg.alt = t(this.lang, `starter_${stage.titleId}` as StringKey);

    const frontTitle = document.createElement('div');
    frontTitle.className = 'print-card-title';
    frontTitle.textContent = t(this.lang, `starter_${stage.titleId}` as StringKey);

    const frontRules = document.createElement('div');
    frontRules.className = 'print-card-rules';
    const r0 = stage.rules[0];
    if (r0) {
      frontRules.innerHTML = `
        <span class="print-mini-ic">${getSubjectSvg(r0.subject)}</span>
        <span class="print-dot">•</span>
        <span class="print-mini-ic">${getTriggerSvg(r0.trigger)}</span>
        <span class="print-dot">•</span>
        <span class="print-mini-ic">${getActionSvg(r0.action)}</span>
      `;
    }
    front.append(frontImg, frontTitle, frontRules);

    // Back 55mm x 85mm Card
    const back = document.createElement('div');
    back.className = 'print-card print-card-back';
    back.innerHTML = `
      <div class="print-frog-pill">${getUiIconSvg('frogBadge')}</div>
      <div class="print-qr-plate">${qrSvg}</div>
      <div class="print-card-foot">
        <span class="print-foot-ic">${getUiIconSvg('cardScan')}</span>
        <span class="print-dot">•</span>
        <span class="print-foot-ic">${getUiIconSvg('airplane')}</span>
      </div>
    `;

    this.printSheetEl.append(front, back);
  }
}
