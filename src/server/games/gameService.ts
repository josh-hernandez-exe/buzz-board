import {
  bankSchema,
  emptyBank,
  gridOf,
  type Bank,
  type GridRules,
} from "@/utils/categoryGrid/content";
import { sampleBank } from "@/utils/categoryGrid/sample";
import type { ModeKind } from "@/utils/modes";
import {
  contentSchema,
  type Content,
  type Rules,
} from "@/utils/rankedAnswers/content";
import { sampleContent } from "@/utils/rankedAnswers/sample";
import { emptyQuizBank } from "@/utils/sequentialQuiz/content";
import { sampleQuizBank } from "@/utils/sequentialQuiz/sample";
import { repairCaptains } from "@/server/roster/captains";
import {
  type BuzzerMode,
  PlayerGrouping,
  GameStatus,
  Prisma,
  TeamAssignment,
  type Game,
  type GameUser,
} from "@/generated/prisma/client";
import { err, ok, type Result } from "neverthrow";

import { checkCredential } from "@/server/auth/gameCredential";
import { db } from "@/server/db";
import {
  withGameLock,
  type GameTransactionError,
  type GameTx,
  lockChatGate,
} from "@/server/db/gameTransaction";
import {
  generateShortCode,
  generateToken,
} from "@/server/utils/codeGeneration";
import { hashToken, withoutTokenHash } from "@/server/utils/tokenHash";
import {
  NAME_LIMITS,
  normalizeName,
  type NameError,
} from "@/utils/displayName";
import { GAME_LIMITS } from "@/utils/gameRules";

export { GAME_LIMITS };

export type GameServiceError =
  | GameTransactionError
  | { kind: "invalidName"; field: "game" | "nickname"; error: NameError }
  | { kind: "invalidTeamCount" }
  | { kind: "gameFinished" }
  | { kind: "joiningClosed" }
  | { kind: "notFinished" }
  | { kind: "reopenExpired" }
  | { kind: "notOwner" }
  | { kind: "cannotDeleteActiveGame" }
  | { kind: "confirmationMismatch" }
  | { kind: "teamsNotSupported" };

type Created = { game: Game; replayed: boolean };

