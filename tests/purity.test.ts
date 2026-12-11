import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIMITS, QR_PREFIX, TILE_COUNT } from '../src/core/types';
import { STARTER_PACK, STARTER_STAGES } from '../src/core/presets';
import { encodeStage, decodeStage } from '../src/core/codec';
import { encodeQrMatrix } from '../src/core/qr';
import { renderQrToRgba, renderQrSvg } from '../src/qr/cardSvg';
import { decodeQrFromImageData } from '../src/qr/scanner';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');
const CORE_DIR = path.join(SRC_DIR, 'core');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const INDEX_HTML = path.join(ROOT_DIR, 'index.html');

function listFilesRecursive(dir: string, exts?: ReadonlySet<string>): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full, exts));
    } else if (entry.isFile()) {
      if (!exts || exts.has(path.extname(entry.name).toLowerCase())) {
        out.push(full);
      }
    }
  }
  return out.sort();
}

/**
 * Strips JS/TS line comments and block comments while preserving string and template literals,
 * so strings like 'https://...' are NEVER hidden, while doc-comments explaining rules do not false-positive.
 */
function stripJsComments(source: string): string {
  let out = '';
  let i = 0;
  const n = source.length;
  type Mode = 'code' | 'single' | 'double' | 'template' | 'line' | 'block';
  let mode: Mode = 'code';

  while (i < n) {
    const ch = source[i] ?? '';
    const next = source[i + 1] ?? '';

    if (mode === 'code') {
      if (ch === '/' && next === '/') {
        mode = 'line';
        out += '  ';
        i += 2;
        continue;
      }
      if (ch === '/' && next === '*') {
        mode = 'block';
        out += '  ';
        i += 2;
        continue;
      }
      if (ch === "'") {
        mode = 'single';
      } else if (ch === '"') {
        mode = 'double';
      } else if (ch === '`') {
        mode = 'template';
      }
      out += ch;
      i += 1;
      continue;
    }

    if (mode === 'line') {
      if (ch === '\n') {
        mode = 'code';
        out += '\n';
      } else {
        out += ' ';
      }
      i += 1;
      continue;
    }

    if (mode === 'block') {
      if (ch === '*' && next === '/') {
        mode = 'code';
        out += '  ';
        i += 2;
        continue;
      }
      out += ch === '\n' ? '\n' : ' ';
      i += 1;
      continue;
    }

    // String / template modes
    if (ch === '\\' && i + 1 < n) {
      out += ch + next;
      i += 2;
      continue;
    }
    if (
      (mode === 'single' && ch === "'") ||
      (mode === 'double' && ch === '"') ||
      (mode === 'template' && ch === '`')
    ) {
      mode = 'code';
    }
    out += ch;
    i += 1;
  }

  return out;
}

