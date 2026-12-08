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

function bootstrap(): void {
  const root = document.getElementById('app');
  if (!root) return;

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
      void navigator.serviceWorker
        .register('./sw.js')
        .then((reg) => {
          const notify = (): void => {
            window.dispatchEvent(new CustomEvent('paperboing-sw-update'));
          };
          if (reg.waiting && navigator.serviceWorker.controller) {
            notify();
          }
          reg.addEventListener('updatefound', () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                notify();
              }
            });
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
