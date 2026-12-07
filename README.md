# PaperBoing

**PaperBoing** is a 100% free, open-source, offline-first **picture-rule 2D toy game foundry & printable QR trading-card maker** for kids (ages 6–14) and parents.

- **Zero accounts, zero cloud, zero tracking, zero ads, zero voice/TTS.** Runs completely offline as a static PWA (including Airplane Mode).
- **3-Slot Picture Rules:** Snap together `[Subject] + [Trigger] -> [Action]` pictograms (including `Frog + Ice -> Boing / Zoom / Spark`, `Switch`, `All Stars`, `Critter`) and see the stage react immediately in 1P or 2P couch co-op (`WASD` + `Arrows`, Touch Dock, or Gamepads).
- **16-Level Starter Pack (12 Classic + 4 Evergreen Winter Special Cards):** Includes **Frost Slide**, **Cracking Lake**, **Freeze the Bridge**, and **Sled Buddies** (2P Co-Op) plus deterministic Surprise Remix with icy & puzzle archetypes.
- **Printable 55×85 mm Trading Cards (Color & Crayon B&W):** Every 16×10 stage + actors + up to 12 rules packs into a `<= 220`-character Base45 QR card (Smart Wire v1/v2/v3, Error Correction M, QR Alphanumeric mode) supporting **1× Single**, **4× A4 Fold**, **9× A4 Duplex Deck**, **Save PNG**, **Play-Lock**, and offline **Card Box Export/Import**.
- **EN / DE Bilingual:** Icon-first interface with concise English and German labels.

## Quick Start

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:5173` in your browser.

## Quality Gate (`./dev check`)

```bash
./dev check
```

Runs:
1. Strict TypeScript check (`npx tsc --noEmit`)
2. Headless Vitest suite (pure-core physics, 60Hz deterministic replay, rule VM caps, sim & codec fuzzing, QR byte-budget & matrix round-trip, EN/DE i18n parity, procedural synth, pure-core & offline purity audit)
3. Production static build (`npm run build`)
4. Playwright E2E smoke test & zero-external-network audit at `1280×720` and `1024×768`

## Architecture

- `src/core/` — Strictly pure TypeScript simulation, bounded rule VM, binary/Base45 card codec, and pure-TS ISO 18004 QR Alphanumeric ECC-M encoder (zero DOM/Canvas/Audio/Browser imports).
- `src/qr/` — Browser camera/photo QR scanner (`jsqr`) and `55×85 mm` printable trading-card SVG generator.
- `src/audio/` — Procedural WebAudio wooden/rubber toy synthesizer (C-major pentatonic, zero audio assets, zero voice/TTS).
- `src/i18n/` — Bilingual `EN`/`DE` label dictionary with strict compile-time & test-time key parity.
- `src/ui/` — Tactile Canvas2D stage renderer, 3-slot cream Rule Rack, Stamp bar, and Print/Scan QR Card modal.

## Licensing

- **Core engine & application (`LICENSE`):** MIT License.
- **Third-party runtime dependencies (`THIRD_PARTY_LICENSES.md`):** `jsqr` (Apache-2.0).
- **Future optional self-hosted community gallery / server extensions:** Intended to be licensed under **AGPL-3.0** so hosted modifications stay open to families and schools. This v2.1 repository is 100% client-side, static, and MIT-licensed.
