/**
 * `bun run db:seed [--fresh]` (or `bunx prisma db seed [-- --fresh]`): seeds
 * a local development database with the dev sign-in accounts and their sample
 * games (devSeed.ts). Never part of a build or deploy: Prisma only runs it
 * for `prisma db seed`, not for `migrate deploy`, `migrate dev` or
 * `migrate reset`. It refuses production and non-local databases
 * (seedGuard.ts) before it loads the database client.
 */
import { parseArgs } from "node:util";

import { checkSeedTarget } from "./seedGuard";

const { values } = parseArgs({
  options: { fresh: { type: "boolean", default: false } },
});

const target = checkSeedTarget(process.env);
if (target.isErr()) {
  console.error(
    `db:seed refused: ${target.error}. The dev seed only writes to a local development database.`,
  );
  process.exit(1);
}
console.log(
  `Seeding ${target.value.database} on ${target.value.host}${values.fresh ? " (fresh sample games)" : ""}`,
);

// Only after the check: in "development" the database client logs every query
// (src/server/db/index.ts), hundreds of lines for one seed. Nothing else the
// seed runs reads NODE_ENV.
Object.assign(process.env, { NODE_ENV: "test" });
const { seedDevDatabase } = await import("./devSeed");
const { db } = await import("@/server/db");

const result = await seedDevDatabase({ fresh: values.fresh });
await db.$disconnect();
result.match(
  (report) => {
    for (const row of report) {
      console.log(
        row.sampleGames === 0
          ? `${row.account}: account ready`
          : `${row.account}: ${row.sampleGames} sample games (${row.created} created, ${row.replaced} replaced)`,
      );
    }
    console.log("Sign in on /dev-login (DEV_LOGIN=1) to use them.");
    // The live-update publisher keeps a Redis connection open.
    process.exit(0);
  },
  (error) => {
    console.error("db:seed failed:", error);
    process.exit(1);
  },
);
