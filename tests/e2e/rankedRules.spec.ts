/**
 * Ranked Answers rules chosen at game creation: a host creates a 3-team
 * game with queued buzzing and the Buzz race rules, and the host desk opens
 * on Ranked Answers with sample boards. Players race for each answer: the
 * desk pre-selects whoever holds the buzz, and recording the answer marks
 * the buzzer too.
 */
import { expect, test, type Page } from "@playwright/test";

import { db, joinFromLink, signInAsNewHost } from "./support";

declare global {
  interface Window {
    recordSound(src: string): Promise<void>;
  }
}

test.afterAll(async () => {
  await db.$disconnect();
});

const acceptDialogs = (page: Page) =>
  page.on("dialog", (dialog) => void dialog.accept());

test("rules chosen at creation: a buzz race with queued buzzing", async ({
  browser,
  baseURL,
}) => {
  const gameName = `Race ${Date.now()}`;
  const hostContext = await browser.newContext();
  await signInAsNewHost(hostContext, baseURL!, "Race Host");
  const desk = await hostContext.newPage();
  acceptDialogs(desk);

  await desk.goto("/dashboard");
  await desk.getByLabel("Game name").fill(gameName);
  await desk.getByRole("button", { name: "More teams" }).click();
  await desk.getByRole("radio", { name: /^Queue/ }).check();
  await desk.getByRole("radio", { name: /^Ranked Answers/ }).check();
  await desk.getByRole("radio", { name: /^Buzz race/ }).check();
  await desk.getByRole("button", { name: "Create game" }).click();
  await desk.waitForURL("**/admin");

  const game = await db.game.findFirstOrThrow({
    where: { name: gameName },
    include: { gameTeams: { orderBy: { index: "asc" } }, gameMode: true },
  });
  expect(game.buzzerMode).toBe("queue");
  expect(game.gameTeams).toHaveLength(3);
  expect(game.gameMode?.draft).toMatchObject({
    rules: { playStyle: "buzzRace", raceLockout: "untilNextFind" },
  });

  // The desk opens on Ranked Answers, with the rules and sample boards ready.
  await expect(
    desk.getByRole("tab", { name: "Ranked Answers" }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(desk.getByRole("radio", { name: /^Buzz race/ })).toBeChecked();
  await expect(desk.getByTestId("board-editor")).toHaveCount(5);

  const players: Page[] = [];
  for (const [i, nickname] of ["Ana", "Ben"].entries()) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await joinFromLink(page, { code: game.code, gameId: game.id, nickname });
    await db.gameUser.updateMany({
      where: { gameId: game.id, name: nickname },
      data: { gameTeamId: game.gameTeams[i]!.id },
    });
    await page.reload();
    players.push(page);
  }
  const [ana, ben] = players as [Page, Page];
  await ben.setViewportSize({ width: 360, height: 740 });
  await ben.getByRole("button", { name: /^Scores/ }).click();
  const phoneScores = ben.getByRole("region", { name: "Live scores" });
  const display = await browser.newPage();
  const displaySounds: string[] = [];
  await display.exposeFunction("recordSound", (src: string) => {
    displaySounds.push(new URL(src).pathname);
  });
  await display.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () {
      return window.recordSound(this.src);
    };
  });
  await display.goto(`/game/${game.id}/scoreboard/public`);

  await desk.getByRole("button", { name: "Start Ranked Answers" }).click();
  await desk.getByLabel("Next board").selectOption({
    label: "Things people hang on a holiday tree",
  });
  await desk.getByRole("button", { name: "Show this board" }).click();
  await expect(display.getByTestId("ranked-status")).toHaveText(
    "Wait for the host to open the buzzer.",
  );

  // Race for the first answer: Ana buzzes, the desk pre-selects her team.
  const play = desk.getByRole("tabpanel", { name: "Play", exact: true });
  await expect(play.getByTestId("ranked-board")).toBeVisible();
  await expect(desk.getByRole("tab", { name: "Ranked Answers" })).toHaveCount(
    0,
  );
  await expect(play.getByRole("button", { name: "Next question" })).toHaveCount(
    0,
  );
  await play.getByRole("button", { name: "Open buzzer" }).click();
  await play.getByRole("button", { name: "Close buzzer" }).click();
  await expect(
    ana.getByRole("button", { name: "Buzz", exact: true }),
  ).toBeDisabled();
  await play.getByRole("button", { name: "Open buzzer" }).click();
  await ana.getByRole("button", { name: "Buzz", exact: true }).click();
  await expect(desk.getByLabel("Team answering")).toHaveValue(
    game.gameTeams[0]!.id,
  );
  await expect(phoneScores.getByRole("listitem").first()).toContainText(
    "Answering",
  );
  await play.getByRole("button", { name: "Close buzzer" }).click();
  await expect(
    ben.getByRole("button", { name: "Buzz", exact: true }),
  ).toBeDisabled();
  await expect(desk.getByLabel("Team answering")).toHaveValue(
    game.gameTeams[0]!.id,
  );
  await play
    .getByTestId("ranked-board")
    .getByRole("button", { name: "#1 Lights" })
    .click();
  await expect(play.getByRole("button", { name: "#1 Lights" })).toHaveCount(0);
  await expect(display.getByTestId("ranked-board")).toContainText("Lights");
  const team1 = display
    .getByTestId("display-team")
    .filter({ hasText: "Team 1" });
  await expect(team1.getByTestId("display-team-score")).toHaveText("35");
  await expect(phoneScores.getByRole("listitem").first()).toContainText("35");
  // The buzzer was marked too: Team 1's buzz is Correct.
  await expect
    .poll(
      async () =>
        (
          await db.buzzQueueEntry.findFirst({
            where: { gameId: game.id, gameTeamId: game.gameTeams[0]!.id },
          })
        )?.status,
    )
    .toBe("correct");

  // Next answer: opening starts a fresh question. Ben is wrong and sits out.
  await desk.getByRole("button", { name: "Open buzzer" }).click();
  await ben.getByRole("button", { name: "Buzz", exact: true }).click();
  await expect(desk.getByLabel("Team answering")).toHaveValue(
    game.gameTeams[1]!.id,
  );
  await desk.getByRole("button", { name: "✕ Wrong: Team 2" }).click();
  // Who sits out is on the team cards, not in the status line.
  await expect(display.getByTestId("ranked-status")).toHaveText(
    "Buzz in to answer!",
  );
  const team2 = display
    .getByTestId("display-team")
    .filter({ hasText: "Team 2" });
  await expect(team2).toHaveAttribute("data-buzzer-state", "rejected");
  await expect(team2).toContainText("Out this question");
  await expect(phoneScores.getByRole("listitem").nth(1)).toContainText("Out");
  expect(
    await ben.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await expect(
    desk.getByTestId("desk-team").filter({ hasText: "Team 2" }),
  ).toHaveAttribute("data-state", "Out");
  await expect(
    ben.getByText("Your team sits out until a new row is found."),
  ).toBeVisible();
  expect(displaySounds).toEqual([]);
  await display.getByRole("button", { name: "Turn on sound" }).click();

  // A pass with no visible board change still advances the other desk's step.
  const secondContext = await browser.newContext();
  const cohost = await signInAsNewHost(secondContext, baseURL!, "Race co-host");
  await db.gameAdmin.create({
    data: { gameId: game.id, userId: cohost.id, role: "admin" },
  });
  const secondDesk = await secondContext.newPage();
  await secondDesk.goto(desk.url());
  await expect(secondDesk.getByTestId("ranked-board")).toBeVisible();
  await desk.getByLabel("Team answering").selectOption(game.gameTeams[0]!.id);
  const refreshed = secondDesk.waitForResponse(
    (r) => r.url().includes("rankedAnswers.hostView") && r.ok(),
  );
  await desk.getByRole("button", { name: /Pass \/ timeout/ }).click();
  await refreshed;
  await secondDesk
    .getByLabel("Team answering")
    .selectOption(game.gameTeams[0]!.id);
  await secondDesk.getByRole("button", { name: "#2 Ornaments" }).click();
  await expect(team1.getByTestId("display-team-score")).toHaveText("62");
  await secondDesk.getByRole("button", { name: "Undo last action" }).click();
  await expect(team1.getByTestId("display-team-score")).toHaveText("35");
  await secondDesk
    .getByLabel("Team answering")
    .selectOption(game.gameTeams[0]!.id);
  await secondDesk.getByRole("button", { name: "✕ Wrong: Team 1" }).click();
  await expect.poll(() => displaySounds).toEqual(["/sounds/wrong-answer.mp3"]);

  await secondContext.close();
  await hostContext.close();
  for (const page of [...players, display]) await page.context().close();
});

