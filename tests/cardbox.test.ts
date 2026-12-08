import { describe, expect, it } from 'vitest';
import { decodeStage, encodeStage } from '../src/core/codec';
import { STARTER_STAGES, getStarterStage } from '../src/core/presets';
import {
  QR_PREFIX,
  SCHEMA_VERSION,
  cloneStage,
  type StageData,
} from '../src/core/types';
import {
  CARD_BOX_LIMITS,
  cardBox,
  createCardBox,
  deleteCard,
  duplicateCard,
  exportDeckJson,
  getCard,
  hasQrText,
  importDeckJson,
  listCards,
  restoreCard,
  saveCard,
  saveQrText,
  type DeckExportV1,
  type SavedCard,
  type StorageLike,
} from '../src/storage/cardBox';
import {
  STUDIO_STATE_LIMITS,
  createStudioStateStore,
  studioState,
} from '../src/storage/studioState';

function makeMemoryStorage(initial?: Record<string, string>): StorageLike & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem(key: string): string | null {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      map.set(key, String(value));
    },
    removeItem(key: string): void {
      map.delete(key);
    },
    dump(): Record<string, string> {
      return Object.fromEntries(map.entries());
    },
  };
}

function makeStageWithSeed(seed: number, baseIndex = 0): StageData {
  const stage = getStarterStage(baseIndex);
  stage.seed = seed & 0xffff;
  return stage;
}

function encodeOrThrow(stage: StageData): string {
  const res = encodeStage(stage);
  if (!res.ok) {
    throw new Error(`Expected valid stage, got ${res.code}`);
  }
  return res.qrText;
}

