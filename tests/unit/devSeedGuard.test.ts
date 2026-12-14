/**
 * The dev seed's guard (scripts/dev/seedGuard.ts): it writes only to a local
 * development database, never in production or on Vercel.
 */
import { describe, expect, it } from "vitest";

import { checkSeedTarget } from "../../scripts/dev/seedGuard";

const LOCAL = "postgresql://postgres:secret@localhost:5432/buzz-board";
const refusal = (env: Parameters<typeof checkSeedTarget>[0]) =>
  checkSeedTarget(env)._unsafeUnwrapErr();

describe("checkSeedTarget", () => {
  it.each([
    [LOCAL, "localhost", "buzz-board"],
    [
      "postgres://u:p@127.0.0.1:55432/buzz_board_test",
      "127.0.0.1",
      "buzz_board_test",
    ],
    ["postgresql://u:p@[::1]:5432/db", "[::1]", "db"],
    // A Docker Compose service, as in .env.example.
    ["postgresql://u:p@buzz-board-db:5432/db", "buzz-board-db", "db"],
    [
      "postgresql://u@localhost/db?host=/var/run/postgresql",
      "/var/run/postgresql",
      "db",
    ],
  ])("allows %s", (url, host, database) => {
    expect(checkSeedTarget({ DATABASE_URL: url })._unsafeUnwrap()).toEqual({
      host,
      database,
    });
  });

  it("never runs in production or on Vercel, whatever the database", () => {
    expect(refusal({ NODE_ENV: "production", DATABASE_URL: LOCAL })).toBe(
      "NODE_ENV is production",
    );
    expect(refusal({ VERCEL: "1", DATABASE_URL: LOCAL })).toMatch(/Vercel/);
  });

  it.each([
    [
      "postgresql://u:p@ep-cool-123.us-east-2.aws.neon.tech/neondb",
      /isn't local/,
    ],
    ["postgresql://u:p@localhost.example.com/db", /isn't local/],
    ["postgresql://u:p@127.0.0.1.nip.io/db", /isn't local/],
    [
      "postgresql://u:p@localhost/db?host=db.example.com",
      /"db.example.com" isn't local/,
    ],
    ["prisma+postgres://accelerate.prisma-data.net/?api_key=x", /never local/],
    ["mysql://u:p@localhost/db", /never local/],
    ["not a url", /valid URL/],
  ])("refuses %s", (url, reason) => {
    expect(refusal({ DATABASE_URL: url })).toMatch(reason);
  });

  it("checks the database the app uses: DEV_DATABASE_URL first, empty means unset", () => {
    expect(
      refusal({
        DATABASE_URL: LOCAL,
        DEV_DATABASE_URL: "postgresql://u:p@prod.example.com/db",
      }),
    ).toMatch(/"prod.example.com"/);
    expect(
      checkSeedTarget({
        DATABASE_URL: "postgresql://u:p@prod.example.com/db",
        DEV_DATABASE_URL: LOCAL,
      }).isOk(),
    ).toBe(true);
    expect(
      checkSeedTarget({ DATABASE_URL: LOCAL, DEV_DATABASE_URL: "" }).isOk(),
    ).toBe(true);
    expect(refusal({})).toMatch(/is set/);
  });
});
