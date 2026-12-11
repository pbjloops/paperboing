import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  InstallPromptController,
  detectInAppBrowser,
  isFullscreenActive,
  isFullscreenSupported,
  isIosSafari,
  isIphoneDevice,
  isStandaloneMode,
  toggleFullscreen,
} from '../src/ui/pwa';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PWA Platform Detection & Safe Fullscreen (src/ui/pwa.ts)', () => {
  it('detects standalone display mode via matchMedia or navigator.standalone', () => {
    expect(
      isStandaloneMode(
        { matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' }) },
        {},
      ),
    ).toBe(true);
    expect(isStandaloneMode({ matchMedia: () => ({ matches: false }) }, { standalone: true })).toBe(
      true,
    );
    expect(isStandaloneMode({ matchMedia: () => ({ matches: false }) }, { standalone: false })).toBe(
      false,
    );
  });

  it('detects WhatsApp, Instagram, Reddit, and other in-app browsers accurately', () => {
    expect(detectInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) WhatsApp/2.24.1')).toBe(
      'whatsapp',
    );
    expect(
      detectInAppBrowser('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Instagram 320.0.0'),
    ).toBe('instagram');
    expect(detectInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Reddit/Version 2024')).toBe(
      'reddit',
    );
    expect(detectInAppBrowser('Mozilla/5.0 (iPhone) FBAN/FBIOS FBAV/450.0')).toBe('inapp');
    expect(
      detectInAppBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
      ),
    ).toBeNull();
    expect(
      detectInAppBrowser(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36',
      ),
    ).toBeNull();
  });

  it('detects iOS & iPadOS Safari while excluding Chrome/Firefox on iOS and in-app browsers', () => {
    const iphoneSafari =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
    const ipadDesktopUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
    const iphoneChrome =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.0.0 Mobile/15E148 Safari/604.1';
    const iphoneWhatsapp = `${iphoneSafari} WhatsApp/2.24`;

    expect(isIphoneDevice(iphoneSafari)).toBe(true);
    expect(isIphoneDevice(ipadDesktopUa)).toBe(false);

    expect(isIosSafari(iphoneSafari, 5)).toBe(true);
    expect(isIosSafari(ipadDesktopUa, 5)).toBe(true);
    expect(isIosSafari(ipadDesktopUa, 0)).toBe(false); // Real macOS desktop Safari
    expect(isIosSafari(iphoneChrome, 5)).toBe(false);
    expect(isIosSafari(iphoneWhatsapp, 5)).toBe(false);
  });

  it('enables Fullscreen only where supported and cleanly hides it on iPhone Safari', async () => {
    const requestFullscreen = vi.fn(async () => {});
    const exitFullscreen = vi.fn(async () => {});

    const desktopDoc = {
      fullscreenEnabled: true,
      fullscreenElement: null as Element | null,
      exitFullscreen,
      documentElement: { requestFullscreen },
    };

    const desktopNav = {
      userAgent:
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
    };
    const iphoneNav = {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1',
    };

    expect(isFullscreenSupported(desktopDoc, desktopNav)).toBe(true);
    expect(isFullscreenSupported(desktopDoc, iphoneNav)).toBe(false);
    expect(
      isFullscreenSupported({ ...desktopDoc, fullscreenEnabled: false }, desktopNav),
    ).toBe(false);

    expect(isFullscreenActive(desktopDoc)).toBe(false);
    await toggleFullscreen(desktopDoc, desktopNav);
    expect(requestFullscreen).toHaveBeenCalledTimes(1);

    desktopDoc.fullscreenElement = {} as Element;
    expect(isFullscreenActive(desktopDoc)).toBe(true);
    await toggleFullscreen(desktopDoc, desktopNav);
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('captures beforeinstallprompt, auto-hides in standalone mode, and persists dismissal cleanly', async () => {
    const listeners = new Map<string, Set<(e: Event) => void>>();
    const storage = new Map<string, string>();

    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storage.set(k, v);
      },
      removeItem: (k: string) => {
        storage.delete(k);
      },
    });
    vi.stubGlobal('navigator', {
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36',
      maxTouchPoints: 5,
    });
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
      addEventListener: (type: string, fn: (e: Event) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (e: Event) => void) => {
        listeners.get(type)?.delete(fn);
      },
    });

    const controller = new InstallPromptController();
    const changes = vi.fn();
    controller.subscribe(changes);
    controller.init();

    // Initially no beforeinstallprompt yet -> bannerKind is null on Android Chrome
    expect(controller.getState().bannerKind).toBeNull();

    // Simulate Chromium beforeinstallprompt event
    const promptSpy = vi.fn(async () => {});
    const preventDefault = vi.fn();
    const fakeEvent = {
      preventDefault,
      prompt: promptSpy,
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    } as unknown as Event;

    for (const fn of listeners.get('beforeinstallprompt') ?? []) {
      fn(fakeEvent);
    }

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(controller.getState().bannerKind).toBe('chromium');
    expect(controller.getState().canPromptChromium).toBe(true);

    // Trigger 1-tap Chromium install
    const result = await controller.triggerChromiumInstall();
    expect(result).toBe('accepted');
    expect(promptSpy).toHaveBeenCalledTimes(1);
    expect(controller.getState().standalone).toBe(true);
    expect(controller.getState().bannerKind).toBeNull();
    expect(controller.getState().modalKind).toBeNull();

    controller.destroy();

    // Verify dismissal hides corner banner while keeping modalKind available on iOS Safari
    vi.stubGlobal('navigator', {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1',
      maxTouchPoints: 5,
    });
    const iosController = new InstallPromptController();
    iosController.init();
    expect(iosController.getState().bannerKind).toBe('ios-safari');
    iosController.dismiss();
    expect(iosController.getState().bannerKind).toBeNull();
    expect(iosController.getState().modalKind).toBe('ios-safari');
    iosController.destroy();
  });
});
