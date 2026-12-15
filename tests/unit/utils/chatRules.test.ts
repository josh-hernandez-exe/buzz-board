import { describe, expect, it } from "vitest";

import {
  canMute,
  CHAT_LIMITS,
  normalizeChatBody,
  projectedSenderLabel,
  type ProjectedSender,
} from "@/utils/chatRules";

describe("normalizeChatBody", () => {
  it("accepts exactly 2,000 UTF-8 bytes and rejects 2,001", () => {
    expect(normalizeChatBody("a".repeat(2_000)).isOk()).toBe(true);
    expect(normalizeChatBody("a".repeat(2_001))._unsafeUnwrapErr()).toEqual({
      kind: "tooLong",
      maxBytes: CHAT_LIMITS.maxMessageBytes,
    });
  });

  it("counts multibyte characters by their UTF-8 size", () => {
    // "é" is 2 bytes and "🦊" is 4 bytes in UTF-8.
    expect(normalizeChatBody("é".repeat(1_000)).isOk()).toBe(true);
    expect(normalizeChatBody(`${"é".repeat(1_000)}x`).isErr()).toBe(true);
    expect(normalizeChatBody("🦊".repeat(500)).isOk()).toBe(true);
    expect(normalizeChatBody(`${"🦊".repeat(500)}x`).isErr()).toBe(true);
  });

  it("keeps newlines and tabs, normalizes line endings, and trims", () => {
    expect(normalizeChatBody("  hi\r\nthere\tyou \n")._unsafeUnwrap()).toBe(
      "hi\nthere\tyou",
    );
  });

  it("applies NFC so the byte count matches what is stored", () => {
    expect(normalizeChatBody("Cafe\u0301")._unsafeUnwrap()).toBe("Café");
  });

  it.each([
    ["a null character", "a\u0000b"],
    ["an escape character", "a\u001bb"],
    ["a bidi override", "a\u202eb"],
    ["a bidi isolate", "a\u2066b"],
  ])("rejects %s", (_, body) => {
    expect(normalizeChatBody(body)._unsafeUnwrapErr()).toEqual({
      kind: "forbiddenCharacter",
    });
  });

  it("rejects blank messages", () => {
    expect(normalizeChatBody(" \n\t ")._unsafeUnwrapErr()).toEqual({
      kind: "empty",
    });
  });
});

describe("canMute", () => {
  it("lets every staff role mute players", () => {
    for (const role of ["owner", "cohost", "moderator"] as const) {
      expect(canMute(role, { kind: "player" }, false)).toBe(true);
    }
  });

  it("lets co-hosts and the owner mute helpers, but nobody mutes the owner", () => {
    expect(canMute("cohost", { kind: "staff", role: "moderator" }, false)).toBe(
      true,
    );
    expect(canMute("cohost", { kind: "staff", role: "cohost" }, false)).toBe(
      true,
    );
    expect(
      canMute("moderator", { kind: "staff", role: "moderator" }, false),
    ).toBe(false);
    for (const role of ["owner", "cohost", "moderator"] as const) {
      expect(canMute(role, { kind: "staff", role: "owner" }, false)).toBe(
        false,
      );
    }
  });

  it("never lets someone mute themselves", () => {
    expect(canMute("owner", { kind: "player" }, true)).toBe(false);
  });
});

describe("projectedSenderLabel", () => {
  const nova = (
    player: Partial<NonNullable<ProjectedSender["player"]>> = {},
  ): ProjectedSender => ({
    staff: false,
    player: {
      index: 3,
      name: "Nova",
      removed: false,
      teamName: "Owls",
      ...player,
    },
  });
  const team = { named: false, teamGame: true };

  it("shows the player number and team until names are on", () => {
    expect(projectedSenderLabel(nova(), team)).toBe("Player 3 · Owls");
    expect(projectedSenderLabel(nova(), { ...team, named: true })).toBe(
      "Nova · Owls",
    );
  });

  it("leaves the team out of individual games and for unassigned players", () => {
    // An individual game's "team" is the player, so it would leak the name.
    expect(
      projectedSenderLabel(nova({ teamName: "Nova" }), {
        named: false,
        teamGame: false,
      }),
    ).toBe("Player 3");
    expect(projectedSenderLabel(nova({ teamName: null }), team)).toBe(
      "Player 3",
    );
  });

  it("never names staff, removed players or missing player rows", () => {
    for (const named of [false, true]) {
      const options = { ...team, named };
      expect(projectedSenderLabel({ staff: true, player: null }, options)).toBe(
        "Organizer",
      );
      expect(projectedSenderLabel(nova({ removed: true }), options)).toBe(
        "Removed player",
      );
      expect(
        projectedSenderLabel({ staff: false, player: null }, options),
      ).toBe("Player");
    }
  });
});
