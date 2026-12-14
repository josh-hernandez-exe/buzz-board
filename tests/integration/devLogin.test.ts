/**
 * The development-only sign-in route: off by default, never in production,
 * localhost and same-origin only, only on a server other machines can't
 * reach, and it creates a real database session.
 */
import { createServer, type AddressInfo, type Server } from "node:net";
import { networkInterfaces } from "node:os";

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { POST } from "@/app/api/dev-login/route.dev";
import { logger } from "@/logger";
import { DEV_EMAIL_DOMAIN } from "@/server/auth/devLogin";
import type * as DevSampleGames from "@/server/auth/devSampleGames";
import {
  ensureSampleGames,
  SAMPLE_GAMES,
  SAMPLE_REQUEST_PREFIX,
  sampleRequestId,
} from "@/server/auth/devSampleGames";
import { createGame } from "@/server/games/gameService";
import { hashToken } from "@/server/utils/tokenHash";
import { MODE_KINDS } from "@/utils/modes";
import { PRESETS, presetRules } from "@/utils/rankedAnswers/content";

import { db } from "../support/integration";

// The real function, wrapped so one test can make it throw.
vi.mock("@/server/auth/devSampleGames", async (original) => {
  const actual = await original<typeof DevSampleGames>();
  return { ...actual, ensureSampleGames: vi.fn(actual.ensureSampleGames) };
});

// Stand-ins for the dev server's own port (PORT): one listening only on
// loopback (`next dev --hostname 127.0.0.1`), one on every address (the default).
let loopbackOnly: Server;
let everyAddress: Server;
const listen = (host?: string) =>
  new Promise<Server>((resolve) => {
    const server = createServer();
    server.listen(0, host, () => resolve(server));
  });
const portOf = (server: Server) =>
  String((server.address() as AddressInfo).port);

beforeAll(async () => {
  loopbackOnly = await listen("127.0.0.1");
  everyAddress = await listen();
});

afterAll(() => {
  loopbackOnly.close();
  everyAddress.close();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function post({
  host = "localhost:3000",
  origin = "http://localhost:3000",
  account = "host",
  callbackUrl = "/dashboard",
  fields = {},
}: {
  host?: string;
  origin?: string | null;
  account?: string;
  callbackUrl?: string;
  fields?: Record<string, string>;
} = {}) {
  const headers = new Headers({ host });
  if (origin) headers.set("origin", origin);
  return POST(
    new Request(`http://${host}/api/dev-login`, {
      method: "POST",
      headers,
      body: new URLSearchParams({ account, callbackUrl, ...fields }),
    }),
  );
}

function enable() {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("DEV_LOGIN", "1");
  vi.stubEnv("PORT", portOf(loopbackOnly));
}

const hasNetworkAddress = Object.values(networkInterfaces()).some((list) =>
  list?.some((address) => !address.internal),
);

describe("dev login route", () => {
  it("doesn't exist unless DEV_LOGIN=1, and never in production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DEV_LOGIN", "");
    expect((await post()).status).toBe(404);
    vi.stubEnv("DEV_LOGIN", "1");
    vi.stubEnv("NODE_ENV", "production");
    expect((await post()).status).toBe(404);
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL", "1");
    expect((await post()).status).toBe(404);
  });

  it("answers only localhost, and only this site's own form", async () => {
    enable();
    expect(
      (
        await post({
          host: "172.19.0.1:3000",
          origin: "http://172.19.0.1:3000",
        })
      ).status,
    ).toBe(404);
    expect((await post({ origin: null })).status).toBe(403);
    expect((await post({ origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ account: "root" })).status).toBe(400);
  });

  it.skipIf(!hasNetworkAddress)(
    "refuses while other machines can connect, whatever Host and Origin say",
    async () => {
      enable();
      const sessions = await db.session.count();
      vi.stubEnv("PORT", portOf(everyAddress));
      expect((await post()).status).toBe(404);
      // Unknown port: can't rule it out.
      vi.stubEnv("PORT", "");
      expect((await post()).status).toBe(404);
      expect(await db.session.count()).toBe(sessions);
    },
  );

  it("signs in as a ready-made account with a real database session", async () => {
    enable();
    const response = await post({ account: "cohost", callbackUrl: "/join" });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("http://localhost:3000/join");
    const cookie = response.headers.get("set-cookie") ?? "";
    const token = /authjs\.session-token=([0-9a-f]+)/.exec(cookie)?.[1];
    expect(token).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/i);
    // The cookie holds the credential; the database only holds its hash.
    expect(await db.session.count({ where: { sessionToken: token } })).toBe(0);
    const session = await db.session.findUniqueOrThrow({
      where: { sessionToken: hashToken(token!) },
      include: { user: true },
    });
    expect(session.user).toMatchObject({
      name: "Dev Co-host",
      email: "cohost@dev-login.buzz-board.invalid",
    });

    // The same account again: same user, new session.
    const again = await post({ account: "cohost" });
    const second = /authjs\.session-token=([0-9a-f]+)/.exec(
      again.headers.get("set-cookie") ?? "",
    )?.[1];
    const user = await db.session.findUniqueOrThrow({
      where: { sessionToken: hashToken(second!) },
    });
    expect(user.userId).toBe(session.userId);
  });

  it("never sends anyone to another site afterwards", async () => {
    enable();
    const response = await post({ callbackUrl: "https://evil.example/x" });
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/dashboard",
    );
  });
});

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

