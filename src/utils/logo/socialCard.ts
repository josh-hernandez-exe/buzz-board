/**
 * The social sharing card: the 1200 x 630 image that link previews show for
 * Open Graph and Twitter cards (see docs/design-system.md, "Social sharing
 * card"). Pure and deterministic, like `logoSvg`.
 *
 * Link previews need an opaque raster image, not an SVG, and many apps crop
 * it: WhatsApp and some chat clients keep only the middle square. The mark
 * is therefore centred and fits inside that square with a margin. The card
 * has no text, so it needs no font to render the same everywhere; the
 * preview's title and description come from the page's `og:` tags.
 */
import { logoParts, xml, type LogoPalette } from "./logo";

export const SOCIAL_CARD_WIDTH = 1200;
export const SOCIAL_CARD_HEIGHT = 630;
/** Side of the mark. The centre square is 630 px, so this leaves 105 px around it. */
export const SOCIAL_CARD_MARK_SIZE = 420;

export type SocialCardOptions = {
  palette: LogoPalette;
  /** Solid background colour. */
  background: string;
  /** Colour of the soft glow behind the mark. */
  glow: string;
  /** Accessible name of the image. */
  title: string;
};

export function socialCardSvg({
  palette,
  background,
  glow,
  title,
}: SocialCardOptions): string {
  const { defs, body } = logoParts({ palette, id: "bb-card" });
  const w = SOCIAL_CARD_WIDTH;
  const h = SOCIAL_CARD_HEIGHT;
  const scale = SOCIAL_CARD_MARK_SIZE / 64;
  const x = (w - SOCIAL_CARD_MARK_SIZE) / 2;
  const y = (h - SOCIAL_CARD_MARK_SIZE) / 2;

  const glowDefs = `<defs><radialGradient id="bb-card-glow" gradientUnits="userSpaceOnUse" cx="${w / 2}" cy="${h / 2}" r="${SOCIAL_CARD_MARK_SIZE}"><stop offset="0" stop-color="${glow}" stop-opacity=".16"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient></defs>`;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${xml(title)}">` +
    `<title>${xml(title)}</title>${defs}${glowDefs}` +
    `<rect width="${w}" height="${h}" fill="${background}"/>` +
    `<rect width="${w}" height="${h}" fill="url(#bb-card-glow)"/>` +
    `<g transform="translate(${x} ${y}) scale(${scale})">${body}</g>` +
    `</svg>`
  );
}
