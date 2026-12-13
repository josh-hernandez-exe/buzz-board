/**
 * The site-wide `<head>` metadata, including the Open Graph and Twitter card
 * tags that link previews read (see docs/design-system.md, "Social sharing
 * card"). Kept pure so a unit test can check it without rendering the layout.
 */
import { err, ok, type Result } from "neverthrow";
import type { Metadata } from "next";

export const SITE_NAME = "Buzz Board";
export const SITE_DESCRIPTION = "Buzzer & Scoreboard System by Josh Hernandez";

/** Used when no public origin is configured, such as a build with env validation skipped. */
export const FALLBACK_SITE_ORIGIN = "http://localhost:3000";

/**
 * Parses the public origin, `NEXT_PUBLIC_QRCODE_BASE_URL`. Open Graph needs
 * absolute URLs, and the preview image is fetched by other servers, so a
 * relative or non-HTTP value would produce a link nobody can open.
 */
export function parseSiteOrigin(value: string | undefined): Result<URL, Error> {
  if (!value) return err(new Error("No site origin is configured"));
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return err(new Error(`Site origin must be http or https: ${value}`));
    }
    return ok(url);
  } catch {
    return err(new Error(`Site origin is not a URL: ${value}`));
  }
}

/**
 * `metadataBase` turns the relative `opengraph-image` and `twitter-image`
 * paths that Next adds into absolute URLs.
 *
 * `openGraph.url` is left out on purpose: every page inherits these fields,
 * and a fixed URL would be wrong for all but one of them (and could name a
 * private invite or recovery link). Without it, previews use the shared URL.
 */
export function buildSiteMetadata(
  origin: string | undefined,
): Metadata & { metadataBase: URL } {
  const base = parseSiteOrigin(origin).unwrapOr(new URL(FALLBACK_SITE_ORIGIN));
  return {
    metadataBase: base,
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
    applicationName: SITE_NAME,
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      title: SITE_NAME,
      description: SITE_DESCRIPTION,
      locale: "en_US",
    },
    twitter: {
      card: "summary_large_image",
      title: SITE_NAME,
      description: SITE_DESCRIPTION,
    },
  };
}
