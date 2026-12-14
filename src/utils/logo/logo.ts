/**
 * The Buzz Board logo as pure, deterministic SVG: no randomness, no clock,
 * so the same inputs always give byte-identical markup. One renderer feeds
 * the inline `LogoMark` component and every static asset that
 * `bun run brand:generate` writes (see docs/design-system.md).
 *
 * The mark is a pointy-top hexagon outline around a buzzer dome with
 * vibration arcs and three score tiles. A compact variant drops the arcs
 * and tiles and thickens the strokes so it stays legible at 16 to 24px.
 */

export type LogoVariant = "full" | "compact";

/** Paint values (hex colours, `currentColor` or CSS `var()` references). */
export type LogoPalette = {
  /** Hexagon, vibration arcs and score tiles. */
  outline: string;
  /** Dome gradient: highlight, body and shadow, plus the base ring. */
  domeLight: string;
  dome: string;
  domeDeep: string;
};

/** Paints that follow the page's theme: for the inline `LogoMark`. */
export const LOGO_CSS_PALETTE: LogoPalette = {
  outline: "currentColor",
  domeLight: "var(--brand-buzzer-light)",
  dome: "var(--brand-buzzer)",
  domeDeep: "var(--brand-buzzer-deep)",
};

export type LogoTile = {
  fill: string;
  /** Corner radius in viewBox units (0 for a full-bleed square). */
  radius: number;
  /** Size of the mark inside the tile, as a fraction of the tile. */
  scale: number;
};

export type LogoSvgOptions = {
  variant?: LogoVariant;
  palette: LogoPalette;
  /** Keeps the gradient id unique when several marks share a page. */
  id?: string;
  /** Pixel size to write as `width` and `height`; omit to let CSS size it. */
  size?: number;
  tile?: LogoTile;
  /** CSS for a `<style>` element, for example a dark-mode media query. */
  css?: string;
  /** Accessible name. Without it the SVG is marked decorative. */
  title?: string;
};

const GEOMETRY = {
  full: {
    hexRadius: 28.6,
    hexStroke: 3.4,
    arcs: { cy: 24.5, radii: [17.4, 21], spans: [34, 24], width: 2 },
    dome: { cx: 32, cy: 24, scale: 0.85 },
    tiles: true,
  },
  compact: {
    hexRadius: 28,
    hexStroke: 5.2,
    arcs: null,
    dome: { cx: 32, cy: 32, scale: 1.12 },
    tiles: false,
  },
} as const;

const round = (n: number) => String(Math.round(n * 100) / 100);

const polar = (cx: number, cy: number, r: number, deg: number) =>
  [
    cx + r * Math.cos((deg * Math.PI) / 180),
    cy + r * Math.sin((deg * Math.PI) / 180),
  ] as const;

const hexagon = (cx: number, cy: number, r: number) =>
  Array.from({ length: 6 }, (_, k) => polar(cx, cy, r, 60 * k - 30))
    .map(([x, y]) => `${round(x)},${round(y)}`)
    .join(" ");

function vibrationArcs(
  { cy, radii, spans, width }: NonNullable<(typeof GEOMETRY)["full"]["arcs"]>,
  stroke: string,
) {
  return [180, 0]
    .flatMap((mid) =>
      radii.map((r, i) => {
        const half = (spans[i] ?? 0) / 2;
        const [x0, y0] = polar(32, cy, r, mid - half);
        const [x1, y1] = polar(32, cy, r, mid + half);
        const opacity = i === 0 ? 1 : 0.55;
        return `<path d="M${round(x0)} ${round(y0)}A${r} ${r} 0 0 1 ${round(x1)} ${round(y1)}" stroke="${stroke}" stroke-opacity="${opacity}" stroke-width="${width}" stroke-linecap="round" fill="none"/>`;
      }),
    )
    .join("");
}

/** Escapes text for use inside an XML element or a double-quoted attribute. */
export const xml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/**
 * The mark's SVG `defs` and drawing, in the 64-unit box of `viewBox="0 0 64 64"`.
 * `logoSvg` wraps them in a square `<svg>`; the social card places them on a
 * larger canvas.
 */
export function logoParts({
  variant = "full",
  palette,
  id = "bb",
  tile,
}: Pick<LogoSvgOptions, "variant" | "palette" | "id" | "tile">): {
  defs: string;
  body: string;
} {
  const g = GEOMETRY[variant];
  const gradient = `${id}-dome`;

  let mark = `<polygon points="${hexagon(32, 32, g.hexRadius)}" fill="none" stroke="${palette.outline}" stroke-width="${g.hexStroke}" stroke-linejoin="round"/>`;
  if (g.arcs) mark += vibrationArcs(g.arcs, palette.outline);
  mark += `<g transform="translate(${g.dome.cx} ${g.dome.cy}) scale(${g.dome.scale})"><ellipse cy="5.5" rx="14.5" ry="10.5" fill="${palette.domeDeep}"/><circle r="13.5" fill="url(#${gradient})"/><ellipse cx="-4.5" cy="-5.5" rx="5.4" ry="3" transform="rotate(-32 -4.5 -5.5)" fill="#fff" fill-opacity="0.38"/></g>`;
  if (g.tiles) {
    for (let i = 0; i < 3; i++) {
      mark += `<rect x="${round(19 + i * 9.8)}" y="42.5" width="7.4" height="6.2" rx="1.4" fill="${palette.outline}"/>`;
    }
  }

  let body = mark;
  if (tile) {
    const offset = round(32 * (1 - tile.scale));
    body =
      `<rect width="64" height="64" rx="${tile.radius}" fill="${tile.fill}"/>` +
      `<g transform="translate(${offset} ${offset}) scale(${tile.scale})">${mark}</g>`;
  }

  const defs = `<defs><radialGradient id="${gradient}" cx=".35" cy=".3" r=".85"><stop offset="0" stop-color="${palette.domeLight}"/><stop offset=".6" stop-color="${palette.dome}"/><stop offset="1" stop-color="${palette.domeDeep}"/></radialGradient></defs>`;
  return { defs, body };
}

export function logoSvg({
  variant,
  palette,
  id,
  size,
  tile,
  css,
  title,
}: LogoSvgOptions): string {
  const { defs, body } = logoParts({ variant, palette, id, tile });
  const dimensions = size ? ` width="${size}" height="${size}"` : "";
  const a11y = title
    ? ` role="img" aria-label="${xml(title)}"`
    : ` aria-hidden="true"`;
  const style = css ? `<style>${css}</style>` : "";
  const heading = title ? `<title>${xml(title)}</title>` : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"${dimensions}${a11y}>${heading}${style}${defs}${body}</svg>`;
}
