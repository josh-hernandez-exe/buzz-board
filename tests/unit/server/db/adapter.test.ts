import { availableParallelism } from "node:os";

import { describe, expect, it } from "vitest";

import {
  pgAdapterConfig,
  physicalCores,
  STATEMENT_NAME_MEMO_SIZE,
  statementName,
} from "@/server/db/adapter";

const BASE = "postgresql://app:secret@db.example.com:5432/buzz";

function config(url: string, cores = 4) {
  return pgAdapterConfig(url, cores)._unsafeUnwrap();
}

describe("pgAdapterConfig", () => {
  it("defaults to Prisma 6's pool: physical cores x 2 + 1, 10 s wait, 300 s idle", () => {
    expect(config(BASE)).toEqual({
      pool: {
        connectionString: BASE,
        max: 9,
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: 300_000,
      },
      schema: undefined,
      cacheStatements: true,
    });
  });

  it("reads Prisma 6 URL parameters and removes them from the pg URL", () => {
    const result = config(
      `${BASE}?connection_limit=3&pool_timeout=0&schema=tenant&application_name=web`,
    );
    expect(result.pool).toMatchObject({
      connectionString: `${BASE}?application_name=web`,
      max: 3,
      connectionTimeoutMillis: 0,
    });
    expect(result.schema).toBe("tenant");
  });

  it("stops caching statements behind PgBouncer", () => {
    const result = config(`${BASE}?pgbouncer=true`);
    expect(result.cacheStatements).toBe(false);
    expect(result.pool.connectionString).toBe(BASE);
  });

  it.each(["prefer", "require", "verify-ca"])(
    "keeps sslmode=%s on pg's current verify-full behaviour",
    (mode) => {
      expect(config(`${BASE}?sslmode=${mode}`).pool.connectionString).toBe(
        `${BASE}?sslmode=verify-full`,
      );
    },
  );

  it("leaves other sslmodes alone", () => {
    expect(config(`${BASE}?sslmode=disable`).pool.connectionString).toBe(
      `${BASE}?sslmode=disable`,
    );
  });

  it.each([
    ["connection_limit=0", "connection_limit"],
    ["connection_limit=2.5", "connection_limit"],
    ["pool_timeout=-1", "pool_timeout"],
    ["pool_timeout=soon", "pool_timeout"],
  ])("rejects %s", (query, name) => {
    const result = pgAdapterConfig(`${BASE}?${query}`, 4);
    expect(result._unsafeUnwrapErr().message).toContain(name);
  });

  it("rejects a URL that does not parse", () => {
    expect(pgAdapterConfig("not a url", 4).isErr()).toBe(true);
  });
});

function cpuinfo(...processors: { physicalId: number; cpuCores: number }[]) {
  return processors
    .map(
      ({ physicalId, cpuCores }, i) =>
        `processor\t: ${i}\nmodel name\t: AMD EPYC 7763 64-Core Processor\nphysical id\t: ${physicalId}\nsiblings\t: 4\ncpu cores\t: ${cpuCores}\nflags\t\t: fpu vme\n`,
    )
    .join("\n");
}

describe("physicalCores", () => {
  it("counts cores, not hyper-threads, as Prisma 6 did", () => {
    const fourThreadsOnTwoCores = cpuinfo(
      ...Array.from({ length: 4 }, () => ({ physicalId: 0, cpuCores: 2 })),
    );
    expect(physicalCores(fourThreadsOnTwoCores)).toBe(2);
  });

  it("adds up the cores of every physical package", () => {
    expect(
      physicalCores(
        cpuinfo(
          { physicalId: 0, cpuCores: 8 },
          { physicalId: 0, cpuCores: 8 },
          { physicalId: 1, cpuCores: 8 },
          { physicalId: 1, cpuCores: 8 },
        ),
      ),
    ).toBe(16);
  });

  it.each([
    ["no /proc/cpuinfo", null],
    ["no topology fields", "processor\t: 0\nBogoMIPS\t: 50.00\n"],
    ["an unreadable core count", cpuinfo({ physicalId: 0, cpuCores: NaN })],
  ])("uses the CPUs this process may use with %s", (_, info) => {
    expect(physicalCores(info)).toBe(availableParallelism());
  });
});

describe("statementName", () => {
  it("names parameterised statements by their SQL", () => {
    const sql = 'SELECT * FROM "Game" WHERE id = $1';
    const name = statementName({ sql, args: ["a"] });
    expect(name).toMatch(/^prisma_[\w-]{27}$/);
    expect(statementName({ sql, args: ["b"] })).toBe(name);
    expect(statementName({ sql: `${sql} LIMIT 1`, args: ["a"] })).not.toBe(
      name,
    );
  });

  it("leaves statements without parameters unnamed", () => {
    expect(statementName({ sql: "BEGIN", args: [] })).toBe("");
  });

  it("names statements the same way once the memo is full", () => {
    const early = statementName({ sql: "SELECT $1::int AS early", args: [1] });
    for (let i = 0; i <= STATEMENT_NAME_MEMO_SIZE; i++) {
      statementName({ sql: `SELECT $1::int AS c${i}`, args: [i] });
    }
    const sql = "SELECT $1::int AS late";
    const late = statementName({ sql, args: [1] });
    expect(late).toMatch(/^prisma_[\w-]{27}$/);
    expect(statementName({ sql, args: [2] })).toBe(late);
    expect(late).not.toBe(early);
    expect(statementName({ sql: "SELECT $1::int AS early", args: [3] })).toBe(
      early,
    );
  });
});
