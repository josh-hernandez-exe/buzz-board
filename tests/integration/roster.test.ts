/**
 * T03/T06/T01 characterization (PR01): guest join, resume, rosters and game
 * scoping as they behave today. See scoreboard.test.ts for the `it.fails`
 * convention; "CURRENT BEHAVIOR" tests pin behavior a later PR may change on
 * purpose.
 */
import { describe, expect, it } from "vitest";

import { withGameLock } from "@/server/db/gameTransaction";
import { hashToken } from "@/server/utils/tokenHash";
import { GAME_LIMITS } from "@/utils/gameRules";

import {
  createGame,
  createUser,
  db,
  joinAsGuest,
  requestCaller,
} from "../support/integration";

describe("guest join and resume", () => {
  it("joins with a case-insensitive code and no account", async () => {
    const { game } = await createGame();

    const joined = await joinAsGuest(game.code.toLowerCase());

    expect(joined.gameId).toBe(game.id);
    expect(joined.token).toEqual(expect.any(String));
    expect(joined.gameUser).toMatchObject({
      name: "Player 1",
      gameTeamId: null,
      userId: null,
    });
    expect(await joined.player.gameUser.ping()).toBe("pong");
  });

  it("numbers guests in join order", async () => {
    const { game } = await createGame();

    const first = await joinAsGuest(game.code);
    const second = await joinAsGuest(game.code);

    expect([first.gameUser.name, second.gameUser.name]).toEqual([
      "Player 1",
      "Player 2",
    ]);
  });

  it("resumes the same participant when the token is presented", async () => {
    const { game } = await createGame();
    const joined = await joinAsGuest(game.code);

    const resumed = await requestCaller({
      gameId: game.id,
      gameUserToken: joined.token,
    }).public.joinGame({ gameCode: game.code, token: joined.token });

    expect(resumed.gameUser.id).toBe(joined.gameUser.id);
    expect(await db.gameUser.count({ where: { gameId: game.id } })).toBe(1);
  });

  it("stores only a hash of the credential and never sends it back", async () => {
    const { game } = await createGame();
    const joined = await joinAsGuest(game.code);

    const stored = await db.gameUser.findUniqueOrThrow({
      where: { id: joined.gameUser.id },
    });
    expect(stored.tokenHash).toBe(hashToken(joined.token));
    expect(stored.tokenHash).not.toBe(joined.token);
    expect(joined.gameUser).not.toHaveProperty("tokenHash");
    // Presenting the stored hash is not a way in.
    await expect(
      requestCaller({
        gameId: game.id,
        gameUserToken: stored.tokenHash,
      }).gameUser.ping(),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("stops honoring a credential once the game has been finished past the reopen window", async () => {
    const { game, admin } = await createGame();
    const joined = await joinAsGuest(game.code);
    await admin.gameAdmin.finishGame();
    const finishedAgo = (ms: number) =>
      db.game.update({
        where: { id: game.id },
        data: { finishedAt: new Date(Date.now() - ms) },
      });
    const asPlayer = () =>
      requestCaller({ gameId: game.id, gameUserToken: joined.token });
    const preview = () =>
      requestCaller({}).public.resumePreview({
        gameCode: game.code,
        token: joined.token,
      });

    // Inside the window a finished game stays readable by its players.
    await finishedAgo(GAME_LIMITS.reopenWindowMs - 60_000);
    expect(await asPlayer().gameUser.ping()).toBe("pong");
    expect(await preview()).not.toBeNull();

    await finishedAgo(GAME_LIMITS.reopenWindowMs + 1000);
    await expect(asPlayer().gameUser.ping()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(await preview()).toBeNull();
    await expect(
      requestCaller({}).public.joinGame({
        gameCode: game.code,
        token: joined.token,
      }),
    ).rejects.toMatchObject({ message: "This game has finished." });
  });

  it("returns NOT_FOUND for an unknown code", async () => {
    await expect(
      requestCaller({}).public.joinGame({ gameCode: "ZZZZZ9" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("creates a backing team per player in individual games", async () => {
    const { game } = await createGame({ playerGrouping: "individual" });

    const joined = await joinAsGuest(game.code);

    const team = await db.gameTeam.findFirstOrThrow({
      where: { gameId: game.id },
      include: { gameUsers: true },
    });
    expect(team.name).toBe(joined.gameUser.name);
    expect(team.gameUsers.map((u) => u.id)).toEqual([joined.gameUser.id]);
  });

  it("keeps an individual player's backing team name in sync on rename", async () => {
    const { game } = await createGame({ playerGrouping: "individual" });
    const joined = await joinAsGuest(game.code);

    await joined.player.gameUser.changeName({ name: "Alex" });

    const user = await db.gameUser.findUniqueOrThrow({
      where: { id: joined.gameUser.id },
      include: { gameTeam: true },
    });
    expect([user.name, user.gameTeam?.name]).toEqual(["Alex", "Alex"]);
  });

  it("does not link a guest to an account just because the browser is signed in", async () => {
    const { game } = await createGame();
    const joined = await joinAsGuest(game.code);
    const account = await createUser("Signed In Player");

    await requestCaller({
      gameId: game.id,
      gameUserToken: joined.token,
      user: account,
    }).gameUser.ping();

    // PR01 pinned silent linking here; PR08 requires an explicit choice.
    const gameUser = await db.gameUser.findUniqueOrThrow({
      where: { id: joined.gameUser.id },
    });
    expect(gameUser.userId).toBeNull();
  });
});

describe("teams", () => {
  it("lets a player switch teams until the host freezes them", async () => {
    const { admin, game, gameTeams } = await createGame();
    const [a, b] = gameTeams.map((t) => t.id) as [string, string];
    const { player, gameUser } = await joinAsGuest(game.code);

    await player.gameUser.changeTeams({ gameTeamId: a });
    await admin.gameAdmin.toggleFreezeTeams({ freeze: true });

    await expect(
      player.gameUser.changeTeams({ gameTeamId: b }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // The host can still move players while teams are frozen.
    await admin.gameAdmin.movePlayerToTeam({
      gameUserId: gameUser.id,
      targetGameTeamId: b,
    });
    expect(
      (await db.gameUser.findUniqueOrThrow({ where: { id: gameUser.id } }))
        .gameTeamId,
    ).toBe(b);
  });

  it("does not let a player join a team from another game", async () => {
    const { game } = await createGame();
    const other = await createGame();
    const { player } = await joinAsGuest(game.code);

    await expect(
      player.gameUser.changeTeams({ gameTeamId: other.gameTeams[0]!.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("renames a team for everyone on it", async () => {
    const { game, gameTeams } = await createGame();
    const { player } = await joinAsGuest(game.code);
    await player.gameUser.changeTeams({ gameTeamId: gameTeams[0]!.id });

    await player.gameUser.changeTeamName({ name: "Quizzards" });

    const state = await requestCaller({}).public.currentGameState({
      gameId: game.id,
    });
    expect(state.gameTeams.map((t) => [t.name, t.numPlayers])).toEqual([
      ["Quizzards", 1],
      ["Team 2", 0],
    ]);
  });

  it.each(["choose", "auto"] as const)(
    "lets guest and account players pick another team after deletion under %s assignment",
    async (teamAssignment) => {
      const { admin, game, gameTeams } = await createGame({
        teams: 3,
        teamAssignment,
      });
      const players = [];
      for (const signedIn of [false, true]) {
        const joined = await joinAsGuest(game.code);
        const player = requestCaller({
          gameId: game.id,
          gameUserToken: joined.token,
          user: signedIn ? await createUser() : undefined,
        });
        await player.gameUser.changeTeams({ gameTeamId: gameTeams[0]!.id });
        players.push({ ...joined, player });
      }
      await admin.gameAdmin.setJoiningOpen({ open: false });
      await admin.gameAdmin.removeTeam({ gameTeamId: gameTeams[0]!.id });

      const remaining = await db.gameTeam.findMany({
        where: { gameId: game.id },
        orderBy: { index: "asc" },
      });
      expect(remaining.map((t) => [t.id, t.index])).toEqual([
        [gameTeams[1]!.id, 1],
        [gameTeams[2]!.id, 2],
      ]);
      for (const [index, { player, gameUser, token }] of players.entries()) {
        expect(
          await db.gameUser.findUniqueOrThrow({ where: { id: gameUser.id } }),
        ).toMatchObject({
          gameTeamId: null,
          tokenHash: hashToken(token),
          removedAt: null,
        });
        await player.gameUser.changeTeams({
          gameTeamId: remaining[index]!.id,
        });
        await admin.gameAdmin.startBuzzer();
        await player.gameUser.buzzIn();
        expect(
          (await player.gameGeneral.currentGameState()).buzzWinner,
        ).toMatchObject({
          gameUserId: gameUser.id,
          gameTeamId: remaining[index]!.id,
        });
        await admin.gameAdmin.resetBuzzer();
      }
      expect(await db.gameUser.count({ where: { gameId: game.id } })).toBe(2);
    },
  );
});

describe("adding teams and team switching", () => {
  it("numbers concurrent additions apart and stops at the team limit", async () => {
    const { admin, game } = await createGame({ teams: 6 });

    const added = await Promise.all([
      admin.gameAdmin.addTeam(),
      admin.gameAdmin.addTeam(),
    ]);
    expect(added.map((t) => t.index).sort()).toEqual([7, 8]);

    await expect(admin.gameAdmin.addTeam()).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: "A game can have at most 8 teams.",
    });
    expect(await db.gameTeam.count({ where: { gameId: game.id } })).toBe(8);
  });

  it("refuses to add a team to a finished game or an individual game", async () => {
    const finished = await createGame({ teams: 2 });
    await finished.admin.gameAdmin.finishGame();
    await expect(finished.admin.gameAdmin.addTeam()).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(
      await db.gameTeam.count({ where: { gameId: finished.game.id } }),
    ).toBe(2);

    const solo = await createGame({ playerGrouping: "individual" });
    await expect(solo.admin.gameAdmin.addTeam()).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  it("waits for the game lock and toggles from the settings it finds there", async () => {
    const { admin, game } = await createGame({ teams: 2 });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let started!: () => void;
    const holding = new Promise<void>((resolve) => (started = resolve));

    // Another writer holds the lock and locks the teams while the host's
    // toggle is in flight: the toggle must not decide from older settings.
    const writer = withGameLock(game.id, async (tx) => {
      started();
      await held;
      await tx.game.update({
        where: { id: game.id },
        data: { settings: { freezeTeams: true, other: "kept" } },
      });
    });
    await holding;
    const toggle = admin.gameAdmin.toggleFreezeTeams({ freeze: false });
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    await writer;
    await toggle;

    const stored = await db.game.findUniqueOrThrow({ where: { id: game.id } });
    expect(stored.settings).toEqual({ freezeTeams: false, other: "kept" });
  });
});

describe("removing teams", () => {
  it.each(["frozen", "staff", "buzzer-open"] as const)(
    "allows recovery after deletion with the %s restriction still enforced",
    async (restriction) => {
      const { admin, game, gameTeams } = await createGame();
      const { player, gameUser } = await joinAsGuest(game.code);
      await player.gameUser.changeTeams({ gameTeamId: gameTeams[0]!.id });
      if (restriction === "frozen") {
        await admin.gameAdmin.toggleFreezeTeams({ freeze: true });
      } else if (restriction === "staff") {
        await admin.gameAdmin.setTeamAssignment({ teamAssignment: "staff" });
      } else {
        await admin.gameAdmin.startBuzzer();
      }
      await admin.gameAdmin.removeTeam({ gameTeamId: gameTeams[0]!.id });

      await expect(
        player.gameUser.changeTeams({ gameTeamId: gameTeams[1]!.id }),
      ).rejects.toMatchObject({
        code: restriction === "buzzer-open" ? "CONFLICT" : "FORBIDDEN",
      });
      if (restriction === "buzzer-open") {
        await admin.gameAdmin.pauseBuzzer();
        await player.gameUser.changeTeams({ gameTeamId: gameTeams[1]!.id });
      } else {
        await admin.gameAdmin.movePlayerToTeam({
          gameUserId: gameUser.id,
          targetGameTeamId: gameTeams[1]!.id,
        });
      }
      expect(await player.gameUser.getSelfInfo()).toMatchObject({
        id: gameUser.id,
        gameTeamId: gameTeams[1]!.id,
      });
      await admin.gameAdmin.startBuzzer();
      await player.gameUser.buzzIn();
      expect(
        (await player.gameGeneral.currentGameState()).buzzWinner?.gameUserId,
      ).toBe(gameUser.id);
    },
  );

  it("lets an existing player join a newly added team after the last team is deleted", async () => {
    const { admin, game, gameTeams } = await createGame({ teams: 1 });
    const { player, gameUser } = await joinAsGuest(game.code);
    await player.gameUser.changeTeams({ gameTeamId: gameTeams[0]!.id });
    await admin.gameAdmin.removeTeam({ gameTeamId: gameTeams[0]!.id });

    expect((await player.gameGeneral.currentGameState()).gameTeams).toEqual([]);
    const replacement = await admin.gameAdmin.addTeam();
    await player.gameUser.changeTeams({ gameTeamId: replacement.id });
    await admin.gameAdmin.startBuzzer();
    await player.gameUser.buzzIn();
    expect(
      (await player.gameGeneral.currentGameState()).buzzWinner,
    ).toMatchObject({
      gameUserId: gameUser.id,
      gameTeamId: replacement.id,
    });
  });

  it("re-indexes whatever order the rows are stored in", async () => {
    const { admin, game, gameTeams } = await createGame({ teams: 6 });
    // An update moves a row to the end of the table: store the teams in
    // descending index order, the order that collided on (gameId, index).
    for (const team of [...gameTeams].reverse()) {
      await db.gameTeam.update({
        where: { id: team.id },
        data: { name: `${team.name} ` },
      });
    }
    await admin.gameAdmin.removeTeam({ gameTeamId: gameTeams[0]!.id });
    await admin.gameAdmin.removeTeam({ gameTeamId: gameTeams[3]!.id });

    const remaining = await db.gameTeam.findMany({
      where: { gameId: game.id },
      orderBy: { index: "asc" },
    });
    expect(remaining.map((t) => [t.id, t.index])).toEqual([
      [gameTeams[1]!.id, 1],
      [gameTeams[2]!.id, 2],
      [gameTeams[4]!.id, 3],
      [gameTeams[5]!.id, 4],
    ]);
  });
});

describe("game scoping", () => {
  it("does not give players admin procedures", async () => {
    const { game } = await createGame();
    const { player } = await joinAsGuest(game.code);

    await expect(player.gameAdmin.startBuzzer()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("does not let a host administer another host's game", async () => {
    const mine = await createGame();
    const theirs = await createGame();

    const crossGame = requestCaller({
      gameId: theirs.game.id,
      user: mine.host,
    });

    await expect(crossGame.gameAdmin.startBuzzer()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("does not accept a participant token for a different game", async () => {
    const first = await createGame();
    const second = await createGame();
    const joined = await joinAsGuest(first.game.code);

    const wrongGame = requestCaller({
      gameId: second.game.id,
      gameUserToken: joined.token,
    });

    await expect(wrongGame.gameUser.ping()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("requires a signed-in account to create a game", async () => {
    await expect(
      requestCaller({}).user.game.create({ name: "x", playerGrouping: "team" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("uses the tab's game, not the shared cookie from a more recent tab", async () => {
    const first = await createGame();
    const second = await createGame({ teams: 3 });

    // Host opened `second` in another tab, so the shared cookie points there.
    const firstTab = requestCaller({
      gameId: first.game.id,
      user: first.host,
      cookies: { "buzz-board-game-id": second.game.id },
    });

    const state = await firstTab.gameGeneral.currentGameState();
    expect(state.game.id).toBe(first.game.id);
    await firstTab.gameAdmin.addTeam();
    expect(await db.gameTeam.count({ where: { gameId: first.game.id } })).toBe(
      3,
    );
    expect(await db.gameTeam.count({ where: { gameId: second.game.id } })).toBe(
      3,
    );
  });

  it("does not use another game's player cookie in a tab scoped to this game", async () => {
    const mine = await createGame();
    const other = await createGame();
    const otherGuest = await joinAsGuest(other.game.code);

    const tab = requestCaller({
      gameId: mine.game.id,
      cookies: { "buzz-board-game-user-token": otherGuest.token },
    });

    await expect(tab.gameUser.ping()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("falls back to cookies for server-rendered requests without headers", async () => {
    const { game } = await createGame();
    const guest = await joinAsGuest(game.code);

    const serverRender = requestCaller({
      cookies: {
        "buzz-board-game-id": game.id,
        "buzz-board-game-user-token": guest.token,
      },
    });

    expect(await serverRender.gameUser.ping()).toBe("pong");
  });

  it("finds this game's player from its own cookie after the browser joined another game", async () => {
    const first = await createGame();
    const second = await createGame();
    const inFirst = await joinAsGuest(first.game.code);
    const inSecond = await joinAsGuest(second.game.code);

    // Server render of game 1's page: shared cookies now belong to game 2.
    const serverRender = requestCaller({
      gameId: first.game.id,
      cookies: {
        "buzz-board-game-id": second.game.id,
        "buzz-board-game-user-token": inSecond.token,
        [`buzz-board-game-user-token.${first.game.id}`]: inFirst.token,
      },
    });

    const self = await serverRender.gameUser.getSelfInfo();
    expect(self.id).toBe(inFirst.gameUser.id);
  });

  it("returns no game session for an unknown game id", async () => {
    const { host } = await createGame();

    await expect(
      requestCaller({
        gameId: "missing-game",
        user: host,
      }).gameGeneral.currentGameState(),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
