/**
 * Everything `bun run brand:generate` writes, as pure functions of the brand
 * colours in src/styles/globals.css. The script does the file and image
 * work; a unit test checks the committed SVGs against `buildLogoSvgs`, so a
 * palette or geometry change can't land without regenerating the assets.
 */
import { err, ok, type Result } from "neverthrow";

import { oklchToHex, parseOklch } from "./color";
import { logoSvg, type LogoPalette, type LogoTile } from "./logo";
import {
  SOCIAL_CARD_HEIGHT,
  SOCIAL_CARD_WIDTH,
  socialCardSvg,
} from "./socialCard";

const BRAND_COLOURS = [
  "paper",
  "ink",
  "buzzer-light",
  "buzzer",
  "buzzer-deep",
  "navy-tile",
] as const;

/** The `--brand-*` tokens the logo uses, as `#rrggbb`. */
export type BrandHex = Record<(typeof BRAND_COLOURS)[number], string>;

export function readBrandColours(css: string): Result<BrandHex, Error> {
  const found: Partial<BrandHex> = {};
  for (const name of BRAND_COLOURS) {
    const value = new RegExp(`--brand-${name}:\\s*([^;]+);`).exec(css)?.[1];
    if (!value) return err(new Error(`--brand-${name} not found in the CSS`));
    const parsed = parseOklch(value);
    if (parsed.isErr()) return err(parsed.error);
    found[name] = oklchToHex(parsed.value);
  }
  return ok(found as BrandHex);
}

/** Outline colours for light and for dark backgrounds; the dome is always red. */
export function logoPalettes(colours: BrandHex) {
  const dome = {
    domeLight: colours["buzzer-light"],
    dome: colours.buzzer,
    domeDeep: colours["buzzer-deep"],
  };
  return {
    light: { outline: colours.ink, ...dome },
    dark: { outline: colours.paper, ...dome },
  } satisfies Record<string, LogoPalette>;
}

/** Sizes of the transparent PNG exports in public/brand. */
export const FULL_SIZES = [128, 256, 512] as const;
export const COMPACT_SIZES = [16, 32, 64] as const;
export const TILE_SIZE = 512;
/** Sizes packed into src/app/favicon.ico. */
export const FAVICON_SIZES = [16, 32, 48] as const;
export const APPLE_ICON_SIZE = 180;

const FAVICON_TILE = (colours: BrandHex): LogoTile => ({
  fill: colours["navy-tile"],
  radius: 14,
  scale: 0.88,
});

/** The SVG files, keyed by their path from the repository root. */
export function buildLogoSvgs(colours: BrandHex): Record<string, string> {
  const { light, dark } = logoPalettes(colours);
  return {
    "public/brand/logo-light.svg": logoSvg({ palette: light }),
    "public/brand/logo-dark.svg": logoSvg({ palette: dark }),
    "public/brand/logo-compact-light.svg": logoSvg({
      palette: light,
      variant: "compact",
    }),
    "public/brand/logo-compact-dark.svg": logoSvg({
      palette: dark,
      variant: "compact",
    }),
    "public/brand/logo-tile.svg": logoSvg({
      palette: dark,
      tile: { fill: colours["navy-tile"], radius: 14, scale: 0.84 },
    }),
    // The browser tab icon follows the browser's light or dark scheme.
    "src/app/icon.svg": logoSvg({
      palette: { ...light, outline: "currentColor" },
      variant: "compact",
      css: `svg{color:${light.outline}}@media (prefers-color-scheme:dark){svg{color:${dark.outline}}}`,
    }),
  };
}

export type RasterJob = { path: string; svg: string; size: number };

/** The PNG files: each is the SVG `svg` rendered at `size` pixels square. */
export function buildRasterJobs(colours: BrandHex): RasterJob[] {
  const { light, dark } = logoPalettes(colours);
  const jobs: RasterJob[] = [];
  for (const [theme, palette] of [
    ["light", light],
    ["dark", dark],
  ] as const) {
    const full = logoSvg({ palette });
    const compact = logoSvg({ palette, variant: "compact" });
    for (const size of FULL_SIZES) {
      jobs.push({
        path: `public/brand/logo-${theme}-${size}.png`,
        svg: full,
        size,
      });
    }
    for (const size of COMPACT_SIZES) {
      jobs.push({
        path: `public/brand/logo-compact-${theme}-${size}.png`,
        svg: compact,
        size,
      });
    }
  }
  jobs.push({
    path: `public/brand/logo-tile-${TILE_SIZE}.png`,
    svg: logoSvg({
      palette: dark,
      tile: { fill: colours["navy-tile"], radius: 14, scale: 0.84 },
    }),
    size: TILE_SIZE,
  });
  // iOS rounds the corners itself, so the home screen icon is a full-bleed square.
  jobs.push({
    path: "src/app/apple-icon.png",
    svg: logoSvg({
      palette: dark,
      tile: { fill: colours["navy-tile"], radius: 0, scale: 0.8 },
    }),
    size: APPLE_ICON_SIZE,
  });
  return jobs;
}

/** The images packed into src/app/favicon.ico. */
export function buildFaviconJobs(colours: BrandHex): RasterJob[] {
  const svg = logoSvg({
    palette: logoPalettes(colours).dark,
    variant: "compact",
    tile: FAVICON_TILE(colours),
  });
  return FAVICON_SIZES.map((size) => ({
    path: `src/app/favicon.ico#${size}`,
    svg,
    size,
  }));
}

/**
 * The social sharing card. Next serves `opengraph-image` and `twitter-image`
 * files in `src/app` as the `og:image` and `twitter:image` of every page, and
 * reads the text in the `.alt.txt` file beside each as the image's alt text.
 */
export const SOCIAL_CARD_IMAGES = [
  "src/app/opengraph-image.png",
  "src/app/twitter-image.png",
] as const;

export const SOCIAL_CARD_ALT =
  "Buzz Board logo: a hexagon around a red buzzer dome, above three score tiles, on a navy background";

export type SocialCardJob = { svg: string; width: number; height: number };

/** The card, rendered once and written to every path in `SOCIAL_CARD_IMAGES`. */
export function buildSocialCardJob(colours: BrandHex): SocialCardJob {
  return {
    svg: socialCardSvg({
      palette: logoPalettes(colours).dark,
      background: colours["navy-tile"],
      glow: colours["buzzer-light"],
      title: SOCIAL_CARD_ALT,
    }),
    width: SOCIAL_CARD_WIDTH,
    height: SOCIAL_CARD_HEIGHT,
  };
}

/**
 * The alt text files, keyed by their path from the repository root. Next
 * copies the file into `og:image:alt` as it is, so there is no trailing newline.
 */
export function buildSocialCardAltTexts(): Record<string, string> {
  return Object.fromEntries(
    SOCIAL_CARD_IMAGES.map((path) => [
      path.replace(/\.png$/, ".alt.txt"),
      SOCIAL_CARD_ALT,
    ]),
  );
}
