/**
 * PaperBoing Frozen Pure-Core Contract (v0.1)
 *
 * Strictly pure TypeScript: ZERO DOM, Canvas, Audio, Storage, or Browser imports.
 * Shared across core-sim, qr-codec, audio-i18n, stage-ui, and qa-verifier.
 */

export const GRID_W = 16;
export const GRID_H = 10;
export const TILE_COUNT = GRID_W * GRID_H; // 160
export const TICK_HZ = 60;
export const FIXED_DT = 1 / TICK_HZ;

export const SCHEMA_VERSION = 1 as const;
export const SCHEMA_VERSION_V2 = 2 as const;
export const SCHEMA_VERSION_V3 = 3 as const;
export type StageVersion =
  | typeof SCHEMA_VERSION
  | typeof SCHEMA_VERSION_V2
  | typeof SCHEMA_VERSION_V3;
export const QR_PREFIX = 'PB1:' as const;
export const PACK_QR_PREFIX = 'PBP1:' as const;
export const PACK_SCHEMA_VERSION = 1 as const;

export const PACK_LIMITS = {
  MIN_STAGES: 2,
  MAX_STAGES: 9,
  MAX_RAW_BYTES: 1320,
  MAX_QR_RAW_BYTES: 750,
  MAX_CARD_QR_VERSION: 12,
  MAX_COVER_QR_VERSION: 22,
} as const;

export const LIMITS = {
  MAX_RAW_BYTES: 144,
  MAX_QR_CHARS: 220, // PB1: (4) + max 216 Base45 chars <= 221 (QR V8-M Alphanumeric)
  STARTER_TARGET_CHARS: 160, // <= QR V6-V7 M for ultra-easy 55mm inkjet scanning
  MAX_ACTORS: 16,
  MAX_RULES: 12,
  MAX_RULE_FIRES_PER_TICK: 16,
  RULE_COOLDOWN_TICKS: 12,
  PORTAL_COOLDOWN_TICKS: 24,
  BOTH_REACH_WINDOW_TICKS: 72, // 1.2s at 60Hz
  MAX_ENTITIES: 64,
  MAX_PARTICLES: 120,
  MAX_TRAIL_POINTS: 14,
} as const;

// ---------------------------------------------------------------------------
// Stage Tile, Actor, Theme & Metadata Enums (Closed Enums — Zero PII by Design)
// ---------------------------------------------------------------------------

export const TILE = {
  EMPTY: 0,
  GRASS: 1,
  DIRT: 2,
  CRATE: 3,
  MOVER_H: 4,
  MOVER_V: 5,
  SPIKE: 6,
  BRIDGE: 7,
  ICE: 8,
} as const;

export type TileId = (typeof TILE)[keyof typeof TILE];
export const TILE_IDS: readonly TileId[] = [0, 1, 2, 3, 4, 5, 6, 7, 8];

export const ACTOR = {
  FROG1: 0,
  FROG2: 1,
  SPRING: 2,
  STAR: 3,
  CROWN: 4,
  CHILI: 5,
  PORTAL_A: 6,
  PORTAL_B: 7,
  SHROOM: 8,
  FLOWER: 9,
  SWITCH: 10,
  GATE: 11,
  CRITTER: 12,
} as const;

export type ActorKind = (typeof ACTOR)[keyof typeof ACTOR];
export const ACTOR_KINDS: readonly ActorKind[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

export const THEME = {
  MEADOW: 0,
  SUNSET: 1,
  NIGHT: 2,
  CANDY: 3,
  WINTER: 4,
} as const;

export type ThemeId = (typeof THEME)[keyof typeof THEME];
export const THEME_IDS: readonly ThemeId[] = [0, 1, 2, 3, 4];

export type IconId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;
export const ICON_IDS: readonly IconId[] = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
];
export type TitleId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;
export const TITLE_IDS: readonly TitleId[] = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
];

// ---------------------------------------------------------------------------
// 3-Slot Picture Rule Vocabulary: [Subject] + [Trigger] -> [Action]
// ---------------------------------------------------------------------------

export const RULE_SUBJECT = {
  FROG: 0,
  BOTH_FROGS: 1,
} as const;

export type RuleSubject = (typeof RULE_SUBJECT)[keyof typeof RULE_SUBJECT];
export const RULE_SUBJECTS: readonly RuleSubject[] = [0, 1];

export const RULE_TRIGGER = {
  SPRING: 0,
  CROWN: 1,
  STAR: 2,
  CHILI: 3,
  CRATE: 4,
  PORTAL: 5,
  SPIKE: 6,
  BUDDY: 7,
  SWITCH: 8,
  ALL_STARS: 9,
  CRITTER: 10,
  ICE: 11,
} as const;

