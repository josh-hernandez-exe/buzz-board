/**
 * Development-only sign-in: ready-made accounts for testing hosting, co-hosting
 * and moderating without Discord or Google. Only imported by the `.dev` page
 * and route (dynamically) and by the dev seed in scripts/dev, so it never
 * reaches a production build. See devLoginGate.ts for every safeguard.
 */
import { randomBytes } from "node:crypto";

import { err, ok, type Result } from "neverthrow";

import { db } from "@/server/db";
import { hashToken } from "@/server/utils/tokenHash";

/** The email domain of dev accounts. `.invalid` can never receive mail. */
export const DEV_EMAIL_DOMAIN = "dev-login.buzz-board.invalid";

/**
 * `sampleGames`: the dev seed (`bun run db:seed`, scripts/dev/devSeed.ts)
 * gives the account a sample game of every format. Signing in never does.
 */
export const DEV_ACCOUNTS = [
  {
    key: "host",
    name: "Dev Host",
    note: "Creates and runs games. The dev seed gives it a sample game of every format.",
    sampleGames: true,
  },
  {
    key: "cohost",
    name: "Dev Co-host",
    note: "Invite it as a co-host from a game's Room tab.",
    sampleGames: false,
  },
  {
    key: "moderator",
    name: "Dev Moderator",
    note: "Invite it as a moderator from a game's Room tab.",
    sampleGames: false,
  },
  {
    key: "host2",
    name: "Dev Host 2",
    note: "A second host with games of its own. The dev seed gives it sample games too.",
    sampleGames: true,
  },
] as const;

export type DevAccount = (typeof DEV_ACCOUNTS)[number];
export type DevAccountKey = DevAccount["key"];

const SESSION_HOURS = 12;

/** The dev account's user, created the first time (sign-in or the dev seed). */
export function upsertDevUser(account: DevAccount) {
  const email = `${account.key}@${DEV_EMAIL_DOMAIN}`;
  return db.user.upsert({
    where: { email },
    update: {},
    create: { email, name: account.name },
  });
}

/**
 * Signs in as a dev account, creating it the first time: returns a new
 * database session, the same kind Discord or Google sign-in creates.
 */
export async function startDevSession(
  key: string,
): Promise<
  Result<{ sessionToken: string; expires: Date }, { kind: "unknownAccount" }>
> {
  const account = DEV_ACCOUNTS.find((a) => a.key === key);
  if (!account) return err({ kind: "unknownAccount" });
  const user = await upsertDevUser(account);
  const sessionToken = randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + SESSION_HOURS * 60 * 60 * 1000);
  await db.session.create({
    data: { sessionToken: hashToken(sessionToken), userId: user.id, expires },
  });
  return ok({ sessionToken, expires });
}
