import { describe, expect, it } from "vitest";

import { boardStatus } from "@/app/_components/client/RankedAnswersBoard";
import { contentSchema, presetRules } from "@/utils/rankedAnswers/content";
import {
  apply,
  initialState,
  type Action,
  type EngineState,
} from "@/utils/rankedAnswers/engine";
import { projectPublic } from "@/utils/rankedAnswers/projection";

const teams = ["A", "B", "C", "D"];
const names = { A: "Team 1", B: "Team 2", C: "Team 3", D: "Team 4" };
const c = contentSchema.parse({
  rules: presetRules("buzzStreak", teams.length),
  boards: [
    {
      id: "b1",
      role: "main",
      prompt: "Board",
      answers: [50, 40, 30].map((points, i) => ({
        id: `a${i + 1}`,
        text: `Answer ${i + 1}`,
        aliases: [],
        points,
      })),
    },
  ],
});

function board(actions: Action[]) {
  let state: EngineState = initialState(teams);
  for (const action of [
    { type: "startBoard", boardId: "b1" } as Action,
    ...actions,
  ]) {
    state = apply(c, state, action)._unsafeUnwrap().state;
  }
  return projectPublic(c, state, "running").board!;
}

const buzzer = (open: boolean, selected?: string) => ({
  game: { isBuzzerListening: open },
  gameTeams: teams.map((id) => ({
    id,
    buzzerState: id === selected ? "selected" : "available",
  })),
});

describe("boardStatus: buzzer races", () => {
  // Team 2 struck out, Team 1 passed: who can buzz is on the team cards.
  const midCycle = board([
    { type: "raceAnswer", team: "B", answerId: null },
    { type: "passTurn", team: "A" },
  ]);

  it("doesn't list who can buzz or who sits out", () => {
    expect(boardStatus(midCycle, names, buzzer(true))).toBe(
      "Buzz in to answer!",
    );
    expect(boardStatus(midCycle, names, buzzer(false))).toBe(
      "Wait for the host to open the buzzer.",
    );
  });

  it("names the team with the floor, from the buzz or the streak", () => {
    expect(boardStatus(midCycle, names, buzzer(false, "C"))).toBe(
      "Team 3 has the floor.",
    );
    const streak = board([{ type: "raceAnswer", team: "D", answerId: "a1" }]);
    expect(boardStatus(streak, names, buzzer(false))).toBe(
      "Team 4 has the floor.",
    );
  });
});
