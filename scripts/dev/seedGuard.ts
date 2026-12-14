/**
 * Where the development seed (seed.ts) may write. It makes accounts and
 * games, so it refuses anything that could be a deployed database. Each check
 * is enough on its own:
 * 1. NODE_ENV is "production", or VERCEL is set (every Vercel build and
 *    function has it).
 * 2. The database the app would use (DEV_DATABASE_URL, else DATABASE_URL, as
 *    in src/server/db/index.ts) isn't plain PostgreSQL on this machine or a
 *    Docker Compose service. Hosted databases (Neon, Prisma Postgres, RDS
 *    and the like) always have a dotted host name or a prisma:// URL.
 * Nothing here connects to anything: seed.ts checks before it loads the
 * database client.
 */
import { err, ok, type Result } from "neverthrow";

export type SeedEnv = {
  NODE_ENV?: string;
  VERCEL?: string;
  DATABASE_URL?: string;
  DEV_DATABASE_URL?: string;
};

const LOOPBACK = /^(localhost|::1|\[::1\]|127(\.\d{1,3}){3})$/;

/**
 * Loopback, a Unix socket directory, or a single-label name such as
 * `buzz-board-db` (a Docker Compose service, see .env.example).
 */
function isLocalHost(host: string): boolean {
  return LOOPBACK.test(host) || host.startsWith("/") || /^[\w-]+$/.test(host);
}

/** Returns the database the seed would write to, or why it refuses. */
export function checkSeedTarget(
  env: SeedEnv,
): Result<{ host: string; database: string }, string> {
  if (env.NODE_ENV === "production") return err("NODE_ENV is production");
  if (env.VERCEL) return err("this is a Vercel environment (VERCEL is set)");

  // Empty means unset, as in src/env.js (emptyStringAsUndefined).
  const set = (value: string | undefined) => (value === "" ? undefined : value);
  const raw = set(env.DEV_DATABASE_URL) ?? set(env.DATABASE_URL);
  if (!raw) return err("neither DEV_DATABASE_URL nor DATABASE_URL is set");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return err("the database URL isn't a valid URL");
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    return err(`"${url.protocol}" databases are never local`);
  }
  // pg lets `?host=` override the host in the URL, so both must be local.
  const override = url.searchParams.get("host") ?? "";
  const hosts = [url.hostname, override].filter((host) => host !== "");
  if (hosts.length === 0) return err("the database URL has no host");
  const remote = hosts.find((host) => !isLocalHost(host));
  if (remote) return err(`the database host "${remote}" isn't local`);
  return ok({
    host: hosts.at(-1)!,
    database: decodeURIComponent(url.pathname.replace(/^\//, "")),
  });
}
