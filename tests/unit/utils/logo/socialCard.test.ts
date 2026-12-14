import { describe, expect, it } from "vitest";

import { LOGO_CSS_PALETTE } from "@/utils/logo/logo";
import {
  SOCIAL_CARD_HEIGHT,
  SOCIAL_CARD_MARK_SIZE,
  SOCIAL_CARD_WIDTH,
  socialCardSvg,
} from "@/utils/logo/socialCard";

const OPTIONS = {
  palette: LOGO_CSS_PALETTE,
  background: "#13316d",
  glow: "#fb5b40",
  title: "Buzz <Board> logo",
};

describe("socialCardSvg", () => {
  const svg = socialCardSvg(OPTIONS);

  it("is deterministic", () => {
    expect(socialCardSvg(OPTIONS)).toBe(svg);
  });

  it("is a 1200 x 630 canvas with an opaque, full-bleed background", () => {
    expect(svg).toContain('viewBox="0 0 1200 630" width="1200" height="630"');
    expect(svg).toContain(
      `<rect width="${SOCIAL_CARD_WIDTH}" height="${SOCIAL_CARD_HEIGHT}" fill="#13316d"/>`,
    );
  });

  it("keeps the mark inside the middle square that chat apps crop to", () => {
    const [, x, y, scale] = /translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+)\)/
      .exec(svg)!
      .map(Number);
    const side = 64 * scale!;
    const squareLeft = (SOCIAL_CARD_WIDTH - SOCIAL_CARD_HEIGHT) / 2;

    expect(side).toBeCloseTo(SOCIAL_CARD_MARK_SIZE);
    expect(x!).toBeGreaterThanOrEqual(squareLeft);
    expect(x! + side).toBeLessThanOrEqual(squareLeft + SOCIAL_CARD_HEIGHT);
    expect(y!).toBeGreaterThan(0);
    expect(y! + side).toBeLessThan(SOCIAL_CARD_HEIGHT);
    // Centred, so the margin is the same on both sides.
    expect(x! * 2 + side).toBeCloseTo(SOCIAL_CARD_WIDTH);
    expect(y! * 2 + side).toBeCloseTo(SOCIAL_CARD_HEIGHT);
  });

  it("names the image for screen readers and escapes the name", () => {
    expect(svg).toContain('aria-label="Buzz &lt;Board&gt; logo"');
    expect(svg).toContain("<title>Buzz &lt;Board&gt; logo</title>");
  });

  it("escapes double quotes so the name cannot end the attribute", () => {
    const quoted = socialCardSvg({ ...OPTIONS, title: 'Buzz "Board" logo' });

    expect(quoted).toContain('aria-label="Buzz &quot;Board&quot; logo"');
    expect(quoted).not.toContain('aria-label="Buzz "Board"');
  });

  it("uses its own gradient ids so they can't clash with another mark", () => {
    expect(svg).toContain('id="bb-card-dome"');
    expect(svg).toContain('id="bb-card-glow"');
    expect(svg).not.toContain('id="bb-dome"');
  });
});
