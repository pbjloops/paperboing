import { describe, expect, it } from 'vitest';
import { encodeStage } from '../src/core/codec';
import { getStarterPackStage } from '../src/core/presets';
import type { StorageLike } from '../src/storage/cardBox';
import {
  COLLECTION_LIMITS,
  createCollectionStore,
} from '../src/storage/collections';

function createMockStorage(initial: Record<string, string> = {}): StorageLike & {
  data: Map<string, string>;
  throwOnSet?: Error;
  throwOnGet?: Error;
} {
  const data = new Map<string, string>(Object.entries(initial));
  const mock = {
    data,
    throwOnSet: undefined as Error | undefined,
    throwOnGet: undefined as Error | undefined,
    getItem(key: string): string | null {
      if (mock.throwOnGet) throw mock.throwOnGet;
      return data.has(key) ? (data.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      if (mock.throwOnSet) throw mock.throwOnSet;
      data.set(key, value);
    },
    removeItem(key: string): void {
      data.delete(key);
    },
  };
  return mock;
}

describe('Offline Map Collection Store (src/storage/collections.ts)', () => {
  it('saves ordered collections of 2..9 maps, persists across reloads, and deduplicates exact matches', () => {
    const storage = createMockStorage();
    const store = createCollectionStore(storage);
    expect(store.count()).toBe(0);

    const s0 = getStarterPackStage(0);
    const s1 = getStarterPackStage(1);
    const s2 = getStarterPackStage(2);

    // Reject < 2 cards
    const tooFew = store.saveCollection([s0]);
    expect(tooFew.ok).toBe(false);
    if (!tooFew.ok) expect(tooFew.code).toBe('TOO_FEW_CARDS');

    // Save ordered 3-map pack
    const res = store.saveCollection([s2, s0, s1]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.persisted).toBe(true);
    expect(res.value.cards.length).toBe(3);
    expect(res.value.iconId).toBe(s2.iconId);

    // Exact same ordered stack deduplicates without adding a duplicate entry
    const dup = store.saveCollection([s2, s0, s1]);
    expect(dup.ok).toBe(true);
    expect(store.count()).toBe(1);

    // Different order IS a distinct collection
    const reordered = store.saveCollection([s0, s1, s2]);
    expect(reordered.ok).toBe(true);
    expect(store.count()).toBe(2);

    // Hydrate from persisted storage & verify exact order
    const reloaded = createCollectionStore(storage);
    expect(reloaded.count()).toBe(2);
    const resolved = reloaded.getCollection(res.value.id);
    expect(resolved).not.toBeNull();
    expect(resolved?.stages.map((st) => st.titleId)).toEqual([s2.titleId, s0.titleId, s1.titleId]);
  });

  it('caps cards per collection at 9 and total collections at 8, and supports icon updates + delete/restore', () => {
    const storage = createMockStorage();
    const store = createCollectionStore(storage);

    const twelve = Array.from({ length: 12 }, (_, i) => getStarterPackStage(i));
    const capped = store.saveCollection(twelve);
    expect(capped.ok).toBe(true);
    if (!capped.ok) return;
    expect(capped.value.cards.length).toBe(COLLECTION_LIMITS.MAX_CARDS);

    // Update closed-enum icon
    const iconRes = store.updateCollectionIcon(capped.value.id, 14);
    expect(iconRes.ok).toBe(true);
    if (iconRes.ok) expect(iconRes.value.iconId).toBe(14);

    // Fill up to MAX_COLLECTIONS (8)
    for (let i = 1; i < COLLECTION_LIMITS.MAX_COLLECTIONS; i += 1) {
      const r = store.saveCollection([getStarterPackStage(i), getStarterPackStage(i + 1)]);
      expect(r.ok).toBe(true);
    }
    expect(store.count()).toBe(COLLECTION_LIMITS.MAX_COLLECTIONS);

    const overflow = store.saveCollection([getStarterPackStage(0), getStarterPackStage(15)]);
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.code).toBe('COLLECTIONS_FULL');

    // Delete + restore
    const del = store.deleteCollection(capped.value.id);
    expect(del.ok).toBe(true);
    expect(store.count()).toBe(COLLECTION_LIMITS.MAX_COLLECTIONS - 1);
    if (!del.ok) return;

    const rest = store.restoreCollection(del.value.deleted, del.value.index);
    expect(rest.ok).toBe(true);
    expect(store.count()).toBe(COLLECTION_LIMITS.MAX_COLLECTIONS);
  });

  it('survives corrupt JSON, invalid QR strings, Safari Private Mode, and QuotaExceededError rollback', () => {
    const corrupt = createMockStorage({
      [COLLECTION_LIMITS.STORAGE_KEY]: '{not-valid-json',
    });
    const sCorrupt = createCollectionStore(corrupt);
    expect(sCorrupt.count()).toBe(0);

    // Tampered storage with invalid cards is safely stripped
    const enc0 = encodeStage(getStarterPackStage(0));
    const enc1 = encodeStage(getStarterPackStage(1));
    expect(enc0.ok && enc1.ok).toBe(true);
    if (!enc0.ok || !enc1.ok) return;

    const tampered = createMockStorage({
      [COLLECTION_LIMITS.STORAGE_KEY]: JSON.stringify({
        version: 1,
        nextSeq: 2,
        collections: [
          { id: 'col-1', iconId: 999, cards: ['BAD_QR', enc0.qrText, enc1.qrText], seq: 1 },
          { id: 'col-2', iconId: 0, cards: ['ONLY_BAD'], seq: 2 },
        ],
      }),
    });
    const sTampered = createCollectionStore(tampered);
    expect(sTampered.count()).toBe(1);
    const list = sTampered.listCollections();
    expect(list[0]?.cards).toEqual([enc0.qrText, enc1.qrText]);
    expect(list[0]?.iconId).toBe(getStarterPackStage(0).iconId);

    // QuotaExceededError performs atomic rollback
    const quotaStorage = createMockStorage();
    const sQuota = createCollectionStore(quotaStorage);
    const quotaErr = new Error('Quota exceeded');
    quotaErr.name = 'QuotaExceededError';
    quotaStorage.throwOnSet = quotaErr;
    const failed = sQuota.saveCollection([getStarterPackStage(0), getStarterPackStage(1)]);
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.code).toBe('QUOTA_EXCEEDED');
    expect(sQuota.count()).toBe(0);

    // Safari Private Mode SecurityError falls back cleanly to in-memory session store
    const privStorage = createMockStorage();
    const secErr = new Error('SecurityError');
    secErr.name = 'SecurityError';
    privStorage.throwOnSet = secErr;
    const sPriv = createCollectionStore(privStorage);
    const memSave = sPriv.saveCollection([getStarterPackStage(0), getStarterPackStage(1)]);
    expect(memSave.ok).toBe(true);
    if (memSave.ok) expect(memSave.persisted).toBe(false);
    expect(sPriv.count()).toBe(1);
  });

  it('migrates legacy collections without titleId, updates meta/cards, adds cards up to 9, and exports/imports packs atomically', () => {
    const enc0 = encodeStage(getStarterPackStage(0));
    const enc1 = encodeStage(getStarterPackStage(1));
    const enc2 = encodeStage(getStarterPackStage(2));
    expect(enc0.ok && enc1.ok && enc2.ok).toBe(true);
    if (!enc0.ok || !enc1.ok || !enc2.ok) return;

    // Legacy stored collection without titleId falls back to iconId
    const storage = createMockStorage({
      [COLLECTION_LIMITS.STORAGE_KEY]: JSON.stringify({
        version: 1,
        nextSeq: 2,
        collections: [
          { id: 'col-1', iconId: 5, cards: [enc0.qrText, enc1.qrText], seq: 1 },
        ],
      }),
    });
    const store = createCollectionStore(storage);
    const initial = store.listCollections();
    expect(initial[0]?.titleId).toBe(5);

    // updateCollectionMeta updates iconId and titleId independently
    const metaRes = store.updateCollectionMeta('col-1', { iconId: 9, titleId: 12 });
    expect(metaRes.ok).toBe(true);
    if (metaRes.ok) {
      expect(metaRes.value.iconId).toBe(9);
      expect(metaRes.value.titleId).toBe(12);
    }

    // Invalid titleId rejected
    expect(store.updateCollectionMeta('col-1', { titleId: 99 as never })).toEqual({
      ok: false,
      code: 'INVALID_CARDS',
    });

    // updateCollectionCards preserves id, seq, iconId, titleId and rejects < MIN_CARDS
    expect(store.updateCollectionCards('col-1', [enc0.qrText])).toEqual({
      ok: false,
      code: 'TOO_FEW_CARDS',
    });
    const updatedCards = store.updateCollectionCards('col-1', [enc2.qrText, enc0.qrText]);
    expect(updatedCards.ok).toBe(true);
    if (updatedCards.ok) {
      expect(updatedCards.value.id).toBe('col-1');
      expect(updatedCards.value.seq).toBe(1);
      expect(updatedCards.value.iconId).toBe(9);
      expect(updatedCards.value.titleId).toBe(12);
      expect(updatedCards.value.cards).toEqual([enc2.qrText, enc0.qrText]);
    }

    // addCardToCollection deduplicates existing card and appends new card up to MAX_CARDS (9)
    const dupAdd = store.addCardToCollection('col-1', enc0.qrText);
    expect(dupAdd.ok).toBe(true);
    if (dupAdd.ok) expect(dupAdd.value.cards.length).toBe(2);

    const newAdd = store.addCardToCollection('col-1', getStarterPackStage(3));
    expect(newAdd.ok).toBe(true);
    if (newAdd.ok) expect(newAdd.value.cards.length).toBe(3);

    for (let i = 4; i <= 9; i += 1) {
      expect(store.addCardToCollection('col-1', getStarterPackStage(i)).ok).toBe(true);
    }
    expect(store.addCardToCollection('col-1', getStarterPackStage(10))).toEqual({
      ok: false,
      code: 'PACK_FULL',
    });

    // Delete & restore preserves titleId
    const del = store.deleteCollection('col-1');
    expect(del.ok).toBe(true);
    if (!del.ok) return;
    const restored = store.restoreCollection(del.value.deleted, del.value.index);
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.value.titleId).toBe(12);
      expect(restored.value.iconId).toBe(9);
    }

    // exportCollections + importCollections with dedup, invalid skipping, MAX_COLLECTIONS, and quota rollback
    const exported = store.exportCollections();
    expect(exported.length).toBe(1);
    expect(exported[0]?.iconId).toBe(9);
    expect(exported[0]?.titleId).toBe(12);

    const targetStorage = createMockStorage();
    const dst = createCollectionStore(targetStorage);
    const imp = dst.importCollections([
      exported[0],
      exported[0], // batch duplicate
      { iconId: 1, titleId: 2, cards: ['BAD'] }, // invalid
      { iconId: 3, titleId: 4, cards: [enc0.qrText, enc2.qrText] }, // valid
      null,
    ]);
    expect(imp).toEqual({
      added: 2,
      skippedDuplicate: 1,
      skippedInvalid: 2,
      skippedFull: 0,
      persisted: true,
    });
    expect(dst.count()).toBe(2);

    // QuotaExceededError during importCollections rolls back cleanly
    targetStorage.throwOnSet = Object.assign(new Error('Quota exceeded'), {
      name: 'QuotaExceededError',
    });
    const quotaImp = dst.importCollections([
      { iconId: 6, titleId: 7, cards: [enc1.qrText, enc2.qrText] },
    ]);
    expect(quotaImp).toEqual({
      added: 0,
      skippedDuplicate: 0,
      skippedInvalid: 0,
      skippedFull: 0,
      persisted: false,
    });
    expect(dst.count()).toBe(2);
  });
});
