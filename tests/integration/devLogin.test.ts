/**
 * The development-only sign-in route: off by default, never in production,
 * localhost and same-origin only, only on a server other machines can't
 * reach, and it creates a real database session and nothing else (sample
 * games come from the dev seed, devSeed.test.ts).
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
import { DEV_EMAIL_DOMAIN } from "@/server/auth/devLogin";
import { deleteGame } from "@/server/games/gameService";
import { hashToken } from "@/server/utils/tokenHash";

import { db } from "../support/integration";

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
}: {
  host?: string;
  origin?: string | null;
  account?: string;
  callbackUrl?: string;
} = {}) {
  const headers = new Headers({ host });
  if (origin) headers.set("origin", origin);
  return POST(
    new Request(`http://${host}/api/dev-login`, {
      method: "POST",
      headers,
      body: new URLSearchParams({ account, callbackUrl }),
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

  it("makes no games: sample games come from `bun run db:seed`", async () => {
    enable();
    // Dev Host 2 without games, as on a database that was never seeded.
    const host2 = await db.user.findUnique({
      where: { email: `host2@${DEV_EMAIL_DOMAIN}` },
    });
    for (const game of await db.game.findMany({
      where: { createdById: host2?.id ?? "none" },
    })) {
      (
        await deleteGame({
          gameId: game.id,
          actorUserId: game.createdById,
          confirmName: game.name,
          finishFirst: true,
        })
      )._unsafeUnwrap();
    }
    const games = await db.game.count();

    expect((await post({ account: "host2" })).status).toBe(303);
    expect(await db.game.count()).toBe(games);
  });

  it("never sends anyone to another site afterwards", async () => {
    enable();
    const response = await post({ callbackUrl: "https://evil.example/x" });
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/dashboard",
    );
  });
});
