import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";

import { PrismaPg } from "@prisma/adapter-pg";
import { err, ok, type Result } from "neverthrow";
import pg, { type PoolConfig } from "pg";

/**
 * Prisma 7 talks to PostgreSQL through the `pg` driver, whose pool defaults
 * differ from Prisma 6's built-in pool (10 connections, wait forever for one,
 * close idle ones after 10 s) and which ignores Prisma 6's URL parameters.
 * This keeps Prisma 6's behaviour and still reads those parameters, so
 * existing `DATABASE_URL`s keep working unchanged.
 */
export const POOL_DEFAULTS = {
  /** Prisma 6: `connection_limit` = physical cores × 2 + 1. */
  connectionsPerCore: 2,
  /** Prisma 6: `pool_timeout` = 10 s to get a connection, then an error. */
  poolTimeoutSeconds: 10,
  /**
   * Prisma 6: idle connections live 300 s. pg's 10 s would close the pool
   * between buzzer windows and reconnect at the start of every burst.
   */
  idleTimeoutMillis: 300_000,
} as const;

/** Prisma 6 URL parameters that pg doesn't understand. */
const PRISMA_URL_PARAMS = [
  "connection_limit",
  "pool_timeout",
  "pgbouncer",
  "schema",
] as const;

/**
 * pg treats these as `verify-full` today and prints a security warning on
 * every start until it is told so explicitly.
 */
const VERIFY_FULL_ALIASES = new Set(["prefer", "require", "verify-ca"]);

export type PgAdapterConfig = {
  pool: PoolConfig;
  /** `?schema=`: Prisma 6 put the app's tables in that schema. */
  schema: string | undefined;
  /** Prepared statements are reused unless `?pgbouncer=true`. */
  cacheStatements: boolean;
};

function wholeNumber(
  url: URL,
  name: string,
  { min }: { min: number },
): Result<number | undefined, Error> {
  const raw = url.searchParams.get(name);
  if (raw === null) return ok(undefined);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    return err(
      new Error(`DATABASE_URL ${name} must be a whole number >= ${min}`),
    );
  }
  return ok(value);
}

function readCpuinfo(): string | null {
  try {
    return readFileSync("/proc/cpuinfo", "utf8");
  } catch {
    return null;
  }
}

/**
 * Physical CPU cores, counted as Prisma 6's engine counted them for its pool
 * (Rust's `num_cpus::get_physical`): the `cpu cores` of each `physical id` in
 * /proc/cpuinfo, whatever CPUs the process is pinned to. So the pool is the
 * same size as before on every host. Where /proc/cpuinfo has no such fields
 * (macOS, most ARM machines) it is the CPUs the process may use.
 */
export function physicalCores(cpuinfo: string | null = readCpuinfo()): number {
  const coresByPackage = new Map<string, number>();
  let packageId: string | undefined;
  let cores: number | undefined;
  for (const line of cpuinfo?.split("\n") ?? []) {
    const [key, value] = line.split(":").map((part) => part.trim());
    if (key === "physical id") packageId = value;
    else if (key === "cpu cores") cores = Number(value);
    else continue;
    if (packageId !== undefined && cores !== undefined) {
      if (!Number.isInteger(cores) || cores < 1) break;
      coresByPackage.set(packageId, cores);
      packageId = undefined;
      cores = undefined;
    }
  }
  let total = 0;
  for (const count of coresByPackage.values()) total += count;
  return total > 0 ? total : availableParallelism();
}