test("four-team fair streak: the phone that buzzes and the speakers can differ", async ({
  page: desk,
  browser,
  baseURL,
}) => {
  const gameName = `Speaker rehearsal ${Date.now()}`;
  await desk.setViewportSize({ width: 390, height: 844 });
  acceptDialogs(desk);
  await signInAsNewHost(desk.context(), baseURL!, "Fair rotation host");
  await desk.goto("/dashboard");
  await desk.getByLabel("Game name").fill(gameName);
  const more = desk.getByRole("button", { name: "More teams" });
  await more.click();
  await more.click();
  await desk.getByRole("radio", { name: /^Ranked Answers/ }).check();
  await desk
    .getByRole("radio", { name: /^Buzz in and keep answering/ })
    .check();
  await desk.getByText("Fine-tune the rules", { exact: true }).click();
  await desk.getByLabel("Rotate speakers within each team").check();
  await desk.getByRole("button", { name: "Create game" }).click();
  await desk.waitForURL("**/admin");
  const game = await db.game.findFirstOrThrow({
    where: { name: gameName },
    include: { gameMode: true, gameTeams: true },
  });
  expect(game.gameTeams).toHaveLength(4);
  expect(game.gameMode?.draft).toMatchObject({
    rules: {
      playStyle: "buzzRotation",
      possession: "streak",
      teamStrikeLimit: 1,
      rotateSpeakers: true,
    },
  });
  const phones: Page[] = [];
  const display = await browser.newPage();
  try {
    await desk.getByRole("button", { name: "Import or export" }).click();
    const exported: unknown = JSON.parse(
      await desk.getByLabel("Boards as JSON").inputValue(),
    );
    expect(exported).toEqual(game.gameMode!.draft);
    await desk.getByRole("button", { name: "Hide import/export" }).click();
    await display.goto(`/game/${game.id}/scoreboard/public`);
    const points = display
      .getByTestId("display-team")
      .filter({ hasText: "Team 3" })
      .getByTestId("display-team-score");
    for (const nickname of ["Ana", "Bo"]) {
      const phone = await browser.newPage({
        viewport: { width: 390, height: 844 },
      });
      phones.push(phone);
      await joinFromLink(phone, { code: game.code, gameId: game.id, nickname });
      await phone.getByRole("tab", { name: "Team", exact: true }).click();
      await phone
        .getByRole("button", { name: "Join Team 3", exact: true })
        .click();
      await expect(phone.getByTestId("player-identity")).toContainText(
        `You are ${nickname} on Team 3`,
      );
      await phone.getByRole("tab", { name: "Buzzer", exact: true }).click();
    }
    await desk.getByRole("button", { name: "Start Ranked Answers" }).click();
    await desk
      .getByLabel("Next board")
      .selectOption({ label: "Things people hang on a holiday tree" });
    await desk.getByRole("button", { name: "Show this board" }).click();
    const buzz = (phone: Page) =>
      phone.getByRole("button", { name: "Buzz", exact: true });
    await expect(
      display.getByText("Things people hang on a holiday tree", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(buzz(phones[1]!)).toBeDisabled();
    await desk
      .getByRole("button", { name: "Open buzzer", exact: true })
      .click();
    await expect(display.getByTestId("ranked-status")).toHaveText(
      "Buzz in to answer!",
    );
    await buzz(phones[1]!).click();
    await expect(display.getByTestId("ranked-status")).toHaveText(
      "Team 3 has the floor.",
    );
    const roster = desk.getByRole("list", { name: "Team roster" });
    const speaker = desk.getByRole("combobox", {
      name: "Speaker",
      exact: true,
    });
    const buzzedIn = desk.getByText("Bo from Team 3 buzzed in.", {
      exact: true,
    });
    await expect(buzzedIn).toBeVisible();
    const team3Tile = desk
      .getByTestId("desk-team")
      .filter({ hasText: "Team 3" });
    await expect(team3Tile).toHaveAttribute("data-state", "Answering");
    await expect(roster).toContainText("Ana");
    await expect(roster).toContainText("captain");
    const firstRow = desk
      .getByTestId("ranked-board")
      .getByRole("button", { name: "#1 Lights" });
    await expect(firstRow).toBeDisabled();
    expect(
      await desk.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await speaker.selectOption({ label: "Ana" });
    await firstRow.click();
    await expect(roster.getByText(/^Ana/)).toContainText("answered this board");
    // The streak keeps naming the phone that won it, after the buzz is used.
    await expect(buzzedIn).toBeVisible();
    await expect(team3Tile).toHaveAttribute("data-state", "Answering");
    await expect(speaker.getByRole("option", { name: "Ana" })).toHaveCount(0);
    await speaker.selectOption({ label: "Bo" });
    await desk.getByRole("button", { name: "#2 Ornaments" }).click();
    await expect(roster.getByText(/^Bo/)).toContainText("answered this board");
    await expect(speaker.getByRole("option", { name: "Bo" })).toHaveCount(0);
    await desk.getByLabel("Override rotation").check();
    await desk.getByText("Duplicate…", { exact: true }).click();
    await desk.getByRole("button", { name: "Duplicate: Lights" }).click();
    await expect(desk.getByTestId("ranked-status")).toContainText("Team 3");
    await phones[0]!.reload();
    await expect(buzz(phones[0]!)).toBeDisabled();
    await expect(points).toHaveText("62");
    await desk.getByRole("button", { name: "Undo last action" }).click();
    await expect(speaker).toBeVisible();
    await desk.reload();
    await expect(
      desk.getByRole("tab", { name: "Play", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(roster.getByText(/^Bo/)).toContainText("answered this board");
    await desk.getByRole("button", { name: /Pass \/ timeout/ }).click();
    await desk.getByLabel("Team answering").selectOption({ label: "Team 1" });
    await expect(desk.getByTestId("ranked-status")).toHaveText(
      "Team 1 has the floor.",
    );
    await desk.getByLabel("Team answering").selectOption({ label: "Team 2" });
    await expect(desk.getByTestId("ranked-status")).toHaveText(
      "Team 2 has the floor.",
    );
    await desk.getByRole("button", { name: /Pass \/ timeout/ }).click();
    await expect(
      desk.getByTestId("desk-team").filter({ hasText: "Team 2" }),
    ).toHaveAttribute("data-state", "Played");
    await expect(points).toHaveText("62");
    await desk.getByText("Manual score tools", { exact: true }).click();
    await desk
      .getByRole("combobox", { name: "Points per tap" })
      .selectOption("10");
    await desk
      .getByRole("button", { name: "Add 10 to Team 3", exact: true })
      .click();
    await expect(points).toHaveText("72");
    await desk
      .getByRole("button", { name: "Subtract 10 from Team 3", exact: true })
      .click();
    await expect(points).toHaveText("62");
    await desk.getByText("More board actions", { exact: true }).click();
    await desk.getByRole("button", { name: "Use basic controls" }).click();
    await expect(
      desk
        .getByRole("tabpanel", { name: "Play", exact: true })
        .getByRole("button", { name: "Next question" }),
    ).toBeVisible();
  } finally {
    for (const p of [...phones, display]) await p.context().close();
  }
});
