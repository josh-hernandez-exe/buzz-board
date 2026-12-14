import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { presetRules, type Rules } from "@/utils/rankedAnswers/content";
import { sampleContent } from "@/utils/rankedAnswers/sample";
import { createGame, db, joinAsGuest } from "../support/integration";

async function room(
  style: "buzzRace" | "buzzRotation" | "buzzStreak" | "roundRobin",
  mode: "first" | "queue",
  rules: Partial<Rules> = {},
  teams = 3,
) {
  const { admin, game, gameTeams } = await createGame({ teams });
  const players = [];
  for (const team of [...gameTeams, gameTeams[0]!]) {
    const guest = await joinAsGuest(game.code);
    await guest.player.gameUser.changeTeams({ gameTeamId: team.id });
    players.push({
      team: team.id,
      id: guest.gameUser.id,
      buzz: (requestId: string = randomUUID(), expectedWindow?: number) =>
        guest.player.gameUser.buzzIn({ requestId, expectedWindow }),
    });
  }
  const ra = admin.rankedAnswers;
  const buzzer = admin.gameAdmin;
  await buzzer.buzzer.setMode({ mode });
  const draft = sampleContent(teams);
  draft.rules = { ...presetRules(style, teams), ...rules };
  await ra.saveDraft({ draft, expectedRevision: 0 });
  await ra.start();
  const act = async (action: Parameters<typeof ra.act>[0]["action"]) =>
    ra.act({
      action:
        action.type === "raceAnswer" || action.type === "passTurn"
          ? {
              ...action,
              expectedWindow: (await admin.gameGeneral.currentGameState()).game
                .buzzerWindow,
            }
          : action,
      expectedStep: (await ra.hostView()).step,
      requestId: randomUUID(),
    });
  const undo = async () =>
    ra.undo({
      expectedStep: (await ra.hostView()).step,
      requestId: randomUUID(),
    });
  const live = () => admin.gameGeneral.currentGameState();
  await act({ type: "startBoard", boardId: "tree" });
  return { ra, buzzer, game, players, act, undo, live };
}