describe('Offline Card Box Storage (src/storage/cardBox.ts)', () => {
  it('supports full CRUD lifecycle and persists across store reloads', () => {
    const storage = makeMemoryStorage();
    const box = createCardBox(storage);

    expect(box.count()).toBe(0);
    expect(box.listCards()).toEqual([]);

    const s0 = getStarterStage(0);
    const s1 = getStarterStage(1);
    const s2 = getStarterStage(2);

    const r0 = box.saveCard(s0, 'created');
    expect(r0.ok).toBe(true);
    if (!r0.ok) return;
    expect(r0.persisted).toBe(true);
    expect(r0.value.id).toBe('card-1');
    expect(r0.value.seq).toBe(1);
    expect(r0.value.source).toBe('created');
    expect(r0.value.titleId).toBe(s0.titleId);
    expect(r0.value.iconId).toBe(s0.iconId);
    expect(r0.value.themeId).toBe(s0.themeId);
    expect(r0.value.twoPlayer).toBe(s0.twoPlayer);
    expect(r0.value.qrChars).toBe(r0.value.qrText.length);

    const qr1 = encodeOrThrow(s1);
    const r1 = box.saveQrText(`  ${qr1}  `, 'scanned');
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(r1.persisted).toBe(true);
    expect(r1.value.id).toBe('card-2');
    expect(r1.value.seq).toBe(2);
    expect(r1.value.source).toBe('scanned');
    expect(r1.value.qrText).toBe(qr1);

    const r2 = box.saveCard(s2, 'remixed');
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.value.twoPlayer).toBe(true);
    expect(r2.value.seq).toBe(3);

    expect(box.count()).toBe(3);
    expect(box.hasQrText(qr1)).toBe(true);
    expect(box.hasQrText(`  ${qr1}\n`)).toBe(true);
    expect(box.hasQrText('PB1:NONEXISTENT')).toBe(false);

    // Newest-first order (descending seq)
    const listed = box.listCards();
    expect(listed.map((c) => c.id)).toEqual(['card-3', 'card-2', 'card-1']);
    expect(listed.map((c) => c.seq)).toEqual([3, 2, 1]);

    // Defensive clones: mutating returned objects must not alter store
    (listed[0] as { id: string }).id = 'mutated';
    expect(box.listCards()[0]?.id).toBe('card-3');

    // getCard returns validated card + decoded StageData
    const loaded = box.getCard('card-2');
    expect(loaded).not.toBeNull();
    expect(loaded?.card.qrText).toBe(qr1);
    expect(loaded?.stage.titleId).toBe(s1.titleId);
    expect(Array.from(loaded?.stage.tiles ?? [])).toEqual(Array.from(s1.tiles));
    expect(loaded?.stage.actors).toEqual(s1.actors);
    expect(loaded?.stage.rules).toEqual(s1.rules);
    expect(box.getCard('card-999')).toBeNull();
    expect(box.getCard('')).toBeNull();

    // Reload from backing storage -> identical deck and nextSeq continuation
    const reloaded = createCardBox(storage);
    expect(reloaded.count()).toBe(3);
    expect(reloaded.listCards()).toEqual(box.listCards());
    const r3 = reloaded.saveCard(makeStageWithSeed(999, 0));
    expect(r3.ok).toBe(true);
    if (!r3.ok) return;
    expect(r3.value.id).toBe('card-4');
    expect(r3.value.seq).toBe(4);
  });

  it('deduplicates exact qrText on saveCard and saveQrText without growing deck', () => {
    const storage = makeMemoryStorage();
    const box = createCardBox(storage);
    const stage = getStarterStage(0);
    const qrText = encodeOrThrow(stage);

    const first = box.saveCard(stage, 'created');
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const second = box.saveCard(cloneStage(stage), 'remixed');
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value).toEqual(first.value);

    const third = box.saveQrText(` ${qrText} `, 'scanned');
    expect(third.ok).toBe(true);
    if (!third.ok) return;
    expect(third.value).toEqual(first.value);

    expect(box.count()).toBe(1);
  });

  it('duplicateCard clones stage, increments seed with uint16 wraparound & collision retry, and marks source remixed', () => {
    const storage = makeMemoryStorage();
    const box = createCardBox(storage);

    const base = makeStageWithSeed(0xffff, 0);
    const saved = box.saveCard(base, 'created');
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    // Seed 0xffff -> wraps to 0
    const dup1 = box.duplicateCard(saved.value.id);
    expect(dup1.ok).toBe(true);
    if (!dup1.ok) return;
    expect(dup1.persisted).toBe(true);
    expect(dup1.value.id).not.toBe(saved.value.id);
    expect(dup1.value.qrText).not.toBe(saved.value.qrText);
    expect(dup1.value.source).toBe('remixed');
    const dec1 = decodeStage(dup1.value.qrText);
    expect(dec1.ok).toBe(true);
    if (!dec1.ok) return;
    expect(dec1.stage.seed).toBe(0);
    expect(Array.from(dec1.stage.tiles)).toEqual(Array.from(base.tiles));

    // Duplicating original again collides on seed 0 -> retries and lands on seed 1
    const dup2 = box.duplicateCard(saved.value.id);
    expect(dup2.ok).toBe(true);
    if (!dup2.ok) return;
    const dec2 = decodeStage(dup2.value.qrText);
    expect(dec2.ok).toBe(true);
    if (!dec2.ok) return;
    expect(dec2.stage.seed).toBe(1);
    expect(box.count()).toBe(3);

    // Missing id returns NOT_FOUND
    const missing = box.duplicateCard('card-9999');
    expect(missing).toEqual({ ok: false, code: 'NOT_FOUND' });
  });

  it('supports deleteCard and undo via restoreCard at exact index and natural seq order', () => {
    const storage = makeMemoryStorage();
    const box = createCardBox(storage);

    const c1 = box.saveCard(makeStageWithSeed(10, 0));
    const c2 = box.saveCard(makeStageWithSeed(20, 1));
    const c3 = box.saveCard(makeStageWithSeed(30, 2));
    expect(c1.ok && c2.ok && c3.ok).toBe(true);
    if (!c1.ok || !c2.ok || !c3.ok) return;

    // Order is [card-3, card-2, card-1]
    const del = box.deleteCard(c2.value.id);
    expect(del.ok).toBe(true);
    if (!del.ok) return;
    expect(del.persisted).toBe(true);
    expect(del.value.index).toBe(1);
    expect(del.value.deleted).toEqual(c2.value);
    expect(box.listCards().map((c) => c.id)).toEqual(['card-3', 'card-1']);

    // Undo with exact index restores card-2 to middle slot
    const restored = box.restoreCard(del.value.deleted, del.value.index);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.value).toEqual(c2.value);
    expect(box.listCards().map((c) => c.id)).toEqual(['card-3', 'card-2', 'card-1']);

    // Delete again and restore WITHOUT index -> still lands in natural seq order
    const del2 = box.deleteCard(c2.value.id);
    expect(del2.ok).toBe(true);
    if (!del2.ok) return;
    const restoredNoIdx = box.restoreCard(del2.value.deleted);
    expect(restoredNoIdx.ok).toBe(true);
    expect(box.listCards().map((c) => c.id)).toEqual(['card-3', 'card-2', 'card-1']);

    // Deleting unknown card returns NOT_FOUND
    expect(box.deleteCard('card-nope')).toEqual({ ok: false, code: 'NOT_FOUND' });

    // restoreCard rejects corrupt QR and sanitizes tampered metadata
    expect(
      box.restoreCard({ ...c2.value, qrText: 'NOT_A_PB1_CODE' }),
    ).toEqual({ ok: false, code: 'INVALID_QR' });

    const del3 = box.deleteCard(c1.value.id);
    expect(del3.ok).toBe(true);
    if (!del3.ok) return;
    const tamperedRestore = {
      ...del3.value.deleted,
      titleId: 7 as const,
      themeId: 3 as const,
      twoPlayer: true,
      qrChars: 999,
      userName: 'Alice',
    } as unknown as SavedCard;
    const cleanRestored = box.restoreCard(tamperedRestore, del3.value.index);
    expect(cleanRestored.ok).toBe(true);
    if (!cleanRestored.ok) return;
    expect(cleanRestored.value.titleId).toBe(STARTER_STAGES[0]!.titleId);
    expect(cleanRestored.value.themeId).toBe(STARTER_STAGES[0]!.themeId);
    expect(cleanRestored.value.twoPlayer).toBe(false);
    expect(cleanRestored.value.qrChars).toBe(del3.value.deleted.qrText.length);
    expect('userName' in cleanRestored.value).toBe(false);
  });

  it('rejects corrupt, invalid, and non-PB1 inputs on write', () => {
    const box = createCardBox(makeMemoryStorage());

    const invalidStage = cloneStage(getStarterStage(0));
    (invalidStage as { version: number }).version = 99;
    expect(box.saveCard(invalidStage)).toEqual({ ok: false, code: 'INVALID_STAGE' });

    const badTiles = cloneStage(getStarterStage(0));
    badTiles.tiles = new Uint8Array(10);
    expect(box.saveCard(badTiles)).toEqual({ ok: false, code: 'INVALID_STAGE' });

    expect(box.saveCard(null as unknown as StageData)).toEqual({
      ok: false,
      code: 'INVALID_STAGE',
    });

    const validQr = encodeOrThrow(getStarterStage(0));
    const flippedCrc =
      validQr.slice(0, -1) + (validQr.endsWith('0') ? '1' : '0');

    const badQrInputs = [
      '',
      '   ',
      'https://example.com/game',
      'PB2:123456',
      'PB1:!!!NOT_BASE45!!!',
      'PB1:1234',
      flippedCrc,
    ];
    for (const bad of badQrInputs) {
      expect(box.saveQrText(bad)).toEqual({ ok: false, code: 'INVALID_QR' });
    }
    expect(box.count()).toBe(0);
  });

  it('silently drops corrupt/tampered JSON entries and recomputes metadata on read', () => {
    const validStage = getStarterStage(1);
    const validQr = encodeOrThrow(validStage);
    const tamperedPayload = {
      version: CARD_BOX_LIMITS.SCHEMA_VERSION,
      nextSeq: 10,
      cards: [
        {
          id: 'card-5',
          qrText: validQr,
          // Tampered metadata + illicit PII/free-text/timestamp fields
          titleId: 7,
          iconId: 7,
          themeId: 3,
          twoPlayer: true,
          qrChars: 1,
          source: 'scanned',
          seq: 5,
          playerName: 'Secret Kid Name',
          email: 'kid@example.com',
          notes: 'free text note',
          createdAt: 1700000000000,
        },
        // Duplicate QR should be dropped
        {
          id: 'card-6',
          qrText: validQr,
          source: 'created',
          seq: 6,
        },
        // Corrupt CRC should be dropped
        {
          id: 'card-7',
          qrText: validQr.slice(0, -1) + (validQr.endsWith('A') ? 'B' : 'A'),
          source: 'created',
          seq: 7,
        },
        // Non-PB1 string should be dropped
        {
          id: 'card-8',
          qrText: 'https://evil.example/payload',
          source: 'scanned',
          seq: 8,
        },
        // Malformed entry
        null,
        'garbage',
      ],
    };

    const storage = makeMemoryStorage({
      [CARD_BOX_LIMITS.STORAGE_KEY]: JSON.stringify(tamperedPayload),
    });

    const box = createCardBox(storage);
    expect(box.count()).toBe(1);
    const [card] = box.listCards();
    expect(card).toBeDefined();
    if (!card) return;

    // Metadata strictly recomputed from decodeStage(validQr)
    expect(card.id).toBe('card-5');
    expect(card.qrText).toBe(validQr);
    expect(card.titleId).toBe(validStage.titleId);
    expect(card.iconId).toBe(validStage.iconId);
    expect(card.themeId).toBe(validStage.themeId);
    expect(card.twoPlayer).toBe(validStage.twoPlayer);
    expect(card.qrChars).toBe(validQr.length);
    expect(card.source).toBe('scanned');
    expect(card.seq).toBe(5);
    expect(Object.keys(card).sort()).toEqual([
      'iconId',
      'id',
      'qrChars',
      'qrText',
      'seq',
      'source',
      'themeId',
      'titleId',
      'twoPlayer',
    ]);

    // Totally corrupt JSON or wrong schema version starts clean without throwing
    const badJsonBox = createCardBox(
      makeMemoryStorage({ [CARD_BOX_LIMITS.STORAGE_KEY]: '{not-valid-json' }),
    );
    expect(badJsonBox.count()).toBe(0);

    const wrongVersionBox = createCardBox(
      makeMemoryStorage({
        [CARD_BOX_LIMITS.STORAGE_KEY]: JSON.stringify({
          version: 99,
          nextSeq: 2,
          cards: [{ id: 'card-1', qrText: validQr, source: 'created', seq: 1 }],
        }),
      }),
    );
    expect(wrongVersionBox.count()).toBe(0);

    // Tampered PII card ID is replaced with opaque local 'card-<seq>'
    const piiIdBox = createCardBox(
      makeMemoryStorage({
        [CARD_BOX_LIMITS.STORAGE_KEY]: JSON.stringify({
          version: 1,
          nextSeq: 2,
          cards: [{ id: 'alice-personal-uuid', qrText: validQr, source: 'evil', seq: 3 }],
        }),
      }),
    );
    expect(piiIdBox.listCards()[0]?.id).toBe('card-3');
    expect(piiIdBox.listCards()[0]?.source).toBe('created');
  });

  it('falls back seamlessly to in-memory session deck when storage is null or blocked (Safari Private Mode)', () => {
    // Explicit null storage
    const memBox = createCardBox(null);
    const saved = memBox.saveCard(getStarterStage(0), 'created');
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.persisted).toBe(false);
    expect(memBox.count()).toBe(1);

    const dup = memBox.duplicateCard(saved.value.id);
    expect(dup.ok).toBe(true);
    if (!dup.ok) return;
    expect(dup.persisted).toBe(false);
    expect(memBox.count()).toBe(2);

    // Blocked getItem (SecurityError)
    const blockedGetStorage: StorageLike = {
      getItem() {
        const err = new Error('Blocked');
        err.name = 'SecurityError';
        throw err;
      },
      setItem() {
        const err = new Error('Blocked');
        err.name = 'SecurityError';
        throw err;
      },
      removeItem() {},
    };
    const boxGetBlocked = createCardBox(blockedGetStorage);
    const rBlocked = boxGetBlocked.saveCard(getStarterStage(1));
    expect(rBlocked.ok).toBe(true);
    if (!rBlocked.ok) return;
    expect(rBlocked.persisted).toBe(false);
    expect(boxGetBlocked.count()).toBe(1);

    // getItem succeeds, setItem throws SecurityError (Safari Private Mode write block)
    const blockedSetStorage: StorageLike = {
      getItem() {
        return null;
      },
      setItem() {
        const err = new Error('Private mode blocked');
        err.name = 'SecurityError';
        throw err;
      },
      removeItem() {},
    };
    const boxSetBlocked = createCardBox(blockedSetStorage);
    const rSetBlocked = boxSetBlocked.saveCard(getStarterStage(2));
    expect(rSetBlocked.ok).toBe(true);
    if (!rSetBlocked.ok) return;
    expect(rSetBlocked.persisted).toBe(false);
    expect(boxSetBlocked.count()).toBe(1);
    expect(boxSetBlocked.getCard(rSetBlocked.value.id)?.stage.twoPlayer).toBe(true);
  });

  it('rolls back in-memory state atomically on QuotaExceededError across all browser error shapes', () => {
    const quotaErrors: unknown[] = [
      Object.assign(new Error('Quota exceeded'), { name: 'QuotaExceededError' }),
      Object.assign(new Error('Firefox quota'), { name: 'NS_ERROR_DOM_QUOTA_REACHED' }),
      Object.assign(new Error('Legacy Safari code 22'), { code: 22 }),
      Object.assign(new Error('Legacy Firefox code 1014'), { code: 1014 }),
    ];

    for (const quotaErr of quotaErrors) {
      let failWrites = false;
      const backing = makeMemoryStorage();
      const flakyStorage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        removeItem: (k) => backing.removeItem(k),
        setItem(k, v) {
          if (failWrites) {
            throw quotaErr;
          }
          backing.setItem(k, v);
        },
      };

      const box = createCardBox(flakyStorage);
      const initial = box.saveCard(makeStageWithSeed(1, 0));
      expect(initial.ok).toBe(true);
      if (!initial.ok) return;

      failWrites = true;

      // saveCard fails and rolls back
      const saveFail = box.saveCard(makeStageWithSeed(2, 1));
      expect(saveFail).toEqual({ ok: false, code: 'QUOTA_EXCEEDED' });
      expect(box.count()).toBe(1);
      expect(box.listCards().map((c) => c.id)).toEqual(['card-1']);

      // saveQrText fails and rolls back
      const qrFail = box.saveQrText(encodeOrThrow(makeStageWithSeed(3, 2)));
      expect(qrFail).toEqual({ ok: false, code: 'QUOTA_EXCEEDED' });
      expect(box.count()).toBe(1);

      // duplicateCard fails and rolls back
      const dupFail = box.duplicateCard('card-1');
      expect(dupFail).toEqual({ ok: false, code: 'QUOTA_EXCEEDED' });
      expect(box.count()).toBe(1);

      // deleteCard fails and rolls back (card stays intact!)
      const delFail = box.deleteCard('card-1');
      expect(delFail).toEqual({ ok: false, code: 'QUOTA_EXCEEDED' });
      expect(box.count()).toBe(1);

      // Once quota clears, nextSeq was cleanly rolled back -> next card is still card-2
      failWrites = false;
      const recovered = box.saveCard(makeStageWithSeed(2, 1));
      expect(recovered.ok).toBe(true);
      if (!recovered.ok) return;
      expect(recovered.value.id).toBe('card-2');
      expect(recovered.value.seq).toBe(2);
    }
  });

  it('enforces CARD_BOX_LIMITS.MAX_CARDS (36) with DECK_FULL and allows dedup when full', () => {
    const storage = makeMemoryStorage();
    const box = createCardBox(storage);

    const savedIds: string[] = [];
    for (let i = 0; i < CARD_BOX_LIMITS.MAX_CARDS; i += 1) {
      const res = box.saveCard(makeStageWithSeed(1000 + i, i % 3));
      expect(res.ok).toBe(true);
      if (res.ok) {
        savedIds.push(res.value.id);
      }
    }
    expect(box.count()).toBe(CARD_BOX_LIMITS.MAX_CARDS);

    // 37th unique card fails with DECK_FULL
    const extraStage = makeStageWithSeed(5000, 0);
    expect(box.saveCard(extraStage)).toEqual({ ok: false, code: 'DECK_FULL' });
    expect(box.saveQrText(encodeOrThrow(extraStage))).toEqual({ ok: false, code: 'DECK_FULL' });
    expect(box.duplicateCard(savedIds[0]!)).toEqual({ ok: false, code: 'DECK_FULL' });

    // Saving an already-present card still deduplicates cleanly even when full
    const existingStage = makeStageWithSeed(1000, 0);
    const dedup = box.saveCard(existingStage);
    expect(dedup.ok).toBe(true);
    expect(box.count()).toBe(CARD_BOX_LIMITS.MAX_CARDS);

    // Deleting 1 card frees a slot for 1 new card
    const removed = box.deleteCard(savedIds[0]!);
    expect(removed.ok).toBe(true);
    expect(box.count()).toBe(CARD_BOX_LIMITS.MAX_CARDS - 1);
    const addedAfterDelete = box.saveCard(extraStage);
    expect(addedAfterDelete.ok).toBe(true);
    expect(box.count()).toBe(CARD_BOX_LIMITS.MAX_CARDS);

    // Restoring deleted card when full again returns DECK_FULL
    if (removed.ok) {
      expect(box.restoreCard(removed.value.deleted, removed.value.index)).toEqual({
        ok: false,
        code: 'DECK_FULL',
      });
    }

    // Stored JSON with > MAX_CARDS valid entries is clamped to MAX_CARDS on load
    const bloatedCards = Array.from({ length: CARD_BOX_LIMITS.MAX_CARDS + 5 }, (_, idx) => ({
      id: `card-${idx + 1}`,
      qrText: encodeOrThrow(makeStageWithSeed(2000 + idx, idx % 3)),
      source: 'created',
      seq: idx + 1,
    }));
    const clampedBox = createCardBox(
      makeMemoryStorage({
        [CARD_BOX_LIMITS.STORAGE_KEY]: JSON.stringify({
          version: CARD_BOX_LIMITS.SCHEMA_VERSION,
          nextSeq: bloatedCards.length + 1,
          cards: bloatedCards,
        }),
      }),
    );
    expect(clampedBox.count()).toBe(CARD_BOX_LIMITS.MAX_CARDS);
  });

  it('persists ZERO PII, ZERO free-text, ZERO UUIDs, and ZERO wall-clock timestamps', () => {
    const storage = makeMemoryStorage();
    const box = createCardBox(storage);

    box.saveCard(getStarterStage(0), 'created');
    box.saveQrText(encodeOrThrow(getStarterStage(1)), 'scanned');
    box.saveCard(getStarterStage(2), 'remixed');

    const raw = storage.getItem(CARD_BOX_LIMITS.STORAGE_KEY);
    expect(raw).not.toBeNull();
    if (!raw) return;

    const parsed = JSON.parse(raw) as {
      version: number;
      nextSeq: number;
      cards: Array<Record<string, unknown>>;
    };

    expect(Object.keys(parsed).sort()).toEqual(['cards', 'nextSeq', 'version']);
    expect(parsed.version).toBe(SCHEMA_VERSION);
    expect(parsed.nextSeq).toBe(4);
    expect(parsed.cards.length).toBe(3);

    const uuidRe = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    const isoDateRe = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
    expect(uuidRe.test(raw)).toBe(false);
    expect(isoDateRe.test(raw)).toBe(false);

    for (const card of parsed.cards) {
      expect(Object.keys(card).sort()).toEqual([
        'iconId',
        'id',
        'qrChars',
        'qrText',
        'seq',
        'source',
        'themeId',
        'titleId',
        'twoPlayer',
      ]);
      expect(String(card.id)).toMatch(/^card-[1-9]\d*$/);
      expect(String(card.qrText).startsWith(QR_PREFIX)).toBe(true);
      expect(['created', 'scanned', 'remixed']).toContain(card.source);
      expect(typeof card.titleId).toBe('number');
      expect(typeof card.iconId).toBe('number');
      expect(typeof card.themeId).toBe('number');
      expect(typeof card.twoPlayer).toBe('boolean');
      // seq is a small local monotonic integer, never an epoch ms wall-clock timestamp
      expect(Number(card.seq)).toBeGreaterThanOrEqual(1);
      expect(Number(card.seq)).toBeLessThan(1000);
    }
  });

  it('exposes working default singleton cardBox and bound convenience functions', () => {
    expect(typeof cardBox.listCards).toBe('function');
    expect(typeof listCards).toBe('function');
    expect(typeof getCard).toBe('function');
    expect(typeof hasQrText).toBe('function');
    expect(typeof saveCard).toBe('function');
    expect(typeof saveQrText).toBe('function');
    expect(typeof duplicateCard).toBe('function');
    expect(typeof deleteCard).toBe('function');
    expect(typeof restoreCard).toBe('function');
    expect(typeof exportDeckJson).toBe('function');
    expect(typeof importDeckJson).toBe('function');

    const initialCount = listCards().length;
    const stage = makeStageWithSeed(42424, 0);
    const saved = saveCard(stage, 'created');
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    expect(hasQrText(saved.value.qrText)).toBe(true);
    expect(getCard(saved.value.id)?.stage.seed).toBe(42424);

    const dup = duplicateCard(saved.value.id);
    expect(dup.ok).toBe(true);

    // Clean up singleton after test
    if (dup.ok) {
      const delDup = deleteCard(dup.value.id);
      expect(delDup.ok).toBe(true);
    }
    const delOrig = deleteCard(saved.value.id);
    expect(delOrig.ok).toBe(true);
    if (delOrig.ok) {
      const restored = restoreCard(delOrig.value.deleted, delOrig.value.index);
      expect(restored.ok).toBe(true);
      expect(deleteCard(saved.value.id).ok).toBe(true);
    }
    expect(listCards().length).toBe(initialCount);
  });

  it('exportDeckJson and importDeckJson round-trip paperboing-deck v1 with zero PII, dedupe, 36-card cap, and atomic quota rollback', () => {
    const srcStorage = makeMemoryStorage();
    const srcBox = createCardBox(srcStorage);
    const s0 = makeStageWithSeed(101, 0);
    const s1 = makeStageWithSeed(102, 1);
    const s2 = makeStageWithSeed(103, 2);
    srcBox.saveCard(s0, 'created');
    srcBox.saveCard(s1, 'scanned');
    srcBox.saveCard(s2, 'remixed');

    const exported = srcBox.exportDeckJson();
    const uuidRe = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    const isoDateRe = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
    expect(uuidRe.test(exported)).toBe(false);
    expect(isoDateRe.test(exported)).toBe(false);

    const parsedExport = JSON.parse(exported) as DeckExportV1;
    expect(Object.keys(parsedExport).sort()).toEqual(['cards', 'format', 'version']);
    expect(parsedExport.format).toBe('paperboing-deck');
    expect(parsedExport.version).toBe(1);
    expect(parsedExport.cards).toEqual([
      encodeOrThrow(s2),
      encodeOrThrow(s1),
      encodeOrThrow(s0),
    ]);

    // Error handling: corrupt JSON, > 256KB payload, wrong format/version/cards
    const dstStorage = makeMemoryStorage();
    const dstBox = createCardBox(dstStorage);
    expect(dstBox.importDeckJson('{bad-json')).toEqual({ ok: false, code: 'INVALID_JSON' });
    expect(dstBox.importDeckJson(' '.repeat(256 * 1024 + 5))).toEqual({
      ok: false,
      code: 'INVALID_JSON',
    });
    expect(
      dstBox.importDeckJson(JSON.stringify({ format: 'other-app', version: 1, cards: [] })),
    ).toEqual({ ok: false, code: 'INVALID_FORMAT' });
    expect(
      dstBox.importDeckJson(JSON.stringify({ format: 'paperboing-deck', version: 2, cards: [] })),
    ).toEqual({ ok: false, code: 'INVALID_FORMAT' });
    expect(
      dstBox.importDeckJson(JSON.stringify({ format: 'paperboing-deck', version: 1, cards: 'nope' })),
    ).toEqual({ ok: false, code: 'INVALID_FORMAT' });

    // Pre-populate dstBox with s0 so we test existing-deck dedupe + intra-batch dedupe + invalid filtering
    const existing = dstBox.saveCard(s0, 'created');
    expect(existing.ok).toBe(true);

    const mixedPayload = JSON.stringify({
      format: 'paperboing-deck',
      version: 1,
      cards: [
        encodeOrThrow(s0), // already in dstBox -> skippedDuplicate
        encodeOrThrow(s1), // new -> added
        encodeOrThrow(s1), // intra-batch duplicate -> skippedDuplicate
        'PB1:CORRUPT_CRC', // invalid -> skippedInvalid
        'https://example.com', // invalid -> skippedInvalid
        12345, // invalid -> skippedInvalid
        encodeOrThrow(s2), // new -> added
      ],
    });
    const imp = dstBox.importDeckJson(mixedPayload);
    expect(imp).toEqual({
      ok: true,
      value: {
        added: 2,
        skippedDuplicate: 2,
        skippedInvalid: 3,
        skippedFull: 0,
        total: 3,
        persisted: true,
      },
    });
    expect(dstBox.count()).toBe(3);
    // Existing card s0 was NOT overwritten (still 'created' with id card-1)
    expect(dstBox.listCards().find((c) => c.qrText === encodeOrThrow(s0))?.source).toBe('created');
    expect(dstBox.listCards().find((c) => c.qrText === encodeOrThrow(s1))?.source).toBe('scanned');

    // Merge up to MAX_CARDS (36): fill 34 existing, import 5 new -> adds 2, skips 3 full
    const capBox = createCardBox(makeMemoryStorage());
    for (let i = 0; i < CARD_BOX_LIMITS.MAX_CARDS - 2; i += 1) {
      expect(capBox.saveCard(makeStageWithSeed(3000 + i, i % 3)).ok).toBe(true);
    }
    const overflowDeck = JSON.stringify({
      format: 'paperboing-deck',
      version: 1,
      cards: Array.from({ length: 5 }, (_, i) => encodeOrThrow(makeStageWithSeed(4000 + i, i % 3))),
    });
    const capRes = capBox.importDeckJson(overflowDeck);
    expect(capRes).toEqual({
      ok: true,
      value: {
        added: 2,
        skippedDuplicate: 0,
        skippedInvalid: 0,
        skippedFull: 3,
        total: CARD_BOX_LIMITS.MAX_CARDS,
        persisted: true,
      },
    });
    expect(capBox.count()).toBe(CARD_BOX_LIMITS.MAX_CARDS);

    // Atomic QUOTA_EXCEEDED rollback during importDeckJson
    let failWrites = false;
    const backing = makeMemoryStorage();
    const quotaStorage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      removeItem: (k) => backing.removeItem(k),
      setItem(k, v) {
        if (failWrites) {
          throw Object.assign(new Error('Quota exceeded'), { name: 'QuotaExceededError' });
        }
        backing.setItem(k, v);
      },
    };
    const qBox = createCardBox(quotaStorage);
    expect(qBox.saveCard(s0, 'created').ok).toBe(true);
    failWrites = true;
    expect(qBox.importDeckJson(exported)).toEqual({ ok: false, code: 'QUOTA_EXCEEDED' });
    expect(qBox.count()).toBe(1);
    expect(qBox.listCards().map((c) => c.id)).toEqual(['card-1']);

    // Once quota clears, nextSeq was rolled back cleanly -> next saved card is card-2
    failWrites = false;
    const afterRollback = qBox.saveCard(s1, 'created');
    expect(afterRollback.ok).toBe(true);
    if (afterRollback.ok) {
      expect(afterRollback.value.id).toBe('card-2');
      expect(afterRollback.value.seq).toBe(2);
    }

    // exportDeckJson(packs) includes packs only when non-empty, and importDeckJson surfaces importedPacks even if all cards are duplicates
    const packs = [{ iconId: 2 as const, titleId: 5 as const, cards: [encodeOrThrow(s0), encodeOrThrow(s1)] }];
    const withPacksJson = srcBox.exportDeckJson(packs);
    const parsedWithPacks = JSON.parse(withPacksJson) as DeckExportV1;
    expect(parsedWithPacks.packs).toEqual(packs);

    const dupCardBox = createCardBox(makeMemoryStorage());
    dupCardBox.saveCard(s0, 'created');
    dupCardBox.saveCard(s1, 'created');
    dupCardBox.saveCard(s2, 'created');
    const dupImport = dupCardBox.importDeckJson(withPacksJson);
    expect(dupImport.ok).toBe(true);
    if (dupImport.ok) {
      expect(dupImport.value.added).toBe(0);
      expect(dupImport.value.skippedDuplicate).toBe(3);
      expect(dupImport.value.importedPacks).toEqual(packs);
    }
  });
});

