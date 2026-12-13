import { describe, expect, it } from "vitest";

import { oklchToHex, parseOklch } from "@/utils/logo/color";

describe("parseOklch", () => {
  it("reads the form the brand tokens use", () => {
    expect(parseOklch("oklch(0.56 0.2 30)")._unsafeUnwrap()).toEqual({
      l: 0.56,
      c: 0.2,
      h: 30,
    });
  });

  it("accepts a percentage lightness, a deg suffix and alpha", () => {
    expect(parseOklch("oklch(56% 0.2 30deg / 0.5)")._unsafeUnwrap()).toEqual({
      l: 0.56,
      c: 0.2,
      h: 30,
    });
  });

  it("rejects anything else", () => {
    expect(parseOklch("#d02e1e").isErr()).toBe(true);
    expect(parseOklch("oklch(0.56 0.2)").isErr()).toBe(true);
  });
});

describe("oklchToHex", () => {
  it("converts the brand colours to the hex values the logo files use", () => {
    expect(oklchToHex({ l: 0.56, c: 0.2, h: 30 })).toBe("#d02e1e");
    expect(oklchToHex({ l: 0.24, c: 0.045, h: 265 })).toBe("#151e35");
    expect(oklchToHex({ l: 0.975, c: 0.012, h: 85 })).toBe("#faf6ee");
  });

  it("maps the extremes and clips out-of-gamut colours", () => {
    expect(oklchToHex({ l: 1, c: 0, h: 0 })).toBe("#ffffff");
    expect(oklchToHex({ l: 0, c: 0, h: 0 })).toBe("#000000");
    expect(oklchToHex({ l: 0.7, c: 0.4, h: 145 })).toMatch(/^#[0-9a-f]{6}$/);
  });
});
