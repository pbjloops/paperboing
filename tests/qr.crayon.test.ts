import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { STARTER_PACK } from '../src/core/presets';
import {
  ACTOR,
  GRID_W,
  RULE_ACTION,
  RULE_SUBJECT,
  RULE_TRIGGER,
  SCHEMA_VERSION_V3,
  THEME,
  THEME_IDS,
  TILE,
  TILE_COUNT,
  tileIndex,
  type ActorSpawn,
  type Rule,
  type StageData,
  type ThemeId,
} from '../src/core/types';
import { drawCrayonSceneCanvas, renderCrayonSceneSvg } from '../src/qr/crayonArt';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

function makeStage(opts?: {
  themeId?: ThemeId;
  twoPlayer?: boolean;
  actors?: ActorSpawn[];
  rules?: Rule[];
  fillTiles?: (tiles: Uint8Array) => void;
}): StageData {
  const tiles = new Uint8Array(TILE_COUNT);
  if (opts?.fillTiles) {
    opts.fillTiles(tiles);
  } else {
    for (let gx = 0; gx < GRID_W; gx++) {
      tiles[tileIndex(gx, 8)] = TILE.GRASS;
      tiles[tileIndex(gx, 9)] = TILE.DIRT;
    }
  }
  return {
    version: SCHEMA_VERSION_V3,
    themeId: opts?.themeId ?? THEME.MEADOW,
    iconId: 0,
    titleId: 0,
    twoPlayer: opts?.twoPlayer ?? false,
    seed: 42,
    tiles,
    actors: opts?.actors ?? [
      { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
      { kind: ACTOR.CROWN, gx: 13, gy: 7, param: 0 },
    ],
    rules: opts?.rules ?? [
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.CROWN,
        action: RULE_ACTION.CONFETTI_WIN,
        enabled: true,
      },
    ],
  };
}

