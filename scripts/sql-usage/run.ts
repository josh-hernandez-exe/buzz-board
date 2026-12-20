import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import {
  DEFAULT_TEST_DATABASE_URL,
  DEFAULT_TEST_KV_URL,
} from "../../tests/support/testEnv";

const [command, ...args] = process.argv.slice(2);
const { values } = parseArgs({
  args,
  options: {
    players: { type: "string" },
    minutes: { type: "string" },
    messages: { type: "string" },
    instances: { type: "string" },
    chat: { type: "boolean" },
    projection: { type: "boolean" },
    used: { type: "string" },
    measured: { type: "string" },
    before: { type: "string" },
  },
});

function numberOption(
  name: string,
  raw: string,
  min: number,
  max = Number.MAX_SAFE_INTEGER,
) {
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error(`--${name} must be an integer from ${min} to ${max}`);
  }
  return n;
}

// Workload and coefficients: docs/operations.md, "SQL usage lab".
function plan() {
  const used = numberOption("used", values.used ?? "0", 0);
  let statements: number;
  if (values.measured !== undefined) {
    if (Object.keys(values).some((k) => k !== "measured" && k !== "used")) {
      throw new Error(
        "Use --measured with a whole-game count, not scenario options",
      );
    }
    statements = numberOption("measured", values.measured, 1);
  } else {
    const players = numberOption("players", values.players ?? "50", 5, 100);
    const minutes = numberOption("minutes", values.minutes ?? "60", 1, 1440);
    const instances = numberOption("instances", values.instances ?? "1", 1, 2);
    const messages = numberOption(
      "messages",
      values.messages ?? "0",
      0,
      1_000_000,
    );
    const chat =
      values.chat === true || values.projection === true || messages > 0;
    const changes = 13 * 16;
    const core =
      13145 +
      28 * (players - 50) +
      (instances - 1) * 12.65 * (changes + players);
    const chatCost = chat
      ? 19 * players +
        instances * (6 * (changes + messages) + 72 * minutes) +
        messages * (17 + 8 * players * (0.2 + 0.8 / 8))
      : 0;
    const projection = values.projection
      ? changes + players + 84 * minutes + 7 * 0.2 * messages
      : 0;
    statements = Math.ceil(core + chatCost + projection);
    console.log(
      JSON.stringify({
        players,
        minutes,
        instances,
        messages,
        chat: Boolean(chat),
        projection: Boolean(values.projection),
      }),
    );
  }
  console.log(
    `Planning estimate only: ${statements} top-level statements/game; ${used} operations already used. Holding back 20% of each monthly allowance.`,
  );
  for (const allowance of [200_000, 1_000_000]) {
    const available = Math.max(0, allowance * 0.8 - used);
    console.log(
      `${allowance} operations: ${Math.floor(available / statements)} whole games remaining`,
    );
  }
}

