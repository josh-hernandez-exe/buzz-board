import type { Game, GameUser } from "@/generated/prisma/client";

import { db } from "@/server/db";
import { hashToken } from "@/server/utils/tokenHash";
import {
  CREDENTIAL_COOKIE_MAX_AGE_SECONDS,
  credentialExpired,
  gameCredentialCookieName,
} from "@/utils/gameCredential";

export type CredentialCheck =
  | { ok: true; gameUser: GameUser }
  | { ok: false; reason: "unknown" | "otherGame" | "removed" | "expired" };

/**
 * Who a presented player credential belongs to in this game. The one place
 * that decides whether a credential still works: it must match a stored hash,
 * belong to this game, not be removed, and not be older than the finished
 * game's reopen window.
 */
export async function checkCredential({
  game,
  token,
}: {
  game: Pick<Game, "id" | "finishedAt">;
  token: string;
}): Promise<CredentialCheck> {
  const gameUser = await db.gameUser.findUnique({
    where: { tokenHash: hashToken(token) },
  });
  if (!gameUser) return { ok: false, reason: "unknown" };
  if (gameUser.gameId !== game.id) return { ok: false, reason: "otherGame" };
  if (gameUser.removedAt) return { ok: false, reason: "removed" };
  if (credentialExpired(game)) return { ok: false, reason: "expired" };
  return { ok: true, gameUser };
}

/** One cookie's value from a request's `Cookie` header. */
export function requestCookie(headers: Headers, name: string) {
  for (const part of headers.get("cookie")?.split(";") ?? []) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) {
      try {
        return decodeURIComponent(part.slice(at + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** Whether the browser reached us over https (directly or through a proxy). */
export function isSecureRequest(headers: Headers): boolean {
  const forwarded = headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwarded) return forwarded === "https";
  return headers.get("origin")?.startsWith("https://") ?? false;
}

function serialize(
  name: string,
  value: string,
  maxAgeSeconds: number,
  secure: boolean,
) {
  return [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    `Max-Age=${maxAgeSeconds}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

/**
 * Puts the player's credential in an httpOnly cookie, so page scripts can
 * never read it. Each game has its own cookie. `Secure` follows the request,
 * not `NODE_ENV`, so a plain-http local run still works.
 */
export function setCredentialCookie(
  resHeaders: Headers,
  {
    gameId,
    token,
    requestHeaders,
  }: { gameId: string; token: string; requestHeaders: Headers },
) {
  resHeaders.append(
    "Set-Cookie",
    serialize(
      gameCredentialCookieName(gameId),
      token,
      CREDENTIAL_COOKIE_MAX_AGE_SECONDS,
      isSecureRequest(requestHeaders),
    ),
  );
}

/** Makes the browser drop this game's credential cookie. */
export function clearCredentialCookie(
  resHeaders: Headers,
  { gameId, requestHeaders }: { gameId: string; requestHeaders: Headers },
) {
  resHeaders.append(
    "Set-Cookie",
    serialize(
      gameCredentialCookieName(gameId),
      "",
      0,
      isSecureRequest(requestHeaders),
    ),
  );
}
