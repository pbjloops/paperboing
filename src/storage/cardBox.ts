/**
 * Offline Card Box Storage for PaperBoing.
 *
 * Privacy & DSGVO invariants:
 * - ZERO PII, ZERO free-text fields, ZERO UUIDs, ZERO wall-clock timestamps.
 * - Persists ONLY validated `PB1:` QR payload strings, closed-enum metadata
 *   strictly derived from `decodeStage(qrText)`, and local monotonic `seq`.
 * - Resilient to corrupt/tampered localStorage JSON, Safari Private Mode
 *   (graceful in-memory fallback with `persisted: false`), and
 *   `QuotaExceededError` (atomic in-memory rollback).
 */

import { decodeStage, encodeStage } from '../core/codec';
import {
  cloneStage,
  type IconId,
  type StageData,
  type ThemeId,
  type TitleId,
} from '../core/types';
import type { ExportedPackV1 } from './collections';

export const CARD_BOX_LIMITS = {
  STORAGE_KEY: 'paperboing_cardbox_v1',
  SCHEMA_VERSION: 1,
  MAX_CARDS: 36, // 4 full 9-up A4 sheets (~12KB max localStorage)
} as const;

export type CardSource = 'created' | 'scanned' | 'remixed';

export interface SavedCard {
  readonly id: string; // opaque local key e.g. 'card-1'
  readonly qrText: string; // validated PB1:... string
  readonly titleId: TitleId; // always derived from decodeStage(qrText)
  readonly iconId: IconId; // always derived from decodeStage(qrText)
  readonly themeId: ThemeId; // always derived from decodeStage(qrText)
  readonly twoPlayer: boolean; // always derived from decodeStage(qrText)
  readonly qrChars: number; // qrText.length
  readonly source: CardSource; // closed enum
  readonly seq: number; // local monotonic order (newest first)
}

export type CardBoxErrorCode =
  | 'INVALID_STAGE'
  | 'INVALID_QR'
  | 'DECK_FULL'
  | 'NOT_FOUND'
  | 'QUOTA_EXCEEDED';

export type CardBoxResult<T> =
  | { ok: true; value: T; persisted: boolean }
  | { ok: false; code: CardBoxErrorCode };

export interface DeckExportV1 {
  format: 'paperboing-deck';
  version: 1;
  cards: string[]; // validated PB1:... strings (newest-first)
  packs?: ExportedPackV1[];
}

export type DeckImportErrorCode = 'INVALID_JSON' | 'INVALID_FORMAT' | 'QUOTA_EXCEEDED';

export interface DeckImportSummary {
  added: number;
  skippedDuplicate: number;
  skippedInvalid: number;
  skippedFull: number;
  total: number;
  persisted: boolean;
  importedPacks?: unknown[];
}

export type DeckImportResult =
  | { ok: true; value: DeckImportSummary }
  | { ok: false; code: DeckImportErrorCode };

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface CardBoxStore {
  listCards(): SavedCard[];
  getCard(id: string): { card: SavedCard; stage: StageData } | null;
  hasQrText(qrText: string): boolean;
  saveCard(stage: StageData, source?: CardSource): CardBoxResult<SavedCard>;
  saveQrText(qrText: string, source?: CardSource): CardBoxResult<SavedCard>;
  duplicateCard(id: string): CardBoxResult<SavedCard>;
  deleteCard(id: string): CardBoxResult<{ deleted: SavedCard; index: number }>;
  restoreCard(card: SavedCard, index?: number): CardBoxResult<SavedCard>;
  count(): number;
  exportDeckJson(packs?: readonly ExportedPackV1[]): string;
  importDeckJson(json: string): DeckImportResult;
}

interface PersistedDeckV1 {
  version: typeof CARD_BOX_LIMITS.SCHEMA_VERSION;
  nextSeq: number;
  cards: SavedCard[];
}

const VALID_CARD_ID_RE = /^card-[1-9]\d*$/;
const MAX_DECK_IMPORT_BYTES = 256 * 1024;

function exceedsMaxImportBytes(str: string): boolean {
  if (str.length > MAX_DECK_IMPORT_BYTES) {
    return true;
  }
  if (str.length * 3 <= MAX_DECK_IMPORT_BYTES) {
    return false;
  }
  let bytes = 0;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
    if (bytes > MAX_DECK_IMPORT_BYTES) {
      return true;
    }
  }
  return false;
}

function isCardSource(value: unknown): value is CardSource {
  return value === 'created' || value === 'scanned' || value === 'remixed';
}

