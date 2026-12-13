/**
 * Keeps the committed logo files honest: the SVGs must equal what the
 * generator would write for the current brand colours, and the PNGs and
 * favicon must exist at the documented sizes. After changing the logo or a
 * `--brand-*` token, run `bun run brand:generate`.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  APPLE_ICON_SIZE,
  buildFaviconJobs,
  buildLogoSvgs,
  buildRasterJobs,
  buildSocialCardAltTexts,
  buildSocialCardJob,
  FAVICON_SIZES,
  readBrandColours,
  SOCIAL_CARD_IMAGES,
} from "@/utils/logo/assets";

const ROOT = join(__dirname, "../../../..");
const css = readFileSync(join(ROOT, "src/styles/globals.css"), "utf8");
const colours = readBrandColours(css)._unsafeUnwrap();

describe("readBrandColours", () => {
  it("reads the brand tokens as hex", () => {
    expect(colours).toEqual({
      paper: "#faf6ee",
      ink: "#151e35",
      "buzzer-light": "#fb5b40",
      buzzer: "#d02e1e",
      "buzzer-deep": "#b01003",
      "navy-tile": "#13316d",
    });
  });

  it("names the missing token", () => {
    const result = readBrandColours(css.replace("--brand-ink:", "--brand-x:"));
    expect(result._unsafeUnwrapErr().message).toContain("--brand-ink");
  });

  it("does not mistake --brand-buzzer-deep for --brand-buzzer", () => {
    const result = readBrandColours(
      css.replace(/--brand-buzzer: [^;]+;/, "--brand-other: 1;"),
    );
    expect(result.isErr()).toBe(true);
  });
});

describe("committed logo files", () => {
  it.each(Object.entries(buildLogoSvgs(colours)))(
    "%s matches the generator",
    (path, svg) => {
      expect(readFileSync(join(ROOT, path), "utf8")).toBe(svg);
    },
  );

  it("has every PNG at its size", () => {
    for (const { path, size } of buildRasterJobs(colours)) {
      const png = readFileSync(join(ROOT, path));
      expect(png.subarray(1, 4).toString(), path).toBe("PNG");
      expect(png.readUInt32BE(16), `${path} width`).toBe(size);
      expect(png.readUInt32BE(20), `${path} height`).toBe(size);
    }
  });

  it("has an apple icon and a favicon with each size", () => {
    expect(
      buildRasterJobs(colours).find((j) => j.path === "src/app/apple-icon.png")
        ?.size,
    ).toBe(APPLE_ICON_SIZE);

    const ico = readFileSync(join(ROOT, "src/app/favicon.ico"));
    expect(ico.readUInt16LE(2)).toBe(1); // type: icon
    const count = ico.readUInt16LE(4);
    const sizes = Array.from({ length: count }, (_, i) =>
      ico.readUInt8(6 + 16 * i),
    );
    expect(sizes).toEqual([...FAVICON_SIZES]);
    expect(buildFaviconJobs(colours).map((j) => j.size)).toEqual(sizes);
  });

  it("has a 1200 x 630 opaque social card for Open Graph and Twitter", () => {
    const { width, height } = buildSocialCardJob(colours);
    const cards = SOCIAL_CARD_IMAGES.map((path) =>
      readFileSync(join(ROOT, path)),
    );
    for (const png of cards) {
      expect(png.subarray(1, 4).toString()).toBe("PNG");
      expect(png.readUInt32BE(16)).toBe(width);
      expect(png.readUInt32BE(20)).toBe(height);
      // PNG colour type 2 is RGB: no alpha, so no app can paint it black.
      expect(png.readUInt8(25)).toBe(2);
    }
    expect(cards[1]!.equals(cards[0]!)).toBe(true);
  });

  it.each(Object.entries(buildSocialCardAltTexts()))(
    "%s matches the generator, with no trailing newline",
    (path, text) => {
      const written = readFileSync(join(ROOT, path), "utf8");
      expect(written).toBe(text);
      expect(written.endsWith("\n")).toBe(false);
    },
  );

  it("leaves no public/favicon.ico to clash with src/app/favicon.ico", () => {
    expect(existsSync(join(ROOT, "public/favicon.ico"))).toBe(false);
  });
});
