# Design system

How Buzz Board looks, and how to change it without editing dozens of files.

## The rule

**Colours come from tokens, never raw palette classes.** Write `bg-surface`, `text-muted-foreground`, `bg-primary` or `bg-stage-tile`, not `bg-white`, `text-gray-500`, `bg-blue-600` or `bg-[#2e026d]`. [designTokens.test.ts](../tests/unit/designTokens.test.ts) fails the build on a raw colour in `src/app`. shadcn's generated components in `src/app/_components/ui` are exempt and stay as generated. In the rare case a raw colour is truly needed, add a `design-tokens: allow` comment on that line; better still, add a token.

## Where things live

| What | Where |
| --- | --- |
| Brand palette, semantic tokens, the stage theme, fonts' CSS variables, the `field` input style, Help prose styles | [globals.css](../src/styles/globals.css) |
| Fonts (Bricolage Grotesque for headings and the board, Atkinson Hyperlegible for text) | [layout.tsx](../src/app/layout.tsx) |
| Page building blocks: `PageShell`, `SiteHeader`, `PageHeading`, `Panel`, `StatusPill`, `Notice`, `MessagePage`, `LinkButton`, `Wordmark` (the logo mark plus "Buzz Board") | [ui/page.tsx](../src/app/_components/ui/page.tsx) |
| The logo: the inline `LogoMark`, the renderer that every static copy is built from, the generator and the static files | [LogoMark](../src/app/_components/server/LogoMark/index.tsx), [logo.ts](../src/utils/logo/logo.ts), [public/brand](../public/brand), [Logo and brand assets](#logo-and-brand-assets) |
| The header with signed-in links | [AppHeader](../src/app/_components/server/AppHeader/index.tsx) |
| Light/dark switching: the pre-paint script and stored choice; the header button; the narrow-screen menu | [theme.ts](../src/utils/theme.ts), [ThemeToggle](../src/app/_components/client/ThemeToggle/index.tsx), [HeaderMenu](../src/app/_components/client/HeaderMenu/index.tsx) |
| Buttons, dialogs, tabs, cards | shadcn components in `src/app/_components/ui` (they read the same tokens) |

## Themes

- **App, light (default):** warm paper and ink, with a buzzer-red primary and a gold accent. Used for desks, the dashboard, Help and player pages.
- **App, dark (`.dark` on `<html>`):** the same semantic tokens re-pointed to deep navy surfaces. Status colours get lighter with dark text on them, and `-soft` tints get deeper, so they stay readable. The header button shows the active palette, **Light mode** or **Dark mode**. By default it follows the device; one click switches to the opposite palette. The choice is stored in `localStorage` (`buzz-board-theme`) and applied by an inline script in `<head>` before first paint, so there's no flash. shadcn's `dark:` variants work too.
- **Stage (`.stage`):** a dark game-show look for the Ranked Answers board and the audience display, which are often projected or screen-shared. It looks the same in light and dark mode. Anything inside an element with the `stage` class (or `<PageShell stage>`) gets dark surfaces automatically, including every `-soft` tint, plus the `stage-*` colours for board tiles, highlights and strikes.

## Tokens

| Token | Use |
| --- | --- |
| `background` / `foreground` | Page background and body text |
| `surface`, `surface-sunken` | Raised panels; recessed areas inside them |
| `muted`, `muted-foreground` | Quiet backgrounds; secondary text |
| `primary` (+ `-hover`, `-foreground`) | The main action on a screen: Join, Start buzzer, Send |
| `secondary` | Other actions |
| `accent` (+ `-soft`) | Highlights and badges (gold); `accent-soft` for a highlighted row |
| `success`, `warning`, `destructive`, `info` (+ `-soft`/`-foreground`) | Status: live, needs attention, errors and deletion, information. Use `X-foreground` only on a solid `bg-X`, and `text-foreground` on `bg-X-soft` |
| `warning-text` | Warning-coloured text on the page or a surface (not on `bg-warning`) |
| `link` | Links in running text, readable on the page and on surfaces in both modes |
| `border`, `input`, `ring` | Lines, field borders, focus rings |
| `overlay` | Dialog backdrops |
| `stage`, `stage-foreground`, `stage-muted`, `stage-tile`, `stage-tile-border`, `stage-tile-revealed`, `stage-highlight`, `stage-strike` | The board and audience display |
| `qr` | QR code backgrounds: always white, so codes scan in either theme |

## Logo and brand assets

The logo is a hexagon around a red buzzer dome, with vibration arcs and three score tiles. The hexagon, arcs and tiles take the surrounding text colour; the dome is always the brand red. How it was chosen is in the [logo selection archive](./archive/logo-selection.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../public/brand/logo-dark.svg">
  <img alt="The Buzz Board logo" src="../public/brand/logo-light.svg" width="96" height="96">
</picture>

### Variants and palettes

| | Where to use it | Detail |
| --- | --- | --- |
| `full` | 32px and larger: the home page hero, README, slides | Hexagon, two arcs each side, dome, three score tiles |
| `compact` | Below about 32px: the site header, favicons | Thicker outline, bigger dome, no arcs or tiles, so it stays readable at 16px |
| `light` palette | Light backgrounds | Ink (`#151e35`) outline |
| `dark` palette | Dark backgrounds | Paper (`#faf6ee`) outline |
| Tile | Places that need an opaque square | Mark on a navy tile; the `favicon.ico` and Apple touch icon use it |

The dome is `#d02e1e` with a `#fb5b40` highlight in both palettes. The colours are the `--brand-*` tokens in [globals.css](../src/styles/globals.css) (`--brand-ink`, `--brand-paper`, `--brand-buzzer`, `--brand-buzzer-deep`, `--brand-buzzer-light`, `--brand-navy-tile`) converted from `oklch()` to hex by [assets.ts](../src/utils/logo/assets.ts), so a change to a token flows into every file when the assets are regenerated.

### Where it is used

| Place | How |
| --- | --- |
| App header (`Wordmark`, used by `SiteHeader`, `AppHeader`, Help and game pages) | Inline [LogoMark](../src/app/_components/server/LogoMark/index.tsx), `compact`. It takes the text colour, so it follows light, dark and the stage theme |
| Home page hero | Inline `LogoMark`, `full`, above the heading |
| Browser tab | Next's file-based icons in `src/app`: [icon.svg](../src/app/icon.svg) (follows the browser's light or dark scheme), `favicon.ico` (16, 32 and 48px, on the navy tile) and `apple-icon.png` (180px) |
| Link previews (Open Graph and Twitter cards) | [opengraph-image.png](../src/app/opengraph-image.png) and `twitter-image.png` in `src/app`: the mark centred on navy, 1200 x 630. See [Social sharing card](#social-sharing-card) |
| [README](../README.md) | `<picture>` that switches between `logo-light.svg` and `logo-dark.svg` |
| Anywhere else (docs, slides, social profiles) | The files in [public/brand](../public/brand), listed below |

The files in `public/brand` are named `logo-{palette}[-size].{svg,png}`:

- `logo-light.svg`, `logo-dark.svg`: full mark. PNGs at 128, 256 and 512px.
- `logo-compact-light.svg`, `logo-compact-dark.svg`: compact mark. PNGs at 16, 32 and 64px.
- `logo-tile.svg`, `logo-tile-512.png`: the mark on a navy rounded square.

They are served from `/brand/` like any file in `public`.

### Changing or regenerating the logo

```mermaid
flowchart LR
  Tokens["--brand-* tokens<br/>globals.css"] --> Assets["assets.ts<br/>palettes and job lists"]
  Geometry["logo.ts<br/>logoSvg()"] --> Assets
  Geometry --> Inline["LogoMark<br/>inline, currentColor"]
  Assets --> Script["bun run brand:generate"]
  Script --> Static["public/brand, icon.svg,<br/>favicon.ico, apple-icon.png,<br/>opengraph-image.png, twitter-image.png"]
```

- The shape lives in one place, `logoSvg` in [logo.ts](../src/utils/logo/logo.ts). It is a pure function with no randomness, so the same input always gives the same SVG.
- After changing the shape, a `--brand-*` colour or the size lists, run `bun run brand:generate` and commit the changed files. The script ([generate-logos.ts](../scripts/build/generate-logos.ts)) writes the SVGs, renders the PNGs with `sharp`, packs the `favicon.ico` and writes the social sharing card.
- [assets.test.ts](../tests/unit/utils/logo/assets.test.ts) fails if a committed SVG differs from what the generator produces, if a PNG or favicon entry has the wrong size, if the social card is not an opaque 1200 x 630 PNG or its alt text differs, or if a stray `public/favicon.ico` would clash with `src/app/favicon.ico`. PNG bytes depend on the `sharp` version, so only their sizes are checked.
- Inside the app use `LogoMark` rather than an `<img>` of the static file, so the outline follows the theme. Set the size with `className` (`size-6`); pass `title` only when the mark is not next to the product name.

### Social sharing card

When someone pastes a link to Buzz Board into a chat, a social network or a document, the app that shows the preview reads the page's Open Graph (`og:`) and Twitter (`twitter:`) tags. The root layout sets them, and the card image is the logo.

```mermaid
flowchart LR
  Env["NEXT_PUBLIC_QRCODE_BASE_URL"] --> Meta["buildSiteMetadata()<br/>siteMetadata.ts"]
  Meta --> Layout["layout.tsx<br/>metadata export"]
  Files["src/app/opengraph-image.png<br/>twitter-image.png + .alt.txt"] --> Next["Next adds og:image,<br/>twitter:image and alt tags"]
  Layout --> Next
  Next --> Head["every page's head"]
```

| Tag | Value |
| --- | --- |
| `og:type`, `og:site_name`, `og:title`, `og:description`, `og:locale` | `website`, "Buzz Board", the site title and description, `en_US` |
| `og:image`, `og:image:type`, `og:image:width`, `og:image:height`, `og:image:alt` | The card: an absolute URL, `image/png`, 1200, 630 and its alt text |
| `twitter:card` | `summary_large_image`, with the same title, description and image |
| `og:url` | Not set. See below |

- **The card.** [socialCard.ts](../src/utils/logo/socialCard.ts) draws the full mark, 420px tall, centred on the `--brand-navy-tile` colour with a faint buzzer-red glow, using the same geometry as the logo. The generator renders it to an opaque PNG (no alpha, because some apps paint transparency black; SVG is not accepted by most) and writes it as both `opengraph-image.png` and `twitter-image.png`, plus the `.alt.txt` files Next turns into `og:image:alt` and `twitter:image:alt`. Next adds the width, height and type itself.
- **Cropping.** Chat apps and thumbnails often keep only the middle 630px square of a wide card, so the mark and its margin sit inside that square. [socialCard.test.ts](../tests/unit/utils/logo/socialCard.test.ts) checks it.
- **No text.** The card has no wordmark, so it renders identically on any machine without a bundled font. The preview shows the page title and description from the tags next to the image.
- **Absolute URLs.** Link previews are fetched by other servers, so the image URL must be absolute. [siteMetadata.ts](../src/utils/siteMetadata.ts) sets `metadataBase` from `NEXT_PUBLIC_QRCODE_BASE_URL`, the public origin the app already uses for join, invite and recovery links. It is read at build time, so set it correctly for the deployment (it falls back to `http://localhost:3000` when missing or not an `http(s)` URL, which gives useless previews but does not fail the build).
- **`og:url` is deliberately not set.** Every page inherits the root tags, and a fixed URL would be wrong for all but the home page and could name a private link. Without it, previews use the URL that was shared.
- **Pages inherit the tags.** A page that exports its own `openGraph` replaces the root object entirely (Next merges metadata one top-level field at a time), so it must repeat `type`, `siteName` and the rest. A page that only sets `title` keeps `og:title` as "Buzz Board", which suits private pages. Invite and recovery pages are `noindex`; a preview of one shows the logo and the product name, and fetching the preview does not use the link.
- **Checking it.** Run the app and read the tags, for example `curl -s -A Slackbot http://localhost:3000/ | tr -d '\n' | grep -o '<meta[^>]*\(og:\|twitter:\)[^>]*>'`; or paste a deployed URL into the Facebook Sharing Debugger, the LinkedIn Post Inspector or any chat app. Chat apps cache previews, so a changed card can take a while to appear (the image URL carries a content hash, so a new card is fetched as a new image).
- **GitHub.** The repository's own social preview is a setting, not a file in the repo. Upload `opengraph-image.png` under Settings, General, Social preview.

## Common changes

- **New brand colours:** change the `--brand-*` values at the top of `globals.css`. Everything follows, including shadcn components.
- **A new token:** add it to `:root`, `.dark` **and** `.stage` in `globals.css` (or check the inherited value works on the dark stage), then to the `@theme inline` block as `--color-…`.
- **A new page:** wrap it in `PageShell` with `AppHeader`, put content in `Panel`s and use `PageHeading` for the title. Use `MessagePage` for "not found" style pages.
- **A form field:** `className="field px-3 py-2 text-base"`, with padding and size to suit.
- **A status label:** `<StatusPill tone="success">Live</StatusPill>`.

## Checks

- **Accessibility:**
  - Primary buttons use white text on buzzer red (contrast 4.99:1, at least 4.5:1) in both modes, and on the hover colour (at least 6.4:1).
  - Before merging a visual change, run axe's colour-contrast rule on the screens it touches, in light and dark at phone and desktop widths. This is a manual check; no automated test runs axe.
  - Focus outlines use `ring` and are visible on every interactive element.
  - The body font was chosen for legibility.
- **Before merging a visual change:** look at the home page, dashboard, host desk, a 360px player phone, the audience display and a Help article, in light **and** dark. The browser tests check behaviour, not looks.
- **Screen sizes:** player pages must work from a 360px phone to a full desktop, including half-width windows and tablets. Host desks are designed for tablets and desktops (full and half width) and must not break on a phone. Below 1024px the header collapses into a **Menu**; the host desk's Play tab goes to two columns at 1024px; player pages show chat beside the buzzer at 1024px when chat is on.
