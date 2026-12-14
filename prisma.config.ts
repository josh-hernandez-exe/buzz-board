import { config } from "dotenv";
import { expand } from "dotenv-expand";
import { defineConfig } from "prisma/config";

// Prisma 7's CLI no longer reads `.env` itself. Load it the way Prisma 6 did:
// only `.env` (never `.env.production`), `${VAR}` references expanded
// (`.env.example` builds DATABASE_URL that way), and variables already set in
// the environment (CI, `bun --env-file`) win. A missing `.env` is fine.
// dotenv-expand is pinned below 1000.0.0, which also runs `$(command)` values.
expand(config({ quiet: true }));

// Prisma is pinned to 7.x on purpose (see docs/database.md), so the CLI's
// "major update available" box for the 8.0 release candidates is noise.
process.env.PRISMA_HIDE_UPDATE_MESSAGE ??= "1";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    // Development only, and only on `prisma db seed` (`bun run db:seed` is the
    // same): Prisma 7 never seeds during migrate deploy, dev or reset. The
    // script refuses production and non-local databases (scripts/dev/seedGuard.ts).
    seed: "bun run scripts/dev/seed.ts",
  },
  datasource: {
    // Not `env("DATABASE_URL")`: that throws when the variable is unset, and
    // `prisma generate` (run on install) must work without a database.
    url: process.env.DEV_DATABASE_URL ?? process.env.DATABASE_URL,
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
