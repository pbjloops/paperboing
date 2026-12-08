/**
 * Offline Studio Draft & Local Seal Storage for PaperBoing v3.0.
 *
 * Privacy & DSGVO invariants:
 * - ZERO PII, ZERO free-text fields, ZERO UUIDs, ZERO wall-clock timestamps.
 * - Draft key `'paperboing_draft_v1'` persists ONLY a validated `PB1:` string.
 * - Seals key `'paperboing_seals_v1'` persists ONLY `{ version: 1, starters, stages }`
 *   keyed by starter index (`"0"`..`"15"`) or a deterministic short FNV-1a hex hash
 *   of `qrText` (capped at 128 stage entries).
 * - Resilient to corrupt JSON, Safari Private Mode, and `QuotaExceededError`.
 */

import { decodeStage, encodeStage } from '../core/codec';
import type { StageData } from '../core/types';
import type { StorageLike } from './cardBox';

export const STUDIO_STATE_LIMITS = {
  DRAFT_KEY: 'paperboing_draft_v1',
  SEALS_KEY: 'paperboing_seals_v1',
  SCHEMA_VERSION: 1,
  MAX_STARTER_INDEX: 15,
  MAX_STAGE_SEALS: 128,
  MAX_PACK_SEALS: 32,
} as const;

export interface StageSeal {
  beaten: boolean;
  allStars: boolean;
  verified: boolean;
}

export interface PackSeal {
  completed: boolean;
  beatenCount: number;
  totalCount: number;
  bestStars: number;
  maxStars: number;
}

export interface StudioStateStore {
  loadDraft(): StageData | null;
  saveDraft(stage: StageData): boolean;
  clearDraft(): void;
  getStarterSeal(starterIndex: number): StageSeal;
  getStageSeal(qrText: string): StageSeal;
  recordStarterWin(starterIndex: number, allStars: boolean): StageSeal;
  recordStageWin(
    qrText: string,
    opts: { allStars: boolean; creatorVerified?: boolean },
  ): StageSeal;
  getPackSeal(cards: readonly string[]): PackSeal;
  recordPackProgress(
    cards: readonly string[],
    progress: {
      beatenCount: number;
      totalCount: number;
      starsEarned: number;
      starsPossible: number;
    },
  ): PackSeal;
}

interface PersistedSealsV1 {
  version: typeof STUDIO_STATE_LIMITS.SCHEMA_VERSION;
  starters: Record<string, StageSeal>;
  stages: Record<string, StageSeal>;
  packs?: Record<string, PackSeal>;
}

const VALID_STARTER_KEY_RE = /^(?:[0-9]|1[0-5])$/;
const VALID_STAGE_HASH_KEY_RE = /^h[0-9a-f]{8}$/;

function emptySeal(): StageSeal {
  return { beaten: false, allStars: false, verified: false };
}

function emptyPackSeal(totalCount = 0): PackSeal {
  const safeTotal =
    typeof totalCount === 'number' && Number.isFinite(totalCount) && totalCount >= 0
      ? Math.trunc(totalCount)
      : 0;
  return {
    completed: false,
    beatenCount: 0,
    totalCount: safeTotal,
    bestStars: 0,
    maxStars: 0,
  };
}

function cloneSeal(seal: StageSeal): StageSeal {
  return {
    beaten: Boolean(seal.beaten),
    allStars: Boolean(seal.allStars),
    verified: Boolean(seal.verified),
  };
}

function clonePackSeal(seal: PackSeal): PackSeal {
  return {
    completed: Boolean(seal.completed),
    beatenCount: seal.beatenCount,
    totalCount: seal.totalCount,
    bestStars: seal.bestStars,
    maxStars: seal.maxStars,
  };
}

function sanitizeSeal(raw: unknown): StageSeal | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as { beaten?: unknown; allStars?: unknown; verified?: unknown };
  const beaten = obj.beaten === true;
  const allStars = obj.allStars === true;
  const verified = obj.verified === true;
  if (!beaten && !allStars && !verified) {
    return null;
  }
  return { beaten, allStars, verified };
}

function isNonNegFiniteInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isInteger(val) && Number.isFinite(val) && val >= 0;
}