export type RuleTrigger = (typeof RULE_TRIGGER)[keyof typeof RULE_TRIGGER];
export const RULE_TRIGGERS: readonly RuleTrigger[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

export const RULE_ACTION = {
  BOING: 0,
  CONFETTI_WIN: 1,
  SPEED_BURST: 2,
  TELEPORT: 3,
  CRUMBLE_DROP: 4,
  SPARK_POP: 5,
  SHAKE_POP: 6,
  FLIP_SWITCH: 7,
} as const;

export type RuleAction = (typeof RULE_ACTION)[keyof typeof RULE_ACTION];
export const RULE_ACTIONS: readonly RuleAction[] = [0, 1, 2, 3, 4, 5, 6, 7];

export interface ActorSpawn {
  kind: ActorKind;
  gx: number; // 0..15
  gy: number; // 0..9
  param: number; // 0..15
}

export interface Rule {
  subject: RuleSubject;
  trigger: RuleTrigger;
  action: RuleAction;
  enabled: boolean;
}

export interface StageData {
  version: StageVersion;
  themeId: ThemeId;
  iconId: IconId;
  titleId: TitleId;
  twoPlayer: boolean;
  locked?: boolean;
  seed: number; // uint16: 0..65535
  tiles: Uint8Array; // length TILE_COUNT (160), row-major (gy * GRID_W + gx)
  actors: ActorSpawn[]; // <= LIMITS.MAX_ACTORS
  rules: Rule[]; // <= LIMITS.MAX_RULES
}

// ---------------------------------------------------------------------------
// Deterministic Input & 60Hz Simulation State
// ---------------------------------------------------------------------------

export const INPUT = {
  LEFT: 1,
  RIGHT: 2,
  JUMP: 4,
  ACTION: 8,
} as const;

export interface InputFrame {
  p1: number;
  p2: number;
}

export interface TrailPoint {
  x: number;
  y: number;
  age: number;
}

export interface PlayerState {
  id: 0 | 1;
  x: number;
  y: number;
  vx: number;
  vy: number;
  spawnX: number;
  spawnY: number;
  facing: -1 | 1;
  grounded: boolean;
  coyoteTicks: number;
  jumpBufTicks: number;
  squashX: number;
  squashY: number;
  speedTicks: number;
  portalCdTicks: number;
  portalLockId: number;
  respawnTicks: number;
  prevJump: boolean;
  trail: TrailPoint[];
}

export interface EntityState {
  id: number;
  kind: ActorKind;
  gx: number;
  gy: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  active: boolean;
  animTicks: number;
  cooldownTicks: number;
  param: number;
}

export interface MoverState {
  gx: number;
  gy: number;
  axis: 0 | 1; // 0 = horizontal, 1 = vertical
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  phase: number;
}

export interface CrumbleState {
  gx: number;
  gy: number;
  state: 0 | 1 | 2; // 0 = solid, 1 = shaking, 2 = gone
  timer: number;
}

export type SfxId =
  | 'step'
  | 'jump'
  | 'boing'
  | 'speed'
  | 'teleport'
  | 'crumble'
  | 'spark'
  | 'shakePop'
  | 'win'
  | 'stamp'
  | 'uiPop'
  | 'scanOk'
  | 'scanErr'
  | 'switchClick'
  | 'critterBoop'
  | 'skate';

export type FxKind =
  | 'spark'
  | 'burst'
  | 'dust'
  | 'ring'
  | 'confetti'
  | 'shake'
  | 'bubble'
  | 'boingLines';

export type SimEvent =
  | { type: 'sfx'; sound: SfxId; pitch?: number }
  | { type: 'fx'; kind: FxKind; x: number; y: number; color?: number }
  | { type: 'ruleFired'; ruleIndex: number; playerId: 0 | 1; action: RuleAction }
  | { type: 'win'; tick: number }
  | { type: 'respawn'; playerId: 0 | 1; x: number; y: number };

export type SimStatus = 'playing' | 'won';

export interface SimState {
  tick: number;
  rngState: number;
  status: SimStatus;
  winTicks: number;
  coinsCollected: number;
  coinsTotal: number;
  screenShake: number;
  switchOn: boolean;
  switchCooldownTicks: number;
  allStarsFired: boolean;
  pressureHeld: boolean;
  switchTouchMask: Uint8Array; // length LIMITS.MAX_ENTITIES (64), bit (1 << playerId)
  players: PlayerState[];
  entities: EntityState[];
  movers: MoverState[];
  crumbles: CrumbleState[];
  ruleCooldowns: Uint16Array; // length LIMITS.MAX_RULES * 2 (indexed: ruleIndex * 2 + playerId)
  activeRuleGlow: Uint8Array; // length LIMITS.MAX_RULES (ticks remaining for golden highlight)
  bothReachTimers: Int32Array; // length LIMITS.MAX_RULES * 2 (last trigger tick per rule/player, -1 unset)
  events: SimEvent[];
}

// ---------------------------------------------------------------------------
// QR Card Codec, Matrix & Scanner Result Contracts
// ---------------------------------------------------------------------------

export type CodecErrorCode =
  | 'BAD_PREFIX'
  | 'BAD_BASE45'
  | 'TRUNCATED'
  | 'UNSUPPORTED_VERSION'
  | 'CRC_MISMATCH'
  | 'INVALID_RLE'
  | 'INVALID_DATA'
  | 'TOO_LARGE';

export type EncodeResult =
  | {
      ok: true;
      qrText: string;
      rawBytes: Uint8Array;
      byteLength: number;
      qrChars: number;
    }
  | { ok: false; code: CodecErrorCode };

export type DecodeResult =
  | { ok: true; stage: StageData; rawBytes: number; qrChars: number }
  | { ok: false; code: CodecErrorCode };

export interface QrMatrix {
  version: number; // 1..10
  size: number; // 17 + 4 * version
  modules: Uint8Array; // length size * size; 0 = white, 1 = black
}

export type ScanErrorCode =
  | CodecErrorCode
  | 'NO_QR_FOUND'
  | 'CAMERA_DENIED'
  | 'CAMERA_UNAVAILABLE'
  | 'IMAGE_LOAD_FAILED';

export interface PackData {
  version: typeof PACK_SCHEMA_VERSION;
  iconId: IconId;
  titleId: TitleId;
  stages: StageData[];
}

export type EncodePackResult =
  | {
      ok: true;
      qrText: string;
      rawBytes: Uint8Array;
      byteLength: number;
      qrChars: number;
      qrVersion: number | null;
      fitsCardQr: boolean;
      fitsCoverQr: boolean;
    }
  | { ok: false; code: CodecErrorCode };

export type DecodePackResult =
  | { ok: true; pack: PackData; rawBytes: number; qrChars: number }
  | { ok: false; code: CodecErrorCode };

export type ScanResult =
  | { ok: true; stage: StageData; qrText: string; rawBytes: number; qrChars: number }
  | { ok: false; code: ScanErrorCode };

export type ScanAnyResult =
  | { ok: true; kind: 'stage'; stage: StageData; qrText: string; rawBytes: number; qrChars: number }
  | { ok: true; kind: 'pack'; pack: PackData; qrText: string; rawBytes: number; qrChars: number }
  | { ok: false; code: ScanErrorCode };

export type Lang = 'en' | 'de';

// ---------------------------------------------------------------------------
// Pure Core Function Signatures & Tiny Pure Helpers
// ---------------------------------------------------------------------------

export type CreateSimFn = (stage: StageData) => SimState;
export type StepSimFn = (state: SimState, stage: StageData, input: InputFrame) => SimState;
export type EncodeStageFn = (stage: StageData) => EncodeResult;
export type DecodeStageFn = (qrText: string) => DecodeResult;
export type EncodeQrMatrixFn = (text: string) => QrMatrix;

export interface GridCell {
  gx: number;
  gy: number;
}

export function tileIndex(gx: number, gy: number): number {
  return gy * GRID_W + gx;
}

export function getGateSpan(param: number): 0 | 1 | 2 | 3 {
  return (((param | 0) >>> 2) & 3) as 0 | 1 | 2 | 3;
}

export function isGateBridge(param: number): boolean {
  return getGateSpan(param) >= 2;
}

export function isGateOpen(param: number, switchOn: boolean): boolean {
  return ((param | 0) & 1) !== 0 ? !switchOn : switchOn;
}

export function isGateSolid(param: number, switchOn: boolean): boolean {
  const open = isGateOpen(param, switchOn);
  return isGateBridge(param) ? open : !open;
}

export function getGateFootprint(gx: number, gy: number, param: number): GridCell[] {
  const x = Math.trunc(gx);
  const y = Math.trunc(gy);
  const span = getGateSpan(param);
  let cells: GridCell[];
  if (span === 0) {
    cells = [{ gx: x, gy: y }];
  } else if (span === 1) {
    cells = [
      { gx: x, gy: y },
      { gx: x, gy: y - 1 },
    ];
  } else if (span === 2) {
    cells = [
      { gx: x, gy: y },
      { gx: x + 1, gy: y },
    ];
  } else {
    cells = [
      { gx: x, gy: y },
      { gx: x + 1, gy: y },
      { gx: x + 2, gy: y },
    ];
  }
  return cells.filter((c) => c.gx >= 0 && c.gx < GRID_W && c.gy >= 0 && c.gy < GRID_H);
}

export function getSpringLaunchVelocity(
  param: number,
  playerVx: number,
  facing: -1 | 1,
): { vx: number; vy: number } {
  const mode = (param | 0) & 0x0f;
  if (mode === 1) {
    return { vx: 8.4, vy: -10.8 };
  }
  if (mode === 2) {
    return { vx: -8.4, vy: -10.8 };
  }
  let vx = playerVx;
  if (Math.abs(playerVx) > 0.25) {
    const dir = playerVx >= 0 ? 1 : -1;
    if (Math.abs(playerVx) < 9.2) {
      vx = dir * 9.2;
    }
  } else {
    vx = facing * 2.2;
  }
  return { vx, vy: -12.6 };
}

export function cloneStage(stage: StageData): StageData {
  const copy: StageData = {
    version: stage.version,
    themeId: stage.themeId,
    iconId: stage.iconId,
    titleId: stage.titleId,
    twoPlayer: stage.twoPlayer,
    seed: stage.seed,
    tiles: new Uint8Array(stage.tiles),
    actors: stage.actors.map((a) => ({ ...a })),
    rules: stage.rules.map((r) => ({ ...r })),
  };
  if (stage.locked === true) {
    copy.locked = true;
  }
  return copy;
}
