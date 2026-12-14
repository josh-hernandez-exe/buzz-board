/**
 * Points per tap: the host's own list, the game's values or the defaults,
 * read and saved through the real routers. The list never reaches players.
 */
import { describe, expect, it } from "vitest";

import { sampleContent } from "@/utils/rankedAnswers/sample";
import { DEFAULT_SCORE_STEPS } from "@/utils/scoreSteps";

import {
  createGame,
  createUser,
  db,
  joinAsGuest,
  requestCaller,
} from "../support/integration";

// The sample boards' scored rows (practice left out, the ×2 board doubled).
const SAMPLE_ROWS = [
  4, 7, 8, 10, 11, 12, 13, 14, 18, 19, 22, 24, 26, 27, 32, 33, 35, 38, 42, 58,
];

describe("Points per tap choices", () => {
  it("default list, then the game's values, then the host's own list and back", async () => {
    const { admin, game } = await createGame({ teams: 2 });
    expect(await admin.gameAdmin.scoreSteps()).toEqual({
      steps: [...DEFAULT_SCORE_STEPS],
      source: "default",
      gameSteps: [],
    });

    await admin.rankedAnswers.saveDraft({
      draft: sampleContent(2),
      expectedRevision: 0,
    });
    expect(await admin.gameAdmin.scoreSteps()).toMatchObject({
      steps: SAMPLE_ROWS,
      source: "game",
    });

    await admin.gameAdmin.toggleFreezeTeams({ freeze: true });
    expect(
      await admin.gameAdmin.setScoreSteps({ steps: [50, 5, 5, 10] }),
    ).toEqual({ steps: [5, 10, 50], source: "custom", gameSteps: SAMPLE_ROWS });
    expect(
      (await db.game.findUniqueOrThrow({ where: { id: game.id } })).settings,
    ).toEqual({ freezeTeams: true, scoreSteps: [5, 10, 50] });

    // Still the host's list once the frozen copy is playing.
    await admin.rankedAnswers.start();
    expect((await admin.gameAdmin.scoreSteps()).steps).toEqual([5, 10, 50]);

    expect(await admin.gameAdmin.setScoreSteps({ steps: null })).toMatchObject({
      steps: SAMPLE_ROWS,
      source: "game",
    });
    expect(
      (await db.game.findUniqueOrThrow({ where: { id: game.id } })).settings,
    ).toEqual({ freezeTeams: true });
  });

  it("only hosts and co-hosts read or change them; the shared game state leaves them out", async () => {
    const { admin, game } = await createGame({ teams: 2 });
    await admin.rankedAnswers.saveDraft({
      draft: sampleContent(2),
      expectedRevision: 0,
    });
    await admin.gameAdmin.setScoreSteps({ steps: [35, 27] });
    const guest = await joinAsGuest(game.code);
    const mod = await createUser("Mod");
    await db.gameAdmin.create({
      data: { userId: mod.id, gameId: game.id, role: "moderator" },
    });
    const moderator = requestCaller({ gameId: game.id, user: mod });

    for (const [caller, code] of [
      [guest.player, "UNAUTHORIZED"],
      [moderator, "FORBIDDEN"],
    ] as const) {
      await expect(caller.gameAdmin.scoreSteps()).rejects.toMatchObject({
        code,
      });
      await expect(
        caller.gameAdmin.setScoreSteps({ steps: [1] }),
      ).rejects.toMatchObject({ code });
    }
    for (const caller of [guest.player, moderator, admin]) {
      const { settings } = (await caller.gameGeneral.currentGameState()).game;
      expect(settings).not.toHaveProperty("scoreSteps");
    }
    expect((await admin.gameAdmin.scoreSteps()).steps).toEqual([27, 35]);
  });

  it("a duplicate keeps the host's list", async () => {
    const { admin, host } = await createGame({ teams: 2 });
    await admin.gameAdmin.setScoreSteps({ steps: [3, 6, 9] });
    const copy = await admin.gameAdmin.duplicateGame({
      requestId: "score-steps-copy",
    });
    const copyAdmin = requestCaller({ gameId: copy.gameId, user: host });
    expect(await copyAdmin.gameAdmin.scoreSteps()).toMatchObject({
      steps: [3, 6, 9],
      source: "custom",
    });
  });

  it.each([
    [[]],
    [[0, 5]],
    [[2.5]],
    [Array.from({ length: 21 }, (_, i) => i + 1)],
  ])("refuses %j", async (steps) => {
    const { admin } = await createGame({ teams: 2 });
    await expect(
      admin.gameAdmin.setScoreSteps({ steps }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
