/**
 * PWA Platform Detection, Safe Fullscreen & Non-Spammy Install Helper Controller.
 *
 * - Pure feature detection (zero external requests, zero PII, safe in headless/Node).
 * - Cleanly hides Fullscreen on iPhone Safari and unsupported browsers.
 * - Captures Chromium `beforeinstallprompt`, detects iOS/iPadOS Safari and in-app
 *   browsers (WhatsApp, Instagram, Reddit, etc.), and auto-hides in standalone mode.
 */

export type InAppBrowserKind = 'whatsapp' | 'instagram' | 'reddit' | 'inapp' | null;

export type InstallHelperKind = 'chromium' | 'ios-safari' | 'in-app' | null;

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: readonly string[];
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

interface DocumentWithWebkitFullscreen {
  fullscreenEnabled?: boolean;
  webkitFullscreenEnabled?: boolean;
  fullscreenElement?: Element | null;
  webkitFullscreenElement?: Element | null;
  exitFullscreen?: () => Promise<void> | void;
  webkitExitFullscreen?: () => Promise<void> | void;
  documentElement?: {
    requestFullscreen?: () => Promise<void> | void;
    webkitRequestFullscreen?: () => Promise<void> | void;
  } | null;
}

interface NavigatorLike {
  userAgent?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
}

interface WindowLike {
  matchMedia?: (query: string) => { matches: boolean };
}

const INSTALL_DISMISSED_KEY = 'paperboing_install_dismissed_v1';

export function isStandaloneMode(
  win: WindowLike | undefined = typeof window !== 'undefined' ? window : undefined,
  nav: NavigatorLike | undefined = typeof navigator !== 'undefined' ? (navigator as NavigatorLike) : undefined,
): boolean {
  if (nav?.standalone === true) {
    return true;
  }
  try {
    if (win?.matchMedia) {
      if (win.matchMedia('(display-mode: standalone)').matches) return true;
      if (win.matchMedia('(display-mode: fullscreen)').matches) return true;
    }
  } catch {
    // Ignore restricted matchMedia implementations
  }
  return false;
}

export function isIphoneDevice(
  userAgent: string = typeof navigator !== 'undefined' ? navigator.userAgent : '',
): boolean {
  return /\b(?:iPhone|iPod)\b/i.test(userAgent);
}

export function detectInAppBrowser(
  userAgent: string = typeof navigator !== 'undefined' ? navigator.userAgent : '',
): InAppBrowserKind {
  if (!userAgent) return null;
  if (/WhatsApp/i.test(userAgent)) return 'whatsapp';
  if (/Instagram/i.test(userAgent)) return 'instagram';
  if (/Reddit/i.test(userAgent)) return 'reddit';
  if (/FBAN|FBAV|FB_IAB|Line\/|Snapchat|TikTok|BytedanceWebview|musical_ly|MicroMessenger|Twitter|LinkedInApp/i.test(userAgent)) {
    return 'inapp';
  }
  return null;
}

export function isIosOrIpadOs(
  userAgent: string = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  maxTouchPoints: number = typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0,
): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    return true;
  }
  // iPadOS 13+ reports Macintosh UA with multi-touch support
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) {
    return true;
  }
  return false;
}

export function isIosSafari(
  userAgent: string = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  maxTouchPoints: number = typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0,
): boolean {
  if (!isIosOrIpadOs(userAgent, maxTouchPoints)) {
    return false;
  }
  if (detectInAppBrowser(userAgent) !== null) {
    return false;
  }
  // Exclude non-Safari iOS browsers (Chrome, Firefox, Edge, Opera, DuckDuckGo)
  if (/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(userAgent)) {
    return false;
  }
  return /Safari/i.test(userAgent) && /AppleWebKit/i.test(userAgent);
}

/**
 * Returns true ONLY when the Fullscreen API is genuinely supported on the root element.
 * Cleanly returns false on iPhone/iPod Safari and browsers where fullscreen is disabled.
 */
export function isFullscreenSupported(
  doc: DocumentWithWebkitFullscreen | undefined = typeof document !== 'undefined'
    ? (document as unknown as DocumentWithWebkitFullscreen)
    : undefined,
  nav: NavigatorLike | undefined = typeof navigator !== 'undefined' ? (navigator as NavigatorLike) : undefined,
): boolean {
  if (!doc || !doc.documentElement) return false;
  const ua = nav?.userAgent ?? '';
  if (isIphoneDevice(ua)) return false;

  const el = doc.documentElement;
  const hasRequest =
    typeof el.requestFullscreen === 'function' ||
    typeof el.webkitRequestFullscreen === 'function';
  if (!hasRequest) return false;

  if (doc.fullscreenEnabled === false && doc.webkitFullscreenEnabled !== true) {
    return false;
  }
  return true;
}

