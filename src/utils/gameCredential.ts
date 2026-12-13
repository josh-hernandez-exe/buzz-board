import { GAME_LIMITS } from "@/utils/gameRules";

/** Names shared by the server, which sets and reads them, and the browser. */
export const GAME_ID_COOKIE = "buzz-board-game-id";
export const GAME_USER_TOKEN_HEADER = "x-buzz-board-game-user-token";
/** One credential cookie for every game, from before each game had its own. */
export const LEGACY_CREDENTIAL_COOKIE = "buzz-board-game-user-token";

/** Each game has its own cookie, so tabs in different games never mix. */
export const gameCredentialCookieName = (gameId: string) =>
  `${LEGACY_CREDENTIAL_COOKIE}.${gameId}`;

/**
 * How long the browser keeps a player's credential cookie: the longest
 * lifetime browsers allow (400 days), renewed whenever a game page loads. The
 * server is what ends a credential (see `credentialExpired`); this is only
 * the outer bound.
 */
export const CREDENTIAL_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

/**
 * A player's credential stops working once the game has been finished for
 * longer than the window in which a host can still reopen it. Reopening
 * within the window brings every credential back.
 */
export function credentialExpired(
  game: { finishedAt: Date | null },
  now = new Date(),
): boolean {
  return (
    game.finishedAt !== null &&
    now.getTime() - game.finishedAt.getTime() > GAME_LIMITS.reopenWindowMs
  );
}
