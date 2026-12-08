/**
 * Offline Map Collection ("Card Stack") Storage for PaperBoing.
 *
 * Privacy & DSGVO invariants:
 * - ZERO PII, ZERO free-text fields, ZERO UUIDs, ZERO wall-clock timestamps.
 * - Persists ONLY ordered validated `PB1:` QR payload strings, a closed-enum
 *   `iconId` (0..15), and local monotonic `seq`.
 * - Resilient to corrupt/tampered localStorage JSON, Safari Private Mode
 *   (graceful in-memory fallback with `persisted: false`), and
 *   `QuotaExceededError` (atomic in-memory rollback).
 */

import { decodeStage, encodeStage } from '../core/codec';
import {
  ICON_IDS,
  TITLE_IDS,
  type IconId,
  type StageData,
  type TitleId,
} from '../core/types';
import type { StorageLike } from './cardBox';

export const COLLECTION_LIMITS = {
  STORAGE_KEY: 'paperboing_collections_v1',
  SCHEMA_VERSION: 1,
  MAX_COLLECTIONS: 8,
  MIN_CARDS: 2,
  MAX_CARDS: 9,
} as const;

export interface SavedCollection {
  readonly id: string; // opaque local key e.g. 'col-1'
  readonly iconId: IconId; // closed enum 0..15
  readonly titleId: TitleId; // closed enum 0..15
  readonly cards: readonly string[]; // ordered validated PB1:... strings (2..9)
  readonly seq: number; // local monotonic order (newest first)
}

export interface ExportedPackV1 {
  iconId: IconId;
  titleId: TitleId;
  cards: string[];
}

export type CollectionErrorCode =
  | 'TOO_FEW_CARDS'
  | 'INVALID_CARDS'
  | 'COLLECTIONS_FULL'
  | 'PACK_FULL'
  | 'NOT_FOUND'
  | 'QUOTA_EXCEEDED';

export type CollectionResult<T> =
  | { ok: true; value: T; persisted: boolean }
  | { ok: false; code: CollectionErrorCode };

export interface CollectionImportSummary {
  added: number;
  skippedDuplicate: number;
  skippedInvalid: number;
  skippedFull: number;
  persisted: boolean;
}

export interface CollectionStore {
  listCollections(): SavedCollection[];
  getCollection(id: string): { collection: SavedCollection; stages: StageData[] } | null;
  saveCollection(
    items: readonly (StageData | string)[],
    iconId?: IconId,
    titleId?: TitleId,
  ): CollectionResult<SavedCollection>;
  updateCollectionIcon(id: string, iconId: IconId): CollectionResult<SavedCollection>;
  updateCollectionMeta(
    id: string,
    patch: { iconId?: IconId; titleId?: TitleId },
  ): CollectionResult<SavedCollection>;
  updateCollectionCards(
    id: string,
    items: readonly (StageData | string)[],
  ): CollectionResult<SavedCollection>;
  addCardToCollection(id: string, item: StageData | string): CollectionResult<SavedCollection>;
  deleteCollection(id: string): CollectionResult<{ deleted: SavedCollection; index: number }>;
  restoreCollection(
    collection: SavedCollection,
    index?: number,
  ): CollectionResult<SavedCollection>;
  exportCollections(): ExportedPackV1[];
  importCollections(entries: unknown): CollectionImportSummary;
  count(): number;
}

interface PersistedCollectionsV1 {
  version: typeof COLLECTION_LIMITS.SCHEMA_VERSION;
  nextSeq: number;
  collections: SavedCollection[];
}

const VALID_COLLECTION_ID_RE = /^col-[1-9]\d*$/;

function isValidIconId(value: unknown): value is IconId {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    (ICON_IDS as readonly number[]).includes(value)
  );
}

function isValidTitleId(value: unknown): value is TitleId {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    (TITLE_IDS as readonly number[]).includes(value)
  );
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
    // Blocked storage (e.g. Safari Private Mode)
  }
  return null;
}

function cloneCollection(col: SavedCollection): SavedCollection {
  return {
    id: col.id,
    iconId: col.iconId,
    titleId: col.titleId,
    cards: col.cards.slice(),
    seq: col.seq,
  };
}

