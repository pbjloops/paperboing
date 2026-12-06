# PaperBoing Engineering Rules (`AGENTS.md`)

PaperBoing is a 100% free, open-source, zero-account, offline-first picture-rule 2D toy game foundry & printable QR trading-card maker for ages 6–14 and parents.

## Non-Negotiable Architecture Boundaries
1. **Pure-Core Boundary (`src/core/`):**
   - ZERO DOM, Canvas, Audio, Storage, Network, or Browser globals (`window`, `document`, `navigator`, `AudioContext`, `HTMLCanvasElement`).
   - ZERO nondeterminism (`Math.random()`, `Date.now()`, `performance.now()`). All randomness uses the seeded PRNG inside `SimState`.
   - Fixed `60Hz` deterministic simulation (`FIXED_DT = 1 / 60`). Same `(StageData, seed, InputFrame[])` MUST produce bit-identical state snapshots.
   - Bounded Rule VM: max 12 rules, single-pass per tick, `MAX_RULE_FIRES_PER_TICK = 16`, cooldowns (`RULE_COOLDOWN_TICKS = 12`, `PORTAL_COOLDOWN_TICKS = 24`), entity/particle caps, and zero-softlock respawn.
2. **Offline-First & Privacy (DSGVO / Jugendschutz):**
   - ZERO external HTTP requests (no Google Fonts, no CDNs, no analytics, no telemetry).
   - ZERO accounts, ZERO PII, ZERO free-text fields in `StageData` or QR cards (closed enum IDs only).
   - ZERO voice / TTS (`speechSynthesis` banned). Audio is 100% procedural WebAudio toy synth unlocked on user gesture with 1-tap mute.
3. **55mm Home-Inkjet QR Physics:**
   - Binary v1 + CRC16-CCITT + Base45 with uppercase prefix `PB1:` encoded in **QR Alphanumeric mode at ECC M**.
   - Hard ceiling: `<= 144 raw bytes` -> `<= 220 QR chars` (`PB1:` + `<= 216` Base45 -> fits QR Version <= 8-M). Built-in starters target `<= 160 chars`.
   - Print QR MUST use pure `#000000` on `#FFFFFF`, `>= 4`-module quiet zone, crisp integer/vector edges, and exact `55mm x 85mm` `@media print` card layout.
   - Corrupt/invalid/non-PaperBoing QR codes MUST return typed `{ ok: false, code }` and show calm icon feedback without modifying the active stage.
4. **Kid-Proof Tactile UI (Zero Text Walls):**
   - Visual North Star: `docs/concept/north_star_mockup.png` (warm pale-oak desk, cream studio board, chunky 3D beveled controls, 3-slot cream Picture Rule Rack).
   - `>= 48x48px` primary hit targets, zero overflow/overlap at `1280x720` and `1024x768`, complete EN/DE label parity, 1-tap Undo & Reset.

## Verification Workflow
Always run `./dev check` before finalizing changes:
- `npm run typecheck` (`tsc --noEmit`)
- `npm test` (Vitest: pure-core physics, determinism, fuzz, QR codec/matrix round-trip, i18n parity, procedural audio, purity static audit)
- `npm run build`
- `npm run test:e2e` (Playwright headless smoke, zero-external-request audit, `1280x720` + `1024x768` screenshots)
