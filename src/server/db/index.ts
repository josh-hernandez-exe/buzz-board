import { env } from "@/env";
import { PrismaClient } from "@/generated/prisma/client";
import { pgAdapter } from "@/server/db/adapter";

const databaseUrl = env.DEV_DATABASE_URL ?? env.DATABASE_URL;
const log: ("query" | "error" | "warn")[] =
  env.NODE_ENV === "development" ? ["query", "error", "warn"] : ["error"];

// One client per process. Vercel's Prisma Postgres integration provides an
// Accelerate URL, while self-hosted and test databases provide PostgreSQL URLs.
const createPrismaClient = () =>
  databaseUrl.startsWith("prisma+postgres:")
    ? new PrismaClient({ accelerateUrl: databaseUrl, log })
    : new PrismaClient({ adapter: pgAdapter(databaseUrl), log });

const globalForPrisma = globalThis as unknown as {
  prisma: ReturnType<typeof createPrismaClient> | undefined;
};

export const db = globalForPrisma.prisma ?? createPrismaClient();

if (env.NODE_ENV !== "production") globalForPrisma.prisma = db;