function normalizeSingleItem(
  item: StageData | string | undefined,
): { qrText: string; stage: StageData } | null {
  if (!item) return null;
  if (typeof item === 'string') {
    const trimmed = item.trim();
    const decoded = decodeStage(trimmed);
    if (!decoded.ok) return null;
    return { qrText: trimmed, stage: decoded.stage };
  }
  const encoded = encodeStage(item);
  if (!encoded.ok) return null;
  const decoded = decodeStage(encoded.qrText);
  if (!decoded.ok) return null;
  return { qrText: encoded.qrText, stage: decoded.stage };
}

function normalizeItemsToCards(
  items: readonly (StageData | string)[],
): { cards: string[]; firstIconId: IconId } | null {
  const cards: string[] = [];
  const seen = new Set<string>();
  let firstIconId: IconId = 0;

  for (let i = 0; i < items.length; i += 1) {
    if (cards.length >= COLLECTION_LIMITS.MAX_CARDS) {
      break;
    }
    const normalized = normalizeSingleItem(items[i]);
    if (!normalized) continue;

    if (seen.has(normalized.qrText)) continue;
    seen.add(normalized.qrText);
    if (cards.length === 0) {
      firstIconId = normalized.stage.iconId;
    }
    cards.push(normalized.qrText);
  }

  if (cards.length < COLLECTION_LIMITS.MIN_CARDS) {
    return null;
  }
  return { cards, firstIconId };
}

function cardsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Creates a validated, offline-first CollectionStore backed by `storage`
 * (or session-only memory when `storage` is null or unavailable).
 */