function isUniqueViolation(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

async function findByRequestId(ownerId: string, requestId: string) {
  return db.game.findUnique({
    where: {
      createdById_creationRequestId: {
        createdById: ownerId,
        creationRequestId: requestId,
      },
    },
  });
}

/**
 * Creates a game with its initial teams and empty scoreboard in one
 * transaction. A retried `requestId` returns the game it already created.
 */
async function insertGame(data: {
  ownerId: string;
  name: string;
  playerGrouping: PlayerGrouping;
  teamNames: string[];
  settings?: Prisma.InputJsonValue;
  teamAssignment?: TeamAssignment;
  buzzerMode?: BuzzerMode;
  captainsOnly?: boolean;
  /** A game mode draft to set up with the game. */
  modeDraft?: { kind: ModeKind; draft: Content | Bank };
  requestId?: string;
}): Promise<Created> {
  if (data.requestId) {
    const existing = await findByRequestId(data.ownerId, data.requestId);
    if (existing) return { game: existing, replayed: true };
  }

  for (let attempt = 0; ; attempt++) {
    try {
      const game = await db.$transaction(async (tx) => {
        const created = await tx.game.create({
          data: {
            name: data.name,
            code: generateShortCode(6),
            playerGrouping: data.playerGrouping,
            settings: data.settings ?? {},
            teamAssignment: data.teamAssignment,
            buzzerMode: data.buzzerMode,
            captainsOnly:
              data.playerGrouping === PlayerGrouping.team &&
              (data.captainsOnly ?? false),
            creationRequestId: data.requestId,
            createdById: data.ownerId,
            gameAdmins: { create: { userId: data.ownerId } },
            scoreboard: { create: {} },
            gameTeams: {
              create: data.teamNames.map((name, i) => ({
                index: i + 1,
                name,
              })),
            },
          },
          include: { scoreboard: true },
        });
        const state = await tx.scoreboardState.create({
          data: { gameId: created.id, scoreboardId: created.scoreboard!.id },
        });
        if (data.modeDraft) {
          await tx.gameMode.create({
            data: {
              gameId: created.id,
              kind: data.modeDraft.kind,
              draft: data.modeDraft.draft,
              draftRevision: 1,
            },
          });
        }
        await tx.scoreboard.update({
          where: { id: created.scoreboard!.id },
          data: { currentStateId: state.id },
        });
        const { scoreboard: _scoreboard, ...game } = created;
        return game;
      });
      return { game, replayed: false };
    } catch (error) {
      if (!isUniqueViolation(error) || attempt >= 5) throw error;
      if (data.requestId) {
        // A concurrent retry of the same request won the race.
        const existing = await findByRequestId(data.ownerId, data.requestId);
        if (existing) return { game: existing, replayed: true };
      }
      // Otherwise the random join code collided; try another.
    }
  }
}

export async function createGame({
  ownerId,
  name,
  playerGrouping,
  teamCount = GAME_LIMITS.defaultTeams,
  buzzerMode,
  captainsOnly,
  rankedAnswers,
  categoryGrid,
  sequentialQuiz,
  requestId,
}: {
  ownerId: string;
  name: string;
  playerGrouping: PlayerGrouping;
  teamCount?: number;
  buzzerMode?: BuzzerMode;
  /** Team games: only each team's captain buzzes and answers. */
  captainsOnly?: boolean;
  /** Set the game up for Ranked Answers with these rules. */
  rankedAnswers?: { rules: Rules; sampleBoards?: boolean };
  /** Or set it up for Category Grid with these rules. */
  categoryGrid?: { rules: GridRules; sampleGrid?: boolean };
  /** Or set it up for Sequential Quiz. */
  sequentialQuiz?: { pointsPerQuestion: number; sampleQuiz?: boolean };
  requestId?: string;
}): Promise<Result<Created, GameServiceError>> {
  if (requestId) {
    const existing = await findByRequestId(ownerId, requestId);
    if (existing) return ok({ game: existing, replayed: true });
  }

  const normalized = normalizeName(name, NAME_LIMITS.maxGameName);
  if (normalized.isErr()) {
    return err({ kind: "invalidName", field: "game", error: normalized.error });
  }
  if (
    playerGrouping === PlayerGrouping.team &&
    (!Number.isInteger(teamCount) ||
      teamCount < GAME_LIMITS.minTeams ||
      teamCount > GAME_LIMITS.maxTeams)
  ) {
    return err({ kind: "invalidTeamCount" });
  }

  return ok(
    await insertGame({
      ownerId,
      name: normalized.value,
      playerGrouping,
      teamNames:
        playerGrouping === PlayerGrouping.team
          ? Array.from({ length: teamCount }, (_, i) => `Team ${i + 1}`)
          : [],
      buzzerMode,
      captainsOnly,
      modeDraft: rankedAnswers
        ? {
            kind: "rankedAnswers",
            draft: contentSchema.parse({
              rules: rankedAnswers.rules,
              boards: rankedAnswers.sampleBoards
                ? sampleContent(teamCount).boards
                : [],
            }),
          }
        : categoryGrid
          ? {
              kind: "categoryGrid",
              draft: bankSchema.parse(
                withGridRules(
                  categoryGrid.sampleGrid ? sampleBank() : emptyBank(),
                  categoryGrid.rules,
                ),
              ),
            }
          : sequentialQuiz
            ? {
                kind: "sequentialQuiz",
                draft: bankSchema.parse(
                  withQuizPoints(
                    sequentialQuiz.sampleQuiz
                      ? sampleQuizBank()
                      : emptyQuizBank(),
                    sequentialQuiz.pointsPerQuestion,
                  ),
                ),
              }
            : undefined,
      requestId,
    }),
  );
}

/**
 * Copies a game's name, player grouping, settings, team policy, captains-only option,
 * buzzing mode, team names and game mode content (Ranked Answers rules and
 * boards, or a Category Grid / Sequential Quiz question bank) into a new
 * lobby game owned by `ownerId`. Players, credentials, scores, history and
 * helpers are not copied.
 */
export async function duplicateGame({
  gameId,
  ownerId,
  requestId,
}: {
  gameId: string;
  ownerId: string;
  requestId?: string;
}): Promise<Result<Created, GameServiceError>> {
  const source = await db.game.findUnique({
    where: { id: gameId },
    include: { gameTeams: { orderBy: { index: "asc" } }, gameMode: true },
  });
  if (!source) return err({ kind: "gameNotFound", gameId });

  const name = [...`${source.name} (copy)`]
    .slice(0, NAME_LIMITS.maxGameName)
    .join("");
  return ok(
    await insertGame({
      ownerId,
      name,
      playerGrouping: source.playerGrouping,
      settings: source.settings ?? {},
      teamAssignment: source.teamAssignment,
      buzzerMode: source.buzzerMode,
      captainsOnly: source.captainsOnly,
      // Game mode rules and content come along, ready to play again.
      modeDraft: copiedModeDraft(source.gameMode),
      teamNames:
        source.playerGrouping === PlayerGrouping.team
          ? source.gameTeams.map((team) => team.name)
          : [],
      requestId,
    }),
  );
}

export type JoinResult = {
  gameUser: Omit<GameUser, "tokenHash">;
  /** The player's credential, whichever way it was found. */
  token: string;
  gameId: string;
  /** True when an existing credential was used instead of creating a player. */
  resumed: boolean;
  /**
   * True when the credential came from the browser's own cookie, so the
   * caller already holds it and it must not be sent back in a response.
   */
  fromCookie: boolean;
};

/**
 * The credential to resume with: the one presented, or, when the player chose
 * "Resume", the one this browser's cookie holds for the game.
 */
function resumeCredential({
  token,
  resume,
  cookieToken,
  gameId,
}: {
  token?: string;
  resume?: boolean;
  cookieToken?: (gameId: string) => string | undefined;
  gameId: string;
}): { token: string; fromCookie: boolean } | undefined {
  if (token) return { token, fromCookie: false };
  const fromCookie = resume ? cookieToken?.(gameId) : undefined;
  return fromCookie ? { token: fromCookie, fromCookie: true } : undefined;
}

/** The team with the fewest players; ties go to the lowest team number. */
async function leastPopulatedTeam(tx: GameTx, gameId: string) {
  const teams = await tx.gameTeam.findMany({
    where: { gameId },
    select: {
      id: true,
      index: true,
      _count: { select: { gameUsers: { where: { removedAt: null } } } },
    },
    orderBy: { index: "asc" },
  });
  let best: (typeof teams)[number] | undefined;
  for (const team of teams) {
    if (!best || team._count.gameUsers < best._count.gameUsers) best = team;
  }
  return best?.id ?? null;
}

/**
 * Joins a game by code, or resumes the player that `token` belongs to. When
 * `resume` is set and no `token` is given, the browser's own credential cookie
 * for this game is used (`cookieToken`); a plain join never resumes by itself.
 *
 * New players get the nickname they chose (never an account name) or a
 * neutral "Player N", and are guests: joining while signed in does not save
 * the player to the account. Placement and numbering happen under the game lock, so
 * concurrent joins get distinct numbers and automatic assignment stays
 * balanced. A resumed player keeps their name and team.
 */
export async function joinGame({
  gameCode,
  token,
  resume,
  cookieToken,
  nickname,
}: {
  gameCode: string;
  token?: string;
  resume?: boolean;
  cookieToken?: (gameId: string) => string | undefined;
  nickname?: string;
}): Promise<Result<JoinResult, GameServiceError>> {
  const game = await db.game.findUnique({
    where: { code: gameCode.toUpperCase() },
  });
  if (!game) return err({ kind: "gameNotFound", gameId: gameCode });

  const presented = resumeCredential({
    token,
    resume,
    cookieToken,
    gameId: game.id,
  });
  if (presented) {
    const checked = await checkCredential({ game, token: presented.token });
    if (checked.ok) {
      return ok({
        gameUser: withoutTokenHash(checked.gameUser),
        token: presented.token,
        gameId: game.id,
        resumed: true,
        fromCookie: presented.fromCookie,
      });
    }
  }

  let chosenName: string | undefined;
  if (nickname !== undefined && nickname.trim() !== "") {
    const normalized = normalizeName(nickname);
    if (normalized.isErr()) {
      return err({
        kind: "invalidName",
        field: "nickname",
        error: normalized.error,
      });
    }
    chosenName = normalized.value;
  }

  const outcome = await withGameLock(
    game.id,
    async (tx): Promise<Result<JoinResult, GameServiceError>> => {
      const current = await tx.game.findUniqueOrThrow({
        where: { id: game.id },
      });
      if (current.status === GameStatus.finished) {
        return err({ kind: "gameFinished" });
      }
      if (!current.joiningOpen) return err({ kind: "joiningClosed" });

      const { _max } = await tx.gameUser.aggregate({
        _max: { index: true },
        where: { gameId: game.id },
      });
      const index = (_max.index ?? 0) + 1;
      const name = chosenName ?? `Player ${index}`;

      let gameTeamId: string | null = null;
      if (current.playerGrouping === PlayerGrouping.individual) {
        const { _max: teamMax } = await tx.gameTeam.aggregate({
          _max: { index: true },
          where: { gameId: game.id },
        });
        const team = await tx.gameTeam.create({
          data: {
            gameId: game.id,
            name,
            index: (teamMax.index ?? 0) + 1,
          },
        });
        gameTeamId = team.id;
      } else if (current.teamAssignment === TeamAssignment.auto) {
        gameTeamId = await leastPopulatedTeam(tx, game.id);
      }

      const newToken = generateToken();
      const gameUser = await tx.gameUser.create({
        data: {
          gameId: game.id,
          name,
          index,
          tokenHash: hashToken(newToken),
          gameTeamId,
        },
      });
      await repairCaptains(tx, game.id);
      return ok({
        gameUser: withoutTokenHash(gameUser),
        token: newToken,
        gameId: game.id,
        resumed: false,
        fromCookie: false,
      });
    },
  );
  return outcome.isErr() ? err(outcome.error) : outcome.value;
}

/** What "Resume" would restore, shown before the player confirms. */
export async function resumePreview({
  gameCode,
  token,
  cookieToken,
}: {
  gameCode: string;
  /** A credential kept by older browsers; newer ones rely on the cookie. */
  token?: string;
  cookieToken?: (gameId: string) => string | undefined;
}) {
  const game = await db.game.findUnique({
    where: { code: gameCode.toUpperCase() },
  });
  if (!game) return null;
  const presented = resumeCredential({
    token,
    resume: true,
    cookieToken,
    gameId: game.id,
  });
  if (!presented) return null;
  const checked = await checkCredential({ game, token: presented.token });
  if (!checked.ok) return null;
  const team = checked.gameUser.gameTeamId
    ? await db.gameTeam.findUnique({
        where: { id: checked.gameUser.gameTeamId },
        select: { name: true },
      })
    : null;
  return {
    gameName: game.name,
    nickname: checked.gameUser.name,
    teamName:
      game.playerGrouping === PlayerGrouping.team ? (team?.name ?? null) : null,
  };
}

function flatten<T>(
  result: Result<Result<T, GameServiceError>, GameTransactionError>,
): Result<T, GameServiceError> {
  return result.isErr() ? err(result.error) : result.value;
}

/** Closes joining and play. Scores and history stay readable. */
export async function finishGame(gameId: string) {
  return flatten(
    await withGameLock(
      gameId,
      async (tx): Promise<Result<{ changed: boolean }, GameServiceError>> => {
        // Chat closes for players at the same moment (see lockChatGate).
        await lockChatGate(tx, gameId, "exclusive");
        const game = await tx.game.findUniqueOrThrow({
          where: { id: gameId },
        });
        if (game.status === GameStatus.finished) {
          return ok({ changed: false });
        }
        await tx.game.update({
          where: { id: gameId },
          data: {
            status: GameStatus.finished,
            finishedAt: new Date(),
            isBuzzerListening: false,
          },
        });
        return ok({ changed: true });
      },
    ),
  );
}

/**
 * Reopens a finished game to correct results, within 24 hours of finishing.
 * The buzzer stays closed until the host opens it.
 */
export async function reopenGame(gameId: string, now = new Date()) {
  return flatten(
    await withGameLock(
      gameId,
      async (tx): Promise<Result<{ changed: boolean }, GameServiceError>> => {
        const game = await tx.game.findUniqueOrThrow({
          where: { id: gameId },
        });
        if (game.status !== GameStatus.finished) {
          return err({ kind: "notFinished" });
        }
        if (
          !game.finishedAt ||
          now.getTime() - game.finishedAt.getTime() > GAME_LIMITS.reopenWindowMs
        ) {
          return err({ kind: "reopenExpired" });
        }
        await tx.game.update({
          where: { id: gameId },
          data: {
            status: GameStatus.running,
            finishedAt: null,
            isBuzzerListening: false,
          },
        });
        return ok({ changed: true });
      },
    ),
  );
}

export async function setJoiningOpen(gameId: string, open: boolean) {
  return flatten(
    await withGameLock(
      gameId,
      async (tx): Promise<Result<{ changed: boolean }, GameServiceError>> => {
        const { count } = await tx.game.updateMany({
          where: { id: gameId, joiningOpen: !open },
          data: { joiningOpen: open },
        });
        return ok({ changed: count > 0 });
      },
    ),
  );
}

export async function setTeamAssignment(
  gameId: string,
  teamAssignment: TeamAssignment,
) {
  return flatten(
    await withGameLock(
      gameId,
      async (tx): Promise<Result<{ changed: boolean }, GameServiceError>> => {
        const game = await tx.game.findUniqueOrThrow({
          where: { id: gameId },
        });
        if (game.playerGrouping !== PlayerGrouping.team) {
          return err({ kind: "teamsNotSupported" });
        }
        const { count } = await tx.game.updateMany({
          where: { id: gameId, teamAssignment: { not: teamAssignment } },
          data: { teamAssignment },
        });
        return ok({ changed: count > 0 });
      },
    ),
  );
}

/**
 * Permanently deletes a game. Only the owner may do this, only after typing
 * the game's name, and only for a finished game or a lobby with no active
 * players (removed players don't count, as in the delete dialog), unless
 * `finishFirst` is set: then a game still in play is finished and deleted in
 * one step (the owner confirmed they're ending it for everyone).
 */
export async function deleteGame({
  gameId,
  actorUserId,
  confirmName,
  finishFirst = false,
}: {
  gameId: string;
  actorUserId: string;
  confirmName: string;
  finishFirst?: boolean;
}) {
  return flatten(
    await withGameLock(
      gameId,
      async (tx): Promise<Result<{ deleted: true }, GameServiceError>> => {
        const game = await tx.game.findUniqueOrThrow({
          where: { id: gameId },
          include: {
            _count: {
              select: { gameUsers: { where: { removedAt: null } } },
            },
          },
        });
        if (game.createdById !== actorUserId) return err({ kind: "notOwner" });
        if (confirmName.trim() !== game.name) {
          return err({ kind: "confirmationMismatch" });
        }
        const emptyLobby =
          game.status === GameStatus.lobby && game._count.gameUsers === 0;
        if (
          game.status !== GameStatus.finished &&
          !emptyLobby &&
          !finishFirst
        ) {
          return err({ kind: "cannotDeleteActiveGame" });
        }
        await tx.game.delete({ where: { id: gameId } });
        return ok({ deleted: true as const });
      },
    ),
  );
}

/**
 * The source game's mode content, as a draft for the copy. A mode whose
 * kind or content this version can't read is left behind rather than
 * failing the whole copy.
 */
function copiedModeDraft(
  mode: { kind: string; content: unknown; draft: unknown } | null,
): { kind: ModeKind; draft: Content | Bank } | undefined {
  const raw = mode?.content ?? mode?.draft;
  switch (mode?.kind) {
    case "categoryGrid":
    case "sequentialQuiz": {
      const bank = bankSchema.safeParse(raw);
      return bank.success ? { kind: mode.kind, draft: bank.data } : undefined;
    }
    case "rankedAnswers": {
      const content = contentSchema.safeParse(raw);
      return content.success
        ? { kind: "rankedAnswers", draft: content.data }
        : undefined;
    }
    default:
      return undefined;
  }
}

function withQuizPoints(bank: Bank, pointsPerQuestion: number): Bank {
  const quiz = bank.modes.pubQuiz ?? { questionOrder: [], pointsPerQuestion };
  return {
    ...bank,
    modes: { ...bank.modes, pubQuiz: { ...quiz, pointsPerQuestion } },
  };
}

function withGridRules(bank: Bank, rules: GridRules): Bank {
  return {
    ...bank,
    modes: {
      ...bank.modes,
      categoryGrid: { ...gridOf(bank), rules },
    },
  };
}
