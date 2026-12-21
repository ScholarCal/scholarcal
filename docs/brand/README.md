# ScholarCal brand system

ScholarCal’s identity is an **agent coming online through an orbital portal**.
The circular aperture, luminous core, and forward-rising sweep preserve the
recognizable motion of the original ScholarCal orb. The angular visor makes the
intelligence inside the system explicit without reducing the product to a
literal calendar page or turning it into a mascot.

The core theme stays midnight and white. Electric blue-to-violet communicates
intelligence and motion; green remains semantic, and gold is reserved for
high-intent conversion moments.

![Agent-orbit exploration](./concepts/agent-orbit-exploration.png)

## Production mark

The production emblem is a human-animated agent-orbit mark. The checked source
exports are retained under `docs/brand/sources/`; the deterministic asset script
removes the black video backdrop from the fade export, preserves its original
20 fps motion, uses the animator's high-resolution still as the static master,
and exports every platform size.

Use the shared `BrandLogo` component in React surfaces rather than referencing
an export directly.

| Variant | File | Use |
| --- | --- | --- |
| Full-color master | `public/images/brand/scholarcal-agent-orbit.png` | Static web, presentations, and source for platform exports |
| Animated WebP | `public/images/brand/scholarcal-agent-orbit-animated.webp` | Default web/app-shell mark when motion is allowed |
| Transparent GIF | `public/images/brand/scholarcal_logo.gif` | Compatibility animation and continuity with the original asset path |
| White | `public/images/brand/scholarcal-agent-orbit-light.png` | One-color use on dark or photographic surfaces |
| Midnight | `public/images/brand/scholarcal-agent-orbit-dark.png` | One-color use on light surfaces |
| Black | `public/images/brand/scholarcal-agent-orbit-mono.png` | Print, masks, and neutral one-color reproduction |

`BrandLogo` serves the animated WebP only when
`prefers-reduced-motion: no-preference`; the static full-color master is the
fallback. The horizontal lockup pairs the emblem with live `ScholarCal` text in
the repository’s brand font stack.

## Palette

| Role | Hex | Usage |
| --- | --- | --- |
| Midnight | `#070B14` | Primary canvas and app-icon base |
| Raised surface | `#0D1324` | Cards and elevated dark surfaces |
| Primary blue | `#4F8CFF` | Intelligence, leading light, and focus |
| Orbit violet | `#8B5CF6` | Motion and the trailing sweep |
| Connected green | `#22C55E` | Success, connected, and verified states |
| Conversion gold | `#C89B3C` | High-intent actions and high-value emphasis |
| Primary text | `#F7F8FC` | Text on dark surfaces |
| Muted text | `#9CA6B8` | Supporting copy on dark surfaces |

The logo uses only midnight, cyan/blue, and violet. High-intent conversion
actions may use gold so they remain distinct from navigation and assistant
controls. A blue-to-violet-to-gold transition is reserved for large display
moments near the end of a page; never add green or gold to the production mark.

## Usage rules

- Minimum digital mark size: `16px`; preferred navigation size: `28–40px`.
  The orbit remains recognizable at the minimum; the agent visor resolves most
  clearly from `32px` upward.
- Keep at least the visor height as clear space around the outer sweep.
- Use the transparent mark in headers. Never place it inside an additional
  black square.
- App icons use the supplied midnight tonal background. Do not add store-upload
  corner rounding or an external shadow.
- Keep the outer aperture, emerging visor, and single forward sweep intact.
  Do not add a calendar page, clock hands, stars, gears, chat bubbles, or text
  inside the symbol.
- Do not stretch, recolor individual components, or add more rings.
- The color mark may sit on midnight, white, or a very quiet neutral surface.
  Use a one-color variant when the background competes with the highlights.
- Motion must remain optional and respect `prefers-reduced-motion`.

## Voice and tagline

Canonical tagline:

> The smartest calendar on the block.

Alternate display line:

> One calendar to rule them all.

Metadata and static accessible copy use the canonical tagline. The marketing
footer may alternate the two visually while exposing one stable accessible
line to assistive technology.

## Platform exports

- PWA icons: `public/icons/` (`any` and dedicated `maskable` files).
- Store masters: `public/images/brand/app-store/`.
- Social card: `public/images/brand/scholarcal-social-card.png`.
- Capacitor sources: `mobile/assets/`; native iOS and Android assets are
  generated from them.
- Electron source: `electron/build/icon.png`.
- macOS installer (DMG) window: `electron/build/background.png` and
  `background@2x.png`, rendered by `node scripts/generate-dmg-background.mjs`
  (light grid, midnight/slate headline, blue-to-violet accent on "AI agents").
  Icon positions live in `build.dmg` in `electron/package.json`.
- Browser extension: `extension/icons/icon-{16,32,48,128}.png`.

Regenerate and validate all outputs with:

```bash
npm run brand:assets
npm run mobile:assets
npm run brand:check
```

