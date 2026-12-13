/**
 * Regenerates the logo assets from the brand colours in src/styles/globals.css:
 *
 *   bun run brand:generate
 *
 * Writes (see docs/design-system.md, "Logo and brand assets"):
 * - public/brand/*.svg and *.png: the mark for light and dark backgrounds,
 *   a compact variant for small sizes, and an app-icon tile;
 * - src/app/icon.svg, favicon.ico and apple-icon.png, which Next serves as
 *   the browser tab and home screen icons;
 * - src/app/opengraph-image.png and twitter-image.png (with .alt.txt files),
 *   the 1200 x 630 card that link previews show.
 *
 * Deterministic: the same colours and the same sharp version give the same
 * files. The SVGs are also checked by tests/unit/utils/logo/assets.test.ts.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

import {
  buildFaviconJobs,
  buildLogoSvgs,
  buildRasterJobs,
  buildSocialCardAltTexts,
  buildSocialCardJob,
  readBrandColours,
  SOCIAL_CARD_IMAGES,
  type RasterJob,
  type SocialCardJob,
} from "@/utils/logo/assets";
import { packIco } from "./ico";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");

async function render({ svg, size }: RasterJob): Promise<Buffer> {
  // The SVG is 64 units wide at 72 dpi, so this density gives `size` pixels.
  return sharp(Buffer.from(svg), { density: (72 * size) / 64 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function renderCard({ svg, width, height }: SocialCardJob) {
  // The card's SVG is sized in pixels, which are points at 72 dpi.
  return sharp(Buffer.from(svg), { density: 72 })
    .resize(width, height)
    .flatten({ background: "#000000" }) // opaque: some apps paint alpha black
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function write(path: string, data: string | Buffer) {
  const target = join(ROOT, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, data);
  console.log(`wrote ${path}`);
}

const css = await readFile(join(ROOT, "src/styles/globals.css"), "utf8");
const colours = readBrandColours(css);
if (colours.isErr()) {
  console.error(colours.error.message);
  process.exit(1);
}

for (const [path, svg] of Object.entries(buildLogoSvgs(colours.value))) {
  await write(path, svg);
}
for (const job of buildRasterJobs(colours.value)) {
  await write(job.path, await render(job));
}
const favicons = buildFaviconJobs(colours.value);
await write(
  "src/app/favicon.ico",
  packIco(
    await Promise.all(
      favicons.map(async (job) => ({ size: job.size, png: await render(job) })),
    ),
  ),
);

const card = await renderCard(buildSocialCardJob(colours.value));
for (const path of SOCIAL_CARD_IMAGES) {
  await write(path, card);
}
for (const [path, text] of Object.entries(buildSocialCardAltTexts())) {
  await write(path, text);
}
