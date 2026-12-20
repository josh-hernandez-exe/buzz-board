import { createClient } from "redis";

import { redisClientName } from "@/server/live/gameChangeBus";

import { env } from "@/env";
import { logger } from "@/logger";

type RedisClient = ReturnType<typeof createClient>;

/**
 * Limits per client address, except where noted (signed-in procedures are
 * keyed by account). Joining is generous because a whole event can share one
 * network address (an office or venue Wi-Fi): 60 people joining at once must
 * never be blocked. Guessing codes is limited much harder.
 */
export const RATE_LIMITS = {
  /** Join and resume attempts from one address, and `public.resumeLinked` per account. */
  join: { limit: 300, windowSeconds: 60 },
  /** Join attempts with a code that matches no game. */
  unknownCode: { limit: 30, windowSeconds: 300 },
  /**
   * Link redemptions: recovery links from one address
   * (`public.redeemRecovery`), staff invitations per account (`invite.accept`).
   */
  redeemLink: { limit: 30, windowSeconds: 600 },
  /** Quiz answer saves by one player (keyed by player, not address). */
  teamAnswer: { limit: 60, windowSeconds: 60 },
} as const;
export type RateLimitName = keyof typeof RATE_LIMITS;

let client: RedisClient | undefined;
/** Set once the first connection succeeds; later outages aren't waited on. */
let everReady = false;

function redis(): RedisClient {
  if (!client) {
    client = createClient({
      url: env.KV_URL,
      name: redisClientName("rate-limit"),
      // Fail fast while Redis is down; limits then allow the request.
      disableOfflineQueue: true,
      socket: {
        connectTimeout: 2_000,
        reconnectStrategy: (retries) => Math.min(250 * 2 ** retries, 5_000),
      },
    });
    client.on("error", (error) =>
      logger.warn("Redis rate-limit client error", String(error)),
    );
    client.on("ready", () => (everReady = true));
    client
      .connect()
      .catch((error) => logger.warn("Redis rate-limit connect failed", error));
  }
  return client;
}

/**
 * The client, waiting (at most `waitMs`) for its first connection. Connecting
 * happens on first use, so without this the first check after every server
 * start saw "not ready": chat refused the first message, joins skipped the
 * limit. After that, an outage is reported at once rather than waited on.
 */
async function readyRedis(waitMs = 1_000): Promise<RedisClient> {
  const connection = redis();
  if (connection.isReady || everReady) return connection;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    new Promise<void>((resolve) => connection.once("ready", () => resolve())),
    new Promise<void>((resolve) => (timer = setTimeout(resolve, waitMs))),
  ]);
  clearTimeout(timer);
  return connection;
}
/** The address a request came from, as reported by the proxy in front. */
export function clientAddress(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded ?? headers.get("x-real-ip")?.trim() ?? "unknown";
}

/**
 * Counts one attempt and reports whether it is within the limit. If Redis is
 * unavailable the attempt is allowed: limits protect against abuse, they must
 * not stop a game.
 */
export async function takeRateLimit(
  name: RateLimitName,
  key: string,
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const { limit, windowSeconds } = RATE_LIMITS[name];
  const redisKey = `buzz-board:rate:${name}:${key}`;
  try {
    const connection = await readyRedis();
    if (!connection.isReady) return { allowed: true, retryAfterSeconds: 0 };
    const count = await connection.incr(redisKey);
    // Only the first attempt starts the window. (EXPIRE ... NX would need
    // Redis 7, which KeyDB does not support.)
    if (count === 1) await connection.expire(redisKey, windowSeconds);
    if (count <= limit) return { allowed: true, retryAfterSeconds: 0 };
    let ttl = await connection.ttl(redisKey);
    if (ttl < 0) {
      // The expiry was lost (for example a crash between INCR and EXPIRE);
      // never let a key block forever.
      await connection.expire(redisKey, windowSeconds);
      ttl = windowSeconds;
    }
    return { allowed: false, retryAfterSeconds: ttl };
  } catch (error) {
    logger.warn(`Rate limit ${name} unavailable; allowing`, String(error));
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

export type ChatAllowance =
  | { allowed: true }
  | { allowed: false; reason: "tooFast"; retryAfterSeconds: number }
  | { allowed: false; reason: "gameBusy" }
  | { allowed: false; reason: "unavailable" };

// Preserve the existing window keys across deploys. Increment and first expiry
// are atomic, including for simultaneous sends on different app instances.
const CHAT_WINDOW = `
  local function count(key, seconds)
    local n = redis.call('INCR', key)
    if n == 1 then redis.call('EXPIRE', key, seconds) end
    return n
  end
  local burst = count(KEYS[1], ARGV[1])
  local minute = count(KEYS[2], 60)
  local game = count(KEYS[3], 2)
  if game > tonumber(ARGV[4]) then return -1 end
  local function retry(key, seconds)
    local ttl = redis.call('TTL', key)
    if ttl < 0 then
      redis.call('EXPIRE', key, seconds)
      return tonumber(seconds)
    end
    return math.max(1, ttl)
  end
  if burst > tonumber(ARGV[2]) then return retry(KEYS[1], ARGV[1]) end
  if minute > tonumber(ARGV[3]) then return retry(KEYS[2], 60) end
  return 0
`;

/**
 * Counts one chat message against the sender's burst and per-minute limits
 * and the game's per-second ceiling. Unlike join limits this **fails closed**:
 * if Redis is unavailable, chat sends are refused rather than unlimited.
 * Chat limits never apply to buzzing, scores or other game actions.
 */
export async function takeChatAllowance({
  gameId,
  actorKey,
  limits,
}: {
  gameId: string;
  actorKey: string;
  limits: {
    burstMessages: number;
    burstSeconds: number;
    perMinute: number;
    gamePerSecond: number;
  };
}): Promise<ChatAllowance> {
  try {
    const connection = await readyRedis();
    if (!connection.isReady) return { allowed: false, reason: "unavailable" };
    const prefix = `buzz-board:chat:${gameId}`;
    const second = Math.floor(Date.now() / 1000);
    const result = await connection.eval(CHAT_WINDOW, {
      keys: [
        `${prefix}:burst:${actorKey}`,
        `${prefix}:minute:${actorKey}`,
        `${prefix}:game:${second}`,
      ],
      arguments: [
        limits.burstSeconds,
        limits.burstMessages,
        limits.perMinute,
        limits.gamePerSecond,
      ].map(String),
    });
    if (result === 0) return { allowed: true };
    if (result === -1) return { allowed: false, reason: "gameBusy" };
    if (
      typeof result !== "number" ||
      !Number.isSafeInteger(result) ||
      result < 1
    )
      throw new Error("Unexpected Redis chat limit response");
    return { allowed: false, reason: "tooFast", retryAfterSeconds: result };
  } catch (error) {
    logger.warn("Chat rate limit unavailable; refusing send", String(error));
    return { allowed: false, reason: "unavailable" };
  }
}
