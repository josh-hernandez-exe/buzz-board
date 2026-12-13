"use client";

import { useEffect, useState } from "react";
import { useLocalStorage } from "usehooks-ts";

import { useCookiesNext } from "cookies-next/client";
import {
  adoptCredential,
  cookieCredentialIsValid,
  forgetCredential,
} from "@/app/_hooks/gameCredentialRoute";
import { updateExtraHeaders } from "@/trpc/react";

import { logger } from "@/logger";
import {
  GAME_ID_COOKIE,
  LEGACY_CREDENTIAL_COOKIE,
  gameCredentialCookieName,
} from "@/utils/gameCredential";

type GameTokenData = {
  /** Most recently used credential (pre-PR05 storage; kept for old tabs). */
  token: string | null;
  gameId: string | null;
  /** Credentials by join code, used to offer "Resume" on the join screen. */
  tokenStorage: Record<string, string>;
  /** Credentials by game ID, so each tab sends its own game's credential. */
  tokensByGame?: Record<string, string>;
};

/**
 * Where the player's credential lives. The server keeps it in an httpOnly
 * cookie, which page scripts can't read, and the browser sends it by itself.
 * Page storage (and the headers built from it) only holds a credential when
 * the server could not confirm its cookie holds it, or for credentials saved
 * by older versions of the app, which are handed to the server on the next
 * visit. Either way the player keeps working.
 */
const FALLBACK_COOKIE_MAX_AGE = 86400;

/** Games whose stored credential was already handed over in this page load. */
const checkedThisPage = new Set<string>();

const credentialFor = (data: GameTokenData, gameId: string) =>
  data.tokensByGame?.[gameId] ??
  (data.gameId === gameId ? data.token : null) ??
  null;

/** `data` without the credential stored for a game (and its join code). */
function withoutCredential(
  data: GameTokenData,
  { gameId, code }: { gameId: string; code?: string },
): GameTokenData {
  const removed = credentialFor(data, gameId);
  const { [gameId]: _removed, ...tokensByGame } = data.tokensByGame ?? {};
  return {
    ...data,
    token: removed && data.token === removed ? null : data.token,
    tokenStorage: Object.fromEntries(
      Object.entries(data.tokenStorage).filter(
        ([storedCode, token]) =>
          storedCode !== code?.toUpperCase() && token !== removed,
      ),
    ),
    tokensByGame,
  };
}

/**
 * @param scopeGameId - The game this page renders (its route param). Every tab
 *   shares localStorage and cookies, so without it a reload would scope this
 *   tab's requests to whichever game was opened most recently in any tab.
 */