function sanitizePackSeal(raw: unknown): PackSeal | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as {
    completed?: unknown;
    beatenCount?: unknown;
    totalCount?: unknown;
    bestStars?: unknown;
    maxStars?: unknown;
  };
  if (typeof obj.completed !== 'boolean') {
    return null;
  }
  if (
    !isNonNegFiniteInt(obj.beatenCount) ||
    !isNonNegFiniteInt(obj.totalCount) ||
    !isNonNegFiniteInt(obj.bestStars) ||
    !isNonNegFiniteInt(obj.maxStars)
  ) {
    return null;
  }
  if (obj.totalCount < 2 || obj.totalCount > 9) {
    return null;
  }
  const beatenCount = Math.min(obj.totalCount, obj.beatenCount);
  return {
    completed: obj.completed,
    beatenCount,
    totalCount: obj.totalCount,
    bestStars: obj.bestStars,
    maxStars: obj.maxStars,
  };
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const e = err as { name?: unknown; code?: unknown };
  if (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.name === 'QUOTA_EXCEEDED_ERR'
  ) {
    return true;
  }
  return e.code === 22 || e.code === 1014;
}

function resolveDefaultStorage(): StorageLike | null {
  try {
    if (
      typeof window !== 'undefined' &&
      window.localStorage &&
      typeof window.localStorage.getItem === 'function' &&
      typeof window.localStorage.setItem === 'function' &&
      typeof window.localStorage.removeItem === 'function'
    ) {
      return window.localStorage;
    }
  } catch {
    // Blocked storage (e.g. Safari Private Mode / sandboxed iframe)
  }
  return null;
}

/**
 * Deterministic, non-PII 32-bit FNV-1a hex key prefixed with `'h'`
 * so JS object key iteration preserves insertion order.
 */