const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  NODE_ENV: "development",
} as const;
const compose = (...args: string[]) =>
  execFileSync(
    "docker",
    [
      "--host",
      "unix:///var/run/docker.sock",
      "compose",
      "--env-file",
      "/dev/null",
      "-p",
      "buzz-board-sql-usage",
      "-f",
      "docker-compose.test.yml",
      "-f",
      "scripts/sql-usage/compose.yml",
      ...args,
    ],
    { env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();

// Observe from a different database, so reading the meter never increments it.
const sql = (query: string) =>
  compose(
    "exec",
    "-T",
    "buzz-board-test-db",
    "psql",
    "-XAt",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    "postgres",
    "-d",
    "postgres",
    "-c",
    query,
  );
const redis = (...args: string[]) =>
  compose("exec", "-T", "buzz-board-test-redis", "redis-cli", "-e", ...args);

function reset() {
  sql("SELECT pg_stat_statements_reset()");
  if (redis("CONFIG", "RESETSTAT") !== "OK")
    throw new Error("Redis reset failed");
  console.log("SQL and Redis counters reset. Game data unchanged.");
}

function report() {
  const before =
    values.before === undefined
      ? undefined
      : numberOption("before", values.before, 0);
  const counts = sql(`
    WITH calls AS (
      SELECT toplevel, calls, queryid::text AS fingerprint,
             split_part(ltrim(query), ' ', 1) AS verb
      FROM pg_stat_statements
      WHERE dbid = (SELECT oid FROM pg_database WHERE datname = 'buzz_board_test')
    )
    SELECT json_build_object(
      'topLevel', coalesce(sum(calls) FILTER (WHERE toplevel), 0),
      'nested', coalesce(sum(calls) FILTER (WHERE NOT toplevel), 0),
      'delta', coalesce(sum(calls) FILTER (WHERE toplevel), 0) - ${before ?? "NULL"},
      'evictions', (SELECT dealloc FROM pg_stat_statements_info),
      'topQueries', (SELECT json_agg(q) FROM (
        SELECT fingerprint, CASE WHEN verb IN ('SELECT','INSERT','UPDATE','DELETE','BEGIN','COMMIT','ROLLBACK')
          THEN verb ELSE 'OTHER' END AS command, calls
        FROM calls WHERE toplevel ORDER BY calls DESC, fingerprint LIMIT 10
      ) q)
    ) FROM calls`);
  const info = redis("INFO", "commandstats");
  if (!info.includes("Commandstats"))
    throw new Error("Redis counters unavailable");
  const commands = Object.fromEntries(
    [...info.matchAll(/cmdstat_([^:]+):calls=(\d+)/g)]
      .filter(
        ([, key]) =>
          key !== "config|resetstat" && key !== "ping" && key !== "info",
      )
      .map(([, key, n]) => [String(key), Number(n)] as const),
  );
  console.log(`{"sql":${counts},"redis":${JSON.stringify(commands)}}`);
}

async function dev() {
  // Next automatically loads .env files. Give it a clean project root, not just
  // a different DATABASE_URL. Restart the lab to snapshot new edits.
  const dir = mkdtempSync(join(tmpdir(), "buzz-board-sql-"));
  const origin = "http://127.0.0.1:3390";
  const local = {
    ...env,
    DATABASE_URL: DEFAULT_TEST_DATABASE_URL,
    DEV_DATABASE_URL: DEFAULT_TEST_DATABASE_URL,
    KV_URL: DEFAULT_TEST_KV_URL,
    NEXTAUTH_URL: origin,
    NEXT_PUBLIC_QRCODE_BASE_URL: origin,
    AUTH_SECRET: randomUUID(),
    AUTH_TRUST_HOST: "true",
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_FONT_GOOGLE_MOCKED_RESPONSES: resolve("scripts/sql-usage/fonts.cjs"),
    CHECKPOINT_DISABLE: "1",
  };
  try {
    symlinkSync(resolve("node_modules"), join(dir, "node_modules"), "dir");
    for (const file of [
      "src",
      "prisma",
      "public",
      "scripts/dev",
      "package.json",
      "tsconfig.json",
      "next.config.js",
      "postcss.config.js",
      "tailwind.config.js",
      "prisma.config.ts",
    ]) {
      cpSync(file, join(dir, file), { recursive: true });
    }
    compose("up", "--detach", "--wait");
    for (const [service, port, expected] of [
      ["buzz-board-test-db", "5432", "127.0.0.1:55432"],
      ["buzz-board-test-redis", "6379", "127.0.0.1:56379"],
    ] as const) {
      if (compose("port", service, port) !== expected)
        throw new Error("Unexpected Docker binding");
    }
    sql("CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
    for (const args of [["generate"], ["migrate", "deploy"]]) {
      execFileSync("node", ["node_modules/prisma/build/index.js", ...args], {
        cwd: dir,
        env: local,
        stdio: "inherit",
      });
    }
    execFileSync("bun", ["--no-env-file", "scripts/dev/seed.ts"], {
      cwd: dir,
      env: local,
      stdio: "inherit",
    });
    reset();
    console.log(
      `Local SQL lab: ${origin}/dev-login. Stop with Ctrl-C, then run down.`,
    );
    const app = spawn(
      "node",
      [
        "node_modules/next/dist/bin/next",
        "dev",
        "--webpack",
        "-H",
        "127.0.0.1",
        "-p",
        "3390",
      ],
      { cwd: dir, env: { ...local, DEV_LOGIN: "1" }, stdio: "inherit" },
    );
    const stop = () => app.kill("SIGTERM");
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    process.exitCode = await new Promise<number>((done, fail) => {
      app.once("error", fail);
      app.once("exit", (code, signal) =>
        done(code ?? (signal === "SIGTERM" ? 0 : 1)),
      );
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (
  process.env.VERCEL !== undefined ||
  process.env.VERCEL_ENV !== undefined ||
  process.env.CI ||
  process.env.NODE_ENV === "production"
) {
  throw new Error(
    "SQL usage lab is local only; refused a hosted, CI or production environment",
  );
}
if (command === "plan" && values.before === undefined) {
  plan();
} else {
  if (
    !command ||
    !["dev", "down", "reset", "report"].includes(command) ||
    Object.keys(values).some((k) => command !== "report" || k !== "before")
  ) {
    throw new Error(
      "Use dev, reset, report [--before N], down or plan [--players N --messages N --minutes N --instances N --chat --projection --used N | --measured N --used N]",
    );
  }
  if (
    [
      "DATABASE_URL",
      "DATABASE_URL_POOLED",
      "DEV_DATABASE_URL",
      "SHADOW_DATABASE_URL",
      "TEST_DATABASE_URL",
      "KV_URL",
      "TEST_KV_URL",
    ].some((k) => process.env[k])
  ) {
    throw new Error(
      "Unset database and Redis variables and start Bun with --no-env-file",
    );
  }
  const db = new URL(DEFAULT_TEST_DATABASE_URL);
  const kv = new URL(DEFAULT_TEST_KV_URL);
  if (
    db.host !== "127.0.0.1:55432" ||
    db.protocol !== "postgresql:" ||
    db.search ||
    db.pathname !== "/buzz_board_test" ||
    kv.host !== "127.0.0.1:56379" ||
    kv.protocol !== "redis:" ||
    kv.search ||
    kv.pathname !== "/0"
  ) {
    throw new Error("Unexpected disposable service configuration");
  }
  console.error(`DATABASE_URL ${db.host}  KV_URL ${kv.host}`);
  if (command === "dev") await dev();
  if (command === "reset") reset();
  if (command === "report") report();
  if (command === "down") compose("down", "--volumes");
}
