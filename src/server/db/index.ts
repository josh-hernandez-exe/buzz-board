import { env } from "@/env";
import { PrismaClient } from "@/generated/prisma/client";
import { pgAdapter } from "@/server/db/adapter";

// One client, and so one connection pool, per process: see adapter.ts for
// the pool's size and timeouts.
const createPrismaClient = () =>
  new PrismaClient({
    adapter: pgAdapter(env.DATABASE_URL),
    log:
      env.NODE_ENV === "development" ? ["query", "error", "warn"] : ["error"],
  });

const globalForPrisma = globalThis as unknown as {
  prisma: ReturnType<typeof createPrismaClient> | undefined;
};

export const db = globalForPrisma.prisma ?? createPrismaClient();

if (env.NODE_ENV !== "production") globalForPrisma.prisma = db;
