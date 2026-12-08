# PaperBoing Hosting, iPad Offline Install & A4 Print Guide

A quick, parent- and teacher-friendly guide to putting **PaperBoing** online for free (`$0`), installing it offline on an iPad, and printing crisp `55mm × 85mm` QR trading cards on a home inkjet printer.

---

## 1. Zero-Cost HTTPS Hosting (`$0`)

### Why HTTPS matters
- **Live Camera QR Scanning:** iPadOS and iOS Safari only allow `Camera Scan` (`getUserMedia`) on `https://` pages (or `localhost`).
- **Offline Airplane-Mode App:** Opening the `https://` site once lets you install PaperBoing to the iPad Home Screen via Safari so the service worker (`sw.js`) caches the entire app for **100% offline play in Airplane Mode**.
- **Automatic Camera Link URLs:** On any `https://` host, PaperBoing's `Camera Link` QR toggle automatically detects `window.location.origin + window.location.pathname` at runtime—no hardcoded domain needed in the build.

### Option A: GitHub Pages (Automatic via Included Workflow)
1. Push this repository to GitHub with `main` as your default branch.
2. Open your repository on GitHub and go to **Settings → Pages**.
3. Under **Build and deployment → Source**, select **GitHub Actions**.
4. Push to `main` (or run **Actions → Deploy PaperBoing to GitHub Pages → Run workflow**).
5. `.github/workflows/deploy-pages.yml` automatically runs `npm run typecheck`, `npm test`, `npm run build`, the zero-external-URL `dist/` audit, and publishes `./dist` to `https://<your-username>.github.io/<repo>/`.

> **Tip:** `vite.config.ts` uses `base: './'` and `public/manifest.webmanifest` uses relative `./` paths, so PaperBoing works cleanly on both project subpaths (`/paperboing/`) and custom domains.

### Option B: Cloudflare Pages (`$0` Global HTTPS)
1. Sign in to Cloudflare Dashboard → **Workers & Pages → Create → Pages → Connect to Git**.
2. Select your PaperBoing repository and use these build settings:
   - **Production branch:** `main`
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
3. Deploy. Cloudflare serves your static `dist/` folder over global HTTPS at `$0`.
4. **Optional `VITE_PUBLIC_QR_BASE` (Custom Short Domain):**
   - You normally do **not** need `VITE_PUBLIC_QR_BASE`—PaperBoing detects the active `https://` URL automatically.
   - Only set `VITE_PUBLIC_QR_BASE` as a build environment variable (e.g., `https://pb.example.com/`) if you host at a longer URL and want `Camera Link` QR codes to point to a shorter custom domain for slightly larger QR squares. *(Note: setting `VITE_PUBLIC_QR_BASE` bakes that URL into `dist/`, whereas leaving it unset keeps `dist/` 100% URL-free for `./dev check`.)*

### iPad Home Screen Offline Install (Airplane Mode)
1. Open your deployed `https://` PaperBoing URL in **Safari** on the iPad (rotate to landscape).
2. Tap the **Share** button (square with upward arrow) → **Add to Home Screen** → **Add**.
3. Open **PaperBoing** once from the Home Screen icon while online so the offline cache installs.
4. Turn on **Airplane Mode** and relaunch PaperBoing from the Home Screen—editing, playing, `Card Box`, `Starter Pack`, printing, and `Upload Photo` / `Camera Scan` work **100% offline**.

---

## 2. Home-Inkjet A4 Printing, Cutting & Folding Guide

### Printer Dialog Checklist (Read Before Printing!)
- [x] **Paper Size:** `A4` (`210mm × 297mm`) *(On US Letter `8.5" × 11"`, **4× A4 Fold** still fits comfortably at `100%` scale!)*
- [x] **Scale:** **`100%` / `Actual Size`** *(NEVER select "Fit to Page" or "Shrink to Fit", which shrinks the `46mm × 46mm` QR plate and cards)*
- [x] **Quality:** `Normal` or `High` (avoid Draft/Eco mode so `#000000` QR squares stay solid black)
- [x] **Color vs. Crayon B&W:** Use the **Crayon** toggle in the QR Print screen to save color ink and print crisp **pure-vector coloring-book cards** (bold `#1E293B` outlines on pure `#FFFFFF` fills, big colorable hero frog & signature stage props, hollow collectible star pips, and a wide dotted handwriting line — zero muddy grayscale filters, while keeping the QR backplate pure `#000000` on `#FFFFFF`).
- [x] **Paper Type:**
  - **Matte cardstock (`160–220 gsm`)**: best feel for **1× Card** and **9× A4 Duplex Deck**.
  - **Standard office paper (`80–100 gsm`)**: works great for **4× A4 Fold** because folding doubles the card thickness!

