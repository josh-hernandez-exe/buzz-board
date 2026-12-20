/**
 * W10-W11, W16-W18 (PR11): a host turns chat on; players talk in Everyone
 * and their team channel and see each other's messages live; team chat
 * stays private; the host removes a message and mutes a player.
 */
import { expect, test, type Page } from "@playwright/test";
import { sampleContent } from "@/utils/rankedAnswers/sample";

import {
  createGameForHost,
  db,
  joinFromLink,
  signInAsNewHost,
  trackStreams,
} from "./support";

async function openChat(page: Page) {
  // Wide player screens show chat beside the tabs, without a Chat tab.
  const tab = page.getByRole("tab", { name: "Chat", exact: true });
  const region = page.getByRole("region", { name: "Chat" });
  // Wait for the page to render one or the other before deciding.
  await expect(tab.or(region).first()).toBeVisible();
  if (await tab.isVisible()) await tab.click();
  await expect(region).toBeVisible();
}

async function say(page: Page, text: string) {
  await page.getByLabel("Message", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue("");
}

const messages = (page: Page) => page.getByTestId("chat-message");

test("players chat live, team chat stays private, and the host moderates", async ({
  browser,
  baseURL,
}) => {
  const hostContext = await browser.newContext();
  const host = await signInAsNewHost(hostContext, baseURL!, "Host Hana");
  const game = await createGameForHost(host.id, {
    name: `Chat ${Date.now()}`,
  });
  const teams = await db.gameTeam.findMany({
    where: { gameId: game.id },
    orderBy: { index: "asc" },
  });

  const desk = await hostContext.newPage();
  await desk.goto(`/game/${game.id}/admin`);
  await openChat(desk);
  await expect(desk.getByTestId("chat-off")).toBeVisible();
  await desk.getByLabel("Chat for this game").check();
  await expect(desk.getByRole("tab", { name: "Everyone" })).toBeVisible();

  const players = [];
  for (const [i, nickname] of ["Ana", "Ben"].entries()) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await joinFromLink(page, { code: game.code, gameId: game.id, nickname });
    await db.gameUser.updateMany({
      where: { gameId: game.id, name: nickname },
      data: { gameTeamId: teams[i]!.id },
    });
    const streams = trackStreams(page);
    await page.reload();
    await openChat(page);
    players.push({ context, page, streams });
  }
  const [ana, ben] = players as [
    (typeof players)[number],
    (typeof players)[number],
  ];

  // Everyone: Ben sees Ana's message without reloading.
  await say(ana.page, "Hello everyone");
  await expect(
    messages(ben.page).filter({ hasText: "Hello everyone" }),
  ).toContainText("Ana");

  // Team channel: only Ana's team and the organizers can read it.
  await expect(ben.page.getByRole("tab", { name: "Team: Team 1" })).toHaveCount(
    0,
  );
  await ana.page.getByRole("tab", { name: "Team: Team 1" }).click();
  await say(ana.page, "Our team plan");
  await desk.getByRole("tab", { name: "All channels" }).click();
  await expect(
    messages(desk).filter({ hasText: "Our team plan" }),
  ).toContainText("Team: Team 1");

  // Organizers post as "Organizer", never with their account name.
  await desk.getByRole("tab", { name: "Everyone" }).click();
  const backgroundReads: string[] = [];
  ana.page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.pathname.includes("chat.status") ||
      (url.pathname.includes("chat.channel") &&
        url.searchParams.get("input")?.includes('"channelKey":"game"'))
    )
      backgroundReads.push(url.pathname);
  });
  await say(desk, "Welcome to the quiz!");
  const welcome = messages(ben.page).filter({
    hasText: "Welcome to the quiz!",
  });
  await expect(welcome).toContainText("Organizer");
  await expect(welcome).toContainText("Owner");
  await expect(welcome).not.toContainText("Host Hana");
  await expect(
    ana.page.getByRole("tab", { name: /Everyone.*Updated/ }),
  ).toBeVisible();
  expect(backgroundReads).toEqual([]);

  // Remove: the text disappears for everyone.
  await desk
    .getByRole("button", { name: "Remove message from Ana" })
    .first()
    .click();
  await expect(
    ben.page.getByText("Message removed by an organizer."),
  ).toBeVisible();
  await expect(ben.page.getByText("Hello everyone")).toHaveCount(0);

  // Mute: Ana can't post, but the Buzzer tab still works for her.
  await ana.page.getByRole("tab", { name: "Everyone" }).click();
  await expect(ana.page.getByText("Welcome to the quiz!")).toBeVisible();
  await expect(ana.page.getByText("Hello everyone")).toHaveCount(0);
  await say(ana.page, "Sorry!");
  await desk
    .getByRole("button", { name: "Mute Ana for 10 minutes" })
    .first()
    .click();
  await expect(ana.page.getByTestId("chat-blocked")).toContainText(
    "You're muted in chat",
  );
  await expect(desk.getByTestId("chat-mute")).toContainText("Ana");
  await desk.getByRole("button", { name: "Unmute Ana" }).click();
  await expect(ana.page.getByLabel("Message", { exact: true })).toBeVisible();

  // The chat tab fits a 360px phone without sideways scrolling.
  await ben.page.setViewportSize({ width: 360, height: 740 });
  await openChat(ben.page);
  await expect(ben.page.getByLabel("Message", { exact: true })).toBeVisible();
  expect(
    await ben.page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  // One game stream plus one chat stream per page, no more.
  await expect
    .poll(() => ana.streams.open())
    .toEqual(["chat.live", "gameGeneral.gameState"]);

  await desk.getByRole("button", { name: "Apply Economy" }).click();
  await expect(desk.getByLabel("Chat for this game")).not.toBeChecked();
  await expect
    .poll(() => ana.streams.open())
    .toEqual(["gameGeneral.gameState"]);
  await desk.getByLabel("Chat for this game").check();
  await expect(desk.getByRole("tab", { name: "Everyone" })).toBeVisible();
  await expect(ana.page.getByRole("region", { name: "Chat" })).toHaveCount(0);
  await desk.getByText("Estimate usage", { exact: true }).click();
  const estimate = desk.getByText(/SQL statements per game/);
  await expect(estimate).toBeVisible();
  const allReaders = await estimate.innerText();
  await desk.getByLabel(/Players reading chat/).fill("51");
  await expect(desk.getByText(/Use whole numbers in range/)).toBeVisible();
  await desk.getByLabel(/Players reading chat/).fill("10");
  await expect(estimate).not.toHaveText(allReaders);
  await openChat(ana.page);
  await expect(ana.page.getByRole("tab", { name: "Everyone" })).toBeVisible();
  await expect(ana.page.getByRole("tab", { name: "Team: Team 1" })).toHaveCount(
    0,
  );
  await desk.getByLabel("Team chat for players").check();
  await expect(
    ana.page.getByRole("tab", { name: "Team: Team 1" }),
  ).toBeVisible();
  await ana.page.getByRole("tab", { name: "Buzzer" }).click();
  await expect
    .poll(() => ana.streams.open())
    .toEqual(["gameGeneral.gameState"]);
  await desk.getByLabel("Open chat on demand on wide screens").uncheck();
  await expect(ana.page.getByRole("region", { name: "Chat" })).toBeVisible();
  await expect
    .poll(() => ana.streams.open())
    .toEqual(["chat.live", "gameGeneral.gameState"]);

  for (const p of players) await p.context.close();
  await hostContext.close();
});