describe("dev sample games", () => {
  it("gives dev hosts one sample game of every format, once", async () => {
    enable();
    expect((await post({ account: "host" })).status).toBe(303);
    const host = await userOf("host");
    const games = await samplesOf(host.id);
    const byKey = new Map(games.map((g) => [g.creationRequestId, g]));
    expect([...byKey.keys()].sort()).toEqual(
      SAMPLE_GAMES.map((s) => sampleRequestId(s.key)).sort(),
    );
    expect(games).toHaveLength(SAMPLE_GAMES.length);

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

    // Signing in again adds nothing and keeps the same games.
    await post({ account: "host" });
    expect((await samplesOf(host.id)).map((g) => g.id).sort()).toEqual(
      games.map((g) => g.id).sort(),
    );

    // Co-host and moderator accounts help run other hosts' games.
    await post({ account: "cohost" });
    expect(
      await db.game.count({
        where: { createdById: (await userOf("cohost")).id },
      }),
    ).toBe(0);
  });

  it("replaces only the sample games when asked for fresh copies", async () => {
    enable();
    await post({ account: "host" });
    await post({ account: "host2" });
    const host = await userOf("host");
    const host2 = await userOf("host2");
    const real = await createGame({
      ownerId: host.id,
      name: "Holiday quiz",
      playerGrouping: "team",
    });
    const realId = real._unsafeUnwrap().game.id;
    const before = await samplesOf(host.id);
    // One has been played: fresh copies replace it too.
    await db.game.update({
      where: { id: before[0]!.id },
      data: { status: "running" },
    });
    const otherHost = (await samplesOf(host2.id)).map((g) => g.id).sort();

    const response = await post({
      account: "host",
      fields: { freshSampleGames: "1" },
    });
    expect(response.status).toBe(303);

    const after = await samplesOf(host.id);
    expect(after).toHaveLength(SAMPLE_GAMES.length);
    expect(after.every((g) => g.status === "lobby")).toBe(true);
    const beforeIds = new Set(before.map((g) => g.id));
    expect(after.some((g) => beforeIds.has(g.id))).toBe(false);
    expect(await db.game.count({ where: { id: { in: [...beforeIds] } } })).toBe(
      0,
    );
    expect(await db.game.findUnique({ where: { id: realId } })).not.toBeNull();
    expect((await samplesOf(host2.id)).map((g) => g.id).sort()).toEqual(
      otherHost,
    );
  });

  it("still signs in when making sample games fails", async () => {
    enable();
    vi.mocked(ensureSampleGames).mockRejectedValueOnce(
      new Error("database unavailable"),
    );
    const warn = vi.spyOn(logger, "warn").mockReturnValue(undefined);

    const response = await post({ account: "host2" });

    expect(response.status).toBe(303);
    const token = /authjs\.session-token=([0-9a-f]+)/.exec(
      response.headers.get("set-cookie") ?? "",
    )?.[1];
    expect(
      await db.session.findUnique({
        where: { sessionToken: hashToken(token!) },
      }),
    ).not.toBeNull();
    expect(warn).toHaveBeenCalledWith(
      "Dev sample games for host2 failed",
      expect.objectContaining({ message: "database unavailable" }),
    );
    warn.mockRestore();
  });
});
