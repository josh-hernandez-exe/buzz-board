import { describe, expect, it } from "vitest";

import { LOGO_CSS_PALETTE, logoSvg } from "@/utils/logo/logo";

const PALETTE = {
  outline: "#151e35",
  domeLight: "#fb5b40",
  dome: "#d02e1e",
  domeDeep: "#b01003",
};

describe("logoSvg", () => {
  it("is deterministic", () => {
    expect(logoSvg({ palette: PALETTE })).toBe(logoSvg({ palette: PALETTE }));
  });

  it("draws the hexagon, arcs, dome and three score tiles in the full mark", () => {
    const svg = logoSvg({ palette: PALETTE });
    expect(svg.match(/<polygon /g)).toHaveLength(1);
    expect(svg.match(/<path /g)).toHaveLength(4);
    expect(svg.match(/<rect /g)).toHaveLength(3);
    expect(svg).toContain('fill="url(#bb-dome)"');
  });

  it("drops the arcs and tiles in the compact mark so it survives 16px", () => {
    const svg = logoSvg({ palette: PALETTE, variant: "compact" });
    expect(svg).not.toContain("<path ");
    expect(svg).not.toContain("<rect ");
    expect(svg).toContain("<circle ");
  });

  it("namespaces the gradient so marks can share a page", () => {
    const svg = logoSvg({ palette: PALETTE, id: "x1" });
    expect(svg).toContain('id="x1-dome"');
    expect(svg).toContain("url(#x1-dome)");
  });

  it("is decorative unless it has a title", () => {
    expect(logoSvg({ palette: PALETTE })).toContain('aria-hidden="true"');
    const titled = logoSvg({ palette: PALETTE, title: "Buzz <Board>" });
    expect(titled).toContain('role="img"');
    expect(titled).toContain("<title>Buzz &lt;Board&gt;</title>");
    expect(titled).not.toContain("aria-hidden");
  });

  it("wraps the mark in a tile and writes optional size and CSS", () => {
    const svg = logoSvg({
      palette: PALETTE,
      size: 48,
      css: "svg{color:red}",
      tile: { fill: "#13316d", radius: 14, scale: 0.8 },
    });
    expect(svg).toContain('width="48" height="48"');
    expect(svg).toContain("<style>svg{color:red}</style>");
    expect(svg).toContain(
      '<rect width="64" height="64" rx="14" fill="#13316d"/>',
    );
    expect(svg).toContain('transform="translate(6.4 6.4) scale(0.8)"');
  });

  it("can take its paints from the page theme", () => {
    const svg = logoSvg({ palette: LOGO_CSS_PALETTE });
    expect(svg).toContain('stroke="currentColor"');
    expect(svg).toContain('stop-color="var(--brand-buzzer)"');
    expect(svg).not.toMatch(/#[0-9a-f]{6}/i);
  });
});