function normalizeSource(value: unknown, fallback: CardSource): CardSource {
  return isCardSource(value) ? value : fallback;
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
  if (e.code === 22 || e.code === 1014) {
    return true;
  }
  return false;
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

function buildSavedCard(
  id: string,
  qrText: string,
  stage: StageData,
  source: CardSource,
  seq: number,
): SavedCard {
  return {
    id,
    qrText,
    titleId: stage.titleId,
    iconId: stage.iconId,
    themeId: stage.themeId,
    twoPlayer: stage.twoPlayer,
    qrChars: qrText.length,
    source,
    seq,
  };
}

function cloneSavedCard(card: SavedCard): SavedCard {
  return {
    id: card.id,
    qrText: card.qrText,
    titleId: card.titleId,
    iconId: card.iconId,
    themeId: card.themeId,
    twoPlayer: card.twoPlayer,
    qrChars: card.qrChars,
    source: card.source,
    seq: card.seq,
  };
}

/**
 * Creates a validated, offline-first CardBoxStore backed by `storage`
 * (or session-only memory when `storage` is null or unavailable).
 */
export function createCardBox(storage?: StorageLike | null): CardBoxStore {
  let activeStorage: StorageLike | null =
    storage === null ? null : storage === undefined ? resolveDefaultStorage() : storage;

  let cards: SavedCard[] = [];
  let nextSeq = 1;

  // Hydrate and strictly re-validate every stored entry on startup
  if (activeStorage !== null) {
    let rawJson: string | null = null;
    try {
      rawJson = activeStorage.getItem(CARD_BOX_LIMITS.STORAGE_KEY);
    } catch {
      // Blocked storage read -> fall back cleanly to in-memory session deck
      activeStorage = null;
      rawJson = null;
    }

    if (typeof rawJson === 'string' && rawJson.length > 0) {
      try {
        const parsed: unknown = JSON.parse(rawJson);
        if (parsed && typeof parsed === 'object') {
          const obj = parsed as { version?: unknown; nextSeq?: unknown; cards?: unknown };
          if (obj.version === CARD_BOX_LIMITS.SCHEMA_VERSION && Array.isArray(obj.cards)) {
            const seenQr = new Set<string>();
            const seenIds = new Set<string>();
            const loaded: SavedCard[] = [];
            let maxSeq = 0;

            for (let i = 0; i < obj.cards.length; i += 1) {
              if (loaded.length >= CARD_BOX_LIMITS.MAX_CARDS) {
                break;
              }
              const entry = obj.cards[i];
              if (!entry || typeof entry !== 'object') {
                continue;
              }
              const rec = entry as {
                id?: unknown;
                qrText?: unknown;
                source?: unknown;
                seq?: unknown;
              };
              if (typeof rec.qrText !== 'string') {
                continue;
              }
              const decoded = decodeStage(rec.qrText);
              if (!decoded.ok) {
                continue;
              }
              const normalizedQr = rec.qrText.trim();
              if (seenQr.has(normalizedQr)) {
                continue;
              }
              seenQr.add(normalizedQr);

              const seq =
                typeof rec.seq === 'number' && Number.isInteger(rec.seq) && rec.seq >= 1
                  ? rec.seq
                  : maxSeq + 1;
              if (seq > maxSeq) {
                maxSeq = seq;
              }

              let id =
                typeof rec.id === 'string' && VALID_CARD_ID_RE.test(rec.id) && !seenIds.has(rec.id)
                  ? rec.id
                  : `card-${seq}`;
              while (seenIds.has(id)) {
                maxSeq += 1;
                id = `card-${maxSeq}`;
              }
              seenIds.add(id);

              const source = normalizeSource(rec.source, 'created');
              loaded.push(buildSavedCard(id, normalizedQr, decoded.stage, source, seq));
            }

            cards = loaded;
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
        // Corrupt JSON -> ignore and start with clean empty deck
        cards = [];
        nextSeq = 1;
      }
    }
  }

  function findByQrText(normalizedQr: string): SavedCard | undefined {
    for (let i = 0; i < cards.length; i += 1) {
      const c = cards[i];
      if (c && c.qrText === normalizedQr) {
        return c;
      }
    }
    return undefined;
  }

  function hasId(id: string): boolean {
    for (let i = 0; i < cards.length; i += 1) {
      const c = cards[i];
      if (c && c.id === id) {
        return true;
      }
    }
    return false;
  }

  function allocateSeqAndId(): { seq: number; id: string } {
    let seq = nextSeq;
    let id = `card-${seq}`;
    while (hasId(id)) {
      seq += 1;
      id = `card-${seq}`;
    }
    nextSeq = seq + 1;
    return { seq, id };
  }

  function commitMutation<T>(mutate: () => T): CardBoxResult<T> {
    const prevCards = cards.slice();
    const prevNextSeq = nextSeq;

    const value = mutate();

    if (activeStorage === null) {
      return { ok: true, value, persisted: false };
    }

    const payload: PersistedDeckV1 = {
      version: CARD_BOX_LIMITS.SCHEMA_VERSION,
      nextSeq,
      cards,
    };

    try {
      activeStorage.setItem(CARD_BOX_LIMITS.STORAGE_KEY, JSON.stringify(payload));
      return { ok: true, value, persisted: true };
    } catch (err) {
      if (isQuotaExceededError(err)) {
        // Atomic rollback of in-memory deck on quota exhaustion
        cards = prevCards;
        nextSeq = prevNextSeq;
        return { ok: false, code: 'QUOTA_EXCEEDED' };
      }
      // Storage blocked (e.g. Safari Private Mode SecurityError) -> session-only fallback
      activeStorage = null;
      return { ok: true, value, persisted: false };
    }
  }

  function listCards(): SavedCard[] {
    return cards.map((c) => cloneSavedCard(c));
  }

  function getCard(id: string): { card: SavedCard; stage: StageData } | null {
    if (typeof id !== 'string' || id.length === 0) {
      return null;
    }
    for (let i = 0; i < cards.length; i += 1) {
      const c = cards[i];
      if (c && c.id === id) {
        const decoded = decodeStage(c.qrText);
        if (!decoded.ok) {
          return null;
        }
        return { card: cloneSavedCard(c), stage: decoded.stage };
      }
    }
    return null;
  }

  function hasQrText(qrText: string): boolean {
    if (typeof qrText !== 'string') {
      return false;
    }
    const normalized = qrText.trim();
    if (normalized.length === 0) {
      return false;
    }
    return findByQrText(normalized) !== undefined;
  }

  function saveCard(stage: StageData, source: CardSource = 'created'): CardBoxResult<SavedCard> {
    const encoded = encodeStage(stage);
    if (!encoded.ok) {
      return { ok: false, code: 'INVALID_STAGE' };
    }
    const decoded = decodeStage(encoded.qrText);
    if (!decoded.ok) {
      return { ok: false, code: 'INVALID_STAGE' };
    }

    const existing = findByQrText(encoded.qrText);
    if (existing) {
      return {
        ok: true,
        value: cloneSavedCard(existing),
        persisted: activeStorage !== null,
      };
    }

    if (cards.length >= CARD_BOX_LIMITS.MAX_CARDS) {
      return { ok: false, code: 'DECK_FULL' };
    }

    const safeSource = normalizeSource(source, 'created');
    return commitMutation(() => {
      const { seq, id } = allocateSeqAndId();
      const saved = buildSavedCard(id, encoded.qrText, decoded.stage, safeSource, seq);
      cards.unshift(saved);
      return cloneSavedCard(saved);
    });
  }

  function saveQrText(qrText: string, source: CardSource = 'scanned'): CardBoxResult<SavedCard> {
    if (typeof qrText !== 'string') {
      return { ok: false, code: 'INVALID_QR' };
    }
    const decoded = decodeStage(qrText);
    if (!decoded.ok) {
      return { ok: false, code: 'INVALID_QR' };
    }
    const normalizedQr = qrText.trim();

    const existing = findByQrText(normalizedQr);
    if (existing) {
      return {
        ok: true,
        value: cloneSavedCard(existing),
        persisted: activeStorage !== null,
      };
    }

    if (cards.length >= CARD_BOX_LIMITS.MAX_CARDS) {
      return { ok: false, code: 'DECK_FULL' };
    }

    const safeSource = normalizeSource(source, 'scanned');
    return commitMutation(() => {
      const { seq, id } = allocateSeqAndId();
      const saved = buildSavedCard(id, normalizedQr, decoded.stage, safeSource, seq);
      cards.unshift(saved);
      return cloneSavedCard(saved);
    });
  }

  function duplicateCard(id: string): CardBoxResult<SavedCard> {
    if (typeof id !== 'string' || id.length === 0) {
      return { ok: false, code: 'NOT_FOUND' };
    }
    let found: SavedCard | undefined;
    for (let i = 0; i < cards.length; i += 1) {
      const c = cards[i];
      if (c && c.id === id) {
        found = c;
        break;
      }
    }
    if (!found) {
      return { ok: false, code: 'NOT_FOUND' };
    }

    if (cards.length >= CARD_BOX_LIMITS.MAX_CARDS) {
      return { ok: false, code: 'DECK_FULL' };
    }

    const decoded = decodeStage(found.qrText);
    if (!decoded.ok) {
      return { ok: false, code: 'INVALID_QR' };
    }

    const candidate = cloneStage(decoded.stage);
    let seed = (candidate.seed + 1) & 0xffff;
    let uniqueQrText: string | null = null;
    let verifiedStage: StageData | null = null;

    // At most MAX_CARDS exist, so incrementing uint16 seed is guaranteed to find a free slot
    const maxAttempts = CARD_BOX_LIMITS.MAX_CARDS + 4;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      candidate.seed = seed;
      const enc = encodeStage(candidate);
      if (!enc.ok) {
        return { ok: false, code: 'INVALID_STAGE' };
      }
      if (!findByQrText(enc.qrText)) {
        const ver = decodeStage(enc.qrText);
        if (!ver.ok) {
          return { ok: false, code: 'INVALID_STAGE' };
        }
        uniqueQrText = enc.qrText;
        verifiedStage = ver.stage;
        break;
      }
      seed = (seed + 1) & 0xffff;
    }

    if (uniqueQrText === null || verifiedStage === null) {
      return { ok: false, code: 'INVALID_STAGE' };
    }

    const finalQrText = uniqueQrText;
    const finalStage = verifiedStage;

    return commitMutation(() => {
      const { seq, id: newId } = allocateSeqAndId();
      const saved = buildSavedCard(newId, finalQrText, finalStage, 'remixed', seq);
      cards.unshift(saved);
      return cloneSavedCard(saved);
    });
  }

  function deleteCard(id: string): CardBoxResult<{ deleted: SavedCard; index: number }> {
    if (typeof id !== 'string' || id.length === 0) {
      return { ok: false, code: 'NOT_FOUND' };
    }
    let idx = -1;
    for (let i = 0; i < cards.length; i += 1) {
      const c = cards[i];
      if (c && c.id === id) {
        idx = i;
        break;
      }
    }
    if (idx === -1) {
      return { ok: false, code: 'NOT_FOUND' };
    }

    return commitMutation(() => {
      const [removed] = cards.splice(idx, 1);
      return { deleted: cloneSavedCard(removed!), index: idx };
    });
  }

  function restoreCard(card: SavedCard, index?: number): CardBoxResult<SavedCard> {
    if (!card || typeof card !== 'object' || typeof card.qrText !== 'string') {
      return { ok: false, code: 'INVALID_QR' };
    }
    const decoded = decodeStage(card.qrText);
    if (!decoded.ok) {
      return { ok: false, code: 'INVALID_QR' };
    }
    const normalizedQr = card.qrText.trim();

    const existing = findByQrText(normalizedQr);
    if (existing) {
      return {
        ok: true,
        value: cloneSavedCard(existing),
        persisted: activeStorage !== null,
      };
    }

    if (cards.length >= CARD_BOX_LIMITS.MAX_CARDS) {
      return { ok: false, code: 'DECK_FULL' };
    }

    const safeSource = normalizeSource(card.source, 'created');

    return commitMutation(() => {
      let seq: number;
      let id: string;

      const canPreserveId =
        typeof card.id === 'string' && VALID_CARD_ID_RE.test(card.id) && !hasId(card.id);
      const canPreserveSeq =
        typeof card.seq === 'number' && Number.isInteger(card.seq) && card.seq >= 1;

      if (canPreserveId && canPreserveSeq) {
        id = card.id;
        seq = card.seq;
        if (seq >= nextSeq) {
          nextSeq = seq + 1;
        }
      } else {
        const allocated = allocateSeqAndId();
        id = allocated.id;
        seq = allocated.seq;
      }

      const restored = buildSavedCard(id, normalizedQr, decoded.stage, safeSource, seq);

      let insertAt: number;
      if (typeof index === 'number' && Number.isFinite(index)) {
        insertAt = Math.max(0, Math.min(cards.length, Math.trunc(index)));
      } else {
        insertAt = cards.length;
        for (let i = 0; i < cards.length; i += 1) {
          const existingCard = cards[i];
          if (existingCard && existingCard.seq < restored.seq) {
            insertAt = i;
            break;
          }
        }
      }

      cards.splice(insertAt, 0, restored);
      return cloneSavedCard(restored);
    });
  }

  function count(): number {
    return cards.length;
  }

  function exportDeckJson(packs?: readonly ExportedPackV1[]): string {
    const payload: DeckExportV1 = {
      format: 'paperboing-deck',
      version: CARD_BOX_LIMITS.SCHEMA_VERSION,
      cards: cards.map((c) => c.qrText),
    };
    if (packs && packs.length > 0) {
      payload.packs = packs.map((p) => ({
        iconId: p.iconId,
        titleId: p.titleId,
        cards: p.cards.slice(),
      }));
    }
    return JSON.stringify(payload, null, 2);
  }

  function importDeckJson(json: string): DeckImportResult {
    if (typeof json !== 'string' || exceedsMaxImportBytes(json)) {
      return { ok: false, code: 'INVALID_JSON' };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      return { ok: false, code: 'INVALID_JSON' };
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, code: 'INVALID_FORMAT' };
    }

    const obj = parsed as { format?: unknown; version?: unknown; cards?: unknown; packs?: unknown };
    if (
      obj.format !== 'paperboing-deck' ||
      obj.version !== CARD_BOX_LIMITS.SCHEMA_VERSION ||
      !Array.isArray(obj.cards)
    ) {
      return { ok: false, code: 'INVALID_FORMAT' };
    }

    const importedPacks =
      Array.isArray(obj.packs) && obj.packs.length > 0 ? obj.packs.slice() : undefined;

    const seenBatch = new Set<string>();
    const toAdd: Array<{ qrText: string; stage: StageData }> = [];
    let skippedDuplicate = 0;
    let skippedInvalid = 0;
    let skippedFull = 0;

    for (let i = 0; i < obj.cards.length; i += 1) {
      const entry = obj.cards[i];
      if (typeof entry !== 'string') {
        skippedInvalid += 1;
        continue;
      }
      const normalized = entry.trim();
      const decoded = decodeStage(normalized);
      if (!decoded.ok) {
        skippedInvalid += 1;
        continue;
      }
      if (hasQrText(normalized) || seenBatch.has(normalized)) {
        skippedDuplicate += 1;
        continue;
      }
      seenBatch.add(normalized);
      if (cards.length + toAdd.length >= CARD_BOX_LIMITS.MAX_CARDS) {
        skippedFull += 1;
        continue;
      }
      toAdd.push({ qrText: normalized, stage: decoded.stage });
    }

    if (toAdd.length === 0) {
      const summary: DeckImportSummary = {
        added: 0,
        skippedDuplicate,
        skippedInvalid,
        skippedFull,
        total: cards.length,
        persisted: activeStorage !== null,
      };
      if (importedPacks) {
        summary.importedPacks = importedPacks;
      }
      return {
        ok: true,
        value: summary,
      };
    }

    const committed = commitMutation(() => {
      for (let i = toAdd.length - 1; i >= 0; i -= 1) {
        const item = toAdd[i]!;
        const { seq, id } = allocateSeqAndId();
        const saved = buildSavedCard(id, item.qrText, item.stage, 'scanned', seq);
        cards.unshift(saved);
      }
      return toAdd.length;
    });

    if (!committed.ok) {
      return { ok: false, code: 'QUOTA_EXCEEDED' };
    }

    const summary: DeckImportSummary = {
      added: committed.value,
      skippedDuplicate,
      skippedInvalid,
      skippedFull,
      total: cards.length,
      persisted: committed.persisted,
    };
    if (importedPacks) {
      summary.importedPacks = importedPacks;
    }

    return {
      ok: true,
      value: summary,
    };
  }

  return {
    listCards,
    getCard,
    hasQrText,
    saveCard,
    saveQrText,
    duplicateCard,
    deleteCard,
    restoreCard,
    count,
    exportDeckJson,
    importDeckJson,
  };
}

export const cardBox: CardBoxStore = createCardBox();

export function listCards(): SavedCard[] {
  return cardBox.listCards();
}

export function getCard(id: string): { card: SavedCard; stage: StageData } | null {
  return cardBox.getCard(id);
}

export function hasQrText(qrText: string): boolean {
  return cardBox.hasQrText(qrText);
}

export function saveCard(stage: StageData, source?: CardSource): CardBoxResult<SavedCard> {
  return cardBox.saveCard(stage, source);
}

export function saveQrText(qrText: string, source?: CardSource): CardBoxResult<SavedCard> {
  return cardBox.saveQrText(qrText, source);
}

export function duplicateCard(id: string): CardBoxResult<SavedCard> {
  return cardBox.duplicateCard(id);
}

export function deleteCard(id: string): CardBoxResult<{ deleted: SavedCard; index: number }> {
  return cardBox.deleteCard(id);
}

export function restoreCard(card: SavedCard, index?: number): CardBoxResult<SavedCard> {
  return cardBox.restoreCard(card, index);
}

export function exportDeckJson(packs?: readonly ExportedPackV1[]): string {
  return cardBox.exportDeckJson(packs);
}

export function importDeckJson(json: string): DeckImportResult {
  return cardBox.importDeckJson(json);
}