### Choosing Your Print Mode
Open **QR → Print** (or select multiple cards in **Card Box / Starter Pack → Print A4**):

| Mode | Best For | How to Assemble |
| --- | --- | --- |
| **1× Card** | Quick single-card test (`55mm × 85mm` Front + Back side-by-side) | Cut around both cards, glue back-to-back or slip into a standard card sleeve. |
| **4× A4 Fold** | **Recommended for home printers** (zero two-sided printer alignment needed!) | Cut along the grey **dashed** outer line (use the corner L-crop marks as guides), fold along the **blue dotted** center crease, then seal with a glue stick or card sleeve. |
| **9× A4 Duplex Deck** | Classroom or family card decks (up to 9 cards per sheet) | Prints **Page 1 (Fronts)** and **Page 2 (row-mirrored Backs)**. In your printer dialog, enable **Two-Sided / Duplex → Flip on Long Edge** (or manually re-feed Page 1 flipped along the long edge), then cut along the dashed lines. |
| **Save PNG** | Printing from iPad Photos, Mac Preview, or sharing with family | Saves a crisp `Front + Back` card image (`paperboing-card-<n>.png`) with pixel-sharp QR modules. |

### `Pure Offline` vs `Camera Link` QR Mode
- **`Pure Offline` (Default — Recommended for Print):**
  - Encodes `PB1:...` in compact QR Alphanumeric mode (`ECC M`) using PaperBoing's Smart Wire v1/v2/v3 format (classic v1/v2 cards remain 100% byte-identical; Winter/Ice stages automatically use compact 4-bit RLE v3, keeping all 4 Winter starters at `<= 120` chars).
  - Produces the **largest, sharpest QR squares** on a `46mm × 46mm` plate (`<= 160` chars for built-in cards) so home inkjets print reliably even on plain paper.
  - Scans inside PaperBoing via **QR → Scan** (`Camera Scan` or `Upload Photo`) in **100% Airplane Mode forever**, with zero dependence on any website URL.
- **`Camera Link` (Optional on HTTPS):**
  - Encodes `https://<your-site>/#PB1:...` so anyone can point the **standard iPhone/iPad Camera app** at the card and jump straight into the game.
  - Uses denser QR Byte mode; if a custom level is too large for a crisp inkjet print, PaperBoing warns you (`Dense — Offline sharper`) or locks to `Pure Offline` automatically so the QR never becomes unreadable.

### Classroom & Family Tools (v3.0)
- **Deck Export / Import (`.paperboing.json`):** Back up or share up to 36 saved cards across classroom iPads via **Card Box → Export / Import** — 100% offline, zero accounts. *(Legacy `.pbdeck.json` backups remain importable too.)*
- **Play-Lock Mode (Controllers & QR Print):**
  - **Session Play-Lock:** Open the **Controllers** (`gamepad`) popover in the top bar and toggle **Play Lock** to hide Build/Edit controls across the whole session so younger players can play cards without accidentally erasing tiles.
  - **Per-Card Print Lock:** Inside **QR → Print**, toggle **Remixable / Play-Locked** to bake a Play-Lock flag directly into the printed card's QR code before printing.
- **Pure-Vector Crayon Coloring Cards:** Switch **Color → Crayon** in **QR → Print** to generate true hollow-outline vector coloring-page cards (matching the modal preview, PNG export, and A4 print sheets 1:1) with a blank dotted line so kids can write their card title by hand.
- **Winter Theme & Snow Toggle:** Tap the **Theme** icon in Build mode to switch between `Meadow`, `Sunset`, `Starlight`, `Candy`, and `Winter`, plus toggle local snowfall `On / Off`. All 4 evergreen Winter starter cards live in **Card Box → Starter Pack → ❄ Winter**.

---

## 3. Privacy & Offline Guarantee (`DSGVO` / Jugendschutz)

PaperBoing is built for kids ages 6–14, families, and schools with strict privacy by design:
- **Zero Accounts & Zero Personal Data:** No logins, no profiles, no names, and no free-text input anywhere in stages or QR cards (closed icon/title enum IDs only).
- **Zero External Requests:** Zero Google Fonts, zero third-party CDNs, zero analytics, zero crash reporting, and zero telemetry.
- **Zero Cloud APIs:** All game logic, card saving (`localStorage`), QR encoding/decoding (`jsqr` bundled locally), and procedural toy sound effects run 100% on-device.
- **Zero Voice / TTS:** No `speechSynthesis` or microphone recording. Sound uses procedural WebAudio unlocked only after a tap/key gesture, with a 1-tap Mute button.