test("public projection shows only new Everyone text alongside the board, QR and scores", async ({
  browser,
  baseURL,
}) => {
  const hostContext = await browser.newContext();
  const playerContext = await browser.newContext();
  const displayContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  try {
    const host = await signInAsNewHost(hostContext, baseURL!);
    const game = await createGameForHost(host.id, {
      name: `Projection ${Date.now()}`,
    });
    await db.gameMode.create({
      data: {
        gameId: game.id,
        kind: "rankedAnswers",
        status: "draft",
        draft: sampleContent(2),
        draftRevision: 1,
      },
    });
    const player = await playerContext.newPage();
    await joinFromLink(player, {
      code: game.code,
      gameId: game.id,
      nickname: "Nova",
    });
    const desk = await hostContext.newPage();
    desk.on("dialog", (dialog) => void dialog.accept());
    await desk.goto(`/game/${game.id}/admin`);
    await desk.getByRole("tab", { name: "Ranked Answers" }).click();
    await desk.getByRole("button", { name: "Start Ranked Answers" }).click();
    await desk
      .getByLabel("Next board")
      .selectOption({ label: "Things people hang on a holiday tree" });
    await desk.getByRole("button", { name: "Show this board" }).click();
    const display = await displayContext.newPage();
    const streams = trackStreams(display);
    await display.goto(`/game/${game.id}/scoreboard/public`);
    const panel = display.getByRole("complementary", {
      name: "Projected Everyone chat",
    });
    await expect(display.getByTestId("ranked-prompt")).toBeVisible();
    const projection = desk.getByLabel(
      "Project Everyone chat on the audience display",
    );
    const chat = desk.getByLabel("Chat for this game");
    await openChat(desk);
    await expect(projection).not.toBeChecked();
    await chat.check();
    // On this wide screen the tab disappears as soon as chat turns on.
    await expect(player.getByRole("region", { name: "Chat" })).toBeVisible();
    const everyone = player.getByRole("tab", { name: "Everyone" });
    const team = player.getByRole("tab", { name: /^Team:/ });
    const warning = player.getByText(
      "Everyone messages appear on the public audience display with your player number and team.",
      { exact: false },
    );
    await expect(warning).toHaveCount(0);
    await say(player, "Everyone before projection");
    await team.click();
    await say(player, "Team before projection");
    await expect(panel).toHaveCount(0);
    await projection.check();
    await expect(panel).toContainText(
      "New Everyone messages will appear here.",
    );
    await expect(warning).toHaveCount(0);
    await everyone.click();
    await expect(warning).toBeVisible();
    const long = "Fresh message: " + "extraordinary".repeat(115);
    await say(player, long);
    await team.click();
    await say(player, "Team during projection");
    const rendered = panel.getByRole("listitem");
    const body = panel.getByTestId("projected-body");
    const sender = panel.getByTestId("projected-sender");
    const nova = await db.gameUser.findFirstOrThrow({
      where: { gameId: game.id, name: "Nova" },
      include: { gameTeam: true },
    });
    const anonymous = `Player ${nova.index} · ${nova.gameTeam!.name}`;
    await expect(body).toHaveText(long);
    await expect(sender).toHaveText(anonymous);
    expect(
      await rendered.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    for (const privateText of [
      "Everyone before projection",
      "Team before projection",
      "Team during projection",
      "Nova",
      "fairy lights",
    ]) {
      await expect(
        display.getByText(privateText, { exact: false }),
      ).toHaveCount(0);
    }
    const board = display.getByTestId("ranked-board");
    const [main, side] = await Promise.all([
      board.boundingBox(),
      panel.boundingBox(),
    ]);
    expect(main!.x + main!.width).toBeLessThanOrEqual(side!.x);
    await expect(
      display.getByRole("img", {
        name: `QR code to join with code ${game.code}`,
      }),
    ).toBeVisible();
    await expect(display.getByRole("region", { name: "Teams" })).toContainText(
      "Team 1",
    );
    await expect.poll(() => streams.open()).toEqual(["public.gameState"]);
    const scores = await displayContext.newPage();
    const questions = await displayContext.newPage();
    for (const [page, label] of [
      [scores, "Open scores + chat"],
      [questions, "Open questions"],
    ] as const) {
      const link = desk.getByRole("link", { name: label });
      await expect(link).toHaveAttribute("target", "_blank");
      await page.setViewportSize({ width: 683, height: 650 });
      const subscriptions = trackStreams(page);
      await page.goto((await link.getAttribute("href"))!);
      await expect
        .poll(() => subscriptions.open())
        .toEqual(["public.gameState"]);
      await expect(page.getByTestId("display-join-code")).toHaveCount(0);
    }
    await expect(questions.getByTestId("ranked-prompt")).toHaveText(
      "Things people hang on a holiday tree",
    );
    await expect(questions.getByTestId("display-team")).toHaveCount(0);
    await expect(questions.getByText("Everyone chat")).toHaveCount(0);
    await expect(questions.getByTestId("ranked-row").last()).toBeInViewport({
      ratio: 1,
    });
    await expect(scores.getByTestId("ranked-board")).toHaveCount(0);
    await expect(scores.getByTestId("display-team").last()).toBeInViewport({
      ratio: 1,
    });
    await expect(scores.getByTestId("projected-body")).toHaveText(long);
    await expect(scores.getByText("Everyone chat")).toBeInViewport();
    for (const page of [scores, questions]) {
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= window.innerWidth &&
            document.documentElement.scrollHeight <= window.innerHeight,
        ),
      ).toBe(true);
    }
    await scores.getByRole("button", { name: "Turn on sound" }).click();
    await expect(
      questions.getByRole("button", { name: "Turn on sound" }),
    ).toBeVisible();
    await messages(desk)
      .filter({ hasText: "Fresh message:" })
      .getByRole("button", { name: "Remove message from Nova" })
      .click();
    await expect(rendered).toHaveCount(0);
    await expect(scores.getByTestId("projected-body")).toHaveCount(0);
    await say(desk, "To be cleared");
    await expect(body).toHaveText("To be cleared");
    await expect(sender).toHaveText("Organizer");
    await desk.getByRole("button", { name: "Clear history…" }).click();
    await desk
      .getByRole("button", { name: "Clear history", exact: true })
      .click();
    await expect(rendered).toHaveCount(0);
    await say(desk, "Last projected message");
    await expect(body).toHaveText("Last projected message");
    await projection.uncheck();
    await expect(panel).toHaveCount(0);
    // The public stream can beat the desk's chat pulse.
    await expect(projection).toBeEnabled();
    await expect(projection).not.toBeChecked();
    await projection.check();
    await expect(panel).toContainText(
      "New Everyone messages will appear here.",
    );
    await say(desk, "After restarting projection");
    await expect(body).toHaveText("After restarting projection");
    // Names show only on messages sent after the host turns them on, and
    // the player is told before sending.
    const senderSetting = desk.getByLabel("Sender on display");
    await expect(senderSetting).toHaveValue("number");
    await senderSetting.selectOption({ label: "Display name and team" });
    await everyone.click();
    await expect(
      player.getByText(
        "Everyone messages appear on the public audience display with your name and team.",
        { exact: false },
      ),
    ).toBeVisible();
    await say(player, "Named hello");
    await expect(body.first()).toHaveText("Named hello");
    await expect(sender.first()).toHaveText(`Nova · ${nova.gameTeam!.name}`);
    await expect(sender.nth(1)).toHaveText("Organizer");
    // Turning names off hides them again at once.
    await senderSetting.selectOption({ label: "Player number and team" });
    await expect(sender.first()).toHaveText(anonymous);
    await expect(display.getByText("Nova", { exact: false })).toHaveCount(0);
    await chat.uncheck();
    await expect(panel).toHaveCount(0);
    await expect(desk.getByTestId("chat-off")).toBeVisible();
    await chat.check();
    await expect(panel).toContainText(
      "New Everyone messages will appear here.",
    );
  } finally {
    await Promise.all([
      hostContext.close(),
      playerContext.close(),
      displayContext.close(),
    ]);
  }
});