export function isFullscreenActive(
  doc: DocumentWithWebkitFullscreen | undefined = typeof document !== 'undefined'
    ? (document as unknown as DocumentWithWebkitFullscreen)
    : undefined,
): boolean {
  if (!doc) return false;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

export async function toggleFullscreen(
  doc: DocumentWithWebkitFullscreen | undefined = typeof document !== 'undefined'
    ? (document as unknown as DocumentWithWebkitFullscreen)
    : undefined,
  nav: NavigatorLike | undefined = typeof navigator !== 'undefined' ? (navigator as NavigatorLike) : undefined,
): Promise<boolean> {
  if (!doc || !isFullscreenSupported(doc, nav)) {
    return false;
  }
  try {
    if (isFullscreenActive(doc)) {
      if (typeof doc.exitFullscreen === 'function') {
        await doc.exitFullscreen();
      } else if (typeof doc.webkitExitFullscreen === 'function') {
        await doc.webkitExitFullscreen();
      }
      return false;
    }
    const el = doc.documentElement;
    if (el && typeof el.requestFullscreen === 'function') {
      await el.requestFullscreen();
      return true;
    }
    if (el && typeof el.webkitRequestFullscreen === 'function') {
      await el.webkitRequestFullscreen();
      return true;
    }
  } catch {
    // Ignore permission or gesture errors calmly
  }
  return isFullscreenActive(doc);
}

function loadInstallDismissed(): boolean {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(INSTALL_DISMISSED_KEY) === '1';
    }
  } catch {
    // Private mode / blocked storage
  }
  return false;
}

function saveInstallDismissed(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(INSTALL_DISMISSED_KEY, '1');
    }
  } catch {
    // Private mode / blocked storage
  }
}

export interface InstallPromptState {
  standalone: boolean;
  dismissed: boolean;
  inAppBrowser: InAppBrowserKind;
  iosSafari: boolean;
  canPromptChromium: boolean;
  /** Active unobtrusive helper kind for the studio corner pill (respects standalone + dismissed). */
  bannerKind: InstallHelperKind;
  /** Available helper kind for the About / Parents modal (ignores dismissal, respects standalone). */
  modalKind: InstallHelperKind;
}

export class InstallPromptController {
  private deferredPrompt: BeforeInstallPromptEvent | null = null;
  private dismissed = false;
  private installed = false;
  private readonly listeners = new Set<() => void>();
  private initialized = false;

  private readonly onBeforeInstallBound: (e: Event) => void;
  private readonly onAppInstalledBound: () => void;

  constructor() {
    this.onBeforeInstallBound = (e: Event) => {
      e.preventDefault();
      this.deferredPrompt = e as BeforeInstallPromptEvent;
      this.emit();
    };
    this.onAppInstalledBound = () => {
      this.deferredPrompt = null;
      this.installed = true;
      this.emit();
    };
  }

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.dismissed = loadInstallDismissed();
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeinstallprompt', this.onBeforeInstallBound);
      window.addEventListener('appinstalled', this.onAppInstalledBound);
    }
  }

  public destroy(): void {
    if (!this.initialized) return;
    this.initialized = false;
    if (typeof window !== 'undefined') {
      window.removeEventListener('beforeinstallprompt', this.onBeforeInstallBound);
      window.removeEventListener('appinstalled', this.onAppInstalledBound);
    }
    this.listeners.clear();
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public dismiss(): void {
    if (this.dismissed) return;
    this.dismissed = true;
    saveInstallDismissed();
    this.emit();
  }

  public getState(): InstallPromptState {
    const standalone = this.installed || isStandaloneMode();
    const inAppBrowser = detectInAppBrowser();
    const iosSafari = isIosSafari();
    const canPromptChromium = this.deferredPrompt !== null;

    let modalKind: InstallHelperKind = null;
    if (!standalone) {
      if (inAppBrowser !== null) {
        modalKind = 'in-app';
      } else if (canPromptChromium) {
        modalKind = 'chromium';
      } else if (iosSafari) {
        modalKind = 'ios-safari';
      }
    }

    const bannerKind: InstallHelperKind = this.dismissed ? null : modalKind;

    return {
      standalone,
      dismissed: this.dismissed,
      inAppBrowser,
      iosSafari,
      canPromptChromium,
      bannerKind,
      modalKind,
    };
  }

  public async triggerChromiumInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
    const prompt = this.deferredPrompt;
    if (!prompt) return 'unavailable';
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      this.deferredPrompt = null;
      if (choice?.outcome === 'accepted') {
        this.installed = true;
      }
      this.emit();
      return choice?.outcome === 'accepted' ? 'accepted' : 'dismissed';
    } catch {
      this.deferredPrompt = null;
      this.emit();
      return 'unavailable';
    }
  }

  private emit(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // Isolate subscriber errors
      }
    }
  }
}

export const installPromptController = new InstallPromptController();
