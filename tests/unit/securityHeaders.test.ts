import { describe, expect, it } from "vitest";

import {
  buildContentSecurityPolicy,
  buildSecurityHeaders,
} from "@/securityHeaders";

const directive = (policy: string, name: string) =>
  policy
    .split("; ")
    .find((part) => part.startsWith(`${name} `))
    ?.slice(name.length + 1);

describe("security headers", () => {
  it("keeps data on this origin while allowing https media and YouTube", () => {
    const policy = buildContentSecurityPolicy();
    expect(directive(policy, "connect-src")).toBe("'self'");
    expect(directive(policy, "img-src")).toContain("https:");
    expect(directive(policy, "media-src")).toContain("https:");
    expect(directive(policy, "frame-src")).toBe(
      "https://www.youtube-nocookie.com",
    );
    expect(directive(policy, "frame-ancestors")).toBe("'none'");
    expect(directive(policy, "object-src")).toBe("'none'");
    // A form-action rule would block Auth.js redirecting to the provider.
    expect(directive(policy, "form-action")).toBeUndefined();
  });

  it("allows eval and WebSockets only in development", () => {
    const prod = buildContentSecurityPolicy({ isDev: false });
    const dev = buildContentSecurityPolicy({ isDev: true });
    expect(prod).not.toContain("unsafe-eval");
    expect(directive(prod, "connect-src")).not.toContain("ws:");
    expect(directive(dev, "script-src")).toContain("'unsafe-eval'");
    expect(directive(dev, "connect-src")).toContain("ws:");
  });

  it("sends the policy with the baseline headers", () => {
    const names = buildSecurityHeaders().map((h) => h.key);
    expect(names).toEqual(
      expect.arrayContaining([
        "Content-Security-Policy",
        "X-Content-Type-Options",
        "X-Frame-Options",
        "Referrer-Policy",
      ]),
    );
  });
});
