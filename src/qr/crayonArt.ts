/**
 * Pure-Vector "Storybook Hero Coloring Diorama" for PaperBoing Crayon Cards.
 *
 * Strictly pure TypeScript: ZERO DOM globals, ZERO external URLs,
 * 100% deterministic from `StageData` (no random or wall-clock calls).
 *
 * Designed specifically for physical 55mm x 85mm home-inkjet wax-crayon coloring:
 * - Pure `#FFFFFF` paper & interior fills on every colorable shape.
 * - Bold closed `#1E293B` rounded outlines (~3.4-4.2px in 320x200 => ~0.55-0.7mm on card).
 * - Zero tiny pebble dots, speckles, or stippling — large open coloring zones.
 * - Shared scene-plan + dual emitters (`renderCrayonSceneSvg` & `drawCrayonSceneCanvas`)
 *   so modal preview, `@media print`, and PNG export match 1:1.
 */

import {
  ACTOR,
  GRID_H,
  RULE_TRIGGER,
  THEME,
  TILE,
  tileIndex,
  type StageData,
  type ThemeId,
} from '../core/types';

const SCENE_W = 320;
const SCENE_H = 200;
const PAPER = '#FFFFFF' as const;
const INK = '#1E293B' as const;

type ColorToken = typeof PAPER | typeof INK | 'none';

type PathCmd =
  | { op: 'M'; x: number; y: number }
  | { op: 'L'; x: number; y: number }
  | { op: 'Q'; cx: number; cy: number; x: number; y: number }
  | { op: 'C'; c1x: number; c1y: number; c2x: number; c2y: number; x: number; y: number }
  | { op: 'Z' };

interface DrawStyle {
  fill?: ColorToken;
  stroke?: ColorToken;
  strokeWidth?: number;
  dash?: readonly [number, number];
}

interface CrayonBackend {
  beginGroup(attrs: Record<string, string>): void;
  endGroup(): void;
  rect(x: number, y: number, w: number, h: number, r: number, style: DrawStyle): void;
  circle(cx: number, cy: number, r: number, style: DrawStyle): void;
  ellipse(cx: number, cy: number, rx: number, ry: number, rotDeg: number, style: DrawStyle): void;
  line(x1: number, y1: number, x2: number, y2: number, style: DrawStyle): void;
  polygon(points: ReadonlyArray<readonly [number, number]>, style: DrawStyle): void;
  path(cmds: readonly PathCmd[], style: DrawStyle): void;
  text(x: number, y: number, label: string, fontSize: number): void;
}

type PropKind = 'crown' | 'spring' | 'portal' | 'chili' | 'switchGate' | 'critter' | 'star';
type ZoneKind = 'ground' | 'ice' | 'crate' | 'bridge' | 'gap';

interface TerrainZone {
  kind: ZoneKind;
  topY: number;
  hasSpikes: boolean;
}

interface CrayonScenePlan {
  themeId: ThemeId;
  twoPlayer: boolean;
  isWinter: boolean;
  starPips: number;
  crownLocked: boolean;
  primaryProp: PropKind;
  secondaryProp: PropKind | null;
  zones: readonly [TerrainZone, TerrainZone, TerrainZone, TerrainZone];
}