describe('Offline Studio Draft & Seal Storage (src/storage/studioState.ts)', () => {
  it('saves, loads, clears, and persists validated PB1: drafts across store reloads', () => {
    const storage = makeMemoryStorage();
    const store = createStudioStateStore(storage);

    expect(store.loadDraft()).toBeNull();

    const stage = makeStageWithSeed(777, 1);
    const saved = store.saveDraft(stage);
    expect(saved).toBe(true);

    const rawDraft = storage.getItem(STUDIO_STATE_LIMITS.DRAFT_KEY);
    expect(rawDraft).toBe(encodeOrThrow(stage));
    expect(rawDraft?.startsWith(QR_PREFIX)).toBe(true);

    const loaded = store.loadDraft();
    expect(loaded).not.toBeNull();
    expect(loaded?.seed).toBe(777);
    expect(loaded?.titleId).toBe(stage.titleId);
    expect(Array.from(loaded?.tiles ?? [])).toEqual(Array.from(stage.tiles));

    // Returned stage is a fresh clone — mutating it must not affect stored draft
    if (loaded) {
      loaded.seed = 12345;
    }
    expect(store.loadDraft()?.seed).toBe(777);

    // Reloading from storage restores identical draft
    const reloaded = createStudioStateStore(storage);
    expect(reloaded.loadDraft()?.seed).toBe(777);

    // Clearing draft removes both in-memory and persisted entry
    reloaded.clearDraft();
    expect(reloaded.loadDraft()).toBeNull();
    expect(storage.getItem(STUDIO_STATE_LIMITS.DRAFT_KEY)).toBeNull();
    expect(createStudioStateStore(storage).loadDraft()).toBeNull();
  });

  it('rejects invalid stages and recovers safely from corrupt stored drafts', () => {
    const storage = makeMemoryStorage({
      [STUDIO_STATE_LIMITS.DRAFT_KEY]: 'PB1:CORRUPT_CRC_VALUE',
    });
    const corruptStore = createStudioStateStore(storage);
    expect(corruptStore.loadDraft()).toBeNull();

    const nonPb1Store = createStudioStateStore(
      makeMemoryStorage({ [STUDIO_STATE_LIMITS.DRAFT_KEY]: '{"evil":true}' }),
    );
    expect(nonPb1Store.loadDraft()).toBeNull();

    const validStage = makeStageWithSeed(202, 0);
    expect(corruptStore.saveDraft(validStage)).toBe(true);

    const invalidStage = cloneStage(validStage);
    (invalidStage as { version: number }).version = 99;
    expect(corruptStore.saveDraft(invalidStage)).toBe(false);
    // Existing valid draft remains intact
    expect(corruptStore.loadDraft()?.seed).toBe(202);
  });

  it('handles null storage, Safari Private Mode SecurityError, and QuotaExceededError cleanly', () => {
    // Explicit null storage -> session-only memory fallback
    const memStore = createStudioStateStore(null);
    const s0 = makeStageWithSeed(303, 0);
    expect(memStore.saveDraft(s0)).toBe(false);
    expect(memStore.loadDraft()?.seed).toBe(303);
    expect(memStore.recordStarterWin(0, true)).toEqual({
      beaten: true,
      allStars: true,
      verified: false,
    });
    expect(memStore.getStarterSeal(0)).toEqual({
      beaten: true,
      allStars: true,
      verified: false,
    });
    memStore.clearDraft();
    expect(memStore.loadDraft()).toBeNull();

    // SecurityError on getItem/setItem/removeItem
    const blockedGet: StorageLike = {
      getItem() {
        throw Object.assign(new Error('Blocked'), { name: 'SecurityError' });
      },
      setItem() {
        throw Object.assign(new Error('Blocked'), { name: 'SecurityError' });
      },
      removeItem() {
        throw Object.assign(new Error('Blocked'), { name: 'SecurityError' });
      },
    };
    const blockedStore = createStudioStateStore(blockedGet);
    expect(blockedStore.loadDraft()).toBeNull();
    expect(blockedStore.saveDraft(s0)).toBe(false);
    expect(blockedStore.loadDraft()?.seed).toBe(303);
    expect(() => blockedStore.clearDraft()).not.toThrow();

    // SecurityError only on setItem (Safari Private Mode)
    const blockedSet: StorageLike = {
      getItem: () => null,
      setItem() {
        throw Object.assign(new Error('Private mode'), { name: 'SecurityError' });
      },
      removeItem() {},
    };
    const privateStore = createStudioStateStore(blockedSet);
    expect(privateStore.saveDraft(s0)).toBe(false);
    expect(privateStore.loadDraft()?.seed).toBe(303);
    const qr0 = encodeOrThrow(s0);
    expect(privateStore.recordStageWin(qr0, { allStars: false, creatorVerified: true })).toEqual({
      beaten: true,
      allStars: false,
      verified: true,
    });
    expect(privateStore.getStageSeal(qr0).verified).toBe(true);

    // QuotaExceededError atomic rollback for draft & seals
    let failWrites = false;
    const backing = makeMemoryStorage();
    const quotaStorage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      removeItem: (k) => backing.removeItem(k),
      setItem(k, v) {
        if (failWrites) {
          throw Object.assign(new Error('Quota exceeded'), { name: 'QuotaExceededError' });
        }
        backing.setItem(k, v);
      },
    };
    const qStore = createStudioStateStore(quotaStorage);
    expect(qStore.saveDraft(s0)).toBe(true);
    expect(qStore.recordStarterWin(1, false)).toEqual({
      beaten: true,
      allStars: false,
      verified: false,
    });

    failWrites = true;
    expect(qStore.saveDraft(makeStageWithSeed(909, 2))).toBe(false);
    expect(qStore.loadDraft()?.seed).toBe(303);
    expect(qStore.recordStarterWin(1, true)).toEqual({
      beaten: true,
      allStars: false,
      verified: false,
    });
    expect(qStore.getStarterSeal(1).allStars).toBe(false);
    expect(qStore.recordStageWin(qr0, { allStars: true, creatorVerified: true })).toEqual({
      beaten: false,
      allStars: false,
      verified: false,
    });
    expect(qStore.getStageSeal(qr0).beaten).toBe(false);
  });

  it('merges starter and stage seals monotonically without downgrading existing true flags', () => {
    const storage = makeMemoryStorage();
    const store = createStudioStateStore(storage);

    expect(store.getStarterSeal(0)).toEqual({ beaten: false, allStars: false, verified: false });
    expect(store.getStarterSeal(-1)).toEqual({ beaten: false, allStars: false, verified: false });
    expect(store.getStarterSeal(99)).toEqual({ beaten: false, allStars: false, verified: false });

    // Starter win: false -> true, then true stays true even if later win has allStars: false
    expect(store.recordStarterWin(2, false)).toEqual({
      beaten: true,
      allStars: false,
      verified: false,
    });
    expect(store.recordStarterWin(2, true)).toEqual({
      beaten: true,
      allStars: true,
      verified: false,
    });
    expect(store.recordStarterWin(2, false)).toEqual({
      beaten: true,
      allStars: true,
      verified: false,
    });

    // Stage win: beaten + allStars + creatorVerified never downgrade
    const qrA = encodeOrThrow(makeStageWithSeed(501, 0));
    expect(store.getStageSeal(qrA)).toEqual({ beaten: false, allStars: false, verified: false });

    expect(store.recordStageWin(`  ${qrA} `, { allStars: true, creatorVerified: false })).toEqual({
      beaten: true,
      allStars: true,
      verified: false,
    });
    expect(store.recordStageWin(qrA, { allStars: false, creatorVerified: true })).toEqual({
      beaten: true,
      allStars: true,
      verified: true,
    });
    expect(store.recordStageWin(qrA, { allStars: false, creatorVerified: false })).toEqual({
      beaten: true,
      allStars: true,
      verified: true,
    });

    // Returned seals are defensive clones
    const sealCopy = store.getStageSeal(qrA);
    sealCopy.beaten = false;
    sealCopy.verified = false;
    expect(store.getStageSeal(qrA)).toEqual({ beaten: true, allStars: true, verified: true });

    // Persists across reloads
    const reloaded = createStudioStateStore(storage);
    expect(reloaded.getStarterSeal(2)).toEqual({ beaten: true, allStars: true, verified: false });
    expect(reloaded.getStageSeal(qrA)).toEqual({ beaten: true, allStars: true, verified: true });
  });

  it('caps stage seals at 128 entries and persists zero PII, zero timestamps, and zero raw qrText in seals', () => {
    const storage = makeMemoryStorage();
    const store = createStudioStateStore(storage);

    const qrs: string[] = [];
    for (let i = 0; i < 140; i += 1) {
      const qr = encodeOrThrow(makeStageWithSeed(1000 + i, i % 3));
      qrs.push(qr);
      store.recordStageWin(qr, { allStars: i % 2 === 0, creatorVerified: i % 5 === 0 });
    }
    store.recordStarterWin(0, true);

    const raw = storage.getItem(STUDIO_STATE_LIMITS.SEALS_KEY);
    expect(raw).not.toBeNull();
    if (!raw) return;

    const parsed = JSON.parse(raw) as {
      version: number;
      starters: Record<string, Record<string, unknown>>;
      stages: Record<string, Record<string, unknown>>;
    };

    expect(Object.keys(parsed).sort()).toEqual(['stages', 'starters', 'version']);
    expect(parsed.version).toBe(1);
    expect(Object.keys(parsed.stages).length).toBe(STUDIO_STATE_LIMITS.MAX_STAGE_SEALS);
    expect(raw.includes(QR_PREFIX)).toBe(false);

    const uuidRe = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    const isoDateRe = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
    expect(uuidRe.test(raw)).toBe(false);
    expect(isoDateRe.test(raw)).toBe(false);

    for (const [k, val] of Object.entries(parsed.stages)) {
      expect(k).toMatch(/^h[0-9a-f]{8}$/);
      expect(Object.keys(val).sort()).toEqual(['allStars', 'beaten', 'verified']);
    }

    // Oldest entries evicted, newest 128 preserved
    expect(store.getStageSeal(qrs[0]!).beaten).toBe(false);
    expect(store.getStageSeal(qrs[139]!).beaten).toBe(true);

    // Corrupt / tampered seals JSON on load is sanitized cleanly
    const tampered = createStudioStateStore(
      makeMemoryStorage({
        [STUDIO_STATE_LIMITS.SEALS_KEY]: JSON.stringify({
          version: 1,
          starters: {
            '0': { beaten: true, allStars: 'yes', verified: false, userName: 'Bob', ts: 1700000000 },
            '99': { beaten: true, allStars: true, verified: true },
          },
          stages: {
            h1234abcd: { beaten: true, allStars: false, verified: true, email: 'a@b.c' },
            'alice-uuid-key': { beaten: true, allStars: true, verified: true },
          },
        }),
      }),
    );
    expect(tampered.getStarterSeal(0)).toEqual({ beaten: true, allStars: false, verified: false });
    expect(tampered.getStarterSeal(99)).toEqual({ beaten: false, allStars: false, verified: false });
    expect(typeof studioState.loadDraft).toBe('function');
    expect(typeof studioState.getStageSeal).toBe('function');
  });

  it('tracks PackSeal progress monotonically, caps at 32 packs, validates on load, and rolls back on QuotaExceededError', () => {
    let failWrites = false;
    const backing = makeMemoryStorage();
    const storage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      removeItem: (k) => backing.removeItem(k),
      setItem(k, v) {
        if (failWrites) {
          throw Object.assign(new Error('Quota exceeded'), { name: 'QuotaExceededError' });
        }
        backing.setItem(k, v);
      },
    };
    const store = createStudioStateStore(storage);
    const packCards = [encodeOrThrow(makeStageWithSeed(1, 0)), encodeOrThrow(makeStageWithSeed(2, 1))];

    expect(store.getPackSeal(packCards)).toEqual({
      completed: false,
      beatenCount: 0,
      totalCount: 2,
      bestStars: 0,
      maxStars: 0,
    });

    const step1 = store.recordPackProgress(packCards, {
      beatenCount: 1,
      totalCount: 2,
      starsEarned: 3,
      starsPossible: 4,
    });
    expect(step1).toEqual({
      completed: false,
      beatenCount: 1,
      totalCount: 2,
      bestStars: 3,
      maxStars: 4,
    });

    const step2 = store.recordPackProgress(packCards, {
      beatenCount: 2,
      totalCount: 2,
      starsEarned: 2,
      starsPossible: 4,
    });
    expect(step2).toEqual({
      completed: true,
      beatenCount: 2,
      totalCount: 2,
      bestStars: 3,
      maxStars: 4,
    });

    // Reload preserves pack seal
    const reloaded = createStudioStateStore(storage);
    expect(reloaded.getPackSeal(packCards)).toEqual(step2);

    // QuotaExceededError rolls back pack seal
    const otherPack = [encodeOrThrow(makeStageWithSeed(3, 0)), encodeOrThrow(makeStageWithSeed(4, 1))];
    failWrites = true;
    const quotaFail = reloaded.recordPackProgress(otherPack, {
      beatenCount: 2,
      totalCount: 2,
      starsEarned: 2,
      starsPossible: 2,
    });
    expect(quotaFail.completed).toBe(false);
    expect(reloaded.getPackSeal(otherPack).beatenCount).toBe(0);
    failWrites = false;

    // Caps at MAX_PACK_SEALS (32)
    for (let i = 0; i < 40; i += 1) {
      const p = [
        encodeOrThrow(makeStageWithSeed(100 + i, 0)),
        encodeOrThrow(makeStageWithSeed(200 + i, 1)),
      ];
      reloaded.recordPackProgress(p, {
        beatenCount: 2,
        totalCount: 2,
        starsEarned: 2,
        starsPossible: 2,
      });
    }
    const raw = JSON.parse(backing.getItem(STUDIO_STATE_LIMITS.SEALS_KEY)!) as {
      packs?: Record<string, unknown>;
    };
    expect(Object.keys(raw.packs ?? {}).length).toBe(STUDIO_STATE_LIMITS.MAX_PACK_SEALS);
  });
});
