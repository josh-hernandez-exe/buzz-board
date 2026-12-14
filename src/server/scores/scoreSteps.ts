/**
 * The host's "Points per tap" choices. Reading resolves the custom list, the
 * game's own point values or the defaults; only staff call it, because the
 * game's values can include points of Ranked Answers rows still hidden.
 */
import type { Prisma } from "@/generated/prisma/client";
import { err, ok, type Result } from "neverthrow";

import { db } from "@/server/db";
import {
  withGameLock,
  type GameTransactionError,
} from "@/server/db/gameTransaction";
import type { GameSettings } from "@/types";
import {
  customScoreSteps,
  resolveScoreSteps,
  type ScoreStepsSource,
} from "@/utils/scoreSteps";

export type ScoreStepsView = {
  steps: number[];
  source: ScoreStepsSource;
  /** What "Use the game's values" would give; empty without mode points. */
  gameSteps: number[];
};

export async function scoreStepsFor(
  gameId: string,
): Promise<Result<ScoreStepsView, GameTransactionError>> {
  const game = await db.game.findUnique({
    where: { id: gameId },
    select: {
      settings: true,
      gameMode: { select: { kind: true, draft: true, content: true } },
    },
  });
  if (!game) return err({ kind: "gameNotFound", gameId });
  const mode = game.gameMode && {
    kind: game.gameMode.kind,
    // A running or ended mode plays its frozen copy; a draft can still change.
    content: game.gameMode.content ?? game.gameMode.draft,
  };
  return ok(resolveScoreSteps(game.settings, mode));
}

/**
 * Saves the host's own list, or clears it (`null`) to use the game's values
 * again. Other settings are read inside the lock, so a concurrent change to
 * them is never overwritten.
 */
export async function setScoreSteps(
  gameId: string,
  steps: number[] | null,
): Promise<Result<{ changed: boolean }, GameTransactionError>> {
  return withGameLock(gameId, async (tx) => {
    const game = await tx.game.findUniqueOrThrow({
      where: { id: gameId },
      select: { settings: true },
    });
    const { scoreSteps: _old, ...rest } =
      (game.settings as GameSettings | null) ?? {};
    const current = customScoreSteps(game.settings);
    if (JSON.stringify(current) === JSON.stringify(steps))
      return { changed: false };
    const settings: Prisma.InputJsonObject = steps
      ? { ...rest, scoreSteps: steps }
      : rest;
    await tx.game.update({ where: { id: gameId }, data: { settings } });
    return { changed: true };
  });
}
