/**
 * Page scripts can't read the player's credential (it lives in an httpOnly
 * cookie), so they ask the server about it. Every call answers "could the
 * server confirm it?" and never throws: when the answer is no, the caller
 * keeps working the way it did before, so a player is never locked out.
 */
import { logger } from "@/logger";

const ROUTE = "/api/game-credential";

/** A stalled answer must not hold a player on the entry screen. */
export const CREDENTIAL_ROUTE_TIMEOUT_MS = 5_000;

async function ask(
  url: string,
  init: RequestInit,
  expect: "valid" | "cleared",
): Promise<boolean> {
  // One deadline covers the request and reading the body: aborting the signal
  // rejects a pending `fetch` and a pending `response.json()` alike.
  const controller = new AbortController();
  const deadline = setTimeout(
    () => controller.abort(),
    CREDENTIAL_ROUTE_TIMEOUT_MS,
  );
  try {
    const response = await fetch(url, {
      ...init,
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    });
    if (!response.ok) return false;
    const body = (await response.json()) as Record<string, unknown>;
    return body[expect] === true;
  } catch (error) {
    logger.warn(`Credential route unreachable: ${String(error)}`);
    return false;
  } finally {
    clearTimeout(deadline);
  }
}

/**
 * Whether the browser's credential cookie for the game is good (and was just
 * renewed). With `gameUserId` it must also belong to that player, which is
 * how a freshly issued credential is known to have reached the cookie.
 */
export function cookieCredentialIsValid(gameId: string, gameUserId?: string) {
  const query = new URLSearchParams({ gameId });
  if (gameUserId) query.set("gameUserId", gameUserId);
  return ask(`${ROUTE}?${query}`, { method: "GET" }, "valid");
}

/**
 * Hands a credential an older version of the app kept in page storage to the
 * server. True when the server accepted it and holds it in the cookie now.
 */
export function adoptCredential({
  gameId,
  token,
}: {
  gameId: string;
  token: string;
}) {
  return ask(
    ROUTE,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameId, token }),
    },
    "valid",
  );
}

/** Asks the server to drop this browser's credential cookie for the game. */
export function forgetCredential(gameId: string) {
  return ask(
    `${ROUTE}?${new URLSearchParams({ gameId })}`,
    { method: "DELETE" },
    "cleared",
  );
}
