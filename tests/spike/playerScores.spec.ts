import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  createGameForHost,
  db,
  joinFromLink,
  signInAsNewHost,
  trackStreams,
} from "../e2e/support";

test.afterAll(async () => {
  await db.$disconnect();
});

// One real phone per roster size, not a simulation of concurrent connections.
for (const size of [10, 100, 1000]) {
  test(`opening scores in a ${size}-player individual room`, async ({
    browser,
    baseURL,
    page,
  }) => {
    const hostContext = await browser.newContext();
    const host = await signInAsNewHost(hostContext, baseURL!);
    await hostContext.close();
    const game = await createGameForHost(host.id, {
      name: `Player scores ${size}`,
      playerGrouping: "individual",
      teams: 0,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await joinFromLink(page, {
      code: game.code,
      gameId: game.id,
      nickname: "Ada",
    });
    const others = Array.from({ length: size - 1 }, (_, i) => ({
      id: randomUUID(),
      gameId: game.id,
      name: `Player ${i + 2}`,
      index: i + 2,
    }));
    await db.gameTeam.createMany({ data: others });
    await db.gameUser.createMany({
      data: others.map(({ id, ...player }) => ({
        ...player,
        gameTeamId: id,
        tokenHash: randomUUID(),
      })),
    });
    const leader = others.at(-1)!;
    await db.scoreboardState.updateMany({
      where: { gameId: game.id },
      data: { state: { [leader.id]: 42 } },
    });
    const streams = trackStreams(page);
    await page.reload();
    await expect.poll(() => streams.open()).toEqual(["gameGeneral.gameState"]);
    const scores = page.getByRole("button", { name: /^Scores/ });
    await expect(scores).toBeVisible();
    const requests: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith("/api/")) requests.push(path);
    });
    const timings = [];
    for (let i = 0; i < 10; i++) {
      timings.push(
        await scores.evaluate(async (button) => {
          if (!(button instanceof HTMLButtonElement))
            throw new Error("Expected the Scores button");
          const start = performance.now();
          button.click();
          await new Promise(requestAnimationFrame);
          document.body.getBoundingClientRect();
          return performance.now() - start;
        }),
      );
      const tiles = page
        .getByRole("list", { name: "Player scores" })
        .getByRole("listitem");
      await expect(tiles).toHaveCount(10);
      await expect(tiles.first()).toContainText(leader.name);
      await expect(tiles.first().locator("strong")).toHaveText("42");
      await page.getByRole("button", { name: /^Hide scores/ }).click();
    }
    expect(requests).toEqual([]);
    expect(streams.open()).toEqual(["gameGeneral.gameState"]);
    console.log({
      size,
      openToLayoutMs: timings,
      requests,
      streams: streams.open(),
    });
  });
}
