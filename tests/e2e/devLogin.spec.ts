/**
 * Development-only sign-in: the home page leads to the test accounts, and
 * signing in as one lands on its dashboard, with the sample games that
 * `bun run db:seed` made ready to open; signing out works as usual.
 */
import { execFileSync } from "node:child_process";

import { expect, test } from "@playwright/test";

import { testServiceEnv } from "../support/testEnv.ts";

test.beforeAll(() => {
  // The real command, against the same test database as the server.
  execFileSync("bun", ["run", "db:seed"], {
    env: { ...process.env, ...testServiceEnv() },
    stdio: "pipe",
    timeout: 120_000,
  });
});

test("sign in as a ready-made dev account, then sign out", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("banner").locator('a[href="/join"]')).toHaveCount(
    0,
  );
  await expect(page.getByRole("link", { name: "Join a game" })).toHaveAttribute(
    "href",
    "/join",
  );
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/dev-login\?callbackUrl=%2Fdashboard/);
  await expect(page.getByText("Development only.")).toBeVisible();
  await expect(page.getByText("bun run db:seed")).toBeVisible();

  await page.getByRole("button", { name: "Sign in as Dev Host 2" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByText("Signed in as Dev Host 2")).toBeVisible();

  await expect(
    page.getByRole("link", { name: "Open Sample · Category Grid: teams" }),
  ).toBeVisible();
  const open = page.getByRole("link", {
    name: "Open Sample · Ranked: Buzz in and keep answering",
  });
  // A click while the table is still hydrating can be dropped (as in
  // selectGameFromDashboard), so retry until the navigation starts.
  await expect(async () => {
    await open.click({ timeout: 5_000 });
    await page.waitForURL(/\/game\/[^/]+\/admin$/, { timeout: 5_000 });
  }).toPass({ timeout: 45_000 });
  await expect(
    page.getByText("Sample · Ranked: Buzz in and keep answering").first(),
  ).toBeVisible();

  await page.goto("/");
  await expect(
    page.getByRole("link", { name: "Go to my games" }),
  ).toHaveAttribute("href", "/dashboard");
  await page.getByRole("link", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dev-login/);
});
