import { describe, expect, it } from "vitest";

import { redactSecrets } from "@/utils/redact";

describe("redactSecrets", () => {
  it("hides token-like fields at any depth and leaves the rest", () => {
    const input = {
      gameCode: "ABC123",
      token: "player-secret",
      nested: [{ gameUserToken: "x", label: "ok" }],
      tokenStorage: { ABC123: "another" },
      empty: null,
    };
    expect(redactSecrets(input)).toEqual({
      gameCode: "ABC123",
      token: "[redacted]",
      nested: [{ gameUserToken: "[redacted]", label: "ok" }],
      tokenStorage: "[redacted]",
      empty: null,
    });
    expect(input.token).toBe("player-secret");
  });

  it("returns non-plain values untouched and stops at a depth limit", () => {
    const when = new Date();
    expect(redactSecrets(when)).toBe(when);
    expect(redactSecrets("token")).toBe("token");

    const deep: Record<string, unknown> = {};
    let cursor = deep;
    for (let i = 0; i < 20; i++) {
      const next: Record<string, unknown> = {};
      cursor.next = next;
      cursor = next;
    }
    expect(JSON.stringify(redactSecrets(deep))).toContain("[truncated]");
  });
});
