import { BuzzerState, BuzzQueueStatus } from "@/generated/prisma/client";
import type { GameTx } from "@/server/db/gameTransaction";
import {
  eligibleBuzzTeams,
  type EngineState,
} from "@/utils/rankedAnswers/engine";

const raceStyles = ["buzzRace", "buzzRotation"];
export const isRankedRace = (style: string) => raceStyles.includes(style);

export function rankedPhoneTeams(state: EngineState) {
  return state.board && !state.finished ? eligibleBuzzTeams(state.board) : [];
}

/** Null means the ordinary buzzer; an empty list means no phone may buzz. */
export async function currentRankedPhoneTeams(tx: GameTx, gameId: string) {
  // Don't pull a game's whole frozen question bank into every phone press.
  const mode = await tx.gameMode.findFirst({
    where: {
      gameId,
      kind: "rankedAnswers",
      status: "running",
      OR: raceStyles.map((style) => ({
        content: { path: ["rules", "playStyle"], equals: style },
      })),
    },
    select: { state: true },
  });
  return mode ? rankedPhoneTeams(mode.state as unknown as EngineState) : null;
}

export async function hasBuzzParticipant(
  tx: GameTx,
  gameId: string,
  eligible: string[],
) {
  return (
    eligible.length > 0 &&
    !!(await tx.gameUser.findFirst({
      where: { gameId, removedAt: null, gameTeamId: { in: eligible } },
      select: { id: true },
    }))
  );
}

/** Starts a window with a number never used before, even after buzzer undo. */
export async function newWindow(tx: GameTx, gameId: string) {
  await tx.$executeRaw`
    UPDATE "Game"
    SET "buzzerWindowHigh" = GREATEST("buzzerWindowHigh", "buzzerWindow") + 1,
        "buzzerWindow" = GREATEST("buzzerWindowHigh", "buzzerWindow") + 1
    WHERE id = ${gameId}`;
}

/** A ranked turn never inherits a first claim, queue position or technical undo. */
export async function replaceRankedWindow(
  tx: GameTx,
  gameId: string,
  eligible: string[],
  open: boolean,
  judgment?: { team: string; verdict: "correct" | "wrong" | "skipped" },
) {
  const game = await tx.game.findUniqueOrThrow({
    where: { id: gameId },
    select: { buzzerMode: true, buzzerWindow: true, status: true },
  });
  if (game.buzzerMode === "queue") {
    const window = { gameId, window: game.buzzerWindow };
    if (judgment) {
      await tx.buzzQueueEntry.updateMany({
        where: { ...window, gameTeamId: judgment.team, status: "answering" },
        data: { status: judgment.verdict },
      });
    }
    await tx.buzzQueueEntry.updateMany({
      where: { ...window, status: { in: ["answering", "waiting"] } },
      data: { status: BuzzQueueStatus.skipped },
    });
  }
  await newWindow(tx, gameId);
  const racing = eligible.length > 0;
  await tx.gameTeam.updateMany({
    where: { gameId, ...(racing ? { id: { in: eligible } } : {}) },
    data: { buzzerState: BuzzerState.available },
  });
  if (racing) {
    await tx.gameTeam.updateMany({
      where: { gameId, id: { notIn: eligible } },
      data: { buzzerState: BuzzerState.rejected },
    });
  }
  await tx.game.update({
    where: { id: gameId },
    data: {
      isBuzzerListening:
        open &&
        game.status !== "finished" &&
        (await hasBuzzParticipant(tx, gameId, eligible)),
    },
  });
  await tx.buzzerHistory.deleteMany({ where: { gameId } });
}
