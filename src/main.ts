/// <reference types="vite/client" />
/**
 * PaperBoing Browser Entrypoint.
 * Mounts Studio UI, unlocks procedural WebAudio on first user gesture,
 * and registers offline-first PWA service worker in production builds.
 */

import './styles/app.css';
import './styles/touch.css';
import './styles/print.css';

import { toySynth } from './audio/synth';
import { PaperBoingApp } from './ui/App';
import { installPromptController } from './ui/pwa';

function bootstrap(): void {
  const root = document.getElementById('app');
  if (!root) return;

  installPromptController.init();

  // Unlock & self-heal procedural WebAudio on any real user gesture
  // (Capture phase ensures iOS/Safari touchend/click/pointerup always recover audio
  //  even after tab switches, screen locks, camera scans, or D-pad preventDefault.)
  const unlockOnGesture = (): void => {
    if (toySynth.needsGestureRecovery()) {
      toySynth.unlock();
    }
  };
  for (const evt of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const) {
    window.addEventListener(evt, unlockOnGesture, { passive: true, capture: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      toySynth.handlePageReturn();
    } else {
      toySynth.markSessionInterrupted();
    }
  });
  window.addEventListener('pageshow', () => {
    toySynth.handlePageReturn();
  });

  new PaperBoingApp(root);

  // Register offline-first PWA Service Worker safely in production
  if (import.meta.env.PROD && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const base = import.meta.env.BASE_URL || '/';
      const swUrl = base.endsWith('/') ? `${base}sw.js` : `${base}/sw.js`;
      const swScope = base === './' ? './' : '/';
      void navigator.serviceWorker
        .register(swUrl, { scope: swScope, updateViaCache: 'none' })
        .then((reg) => {
          const notifyUpdate = (): void => {
            window.dispatchEvent(new CustomEvent('paperboing-sw-update'));
          };
          const notifyReady = (): void => {
            window.dispatchEvent(new CustomEvent('paperboing-sw-ready'));
          };
          if (reg.active || navigator.serviceWorker.controller) {
            notifyReady();
          }
          if (reg.waiting && navigator.serviceWorker.controller) {
            notifyUpdate();
          }
          reg.addEventListener('updatefound', () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed') {
                if (navigator.serviceWorker.controller) {
                  notifyUpdate();
                } else {
                  notifyReady();
                }
              } else if (installing.state === 'activated') {
                notifyReady();
              }
            });
          });
          const SW_UPDATE_THROTTLE_MS = 60_000;
          let lastUpdateCheckAt = 0;
          const checkForSwUpdate = (): void => {
            if (navigator.onLine === false) return;
            const now = Date.now();
            if (now - lastUpdateCheckAt < SW_UPDATE_THROTTLE_MS) return;
            lastUpdateCheckAt = now;
            void reg.update().catch(() => {
              // Offline — ignore update check error
            });
          };
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              checkForSwUpdate();
            }
          });
          window.addEventListener('online', () => {
            checkForSwUpdate();
          });
        })
        .catch(() => {
          // Offline / restricted environment — continue gracefully
        });
    } catch {
      // Ignore SW registration errors on locked tablets
    }
  }
}

bootstrap();
