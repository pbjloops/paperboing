import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const STATIC_PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './apple-touch-icon.png',
  './icon-192.png',
  './icon-512.png',
] as const;

function collectDistFiles(dir: string, baseDir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectDistFiles(full, baseDir, out);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      out.push(rel);
    }
  }
}

/**
 * Zero-dependency offline PWA Service Worker precache manifest injector.
 * Collects all emitted dist/assets/* files plus static public assets, computes a
 * deterministic SHA-256 cache tag (`paperboing-v2-<8hex>`), and replaces sentinels
 * in `dist/sw.js`.
 */
function paperboingOfflineSwPlugin(): Plugin {
  let outDir = 'dist';
  const emittedBundleAssets = new Set<string>();

  return {
    name: 'paperboing-offline-sw',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    generateBundle(_options, bundle) {
      emittedBundleAssets.clear();
      for (const fileName of Object.keys(bundle)) {
        const normalized = fileName.replace(/^\.?\//, '');
        if (normalized === 'sw.js') continue;
        emittedBundleAssets.add(`./${normalized}`);
      }
    },
    closeBundle() {
      const swPath = path.join(outDir, 'sw.js');
      if (!fs.existsSync(swPath)) {
        throw new Error(`paperboingOfflineSwPlugin: expected ${swPath} to exist after build.`);
      }

      const precacheSet = new Set<string>(STATIC_PRECACHE_URLS);
      for (const url of emittedBundleAssets) {
        precacheSet.add(url);
      }

      // Also scan dist/assets directly so every emitted hashed chunk/CSS is guaranteed included
      const diskFiles: string[] = [];
      collectDistFiles(path.join(outDir, 'assets'), outDir, diskFiles);
      for (const rel of diskFiles) {
        if (rel === 'sw.js') continue;
        precacheSet.add(`./${rel}`);
      }

      precacheSet.delete('./sw.js');

      const staticSet = new Set<string>(STATIC_PRECACHE_URLS);
      const dynamicAssets = Array.from(precacheSet)
        .filter((u) => !staticSet.has(u))
        .sort();
      const precacheUrls = [...STATIC_PRECACHE_URLS, ...dynamicAssets];

      const hash = crypto.createHash('sha256');
      for (const relUrl of precacheUrls) {
        hash.update(relUrl);
        hash.update('\0');
        if (relUrl === './') continue;
        const absFile = path.join(outDir, relUrl.slice(2));
        if (fs.existsSync(absFile) && fs.statSync(absFile).isFile()) {
          hash.update(fs.readFileSync(absFile));
          hash.update('\0');
        }
      }
      const cacheName = `paperboing-v2-${hash.digest('hex').slice(0, 8)}`;

      const swRaw = fs.readFileSync(swPath, 'utf8');
      const cacheRe = /\/\*__CACHE_NAME__\*\/[\s\S]*?\/\*__END_CACHE_NAME__\*\//;
      const urlsRe = /\/\*__PRECACHE_URLS__\*\/[\s\S]*?\/\*__END_PRECACHE_URLS__\*\//;

      if (!cacheRe.test(swRaw) || !urlsRe.test(swRaw)) {
        throw new Error(
          'paperboingOfflineSwPlugin: missing /*__CACHE_NAME__*/ or /*__PRECACHE_URLS__*/ sentinel in dist/sw.js.',
        );
      }

      const swOut = swRaw
        .replace(cacheRe, JSON.stringify(cacheName))
        .replace(urlsRe, JSON.stringify(precacheUrls, null, 2));

      fs.writeFileSync(swPath, swOut, 'utf8');
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [paperboingOfflineSwPlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
});
