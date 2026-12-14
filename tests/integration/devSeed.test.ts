/**
 * The development seed (scripts/dev): every dev sign-in account, and a sample
 * game of every format for the two dev hosts. Idempotent, `--fresh` replaces
 * only sample games, and the command refuses a production environment before
 * it touches the database.
 */
import { spawnSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import { DEV_ACCOUNTS, DEV_EMAIL_DOMAIN } from "@/server/auth/devLogin";
import { createGame } from "@/server/games/gameService";
import { MODE_KINDS } from "@/utils/modes";
import { PRESETS, presetRules } from "@/utils/rankedAnswers/content";

import { seedDevDatabase } from "../../scripts/dev/devSeed";
import {
  SAMPLE_GAMES,
  SAMPLE_REQUEST_PREFIX,
  sampleRequestId,
} from "../../scripts/dev/sampleGames";
import { db } from "../support/integration";
import { testServiceEnv } from "../support/testEnv";

const userOf = (account: string) =>
  db.user.findUniqueOrThrow({
    where: { email: `${account}@${DEV_EMAIL_DOMAIN}` },
  });

const samplesOf = (userId: string) =>
  db.game.findMany({
    where: {
      createdById: userId,
      creationRequestId: { startsWith: SAMPLE_REQUEST_PREFIX },
    },
    include: { gameMode: true, _count: { select: { gameTeams: true } } },
  });

const ids = (games: { id: string }[]) => games.map((g) => g.id).sort();

describe("dev seed", () => {
  it("makes every dev account, and one sample game of every format for each host", async () => {
    const report = (await seedDevDatabase())._unsafeUnwrap();
    expect(report.map((row) => row.account)).toEqual(
      DEV_ACCOUNTS.map((a) => a.name),
    );

    const host = await userOf("host");
    const games = await samplesOf(host.id);
    const byKey = new Map(games.map((g) => [g.creationRequestId, g]));
    expect([...byKey.keys()].sort()).toEqual(
      SAMPLE_GAMES.map((s) => sampleRequestId(s.key)).sort(),
    );
    expect(games).toHaveLength(SAMPLE_GAMES.length);
    expect(games.every((g) => g.status === "lobby")).toBe(true);

    // Every game mode, the plain buzzer, and both player groupings.
    const kinds = new Set(games.map((g) => g.gameMode?.kind ?? "buzzer"));
    expect([...kinds].sort()).toEqual([...MODE_KINDS, "buzzer"].sort());
    for (const kind of MODE_KINDS) {
      expect(
        new Set(
          games
            .filter((g) => g.gameMode?.kind === kind)
            .map((g) => g.playerGrouping),
        ).size,
        kind,
      ).toBe(kind === "rankedAnswers" ? 1 : 2);
    }
    const buzzer = games.filter((g) => !g.gameMode);
    expect(buzzer.some((g) => g.buzzerMode === "queue")).toBe(true);
    expect(buzzer.some((g) => g.captainsOnly)).toBe(true);
    expect(buzzer.some((g) => g.playerGrouping === "individual")).toBe(true);

    // Every Ranked Answers preset, with its rules and the sample boards.
    for (const preset of PRESETS) {
      const game = byKey.get(sampleRequestId(`ranked-${preset.id}`));
      expect(game?.gameMode?.kind, preset.id).toBe("rankedAnswers");
      expect(game?._count.gameTeams).toBe(4);
      const draft = game?.gameMode?.draft as {
        rules: unknown;
        boards: unknown[];
      };
      expect(draft.rules, preset.id).toEqual(presetRules(preset.id, 4));
      expect(draft.boards.length, preset.id).toBeGreaterThan(0);
    }

    const host2 = await userOf("host2");
    expect(await samplesOf(host2.id)).toHaveLength(SAMPLE_GAMES.length);
    // Co-host and moderator accounts help run other hosts' games.
    for (const key of ["cohost", "moderator"]) {
      const user = await userOf(key);
      expect(await db.game.count({ where: { createdById: user.id } })).toBe(0);
    }

    // Seeding again adds nothing and keeps the same games.
    const again = (await seedDevDatabase())._unsafeUnwrap();
    expect(again.every((row) => row.created === 0)).toBe(true);
    expect(ids(await samplesOf(host.id))).toEqual(ids(games));
  });

  it("replaces only sample games when asked for fresh copies", async () => {
    await seedDevDatabase();
    const host = await userOf("host");
    const host2 = await userOf("host2");
    const real = (
      await createGame({
        ownerId: host.id,
        name: "Holiday quiz",
        playerGrouping: "team",
      })
    )._unsafeUnwrap().game;
    const before = [
      ...(await samplesOf(host.id)),
      ...(await samplesOf(host2.id)),
    ];
    // One has been played: fresh copies replace it too.
    await db.game.update({
      where: { id: before[0]!.id },
      data: { status: "running" },
    });

    const report = (await seedDevDatabase({ fresh: true }))._unsafeUnwrap();
    expect(
      report.filter((row) => row.sampleGames > 0).map((row) => row.replaced),
    ).toEqual([SAMPLE_GAMES.length, SAMPLE_GAMES.length]);

    for (const user of [host, host2]) {
      const after = await samplesOf(user.id);
      expect(after).toHaveLength(SAMPLE_GAMES.length);
      expect(after.every((g) => g.status === "lobby")).toBe(true);
    }
    expect(await db.game.count({ where: { id: { in: ids(before) } } })).toBe(0);
    expect(await db.game.findUnique({ where: { id: real.id } })).not.toBeNull();
  });

  it("runs as `bun run db:seed`, and refuses production before touching the database", () => {
    const run = (env: Record<string, string>) =>
      spawnSync("bun", ["run", "db:seed"], {
        env: { ...process.env, ...testServiceEnv(), ...env },
        encoding: "utf8",
        timeout: 60_000,
      });

    const seeded = run({});
    expect(seeded.status, seeded.stderr).toBe(0);
    expect(seeded.stdout).toContain(
      `Dev Host: ${SAMPLE_GAMES.length} sample games`,
    );

    // Its own database is local, so only the environment can refuse it.
    const refused = run({ NODE_ENV: "production" });
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("db:seed refused: NODE_ENV is production");
    expect(refused.stdout).not.toContain("Seeding");
  }, 90_000);
});
