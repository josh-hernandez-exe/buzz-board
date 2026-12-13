/**
 * The player's credential cookie: issued httpOnly, used to resume and to
 * authenticate, and managed from page scripts through /api/game-credential.
 */
import { describe, expect, it } from "vitest";

import { DELETE, GET, POST } from "@/app/api/game-credential/route";
import { setCredentialCookie } from "@/server/auth/gameCredential";
import {
  CREDENTIAL_COOKIE_MAX_AGE_SECONDS,
  LEGACY_CREDENTIAL_COOKIE,
  gameCredentialCookieName,
} from "@/utils/gameCredential";
import { GAME_LIMITS } from "@/utils/gameRules";

import {
  createGame,
  db,
  joinAsGuest,
  randomIp,
  requestCaller,
} from "../support/integration";

const ORIGIN = "http://buzz.test";

async function joinWithCookie(code: string) {
  const resHeaders = new Headers();
  const joined = await requestCaller({
    ip: randomIp(),
    resHeaders,
  }).public.joinGame({ gameCode: code, nickname: "Ada" });
  return { joined, token: joined.token!, resHeaders };
}

function credentialRequest(
  method: string,
  {
    query = "",
    cookie,
    origin = ORIGIN,
    contentType,
    body,
    headers = {},
  }: {
    query?: string;
    cookie?: string;
    origin?: string | null;
    contentType?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
) {
  const requestHeaders = new Headers({ host: "buzz.test", ...headers });
  if (origin) requestHeaders.set("origin", origin);
  if (cookie) requestHeaders.set("cookie", cookie);
  if (contentType) requestHeaders.set("content-type", contentType);
  return new Request(`${ORIGIN}/api/game-credential${query}`, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("credential cookie on join", () => {
  it("is set httpOnly with the credential, scoped to the game", async () => {
    const { game } = await createGame();

    const { joined, token, resHeaders } = await joinWithCookie(game.code);

    expect(resHeaders.getSetCookie()).toEqual([
      `${gameCredentialCookieName(joined.gameId)}=${encodeURIComponent(token)}; Path=/; Max-Age=${CREDENTIAL_COOKIE_MAX_AGE_SECONDS}; HttpOnly; SameSite=Lax`,
    ]);
  });

  it("is Secure when the browser reached the server over https", () => {
    const resHeaders = new Headers();

    setCredentialCookie(resHeaders, {
      gameId: "g1",
      token: "t",
      requestHeaders: new Headers({ "x-forwarded-proto": "https" }),
    });

    expect(resHeaders.getSetCookie()[0]).toMatch(
      /; HttpOnly; SameSite=Lax; Secure$/,
    );
  });

  it("authenticates requests that carry only the cookie", async () => {
    const { game } = await createGame();
    const { joined, token } = await joinWithCookie(game.code);
    const cookies = { [gameCredentialCookieName(joined.gameId)]: token };

    await expect(
      requestCaller({ gameId: joined.gameId, cookies }).gameUser.ping(),
    ).resolves.toBe("pong");

    // A credential left over from another game never works here.
    const other = await createGame();
    const stranger = await joinAsGuest(other.game.code);
    await expect(
      requestCaller({
        gameId: joined.gameId,
        cookies: { [LEGACY_CREDENTIAL_COOKIE]: stranger.token },
      }).gameUser.ping(),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});

describe("resuming from the cookie", () => {
  it("resumes only when asked, and never sends the credential back", async () => {
    const { game } = await createGame();
    const { joined, token } = await joinWithCookie(game.code);
    const cookies = { [gameCredentialCookieName(joined.gameId)]: token };

    const resHeaders = new Headers();
    const resumed = await requestCaller({
      cookies,
      ip: randomIp(),
      resHeaders,
    }).public.joinGame({ gameCode: game.code, resume: true });

    expect(resumed).toMatchObject({ resumed: true, token: undefined });
    expect(resumed.gameUser.id).toBe(joined.gameUser.id);
    // The cookie is renewed so it keeps its lifetime.
    expect(resHeaders.getSetCookie()[0]).toContain(
      `${gameCredentialCookieName(joined.gameId)}=${encodeURIComponent(token)}`,
    );

    // Without `resume`, a cookie is not a reason to skip the nickname step.
    const fresh = await requestCaller({
      cookies,
      ip: randomIp(),
    }).public.joinGame({ gameCode: game.code, nickname: "Bo" });
    expect(fresh.resumed).toBe(false);
    expect(fresh.gameUser.id).not.toBe(joined.gameUser.id);
  });

  it("previews who the cookie would resume as, and nothing without it", async () => {
    const { game } = await createGame();
    const { joined, token } = await joinWithCookie(game.code);
    const cookies = { [gameCredentialCookieName(joined.gameId)]: token };

    await expect(
      requestCaller({ cookies }).public.resumePreview({ gameCode: game.code }),
    ).resolves.toMatchObject({ nickname: "Ada" });
    await expect(
      requestCaller({}).public.resumePreview({ gameCode: game.code }),
    ).resolves.toBeNull();
  });
});

describe("/api/game-credential", () => {
  it("confirms a good cookie, renews it, and can check who it is", async () => {
    const { game } = await createGame();
    const { joined, token } = await joinWithCookie(game.code);
    const cookie = `${gameCredentialCookieName(joined.gameId)}=${token}`;
    const query = `?gameId=${joined.gameId}`;

    const good = await GET(credentialRequest("GET", { query, cookie }));
    expect(await good.json()).toEqual({ valid: true });
    expect(good.headers.get("cache-control")).toBe("no-store");
    expect(good.headers.getSetCookie()[0]).toContain("; HttpOnly;");

    const sameId = await GET(
      credentialRequest("GET", {
        query: `${query}&gameUserId=${joined.gameUser.id}`,
        cookie,
      }),
    );
    expect(await sameId.json()).toEqual({ valid: true });
    // A different player's cookie is not the one that was just issued.
    const otherId = await GET(
      credentialRequest("GET", { query: `${query}&gameUserId=nobody`, cookie }),
    );
    expect(await otherId.json()).toEqual({ valid: false });
    expect(otherId.headers.getSetCookie()).toEqual([]);

    const none = await GET(credentialRequest("GET", { query }));
    expect(await none.json()).toEqual({ valid: false });
    expect(none.headers.getSetCookie()).toEqual([]);
  });

  it("stops confirming a credential once the finished game's window has passed", async () => {
    const { game, admin } = await createGame();
    const { joined, token } = await joinWithCookie(game.code);
    await admin.gameAdmin.finishGame();
    await db.game.update({
      where: { id: game.id },
      data: {
        finishedAt: new Date(Date.now() - GAME_LIMITS.reopenWindowMs - 1000),
      },
    });

    const response = await GET(
      credentialRequest("GET", {
        query: `?gameId=${joined.gameId}`,
        cookie: `${gameCredentialCookieName(joined.gameId)}=${token}`,
      }),
    );

    expect(await response.json()).toEqual({ valid: false });
  });

  it("takes a credential from page storage into the cookie, once it checks out", async () => {
    const { game } = await createGame();
    const guest = await joinAsGuest(game.code);
    const post = (body: unknown, extra = {}) =>
      POST(
        credentialRequest("POST", {
          contentType: "application/json",
          body,
          ...extra,
        }),
      );

    const adopted = await post({ gameId: guest.gameId, token: guest.token });
    expect(await adopted.json()).toEqual({ valid: true });
    expect(adopted.headers.getSetCookie()[0]).toContain(
      `${gameCredentialCookieName(guest.gameId)}=${encodeURIComponent(guest.token)}`,
    );

    const wrong = await post({
      gameId: guest.gameId,
      token: "not-a-credential",
    });
    expect(await wrong.json()).toEqual({ valid: false });
    expect(wrong.headers.getSetCookie()).toEqual([]);
  });

  it("refuses to change the cookie for other sites and for forms", async () => {
    const { game } = await createGame();
    const guest = await joinAsGuest(game.code);
    const body = { gameId: guest.gameId, token: guest.token };
    const json = { contentType: "application/json", body };

    const crossSite = await POST(
      credentialRequest("POST", { ...json, origin: "https://evil.example" }),
    );
    const noOrigin = await POST(
      credentialRequest("POST", { ...json, origin: null }),
    );
    const form = await POST(
      credentialRequest("POST", { body, contentType: "text/plain" }),
    );
    const fetchedSameOrigin = await POST(
      credentialRequest("POST", {
        ...json,
        origin: null,
        headers: { "sec-fetch-site": "same-origin" },
      }),
    );

    expect([crossSite.status, noOrigin.status, form.status]).toEqual([
      403, 403, 415,
    ]);
    expect(fetchedSameOrigin.status).toBe(200);
    const crossSiteForget = await DELETE(
      credentialRequest("DELETE", {
        query: `?gameId=${guest.gameId}`,
        origin: "https://evil.example",
      }),
    );
    expect(crossSiteForget.status).toBe(403);
    expect(crossSiteForget.headers.getSetCookie()).toEqual([]);
  });

  it("forgets the cookie when the player leaves", async () => {
    const response = await DELETE(
      credentialRequest("DELETE", { query: "?gameId=g1" }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toEqual([
      "buzz-board-game-user-token.g1=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
    ]);
  });
});