`mobile:assets` also restores the Android full-bleed background and monochrome
adaptive-icon layer after Capacitor generates its density-specific files.

## Production provenance

The current production motion was supplied by ScholarCal's human animator. The
canonical fade source is `docs/brand/sources/scholarcal-human-orbit-fade.gif`;
`docs/brand/sources/scholarcal-human-orbit-transparent.gif` retains the alternate
transparent export as an edge and provenance reference. The high-resolution
static source is `docs/brand/sources/scholarcal-human-orbit-static.png`. The
generator does not redraw the artwork: it keys only the black backdrop and
crops each supplied canvas.

The earlier image-generation exploration below is retained only as historical
design context. It is no longer the source of the production brand exports.

Exploration output:

`docs/brand/concepts/agent-orbit-exploration.png`

Exploration prompt:

```text
Use case: logo-brand exploration for a production AI scheduling platform.

The two reference images show ScholarCal’s existing animated orbital identity. Preserve its recognizable brand lineage: a luminous central intelligence, one strong circular orbital aperture, and a fast forward-rising sweep with cyan-to-electric-blue energy and a restrained violet edge. The black square around the references is NOT part of the logo and must not appear.

Create a single, exceptionally polished 2-by-2 concept sheet with four distinct original ScholarCal symbol directions. Each symbol should feel as official, compact, and ownable as a leading AI/productivity app icon, while not copying ChatGPT, Cursor, Kiro, Discord, or any existing brand. ScholarCal is more than a calendar, so do not use a literal calendar page as the dominant silhouette.

Core concept: an intelligent agent presence emerging from an orbital portal. Integrate a minimal abstract robot/AI face or visor into the glowing center—two subtle eye/visor cues at most, architectural and geometric rather than cute. The head/presence should appear to rise from or be framed by the orbit, suggesting an agent coming online to coordinate time. Keep the original sweeping ring gesture unmistakable.

Style: premium dimensional vector emblem, precise geometry, strong silhouette, controlled depth, crisp bevel/highlight work, restrained luminous energy, sophisticated SaaS identity. It may have a small amount of polished depth and glow, but must remain legible at 24px and reducible to a one-color silhouette. Avoid a generic robot mascot, human face, chat bubble, gears, clock hands, stars, sparkles, letters, numbers, text, shields, crypto-coin styling, excessive rings, and photographic rendering.

Composition: four isolated symbols at consistent scale with generous spacing on a perfectly plain warm-white concept-sheet background. No app-icon containers, no phones, no UI mockups, no wordmarks, no captions, no watermark. Each symbol itself must have a clean transparent-looking perimeter with no black rectangular background.

Palette: midnight navy structure, electric cyan and blue core light, restrained violet along the forward sweep; no green. Allow a tiny refined warm-gold status glint in no more than one of the four concepts, never as a full gradient. High contrast, professional, original.
```

Superseded image-generation source:

`docs/brand/sources/agent-orbit-generated-source.png`

Production prompt:

```text
Use case: final production logo mark for ScholarCal, an AI scheduling and coordination platform.

Reference 1 is a four-concept exploration. Refine the LOWER-RIGHT concept only: the compact orbital portal with a confident angular AI visor emerging from the center. Reference 2 is the original ScholarCal orb; retain its recognizable forward-rising sweep and luminous cyan/blue energy with a restrained violet trailing edge.

Create one single isolated production emblem, centered and filling the canvas with generous but efficient clear space. The background must be truly transparent alpha all the way to the symbol perimeter—no white, black, gray, square, rounded-square, circle tile, glow rectangle, floor, shadow plane, mockup, or surrounding UI.

Design requirements:
- One authoritative outer orbital aperture/ring, structurally midnight navy with a crisp electric-blue illuminated edge.
- One fast, elegant foreground sweep rising from lower-left to upper-right, cyan/blue at the leading surface and controlled violet along the trailing edge.
- A minimal abstract AI head/visor visibly emerging from the central portal, architectural and slightly robotic but not cute, humanoid, or mascot-like. Use one angular visor slit with two restrained eye-energy breaks rather than a detailed face.
- The central agent and sweep must interlock cleanly so the symbol communicates an intelligence coming online and moving work forward.
- Strong, ownable silhouette; reduce thin interior rings and tiny bevel lines. It must still read at 24px and have a plausible one-color reduction.
- Premium dimensional vector-emblem finish: clean geometry, disciplined highlights, restrained depth and glow. More official than playful.
- Original design; do not copy ChatGPT, Cursor, Kiro, Discord, or another brand.

No text, letters, numbers, calendar page, clock hands, chat bubble, gears, shield, stars, sparkles, crypto coin, excessive rings, watermark, or app-icon container. No gold in this production mark. Palette only: transparent, midnight navy, electric cyan/blue, restrained violet. Output one logo, not a concept sheet.
```
