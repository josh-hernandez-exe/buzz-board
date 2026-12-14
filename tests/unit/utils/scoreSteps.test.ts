import { describe, expect, it } from "vitest";

import { sampleBank } from "@/utils/categoryGrid/sample";
import { defaultRules, type Content } from "@/utils/rankedAnswers/content";
import { sampleContent } from "@/utils/rankedAnswers/sample";
import {
  DEFAULT_SCORE_STEPS,
  gameScoreSteps,
  parseScoreSteps,
  pickScoreStep,
  resolveScoreSteps,
} from "@/utils/scoreSteps";
import { sampleQuizBank } from "@/utils/sequentialQuiz/sample";

const ranked = (content: Content) => ({ kind: "rankedAnswers", content });

describe("the game's own values", () => {
  it("Ranked Answers: every scored row with its board multiplier, never practice rows", () => {
    expect(gameScoreSteps(ranked(sampleContent(4)))).toEqual([
      // tree, dinner, the spare board, and the regift board at ×2
      4, 7, 8, 10, 11, 12, 13, 14, 18, 19, 22, 24, 26, 27, 32, 33, 35, 38, 42,
      58,
    ]);
  });

  it("Ranked Answers: rank points for rows without their own, and the miss penalty", () => {
    const content: Content = {
      rules: {
        ...defaultRules(2),
        pointValuesByRank: [30, 20],
        missPenalty: 5,
      },
      boards: [
        {
          id: "b",
          role: "main",
          prompt: "Board",
          answers: ["One", "Two"].map((text, i) => ({
            id: `a${i}`,
            text,
            aliases: [],
          })),
        },
      ],
    };
    expect(gameScoreSteps(ranked(content))).toEqual([5, 20, 30]);
  });

  it("Category Grid clue values and the Sequential Quiz points per question", () => {
    expect(
      gameScoreSteps({ kind: "categoryGrid", content: sampleBank() }),
    ).toEqual([100, 200, 300, 400, 500]);
    expect(
      gameScoreSteps({ kind: "sequentialQuiz", content: sampleQuizBank() }),
    ).toEqual([1]);
  });

  it("keeps the most common values when there are more than fit", () => {
    const content = sampleContent(2);
    // 30 more rows worth 101…129, except that two of them are worth 999.
    for (const b of [0, 1, 2])
      content.boards.push({
        id: `extra${b}`,
        role: "main",
        prompt: `Extra ${b}`,
        answers: Array.from({ length: 10 }, (_, i) => ({
          id: `x${i}`,
          text: `Row ${i}`,
          aliases: [],
          points: i === 0 && b < 2 ? 999 : 100 + b * 10 + i,
        })),
      });
    // 4, 14 and 999 appear twice, so they stay; 58 and the 100s drop out.
    expect(gameScoreSteps(ranked(content))).toEqual([
      4, 7, 8, 10, 11, 12, 13, 14, 18, 19, 22, 24, 26, 27, 32, 33, 35, 38, 42,
      999,
    ]);
  });

  it("no values without a mode, or with content that doesn't parse", () => {
    expect(gameScoreSteps(null)).toEqual([]);
    expect(
      gameScoreSteps({ kind: "rankedAnswers", content: { x: 1 } }),
    ).toEqual([]);
  });
});

describe("which list the Scores panel offers", () => {
  const grid = { kind: "categoryGrid", content: sampleBank() };

  it("the host's own list wins, then the game's values, then the defaults", () => {
    expect(resolveScoreSteps({ scoreSteps: [50, 5] }, grid)).toMatchObject({
      steps: [5, 50],
      source: "custom",
      gameSteps: [100, 200, 300, 400, 500],
    });
    expect(resolveScoreSteps({}, grid)).toMatchObject({
      steps: [100, 200, 300, 400, 500],
      source: "game",
    });
    expect(resolveScoreSteps({ freezeTeams: true }, null)).toEqual({
      steps: [...DEFAULT_SCORE_STEPS],
      source: "default",
      gameSteps: [],
    });
  });

  it("ignores a saved list that is no longer valid", () => {
    expect(resolveScoreSteps({ scoreSteps: [0, -5] }, grid).source).toBe(
      "game",
    );
  });

  it("keeps the host's chosen amount while the list still has it", () => {
    expect(pickScoreStep([5, 10, 25], 10)).toBe(10);
    expect(pickScoreStep([5, 25], 10)).toBe(5);
  });
});

describe("typing a list", () => {
  it("accepts commas or spaces, and stores it sorted without repeats", () => {
    expect(parseScoreSteps("25, 5 10,,5")._unsafeUnwrap()).toEqual([5, 10, 25]);
    // Repeats don't count toward the limit.
    expect(
      parseScoreSteps(Array(25).fill(5).join(","))._unsafeUnwrap(),
    ).toEqual([5]);
  });

  it.each([
    ["", "Enter at least one amount."],
    ["5, 2.5", '"2.5" isn\'t a whole number.'],
    ["5, -1", '"-1" isn\'t a whole number.'],
    ["0, 5", "Amounts start at 1."],
    ["2000000", "Amounts go up to 1,000,000."],
    [
      Array.from({ length: 21 }, (_, i) => i + 1).join(","),
      "Use at most 20 amounts.",
    ],
  ])("refuses %j", (text, message) => {
    expect(parseScoreSteps(text)._unsafeUnwrapErr()).toBe(message);
  });
});
