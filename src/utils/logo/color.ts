import { err, ok, type Result } from "neverthrow";

export type Oklch = { l: number; c: number; h: number };

/**
 * Parses the `oklch(L C H)` form the brand tokens in src/styles/globals.css
 * use. Lightness may be a fraction (0.56) or a percentage (56%); an alpha
 * part is ignored.
 */
export function parseOklch(css: string): Result<Oklch, Error> {
  const match =
    /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?\s*(?:\/[^)]*)?\)$/i.exec(
      css.trim(),
    );
  if (!match) return err(new Error(`Not an oklch() colour: "${css}"`));
  const l = Number(match[1]) / (match[2] ? 100 : 1);
  const c = Number(match[3]);
  const h = Number(match[4]);
  if (![l, c, h].every(Number.isFinite)) {
    return err(new Error(`Not an oklch() colour: "${css}"`));
  }
  return ok({ l, c, h });
}

/** OKLCH to a `#rrggbb` string, clipped to the sRGB gamut. */
export function oklchToHex({ l, c, h }: Oklch): string {
  const rad = (h * Math.PI) / 180;
  const a = c * Math.cos(rad);
  const b = c * Math.sin(rad);
  const lp = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mp = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const sp = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * lp - 3.3077115913 * mp + 0.2309699292 * sp,
    -1.2684380046 * lp + 2.6097574011 * mp - 0.3413193965 * sp,
    -0.0041960863 * lp - 0.7034186147 * mp + 1.707614701 * sp,
  ];
  const encode = (v: number) => {
    const clipped = Math.min(1, Math.max(0, v));
    return clipped <= 0.0031308
      ? 12.92 * clipped
      : 1.055 * clipped ** (1 / 2.4) - 0.055;
  };
  return (
    "#" +
    linear
      .map((v) =>
        Math.round(encode(v) * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
