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

  // Unlock procedural WebAudio strictly on user gesture (Jugendschutz / autoplay policy)
  const unlockOnce = (): void => {
    toySynth.unlock();
    window.removeEventListener('pointerdown', unlockOnce);
    window.removeEventListener('keydown', unlockOnce);
  };
  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('keydown', unlockOnce, { passive: true });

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
