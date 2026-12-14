import { randomBytes, randomUUID } from "node:crypto";

import { PrismaClient } from "@/generated/prisma/client";
import { pgAdapter } from "@/server/db/adapter";
import { expect, type BrowserContext, type Page } from "@playwright/test";

import { hashToken } from "../../src/server/utils/tokenHash.ts";
import { testDatabaseUrl } from "../support/testEnv.ts";

export const db = new PrismaClient({
  adapter: pgAdapter(testDatabaseUrl()),
});

/**
 * Signs a browser context in as a new account without an OAuth provider by
 * seeding a NextAuth database session (the app uses the Prisma adapter's
 * database strategy). The database stores only the hash of the cookie value.
 */
export async function signInAsNewHost(
  context: BrowserContext,
  baseURL: string,
  name = "E2E Host",
) {
  const sessionToken = randomBytes(32).toString("hex");
  const user = await db.user.create({
    data: {
      name,
      email: `${randomUUID()}@example.test`,
      sessions: {
        create: {
          sessionToken: hashToken(sessionToken),
          expires: new Date(Date.now() + 60 * 60 * 1000),
        },
      },
    },
  });

  await context.addCookies([
    {
      name: "authjs.session-token",
      value: sessionToken,
      url: baseURL,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);

  return user;
}

/** Creates a game owned by `hostId` in the same shape as `user.game.create`. */
export async function createGameForHost(
  hostId: string,
  {
    name,
    playerGrouping = "team",
    teams = 2,
    buzzerMode = "first",
  }: {
    name: string;
    playerGrouping?: "team" | "individual";
    teams?: number;
    buzzerMode?: "first" | "queue";
  },
) {
  const code = randomBytes(4)
    .toString("hex")
    .toUpperCase()
    .replace(/[^A-HJ-NP-Z1-9]/g, "Z")
    .slice(0, 6);
  const game = await db.game.create({
    data: {
      name,
      code,
      playerGrouping,
      buzzerMode,
      createdById: hostId,
      gameAdmins: { create: { userId: hostId } },
      scoreboard: { create: {} },
      gameTeams: {
        create: Array.from({ length: teams }, (_, i) => ({
          index: i + 1,
          name: `Team ${i + 1}`,
        })),
      },
    },
    include: { scoreboard: true },
  });
  const state = await db.scoreboardState.create({
    data: { gameId: game.id, scoreboardId: game.scoreboard!.id },
  });
  await db.scoreboard.update({
    where: { id: game.scoreboard!.id },
    data: { currentStateId: state.id },
  });
  return game;
}

/**
 * Opens a game's admin page from the dashboard's Select link, the way a host
 * does. A click that lands while the table is still hydrating can be dropped,
 * so the click is retried until the navigation starts.
 */
export async function selectGameFromDashboard(
  page: Page,
  { gameName, gameId }: { gameName: string; gameId: string },
) {
  await page.goto("/dashboard");
  const link = page.getByRole("link", { name: `Open ${gameName}` });
  await expect(async () => {
    await link.click({ timeout: 5_000 });
    await page.waitForURL(`**/game/${gameId}/admin`, { timeout: 5_000 });
  }).toPass({ timeout: 45_000 });
}

/**
 * Tracks the tRPC SSE subscriptions a page holds open. Requests that end are
 * dropped: in development React mounts effects twice, so a duplicate stream is
 * opened and aborted immediately.
 */
export function trackStreams(page: Page) {
  const open = new Map<object, string>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/trpc/")) return;
    if (!(request.headers().accept ?? "").includes("text/event-stream")) return;
    open.set(request, url.pathname.replace("/api/trpc/", ""));
  });
  const close = (request: object) => open.delete(request);
  page.on("requestfinished", close);
  page.on("requestfailed", close);
  return { open: () => [...open.values()].sort() };
}

/** Joins from a shared link the way a guest does: code pre-filled, nickname typed. */
export async function joinFromLink(
  page: Page,
  {
    code,
    gameId,
    nickname,
  }: { code: string; gameId: string; nickname: string },
) {
  await page.goto(`/join?code=${code}`);
  await page.getByLabel("Nickname").fill(nickname);
  await page.getByRole("button", { name: "Join game" }).click();
  await page.waitForURL(`**/game/${gameId}/user`);
}
