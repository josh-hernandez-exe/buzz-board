import { TRPCError } from "@trpc/server";

import { takeRateLimit, type RateLimitName } from "@/server/utils/rateLimit";

/**
 * Counts one attempt against `name` and throws TOO_MANY_REQUESTS once the
 * limit is passed. `key` is a client address, or `account:<userId>` for
 * procedures that need a signed-in account.
 */
export async function enforceRateLimit(
  name: RateLimitName,
  key: string,
  subject: "network" | "account" = "network",
) {
  const { allowed, retryAfterSeconds } = await takeRateLimit(name, key);
  if (!allowed) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: `Too many attempts from this ${subject}. Wait ${retryAfterSeconds} seconds and try again.`,
    });
  }
}