function hashQrText(qrText: string): string {
  const normalized = qrText.trim();
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `h${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function hashPackKey(cards: readonly string[]): string {
  return hashQrText(cards.map((c) => c.trim()).join('|'));
}

function cloneSealsMap(src: Record<string, StageSeal>): Record<string, StageSeal> {
  const copy: Record<string, StageSeal> = {};
  for (const key of Object.keys(src)) {
    const val = src[key];
    if (val) {
      copy[key] = cloneSeal(val);
    }
  }
  return copy;
}

function clonePackSealsMap(src: Record<string, PackSeal>): Record<string, PackSeal> {
  const copy: Record<string, PackSeal> = {};
  for (const key of Object.keys(src)) {
    const val = src[key];
    if (val) {
      copy[key] = clonePackSeal(val);
    }
  }
  return copy;
}

/**
 * Creates an offline-first StudioStateStore backed by `storage`
 * (or session-only memory when `storage` is null or unavailable).
 */
export function createStudioStateStore(storage?: StorageLike | null): StudioStateStore {
  let activeStorage: StorageLike | null =
    storage === null ? null : storage === undefined ? resolveDefaultStorage() : storage;

  let draftQrText: string | null = null;
  let starterSeals: Record<string, StageSeal> = {};
  let stageSeals: Record<string, StageSeal> = {};
  let packSeals: Record<string, PackSeal> = {};

  if (activeStorage !== null) {
    // Hydrate draft (validated PB1: string only)
    let rawDraft: string | null = null;
    try {
      rawDraft = activeStorage.getItem(STUDIO_STATE_LIMITS.DRAFT_KEY);
    } catch {
      activeStorage = null;
      rawDraft = null;
    }

    if (typeof rawDraft === 'string' && rawDraft.trim().length > 0) {
      const normalized = rawDraft.trim();
      const decoded = decodeStage(normalized);
      if (decoded.ok) {
        draftQrText = normalized;
      }
    }

    // Hydrate seals (strict schema + key validation + 128-entry cap)
    if (activeStorage !== null) {
      let rawSeals: string | null = null;
      try {
        rawSeals = activeStorage.getItem(STUDIO_STATE_LIMITS.SEALS_KEY);
      } catch {
        activeStorage = null;
        rawSeals = null;
      }

      if (typeof rawSeals === 'string' && rawSeals.length > 0) {
        try {
          const parsed: unknown = JSON.parse(rawSeals);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const obj = parsed as {
              version?: unknown;
              starters?: unknown;
              stages?: unknown;
              packs?: unknown;
            };
            if (obj.version === STUDIO_STATE_LIMITS.SCHEMA_VERSION) {
              if (obj.starters && typeof obj.starters === 'object' && !Array.isArray(obj.starters)) {
                const rawStarters = obj.starters as Record<string, unknown>;
                for (const key of Object.keys(rawStarters)) {
                  if (!VALID_STARTER_KEY_RE.test(key)) continue;
                  const clean = sanitizeSeal(rawStarters[key]);
                  if (clean) {
                    starterSeals[key] = clean;
                  }
                }
              }

              if (obj.stages && typeof obj.stages === 'object' && !Array.isArray(obj.stages)) {
                const rawStages = obj.stages as Record<string, unknown>;
                const validEntries: Array<[string, StageSeal]> = [];
                for (const key of Object.keys(rawStages)) {
                  if (!VALID_STAGE_HASH_KEY_RE.test(key)) continue;
                  const clean = sanitizeSeal(rawStages[key]);
                  if (clean) {
                    validEntries.push([key, clean]);
                  }
                }
                const startIdx = Math.max(
                  0,
                  validEntries.length - STUDIO_STATE_LIMITS.MAX_STAGE_SEALS,
                );
                for (let i = startIdx; i < validEntries.length; i += 1) {
                  const [k, v] = validEntries[i]!;
                  stageSeals[k] = v;
                }
              }

              if (obj.packs && typeof obj.packs === 'object' && !Array.isArray(obj.packs)) {
                const rawPacks = obj.packs as Record<string, unknown>;
                const validPackEntries: Array<[string, PackSeal]> = [];
                for (const key of Object.keys(rawPacks)) {
                  if (!VALID_STAGE_HASH_KEY_RE.test(key)) continue;
                  const clean = sanitizePackSeal(rawPacks[key]);
                  if (clean) {
                    validPackEntries.push([key, clean]);
                  }
                }
                const startIdx = Math.max(
                  0,
                  validPackEntries.length - STUDIO_STATE_LIMITS.MAX_PACK_SEALS,
                );
                for (let i = startIdx; i < validPackEntries.length; i += 1) {
                  const [k, v] = validPackEntries[i]!;
                  packSeals[k] = v;
                }
              }
            }
          }
        } catch {
          // Corrupt JSON -> start with clean empty seals
          starterSeals = {};
          stageSeals = {};
          packSeals = {};
        }
      }
    }
  }

  function loadDraft(): StageData | null {
    if (draftQrText === null) {
      return null;
    }
    const decoded = decodeStage(draftQrText);
    if (!decoded.ok) {
      draftQrText = null;
      return null;
    }
    return decoded.stage;
  }

  function saveDraft(stage: StageData): boolean {
    if (!stage || typeof stage !== 'object') {
      return false;
    }
    const encoded = encodeStage(stage);
    if (!encoded.ok) {
      return false;
    }

    const prevDraft = draftQrText;
    draftQrText = encoded.qrText;

    if (activeStorage === null) {
      return false;
    }

    try {
      activeStorage.setItem(STUDIO_STATE_LIMITS.DRAFT_KEY, encoded.qrText);
      return true;
    } catch (err) {
      if (isQuotaExceededError(err)) {
        draftQrText = prevDraft;
        return false;
      }
      activeStorage = null;
      return false;
    }
  }

  function clearDraft(): void {
    draftQrText = null;
    if (activeStorage === null) {
      return;
    }
    try {
      activeStorage.removeItem(STUDIO_STATE_LIMITS.DRAFT_KEY);
    } catch (err) {
      if (!isQuotaExceededError(err)) {
        activeStorage = null;
      }
    }
  }

  function persistSeals(): 'persisted' | 'session' | 'quota' {
    if (activeStorage === null) {
      return 'session';
    }
    const payload: PersistedSealsV1 = {
      version: STUDIO_STATE_LIMITS.SCHEMA_VERSION,
      starters: starterSeals,
      stages: stageSeals,
    };
    if (Object.keys(packSeals).length > 0) {
      payload.packs = packSeals;
    }
    try {
      activeStorage.setItem(STUDIO_STATE_LIMITS.SEALS_KEY, JSON.stringify(payload));
      return 'persisted';
    } catch (err) {
      if (isQuotaExceededError(err)) {
        return 'quota';
      }
      activeStorage = null;
      return 'session';
    }
  }

  function getStarterSeal(starterIndex: number): StageSeal {
    if (
      !Number.isInteger(starterIndex) ||
      starterIndex < 0 ||
      starterIndex > STUDIO_STATE_LIMITS.MAX_STARTER_INDEX
    ) {
      return emptySeal();
    }
    const found = starterSeals[String(starterIndex)];
    return found ? cloneSeal(found) : emptySeal();
  }

  function getStageSeal(qrText: string): StageSeal {
    if (typeof qrText !== 'string' || qrText.trim().length === 0) {
      return emptySeal();
    }
    const key = hashQrText(qrText);
    const found = stageSeals[key];
    return found ? cloneSeal(found) : emptySeal();
  }

  function recordStarterWin(starterIndex: number, allStars: boolean): StageSeal {
    if (
      !Number.isInteger(starterIndex) ||
      starterIndex < 0 ||
      starterIndex > STUDIO_STATE_LIMITS.MAX_STARTER_INDEX
    ) {
      return emptySeal();
    }
    const key = String(starterIndex);
    const prev = starterSeals[key] ?? emptySeal();
    const next: StageSeal = {
      beaten: true,
      allStars: prev.allStars || Boolean(allStars),
      verified: prev.verified,
    };

    const prevMap = cloneSealsMap(starterSeals);
    starterSeals[key] = next;

    const status = persistSeals();
    if (status === 'quota') {
      starterSeals = prevMap;
      return cloneSeal(prev);
    }
    return cloneSeal(next);
  }

  function recordStageWin(
    qrText: string,
    opts: { allStars: boolean; creatorVerified?: boolean },
  ): StageSeal {
    if (typeof qrText !== 'string' || qrText.trim().length === 0) {
      return emptySeal();
    }
    const key = hashQrText(qrText);
    const prev = stageSeals[key] ?? emptySeal();
    const next: StageSeal = {
      beaten: true,
      allStars: prev.allStars || Boolean(opts?.allStars),
      verified: prev.verified || Boolean(opts?.creatorVerified),
    };

    const prevMap = cloneSealsMap(stageSeals);

    if (Object.prototype.hasOwnProperty.call(stageSeals, key)) {
      delete stageSeals[key];
    } else {
      const existingKeys = Object.keys(stageSeals);
      while (existingKeys.length >= STUDIO_STATE_LIMITS.MAX_STAGE_SEALS) {
        const oldestKey = existingKeys.shift();
        if (oldestKey !== undefined) {
          delete stageSeals[oldestKey];
        }
      }
    }
    stageSeals[key] = next;

    const status = persistSeals();
    if (status === 'quota') {
      stageSeals = prevMap;
      return cloneSeal(prev);
    }
    return cloneSeal(next);
  }

  function getPackSeal(cards: readonly string[]): PackSeal {
    if (!Array.isArray(cards) || cards.length === 0) {
      return emptyPackSeal(0);
    }
    if (cards.some((c) => typeof c !== 'string' || c.trim().length === 0)) {
      return emptyPackSeal(cards.length);
    }
    const key = hashPackKey(cards);
    const found = packSeals[key];
    return found ? clonePackSeal(found) : emptyPackSeal(cards.length);
  }

  function recordPackProgress(
    cards: readonly string[],
    progress: {
      beatenCount: number;
      totalCount: number;
      starsEarned: number;
      starsPossible: number;
    },
  ): PackSeal {
    if (
      !Array.isArray(cards) ||
      cards.length < 2 ||
      cards.length > 9 ||
      cards.some((c) => typeof c !== 'string' || c.trim().length === 0)
    ) {
      return emptyPackSeal(Array.isArray(cards) ? cards.length : 0);
    }
    const totalCount =
      Number.isInteger(progress?.totalCount) && progress.totalCount >= 2 && progress.totalCount <= 9
        ? progress.totalCount
        : cards.length;
    const beatenRaw =
      typeof progress?.beatenCount === 'number' && Number.isFinite(progress.beatenCount)
        ? Math.max(0, Math.trunc(progress.beatenCount))
        : 0;
    const starsEarned =
      typeof progress?.starsEarned === 'number' && Number.isFinite(progress.starsEarned)
        ? Math.max(0, Math.trunc(progress.starsEarned))
        : 0;
    const starsPossible =
      typeof progress?.starsPossible === 'number' && Number.isFinite(progress.starsPossible)
        ? Math.max(0, Math.trunc(progress.starsPossible))
        : 0;

    const key = hashPackKey(cards);
    const prev = packSeals[key] ?? emptyPackSeal(totalCount);
    const next: PackSeal = {
      completed: prev.completed || (totalCount >= 2 && beatenRaw >= totalCount),
      beatenCount: Math.max(prev.beatenCount, Math.min(totalCount, beatenRaw)),
      totalCount,
      bestStars: Math.max(prev.bestStars, starsEarned),
      maxStars: Math.max(prev.maxStars, starsPossible),
    };

    const prevMap = clonePackSealsMap(packSeals);

    if (Object.prototype.hasOwnProperty.call(packSeals, key)) {
      delete packSeals[key];
    } else {
      const existingKeys = Object.keys(packSeals);
      while (existingKeys.length >= STUDIO_STATE_LIMITS.MAX_PACK_SEALS) {
        const oldestKey = existingKeys.shift();
        if (oldestKey !== undefined) {
          delete packSeals[oldestKey];
        }
      }
    }
    packSeals[key] = next;

    const status = persistSeals();
    if (status === 'quota') {
      packSeals = prevMap;
      return clonePackSeal(prev);
    }
    return clonePackSeal(next);
  }

  return {
    loadDraft,
    saveDraft,
    clearDraft,
    getStarterSeal,
    getStageSeal,
    recordStarterWin,
    recordStageWin,
    getPackSeal,
    recordPackProgress,
  };
}

export const studioState: StudioStateStore = createStudioStateStore();
