/**
 * Every Ranked Answers method, through the real routers and phones, played
 * the way the Help article's "What each method does" table describes it:
 * who gets the turn, whether phones buzz, and what a right and a wrong
 * answer do. A new preset fails to compile until it has a scenario here.
 */
import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  PRESETS,
  presetRules,
  type PresetId,
} from "@/utils/rankedAnswers/content";
import { currentTurnTeam } from "@/utils/rankedAnswers/engine";
import { sampleContent } from "@/utils/rankedAnswers/sample";

import { createGame, currentScores, joinAsGuest } from "../support/integration";

// The sample "tree" board: Lights 35, Ornaments 27, Tinsel 14, Star 10.
const LIGHTS = 35;
const ORNAMENTS = 27;
const TINSEL = 14;

async function room(preset: PresetId) {
  const { admin, game, gameTeams } = await createGame({ teams: 3 });
  const [a, b, c] = gameTeams.map((t) => t.id) as [string, string, string];
  const join = async (team: string) => {
    const guest = await joinAsGuest(game.code);
    await guest.player.gameUser.changeTeams({ gameTeamId: team });
    return {
      id: guest.gameUser.id,
      buzz: () => guest.player.gameUser.buzzIn({ requestId: randomUUID() }),
    };
  };
  const phone: Record<string, Awaited<ReturnType<typeof join>>> = {};
  for (const team of [a, b, c]) phone[team] = await join(team);
  const ra = admin.rankedAnswers;
  const draft = sampleContent(3);
  draft.rules = presetRules(preset, 3);
  await ra.saveDraft({ draft, expectedRevision: 0 });
  await ra.start();
  const live = () => admin.gameGeneral.currentGameState();
  const act = async (action: Parameters<typeof ra.act>[0]["action"]) =>
    ra.act({
      action:
        action.type === "raceAnswer"
          ? { ...action, expectedWindow: (await live()).game.buzzerWindow }
          : action,
      expectedStep: (await ra.hostView()).step,
      requestId: randomUUID(),
    });
  await act({ type: "startBoard", boardId: "tree" });
  return {
    a,
    b,
    c,
    admin,
    phone,
    join,
    act,
    board: async () => (await ra.hostView()).state!.board!,
    listening: async () => (await live()).game.isBuzzerListening,
    openBuzzer: async () =>
      admin.gameAdmin.startBuzzer({
        expectedWindow: (await live()).game.buzzerWindow,
      }),
    buzz: (team: string) => phone[team]!.buzz(),
    refused: (team: string) =>
      expect(phone[team]!.buzz()).rejects.toMatchObject({ code: "CONFLICT" }),
    holder: async () => (await live()).buzzWinner?.gameTeamId,
    scores: async () => {
      const s = await currentScores(game.id);
      return [s[a], s[b], s[c]];
    },
    score: async (team: string | null) =>
      (await currentScores(game.id))[team ?? ""],
  };
}

type Room = Awaited<ReturnType<typeof room>>;

/** Fixed turns: phones stay closed and the desk says whose turn it is. */
async function turnTeam(r: Room) {
  expect(await r.listening()).toBe(false);
  return currentTurnTeam(await r.board());
}