export function createCollectionStore(storage?: StorageLike | null): CollectionStore {
  let activeStorage: StorageLike | null =
    storage === null ? null : storage === undefined ? resolveDefaultStorage() : storage;

  let collections: SavedCollection[] = [];
  let nextSeq = 1;

  if (activeStorage !== null) {
    let rawJson: string | null = null;
    try {
      rawJson = activeStorage.getItem(COLLECTION_LIMITS.STORAGE_KEY);
    } catch {
      activeStorage = null;
      rawJson = null;
    }

    if (typeof rawJson === 'string' && rawJson.length > 0) {
      try {
        const parsed: unknown = JSON.parse(rawJson);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const obj = parsed as {
            version?: unknown;
            nextSeq?: unknown;
            collections?: unknown;
          };
          if (
            obj.version === COLLECTION_LIMITS.SCHEMA_VERSION &&
            Array.isArray(obj.collections)
          ) {
            const seenIds = new Set<string>();
            const loaded: SavedCollection[] = [];
            let maxSeq = 0;

            for (let i = 0; i < obj.collections.length; i += 1) {
              if (loaded.length >= COLLECTION_LIMITS.MAX_COLLECTIONS) {
                break;
              }
              const entry = obj.collections[i];
              if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
                continue;
              }
              const rec = entry as {
                id?: unknown;
                iconId?: unknown;
                titleId?: unknown;
                cards?: unknown;
                seq?: unknown;
              };
              if (!Array.isArray(rec.cards)) {
                continue;
              }
              const rawStrings = rec.cards.filter((c): c is string => typeof c === 'string');
              const normalized = normalizeItemsToCards(rawStrings);
              if (!normalized) {
                continue;
              }

              const seq =
                typeof rec.seq === 'number' && Number.isInteger(rec.seq) && rec.seq >= 1
                  ? rec.seq
                  : maxSeq + 1;
              if (seq > maxSeq) {
                maxSeq = seq;
              }

              let id =
                typeof rec.id === 'string' &&
                VALID_COLLECTION_ID_RE.test(rec.id) &&
                !seenIds.has(rec.id)
                  ? rec.id
                  : `col-${seq}`;
              while (seenIds.has(id)) {
                maxSeq += 1;
                id = `col-${maxSeq}`;
              }
              seenIds.add(id);

              const iconId: IconId = isValidIconId(rec.iconId)
                ? rec.iconId
                : normalized.firstIconId;
              const titleId: TitleId = isValidTitleId(rec.titleId) ? rec.titleId : iconId;

              loaded.push({
                id,
                iconId,
                titleId,
                cards: normalized.cards,
                seq,
              });
            }

            collections = loaded;
            const storedNextSeq =
              typeof obj.nextSeq === 'number' &&
              Number.isInteger(obj.nextSeq) &&
              obj.nextSeq >= 1
                ? obj.nextSeq
                : 1;
            nextSeq = Math.max(storedNextSeq, maxSeq + 1, 1);
          }
        }
      } catch {
        collections = [];
        nextSeq = 1;
      }
    }
  }

  function hasId(id: string): boolean {
    for (let i = 0; i < collections.length; i += 1) {
      if (collections[i]?.id === id) return true;
    }
    return false;
  }

  function allocateSeqAndId(): { seq: number; id: string } {
    let seq = nextSeq;
    let id = `col-${seq}`;
    while (hasId(id)) {
      seq += 1;
      id = `col-${seq}`;
    }
    nextSeq = seq + 1;
    return { seq, id };
  }

  function commitMutation<T>(mutate: () => T): CollectionResult<T> {
    const prevCollections = collections.slice();
    const prevNextSeq = nextSeq;

    const value = mutate();

    if (activeStorage === null) {
      return { ok: true, value, persisted: false };
    }

    const payload: PersistedCollectionsV1 = {
      version: COLLECTION_LIMITS.SCHEMA_VERSION,
      nextSeq,
      collections,
    };

    try {
      activeStorage.setItem(COLLECTION_LIMITS.STORAGE_KEY, JSON.stringify(payload));
      return { ok: true, value, persisted: true };
    } catch (err) {
      if (isQuotaExceededError(err)) {
        collections = prevCollections;
        nextSeq = prevNextSeq;
        return { ok: false, code: 'QUOTA_EXCEEDED' };
      }
      activeStorage = null;
      return { ok: true, value, persisted: false };
    }
  }

  function listCollections(): SavedCollection[] {
    return collections.map((c) => cloneCollection(c));
  }

  function getCollection(id: string): { collection: SavedCollection; stages: StageData[] } | null {
    if (typeof id !== 'string' || id.length === 0) return null;
    for (let i = 0; i < collections.length; i += 1) {
      const col = collections[i];
      if (!col || col.id !== id) continue;
      const stages: StageData[] = [];
      for (const qrText of col.cards) {
        const dec = decodeStage(qrText);
        if (dec.ok) {
          stages.push(dec.stage);
        }
      }
      if (stages.length < COLLECTION_LIMITS.MIN_CARDS) {
        return null;
      }
      return { collection: cloneCollection(col), stages };
    }
    return null;
  }

  function saveCollection(
    items: readonly (StageData | string)[],
    iconId?: IconId,
    titleId?: TitleId,
  ): CollectionResult<SavedCollection> {
    if (!Array.isArray(items) || items.length < COLLECTION_LIMITS.MIN_CARDS) {
      return { ok: false, code: 'TOO_FEW_CARDS' };
    }
    const normalized = normalizeItemsToCards(items);
    if (!normalized) {
      return { ok: false, code: 'INVALID_CARDS' };
    }

    // Deduplicate exact same ordered stack
    for (let i = 0; i < collections.length; i += 1) {
      const existing = collections[i];
      if (existing && cardsEqual(existing.cards, normalized.cards)) {
        return {
          ok: true,
          value: cloneCollection(existing),
          persisted: activeStorage !== null,
        };
      }
    }

    if (collections.length >= COLLECTION_LIMITS.MAX_COLLECTIONS) {
      return { ok: false, code: 'COLLECTIONS_FULL' };
    }

    const finalIconId: IconId = isValidIconId(iconId) ? iconId : normalized.firstIconId;
    const finalTitleId: TitleId = isValidTitleId(titleId) ? titleId : finalIconId;

    return commitMutation(() => {
      const { seq, id } = allocateSeqAndId();
      const saved: SavedCollection = {
        id,
        iconId: finalIconId,
        titleId: finalTitleId,
        cards: normalized.cards,
        seq,
      };
      collections.unshift(saved);
      return cloneCollection(saved);
    });
  }

  function updateCollectionMeta(
    id: string,
    patch: { iconId?: IconId; titleId?: TitleId },
  ): CollectionResult<SavedCollection> {
    if (!patch || typeof patch !== 'object') {
      return { ok: false, code: 'INVALID_CARDS' };
    }
    if (patch.iconId !== undefined && !isValidIconId(patch.iconId)) {
      return { ok: false, code: 'INVALID_CARDS' };
    }
    if (patch.titleId !== undefined && !isValidTitleId(patch.titleId)) {
      return { ok: false, code: 'INVALID_CARDS' };
    }
    const idx = collections.findIndex((c) => c.id === id);
    if (idx === -1) {
      return { ok: false, code: 'NOT_FOUND' };
    }
    const existing = collections[idx]!;
    if (patch.iconId === undefined && patch.titleId === undefined) {
      return {
        ok: true,
        value: cloneCollection(existing),
        persisted: activeStorage !== null,
      };
    }
    return commitMutation(() => {
      const updated: SavedCollection = {
        ...existing,
        iconId: patch.iconId !== undefined ? patch.iconId : existing.iconId,
        titleId: patch.titleId !== undefined ? patch.titleId : existing.titleId,
        cards: existing.cards.slice(),
      };
      collections[idx] = updated;
      return cloneCollection(updated);
    });
  }

  function updateCollectionIcon(id: string, iconId: IconId): CollectionResult<SavedCollection> {
    return updateCollectionMeta(id, { iconId });
  }

  function updateCollectionCards(
    id: string,
    items: readonly (StageData | string)[],
  ): CollectionResult<SavedCollection> {
    const idx = collections.findIndex((c) => c.id === id);
    if (idx === -1) {
      return { ok: false, code: 'NOT_FOUND' };
    }
    if (!Array.isArray(items) || items.length < COLLECTION_LIMITS.MIN_CARDS) {
      return { ok: false, code: 'TOO_FEW_CARDS' };
    }
    const normalized = normalizeItemsToCards(items);
    if (!normalized) {
      return { ok: false, code: 'INVALID_CARDS' };
    }
    const existing = collections[idx]!;
    if (cardsEqual(existing.cards, normalized.cards)) {
      return {
        ok: true,
        value: cloneCollection(existing),
        persisted: activeStorage !== null,
      };
    }
    return commitMutation(() => {
      const updated: SavedCollection = {
        ...existing,
        cards: normalized.cards,
      };
      collections[idx] = updated;
      return cloneCollection(updated);
    });
  }

  function addCardToCollection(
    id: string,
    item: StageData | string,
  ): CollectionResult<SavedCollection> {
    const idx = collections.findIndex((c) => c.id === id);
    if (idx === -1) {
      return { ok: false, code: 'NOT_FOUND' };
    }
    const normalized = normalizeSingleItem(item);
    if (!normalized) {
      return { ok: false, code: 'INVALID_CARDS' };
    }
    const existing = collections[idx]!;
    if (existing.cards.includes(normalized.qrText)) {
      return {
        ok: true,
        value: cloneCollection(existing),
        persisted: activeStorage !== null,
      };
    }
    if (existing.cards.length >= COLLECTION_LIMITS.MAX_CARDS) {
      return { ok: false, code: 'PACK_FULL' };
    }
    return commitMutation(() => {
      const updated: SavedCollection = {
        ...existing,
        cards: [...existing.cards, normalized.qrText],
      };
      collections[idx] = updated;
      return cloneCollection(updated);
    });
  }

  function deleteCollection(
    id: string,
  ): CollectionResult<{ deleted: SavedCollection; index: number }> {
    const idx = collections.findIndex((c) => c.id === id);
    if (idx === -1) {
      return { ok: false, code: 'NOT_FOUND' };
    }
    return commitMutation(() => {
      const [removed] = collections.splice(idx, 1);
      return { deleted: cloneCollection(removed!), index: idx };
    });
  }

  function restoreCollection(
    collection: SavedCollection,
    index?: number,
  ): CollectionResult<SavedCollection> {
    if (!collection || typeof collection !== 'object' || !Array.isArray(collection.cards)) {
      return { ok: false, code: 'INVALID_CARDS' };
    }
    const normalized = normalizeItemsToCards(collection.cards);
    if (!normalized) {
      return { ok: false, code: 'INVALID_CARDS' };
    }
    for (let i = 0; i < collections.length; i += 1) {
      const existing = collections[i];
      if (existing && cardsEqual(existing.cards, normalized.cards)) {
        return {
          ok: true,
          value: cloneCollection(existing),
          persisted: activeStorage !== null,
        };
      }
    }
    if (collections.length >= COLLECTION_LIMITS.MAX_COLLECTIONS) {
      return { ok: false, code: 'COLLECTIONS_FULL' };
    }

    const iconId: IconId = isValidIconId(collection.iconId)
      ? collection.iconId
      : normalized.firstIconId;
    const titleId: TitleId = isValidTitleId(collection.titleId) ? collection.titleId : iconId;

    return commitMutation(() => {
      const canPreserveId =
        typeof collection.id === 'string' &&
        VALID_COLLECTION_ID_RE.test(collection.id) &&
        !hasId(collection.id);
      const canPreserveSeq =
        typeof collection.seq === 'number' &&
        Number.isInteger(collection.seq) &&
        collection.seq >= 1;

      let id: string;
      let seq: number;
      if (canPreserveId && canPreserveSeq) {
        id = collection.id;
        seq = collection.seq;
        if (seq >= nextSeq) {
          nextSeq = seq + 1;
        }
      } else {
        const allocated = allocateSeqAndId();
        id = allocated.id;
        seq = allocated.seq;
      }

      const restored: SavedCollection = {
        id,
        iconId,
        titleId,
        cards: normalized.cards,
        seq,
      };
      const insertAt =
        typeof index === 'number' && Number.isFinite(index)
          ? Math.max(0, Math.min(collections.length, Math.trunc(index)))
          : 0;
      collections.splice(insertAt, 0, restored);
      return cloneCollection(restored);
    });
  }

  function exportCollections(): ExportedPackV1[] {
    return collections.map((c) => ({
      iconId: c.iconId,
      titleId: c.titleId,
      cards: c.cards.slice(),
    }));
  }

  function importCollections(entries: unknown): CollectionImportSummary {
    if (!Array.isArray(entries)) {
      return {
        added: 0,
        skippedDuplicate: 0,
        skippedInvalid: 0,
        skippedFull: 0,
        persisted: activeStorage !== null,
      };
    }

    const toAdd: ExportedPackV1[] = [];
    let skippedDuplicate = 0;
    let skippedInvalid = 0;
    let skippedFull = 0;

    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        skippedInvalid += 1;
        continue;
      }
      const rec = entry as { iconId?: unknown; titleId?: unknown; cards?: unknown };
      if (!Array.isArray(rec.cards)) {
        skippedInvalid += 1;
        continue;
      }
      const rawStrings = rec.cards.filter((c): c is string => typeof c === 'string');
      if (rawStrings.length < COLLECTION_LIMITS.MIN_CARDS) {
        skippedInvalid += 1;
        continue;
      }
      const normalized = normalizeItemsToCards(rawStrings);
      if (!normalized) {
        skippedInvalid += 1;
        continue;
      }

      const isDuplicate =
        collections.some((c) => cardsEqual(c.cards, normalized.cards)) ||
        toAdd.some((b) => cardsEqual(b.cards, normalized.cards));
      if (isDuplicate) {
        skippedDuplicate += 1;
        continue;
      }

      if (collections.length + toAdd.length >= COLLECTION_LIMITS.MAX_COLLECTIONS) {
        skippedFull += 1;
        continue;
      }

      const iconId: IconId = isValidIconId(rec.iconId) ? rec.iconId : normalized.firstIconId;
      const titleId: TitleId = isValidTitleId(rec.titleId) ? rec.titleId : iconId;
      toAdd.push({ iconId, titleId, cards: normalized.cards });
    }

    if (toAdd.length === 0) {
      return {
        added: 0,
        skippedDuplicate,
        skippedInvalid,
        skippedFull,
        persisted: activeStorage !== null,
      };
    }

    const committed = commitMutation(() => {
      for (let i = toAdd.length - 1; i >= 0; i -= 1) {
        const item = toAdd[i]!;
        const { seq, id } = allocateSeqAndId();
        const saved: SavedCollection = {
          id,
          iconId: item.iconId,
          titleId: item.titleId,
          cards: item.cards,
          seq,
        };
        collections.unshift(saved);
      }
      return toAdd.length;
    });

    if (!committed.ok) {
      return {
        added: 0,
        skippedDuplicate,
        skippedInvalid,
        skippedFull,
        persisted: false,
      };
    }

    return {
      added: committed.value,
      skippedDuplicate,
      skippedInvalid,
      skippedFull,
      persisted: committed.persisted,
    };
  }

  function count(): number {
    return collections.length;
  }

  return {
    listCollections,
    getCollection,
    saveCollection,
    updateCollectionIcon,
    updateCollectionMeta,
    updateCollectionCards,
    addCardToCollection,
    deleteCollection,
    restoreCollection,
    exportCollections,
    importCollections,
    count,
  };
}

export const collectionStore: CollectionStore = createCollectionStore();
