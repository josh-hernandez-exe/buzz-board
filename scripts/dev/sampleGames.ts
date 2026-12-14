/**
 * Development-only sample games: a ready-to-open game of every format for the
 * dev host accounts, so each game mode and Ranked Answers preset can be tried
 * without filling in the create form. Only the dev seed (devSeed.ts) uses
 * this; the app never imports it, and scripts/build/assert-no-dev-login.mjs
 * fails a production build that contains SAMPLE_REQUEST_PREFIX.
 */
import { BuzzerMode, PlayerGrouping } from "@/generated/prisma/client";
import { err, ok, type Result } from "neverthrow";

import { db } from "@/server/db";
import {
  createGame,
  deleteGame,
  type GameServiceError,
} from "@/server/games/gameService";
import { emitUpdatedGameState } from "@/server/utils/events";
import { PRESETS, presetRules } from "@/utils/rankedAnswers/content";

/**
 * Sample games are created with this request ID prefix, which is how they're
 * found again. Real request IDs are plain hex (newRequestId), so a game made
 * on the dashboard can never match it. The underscores keep it out of
 * directory names, which the build output quotes and the build check scans.
 */
export const SAMPLE_REQUEST_PREFIX = "__dev_sample__";

const TEAMS = 4;

type SampleInput = Omit<
  Parameters<typeof createGame>[0],
  "ownerId" | "requestId"
>;

const teams = {
  playerGrouping: PlayerGrouping.team,
  teamCount: TEAMS,
} as const;
const individuals = { playerGrouping: PlayerGrouping.individual } as const;
const gridRules = {
  wrongAnswerLockout: true,
  wrongAnswerPenalty: "none",
} as const;

/** In dashboard order (newest first). */
export const SAMPLE_GAMES: { key: string; input: SampleInput }[] = [
  {
    key: "buzzer-first",
    input: { name: "Sample · Buzzer: teams, first buzz wins", ...teams },
  },
  {
    key: "buzzer-queue",
    input: {
      name: "Sample · Buzzer: teams, queue",
      ...teams,
      buzzerMode: BuzzerMode.queue,
    },
  },
  {
    key: "buzzer-captains",
    input: {
      name: "Sample · Buzzer: captains only",
      ...teams,
      captainsOnly: true,
    },
  },
  {
    key: "buzzer-individuals",
    input: { name: "Sample · Buzzer: individuals", ...individuals },
  },
  ...PRESETS.map((preset) => ({
    key: `ranked-${preset.id}`,
    input: {
      name: `Sample · Ranked: ${preset.label}`,
      ...teams,
      // Buzz race's preset recommends queued buzzing.
      buzzerMode:
        preset.id === "buzzRace" ? BuzzerMode.queue : BuzzerMode.first,
      rankedAnswers: {
        rules: presetRules(preset.id, TEAMS),
        sampleBoards: true,
      },
    },
  })),
  {
    key: "grid-teams",
    input: {
      name: "Sample · Category Grid: teams",
      ...teams,
      categoryGrid: { rules: gridRules, sampleGrid: true },
    },
  },
  {
    key: "grid-individuals",
    input: {
      name: "Sample · Category Grid: individuals",
      ...individuals,
      categoryGrid: { rules: gridRules, sampleGrid: true },
    },
  },
  {
    key: "quiz-teams",
    input: {
      name: "Sample · Sequential Quiz: teams",
      ...teams,
      sequentialQuiz: { pointsPerQuestion: 1, sampleQuiz: true },
    },
  },
  {
    key: "quiz-individuals",
    input: {
      name: "Sample · Sequential Quiz: individuals",
      ...individuals,
      sequentialQuiz: { pointsPerQuestion: 1, sampleQuiz: true },
    },
  },
];

export const sampleRequestId = (key: string) =>
  `${SAMPLE_REQUEST_PREFIX}${key}`;

/**
 * Creates whichever sample games `ownerId` doesn't have. With `fresh`, first
 * deletes the sample games it has (players, scores and all) so every one
 * starts unplayed. Games not created here are never touched.
 */
export async function ensureSampleGames(
  ownerId: string,
  { fresh = false }: { fresh?: boolean } = {},
): Promise<Result<{ created: number; deleted: number }, GameServiceError>> {
  let deleted = 0;
  if (fresh) {
    const old = await db.game.findMany({
      where: {
        createdById: ownerId,
        creationRequestId: { startsWith: SAMPLE_REQUEST_PREFIX },
      },
      select: { id: true, name: true },
    });
    for (const game of old) {
      const result = await deleteGame({
        gameId: game.id,
        actorUserId: ownerId,
        confirmName: game.name,
        finishFirst: true,
      });
      if (result.isErr()) return err(result.error);
      // Open pages for the old game learn it's gone.
      await emitUpdatedGameState({ gameId: game.id });
      deleted++;
    }
  }

  const existing = new Set(
    (
      await db.game.findMany({
        where: {
          createdById: ownerId,
          creationRequestId: {
            in: SAMPLE_GAMES.map((s) => sampleRequestId(s.key)),
          },
        },
        select: { creationRequestId: true },
      })
    ).map((game) => game.creationRequestId),
  );

  let created = 0;
  // Oldest first, so the dashboard's newest-first list keeps SAMPLE_GAMES order.
  for (const sample of [...SAMPLE_GAMES].reverse()) {
    const requestId = sampleRequestId(sample.key);
    if (existing.has(requestId)) continue;
    const result = await createGame({ ...sample.input, ownerId, requestId });
    if (result.isErr()) return err(result.error);
    if (!result.value.replayed) created++;
  }
  return ok({ created, deleted });
}