/** Turns a Prisma 6 style `DATABASE_URL` into pg pool settings. */
export function pgAdapterConfig(
  databaseUrl: string,
  cores: number = physicalCores(),
): Result<PgAdapterConfig, Error> {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    return err(new Error("DATABASE_URL is not a valid URL"));
  }
  return wholeNumber(url, "connection_limit", { min: 1 }).andThen((limit) =>
    wholeNumber(url, "pool_timeout", { min: 0 }).map((poolTimeout) => {
      const schema = url.searchParams.get("schema") ?? undefined;
      const cacheStatements = url.searchParams.get("pgbouncer") !== "true";
      for (const name of PRISMA_URL_PARAMS) url.searchParams.delete(name);
      const sslmode = url.searchParams.get("sslmode");
      if (sslmode && VERIFY_FULL_ALIASES.has(sslmode)) {
        url.searchParams.set("sslmode", "verify-full");
      }
      return {
        pool: {
          connectionString: url.toString(),
          max: limit ?? cores * POOL_DEFAULTS.connectionsPerCore + 1,
          // 0 waits forever, as `pool_timeout=0` did.
          connectionTimeoutMillis:
            (poolTimeout ?? POOL_DEFAULTS.poolTimeoutSeconds) * 1000,
          idleTimeoutMillis: POOL_DEFAULTS.idleTimeoutMillis,
        },
        schema,
        cacheStatements,
      };
    }),
  );
}

/**
 * Names already worked out, by SQL text. Hashing runs on the event loop for
 * every query, and a game repeats the same few dozen statements; past the cap
 * names are still hashed, just not remembered.
 */
const statementNames = new Map<string, string>();
export const STATEMENT_NAME_MEMO_SIZE = 1_000;

/**
 * Names each parameterised statement after its SQL so PostgreSQL parses and
 * plans it once per connection, as Prisma 6 did, instead of on every query.
 * Statements without parameters get `""`, pg's unnamed statement: pg then
 * sends them as simple queries, which is what `BEGIN`/`COMMIT` and
 * multi-statement raw SQL need.
 */
export function statementName({
  sql,
  args,
}: {
  sql: string;
  args: readonly unknown[];
}): string {
  if (args.length === 0) return "";
  let name = statementNames.get(sql);
  if (name === undefined) {
    name = `prisma_${createHash("sha1").update(sql).digest("base64url")}`;
    if (statementNames.size < STATEMENT_NAME_MEMO_SIZE) {
      statementNames.set(sql, name);
    }
  }
  return name;
}

type AnyQuery = (...args: unknown[]) => unknown;

/**
 * A pg connection that runs one query at a time, as pg 9 will require.
 *
 * Inside an interactive transaction Prisma 7 sometimes sends a query while
 * the transaction's connection is still running another: the relations of an
 * `include`, a `findUnique` beside other `tx` calls in one `Promise.all`, and
 * the ROLLBACK of a timed-out transaction (prisma/orm#31409). pg 8 queues the
 * extra query itself and warns that pg 9 will refuse it. This queues it here
 * instead, in the same order, so the results are unchanged.
 *
 * Callback and streaming queries pass straight through: pg's pool uses them
 * for `pool.query`, which has its connection to itself.
 */
export class SerialClient extends pg.Client {
  #tail: Promise<unknown> = Promise.resolve();

  // Restating pg's overloads would add nothing: every form is forwarded as is.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override query(...args: unknown[]): any {
    const query = super.query.bind(this) as AnyQuery;
    const first = args[0] as { submit?: unknown } | null | undefined;
    if (
      typeof args.at(-1) === "function" ||
      typeof first?.submit === "function"
    ) {
      return query(...args);
    }
    const run = () => query(...args);
    const result = this.#tail.then(run, run);
    this.#tail = result.catch(() => undefined);
    return result;
  }
}

/** The driver adapter for a `PrismaClient`. Throws on an invalid URL. */
export function pgAdapter(databaseUrl: string): PrismaPg {
  return pgAdapterConfig(databaseUrl).match(
    ({ pool, schema, cacheStatements }) =>
      new PrismaPg(
        { ...pool, Client: SerialClient },
        {
          schema,
          statementNameGenerator: cacheStatements ? statementName : undefined,
        },
      ),
    (error) => {
      throw error;
    },
  );
}