function fmt(v: number): string {
  const rounded = Math.round(v * 10) / 10;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function styleToSvgAttrs(style: DrawStyle): string {
  const fill = style.fill ?? 'none';
  const stroke = style.stroke ?? 'none';
  let out = ` fill="${fill}"`;
  if (stroke !== 'none') {
    out += ` stroke="${stroke}"`;
    if (style.strokeWidth !== undefined) {
      out += ` stroke-width="${fmt(style.strokeWidth)}"`;
    }
    out += ' stroke-linecap="round" stroke-linejoin="round"';
    if (style.dash) {
      out += ` stroke-dasharray="${fmt(style.dash[0])} ${fmt(style.dash[1])}"`;
    }
  }
  return out;
}

function createSvgBackend(): { backend: CrayonBackend; finish: () => string } {
  const parts: string[] = [];

  const backend: CrayonBackend = {
    beginGroup(attrs) {
      let open = '<g';
      for (const [k, v] of Object.entries(attrs)) {
        open += ` ${k}="${escapeXml(v)}"`;
      }
      open += '>';
      parts.push(open);
    },
    endGroup() {
      parts.push('</g>');
    },
    rect(x, y, w, h, r, style) {
      const rxAttr = r > 0 ? ` rx="${fmt(r)}" ry="${fmt(r)}"` : '';
      parts.push(
        `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}"${rxAttr}${styleToSvgAttrs(style)}/>`,
      );
    },
    circle(cx, cy, r, style) {
      parts.push(
        `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r)}"${styleToSvgAttrs(style)}/>`,
      );
    },
    ellipse(cx, cy, rx, ry, rotDeg, style) {
      const transform =
        rotDeg !== 0 ? ` transform="rotate(${fmt(rotDeg)} ${fmt(cx)} ${fmt(cy)})"` : '';
      parts.push(
        `<ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(rx)}" ry="${fmt(ry)}"${transform}${styleToSvgAttrs(style)}/>`,
      );
    },
    line(x1, y1, x2, y2, style) {
      parts.push(
        `<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}"${styleToSvgAttrs(style)}/>`,
      );
    },
    polygon(points, style) {
      const pts = points.map(([px, py]) => `${fmt(px)},${fmt(py)}`).join(' ');
      parts.push(`<polygon points="${pts}"${styleToSvgAttrs(style)}/>`);
    },
    path(cmds, style) {
      const d = cmds
        .map((c) => {
          switch (c.op) {
            case 'M':
              return `M${fmt(c.x)} ${fmt(c.y)}`;
            case 'L':
              return `L${fmt(c.x)} ${fmt(c.y)}`;
            case 'Q':
              return `Q${fmt(c.cx)} ${fmt(c.cy)} ${fmt(c.x)} ${fmt(c.y)}`;
            case 'C':
              return `C${fmt(c.c1x)} ${fmt(c.c1y)} ${fmt(c.c2x)} ${fmt(c.c2y)} ${fmt(c.x)} ${fmt(c.y)}`;
            case 'Z':
              return 'Z';
          }
        })
        .join(' ');
      parts.push(`<path d="${d}"${styleToSvgAttrs(style)}/>`);
    },
    text(x, y, label, fontSize) {
      parts.push(
        `<text x="${fmt(x)}" y="${fmt(y)}" fill="${INK}" font-family="ui-rounded, system-ui, sans-serif" font-size="${fmt(fontSize)}" font-weight="900" text-anchor="middle" dominant-baseline="central">${escapeXml(label)}</text>`,
      );
    },
  };

  return {
    backend,
    finish: () =>
      `<svg class="crayon-scene-svg" viewBox="0 0 ${SCENE_W} ${SCENE_H}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${parts.join('')}</svg>`,
  };
}

function applyCanvasStyle(ctx: CanvasRenderingContext2D, style: DrawStyle): void {
  const fill = style.fill ?? 'none';
  const stroke = style.stroke ?? 'none';

  if (fill !== 'none') {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke !== 'none') {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = style.strokeWidth ?? 3.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (typeof ctx.setLineDash === 'function') {
      ctx.setLineDash(style.dash ? [style.dash[0], style.dash[1]] : []);
    }
    ctx.stroke();
    if (style.dash && typeof ctx.setLineDash === 'function') {
      ctx.setLineDash([]);
    }
  }
}

function createCanvasBackend(ctx: CanvasRenderingContext2D): CrayonBackend {
  return {
    beginGroup() {
      // No-op on Canvas2D
    },
    endGroup() {
      // No-op on Canvas2D
    },
    rect(x, y, w, h, r, style) {
      const radius = Math.max(0, Math.min(r, w / 2, h / 2));
      ctx.beginPath();
      if (radius <= 0) {
        ctx.moveTo(x, y);
        ctx.lineTo(x + w, y);
        ctx.lineTo(x + w, y + h);
        ctx.lineTo(x, y + h);
        ctx.closePath();
      } else {
        ctx.moveTo(x + radius, y);
        ctx.lineTo(x + w - radius, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
        ctx.lineTo(x + w, y + h - radius);
        ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
        ctx.lineTo(x + radius, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
        ctx.lineTo(x, y + radius);
        ctx.quadraticCurveTo(x, y, x + radius, y);
        ctx.closePath();
      }
      applyCanvasStyle(ctx, style);
    },
    circle(cx, cy, r, style) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.closePath();
      applyCanvasStyle(ctx, style);
    },
    ellipse(cx, cy, rx, ry, rotDeg, style) {
      ctx.save();
      ctx.translate(cx, cy);
      if (rotDeg !== 0) {
        ctx.rotate((rotDeg * Math.PI) / 180);
      }
      ctx.scale(rx, ry);
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.closePath();
      ctx.restore();
      applyCanvasStyle(ctx, style);
    },
    line(x1, y1, x2, y2, style) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      applyCanvasStyle(ctx, style);
    },
    polygon(points, style) {
      if (points.length === 0) return;
      ctx.beginPath();
      for (let i = 0; i < points.length; i++) {
        const [px, py] = points[i]!;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      applyCanvasStyle(ctx, style);
    },
    path(cmds, style) {
      ctx.beginPath();
      for (const c of cmds) {
        switch (c.op) {
          case 'M':
            ctx.moveTo(c.x, c.y);
            break;
          case 'L':
            ctx.lineTo(c.x, c.y);
            break;
          case 'Q':
            ctx.quadraticCurveTo(c.cx, c.cy, c.x, c.y);
            break;
          case 'C':
            ctx.bezierCurveTo(c.c1x, c.c1y, c.c2x, c.c2y, c.x, c.y);
            break;
          case 'Z':
            ctx.closePath();
            break;
        }
      }
      applyCanvasStyle(ctx, style);
    },
    text(x, y, label, fontSize) {
      ctx.save();
      ctx.fillStyle = INK;
      ctx.font = `900 ${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y + 0.5);
      ctx.restore();
    },
  };
}

// ---------------------------------------------------------------------------
// Deterministic Scene-Plan Analyzer (from StageData)
// ---------------------------------------------------------------------------

function normalizeTheme(themeId: number): ThemeId {
  if (
    themeId === THEME.MEADOW ||
    themeId === THEME.SUNSET ||
    themeId === THEME.NIGHT ||
    themeId === THEME.CANDY ||
    themeId === THEME.WINTER
  ) {
    return themeId;
  }
  return THEME.MEADOW;
}

function analyzeTerrainZones(tiles: Uint8Array): readonly [TerrainZone, TerrainZone, TerrainZone, TerrainZone] {
  const result: TerrainZone[] = [];

  for (let z = 0; z < 4; z++) {
    const gxStart = z * 4;
    const gxEnd = gxStart + 3;
    let groundCount = 0;
    let iceCount = 0;
    let crateCount = 0;
    let bridgeCount = 0;
    let spikeCount = 0;
    let topRowSum = 0;
    let topRowCols = 0;

    for (let gx = gxStart; gx <= gxEnd; gx++) {
      let colTop = -1;
      for (let gy = 4; gy < GRID_H; gy++) {
        const tile = tiles[tileIndex(gx, gy)] ?? TILE.EMPTY;
        if (tile === TILE.SPIKE) {
          spikeCount++;
          continue;
        }
        if (tile === TILE.EMPTY) continue;

        if (colTop === -1 && gy >= 5) {
          colTop = gy;
        }
        if (tile === TILE.ICE) {
          iceCount++;
        } else if (tile === TILE.CRATE) {
          crateCount++;
        } else if (tile === TILE.BRIDGE) {
          bridgeCount++;
        } else if (
          tile === TILE.GRASS ||
          tile === TILE.DIRT ||
          tile === TILE.MOVER_H ||
          tile === TILE.MOVER_V
        ) {
          groundCount++;
        }
      }
      if (colTop !== -1) {
        topRowSum += colTop;
        topRowCols++;
      }
    }

    const totalSolid = groundCount + iceCount + crateCount + bridgeCount;
    let kind: ZoneKind;
    if (totalSolid === 0) {
      kind = 'gap';
    } else if (iceCount >= 2 && iceCount >= crateCount && iceCount >= bridgeCount) {
      kind = 'ice';
    } else if (crateCount >= 2 && crateCount >= groundCount) {
      kind = 'crate';
    } else if (bridgeCount >= 2 && groundCount === 0) {
      kind = 'bridge';
    } else if (iceCount > 0 && groundCount === 0) {
      kind = 'ice';
    } else if (crateCount > 0 && groundCount === 0) {
      kind = 'crate';
    } else {
      kind = 'ground';
    }

    const avgRow = topRowCols > 0 ? topRowSum / topRowCols : 8;
    // Map stage row (5..9) cleanly into diorama ribbon topY (156..168)
    const clampedRow = Math.max(5, Math.min(9, avgRow));
    const topY = Math.round(156 + ((clampedRow - 5) / 4) * 12);

    result.push({
      kind,
      topY,
      hasSpikes: spikeCount >= 2,
    });
  }

  return [result[0]!, result[1]!, result[2]!, result[3]!];
}

function buildCrayonScenePlan(stage: StageData): CrayonScenePlan {
  const themeId = normalizeTheme(stage.themeId);
  const twoPlayer = Boolean(stage.twoPlayer);
  const isWinter = themeId === THEME.WINTER;

  const actorCounts = new Map<number, number>();
  let crownLockedParam = false;
  for (const a of stage.actors) {
    actorCounts.set(a.kind, (actorCounts.get(a.kind) ?? 0) + 1);
    if (a.kind === ACTOR.CROWN && (a.param & 1) !== 0) {
      crownLockedParam = true;
    }
  }

  const enabledTriggers = new Set<number>();
  for (const r of stage.rules) {
    if (r.enabled) {
      enabledTriggers.add(r.trigger);
    }
  }

  const starCount = actorCounts.get(ACTOR.STAR) ?? 0;
  const starPips = Math.min(5, starCount);
  const crownLocked = crownLockedParam || enabledTriggers.has(RULE_TRIGGER.ALL_STARS);

  // Pick up to 2 signature props actually present in stage.actors / stage.rules
  const props: PropKind[] = [];
  const hasActor = (k: number): boolean => (actorCounts.get(k) ?? 0) > 0;
  const hasTrigger = (tr: number): boolean => enabledTriggers.has(tr);

  if (hasActor(ACTOR.CROWN) || hasTrigger(RULE_TRIGGER.CROWN)) {
    props.push('crown');
  }
  if (hasActor(ACTOR.SPRING) || hasTrigger(RULE_TRIGGER.SPRING)) {
    props.push('spring');
  }
  if (hasActor(ACTOR.PORTAL_A) || hasActor(ACTOR.PORTAL_B) || hasTrigger(RULE_TRIGGER.PORTAL)) {
    props.push('portal');
  }
  if (hasActor(ACTOR.CHILI) || hasTrigger(RULE_TRIGGER.CHILI)) {
    props.push('chili');
  }
  if (hasActor(ACTOR.SWITCH) || hasActor(ACTOR.GATE) || hasTrigger(RULE_TRIGGER.SWITCH)) {
    props.push('switchGate');
  }
  if (hasActor(ACTOR.CRITTER) || hasTrigger(RULE_TRIGGER.CRITTER)) {
    props.push('critter');
  }
  if (props.length === 0 && (hasActor(ACTOR.STAR) || hasTrigger(RULE_TRIGGER.STAR))) {
    props.push('star');
  }
  if (props.length === 0) {
    props.push('star');
  }

  return {
    themeId,
    twoPlayer,
    isWinter,
    starPips,
    crownLocked,
    primaryProp: props[0]!,
    secondaryProp: props[1] ?? null,
    zones: analyzeTerrainZones(stage.tiles),
  };
}

// ---------------------------------------------------------------------------
// Geometry Helpers (Star, Cloud, Snowflake, Pine Tree)
// ---------------------------------------------------------------------------

function makeStarPoints(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  pointsCount = 5,
): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  const total = pointsCount * 2;
  for (let i = 0; i < total; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / pointsCount;
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
  }
  return pts;
}

function drawPuffyCloud(
  b: CrayonBackend,
  cx: number,
  cy: number,
  w: number,
  h: number,
  strokeWidth = 3.4,
): void {
  const hw = w / 2;
  const hh = h / 2;
  const cmds: PathCmd[] = [
    { op: 'M', x: cx - hw * 0.68, y: cy + hh },
    {
      op: 'C',
      c1x: cx - hw * 1.05,
      c1y: cy + hh,
      c2x: cx - hw * 1.05,
      c2y: cy - hh * 0.12,
      x: cx - hw * 0.62,
      y: cy - hh * 0.2,
    },
    {
      op: 'C',
      c1x: cx - hw * 0.56,
      c1y: cy - hh * 1.05,
      c2x: cx + hw * 0.08,
      c2y: cy - hh * 1.25,
      x: cx + hw * 0.24,
      y: cy - hh * 0.62,
    },
    {
      op: 'C',
      c1x: cx + hw * 0.62,
      c1y: cy - hh * 0.92,
      c2x: cx + hw * 0.98,
      c2y: cy - hh * 0.3,
      x: cx + hw * 0.78,
      y: cy + hh * 0.08,
    },
    {
      op: 'C',
      c1x: cx + hw * 1.04,
      c1y: cy + hh * 0.32,
      c2x: cx + hw * 0.96,
      c2y: cy + hh,
      x: cx + hw * 0.62,
      y: cy + hh,
    },
    { op: 'Z' },
  ];
  b.path(cmds, { fill: PAPER, stroke: INK, strokeWidth });
}

function drawOutlineSnowflake(b: CrayonBackend, cx: number, cy: number, r: number): void {
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3;
    const dx = Math.cos(a) * r;
    const dy = Math.sin(a) * r;
    b.line(cx - dx, cy - dy, cx + dx, cy + dy, { stroke: INK, strokeWidth: 2.8 });
    // Tiny V-tips at both ends for crisp snowflake silhouette
    for (const dir of [-1, 1] as const) {
      const bx = cx + dir * Math.cos(a) * (r * 0.66);
      const by = cy + dir * Math.sin(a) * (r * 0.66);
      for (const side of [-0.65, 0.65] as const) {
        const tx = bx + dir * Math.cos(a + side) * (r * 0.34);
        const ty = by + dir * Math.sin(a + side) * (r * 0.34);
        b.line(bx, by, tx, ty, { stroke: INK, strokeWidth: 2.2 });
      }
    }
  }
  b.circle(cx, cy, r * 0.24, { fill: PAPER, stroke: INK, strokeWidth: 2.2 });
}

function drawOutlinePineTree(
  b: CrayonBackend,
  cx: number,
  baseY: number,
  w: number,
  h: number,
): void {
  // Trunk
  b.rect(cx - w * 0.14, baseY - h * 0.22, w * 0.28, h * 0.24, 2, {
    fill: PAPER,
    stroke: INK,
    strokeWidth: 3.0,
  });
  // Lower bough tier
  b.polygon(
    [
      [cx, baseY - h * 0.72],
      [cx + w * 0.52, baseY - h * 0.18],
      [cx - w * 0.52, baseY - h * 0.18],
    ],
    { fill: PAPER, stroke: INK, strokeWidth: 3.2 },
  );
  // Upper bough tier
  b.polygon(
    [
      [cx, baseY - h],
      [cx + w * 0.38, baseY - h * 0.48],
      [cx - w * 0.38, baseY - h * 0.48],
    ],
    { fill: PAPER, stroke: INK, strokeWidth: 3.2 },
  );
}

// ---------------------------------------------------------------------------
// Layer 1: Theme Sky (y = 0..62)
// ---------------------------------------------------------------------------

function drawThemeSky(b: CrayonBackend, plan: CrayonScenePlan): void {
  b.beginGroup({ 'data-crayon-part': `sky-theme-${plan.themeId}` });

  switch (plan.themeId) {
    case THEME.MEADOW: {
      // Big beamed Sun in upper-right
      const sx = 276;
      const sy = 31;
      const sr = 14.5;
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        b.line(
          sx + Math.cos(a) * (sr + 5),
          sy + Math.sin(a) * (sr + 5),
          sx + Math.cos(a) * (sr + 11.5),
          sy + Math.sin(a) * (sr + 11.5),
          { stroke: INK, strokeWidth: 3.2 },
        );
      }
      b.circle(sx, sy, sr, { fill: PAPER, stroke: INK, strokeWidth: 3.6 });

      // Two big puffy clouds (clear of top-left 2P badge)
      drawPuffyCloud(b, 98, 27, 72, 24, 3.4);
      drawPuffyCloud(b, 188, 23, 56, 20, 3.4);
      break;
    }

    case THEME.SUNSET: {
      // Calm puffy sunset cloud on left-center
      drawPuffyCloud(b, 114, 26, 80, 24, 3.4);

      // Giant striped half-Sun rising/setting at upper-right
      const cx = 258;
      const cy = 53;
      const r = 32;
      // 5 radiating sunrays
      for (const deg of [-152, -121, -90, -59, -28] as const) {
        const a = (deg * Math.PI) / 180;
        b.line(
          cx + Math.cos(a) * (r + 5),
          cy + Math.sin(a) * (r + 5),
          cx + Math.cos(a) * (r + 12.5),
          cy + Math.sin(a) * (r + 12.5),
          { stroke: INK, strokeWidth: 3.2 },
        );
      }
      // Half-Sun dome (closed semicircle using 2 cubic bezier quadrants)
      const k = 0.5523 * r;
      b.path(
        [
          { op: 'M', x: cx - r, y: cy },
          { op: 'C', c1x: cx - r, c1y: cy - k, c2x: cx - k, c2y: cy - r, x: cx, y: cy - r },
          { op: 'C', c1x: cx + k, c1y: cy - r, c2x: cx + r, c2y: cy - k, x: cx + r, y: cy },
          { op: 'Z' },
        ],
        { fill: PAPER, stroke: INK, strokeWidth: 3.6 },
      );
      // 2 horizontal colorable sunset stripes inside the dome
      for (const dy of [11, 21] as const) {
        const dx = Math.sqrt(Math.max(0, r * r - dy * dy)) - 1.5;
        b.line(cx - dx, cy - dy, cx + dx, cy - dy, { stroke: INK, strokeWidth: 2.8 });
      }
      break;
    }

    case THEME.NIGHT: {
      // Big chunky Crescent Moon on upper-right
      const mx = 274;
      const my = 31;
      b.path(
        [
          { op: 'M', x: mx + 9, y: my - 19 },
          { op: 'C', c1x: mx - 12, c1y: my - 21, c2x: mx - 24, c2y: my - 2, x: mx - 14, y: my + 14 },
          { op: 'C', c1x: mx - 6, c1y: my + 24, c2x: mx + 12, c2y: my + 23, x: mx + 18, y: my + 12 },
          { op: 'C', c1x: mx + 5, c1y: my + 15, c2x: mx - 6, c2y: my + 6, x: mx - 4, y: my - 6 },
          { op: 'C', c1x: mx - 2, c1y: my - 13, c2x: mx + 3, c2y: my - 17, x: mx + 9, y: my - 19 },
          { op: 'Z' },
        ],
        { fill: PAPER, stroke: INK, strokeWidth: 3.6 },
      );

      // 3 chunky hollow 5-point stars
      b.polygon(makeStarPoints(90, 24, 12.5, 5.6), { fill: PAPER, stroke: INK, strokeWidth: 3.2 });
      b.polygon(makeStarPoints(154, 19, 10.5, 4.8), { fill: PAPER, stroke: INK, strokeWidth: 3.2 });
      b.polygon(makeStarPoints(212, 32, 12, 5.4), { fill: PAPER, stroke: INK, strokeWidth: 3.2 });
      break;
    }

    case THEME.CANDY: {
      // Wide triple-band colorable Rainbow Arch
      const archBands: ReadonlyArray<{ rxOut: number; ryOut: number; rxIn: number; ryIn: number }> = [
        { rxOut: 88, ryOut: 40, rxIn: 76, ryIn: 32 },
        { rxOut: 76, ryOut: 32, rxIn: 64, ryIn: 24 },
        { rxOut: 64, ryOut: 24, rxIn: 52, ryIn: 16 },
      ];
      const rcx = 160;
      const rby = 48;
      for (const band of archBands) {
        const kxOut = band.rxOut * 0.5523;
        const kyOut = band.ryOut * 0.5523;
        const kxIn = band.rxIn * 0.5523;
        const kyIn = band.ryIn * 0.5523;
        b.path(
          [
            { op: 'M', x: rcx - band.rxOut, y: rby },
            {
              op: 'C',
              c1x: rcx - band.rxOut,
              c1y: rby - kyOut,
              c2x: rcx - kxOut,
              c2y: rby - band.ryOut,
              x: rcx,
              y: rby - band.ryOut,
            },
            {
              op: 'C',
              c1x: rcx + kxOut,
              c1y: rby - band.ryOut,
              c2x: rcx + band.rxOut,
              c2y: rby - kyOut,
              x: rcx + band.rxOut,
              y: rby,
            },
            { op: 'L', x: rcx + band.rxIn, y: rby },
            {
              op: 'C',
              c1x: rcx + band.rxIn,
              c1y: rby - kyIn,
              c2x: rcx + kxIn,
              c2y: rby - band.ryIn,
              x: rcx,
              y: rby - band.ryIn,
            },
            {
              op: 'C',
              c1x: rcx - kxIn,
              c1y: rby - band.ryIn,
              c2x: rcx - band.rxIn,
              c2y: rby - kyIn,
              x: rcx - band.rxIn,
              y: rby,
            },
            { op: 'Z' },
          ],
          { fill: PAPER, stroke: INK, strokeWidth: 3.4 },
        );
      }
      // Fluffy clouds anchoring both ends of the rainbow
      drawPuffyCloud(b, 82, 44, 48, 19, 3.4);
      drawPuffyCloud(b, 238, 44, 48, 19, 3.4);
      break;
    }

    case THEME.WINTER: {
      // Puffy clouds
      drawPuffyCloud(b, 96, 22, 62, 20, 3.4);
      drawPuffyCloud(b, 224, 22, 60, 20, 3.4);

      // 3 crisp outline snowflakes
      drawOutlineSnowflake(b, 160, 22, 10.5);
      drawOutlineSnowflake(b, 284, 26, 10.5);
      drawOutlineSnowflake(b, 192, 42, 8.5);

      // 2 outline pine trees on the horizon flanks
      drawOutlinePineTree(b, 20, 162, 26, 38);
      drawOutlinePineTree(b, 298, 162, 28, 42);
      break;
    }
  }

  b.endGroup();
}

// ---------------------------------------------------------------------------
// Layer 2: Chunky 4-Zone Stage Ribbon (y = 156..200)
// ---------------------------------------------------------------------------

function drawStageRibbon(b: CrayonBackend, plan: CrayonScenePlan): void {
  b.beginGroup({ 'data-crayon-part': 'stage-ribbon' });

  const startX = 6;
  const zoneW = 77; // 4 * 77 = 308 -> x = 6..314
  const bottomY = 196;

  for (let i = 0; i < 4; i++) {
    const zone = plan.zones[i]!;
    const x0 = startX + i * zoneW;
    const x1 = x0 + zoneW;
    const topY = zone.topY;

    if (zone.kind === 'gap') {
      // Dramatic U-shaped jump-gap valley rim
      b.path(
        [
          { op: 'M', x: x0 + 2, y: topY + 14 },
          { op: 'Q', cx: x0 + zoneW * 0.5, cy: bottomY + 3, x: x1 - 2, y: topY + 14 },
        ],
        { fill: 'none', stroke: INK, strokeWidth: 3.4 },
      );

      // Large friendly cartoon spike triangles if this gap has spikes
      if (zone.hasSpikes) {
        for (let s = 0; s < 3; s++) {
          const sx = x0 + 16 + s * 22;
          b.polygon(
            [
              [sx - 9, bottomY - 2],
              [sx, bottomY - 18],
              [sx + 9, bottomY - 2],
            ],
            { fill: PAPER, stroke: INK, strokeWidth: 3.2 },
          );
        }
      }
      continue;
    }

    if (zone.kind === 'ice') {
      // Faceted crystal ice slab (big clean colorable block)
      const pad = 2;
      const w = zoneW - pad * 2;
      const h = bottomY - topY;
      b.rect(x0 + pad, topY, w, h, 7, { fill: PAPER, stroke: INK, strokeWidth: 3.6 });
      // Crisp top frost rim
      b.line(x0 + pad + 4, topY + 10, x0 + pad + w - 4, topY + 10, {
        stroke: INK,
        strokeWidth: 2.8,
      });
      // 2 bold diagonal crystal facet lines
      b.line(x0 + 18, topY + 14, x0 + 10, bottomY - 5, { stroke: INK, strokeWidth: 2.8 });
      b.line(x0 + 52, topY + 14, x0 + 42, bottomY - 5, { stroke: INK, strokeWidth: 2.8 });
      continue;
    }

    if (zone.kind === 'crate') {
      // Two chunky wooden toy crates side-by-side
      const crateH = Math.min(34, bottomY - topY);
      const crateY = bottomY - crateH;
      for (let c = 0; c < 2; c++) {
        const cx0 = x0 + 3 + c * 36;
        const cw = 34;
        b.rect(cx0, crateY, cw, crateH, 5, { fill: PAPER, stroke: INK, strokeWidth: 3.4 });
        b.rect(cx0 + 6, crateY + 6, cw - 12, crateH - 12, 2, {
          fill: PAPER,
          stroke: INK,
          strokeWidth: 2.4,
        });
        b.line(cx0 + 7, crateY + crateH - 7, cx0 + cw - 7, crateY + 7, {
          stroke: INK,
          strokeWidth: 2.6,
        });
      }
      continue;
    }

    if (zone.kind === 'bridge') {
      // Chunky wooden plank bridge with 2 support posts
      const deckH = 11;
      b.rect(x0 + 10, topY + deckH - 2, 9, bottomY - (topY + deckH) + 2, 2.5, {
        fill: PAPER,
        stroke: INK,
        strokeWidth: 3.2,
      });
      b.rect(x1 - 19, topY + deckH - 2, 9, bottomY - (topY + deckH) + 2, 2.5, {
        fill: PAPER,
        stroke: INK,
        strokeWidth: 3.2,
      });
      b.rect(x0 + 2, topY, zoneW - 4, deckH, 4.5, {
        fill: PAPER,
        stroke: INK,
        strokeWidth: 3.4,
      });
      b.line(x0 + zoneW * 0.5, topY + 1, x0 + zoneW * 0.5, topY + deckH - 1, {
        stroke: INK,
        strokeWidth: 2.6,
      });
      continue;
    }

    // Default: Rounded storybook grass-top hill block (ZERO pebble dots!)
    const pad = 2;
    const bx = x0 + pad;
    const bw = zoneW - pad * 2;
    const bh = bottomY - topY;
    b.rect(bx, topY, bw, bh, 9, { fill: PAPER, stroke: INK, strokeWidth: 3.6 });
    // Smooth wavy grass-cap divider separating green top from brown earth
    const lipY = topY + 12;
    b.path(
      [
        { op: 'M', x: bx + 1.5, y: lipY },
        { op: 'Q', cx: bx + bw * 0.25, cy: lipY + 4.5, x: bx + bw * 0.5, y: lipY },
        { op: 'Q', cx: bx + bw * 0.75, cy: lipY - 3.5, x: bx + bw - 1.5, y: lipY },
      ],
      { fill: 'none', stroke: INK, strokeWidth: 3.0 },
    );
  }

  b.endGroup();
}

// ---------------------------------------------------------------------------
// Layer 3: Dotted Parabolic Bounce Arc & Hollow Star Pips
// ---------------------------------------------------------------------------

function drawBounceArcAndStars(b: CrayonBackend, plan: CrayonScenePlan): void {
  // Dotted parabolic bounce arc leading from frog(s) to primary prop
  const startX = plan.twoPlayer ? 148 : 122;
  const startY = plan.twoPlayer ? 92 : 88;
  const ctrlX = 186;
  const ctrlY = 58;
  const endX = 224;
  const endY = 86;

  b.beginGroup({ 'data-crayon-part': 'bounce-arc' });
  b.path(
    [
      { op: 'M', x: startX, y: startY },
      { op: 'Q', cx: ctrlX, cy: ctrlY, x: endX, y: endY },
    ],
    { fill: 'none', stroke: INK, strokeWidth: 3.2, dash: [5, 7] },
  );
  b.endGroup();

  // Hollow collectible star pips matching ACTOR.STAR count (capped at 5)
  if (plan.starPips > 0) {
    b.beginGroup({ 'data-crayon-part': 'star-pips', 'data-star-count': String(plan.starPips) });
    const count = plan.starPips;
    const spacing = 21;
    const centerX = 176;
    const startPipX = centerX - ((count - 1) * spacing) / 2;
    for (let i = 0; i < count; i++) {
      const sx = startPipX + i * spacing;
      const offsetNorm = count > 1 ? (i / (count - 1)) * 2 - 1 : 0; // -1..1
      const sy = 56 + offsetNorm * offsetNorm * 6;
      b.polygon(makeStarPoints(sx, sy, 8.8, 4.1), {
        fill: PAPER,
        stroke: INK,
        strokeWidth: 2.6,
      });
    }
    b.endGroup();
  }
}

// ---------------------------------------------------------------------------
// Layer 4: Signature Props (Large 66-92px Colorable Toy Objects)
// ---------------------------------------------------------------------------

function drawCrownProp(
  b: CrayonBackend,
  cx: number,
  cy: number,
  scale: number,
  locked: boolean,
): void {
  const tx = (x: number): number => cx + x * scale;
  const ty = (y: number): number => cy + y * scale;
  const sw = 3.6;

  b.beginGroup({ 'data-crayon-prop': 'crown' });
  // Crown main silhouette
  b.path(
    [
      { op: 'M', x: tx(-30), y: ty(22) },
      { op: 'L', x: tx(-35), y: ty(-14) },
      { op: 'L', x: tx(-14), y: ty(0) },
      { op: 'L', x: tx(0), y: ty(-25) },
      { op: 'L', x: tx(14), y: ty(0) },
      { op: 'L', x: tx(35), y: ty(-14) },
      { op: 'L', x: tx(30), y: ty(22) },
      { op: 'Q', cx: tx(0), cy: ty(26), x: tx(-30), y: ty(22) },
      { op: 'Z' },
    ],
    { fill: PAPER, stroke: INK, strokeWidth: sw },
  );
  // Base rim band
  b.line(tx(-29), ty(14), tx(29), ty(14), { stroke: INK, strokeWidth: 2.8 });
  // 3 top baubles
  b.circle(tx(-35), ty(-16), 5.5 * scale, { fill: PAPER, stroke: INK, strokeWidth: 3.2 });
  b.circle(tx(0), ty(-28), 6.5 * scale, { fill: PAPER, stroke: INK, strokeWidth: 3.2 });
  b.circle(tx(35), ty(-16), 5.5 * scale, { fill: PAPER, stroke: INK, strokeWidth: 3.2 });
  // Center diamond + side round gems (all hollow white to color!)
  b.polygon(
    [
      [tx(0), ty(-3)],
      [tx(8), ty(5)],
      [tx(0), ty(12)],
      [tx(-8), ty(5)],
    ],
    { fill: PAPER, stroke: INK, strokeWidth: 2.6 },
  );
  b.circle(tx(-17), ty(6), 4.8 * scale, { fill: PAPER, stroke: INK, strokeWidth: 2.6 });
  b.circle(tx(17), ty(6), 4.8 * scale, { fill: PAPER, stroke: INK, strokeWidth: 2.6 });

  if (locked) {
    b.beginGroup({ 'data-crayon-part': 'crown-padlock' });
    const lx = tx(24);
    const ly = ty(18);
    // Clean white halo behind padlock so it reads crisply over the crown edge
    b.circle(lx, ly, 16 * scale, { fill: PAPER, stroke: INK, strokeWidth: 2.6 });
    // Padlock shackle arch
    b.path(
      [
        { op: 'M', x: lx - 5.5 * scale, y: ly - 1 * scale },
        { op: 'L', x: lx - 5.5 * scale, y: ly - 6 * scale },
        {
          op: 'C',
          c1x: lx - 5.5 * scale,
          c1y: ly - 12 * scale,
          c2x: lx + 5.5 * scale,
          c2y: ly - 12 * scale,
          x: lx + 5.5 * scale,
          y: ly - 6 * scale,
        },
        { op: 'L', x: lx + 5.5 * scale, y: ly - 1 * scale },
      ],
      { fill: 'none', stroke: INK, strokeWidth: 3.2 },
    );
    // Padlock body
    b.rect(lx - 9.5 * scale, ly - 1.5 * scale, 19 * scale, 14 * scale, 3.5 * scale, {
      fill: PAPER,
      stroke: INK,
      strokeWidth: 3.0,
    });
    // Keyhole
    b.circle(lx, ly + 4.5 * scale, 2.3 * scale, { fill: INK });
    b.line(lx, ly + 5.5 * scale, lx, ly + 9 * scale, { stroke: INK, strokeWidth: 2.4 });
    b.endGroup();
  }

  b.endGroup();
}

function drawSpringProp(b: CrayonBackend, cx: number, cy: number, scale: number): void {
  const tx = (x: number): number => cx + x * scale;
  const ty = (y: number): number => cy + y * scale;

  b.beginGroup({ 'data-crayon-prop': 'spring' });
  // Bold spring zigzag coil
  b.path(
    [
      { op: 'M', x: tx(-15), y: ty(-11) },
      { op: 'L', x: tx(15), y: ty(-2) },
      { op: 'L', x: tx(-15), y: ty(8) },
      { op: 'L', x: tx(15), y: ty(17) },
      { op: 'L', x: tx(-13), y: ty(23) },
    ],
    { fill: 'none', stroke: INK, strokeWidth: 4.0 },
  );
  // Chunky top red-pad bumper
  b.rect(tx(-28), ty(-26), 56 * scale, 16 * scale, 8 * scale, {
    fill: PAPER,
    stroke: INK,
    strokeWidth: 3.6,
  });
  // Upward bounce chevron on top bumper
  b.path(
    [
      { op: 'M', x: tx(-7), y: ty(-15) },
      { op: 'L', x: tx(0), y: ty(-21) },
      { op: 'L', x: tx(7), y: ty(-15) },
    ],
    { fill: 'none', stroke: INK, strokeWidth: 2.8 },
  );
  // Solid base plate
  b.rect(tx(-24), ty(20), 48 * scale, 11 * scale, 5 * scale, {
    fill: PAPER,
    stroke: INK,
    strokeWidth: 3.6,
  });
  b.endGroup();
}

function drawPortalProp(b: CrayonBackend, cx: number, cy: number, scale: number): void {
  b.beginGroup({ 'data-crayon-prop': 'portal' });
  // 3 concentric oval rings (large colorable bands!)
  b.ellipse(cx, cy, 24 * scale, 33 * scale, 0, { fill: PAPER, stroke: INK, strokeWidth: 3.6 });
  b.ellipse(cx, cy, 16 * scale, 23 * scale, 0, { fill: PAPER, stroke: INK, strokeWidth: 3.0 });
  b.ellipse(cx, cy, 8.5 * scale, 13 * scale, 0, { fill: PAPER, stroke: INK, strokeWidth: 2.6 });
  // Two 4-point sparkles around portal rim
  b.polygon(makeStarPoints(cx + 24 * scale, cy - 24 * scale, 7 * scale, 2.6 * scale, 4), {
    fill: PAPER,
    stroke: INK,
    strokeWidth: 2.4,
  });
  b.polygon(makeStarPoints(cx - 24 * scale, cy + 20 * scale, 6 * scale, 2.2 * scale, 4), {
    fill: PAPER,
    stroke: INK,
    strokeWidth: 2.4,
  });
  b.endGroup();
}

function drawChiliProp(b: CrayonBackend, cx: number, cy: number, scale: number): void {
  const tx = (x: number): number => cx + x * scale;
  const ty = (y: number): number => cy + y * scale;

  b.beginGroup({ 'data-crayon-prop': 'chili' });
  // Curved chili pepper body
  b.path(
    [
      { op: 'M', x: tx(14), y: ty(-19) },
      { op: 'C', c1x: tx(24), c1y: ty(-10), c2x: tx(22), c2y: ty(12), x: tx(6), y: ty(24) },
      { op: 'C', c1x: tx(-8), c1y: ty(33), c2x: tx(-25), c2y: ty(32), x: tx(-30), y: ty(26) },
      { op: 'C', c1x: tx(-32), c1y: ty(23), c2x: tx(-29), c2y: ty(19), x: tx(-24), y: ty(17) },
      { op: 'C', c1x: tx(-12), c1y: ty(13), c2x: tx(-4), c2y: ty(5), x: tx(1), y: ty(-5) },
      { op: 'C', c1x: tx(5), c1y: ty(-13), c2x: tx(7), c2y: ty(-21), x: tx(14), y: ty(-19) },
      { op: 'Z' },
    ],
    { fill: PAPER, stroke: INK, strokeWidth: 3.6 },
  );
  // Leafy green cap + curly stem
  b.path(
    [
      { op: 'M', x: tx(4), y: ty(-18) },
      { op: 'Q', cx: tx(13), cy: ty(-27), x: tx(22), y: ty(-17) },
      { op: 'L', x: tx(13), y: ty(-10) },
      { op: 'Z' },
    ],
    { fill: PAPER, stroke: INK, strokeWidth: 3.2 },
  );
  b.path(
    [
      { op: 'M', x: tx(14), y: ty(-22) },
      { op: 'Q', cx: tx(19), cy: ty(-31), x: tx(28), y: ty(-29) },
    ],
    { fill: 'none', stroke: INK, strokeWidth: 3.4 },
  );
  // Cute hollow cartoon flame beside chili
  b.path(
    [
      { op: 'M', x: tx(-19), y: ty(-15) },
      { op: 'Q', cx: tx(-9), cy: ty(-4), x: tx(-13), y: ty(4) },
      { op: 'Q', cx: tx(-19), cy: ty(9), x: tx(-25), y: ty(4) },
      { op: 'Q', cx: tx(-29), cy: ty(-4), x: tx(-19), y: ty(-15) },
      { op: 'Z' },
    ],
    { fill: PAPER, stroke: INK, strokeWidth: 3.0 },
  );
  b.endGroup();
}

function drawSwitchGateProp(b: CrayonBackend, cx: number, cy: number, scale: number): void {
  const tx = (x: number): number => cx + x * scale;
  const ty = (y: number): number => cy + y * scale;

  b.beginGroup({ 'data-crayon-prop': 'switchGate' });
  // 3 activation rays above dome
  b.line(tx(-16), ty(-18), tx(-23), ty(-25), { stroke: INK, strokeWidth: 3.0 });
  b.line(tx(0), ty(-22), tx(0), ty(-31), { stroke: INK, strokeWidth: 3.0 });
  b.line(tx(16), ty(-18), tx(23), ty(-25), { stroke: INK, strokeWidth: 3.0 });

  // Big push-button dome
  const dr = 20 * scale;
  const k = 0.5523 * dr;
  b.path(
    [
      { op: 'M', x: cx - dr, y: ty(6) },
      { op: 'C', c1x: cx - dr, c1y: ty(6) - k, c2x: cx - k, c2y: ty(6) - dr, x: cx, y: ty(6) - dr },
      { op: 'C', c1x: cx + k, c1y: ty(6) - dr, c2x: cx + dr, c2y: ty(6) - k, x: cx + dr, y: ty(6) },
      { op: 'Z' },
    ],
    { fill: PAPER, stroke: INK, strokeWidth: 3.6 },
  );
  // Chunky switch base
  b.rect(tx(-29), ty(5), 58 * scale, 18 * scale, 7 * scale, {
    fill: PAPER,
    stroke: INK,
    strokeWidth: 3.6,
  });
  // Two hollow corner rivets
  b.circle(tx(-18), ty(14), 3.2 * scale, { fill: PAPER, stroke: INK, strokeWidth: 2.4 });
  b.circle(tx(18), ty(14), 3.2 * scale, { fill: PAPER, stroke: INK, strokeWidth: 2.4 });
  b.endGroup();
}

function drawCritterProp(b: CrayonBackend, cx: number, cy: number, scale: number): void {
  const tx = (x: number): number => cx + x * scale;
  const ty = (y: number): number => cy + y * scale;

  b.beginGroup({ 'data-crayon-prop': 'critter' });
  // Antennae
  b.path(
    [
      { op: 'M', x: tx(16), y: ty(-4) },
      { op: 'Q', cx: tx(22), cy: ty(-19), x: tx(29), y: ty(-22) },
    ],
    { fill: 'none', stroke: INK, strokeWidth: 3.0 },
  );
  b.circle(tx(29), ty(-22), 3.4 * scale, { fill: PAPER, stroke: INK, strokeWidth: 2.6 });
  b.path(
    [
      { op: 'M', x: tx(10), y: ty(-6) },
      { op: 'Q', cx: tx(14), cy: ty(-22), x: tx(19), y: ty(-26) },
    ],
    { fill: 'none', stroke: INK, strokeWidth: 3.0 },
  );
  b.circle(tx(19), ty(-26), 3.4 * scale, { fill: PAPER, stroke: INK, strokeWidth: 2.6 });

  // 4 chunky little feet
  for (const fx of [-20, -8, 4, 16] as const) {
    b.line(tx(fx), ty(15), tx(fx + (fx < 0 ? -3 : 3)), ty(24), { stroke: INK, strokeWidth: 3.6 });
  }

  // Domed ladybug shell
  const sr = 25 * scale;
  const k = 0.5523 * sr;
  const scx = tx(-4);
  const sby = ty(16);
  b.path(
    [
      { op: 'M', x: scx - sr, y: sby },
      { op: 'C', c1x: scx - sr, c1y: sby - k, c2x: scx - k, c2y: sby - sr, x: scx, y: sby - sr },
      { op: 'C', c1x: scx + k, c1y: sby - sr, c2x: scx + sr, c2y: sby - k, x: scx + sr, y: sby },
      { op: 'Z' },
    ],
    { fill: PAPER, stroke: INK, strokeWidth: 3.6 },
  );
  // 3 big colorable shell polka dots
  b.circle(tx(-16), ty(5), 5.2 * scale, { fill: PAPER, stroke: INK, strokeWidth: 2.6 });
  b.circle(tx(-4), ty(-2), 5.6 * scale, { fill: PAPER, stroke: INK, strokeWidth: 2.6 });
  b.circle(tx(8), ty(5), 4.8 * scale, { fill: PAPER, stroke: INK, strokeWidth: 2.6 });

  // Friendly head + big eye + smile
  b.circle(tx(20), ty(8), 11 * scale, { fill: PAPER, stroke: INK, strokeWidth: 3.4 });
  b.circle(tx(23), ty(5), 4.8 * scale, { fill: PAPER, stroke: INK, strokeWidth: 2.4 });
  b.circle(tx(24), ty(5), 2.2 * scale, { fill: INK });
  b.path(
    [
      { op: 'M', x: tx(18), y: ty(13) },
      { op: 'Q', cx: tx(23), cy: ty(17), x: tx(27), y: ty(13) },
    ],
    { fill: 'none', stroke: INK, strokeWidth: 2.6 },
  );
  b.endGroup();
}

function drawHeroStarProp(b: CrayonBackend, cx: number, cy: number, scale: number): void {
  b.beginGroup({ 'data-crayon-prop': 'star' });
  b.polygon(makeStarPoints(cx, cy, 32 * scale, 14.5 * scale), {
    fill: PAPER,
    stroke: INK,
    strokeWidth: 3.6,
  });
  // Friendly face
  b.circle(cx - 7 * scale, cy - 2 * scale, 3.2 * scale, { fill: INK });
  b.circle(cx + 7 * scale, cy - 2 * scale, 3.2 * scale, { fill: INK });
  b.path(
    [
      { op: 'M', x: cx - 6 * scale, y: cy + 5 * scale },
      { op: 'Q', cx, cy: cy + 11 * scale, x: cx + 6 * scale, y: cy + 5 * scale },
    ],
    { fill: 'none', stroke: INK, strokeWidth: 2.8 },
  );
  b.endGroup();
}

function drawProp(
  b: CrayonBackend,
  kind: PropKind,
  cx: number,
  cy: number,
  scale: number,
  crownLocked: boolean,
): void {
  switch (kind) {
    case 'crown':
      drawCrownProp(b, cx, cy, scale, crownLocked);
      break;
    case 'spring':
      drawSpringProp(b, cx, cy, scale);
      break;
    case 'portal':
      drawPortalProp(b, cx, cy, scale);
      break;
    case 'chili':
      drawChiliProp(b, cx, cy, scale);
      break;
    case 'switchGate':
      drawSwitchGateProp(b, cx, cy, scale);
      break;
    case 'critter':
      drawCritterProp(b, cx, cy, scale);
      break;
    case 'star':
      drawHeroStarProp(b, cx, cy, scale);
      break;
  }
}

function drawSignatureProps(b: CrayonBackend, plan: CrayonScenePlan): void {
  // Primary prop sits prominently at upper-right target of the jump arc
  drawProp(b, plan.primaryProp, 258, 96, 1.0, plan.crownLocked);

  // Optional secondary prop sits neatly along lower mid-right below the arc
  if (plan.secondaryProp) {
    drawProp(b, plan.secondaryProp, 194, 128, 0.72, plan.crownLocked);
  }
}

// ---------------------------------------------------------------------------
// Layer 5: Giant Leaping Hero Frog (1P) or Twin P1 + P2 Frogs (2P)
// ---------------------------------------------------------------------------

interface FrogOpts {
  cx: number;
  cy: number;
  scale: number;
  hasBeanie: boolean;
  hasStarMark: boolean;
  partId: string;
}

function drawLeapingFrog(b: CrayonBackend, opts: FrogOpts): void {
  const { cx, cy, scale, hasBeanie, hasStarMark, partId } = opts;
  const tx = (x: number): number => cx + x * scale;
  const ty = (y: number): number => cy + y * scale;
  const sw = scale >= 0.9 ? 3.8 : 3.4;

  b.beginGroup({ 'data-crayon-part': partId });

  // Kicked-out hind leg & webbed paddle foot (trailing bottom-left)
  b.path(
    [
      { op: 'M', x: tx(-26), y: ty(12) },
      { op: 'C', c1x: tx(-44), c1y: ty(12), c2x: tx(-52), c2y: ty(22), x: tx(-54), y: ty(30) },
      { op: 'C', c1x: tx(-56), c1y: ty(37), c2x: tx(-46), c2y: ty(40), x: tx(-41), y: ty(35) },
      { op: 'Q', cx: tx(-36), cy: ty(39), x: tx(-32), y: ty(34) },
      { op: 'C', c1x: tx(-28), c1y: ty(30), c2x: tx(-24), c2y: ty(25), x: tx(-18), y: ty(24) },
      { op: 'Z' },
    ],
    { fill: PAPER, stroke: INK, strokeWidth: sw },
  );

  // Reaching front arm & cute 3-fingered hand (forward-right)
  b.path(
    [
      { op: 'M', x: tx(24), y: ty(2) },
      { op: 'Q', cx: tx(42), cy: ty(-8), x: tx(50), y: ty(-3) },
      { op: 'Q', cx: tx(54), cy: ty(1), x: tx(49), y: ty(5) },
      { op: 'Q', cx: tx(52), cy: ty(10), x: tx(45), y: ty(11) },
      { op: 'Q', cx: tx(38), cy: ty(12), x: tx(28), y: ty(15) },
      { op: 'Z' },
    ],
    { fill: PAPER, stroke: INK, strokeWidth: sw },
  );

  // Plump leaping frog body (~72px wide body + limbs => ~112px full span at scale=1)
  b.ellipse(tx(0), ty(6), 36 * scale, 27 * scale, -8, {
    fill: PAPER,
    stroke: INK,
    strokeWidth: sw,
  });

  // Big clean colorable belly oval
  b.ellipse(tx(4), ty(14), 22 * scale, 13.5 * scale, -6, {
    fill: PAPER,
    stroke: INK,
    strokeWidth: 2.8,
  });

  // P2 distinctive star mark on belly/chest
  if (hasStarMark) {
    b.polygon(makeStarPoints(tx(4), ty(14), 9.5 * scale, 4.3 * scale), {
      fill: PAPER,
      stroke: INK,
      strokeWidth: 2.4,
    });
  }

  // Near tucked foot under body
  b.path(
    [
      { op: 'M', x: tx(-10), y: ty(25) },
      { op: 'C', c1x: tx(-14), c1y: ty(34), c2x: tx(-2), c2y: ty(38), x: tx(6), y: ty(33) },
      { op: 'Q', cx: tx(10), cy: ty(28), x: tx(4), y: ty(25) },
      { op: 'Z' },
    ],
    { fill: PAPER, stroke: INK, strokeWidth: sw - 0.2 },
  );

  // Big friendly frog eye domes on top of head
  const eyes: ReadonlyArray<{ ex: number; ey: number }> = [
    { ex: -14, ey: -20 },
    { ex: 15, ey: -22 },
  ];
  for (const eye of eyes) {
    b.circle(tx(eye.ex), ty(eye.ey), 13.5 * scale, {
      fill: PAPER,
      stroke: INK,
      strokeWidth: sw,
    });
    b.circle(tx(eye.ex + 1), ty(eye.ey), 8.5 * scale, {
      fill: PAPER,
      stroke: INK,
      strokeWidth: 2.4,
    });
    b.circle(tx(eye.ex + 3.2), ty(eye.ey - 0.6), 4.0 * scale, { fill: INK });
    b.circle(tx(eye.ex + 1.8), ty(eye.ey - 2.2), 1.7 * scale, { fill: PAPER });
  }

  // Wide joyful storybook grin
  b.path(
    [
      { op: 'M', x: tx(-11), y: ty(-1) },
      { op: 'Q', cx: tx(5), cy: ty(11), x: tx(22), y: ty(-3) },
    ],
    { fill: 'none', stroke: INK, strokeWidth: 3.4 },
  );

  // Cute Winter pom-pom beanie
  if (hasBeanie) {
    b.beginGroup({ 'data-crayon-part': 'winter-beanie' });
    // Fluffy pom-pom ball
    b.circle(tx(1), ty(-51), 8.2 * scale, {
      fill: PAPER,
      stroke: INK,
      strokeWidth: 3.2,
    });
    // Domed knit cap
    b.path(
      [
        { op: 'M', x: tx(-21), y: ty(-28) },
        { op: 'C', c1x: tx(-19), c1y: ty(-49), c2x: tx(21), c2y: ty(-49), x: tx(23), y: ty(-28) },
        { op: 'Z' },
      ],
      { fill: PAPER, stroke: INK, strokeWidth: 3.4 },
    );
    // Decorative stripe band on knit dome
    b.path(
      [
        { op: 'M', x: tx(-17), y: ty(-37) },
        { op: 'Q', cx: tx(1), cy: ty(-42), x: tx(19), y: ty(-37) },
      ],
      { fill: 'none', stroke: INK, strokeWidth: 2.6 },
    );
    // Folded ribbed cuff
    b.rect(tx(-24), ty(-33), 50 * scale, 10.5 * scale, 5.2 * scale, {
      fill: PAPER,
      stroke: INK,
      strokeWidth: 3.4,
    });
    // Vertical cuff rib lines
    for (const rx of [-11, 1, 13] as const) {
      b.line(tx(rx), ty(-32), tx(rx), ty(-23.5), { stroke: INK, strokeWidth: 2.2 });
    }
    b.endGroup();
  }

  b.endGroup();
}

function drawTwoPlayerBadge(b: CrayonBackend): void {
  b.beginGroup({ 'data-crayon-part': 'badge-2p' });
  b.rect(10, 8, 42, 22, 11, { fill: PAPER, stroke: INK, strokeWidth: 3.0 });
  b.text(31, 19.5, '2P', 13);
  b.endGroup();
}

function drawHeroActionCenter(b: CrayonBackend, plan: CrayonScenePlan): void {
  drawBounceArcAndStars(b, plan);
  drawSignatureProps(b, plan);

  if (plan.twoPlayer) {
    // Twin P1 + P2 Frogs leaping together (~86px wide each)
    drawLeapingFrog(b, {
      cx: 56,
      cy: 122,
      scale: 0.76,
      hasBeanie: plan.isWinter,
      hasStarMark: false,
      partId: 'frog-p1',
    });
    drawLeapingFrog(b, {
      cx: 120,
      cy: 108,
      scale: 0.74,
      hasBeanie: plan.isWinter,
      hasStarMark: true,
      partId: 'frog-p2',
    });
    drawTwoPlayerBadge(b);
  } else {
    // Giant leaping Hero Frog (~112px wide)
    drawLeapingFrog(b, {
      cx: 78,
      cy: 114,
      scale: 1.0,
      hasBeanie: plan.isWinter,
      hasStarMark: false,
      partId: 'frog-p1',
    });
  }
}

// ---------------------------------------------------------------------------
// Unified Diorama Renderer
// ---------------------------------------------------------------------------

function emitCrayonDiorama(b: CrayonBackend, stage: StageData): void {
  const plan = buildCrayonScenePlan(stage);

  // Pure #FFFFFF paper backdrop
  b.rect(0, 0, SCENE_W, SCENE_H, 0, { fill: PAPER, stroke: 'none' });

  // 1. Theme Sky (top ~30%, y=0..62)
  drawThemeSky(b, plan);

  // 2. Chunky Stage Ribbon (bottom ~22%, y=156..200)
  drawStageRibbon(b, plan);

  // 3. Hero Action Center (mid ~48%, y=52..156): Bounce Arc, Stars, Props, Frog(s)
  drawHeroActionCenter(b, plan);
}

/**
 * Renders the deterministic Pure-Vector Storybook Hero Coloring Diorama SVG
 * (`viewBox="0 0 320 200"`, pure `#FFFFFF` fills, bold `#1E293B` rounded outlines).
 */
export function renderCrayonSceneSvg(stage: StageData): string {
  const { backend, finish } = createSvgBackend();
  emitCrayonDiorama(backend, stage);
  return finish();
}

/**
 * Renders the exact same Pure-Vector Storybook Hero Coloring Diorama directly
 * onto a Canvas2D context inside `(x, y, w, h)` for zero-taint PNG card export.
 */
export function drawCrayonSceneCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  stage: StageData,
): void {
  if (!ctx || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return;
  }

  ctx.save();
  // Pure #FFFFFF coloring paper fill across the entire target frame
  ctx.fillStyle = PAPER;
  ctx.fillRect(x, y, w, h);

  // Uniform aspect-preserving fit centered inside (x, y, w, h) (matches SVG xMidYMid meet)
  const scale = Math.min(w / SCENE_W, h / SCENE_H);
  const drawW = SCENE_W * scale;
  const drawH = SCENE_H * scale;
  const ox = x + (w - drawW) / 2;
  const oy = y + (h - drawH) / 2;

  ctx.translate(ox, oy);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const backend = createCanvasBackend(ctx);
  emitCrayonDiorama(backend, stage);
  ctx.restore();
}