const plays: Record<PresetId, (r: Room) => Promise<void>> = {
  open: async (r) => {
    expect(await r.listening()).toBe(false);
    await r.act({ type: "credit", answerId: "a2", teams: [r.a, r.c] });
    await r.act({ type: "miss", team: r.b });
    expect(await r.scores()).toEqual([ORNAMENTS, 0, ORNAMENTS]);
  },

  classic: async (r) => {
    expect((await r.board()).faceOffTeams).toEqual([r.a, r.b]);
    await r.openBuzzer();
    await r.buzz(r.b);
    expect(await r.holder()).toBe(r.b);
    await r.act({ type: "faceOff", answers: [{ team: r.b, answerId: "a1" }] });
    await r.act({ type: "playOrPass", play: true });
    await r.act({ type: "answer", answerId: "a2" });
    for (let i = 0; i < 3; i++) await r.act({ type: "answer", answerId: null });
    // Every other team steals; the best steal takes the bank and its row.
    await r.act({ type: "steal", answers: { [r.a]: null, [r.c]: "a3" } });
    expect(await r.scores()).toEqual([0, 0, LIGHTS + ORNAMENTS + TINSEL]);
  },

  headToHead: async (r) => {
    await r.openBuzzer();
    await r.buzz(r.b);
    await r.act({ type: "faceOff", answers: [{ team: r.b, answerId: "a1" }] });
    await r.act({ type: "playOrPass", play: true });
    await r.act({ type: "answer", answerId: "a2" });
    for (let i = 0; i < 3; i++) await r.act({ type: "answer", answerId: null });
    await expect(
      r.act({ type: "steal", answers: { [r.c]: "a3" } }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    // Only the face-off opponent steals; a miss leaves the bank with B.
    await r.act({ type: "steal", answers: { [r.a]: null } });
    expect(await r.scores()).toEqual([0, LIGHTS + ORNAMENTS, 0]);
  },

  noFaceOff: async (r) => {
    expect(await r.listening()).toBe(false);
    expect(await r.board()).toMatchObject({ phase: "control", control: r.a });
    await r.act({ type: "answer", answerId: "a2" });
    for (let i = 0; i < 3; i++) await r.act({ type: "answer", answerId: null });
    await r.act({ type: "steal", answers: { [r.b]: null, [r.c]: null } });
    expect(await r.scores()).toEqual([ORNAMENTS, 0, 0]);
  },

  roundRobin: async (r) => {
    const first = await turnTeam(r);
    await r.act({ type: "answer", answerId: "a2" });
    const second = await turnTeam(r);
    expect(second).not.toBe(first);
    await r.act({ type: "answer", answerId: null });
    const third = await turnTeam(r);
    expect([first, second]).not.toContain(third);
    expect(await r.score(first)).toBe(ORNAMENTS);
    expect(await r.score(second)).toBe(0);
  },

  passAlong: async (r) => {
    const first = await turnTeam(r);
    await r.act({ type: "answer", answerId: "a2" });
    expect(await turnTeam(r)).toBe(first);
    await r.act({ type: "answer", answerId: "a3" });
    await r.act({ type: "answer", answerId: null });
    expect(await turnTeam(r)).not.toBe(first);
    expect(await r.score(first)).toBe(ORNAMENTS + TINSEL);
  },

  buzzRace: async (r) => {
    expect(await r.listening()).toBe(false);
    await r.openBuzzer();
    await r.buzz(r.b);
    await r.act({ type: "raceAnswer", team: r.b, answerId: "a2" });
    // A find closes the race until the host opens it again.
    expect(await r.listening()).toBe(false);
    await r.openBuzzer();
    await r.buzz(r.a);
    await r.act({ type: "raceAnswer", team: r.a, answerId: null });
    // A miss reopens for the others; A sits out until the next find.
    expect(await r.listening()).toBe(true);
    await r.refused(r.a);
    await r.buzz(r.c);
    await r.act({ type: "raceAnswer", team: r.c, answerId: "a3" });
    await r.openBuzzer();
    await r.buzz(r.a);
    expect(await r.holder()).toBe(r.a);
    expect(await r.scores()).toEqual([0, ORNAMENTS, TINSEL]);
  },

  buzzRotation: async (r) => {
    // Opens as soon as the board is shown; one guess per turn.
    expect(await r.listening()).toBe(true);
    await r.buzz(r.b);
    await r.act({ type: "raceAnswer", team: r.b, answerId: "a2" });
    expect(await r.listening()).toBe(true);
    await r.refused(r.b);
    await r.buzz(r.a);
    await r.act({ type: "raceAnswer", team: r.a, answerId: null });
    await r.buzz(r.c);
    await r.act({ type: "raceAnswer", team: r.c, answerId: "a3" });
    // A new cycle: B may play again, A is out for the board.
    await r.refused(r.a);
    await r.buzz(r.b);
    expect(await r.holder()).toBe(r.b);
    expect(await r.scores()).toEqual([0, ORNAMENTS, TINSEL]);
  },

  buzzStreak: async (r) => {
    // Read the question first: the phones wait for the host.
    expect(await r.listening()).toBe(false);
    await r.openBuzzer();
    await r.buzz(r.b);
    await r.act({ type: "raceAnswer", team: r.b, answerId: "a2" });
    await r.act({ type: "raceAnswer", team: r.b, answerId: "a3" });
    await r.refused(r.a);
    await r.act({ type: "raceAnswer", team: r.b, answerId: null });
    // B keeps its points, is out for the board, and the others buzz.
    expect(await r.listening()).toBe(true);
    await r.refused(r.b);
    await r.buzz(r.c);
    expect(await r.holder()).toBe(r.c);
    expect(await r.scores()).toEqual([0, ORNAMENTS + TINSEL, 0]);
  },

  allPlay: async (r) => {
    expect(await r.listening()).toBe(false);
    await r.act({
      type: "allPlayRound",
      answers: { [r.a]: "a2", [r.b]: "a2", [r.c]: null },
    });
    expect(await r.scores()).toEqual([ORNAMENTS, ORNAMENTS, 0]);
  },

  uniqueAnswers: async (r) => {
    await r.act({
      type: "allPlayRound",
      answers: { [r.a]: "a2", [r.b]: "a2", [r.c]: "a3" },
    });
    expect(await r.scores()).toEqual([0, 0, TINSEL]);
  },
};

describe("every Ranked Answers method plays as the setup guide says", () => {
  it.each(PRESETS.map((p) => [p.label, p.id] as const))(
    "%s",
    async (_label, id) => {
      await plays[id](await room(id));
    },
  );
});

describe("captains-only in a buzzer method", () => {
  it("a teammate's tap neither claims the floor nor closes it; the captain's does", async () => {
    const r = await room("buzzStreak");
    const teammate = await r.join(r.b);
    await r.admin.gameAdmin.roster.setCaptain({ gameUserId: r.phone[r.b]!.id });
    await r.admin.gameAdmin.setCaptainsOnly({ captainsOnly: true });
    await r.openBuzzer();
    await expect(teammate.buzz()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await r.listening()).toBe(true);
    await r.buzz(r.b);
    expect(await r.holder()).toBe(r.b);
  });
});