describe("Ranked Answers phone arbitration", () => {
  it.each(["first", "queue"] as const)(
    "%s: show a question in silence, open once, score a streak and hand off to every remaining team",
    async (mode) => {
      const { players, live, act, buzzer, ra } = await room(
        "buzzStreak",
        mode,
        {},
        4,
      );
      const [a, b, c, d] = players;
      const revealed = await live();
      expect((await ra.hostView()).view?.board?.prompt).toBe(
        "Things people hang on a holiday tree",
      );
      expect(revealed.game.isBuzzerListening).toBe(false);
      await expect(c!.buzz()).rejects.toMatchObject({ code: "CONFLICT" });
      await buzzer.startBuzzer({ expectedWindow: revealed.game.buzzerWindow });
      await c!.buzz();
      const firstWindow = (await live()).game.buzzerWindow;
      const assign = (
        team: string,
        expectedHolder: string | null,
        expectedWindow: number | undefined,
      ) => {
        if (expectedWindow === undefined)
          throw new Error("The ranked host did not receive a buzzer window.");
        return act({
          type: "assignFloor",
          team,
          expectedHolder,
          expectedWindow,
        });
      };
      // A host who saw an empty floor may not silently displace a new claim.
      await expect(assign(a!.team, null, firstWindow)).rejects.toMatchObject({
        code: "CONFLICT",
      });
      if (mode === "queue") await b!.buzz();
      for (const [answerId, score] of [
        ["a1", 35],
        ["a2", 62],
      ] as const) {
        await act({ type: "raceAnswer", team: c!.team, answerId });
        const held = await live();
        expect(held.gameTeams.find((t) => t.id === c!.team)?.score).toBe(score);
        expect(held.game.isBuzzerListening).toBe(false);
        expect((await ra.hostView()).state?.board).toMatchObject({
          control: c!.team,
          turn: 0,
        });
        await expect(a!.buzz()).rejects.toMatchObject({ code: "CONFLICT" });
      }
      const streakWindow = (await live()).game.buzzerWindow;
      await act({ type: "raceAnswer", team: c!.team, answerId: null });
      const race = await live();
      expect(race.game.isBuzzerListening).toBe(true);
      expect(race.buzzQueue).toEqual([]);
      expect(race.gameTeams.find((t) => t.id === c!.team)?.score).toBe(62);
      await expect(c!.buzz()).rejects.toMatchObject({ code: "CONFLICT" });
      await a!.buzz();
      const window = (await live()).game.buzzerWindow;
      await expect(
        assign(d!.team, a!.team, streakWindow),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(assign(c!.team, a!.team, window)).rejects.toMatchObject({
        code: "PRECONDITION_FAILED",
      });
      await assign(b!.team, a!.team, window);
      expect((await ra.hostView()).state?.board).toMatchObject({
        control: b!.team,
        turn: 1,
        cycleUsed: [c!.team],
        teamStrikes: { [c!.team]: 1 },
      });
      await expect(
        act({ type: "raceAnswer", team: a!.team, answerId: "a3" }),
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      // Correct an ongoing streak too, without moving its earned row.
      await act({ type: "raceAnswer", team: b!.team, answerId: "a3" });
      await assign(a!.team, b!.team, (await live()).game.buzzerWindow);
      await act({ type: "passTurn", team: a!.team });
      await expect(a!.buzz()).rejects.toMatchObject({ code: "CONFLICT" });
      await b!.buzz();
      await act({ type: "passTurn", team: b!.team });
      await d!.buzz();
      await act({ type: "passTurn", team: d!.team });
      const board = (await ra.hostView()).state?.board;
      expect(board).toMatchObject({
        cycle: 2,
        turn: 4,
        cycleUsed: [],
        lockedOut: [c!.team],
      });
      expect(board?.revealed.map((row) => row.teams)).toEqual([
        [c!.team],
        [c!.team],
        [b!.team],
      ]);
      await expect(c!.buzz()).rejects.toMatchObject({ code: "CONFLICT" });
      await a!.buzz();
      await act({ type: "closeBoard" });
      await act({ type: "startBoard", boardId: "dinner" });
      expect((await live()).game.isBuzzerListening).toBe(false);
      await buzzer.startBuzzer();
      await c!.buzz();
    },
  );
  it.each(["first", "queue"] as const)(
    "%s: delayed open, close and reset controls cannot affect a newer claim",
    async (mode) => {
      const { players, act, ra, buzzer, live } = await room(
        "buzzRotation",
        mode,
      );
      const a = players[0]!,
        b = players[1]!;
      await a.buzz();
      const oldWindow = (await live()).game.buzzerWindow;
      await act({ type: "raceAnswer", team: a.team, answerId: "a1" });
      await b.buzz();
      const current = await live();
      const before = await ra.hostView();
      await expect(
        buzzer.startBuzzer({ expectedWindow: oldWindow }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(
        buzzer.pauseBuzzer({ expectedWindow: oldWindow }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(
        buzzer.resetBuzzer({ expectedWindow: oldWindow }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(buzzer.resetBuzzer()).rejects.toMatchObject({
        code: "CONFLICT",
      });
      expect(await live()).toEqual(current);
      expect((await ra.hostView()).state).toEqual(before.state);
    },
  );

  it.each(["first", "queue"] as const)(
    "%s: reset invalidates judgments and passes even when the same team buzzes again",
    async (mode) => {
      const { players, act, ra, buzzer, live } = await room(
        "buzzRotation",
        mode,
      );
      const a = players[0]!;
      await a.buzz();
      const expectedWindow = (await live()).game.buzzerWindow;
      const before = await ra.hostView();
      const actions = [
        {
          type: "raceAnswer" as const,
          team: a.team,
          answerId: "a1",
          expectedWindow,
        },
        {
          type: "raceAnswer" as const,
          team: a.team,
          answerId: null,
          expectedWindow,
        },
        { type: "passTurn" as const, team: a.team, expectedWindow },
      ];
      await buzzer.resetBuzzer({ expectedWindow });
      for (const claimedAgain of [false, true]) {
        if (claimedAgain) {
          await buzzer.startBuzzer();
          await a.buzz();
        }
        const current = await live();
        for (const action of actions) {
          await expect(
            ra.act({
              action,
              expectedStep: before.step,
              requestId: randomUUID(),
            }),
          ).rejects.toMatchObject({ code: "CONFLICT" });
        }
        expect(await live()).toEqual(current);
        expect((await ra.hostView()).state).toEqual(before.state);
      }
      await buzzer.resetBuzzer({
        expectedWindow: (await live()).game.buzzerWindow,
      });
      // A deliberate host call still works, without a physical claim.
      await act({ type: "raceAnswer", team: a.team, answerId: "a1" });
      expect((await live()).gameTeams.find((t) => t.id === a.team)?.score).toBe(
        35,
      );
    },
  );

  it.each(["first", "queue"] as const)(
    "%s: one floor and one claim per team under concurrent taps; one judgment per step",
    async (mode) => {
      const { players, act, ra, live, game, buzzer } = await room(
        "buzzRotation",
        mode,
      );
      const outcomes = await Promise.allSettled(players.map((p) => p.buzz()));
      const held = await live();
      const team = held.buzzWinner!.gameTeamId;
      const other = players.find((p) => p.team !== team)!;
      expect(
        held.gameTeams.filter((t) => t.buzzerState === "selected"),
      ).toHaveLength(1);
      const fresh = outcomes.filter(
        (r) => r.status === "fulfilled" && !r.value.replayed,
      );
      expect(fresh).toHaveLength(mode === "first" ? 1 : 3);
      if (mode === "queue") {
        expect(
          held.buzzQueue.filter((q) => q.status === "answering"),
        ).toHaveLength(1);
        expect(new Set(held.buzzQueue.map((q) => q.gameTeamId)).size).toBe(3);
      } else {
        expect(await db.buzzClaim.count({ where: { gameId: game.id } })).toBe(
          1,
        );
      }

      await expect(
        act({ type: "raceAnswer", team: other.team, answerId: "a1" }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(
        act({ type: "passTurn", team: other.team }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      const verdict = {
        action: {
          type: "raceAnswer" as const,
          team,
          answerId: "a1",
          expectedWindow: held.game.buzzerWindow,
        },
        requestId: randomUUID(),
        expectedStep: (await ra.hostView()).step,
      };
      await ra.act(verdict);
      const next = await live();
      expect(next.buzzWinner).toBeNull();
      expect(next.buzzQueue).toEqual([]);
      expect(next.game.isBuzzerListening).toBe(true);
      expect(next.gameTeams.find((t) => t.id === team)?.score).toBe(35);
      if (mode === "queue") {
        const entries = await db.buzzQueueEntry.findMany({
          where: { gameId: game.id },
        });
        expect(entries.find((e) => e.gameTeamId === team)?.status).toBe(
          "correct",
        );
        expect(entries.filter((e) => e.status === "skipped")).toHaveLength(2);
      }
      await expect(
        players.find((p) => p.team === team)!.buzz(),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(
        other.buzz(randomUUID(), held.game.buzzerWindow),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect((await live()).game.isBuzzerListening).toBe(true);
      await other.buzz();
      await expect(ra.act(verdict)).resolves.toMatchObject({ replayed: true });
      await expect(
        ra.act({ ...verdict, requestId: randomUUID() }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect((await live()).buzzWinner?.gameTeamId).toBe(other.team);
      const beforeReset = await ra.hostView();
      await buzzer.resetBuzzer({
        expectedWindow: (await live()).game.buzzerWindow,
      });
      expect((await live()).buzzWinner).toBeNull();
      expect((await ra.hostView()).state).toEqual(beforeReset.state);
    },
  );

  it("plain queue: a hit closes for host reopen, a replay cannot revive a stale place, board lockout survives reset", async () => {
    const { players, live, act, buzzer, undo } = await room(
      "buzzRace",
      "queue",
      { raceLockout: "afterStrikes", strikes: 1 },
    );
    const a = players[0]!,
      b = players[1]!,
      c = players[2]!;
    expect((await live()).game.isBuzzerListening).toBe(false);
    await buzzer.startBuzzer();
    await a.buzz();
    const queued = randomUUID();
    await b.buzz(queued);
    await act({ type: "raceAnswer", team: a.team, answerId: "a1" });
    expect((await live()).game.isBuzzerListening).toBe(false);
    await expect(b.buzz(queued)).resolves.toMatchObject({ replayed: true });
    expect((await live()).buzzQueue).toEqual([]);
    await expect(b.buzz()).rejects.toMatchObject({ code: "CONFLICT" });
    await buzzer.startBuzzer();
    await b.buzz();
    // A repeat is a miss despite being a non-null answer.
    await act({ type: "raceAnswer", team: b.team, answerId: "a1" });
    await buzzer.resetBuzzer({
      expectedWindow: (await live()).game.buzzerWindow,
    });
    await buzzer.startBuzzer();
    await expect(b.buzz()).rejects.toMatchObject({ code: "CONFLICT" });
    await c.buzz();
    await undo();
    expect((await live()).buzzWinner).toBeNull();
    await expect(b.buzz()).resolves.toMatchObject({ replayed: false });
    await act({ type: "raceAnswer", team: b.team, answerId: null });
    await c.buzz();
    await act({ type: "raceAnswer", team: c.team, answerId: null });
    await a.buzz();
    await act({ type: "raceAnswer", team: a.team, answerId: null });
    expect((await live()).game.isBuzzerListening).toBe(false);
    await expect(buzzer.startBuzzer()).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    await act({ type: "startBoard", boardId: "dinner" });
    await buzzer.startBuzzer();
    await expect(b.buzz()).resolves.toMatchObject({ replayed: false });
  });

  it("a streak closes the phone floor; pass and undo restore the right possession without restoring queued taps", async () => {
    const { players, live, act, undo, buzzer, ra } = await room(
      "buzzRotation",
      "first",
      { possession: "streak" },
    );
    const a = players[0]!,
      b = players[1]!,
      mate = players[3]!;
    await buzzer.startBuzzer();
    await a.buzz();
    await expect(
      act({
        type: "raceAnswer",
        team: a.team,
        answerId: "a1",
        speakerId: b.id,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await act({
      type: "raceAnswer",
      team: a.team,
      answerId: "a1",
      speakerId: mate.id,
    });
    expect((await ra.hostView()).state?.board).toMatchObject({
      streakBuzzedBy: a.id,
      speakerHistory: [{ team: a.team, speakerId: mate.id }],
    });
    const projected = JSON.stringify((await live()).mode);
    expect(projected).not.toContain(a.id);
    expect(projected).not.toContain(mate.id);
    expect((await live()).game.isBuzzerListening).toBe(false);
    await expect(buzzer.startBuzzer()).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    await expect(b.buzz()).rejects.toMatchObject({ code: "CONFLICT" });
    await act({ type: "passTurn", team: a.team });
    await expect(a.buzz()).rejects.toMatchObject({ code: "CONFLICT" });
    await b.buzz();
    await undo();
    expect((await ra.hostView()).state?.board?.streakBuzzedBy).toBe(a.id);
    expect((await live()).buzzWinner).toBeNull();
    expect((await live()).game.isBuzzerListening).toBe(false);
    await act({
      type: "raceAnswer",
      team: a.team,
      answerId: "a2",
      speakerId: a.id,
    });
    await act({ type: "raceAnswer", team: a.team, answerId: null });
    await expect(b.buzz()).resolves.toMatchObject({ replayed: false });
  });

  it("requires a real eligible participant to open, even when board teams remain", async () => {
    const { players, live, act, buzzer } = await room("buzzRotation", "first");
    const a = players[0]!,
      b = players[1]!,
      c = players[2]!;
    await buzzer.roster.removePlayer({ gameUserId: c.id });
    await a.buzz();
    await act({ type: "raceAnswer", team: a.team, answerId: null });
    await b.buzz();
    await act({ type: "raceAnswer", team: b.team, answerId: null });
    expect((await live()).game.isBuzzerListening).toBe(false);
    await expect(buzzer.startBuzzer()).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    await expect(a.buzz()).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("with two teams, three strikes apply to the whole team; a sole survivor continues until the board closes", async () => {
    const { players, act, live, ra } = await room(
      "buzzRotation",
      "queue",
      {
        teamStrikeLimit: 3,
        endOnEmptyCycle: false,
      },
      2,
    );
    const a = players[0]!,
      b = players[1]!,
      mate = players[2]!;
    for (let cycle = 0; cycle < 3; cycle++) {
      await a.buzz();
      await act({ type: "raceAnswer", team: a.team, answerId: null });
      await expect(mate.buzz()).rejects.toMatchObject({ code: "CONFLICT" });
      await b.buzz();
      await act({ type: "passTurn", team: b.team });
    }
    await expect(mate.buzz()).rejects.toMatchObject({ code: "CONFLICT" });
    for (let n = 0; n < 3; n++) {
      await b.buzz();
      await act({ type: "raceAnswer", team: b.team, answerId: null });
    }
    expect((await ra.hostView()).state?.board?.endedBy).toBe("allOut");
    expect((await live()).game.isBuzzerListening).toBe(false);
    await act({ type: "startBoard", boardId: "dinner" });
    await expect(mate.buzz()).resolves.toMatchObject({ replayed: false });
  });

  it.each(["first", "queue"] as const)(
    "%s: four-team board strike survives another team's find and a fresh race",
    async (mode) => {
      const { players, act, buzzer, live } = await room(
        "buzzRace",
        mode,
        { raceLockout: "afterStrikes", strikes: 1 },
        4,
      );
      const [a, b, c, , mate] = players;
      await buzzer.startBuzzer();
      await a!.buzz();
      await act({ type: "raceAnswer", team: a!.team, answerId: null });
      await b!.buzz();
      await act({ type: "raceAnswer", team: b!.team, answerId: "a1" });
      await buzzer.startBuzzer();
      await expect(mate!.buzz()).rejects.toMatchObject({ code: "CONFLICT" });
      expect((await live()).game.isBuzzerListening).toBe(true);
      await c!.buzz();
      expect((await live()).buzzWinner?.gameTeamId).toBe(c!.team);
    },
  );

  it("checks a fixed-turn speaker in the room transaction, including membership moves and removal", async () => {
    const { players, act, buzzer, ra } = await room("roundRobin", "first");
    const a = players[0]!,
      b = players[1]!,
      mate = players[3]!;
    const other = await createGame();
    const stranger = await joinAsGuest(other.game.code);
    const speak = (speakerId: string) =>
      act({ type: "answer", answerId: "a1", speakerId });
    await buzzer.movePlayerToTeam({
      gameUserId: a.id,
      targetGameTeamId: b.team,
    });
    await buzzer.roster.removePlayer({ gameUserId: mate.id });
    for (const invalid of [a.id, mate.id, stranger.gameUser.id]) {
      await expect(speak(invalid)).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
    }
    expect((await ra.hostView()).state!.board!.revealed).toEqual([]);
    await act({ type: "answer", answerId: "a1" });
  });
});
