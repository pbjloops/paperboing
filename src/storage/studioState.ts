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
} as const;

export interface StageSeal {
  beaten: boolean;
  allStars: boolean;
  verified: boolean;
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
}

interface PersistedSealsV1 {
  version: typeof STUDIO_STATE_LIMITS.SCHEMA_VERSION;
  starters: Record<string, StageSeal>;
  stages: Record<string, StageSeal>;
}

const VALID_STARTER_KEY_RE = /^(?:[0-9]|1[0-5])$/;
const VALID_STAGE_HASH_KEY_RE = /^h[0-9a-f]{8}$/;

function emptySeal(): StageSeal {
  return { beaten: false, allStars: false, verified: false };
}

function cloneSeal(seal: StageSeal): StageSeal {
  return {
    beaten: Boolean(seal.beaten),
    allStars: Boolean(seal.allStars),
    verified: Boolean(seal.verified),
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
            }
          }
        } catch {
          // Corrupt JSON -> start with clean empty seals
          starterSeals = {};
          stageSeals = {};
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

  return {
    loadDraft,
    saveDraft,
    clearDraft,
    getStarterSeal,
    getStageSeal,
    recordStarterWin,
    recordStageWin,
  };
}

export const studioState: StudioStateStore = createStudioStateStore();