export function useGameTokenData({
  scopeGameId,
}: { scopeGameId?: string } = {}) {
  const { getCookie, setCookie, deleteCookie } = useCookiesNext();
  const [isFirstLoad, setIsFirstLoad] = useState(true);
  const [gameTokenData, setGameTokenDataInLocalStorage] =
    useLocalStorage<GameTokenData>("buzz-board-game-token-storage", {
      token: null,
      gameId: null,
      tokenStorage: {},
    });

  /** Points this tab's requests at a game, with its stored credential if any. */
  const applyScope = (gameId: string | null, token: string | null) => {
    if (gameId && gameId !== getCookie(GAME_ID_COOKIE)) {
      logger.debug(
        "useGameTokenData - applyScope - setCookie - game-id: ",
        gameId,
      );
      setCookie(GAME_ID_COOKIE, gameId, { maxAge: FALLBACK_COOKIE_MAX_AGE });
    }
    if (token) {
      if (token !== getCookie(LEGACY_CREDENTIAL_COOKIE)) {
        logger.debug("useGameTokenData - applyScope - setCookie - token");
        setCookie(LEGACY_CREDENTIAL_COOKIE, token, {
          maxAge: FALLBACK_COOKIE_MAX_AGE,
        });
      }
      if (gameId && token !== getCookie(gameCredentialCookieName(gameId))) {
        setCookie(gameCredentialCookieName(gameId), token, {
          maxAge: FALLBACK_COOKIE_MAX_AGE,
        });
      }
    }
    updateExtraHeaders({ gameId, gameUserToken: token });
  };

  /** Drops the script-readable copies of a credential the server now holds. */
  const forgetScriptCopies = (token: string) => {
    if (getCookie(LEGACY_CREDENTIAL_COOKIE) === token) {
      deleteCookie(LEGACY_CREDENTIAL_COOKIE);
    }
  };

  /**
   * Remembers where this browser is playing, and its credential when the
   * server was just given one.
   *
   * @param gameUserId - The player the credential was issued to. The server
   *   confirms its cookie holds that player; only then is the credential kept
   *   out of page storage. If it can't confirm (cookies blocked, offline),
   *   the credential is kept in page storage as before.
   */
  const setGameTokenData = async ({
    code,
    token,
    gameId,
    gameUserId,
  }: {
    code?: string;
    token?: string;
    gameId?: string;
    gameUserId?: string;
  }) => {
    logger.debug(
      `useGameTokenData - setGameUserToken: ${JSON.stringify({ code, gameId, hasToken: Boolean(token) })}`,
    );

    const secured =
      !!token &&
      !!gameId &&
      (await cookieCredentialIsValid(gameId, gameUserId));

    let updated!: GameTokenData;
    setGameTokenDataInLocalStorage((stored) => {
      let next: GameTokenData = { ...stored };
      if (gameId) next = { ...next, gameId };
      if (token && secured && gameId) {
        // Replaces any older credential for this game kept in page storage.
        next = { ...withoutCredential(next, { gameId, code }), token: null };
      } else if (token) {
        next = { ...next, token };
        if (code) {
          next = {
            ...next,
            tokenStorage: { ...next.tokenStorage, [code]: token },
          };
        }
        if (gameId) {
          next = {
            ...next,
            tokensByGame: { ...next.tokensByGame, [gameId]: token },
          };
        }
      }
      updated = next;
      return next;
    });

    if (secured && gameId) {
      const old = credentialFor(gameTokenData, gameId);
      if (old) forgetScriptCopies(old);
    }
    applyScope(
      updated.gameId,
      updated.gameId ? credentialFor(updated, updated.gameId) : updated.token,
    );
  };

  /**
   * "Leave this room on this device": forgets this browser's credential for
   * one game. The player's profile, team and scores stay on the server.
   */
  const leaveGame = async ({
    gameId,
    code,
  }: {
    gameId: string;
    code?: string;
  }) => {
    const leftToken = credentialFor(gameTokenData, gameId);
    const isCurrent = gameTokenData.gameId === gameId;
    setGameTokenDataInLocalStorage((stored) => ({
      ...withoutCredential(stored, { gameId, code }),
      token: isCurrent ? null : stored.token,
      gameId: stored.gameId === gameId ? null : stored.gameId,
    }));
    deleteCookie(gameCredentialCookieName(gameId));
    if (leftToken) forgetScriptCopies(leftToken);
    if (isCurrent || getCookie(GAME_ID_COOKIE) === gameId) {
      deleteCookie(GAME_ID_COOKIE);
      deleteCookie(LEGACY_CREDENTIAL_COOKIE);
    }
    updateExtraHeaders({ gameId: null, gameUserToken: null });
    // The httpOnly cookie can only be dropped by the server.
    if (!(await forgetCredential(gameId))) {
      logger.warn("Could not clear the credential cookie for this game.");
    }
  };

  if (isFirstLoad) {
    logger.debug(`useGameTokenData: setting token on first load.`);

    if (scopeGameId) {
      // Only this game's credential; never another game's.
      applyScope(scopeGameId, credentialFor(gameTokenData, scopeGameId));
    } else {
      applyScope(
        gameTokenData.gameId,
        gameTokenData.gameId
          ? credentialFor(gameTokenData, gameTokenData.gameId)
          : gameTokenData.token,
      );
    }
    setIsFirstLoad(false);
  }

  useEffect(() => {
    if (!scopeGameId || checkedThisPage.has(scopeGameId)) return;
    checkedThisPage.add(scopeGameId);

    const stored = credentialFor(gameTokenData, scopeGameId);
    void (async () => {
      if (!stored) {
        // Renews the cookie's lifetime; nothing else to do.
        await cookieCredentialIsValid(scopeGameId);
        return;
      }
      // A credential from an older version of the app: the server takes it
      // into the httpOnly cookie, and only then does this browser let go of it.
      if (!(await adoptCredential({ gameId: scopeGameId, token: stored }))) {
        return;
      }
      setGameTokenDataInLocalStorage((current) =>
        withoutCredential(current, { gameId: scopeGameId }),
      );
      forgetScriptCopies(stored);
      updateExtraHeaders({ gameUserToken: null });
    })();
    // Once per game per page load, with what was stored when the page loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeGameId]);

  return [gameTokenData, setGameTokenData, leaveGame] as const;
}
