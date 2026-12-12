import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const STATIC_PRECACHE_FILES = [
  'manifest.webmanifest',
  'icon.svg',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
] as const;

const CACHE_VERSION_STATIC_FILES = [
  'index.html',
  'manifest.webmanifest',
  'icon.svg',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-192.png',
  'icon-maskable-512.png',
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
 * Supports root `/` (Cloudflare Pages default) and relative `./` (`VITE_BASE=./`
 * for portable offline School ZIP bundles on IServ/Moodle/USB sticks).
 * Collects all emitted dist/assets/* files plus static public assets, computes a
 * deterministic SHA-256 cache tag (`paperboing-v2-<8hex>`), and replaces sentinels
 * in `dist/sw.js`.
 */
function paperboingOfflineSwPlugin(): Plugin {
  let outDir = 'dist';
  let resolvedBase = '/';
  const emittedBundleAssets = new Set<string>();

  const toBaseUrl = (relPath: string): string => {
    const clean = relPath.replace(/^\.?\//, '');
    if (resolvedBase === './') {
      return clean ? `./${clean}` : './';
    }
    const prefix = resolvedBase.endsWith('/') ? resolvedBase : `${resolvedBase}/`;
    return clean ? `${prefix}${clean}` : prefix;
  };

  return {
    name: 'paperboing-offline-sw',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      resolvedBase = config.base || '/';
    },
    transformIndexHtml(html) {
      if (resolvedBase !== './') return html;
      return html.replace(
        /(href=")\/(icon\.svg|icon-192\.png|icon-512\.png|apple-touch-icon\.png|manifest\.webmanifest)(")/g,
        '$1./$2$3',
      );
    },
    generateBundle(_options, bundle) {
      emittedBundleAssets.clear();
      for (const fileName of Object.keys(bundle)) {
        const normalized = fileName.replace(/^\.?\//, '');
        if (normalized === 'sw.js' || normalized === 'index.html') continue;
        emittedBundleAssets.add(toBaseUrl(normalized));
      }
    },
    closeBundle() {
      const swPath = path.join(outDir, 'sw.js');
      if (!fs.existsSync(swPath)) {
        throw new Error(`paperboingOfflineSwPlugin: expected ${swPath} to exist after build.`);
      }

      if (resolvedBase === './') {
        const manifestPath = path.join(outDir, 'manifest.webmanifest');
        if (fs.existsSync(manifestPath)) {
          const manifestRaw = fs.readFileSync(manifestPath, 'utf8');
          const manifestRel = manifestRaw
            .replace(/"(id|start_url|scope)":\s*"\/"/g, '"$1": "./"')
            .replace(/"src":\s*"\//g, '"src": "./');
          fs.writeFileSync(manifestPath, manifestRel, 'utf8');
        }
      }

      const staticEntries: string[] = [toBaseUrl('')];
      for (const file of STATIC_PRECACHE_FILES) {
        staticEntries.push(toBaseUrl(file));
      }
      // Include any extra root PNG icons (such as maskable icons) present in dist/
      for (const extraIcon of ['icon-maskable-192.png', 'icon-maskable-512.png']) {
        if (fs.existsSync(path.join(outDir, extraIcon))) {
          staticEntries.push(toBaseUrl(extraIcon));
        }
      }

      const precacheSet = new Set<string>(staticEntries);
      for (const url of emittedBundleAssets) {
        precacheSet.add(url);
      }

      // Also scan dist/assets directly so every emitted hashed chunk/CSS is guaranteed included
      const diskFiles: string[] = [];
      collectDistFiles(path.join(outDir, 'assets'), outDir, diskFiles);
      for (const rel of diskFiles) {
        if (rel === 'sw.js') continue;
        precacheSet.add(toBaseUrl(rel));
      }

      precacheSet.delete(toBaseUrl('sw.js'));
      // Never precache /index.html: Cloudflare Pages 308-redirects /index.html -> /,
      // which causes Safari/WebKit to fail navigation with WebKitInternal:0.
      precacheSet.delete(toBaseUrl('index.html'));

      const staticSet = new Set<string>(staticEntries);
      const dynamicAssets = Array.from(precacheSet)
        .filter((u) => !staticSet.has(u))
        .sort();
      const precacheUrls = [...staticEntries, ...dynamicAssets];

      // Fold index.html, manifest.webmanifest, icons, and all emitted assets into the
      // build-time SW cache version hash so static-only deploys always bump CACHE_NAME.
      const hashFiles = new Set<string>(CACHE_VERSION_STATIC_FILES);
      for (const url of precacheUrls) {
        const relFile = url.replace(/^\.?\//, '');
        if (relFile) {
          hashFiles.add(relFile);
        }
      }

      const hash = crypto.createHash('sha256');
      for (const url of precacheUrls) {
        hash.update('url:');
        hash.update(url);
        hash.update('\0');
      }
      for (const relFile of Array.from(hashFiles).sort()) {
        const absFile = path.join(outDir, relFile);
        if (fs.existsSync(absFile) && fs.statSync(absFile).isFile()) {
          hash.update('file:');
          hash.update(relFile);
          hash.update('\0');
          hash.update(fs.readFileSync(absFile));
          hash.update('\0');
        }
      }
      const cacheName = `paperboing-v2-${hash.digest('hex').slice(0, 8)}`;

      const swRaw = fs.readFileSync(swPath, 'utf8');
      const cacheRe = /\/\*__CACHE_NAME__\*\/[\s\S]*?\/\*__END_CACHE_NAME__\*\//;
      const urlsRe = /\/\*__PRECACHE_URLS__\*\/[\s\S]*?\/\*__END_PRECACHE_URLS__\*\//;
      const rootRe = /\/\*__ROOT_URL__\*\/[\s\S]*?\/\*__END_ROOT_URL__\*\//;

      if (!cacheRe.test(swRaw) || !urlsRe.test(swRaw)) {
        throw new Error(
          'paperboingOfflineSwPlugin: missing /*__CACHE_NAME__*/ or /*__PRECACHE_URLS__*/ sentinel in dist/sw.js.',
        );
      }

      let swOut = swRaw
        .replace(cacheRe, JSON.stringify(cacheName))
        .replace(urlsRe, JSON.stringify(precacheUrls, null, 2));
      if (rootRe.test(swOut)) {
        swOut = swOut.replace(rootRe, JSON.stringify(toBaseUrl('')));
      }

      fs.writeFileSync(swPath, swOut, 'utf8');
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE || '/',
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
