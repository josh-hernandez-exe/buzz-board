/**
 * The player's credential cookie, for the page's own scripts. The cookie is
 * httpOnly, so scripts can't read it; they ask this route instead.
 *
 * - GET ?gameId=    Is this browser's credential for the game still good?
 *                   Renews the cookie when it is. With `gameUserId` it must
 *                   also belong to that player.
 * - POST            Hands a credential an older browser kept in page storage
 *                   to the server, which keeps it in the cookie from then on.
 * - DELETE ?gameId= Forgets the credential (leaving the game).
 *
 * See docs/systems/auth-and-identity.md.
 */
import { z } from "zod";

import {
  checkCredential,
  clearCredentialCookie,
  requestCookie,
  setCredentialCookie,
} from "@/server/auth/gameCredential";
import { db } from "@/server/db";
import { gameCredentialCookieName } from "@/utils/gameCredential";

function json(
  body: unknown,
  { status = 200, headers = new Headers() } = {},
): Response {
  headers.set("Content-Type", "application/json");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(body), { status, headers });
}

function gameIdOf(request: Request) {
  const gameId = new URL(request.url).searchParams.get("gameId");
  return gameId && gameId.length <= 200 ? gameId : undefined;
}

/** Only this site's own scripts may change the cookie. */
function sameSite(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const host =
        request.headers.get("x-forwarded-host") ?? request.headers.get("host");
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return request.headers.get("sec-fetch-site") === "same-origin";
}

const refused = () =>
  json({ error: "Cross-site request refused" }, { status: 403 });

/** Checks a credential against its game and renews the cookie when valid. */
async function verifyAndRenew({
  request,
  gameId,
  token,
  gameUserId,
}: {
  request: Request;
  gameId: string;
  token: string | undefined;
  gameUserId?: string | null;
}) {
  const game = token
    ? await db.game.findUnique({ where: { id: gameId } })
    : null;
  const checked = game && token ? await checkCredential({ game, token }) : null;
  const valid =
    !!token &&
    !!checked?.ok &&
    (!gameUserId || checked.gameUser.id === gameUserId);
  const headers = new Headers();
  if (valid) {
    setCredentialCookie(headers, {
      gameId,
      token,
      requestHeaders: request.headers,
    });
  }
  return json({ valid }, { headers });
}

export async function GET(request: Request) {
  const gameId = gameIdOf(request);
  if (!gameId) return json({ error: "gameId is required" }, { status: 400 });
  return verifyAndRenew({
    request,
    gameId,
    token: requestCookie(request.headers, gameCredentialCookieName(gameId)),
    gameUserId: new URL(request.url).searchParams.get("gameUserId"),
  });
}

const adopt = z.object({
  gameId: z.string().min(1).max(200),
  token: z.string().min(1).max(200),
});

export async function POST(request: Request) {
  if (!sameSite(request)) return refused();
  // Cross-site forms can't send JSON, so this closes off form posts too.
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return json({ error: "Expected JSON" }, { status: 415 });
  }
  const body = adopt.safeParse(await request.json().catch(() => null));
  if (!body.success) return json({ error: "Invalid request" }, { status: 400 });
  return verifyAndRenew({ request, ...body.data });
}

export async function DELETE(request: Request) {
  if (!sameSite(request)) return refused();
  const gameId = gameIdOf(request);
  if (!gameId) return json({ error: "gameId is required" }, { status: 400 });
  const headers = new Headers();
  clearCredentialCookie(headers, { gameId, requestHeaders: request.headers });
  return json({ cleared: true }, { headers });
}
