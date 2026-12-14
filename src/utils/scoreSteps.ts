/**
 * The amounts the Scores panel's "Points per tap" dropdown offers. A host's
 * own list (`Game.settings.scoreSteps`) wins; otherwise the point values the
 * game's mode can award; otherwise `DEFAULT_SCORE_STEPS`.
 */
import { err, ok, type Result } from "neverthrow";
import { z } from "zod";

import { bankSchema } from "@/utils/categoryGrid/content";
import {
  contentSchema,
  pointsFor,
  resolveRules,
} from "@/utils/rankedAnswers/content";
import { quizPoints } from "@/utils/sequentialQuiz/engine";

export const DEFAULT_SCORE_STEPS = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 25, 50, 100,
] as const;

export const SCORE_STEP_LIMITS = { maxSteps: 20, maxPoints: 1_000_000 };

export type ScoreStepsSource = "custom" | "game" | "default";

const ascendingUnique = (values: number[]) =>
  [...new Set(values)].sort((a, b) => a - b);

/** A saved custom list: whole positive amounts, stored sorted and unique. */
export const scoreStepsSchema = z
  .array(z.number().int().positive().max(SCORE_STEP_LIMITS.maxPoints))
  .transform(ascendingUnique)
  .pipe(z.array(z.number()).min(1).max(SCORE_STEP_LIMITS.maxSteps));

/** Reads a host's typed list, such as "5, 10, 25". */
export function parseScoreSteps(text: string): Result<number[], string> {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) return err("Enter at least one amount.");
  const bad = parts.find((p) => !/^\d+$/.test(p));
  if (bad !== undefined) return err(`"${bad}" isn't a whole number.`);
  const parsed = scoreStepsSchema.safeParse(parts.map(Number));
  if (parsed.success) return ok(parsed.data);
  const values = parts.map(Number);
  if (values.some((v) => v < 1)) return err("Amounts start at 1.");
  if (values.some((v) => v > SCORE_STEP_LIMITS.maxPoints))
    return err(
      `Amounts go up to ${SCORE_STEP_LIMITS.maxPoints.toLocaleString("en")}.`,
    );
  return err(`Use at most ${SCORE_STEP_LIMITS.maxSteps} amounts.`);
}

/** The saved custom list, or null when there is none or it is invalid. */
export function customScoreSteps(settings: unknown): number[] | null {
  const raw =
    settings && typeof settings === "object" && "scoreSteps" in settings
      ? settings.scoreSteps
      : undefined;
  const parsed = scoreStepsSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Every amount the game's mode can award or take away, with repeats. */
function modeAmounts(kind: string, content: unknown): number[] {
  if (kind === "rankedAnswers") {
    const parsed = contentSchema.safeParse(content);
    if (!parsed.success) return [];
    const { rules, boards } = parsed.data;
    const amounts = boards
      .filter((board) => board.role !== "practice")
      .flatMap((board) =>
        board.answers.map((_a, i) => pointsFor(rules, board, i + 1)),
      );
    const { missPenalty } = resolveRules(rules);
    return missPenalty > 0 ? [...amounts, missPenalty] : amounts;
  }
  const parsed = bankSchema.safeParse(content);
  if (!parsed.success) return [];
  if (kind === "categoryGrid")
    return (parsed.data.modes.categoryGrid?.columns ?? []).flatMap((column) =>
      column.cells.map((cell) => cell.points),
    );
  if (kind === "sequentialQuiz") return [quizPoints(parsed.data)];
  return [];
}

/**
 * The game's own point values, smallest first. When there are more than
 * fit, the most common ones are kept, so a few odd rows don't crowd out the
 * values the host taps most.
 */
export function gameScoreSteps(
  mode: { kind: string; content: unknown } | null,
): number[] {
  if (!mode) return [];
  const amounts = modeAmounts(mode.kind, mode.content).filter(
    (v) => Number.isInteger(v) && v > 0,
  );
  const counts = new Map<number, number>();
  for (const v of amounts) counts.set(v, (counts.get(v) ?? 0) + 1);
  const kept = [...counts.entries()]
    .sort(([a, n], [b, m]) => m - n || a - b)
    .slice(0, SCORE_STEP_LIMITS.maxSteps)
    .map(([v]) => v);
  return ascendingUnique(kept);
}

export function resolveScoreSteps(
  settings: unknown,
  mode: { kind: string; content: unknown } | null,
): { steps: number[]; source: ScoreStepsSource; gameSteps: number[] } {
  const gameSteps = gameScoreSteps(mode);
  const custom = customScoreSteps(settings);
  if (custom) return { steps: custom, source: "custom", gameSteps };
  if (gameSteps.length > 0)
    return { steps: gameSteps, source: "game", gameSteps };
  return { steps: [...DEFAULT_SCORE_STEPS], source: "default", gameSteps };
}

/** Keeps the chosen amount if the list still has it, else the smallest. */
export const pickScoreStep = (steps: readonly number[], chosen: number) =>
  steps.includes(chosen) ? chosen : (steps[0] ?? 1);