function assertWellFormedCrayonSvg(svg: string): void {
  expect(
    svg.startsWith(
      '<svg class="crayon-scene-svg" viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">',
    ),
  ).toBe(true);
  expect(svg.endsWith('</svg>')).toBe(true);
  expect(svg).not.toContain('NaN');
  expect(svg).not.toContain('undefined');

  // Balanced <g> and </g> tags
  const openGroups = (svg.match(/<g\b/g) ?? []).length;
  const closeGroups = (svg.match(/<\/g>/g) ?? []).length;
  expect(openGroups).toBe(closeGroups);
  expect(openGroups).toBeGreaterThanOrEqual(4);

  // Zero external URLs / references (only standard SVG XML namespace allowed)
  expect(svg).not.toMatch(/https:\/\//i);
  expect(svg).not.toMatch(/xlink:href/i);
  expect(svg).not.toMatch(/url\s*\(/i);
  const httpUrls = svg.match(/http:\/\/[^\s"'<>]+/gi) ?? [];
  for (const url of httpUrls) {
    expect(url).toBe('http://www.w3.org/2000/svg');
  }

  // Strict pure #FFFFFF / #1E293B / none palette — zero stray colors!
  const allowedColors = new Set(['#FFFFFF', '#1E293B', 'none']);
  for (const match of svg.matchAll(/\b(?:fill|stroke)="([^"]+)"/g)) {
    expect(allowedColors.has(match[1]!)).toBe(true);
  }
}

interface MockCanvasRecorder {
  ctx: CanvasRenderingContext2D;
  fillStyles: string[];
  strokeStyles: string[];
  counts: {
    beginPath: number;
    fill: number;
    stroke: number;
    fillRect: number;
    lineTo: number;
    bezierCurveTo: number;
    quadraticCurveTo: number;
    arc: number;
    fillText: number;
    setLineDash: number;
  };
  texts: string[];
}

function createMockCanvas2D(): MockCanvasRecorder {
  const fillStyles: string[] = [];
  const strokeStyles: string[] = [];
  const texts: string[] = [];
  const counts = {
    beginPath: 0,
    fill: 0,
    stroke: 0,
    fillRect: 0,
    lineTo: 0,
    bezierCurveTo: 0,
    quadraticCurveTo: 0,
    arc: 0,
    fillText: 0,
    setLineDash: 0,
  };

  let curFill = '';
  let curStroke = '';

  const mock = {
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    get fillStyle() {
      return curFill;
    },
    set fillStyle(v: string) {
      curFill = v;
      fillStyles.push(v);
    },
    get strokeStyle() {
      return curStroke;
    },
    set strokeStyle(v: string) {
      curStroke = v;
      strokeStyles.push(v);
    },
    save: () => {},
    restore: () => {},
    translate: () => {},
    rotate: () => {},
    scale: () => {},
    beginPath: () => {
      counts.beginPath++;
    },
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {
      counts.lineTo++;
    },
    quadraticCurveTo: () => {
      counts.quadraticCurveTo++;
    },
    bezierCurveTo: () => {
      counts.bezierCurveTo++;
    },
    arc: () => {
      counts.arc++;
    },
    setLineDash: () => {
      counts.setLineDash++;
    },
    fill: () => {
      counts.fill++;
    },
    stroke: () => {
      counts.stroke++;
    },
    fillRect: () => {
      counts.fillRect++;
    },
    fillText: (text: string) => {
      counts.fillText++;
      texts.push(text);
    },
  };

  return {
    ctx: mock as unknown as CanvasRenderingContext2D,
    fillStyles,
    strokeStyles,
    counts,
    texts,
  };
}

describe('Pure-Vector Storybook Crayon Diorama (src/qr/crayonArt.ts)', () => {
  it('renders valid, distinct, deterministic SVGs across all 5 themes', () => {
    const seen = new Set<string>();

    for (const themeId of THEME_IDS) {
      const stage = makeStage({ themeId });
      const svg1 = renderCrayonSceneSvg(stage);
      const svg2 = renderCrayonSceneSvg(stage);

      expect(svg1).toBe(svg2); // 100% deterministic
      assertWellFormedCrayonSvg(svg1);
      expect(svg1).toContain(`data-crayon-part="sky-theme-${themeId}"`);
      expect(svg1).toContain('stroke-dasharray="5 7"');
      seen.add(svg1);
    }

    // Every theme yields a distinct storybook sky diorama
    expect(seen.size).toBe(THEME_IDS.length);
  });

  it('renders single Hero Frog for 1P and Twin P1+P2 Frogs + 2P badge for 2P', () => {
    const svg1p = renderCrayonSceneSvg(makeStage({ twoPlayer: false }));
    assertWellFormedCrayonSvg(svg1p);
    expect(svg1p).toContain('data-crayon-part="frog-p1"');
    expect(svg1p).not.toContain('data-crayon-part="frog-p2"');
    expect(svg1p).not.toContain('data-crayon-part="badge-2p"');

    const svg2p = renderCrayonSceneSvg(makeStage({ twoPlayer: true }));
    assertWellFormedCrayonSvg(svg2p);
    expect(svg2p).toContain('data-crayon-part="frog-p1"');
    expect(svg2p).toContain('data-crayon-part="frog-p2"');
    expect(svg2p).toContain('data-crayon-part="badge-2p"');
    expect(svg2p).toContain('>2P</text>');
  });

  it('gives the Hero Frog(s) a Winter pom-pom beanie only in THEME.WINTER', () => {
    const winter1p = renderCrayonSceneSvg(makeStage({ themeId: THEME.WINTER, twoPlayer: false }));
    assertWellFormedCrayonSvg(winter1p);
    expect((winter1p.match(/data-crayon-part="winter-beanie"/g) ?? []).length).toBe(1);

    const winter2p = renderCrayonSceneSvg(makeStage({ themeId: THEME.WINTER, twoPlayer: true }));
    assertWellFormedCrayonSvg(winter2p);
    expect((winter2p.match(/data-crayon-part="winter-beanie"/g) ?? []).length).toBe(2);

    for (const themeId of [THEME.MEADOW, THEME.SUNSET, THEME.NIGHT, THEME.CANDY] as const) {
      const svg = renderCrayonSceneSvg(makeStage({ themeId }));
      expect(svg).not.toContain('data-crayon-part="winter-beanie"');
    }
  });

  it('adds a padlock overlay to star-locked crowns (crown.param & 1 or ALL_STARS rule)', () => {
    const unlocked = renderCrayonSceneSvg(
      makeStage({
        actors: [
          { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
          { kind: ACTOR.CROWN, gx: 13, gy: 7, param: 0 },
        ],
      }),
    );
    expect(unlocked).toContain('data-crayon-prop="crown"');
    expect(unlocked).not.toContain('data-crayon-part="crown-padlock"');

    const paramLocked = renderCrayonSceneSvg(
      makeStage({
        actors: [
          { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
          { kind: ACTOR.CROWN, gx: 13, gy: 7, param: 1 },
        ],
      }),
    );
    assertWellFormedCrayonSvg(paramLocked);
    expect(paramLocked).toContain('data-crayon-part="crown-padlock"');

    const ruleLocked = renderCrayonSceneSvg(
      makeStage({
        actors: [
          { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
          { kind: ACTOR.CROWN, gx: 13, gy: 7, param: 0 },
        ],
        rules: [
          {
            subject: RULE_SUBJECT.FROG,
            trigger: RULE_TRIGGER.ALL_STARS,
            action: RULE_ACTION.FLIP_SWITCH,
            enabled: true,
          },
        ],
      }),
    );
    assertWellFormedCrayonSvg(ruleLocked);
    expect(ruleLocked).toContain('data-crayon-part="crown-padlock"');
  });

  it('renders signature props matching stage actors/rules (Spring, Portal, Chili, Switch/Gate, Critter, Star)', () => {
    const cases: ReadonlyArray<{ label: string; actors: ActorSpawn[]; expectedProp: string }> = [
      {
        label: 'Spring',
        actors: [
          { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
          { kind: ACTOR.SPRING, gx: 5, gy: 7, param: 0 },
        ],
        expectedProp: 'spring',
      },
      {
        label: 'Portal',
        actors: [
          { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
          { kind: ACTOR.PORTAL_A, gx: 5, gy: 7, param: 0 },
          { kind: ACTOR.PORTAL_B, gx: 12, gy: 4, param: 0 },
        ],
        expectedProp: 'portal',
      },
      {
        label: 'Chili',
        actors: [
          { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
          { kind: ACTOR.CHILI, gx: 4, gy: 7, param: 0 },
        ],
        expectedProp: 'chili',
      },
      {
        label: 'Switch/Gate',
        actors: [
          { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
          { kind: ACTOR.SWITCH, gx: 4, gy: 7, param: 0 },
          { kind: ACTOR.GATE, gx: 10, gy: 7, param: 4 },
        ],
        expectedProp: 'switchGate',
      },
      {
        label: 'Critter',
        actors: [
          { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
          { kind: ACTOR.CRITTER, gx: 8, gy: 7, param: 0 },
        ],
        expectedProp: 'critter',
      },
      {
        label: 'Star fallback',
        actors: [{ kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 }],
        expectedProp: 'star',
      },
    ];

    for (const c of cases) {
      const svg = renderCrayonSceneSvg(makeStage({ actors: c.actors, rules: [] }));
      assertWellFormedCrayonSvg(svg);
      expect(svg, `Expected prop ${c.expectedProp} for ${c.label}`).toContain(
        `data-crayon-prop="${c.expectedProp}"`,
      );
    }
  });

  it('renders hollow collectible star pips matching ACTOR.STAR count capped at 5', () => {
    const noStars = renderCrayonSceneSvg(
      makeStage({
        actors: [
          { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
          { kind: ACTOR.CROWN, gx: 13, gy: 7, param: 0 },
        ],
      }),
    );
    expect(noStars).not.toContain('data-crayon-part="star-pips"');

    const threeStars = renderCrayonSceneSvg(
      makeStage({
        actors: [
          { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
          { kind: ACTOR.STAR, gx: 4, gy: 6, param: 0 },
          { kind: ACTOR.STAR, gx: 7, gy: 5, param: 0 },
          { kind: ACTOR.STAR, gx: 10, gy: 6, param: 0 },
          { kind: ACTOR.CROWN, gx: 13, gy: 7, param: 0 },
        ],
      }),
    );
    expect(threeStars).toContain('data-star-count="3"');

    const sevenStars = renderCrayonSceneSvg(
      makeStage({
        actors: [
          { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
          ...Array.from({ length: 7 }, (_, i) => ({
            kind: ACTOR.STAR,
            gx: 2 + i,
            gy: 5,
            param: 0,
          })),
        ],
      }),
    );
    expect(sevenStars).toContain('data-star-count="5"');
  });

  it('reflects distinct terrain profiles (ground, gap+spikes, ice, crate, bridge) cleanly', () => {
    const mixedTerrain = makeStage({
      themeId: THEME.WINTER,
      fillTiles: (tiles) => {
        // Zone 0 (gx 0..3): Ice
        for (let gx = 0; gx <= 3; gx++) {
          tiles[tileIndex(gx, 8)] = TILE.ICE;
          tiles[tileIndex(gx, 9)] = TILE.ICE;
        }
        // Zone 1 (gx 4..7): Gap with Spikes
        for (let gx = 4; gx <= 7; gx++) {
          tiles[tileIndex(gx, 9)] = TILE.SPIKE;
        }
        // Zone 2 (gx 8..11): Crates
        for (let gx = 8; gx <= 11; gx++) {
          tiles[tileIndex(gx, 8)] = TILE.CRATE;
        }
        // Zone 3 (gx 12..15): Bridge
        for (let gx = 12; gx <= 15; gx++) {
          tiles[tileIndex(gx, 7)] = TILE.BRIDGE;
        }
      },
    });
    const svg = renderCrayonSceneSvg(mixedTerrain);
    assertWellFormedCrayonSvg(svg);
    expect(svg).toContain('data-crayon-part="stage-ribbon"');
  });

  it('renders every stage in the 16-card STARTER_PACK cleanly, deterministically, and pure B&W', () => {
    expect(STARTER_PACK.length).toBe(16);

    for (let i = 0; i < STARTER_PACK.length; i++) {
      const stage = STARTER_PACK[i]!;
      const svgA = renderCrayonSceneSvg(stage);
      const svgB = renderCrayonSceneSvg(stage);

      expect(svgA, `STARTER_PACK[${i}] determinism`).toBe(svgB);
      assertWellFormedCrayonSvg(svgA);

      if (stage.twoPlayer) {
        expect(svgA).toContain('data-crayon-part="frog-p2"');
        expect(svgA).toContain('data-crayon-part="badge-2p"');
      }
      if (stage.themeId === THEME.WINTER) {
        expect(svgA).toContain('data-crayon-part="winter-beanie"');
      }
    }
  });

  it('executes drawCrayonSceneCanvas cleanly on a mock CanvasRenderingContext2D across all themes & STARTER_PACK', () => {
    for (const stage of STARTER_PACK) {
      const rec = createMockCanvas2D();
      expect(() => drawCrayonSceneCanvas(rec.ctx, 10, 20, 494, 510, stage)).not.toThrow();

      expect(rec.counts.fillRect).toBeGreaterThanOrEqual(1);
      expect(rec.counts.beginPath).toBeGreaterThan(15);
      expect(rec.counts.stroke).toBeGreaterThan(15);
      expect(rec.counts.fill).toBeGreaterThan(10);
      expect(rec.counts.setLineDash).toBeGreaterThanOrEqual(2);

      // Strict pure #FFFFFF / #1E293B palette on Canvas2D too
      const allowed = new Set(['#FFFFFF', '#1E293B']);
      for (const f of rec.fillStyles) expect(allowed.has(f)).toBe(true);
      for (const s of rec.strokeStyles) expect(allowed.has(s)).toBe(true);

      if (stage.twoPlayer) {
        expect(rec.texts).toContain('2P');
      }
    }

    // Zero/invalid dimensions safely no-op without throwing
    const recZero = createMockCanvas2D();
    expect(() => drawCrayonSceneCanvas(recZero.ctx, 0, 0, 0, 100, STARTER_PACK[0]!)).not.toThrow();
    expect(recZero.counts.beginPath).toBe(0);
  });

  it('keeps crayonArt.ts strictly pure (zero DOM globals) and print.css free of muddy grayscale filter hack', () => {
    const artSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/qr/crayonArt.ts'), 'utf8');
    expect(artSrc).not.toMatch(/\bdocument\b/);
    expect(artSrc).not.toMatch(/\bwindow\b/);
    expect(artSrc).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(artSrc).not.toMatch(/\bDate\s*\.\s*now\b/);

    const printCss = fs.readFileSync(path.join(ROOT_DIR, 'src/styles/print.css'), 'utf8');
    expect(printCss).not.toContain('grayscale(100%)');
    expect(printCss).toContain('.print-stage-svg');
    expect(printCss).toContain('.is-crayon-outline');
    expect(printCss).toContain('.print-badge-2p');
    expect(printCss).toContain('7.5mm');
  });
});
