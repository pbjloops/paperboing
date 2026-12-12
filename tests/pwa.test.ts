import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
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

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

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

interface MockSwEnvOptions {
  activeRegistration?: boolean;
  windowClientCount?: number;
  initialCaches?: Record<string, Map<string, Response>>;
  fetchImpl: (input: RequestInfo | URL) => Promise<Response>;
}

function makeRedirectedResponse(body: string, status = 200): Response {
  const res = new Response(body, {
    status,
    statusText: 'OK',
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
  Object.defineProperty(res, 'redirected', { value: true, configurable: true });
  return res;
}

function createSwHarness(options: MockSwEnvOptions) {
  const swSource = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const cacheBuckets = new Map<string, Map<string, Response>>();
  if (options.initialCaches) {
    for (const [name, entries] of Object.entries(options.initialCaches)) {
      cacheBuckets.set(name, new Map(entries));
    }
  }

  const normalizeKey = (req: RequestInfo | URL, ignoreSearch = false): string => {
    const raw =
      typeof req === 'string' ? req : req instanceof URL ? req.href : req.url;
    const u = new URL(raw, 'https://paperboing.pbjloops.org');
    return ignoreSearch ? u.pathname : `${u.pathname}${u.search}`;
  };

  const makeCacheHandle = (bucket: Map<string, Response>) => ({
    async put(req: RequestInfo | URL, res: Response) {
      bucket.set(normalizeKey(req, false), res);
    },
    async match(req: RequestInfo | URL, opts?: { ignoreSearch?: boolean }) {
      const exact = bucket.get(normalizeKey(req, false));
      if (exact) return exact;
      if (opts?.ignoreSearch) {
        return bucket.get(normalizeKey(req, true));
      }
      return undefined;
    },
  });

  const cachesApi = {
    async open(name: string) {
      let bucket = cacheBuckets.get(name);
      if (!bucket) {
        bucket = new Map();
        cacheBuckets.set(name, bucket);
      }
      return makeCacheHandle(bucket);
    },
    async keys() {
      return Array.from(cacheBuckets.keys());
    },
    async delete(name: string) {
      return cacheBuckets.delete(name);
    },
    async match(req: RequestInfo | URL, opts?: { ignoreSearch?: boolean }) {
      for (const bucket of cacheBuckets.values()) {
        const hit = await makeCacheHandle(bucket).match(req, opts);
        if (hit) return hit;
      }
      return undefined;
    },
  };

  const skipWaiting = vi.fn(async () => {});
  const claim = vi.fn(async () => {});
  const matchAll = vi.fn(async () =>
    Array.from({ length: options.windowClientCount ?? 0 }, (_, idx) => ({ id: `win-${idx}` })),
  );
  const fetchSpy = vi.fn(options.fetchImpl);

  const selfObj: Record<string, unknown> = {
    location: new URL('https://paperboing.pbjloops.org/sw.js'),
    registration: {
      active: options.activeRegistration ? {} : null,
    },
    skipWaiting,
    clients: {
      claim,
      matchAll,
    },
    addEventListener(type: string, fn: (event: unknown) => void) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
  };
  selfObj.self = selfObj;

  class SwRequest extends Request {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      const resolved =
        typeof input === 'string'
          ? new URL(input, 'https://paperboing.pbjloops.org/sw.js').href
          : input;
      super(resolved, init);
    }
  }

  const context = vm.createContext({
    self: selfObj,
    caches: cachesApi,
    fetch: fetchSpy,
    Request: SwRequest,
    Response,
    Headers,
    URL,
    Promise,
    Error,
  });

  vm.runInContext(swSource, context, { filename: 'public/sw.js' });

  return {
    cacheBuckets,
    fetchSpy,
    skipWaiting,
    claim,
    matchAll,
    async dispatchInstall() {
      const promises: Promise<unknown>[] = [];
      for (const fn of listeners.get('install') ?? []) {
        fn({ waitUntil: (p: Promise<unknown>) => promises.push(p) });
      }
      await Promise.all(promises);
    },
    async dispatchActivate() {
      const promises: Promise<unknown>[] = [];
      for (const fn of listeners.get('activate') ?? []) {
        fn({ waitUntil: (p: Promise<unknown>) => promises.push(p) });
      }
      await Promise.all(promises);
    },
    async dispatchFetch(req: Request): Promise<Response | null> {
      let responsePromise: Promise<Response> | null = null;
      for (const fn of listeners.get('fetch') ?? []) {
        fn({
          request: req,
          respondWith: (p: Promise<Response> | Response) => {
            responsePromise = Promise.resolve(p);
          },
        });
      }
      return responsePromise ? await responsePromise : null;
    },
  };
}

describe('Cloudflare Pages _headers & PWA Service Worker Invariants', () => {
  it('enforces Cloudflare Pages _headers rules: ETag revalidation by default, detached /sw.js, and immutable ONLY on /assets/*', () => {
    const raw = fs.readFileSync(path.join(PUBLIC_DIR, '_headers'), 'utf8');
    const blocks = raw
      .split(/\r?\n\r?\n+/)
      .map((block) =>
        block
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.length > 0 && !line.startsWith('#')),
      )
      .filter((block) => block.length > 0);

    const byRoute = new Map(blocks.map((block) => [block[0], block.slice(1)]));

    const rootIdx = blocks.findIndex((b) => b[0] === '/*');
    const swIdx = blocks.findIndex((b) => b[0] === '/sw.js');
    const assetsIdx = blocks.findIndex((b) => b[0] === '/assets/*');
    expect(rootIdx).toBe(0);
    expect(swIdx).toBeGreaterThan(rootIdx);
    expect(assetsIdx).toBeGreaterThan(rootIdx);

    // Default /* rule
    const rootHeaders = byRoute.get('/*') ?? [];
    expect(rootHeaders).toContain('Cache-Control: public, max-age=0, must-revalidate');
    expect(rootHeaders).toContain('X-Content-Type-Options: nosniff');
    expect(rootHeaders).toContain('X-Frame-Options: DENY');
    expect(rootHeaders).toContain('Referrer-Policy: strict-origin-when-cross-origin');
    expect(rootHeaders).toContain('Cross-Origin-Opener-Policy: same-origin');
    expect(rootHeaders.some((h) => h.startsWith('Permissions-Policy:') && h.includes('camera=(self)'))).toBe(true);
    expect(rootHeaders.some((h) => h.startsWith('Content-Security-Policy:'))).toBe(true);
    expect(byRoute.get('/')).toContain('Link: <https://paperboing.pbjloops.org/>; rel="canonical"');
    expect(byRoute.get('/404')).toContain('X-Robots-Tag: noindex, nofollow');
    expect(fs.existsSync(path.join(PUBLIC_DIR, '404.html'))).toBe(true);

    // /sw.js rule detaches inherited Cache-Control before setting its own
    const swHeaders = byRoute.get('/sw.js') ?? [];
    const swDetachIdx = swHeaders.indexOf('! Cache-Control');
    const swCcIdx = swHeaders.indexOf('Cache-Control: public, max-age=0, must-revalidate');
    expect(swDetachIdx).toBeGreaterThanOrEqual(0);
    expect(swCcIdx).toBeGreaterThan(swDetachIdx);
    expect(swHeaders).toContain('Service-Worker-Allowed: /');

    // /assets/* rule detaches inherited Cache-Control before setting immutable
    const assetsHeaders = byRoute.get('/assets/*') ?? [];
    const assetsDetachIdx = assetsHeaders.indexOf('! Cache-Control');
    const assetsCcIdx = assetsHeaders.indexOf('Cache-Control: public, max-age=31536000, immutable');
    expect(assetsDetachIdx).toBeGreaterThanOrEqual(0);
    expect(assetsCcIdx).toBeGreaterThan(assetsDetachIdx);

    // Every non-root rule that sets Cache-Control MUST detach it first, and NO unhashed path may use immutable
    for (const [route, headers] of byRoute.entries()) {
      const setsCacheControl = headers.some((h) => /^Cache-Control:/i.test(h));
      if (route !== '/*' && setsCacheControl) {
        expect(headers, `${route} must detach inherited Cache-Control`).toContain('! Cache-Control');
      }
      if (route !== '/assets/*') {
        expect(headers.join('\n'), `${route} must not be immutable`).not.toMatch(
          /immutable|max-age=31536000/i,
        );
      }
    }
  });

  it('enforces static sw.js, vite.config.ts, and src/main.ts invariants (no /index.html, redirected guard, reload precache, zero user-data access)', () => {
    const swRaw = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');
    expect(swRaw).not.toContain('/index.html');
    expect(swRaw).not.toContain('./index.html');
    expect(swRaw).toContain('cleanResponse');
    expect(swRaw).toContain('response.redirected');
    expect(swRaw).toContain("response.type === 'basic'");
    expect(swRaw).toContain("response.type === 'default'");
    expect(swRaw).toContain("cache: 'reload'");
    expect(swRaw).toContain("url.pathname.endsWith('/sw.js')");
    expect(swRaw).toContain("type: 'window'");
    expect(swRaw).not.toMatch(/localStorage|sessionStorage|indexedDB/i);

    const viteRaw = fs.readFileSync(path.join(ROOT_DIR, 'vite.config.ts'), 'utf8');
    expect(viteRaw).toContain("precacheSet.delete(toBaseUrl('index.html'))");
    expect(viteRaw).toContain("'index.html'");
    expect(viteRaw).toContain("'manifest.webmanifest'");

    const mainRaw = fs.readFileSync(path.join(ROOT_DIR, 'src/main.ts'), 'utf8');
    expect(mainRaw).toContain("updateViaCache: 'none'");
    expect(mainRaw).toContain("'visibilitychange'");
    expect(mainRaw).toContain("'online'");
    expect(mainRaw).toContain('reg.update()');
  });

  it('precaches canonical "/" with cache:reload, sanitizes redirected responses, and auto-heals stuck clients when no windows are open', async () => {
    const fetchedInputs: Array<{ url: string; cache: RequestCache | undefined }> = [];
    const harness = createSwHarness({
      activeRegistration: true,
      windowClientCount: 0,
      fetchImpl: async (input) => {
        const req =
          input instanceof Request
            ? input
            : new Request(new URL(String(input), 'https://paperboing.pbjloops.org/sw.js').href);
        const pathname = new URL(req.url).pathname;
        fetchedInputs.push({ url: pathname, cache: req.cache });
        // Simulate a redirected shell response so cleanResponse is exercised during install
        if (pathname === '/') {
          return makeRedirectedResponse('<!doctype html><title>PaperBoing</title>');
        }
        return new Response('ok', { status: 200 });
      },
    });

    await harness.dispatchInstall();

    // Never precaches /index.html; unhashed URLs use cache: 'reload'
    expect(fetchedInputs.some((f) => f.url.includes('index.html'))).toBe(false);
    expect(fetchedInputs.some((f) => f.url === '/' && f.cache === 'reload')).toBe(true);
    expect(
      fetchedInputs.some((f) => f.url === '/manifest.webmanifest' && f.cache === 'reload'),
    ).toBe(true);

    // Cached root response was cleaned (redirected === false)
    const devBucket = harness.cacheBuckets.get('paperboing-v2-dev');
    expect(devBucket).toBeDefined();
    const cachedRoot = devBucket?.get('/');
    expect(cachedRoot).toBeDefined();
    expect(cachedRoot?.redirected).toBe(false);
    expect(await cachedRoot?.text()).toContain('PaperBoing');

    // Auto-heal: active SW + 0 live window clients -> skipWaiting() called automatically
    expect(harness.matchAll).toHaveBeenCalledWith({ includeUncontrolled: true, type: 'window' });
    expect(harness.skipWaiting).toHaveBeenCalledTimes(1);
  });

  it('keeps non-blocking update flow (does NOT skipWaiting) when live window clients are open', async () => {
    const harness = createSwHarness({
      activeRegistration: true,
      windowClientCount: 1,
      fetchImpl: async () => new Response('ok', { status: 200 }),
    });

    await harness.dispatchInstall();
    expect(harness.matchAll).toHaveBeenCalledWith({ includeUncontrolled: true, type: 'window' });
    expect(harness.skipWaiting).not.toHaveBeenCalled();
  });

  it('strips redirected responses on navigation fetch, skips /sw.js, and only prunes paperboing-* cache buckets on activate', async () => {
    const harness = createSwHarness({
      activeRegistration: false,
      initialCaches: {
        'paperboing-v1-old': new Map([['/old', new Response('stale')]]),
        'other-app-cache': new Map([['/keep', new Response('keep')]]),
      },
      fetchImpl: async () => makeRedirectedResponse('<!doctype html><body>Fresh Shell</body>'),
    });

    // Activate deletes only old paperboing-* buckets, never unrelated caches
    await harness.dispatchActivate();
    expect(harness.cacheBuckets.has('paperboing-v1-old')).toBe(false);
    expect(harness.cacheBuckets.has('other-app-cache')).toBe(true);
    expect(harness.claim).toHaveBeenCalledTimes(1);

    // /sw.js request is ignored by the fetch handler
    const swReq = new Request('https://paperboing.pbjloops.org/sw.js');
    expect(await harness.dispatchFetch(swReq)).toBeNull();

    // Navigation request to /index.html on a cold cache receives a redirected response,
    // cleans it (redirected === false), serves it, and stores it cleanly under "/"
    const navReq = new Request('https://paperboing.pbjloops.org/index.html');
    Object.defineProperty(navReq, 'mode', { value: 'navigate', configurable: true });
    const navRes = await harness.dispatchFetch(navReq);
    expect(navRes).not.toBeNull();
    expect(navRes?.redirected).toBe(false);
    expect(navRes?.status).toBe(200);
    expect(await navRes?.text()).toContain('Fresh Shell');

    const storedRoot = harness.cacheBuckets.get('paperboing-v2-dev')?.get('/');
    expect(storedRoot).toBeDefined();
    expect(storedRoot?.redirected).toBe(false);
  });
});
