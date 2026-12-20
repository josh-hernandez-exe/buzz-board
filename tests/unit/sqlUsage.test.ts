import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

function lab(args: string[], extra: Record<string, string> = {}) {
  return spawnSync(
    "bun",
    ["--no-env-file", "scripts/sql-usage/run.ts", ...args],
    {
      encoding: "utf8",
      env: { PATH: process.env.PATH, NODE_ENV: "test", ...extra },
    },
  );
}

function estimate(...args: string[]) {
  const run = lab(["plan", ...args]);
  expect(run.status).toBe(0);
  return Number(/(\d+) top-level statements/.exec(run.stdout)?.[1]);
}

describe("local SQL usage lab", () => {
  it.each([
    ["VERCEL", "1"],
    ["VERCEL_ENV", "preview"],
    ["CI", "true"],
    ["NODE_ENV", "production"],
  ])("refuses %s=%s before invoking Docker", (key, value) => {
    const run = lab(["report"], { [key]: value });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("SQL usage lab is local only");
  });

  it.each([
    "DATABASE_URL",
    "DATABASE_URL_POOLED",
    "DEV_DATABASE_URL",
    "SHADOW_DATABASE_URL",
    "TEST_DATABASE_URL",
    "KV_URL",
    "TEST_KV_URL",
  ])("rejects an inherited %s without logging it", (key) => {
    const run = lab(["report"], { [key]: "example.invalid" });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("Unset database and Redis variables");
    expect(run.stderr).not.toContain("example.invalid");
  });

  it("subtracts shared usage after reserving headroom, never projecting partial or negative games", () => {
    const run = lab(["plan", "--measured", "30000", "--used", "170000"]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("200000 operations: 0 whole games");
    expect(run.stdout).toContain("1000000 operations: 21 whole games");
  });

  it("distinguishes idle chat from no chat and charges for the extra hour only when open", () => {
    expect(estimate("--minutes", "120")).toBe(estimate());
    expect(estimate("--chat", "--minutes", "120") - estimate("--chat")).toBe(
      720,
    );
  });

  it("models the audience of a send, including Everyone-only games and on-demand readers", () => {
    const chat = (...args: string[]) => estimate("--messages", "50", ...args);
    const normal = chat();
    expect(chat("--teams", "0")).toBeGreaterThan(normal);
    expect(chat("--readers", "10")).toBeLessThan(normal);
    expect(chat("--projection")).toBeGreaterThan(normal);
    expect(chat("--instances", "2")).toBeGreaterThan(normal);
  });

  it.each([
    ["--players", "101"],
    ["--players", "10", "--readers", "11"],
    ["--teams", "9"],
    ["--measured", "0"],
    ["--measured", "42", "--chat"],
  ])(
    "rejects unsupported or ambiguous scenarios starting with %s",
    (...args) => {
      expect(lab(["plan", ...args]).status).not.toBe(0);
    },
  );
});
