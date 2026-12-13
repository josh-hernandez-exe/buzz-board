import { describe, expect, it } from "vitest";

import {
  buildSiteMetadata,
  FALLBACK_SITE_ORIGIN,
  parseSiteOrigin,
} from "@/utils/siteMetadata";

describe("parseSiteOrigin", () => {
  it("accepts an http or https origin", () => {
    expect(
      parseSiteOrigin("https://buzz.example.com")._unsafeUnwrap().href,
    ).toBe("https://buzz.example.com/");
    expect(parseSiteOrigin("http://localhost:3000").isOk()).toBe(true);
  });

  it.each([undefined, "", "buzz.example.com", "ftp://buzz.example.com"])(
    "rejects %j",
    (value) => {
      expect(parseSiteOrigin(value).isErr()).toBe(true);
    },
  );
});

describe("buildSiteMetadata", () => {
  it("resolves the card image against the configured origin", () => {
    const { metadataBase } = buildSiteMetadata("https://buzz.example.com");
    expect(metadataBase.origin).toBe("https://buzz.example.com");
  });

  it("falls back to localhost when the origin is missing or invalid", () => {
    for (const origin of [undefined, "not a url"]) {
      expect(buildSiteMetadata(origin).metadataBase.href).toBe(
        `${FALLBACK_SITE_ORIGIN}/`,
      );
    }
  });

  it("asks for a large Twitter card and describes the site as a website", () => {
    const { openGraph, twitter } = buildSiteMetadata(undefined);
    expect(openGraph).toMatchObject({
      type: "website",
      siteName: "Buzz Board",
    });
    expect(twitter).toMatchObject({ card: "summary_large_image" });
  });

  it("sets no og:url, which every page would inherit", () => {
    expect(buildSiteMetadata(undefined).openGraph).not.toHaveProperty("url");
  });

  it("sets no image of its own, so the opengraph-image file is used", () => {
    const { openGraph, twitter } = buildSiteMetadata(undefined);
    expect(openGraph).not.toHaveProperty("images");
    expect(twitter).not.toHaveProperty("images");
  });
});