describe('Pure-Core Static Audit (src/core/)', () => {
  const coreFiles = listFilesRecursive(CORE_DIR, new Set(['.ts']));

  const FORBIDDEN_CORE_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
    { label: 'window global', re: /\bwindow\b/g },
    { label: 'document global', re: /\bdocument\b/g },
    { label: 'navigator global', re: /\bnavigator\b/g },
    { label: 'HTMLElement', re: /\bHTMLElement\b/g },
    { label: 'HTMLCanvasElement', re: /\bHTMLCanvasElement\b/g },
    { label: 'CanvasRenderingContext2D', re: /\bCanvasRenderingContext2D\b/g },
    { label: 'AudioContext', re: /\b(?:webkit)?AudioContext\b/g },
    { label: 'localStorage', re: /\blocalStorage\b/g },
    { label: 'sessionStorage', re: /\bsessionStorage\b/g },
    { label: 'fetch API', re: /\bfetch\b/g },
    { label: 'XMLHttpRequest', re: /\bXMLHttpRequest\b/g },
    { label: 'WebSocket', re: /\bWebSocket\b/g },
    { label: 'Math.random()', re: /\bMath\s*\.\s*random\b/g },
    { label: 'Date.now()', re: /\bDate\s*\.\s*now\b/g },
    { label: 'performance.now()', re: /\bperformance\s*\.\s*now\b/g },
    {
      label: 'cross-layer import from ui/audio/qr/i18n/storage',
      re: /\bimport\b[\s\S]*?\bfrom\s+['"][^'"]*(?:\/|^)(?:ui|audio|qr|i18n|storage)\//g,
    },
    {
      label: 'dynamic import from ui/audio/qr/i18n/storage',
      re: /\bimport\s*\(\s*['"][^'"]*(?:\/|^)(?:ui|audio|qr|i18n|storage)\//g,
    },
  ];

  it('finds pure-core TypeScript modules to audit (including remix.ts)', () => {
    expect(coreFiles.length).toBeGreaterThanOrEqual(6);
    const relFiles = coreFiles.map((f) => path.relative(ROOT_DIR, f).split(path.sep).join('/'));
    expect(relFiles).toContain('src/core/remix.ts');
  });

  it('contains ZERO browser/DOM/Audio/Storage/Network globals, cross-layer imports, or nondeterminism', () => {
    const violations: string[] = [];

    for (const file of coreFiles) {
      const rel = path.relative(ROOT_DIR, file);
      const raw = fs.readFileSync(file, 'utf8');
      const code = stripJsComments(raw);

      for (const { label, re } of FORBIDDEN_CORE_PATTERNS) {
        re.lastIndex = 0;
        const match = re.exec(code);
        if (match) {
          const line = code.slice(0, match.index).split('\n').length;
          violations.push(`${rel}:${line} uses forbidden ${label} ("${match[0]}")`);
        }
      }
    }

    expect(violations).toEqual([]);

    // Accessibility / iPad pinch-zoom hygiene: index.html must NEVER set user-scalable=no
    const indexHtml = fs.readFileSync(INDEX_HTML, 'utf8');
    expect(indexHtml.toLowerCase()).not.toContain('user-scalable=no');
  });
});

describe('DSGVO / Jugendschutz / Offline-First Static Audit', () => {
  const ALLOWED_NS_URLS = new Set([
    'http://www.w3.org/2000/svg',
    'http://www.w3.org/1999/xlink',
    // User-clicked About/Parents studio & legal links (ZERO automatic runtime requests)
    'https://pbjloops.org',
    'https://pbjloops.org/b',
    'https://pbjloops.org/impressum',
    'https://pbjloops.org/privacy',
    'https://paperboing.pbjloops.org',
    'https://github.com/pbjloops/paperboing',
  ]);

  const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs']);
  const SCAN_EXTS = new Set([
    '.ts',
    '.tsx',
    '.js',
    '.mjs',
    '.css',
    '.html',
    '.svg',
    '.json',
    '.webmanifest',
  ]);

  const filesToScan = [
    INDEX_HTML,
    ...listFilesRecursive(PUBLIC_DIR, SCAN_EXTS),
    ...listFilesRecursive(SRC_DIR, SCAN_EXTS),
  ].filter((f) => fs.existsSync(f));

  const FORBIDDEN_SERVICES: ReadonlyArray<{ label: string; re: RegExp }> = [
    { label: 'speechSynthesis TTS', re: /\bspeechSynthesis\b|\bSpeechSynthesisUtterance\b/g },
    { label: 'Google Fonts', re: /fonts\.googleapis\.com|fonts\.gstatic\.com/gi },
    { label: 'External CDN', re: /cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/gi },
    {
      label: 'Analytics / Telemetry',
      re: /google-analytics\.com|googletagmanager\.com|plausible\.io|mixpanel\.com|segment\.com|posthog\.com/gi,
    },
    { label: 'External runtime asset tag', re: /<(?:script|img|iframe)\b[^>]*\bsrc=["']https?:\/\//gi },
    { label: 'External stylesheet/preload link', re: /<link\b[^>]*\bhref=["']https?:\/\//gi },
    { label: 'External CSS url()', re: /url\(\s*['"]?https?:\/\//gi },
    { label: 'External fetch()', re: /\bfetch\s*\(\s*['"`]https?:\/\//gi },
  ];

  it('scans index.html, public/, and src/ with ZERO speechSynthesis, ZERO external URLs, and ZERO CDNs/analytics', () => {
    expect(filesToScan.length).toBeGreaterThanOrEqual(5);
    const violations: string[] = [];

    for (const file of filesToScan) {
      const rel = path.relative(ROOT_DIR, file);
      const raw = fs.readFileSync(file, 'utf8');
      const ext = path.extname(file).toLowerCase();
      const scanned = CODE_EXTS.has(ext) ? stripJsComments(raw) : raw;

      const urls = scanned.match(/https?:\/\/[^\s"'`)<>\\]+/gi) ?? [];
      for (const rawUrl of urls) {
        const cleaned = rawUrl.replace(/[.,;:'")\]}]+$/, '');
        if (!ALLOWED_NS_URLS.has(cleaned)) {
          violations.push(`${rel}: forbidden external URL "${cleaned}"`);
        }
      }

      for (const { label, re } of FORBIDDEN_SERVICES) {
        re.lastIndex = 0;
        const m = re.exec(scanned);
        if (m) {
          violations.push(`${rel}: forbidden ${label} ("${m[0]}")`);
        }
      }
    }

    expect(violations).toEqual([]);

    // Accessibility / iPad pinch-zoom hygiene: index.html must NEVER set user-scalable=no
    const indexHtml = fs.readFileSync(INDEX_HTML, 'utf8');
    expect(indexHtml.toLowerCase()).not.toContain('user-scalable=no');
  });
});

describe('Starter QR Budget & Real Image Scan Round-Trip Audit', () => {
  it('provides exactly 3 built-in starter stages', () => {
    expect(STARTER_STAGES.length).toBe(3);
  });

  for (let idx = 0; idx < 3; idx++) {
    it(`Starter #${idx + 1}: fits <= ${LIMITS.STARTER_TARGET_CHARS} QR chars, QR V<=7-M, and round-trips through rendered RGBA -> jsQR`, () => {
      const stage = STARTER_STAGES[idx];
      expect(stage).toBeDefined();
      if (!stage) return;

      const encoded = encodeStage(stage);
      expect(encoded.ok).toBe(true);
      if (!encoded.ok) return;

      expect(encoded.qrText.startsWith(QR_PREFIX)).toBe(true);
      expect(encoded.byteLength).toBeLessThanOrEqual(LIMITS.MAX_RAW_BYTES);
      expect(encoded.qrChars).toBeLessThanOrEqual(LIMITS.MAX_QR_CHARS);
      expect(encoded.qrChars).toBeLessThanOrEqual(LIMITS.STARTER_TARGET_CHARS);

      // Direct codec round-trip
      const directDecoded = decodeStage(encoded.qrText);
      expect(directDecoded.ok).toBe(true);
      if (!directDecoded.ok) return;

      // QR Matrix version & geometry check
      const matrix = encodeQrMatrix(encoded.qrText);
      expect(matrix.version).toBeGreaterThanOrEqual(1);
      expect(matrix.version).toBeLessThanOrEqual(7);
      expect(matrix.size).toBe(17 + 4 * matrix.version);
      expect(matrix.modules.length).toBe(matrix.size * matrix.size);

      // Print SVG pure black-on-white check
      const svg = renderQrSvg(matrix, { quietZone: 4 });
      expect(svg).toContain('<svg');
      expect(svg.toLowerCase()).toMatch(/#000(?:000)?/);
      expect(svg.toLowerCase()).toMatch(/#fff(?:fff)?/);

      // Real pixel-level round-trip: Matrix -> RGBA image -> jsQR scanner -> decodeStage
      const rgba = renderQrToRgba(matrix, { quietZone: 4, scale: 6 });
      expect(rgba.width).toBe((matrix.size + 8) * 6);
      expect(rgba.height).toBe((matrix.size + 8) * 6);

      const scanned = decodeQrFromImageData(rgba.data, rgba.width, rgba.height);
      expect(scanned.ok).toBe(true);
      if (!scanned.ok) return;

      expect(scanned.qrText).toBe(encoded.qrText);
      expect(scanned.stage.version).toBe(stage.version);
      expect(scanned.stage.themeId).toBe(stage.themeId);
      expect(scanned.stage.iconId).toBe(stage.iconId);
      expect(scanned.stage.titleId).toBe(stage.titleId);
      expect(scanned.stage.twoPlayer).toBe(stage.twoPlayer);
      expect(scanned.stage.seed).toBe(stage.seed);
      expect(Array.from(scanned.stage.tiles)).toEqual(Array.from(stage.tiles));
      expect(scanned.stage.actors).toEqual(stage.actors);
      expect(scanned.stage.rules).toEqual(stage.rules);
    });
  }

  it('calmly rejects a blank non-QR RGBA image with typed error', () => {
    const width = 128;
    const height = 128;
    const blank = new Uint8ClampedArray(width * height * 4).fill(255);
    const res = decodeQrFromImageData(blank, width, height);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('NO_QR_FOUND');
    }
  });

  it('keeps STARTER_PACK at 16 curated levels (12 Classic + 4 Winter) matching bounded limits and QR V<=7-M', () => {
    expect(STARTER_STAGES.length).toBe(3);
    expect(STARTER_PACK.length).toBe(16);

    for (let i = 0; i < STARTER_PACK.length; i++) {
      const stage = STARTER_PACK[i]!;
      expect(stage.tiles.length).toBe(TILE_COUNT);
      expect(stage.actors.length).toBeLessThanOrEqual(LIMITS.MAX_ACTORS);
      expect(stage.rules.length).toBeLessThanOrEqual(LIMITS.MAX_RULES);
      expect(stage.iconId).toBeGreaterThanOrEqual(0);
      expect(stage.iconId).toBeLessThanOrEqual(15);
      expect(stage.titleId).toBeGreaterThanOrEqual(0);
      expect(stage.titleId).toBeLessThanOrEqual(15);

      const encoded = encodeStage(stage);
      expect(encoded.ok, `STARTER_PACK[${i}] must encode cleanly`).toBe(true);
      if (!encoded.ok) continue;

      expect(encoded.qrText.startsWith(QR_PREFIX)).toBe(true);
      expect(encoded.byteLength).toBeLessThanOrEqual(LIMITS.MAX_RAW_BYTES);
      expect(encoded.qrChars).toBeLessThanOrEqual(LIMITS.STARTER_TARGET_CHARS);

      const matrix = encodeQrMatrix(encoded.qrText);
      expect(matrix.version).toBeLessThanOrEqual(7);

      const rgba = renderQrToRgba(matrix, { quietZone: 4, scale: 5 });
      const scanned = decodeQrFromImageData(rgba.data, rgba.width, rgba.height);
      expect(scanned.ok, `STARTER_PACK[${i}] must scan back cleanly`).toBe(true);
      if (scanned.ok) {
        expect(scanned.qrText).toBe(encoded.qrText);
      }
    }
  });
});
