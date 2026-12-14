import { expect, test } from "@playwright/test";

test("the theme button shows the active palette and remembers a manual toggle", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const dark = page.getByRole("button", {
    name: /Dark mode.*Switch to light mode/,
  });
  const light = page.getByRole("button", {
    name: /Light mode.*Switch to dark mode/,
  });
  await expect(dark).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Menu" })).toBeInViewport({
    ratio: 1,
  });
  await expect(
    page.getByRole("link", { name: "Sign in", exact: true }),
  ).toBeInViewport({ ratio: 1 });

  await page.emulateMedia({ colorScheme: "light" });
  await expect(light).toBeVisible();
  await light.press("Enter");
  await expect(dark).toBeVisible();
  await page.reload();
  await expect(dark).toBeVisible();
  await dark.click();
  await expect(light).toBeVisible();
});
